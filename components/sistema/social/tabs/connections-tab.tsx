"use client"

import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"

import { useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Field, INPUT, Status, SURFACE } from "../../ui"
import { formatDateTime, paramsQuery, relativeAge, socialFetch, useSocialData, SocialApiError } from "../social-api"
import { Button, Empty, ErrorState, Loading, Notice, Panel, PLATFORM_LABEL, Select } from "../social-ui"
import type { TabProps } from "../social-module"

type Account = {
  id: string; platform: string; username: string | null; is_active: boolean; needs_reconnection: boolean; health_status: string
  health_issues: unknown[]; permissions: string[]; can_post: boolean | null; can_fetch_analytics: boolean | null
  token_expires_at: string | null; provider_removed_at: string | null; last_health_check_at: string | null
  provider_analytics_synced_at: string | null; dm_backfill_status: string | null; client_id: string | null; linked_project_ids: string[]
}
type Inventory = {
  clients: Array<{ id: string; name: string }>
  projects: Array<{ id: string; name: string; client_id: string | null }>
  profiles: Array<{ id: string; zernio_profile_id: string; name: string; project_id: string | null; client_id: string | null; provider_removed_at: string | null; last_synced_at: string | null; accounts: Account[] }>
  quarantined_events: number
  recent_sync_runs: Array<{ stream: string; status: string; started_at: string; items_seen: number; items_written: number; items_skipped: number; error: string | null }>
  jobs: Array<{ kind: string; status: string; attempts: number; last_error: string | null; run_after: string }>
}
type Coverage = { result: { accounts: Array<{ account_id: string; posts_in_period: number; latest_post_metrics_at: string | null }>; streams: Array<{ stream: string; status: string; last_success_at: string | null; last_error: string | null; cursor_age_hours: number | null }>; webhooks: { last_received_at: string | null; quarantined: number; failed: number }; provider_freshness_note: string } }

const SYNC_KINDS = [
  { kind: "inventory.reconcile", label: "Inventario" }, { kind: "health.check", label: "Salud" }, { kind: "analytics.delta", label: "Analítica" },
  { kind: "analytics.bootstrap", label: "Carga histórica" }, { kind: "followers.daily", label: "Seguidores" }, { kind: "timeline.backfill", label: "Evolución de publicaciones" },
  { kind: "ig_insights.refresh", label: "Datos de Instagram" }, { kind: "inbox.backfill", label: "Bandeja" }, { kind: "automations.sync", label: "Automatizaciones" },
]

