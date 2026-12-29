'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ExternalLink, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/sistema/utils'
import {
  Button,
  EmptyState,
  IconButton,
  INPUT,
  Loading,
  Page,
  PageHeader,
  Section,
  Stats,
  Status,
  SURFACE,
} from '../ui'
import { Count, MAIN, matches, ROW_TITLE, SearchField, TABLE, TD, TH, TR } from './admin-parts'
import { LoadError } from './load-error'
import type {
  BackupClient,
  BackupMonth,
} from '@/lib/sistema/monthly-backup-summary'

type Overview = {
  enabled: boolean
  clients: BackupClient[]
  running: boolean
  lastRun: string | null
  lastError: string | null
}
const monthLabel = (key: string) =>
  new Date(`${key}-15T12:00:00Z`).toLocaleDateString('es-AR', { month: 'long', timeZone: 'America/Argentina/Cordoba' })
const dateLabel = (value: string) =>
  new Date(value).toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Cordoba',
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  })
const number = (value: number) => value.toLocaleString('es-AR')
const plural = (count: number, one: string, many: string) =>
  `${number(count)} ${count === 1 ? one : many}`

type Counts = Pick<BackupMonth, 'total' | 'backedUp' | 'pending' | 'failed'>

function sumMonths(months: BackupMonth[]): Counts {
  return months.reduce(
    (sum, m) => ({
      total: sum.total + m.total,
      backedUp: sum.backedUp + m.backedUp,
      pending: sum.pending + m.pending,
      failed: sum.failed + m.failed,
    }),
    { total: 0, backedUp: 0, pending: 0, failed: 0 },
  )
}

function BackupStatus({ counts }: { counts: Counts }) {
  if (!counts.total) return <Status>Sin archivos</Status>
  if (counts.failed) return <Status tone="warn">{number(counts.failed)} para revisar</Status>
  if (counts.backedUp === counts.total) return <Status tone="ok">Al día</Status>
  return <Status>{plural(counts.total - counts.backedUp, 'pendiente', 'pendientes')}</Status>
}

async function readResponse(response: Response) {
  const body = await response.json()
  if (!response.ok)
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : body.error?.message ||
            body.message ||
            'No se pudo cargar el respaldo.',
    )
  return body
}