export function ConnectionsTab({ scope, onScopesChanged }: TabProps & { onScopesChanged: () => void }) {
  const inventory = useSocialData<{ inventory: Inventory; coverage: Coverage }>(`/api/admin/social/connections?${paramsQuery(scope)}`)
  const [syncing, setSyncing] = useState(false)
  const syncLock = useRef(false)
  const { reload } = inventory
  useVisiblePolling(reload, 120_000, !inventory.loading)
  const synchronize = async (kinds: string[]) => {
    if (syncLock.current) return
    syncLock.current = true
    setSyncing(true)
    try {
      await act(() => socialFetch("/api/admin/social/sync", { method: "POST", json: { kinds } }), "Actualización solicitada. Los datos se irán renovando automáticamente; podés seguir trabajando.")
    } finally {
      syncLock.current = false
      setSyncing(false)
    }
  }
  const [clientName, setClientName] = useState("")
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<SocialApiError | null>(null)
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null)
    setMessage(null)
    try {
      await fn()
      if (done) setMessage(done)
      reload()
      onScopesChanged()
    } catch (failure) {
      setError(failure as SocialApiError)
    }
  }
  const post = (json: Record<string, unknown>) => socialFetch("/api/admin/social/clients", { method: "POST", json })

  if (inventory.loading && !inventory.data) return <Loading />
  if (!inventory.data) return <ErrorState error={inventory.error} onRetry={inventory.reload} />
  const { inventory: data, coverage } = inventory.data
  const clientOptions = [{ value: "", label: "Sin cliente" }, ...data.clients.map((client) => ({ value: client.id, label: client.name }))]

  const coverageOf = new Map(coverage.result.accounts.map((item) => [item.account_id, item]))
  const failedJobs = data.jobs.filter((job) => ["failed", "dead"].includes(job.status))

  return (
    <div>
      {message && <Notice className="mb-4">{message}</Notice>}
      <ErrorState error={error} className="mb-4" />
      <Panel first title="Perfiles y cuentas de Zernio" count={data.profiles.length} actions={data.quarantined_events > 0 && (
        <Button onClick={() => act(() => post({ action: "requeue_quarantine" }), "Eventos en cuarentena reprogramados")}>Reprocesar {data.quarantined_events} {data.quarantined_events === 1 ? "evento" : "eventos"} en cuarentena</Button>
      )}>
        {data.profiles.length === 0 && <Empty hint="Se crean al activar Zernio desde el tablero de un proyecto.">Todavía no hay perfiles.</Empty>}
        <div className="space-y-6">
          {data.profiles.map((profile) => (
            <section key={profile.id}>
              <div className="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-sys-strong">{profile.name}{profile.client_id && <span className="font-normal text-sys-dim"> — {data.clients.find((client) => client.id === profile.client_id)?.name}</span>}</h3>
                  <p className="text-[12px] text-sys-dim">{profile.project_id ? `Proyecto ${data.projects.find((project) => project.id === profile.project_id)?.name ?? "—"}` : "Sin proyecto"} · sincronizado {relativeAge(profile.last_synced_at)}{profile.provider_removed_at && <span className="text-sys-danger"> · ya no existe en Zernio</span>}</p>
                </div>
                {!profile.client_id && <Select className="w-full sm:w-64" label="Asignar cliente (en cuarentena hasta asignar)" value="" options={clientOptions}
                  onChange={(value) => value && act(() => post({ action: "assign_profile", profile_id: profile.id, client_id: value }), "Perfil asignado")} />}
              </div>
              {profile.accounts.length === 0 ? <p className="border-t border-sys-line pt-2 text-[13px] text-sys-dim">Sin cuentas conectadas en este perfil.</p> : (
                <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
                  {profile.accounts.map((account) => {
                    const cover = coverageOf.get(account.id)
                    const reconnect = account.needs_reconnection || ["error", "needs_reconnect"].includes(account.health_status)
                    const removed = Boolean(account.provider_removed_at)
                    return (
                      <li key={account.id} className="px-3 py-3 text-[13px] text-sys-soft sm:px-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                          <p className="min-w-0 break-words"><span className="font-medium text-sys-strong">@{account.username}</span> <span className="text-sys-dim">{PLATFORM_LABEL[account.platform] ?? account.platform}</span></p>
                          {removed ? <Status className="font-normal">Eliminada de Zernio el {formatDateTime(account.provider_removed_at)}</Status>
                            : reconnect ? <Status tone="danger">Necesita reconexión</Status>
                              : account.health_status === "healthy" ? <Status className="font-normal">Sana</Status>
                                : <Status tone={account.health_status === "warning" ? "warn" : "dim"}>{account.health_status === "warning" ? "Advertencia" : account.health_status === "unknown" ? "Sin verificar" : account.health_status}</Status>}
                        </div>
                        {reconnect && !removed && <p className="mt-0.5 text-[12px] text-sys-danger">Reconectala desde el tablero del proyecto, en «Zernio».</p>}
                        <p className="mt-0.5 text-[12px] text-sys-dim">{cover ? `${cover.posts_in_period ?? 0} publicaciones en el período · estadísticas ${relativeAge(cover.latest_post_metrics_at)}` : "Fuera del filtro actual"}</p>
                        {account.client_id ? (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-[12px] text-sys-dim">Proyectos</span>
                            {data.projects.filter((project) => project.client_id === account.client_id).map((project) => {
                              const linked = account.linked_project_ids.includes(project.id)
                              return (
                                <button key={project.id} type="button" aria-pressed={linked} onClick={() => act(() => post({ action: linked ? "unlink_account" : "link_account", project_id: project.id, account_id: account.id }))}
                                  className={cn("rounded-md border border-sys-line px-2 py-0.5 text-[12px] transition-colors hover:bg-sys-line/60 [@media(pointer:coarse)]:min-h-10", linked ? "bg-sys-line text-sys-strong" : "text-sys-dim")}
                                  title={linked ? "Desvincular desde hoy (el histórico se conserva)" : "Vincular desde hoy"}>
                                  {linked ? "✓ " : "+ "}{project.name}
                                </button>
                              )
                            })}
                          </div>
                        ) : <p className="mt-1 text-[12px] text-sys-warn">Sin cliente: no entra en analítica ni bandeja.</p>}
                        <details className="mt-1.5 text-[12px] text-sys-dim">
                          <summary className="w-fit cursor-pointer py-1 hover:text-sys-strong">Permisos y sincronización</summary>
                          <p>Permisos: {account.permissions.length ? account.permissions.map((permission) => permission.replace("instagram_business_", "").replace(/_/g, " ")).join(", ") : "sin datos"}</p>
                          <p>Permiso de analítica: {account.can_fetch_analytics === false ? "no disponible" : account.can_fetch_analytics === true ? "disponible" : "sin confirmar"}</p>
                          <p>{account.provider_analytics_synced_at ? `Última fecha informada por Zernio: ${relativeAge(account.provider_analytics_synced_at)}` : "Zernio no informa su última fecha de actualización"}</p>
                          <p>Mensajes históricos: {account.dm_backfill_status ?? "—"}</p>
                          <p>Perfil de Zernio: {profile.zernio_profile_id}</p>
                        </details>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      </Panel>
      <Panel title="Sincronización" description={coverage.result.provider_freshness_note} actions={
        <Button disabled={syncing} onClick={() => synchronize(SYNC_KINDS.map((item) => item.kind))}>
          <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} aria-hidden /> {syncing ? "Solicitando…" : "Sincronizar todo"}
        </Button>
      }>
        <p className="text-[13px] text-sys-strong">{data.jobs.some((job) => job.status === "running" || job.status === "queued") ? "Actualización en curso o pendiente" : coverage.result.streams.some((stream) => stream.last_error) ? "Hay datos que necesitan actualizarse" : "Sincronización automática activa"}<span className="text-sys-dim"> · Estadísticas: {relativeAge(coverage.result.streams.find((stream) => stream.stream === "analytics_delta")?.last_success_at ?? null)}</span></p>
        {failedJobs.length > 0 && <p role="status" className="mt-1 text-[13px] text-sys-warn">Algunas actualizaciones no se completaron. Con «Sincronizar todo» se vuelven a intentar; los datos guardados se conservan.</p>}
        <p className="mt-1 max-w-[80ch] text-[12px] text-sys-dim">Actualiza cuentas, estadísticas, seguidores, bandeja y automatizaciones. Incluye el histórico de publicaciones de cada cuenta.</p>
        <details className="mt-3 text-[12px] text-sys-dim">
          <summary className="w-fit cursor-pointer py-1 text-[13px] text-sys-soft hover:text-sys-strong">Opciones avanzadas y diagnóstico</summary>
          <p className="mb-2 mt-2">Actualizar solo una parte. La carga histórica reconstruye las estadísticas de los últimos 180 días y puede tardar más.</p>
          <div className="mb-5 flex flex-wrap gap-2">
            {SYNC_KINDS.map((item) => <Button key={item.kind} disabled={syncing} onClick={() => synchronize([item.kind])}>{item.label}</Button>)}
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-1.5 text-sys-soft">Flujos · último webhook {relativeAge(coverage.result.webhooks.last_received_at)} · fallidos {coverage.result.webhooks.failed}</h3>
              <ul className="space-y-1 break-words">
                {coverage.result.streams.map((stream) => (
                  <li key={stream.stream}>{stream.stream}: {stream.status} · éxito {relativeAge(stream.last_success_at)}{stream.cursor_age_hours !== null ? ` · cursor ${stream.cursor_age_hours} h` : ""}{stream.last_error ? <span className="text-sys-danger"> · {stream.last_error}</span> : null}</li>
                ))}
              </ul>
            </div>
            <div className="min-w-0">
              <h3 className="mb-1.5 text-sys-soft">Ejecuciones recientes</h3>
              <ul className="max-h-48 space-y-1 overflow-y-auto break-words">
                {data.recent_sync_runs.map((run, index) => (
                  <li key={index} className={cn(run.status === "failed" && "text-sys-danger")}>{formatDateTime(run.started_at)} · {run.stream} · {run.status} · {run.items_written}/{run.items_seen}{run.items_skipped ? ` (omitidos ${run.items_skipped})` : ""}{run.error ? ` · ${run.error}` : ""}</li>
                ))}
              </ul>
              {failedJobs.map((job, index) => (
                <p key={index} className="mt-1 break-words text-sys-danger">{job.kind}: {job.status} tras {job.attempts} intento(s) · {job.last_error}</p>
              ))}
            </div>
          </div>
        </details>
      </Panel>
      <Panel title="Clientes y proyectos" count={data.projects.length} description="El cliente de cada proyecto se asigna a mano. Una vez asignado no se puede cambiar, para no reclasificar el histórico.">
        <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
          {data.projects.map((project) => (
            <li key={project.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-[13px] sm:px-4">
              <span className="min-w-0 break-words text-sys-strong">{project.name}</span>
              {project.client_id ? <span className="text-sys-dim">{data.clients.find((client) => client.id === project.client_id)?.name}</span> : (
                <Select inline label={`Cliente de ${project.name}`} value="" options={[{ value: "", label: "Asignar cliente" }, ...clientOptions.slice(1)]} onChange={(value) => value && act(() => post({ action: "assign_project", project_id: project.id, client_id: value }), "Proyecto asignado")} />
              )}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <Field label="Nuevo cliente" className="min-w-0 flex-1 basis-48 sm:max-w-64">
            <input value={clientName} onChange={(event) => setClientName(event.target.value)} maxLength={120} className={INPUT} />
          </Field>
          <Button disabled={clientName.trim().length < 2} onClick={() => act(async () => { await post({ action: "create_client", name: clientName }); setClientName("") }, "Cliente creado")}>Crear cliente</Button>
        </div>
      </Panel>
    </div>
  )
}