export function MonthlyBackupsView() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [year, setYear] = useState('all')
  const mounted = useRef(true)
  const stop = useRef(false)
  const inFlight = useRef(false)
  const load = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const next = await readResponse(
        await fetch('/api/admin/monthly-backups', { cache: 'no-store' }),
      )
      if (mounted.current) {
        setData(next)
        setError(null)
      }
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : 'No se pudieron cargar los backups.',
        )
    } finally {
      inFlight.current = false
      if (mounted.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 15_000)
    return () => {
      mounted.current = false
      stop.current = true
      window.clearInterval(timer)
    }
  }, [load])

  const totals = useMemo(
    () => sumMonths((data?.clients || []).flatMap((c) => c.months)),
    [data],
  )
  const selected = data?.clients.find((c) => c.id === selectedId)
  const years = [
    ...new Set(selected?.months.map((m) => m.key.slice(0, 4)) || []),
  ]
  const clients = (data?.clients || []).filter((c) => matches(search, c.name))

  async function processPending() {
    if (processing) return
    stop.current = false
    setProcessing(true)
    setNotice(
      'Preparando las copias. Podés seguir usando el sistema; cada lote guarda su progreso.',
    )
    let created = 0
    let failed = 0
    try {
      for (let batch = 0; batch < 50 && !stop.current; batch++) {
        const result = await readResponse(
          await fetch('/api/admin/monthly-backups', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ retryErrors: batch === 0 }),
          }),
        )
        if (!mounted.current) return
        created += result.created || 0
        failed += result.failed || 0
        await load()
        if (result.busy) {
          setNotice(
            'Hay otro respaldo en curso. El progreso se actualiza automáticamente.',
          )
          return
        }
        setNotice(
          `${created} versiones respaldadas en esta ejecución.${failed ? ` ${failed} intentos fallidos; revisá el detalle por mes.` : ''}`,
        )
        if (!result.created && !result.failed && !result.continued) break
      }
    } catch (cause) {
      if (mounted.current) {
        setError(
          cause instanceof Error
            ? cause.message
            : 'No se pudo completar el respaldo.',
        )
        setNotice(
          'El respaldo se interrumpió. Las copias terminadas están guardadas; podés continuar con Respaldar pendientes.',
        )
      }
    } finally {
      if (mounted.current) {
        setProcessing(false)
        void load()
      }
    }
  }

  const back = () => {
    setSelectedId(null)
    setYear('all')
  }

  return (
    <Page>
      {selected && (
        <button
          type="button"
          className="mb-3 flex items-center gap-1.5 text-[13px] text-sys-dim hover:text-sys-strong [@media(pointer:coarse)]:min-h-10"
          onClick={back}
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Backups mensuales
        </button>
      )}
      <PageHeader
        title={selected ? selected.name : 'Backups mensuales'}
        description={
          selected
            ? plural(selected.months.length, 'mes con archivos', 'meses con archivos')
            : `Todas las versiones de cada cliente, copiadas en Drive por mes de subida. Se revisan una vez por día.${data ? (data.lastRun ? ` Última vez: ${dateLabel(data.lastRun)}.` : ' Todavía no se hizo ninguna copia.') : ''}`
        }
        actions={
          <>
            <IconButton label="Actualizar backups" onClick={() => void load()} disabled={loading}>
              <RefreshCw className="h-4 w-4" />
            </IconButton>
            {processing ? (
              <Button
                onClick={() => {
                  stop.current = true
                  setNotice(
                    'Se detendrá al terminar el lote actual. Las copias terminadas quedan guardadas.',
                  )
                }}
              >
                Detener después de este lote
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => void processPending()}
                disabled={
                  !data?.enabled ||
                  data.running ||
                  totals.pending + totals.failed === 0
                }
              >
                {data?.running ? 'Respaldo en curso' : 'Respaldar pendientes'}
              </Button>
            )}
          </>
        }
      />

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {(notice || (data && !data.enabled) || data?.lastError) && (
        <div className="mb-5 space-y-1 text-[13px]">
          {notice && (
            <p role="status" className="text-sys-soft">
              {notice}
            </p>
          )}
          {data && !data.enabled && (
            <p role="alert" className="text-sys-warn">
              La conexión con Drive está desactivada. Se ve el historial, pero no
              se hacen copias nuevas.
            </p>
          )}
          {data?.lastError && (
            <p role="alert" className="break-words text-sys-warn">
              La última ejecución falló: {data.lastError}
            </p>
          )}
        </div>
      )}

      {loading ? (
        <Loading label="Cargando historial" />
      ) : !data ? null : selected ? (
        <ClientMonths
          months={selected.months}
          years={years}
          year={year}
          onYearChange={setYear}
        />
      ) : (
        <>
          <Stats
            className="mb-6"
            items={[
              { label: 'Versiones', value: number(totals.total) },
              { label: 'Respaldadas', value: number(totals.backedUp) },
              { label: 'Pendientes', value: number(totals.pending) },
              {
                label: 'Para revisar',
                value: number(totals.failed),
                tone: totals.failed ? 'warn' : 'default',
              },
            ]}
          />
          <div className="mb-3 flex items-center gap-3">
            <SearchField value={search} onChange={setSearch} label="Buscar cliente" />
            <Count
              shown={clients.length}
              total={data.clients.length}
              unit={data.clients.length === 1 ? 'cliente' : 'clientes'}
              searching={!!search.trim()}
            />
          </div>
          <div className={SURFACE}>
            {!clients.length ? (
              <EmptyState title={search ? 'Ningún cliente coincide con la búsqueda' : 'Todavía no hay clientes con archivos'} />
            ) : (
              <table className={TABLE}>
                <thead>
                  <tr>
                    <th className={TH}>Cliente</th>
                    <th className={cn(TH, 'hidden text-right sm:table-cell')}>Meses</th>
                    <th className={cn(TH, 'hidden text-right sm:table-cell')}>Versiones</th>
                    <th className={cn(TH, 'hidden text-right sm:table-cell')}>Respaldadas</th>
                    <th className={cn(TH, 'text-right')}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map((client) => {
                    const counts = sumMonths(client.months)
                    return (
                      <tr key={client.id} className={cn(TR, 'relative')}>
                        <td className={cn(TD, MAIN, 'h-11')}>
                          <button
                            type="button"
                            title={client.name}
                            className={cn(ROW_TITLE, 'after:absolute after:inset-0')}
                            onClick={() => {
                              setSelectedId(client.id)
                              setYear('all')
                            }}
                          >
                            {client.name}
                          </button>
                          <p className="text-[12px] tabular-nums text-sys-dim sm:hidden">
                            {number(counts.backedUp)} de {number(counts.total)} respaldadas
                          </p>
                        </td>
                        <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{client.months.length}</td>
                        <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{number(counts.total)}</td>
                        <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{number(counts.backedUp)}</td>
                        <td className={cn(TD, 'text-right sm:min-w-32')}><BackupStatus counts={counts} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      <p className="mt-6 max-w-[75ch] text-[12px] text-sys-dim">
        El historial incluye los archivos y versiones que se subieron al sistema.
        Los meses sin subidas no generan carpeta. Las copias se conservan aunque
        se elimine la tarea.
      </p>
    </Page>
  )
}

function ClientMonths({
  months,
  years,
  year,
  onYearChange,
}: {
  months: BackupMonth[]
  years: string[]
  year: string
  onYearChange: (year: string) => void
}) {
  if (!months.length)
    return (
      <div className={SURFACE}>
        <EmptyState title="Este cliente todavía no tiene archivos subidos" />
      </div>
    )
  return (
    <>
      {years.length > 1 && (
        <select
          aria-label="Filtrar por año"
          value={year}
          onChange={(event) => onYearChange(event.target.value)}
          className={cn(INPUT, 'mb-4 w-44')}
        >
          <option value="all">Todos los años</option>
          {years.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      )}
      {years
        .filter((value) => year === 'all' || year === value)
        .map((value, index) => (
          <Section key={value} title={value} first={index === 0}>
            <ul className={cn(SURFACE, 'divide-y divide-sys-line')}>
              {months
                .filter((m) => m.key.startsWith(value))
                .map((month) => (
                  <MonthRow key={month.key} month={month} />
                ))}
            </ul>
          </Section>
        ))}
    </>
  )
}

function MonthRow({ month }: { month: BackupMonth }) {
  return (
    <li className="px-3 py-2.5 text-[13px] text-sys-soft">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:flex-nowrap">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sys-strong">
            <span className="inline-block first-letter:uppercase">{monthLabel(month.key)}</span>
            {month.open && <span className="font-normal text-sys-dim"> (en curso)</span>}
          </p>
          <p className="text-[12px] tabular-nums text-sys-dim">
            {number(month.backedUp)} de {number(month.total)} respaldadas
            {month.lastVerified && `, verificadas desde ${dateLabel(month.lastVerified)}`}
          </p>
        </div>
        <BackupStatus counts={month} />
        <div className="flex basis-full flex-wrap items-center gap-x-4 sm:w-32 sm:basis-auto sm:flex-col sm:items-end">
          {month.folders.length ? (
            month.folders.map((id, index) => (
              <a
                key={id}
                href={`https://drive.google.com/drive/folders/${encodeURIComponent(id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sys-accent hover:underline [@media(pointer:coarse)]:min-h-10"
              >
                Abrir en Drive{month.folders.length > 1 ? ` ${index + 1}` : ''}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            ))
          ) : (
            <span className="text-[12px] text-sys-dim">Sin carpeta todavía</span>
          )}
        </div>
      </div>
      {month.errors.length > 0 && (
        <details className="mt-1">
          <summary className="w-fit cursor-pointer text-[12px] text-sys-soft hover:text-sys-strong [@media(pointer:coarse)]:py-2.5">
            Ver {plural(month.errors.length, 'archivo con error', 'archivos con error')}
          </summary>
          <ul className="mt-2 space-y-2 text-[12px]">
            {month.errors.map((item) => (
              <li key={item.id}>
                <p className="break-words text-sys-soft">{item.name}</p>
                <p className="break-words text-sys-dim">{item.message}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
