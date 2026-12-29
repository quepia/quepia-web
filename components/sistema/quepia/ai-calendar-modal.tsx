"use client"

import { useEffect, useMemo, useState } from "react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { cn } from "@/lib/sistema/utils"
import { Button, Field, INPUT, Modal, SURFACE } from "@/components/sistema/ui"

export interface ImportedEvent {
  date: string
  pillar: string
  format: string
  topic: string
  copy_suggestion: string
}

export interface AICalendarProject {
  id: string
  nombre: string
}

interface AICalendarModalProps {
  isOpen: boolean
  onClose: () => void
  /** Devuelve si se pudo importar; si falla, el plan queda en pantalla. */
  onImport: (events: ImportedEvent[], projectId: string) => Promise<boolean>
  projects: AICalendarProject[]
}

const PLATFORMS = ["Instagram", "TikTok", "LinkedIn", "Twitter"] as const
const FREQUENCIES = [2, 3, 4, 5, 7] as const
const COLUMNS = [
  { key: "date", label: "Fecha", width: "w-[112px]" },
  { key: "pillar", label: "Pilar", width: "w-[130px]" },
  { key: "format", label: "Formato", width: "w-[110px]" },
  { key: "topic", label: "Tema", width: "w-[260px]" },
  { key: "copy_suggestion", label: "Copy", width: "" },
] as const satisfies readonly { key: keyof ImportedEvent; label: string; width: string }[]
const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"]

/** Este mes y los once siguientes, con su año. */
function getMonthOptions() {
  const [year, month] = getLocalDateKey().split("-").map(Number)
  return Array.from({ length: 12 }, (_, offset) => {
    const index = month - 1 + offset
    return `${MONTHS[index % 12]} ${year + Math.floor(index / 12)}`
  })
}

export default function AICalendarModal({ isOpen, onClose, onImport, projects }: AICalendarModalProps) {
  const [step, setStep] = useState<1 | 2>(1)
  const [selectedProjectId, setSelectedProjectId] = useState("")
  const [industry, setIndustry] = useState("")
  const monthOptions = useMemo(getMonthOptions, [])
  const [month, setMonth] = useState(0)
  const { confirm } = useConfirm()
  const [pillars, setPillars] = useState("")
  const [postsPerWeek, setPostsPerWeek] = useState(3)
  const [platforms, setPlatforms] = useState<string[]>(["Instagram"])
  /** null: el texto sigue a las opciones de arriba; si lo editás, manda lo tuyo. */
  const [customPrompt, setCustomPrompt] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [events, setEvents] = useState<ImportedEvent[]>([])
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [generating, setGenerating] = useState(false)
  const [editingCell, setEditingCell] = useState<{ row: number; col: keyof ImportedEvent } | null>(null)
  const [contextSummary, setContextSummary] = useState<{ briefConnected: boolean; activeStrategyCount: number } | null>(null)
  const selectedProjectName = projects.find((project) => project.id === selectedProjectId)?.nombre || ""

  const generatedPrompt = useMemo(() => {
    return [
      `Generá un calendario de contenido para ${monthOptions[month]} para una marca del rubro "${industry || "por definir"}".`,
      `Plataformas: ${platforms.join(", ") || "por definir"}.`,
      `Frecuencia: exactamente ${postsPerWeek} publicaciones por semana, distribuidas de forma equilibrada.`,
      `Pilares o temas: ${pillars || "proponelos según la industria"}.`,
      selectedProjectName ? `Cliente: ${selectedProjectName}.` : "",
      "Cada publicación debe incluir fecha, pilar, formato, tema concreto y una sugerencia de copy.",
    ].filter(Boolean).join("\n")
  }, [industry, month, monthOptions, pillars, postsPerWeek, platforms, selectedProjectName])
  const editablePrompt = customPrompt ?? generatedPrompt
  const busy = generating || importing

  useEffect(() => {
    if (!isOpen) return
    if (!projects.some((project) => project.id === selectedProjectId)) {
      setSelectedProjectId("")
    }
  }, [isOpen, projects, selectedProjectId])
  useEffect(() => {
    if (!isOpen) {
      setStep(1)
      setEvents([])
      setFeedback("")
      setError("")
      setGenerating(false)
      setContextSummary(null)
      setCustomPrompt(null)
    }
  }, [isOpen])

  const requestClose = async () => {
    if (busy) return
    if (events.length > 0) {
      const accepted = await confirm({
        title: "¿Descartar el calendario generado?",
        description: `Se pierden las ${events.length} publicaciones que todavía no importaste.`,
        confirmText: "Descartar",
        cancelText: "Seguir editando",
        tone: "danger",
      })
      if (!accepted) return
    }
    onClose()
  }

  const importEvents = async () => {
    const invalid = events.findIndex((event) => !/^\d{4}-\d{2}-\d{2}/.test(event.date) || Number.isNaN(Date.parse(event.date.slice(0, 10))) || !event.topic.trim())
    if (invalid >= 0) {
      setError(`Revisá la fila ${invalid + 1}: necesita un tema y una fecha válida (AAAA-MM-DD).`)
      return
    }
    setError("")
    setImporting(true)
    const imported = await onImport(events, selectedProjectId)
    setImporting(false)
    if (imported) onClose()
  }

  const togglePlatform = (platform: string) => {
    setPlatforms((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform])
  }

  const generateCalendar = async (isRevision = false) => {
    setGenerating(true)
    setError("")
    try {
      const response = await fetch("/api/ai/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: selectedProjectId,
          prompt: editablePrompt,
          ...(isRevision ? { feedback, events } : {}),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || "No se pudo generar el calendario")
      if (!Array.isArray(data?.events) || data.events.length === 0) throw new Error("La IA no devolvió publicaciones")
      setEvents(data.events)
      setContextSummary(data?.context || null)
      setFeedback("")
      setStep(2)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo generar el calendario")
    } finally {
      setGenerating(false)
    }
  }

  const editCell = (row: number, col: keyof ImportedEvent, value: string) => {
    setEvents((current) => current.map((event, index) => index === row ? { ...event, [col]: value } : event))
  }

  if (!isOpen) return null

  return (
    <Modal
      size="xl"
      title="Planificar con IA"
      description={step === 1 ? "Paso 1 de 2: contale a la IA qué necesitás." : "Paso 2 de 2: revisá el plan e importalo."}
      onClose={() => void requestClose()}
      footer={
        <>
          {step === 2 && <Button onClick={() => setStep(1)} disabled={busy} className="mr-auto">Volver al brief</Button>}
          <Button variant="ghost" onClick={() => void requestClose()} disabled={busy}>Cancelar</Button>
          {step === 1 ? (
            <Button
              variant="primary"
              onClick={() => generateCalendar()}
              loading={generating}
              disabled={!selectedProjectId || !editablePrompt.trim() || platforms.length === 0}
            >
              {generating ? "Generando…" : "Generar calendario"}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void importEvents()} loading={importing} disabled={busy || events.length === 0 || !selectedProjectId}>
              {importing ? "Importando…" : `Importar ${events.length} eventos`}
            </Button>
          )}
        </>
      }
    >
      {step === 1 ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cliente">
              <select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} className={INPUT}>
                <option value="">{projects.length === 0 ? "No hay clientes disponibles" : "Elegir cliente…"}</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.nombre}</option>)}
              </select>
            </Field>
            <Field label="Mes">
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))} className={INPUT}>
                {monthOptions.map((name, index) => <option key={name} value={index}>{name}</option>)}
              </select>
            </Field>
            <Field label="Rubro">
              <input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Ej.: gastronomía, moda, tecnología" className={INPUT} />
            </Field>
            <Field label="Pilares o temas">
              <input value={pillars} onChange={(e) => setPillars(e.target.value)} placeholder="Ej.: educativo, producto, testimonios" className={INPUT} />
            </Field>
            <Group label="Publicaciones por semana">
              {FREQUENCIES.map((value) => (
                <Choice key={value} pressed={postsPerWeek === value} onClick={() => setPostsPerWeek(value)}>{value}</Choice>
              ))}
              <label className="ml-1 flex items-center gap-2 text-[13px] text-sys-dim">
                Otra
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={postsPerWeek}
                  onChange={(e) => setPostsPerWeek(Math.min(7, Math.max(1, Number(e.target.value))))}
                  className={cn(INPUT, "w-16 tabular-nums")}
                />
              </label>
            </Group>
            <Group label="Plataformas">
              {PLATFORMS.map((platform) => (
                <Choice key={platform} pressed={platforms.includes(platform)} onClick={() => togglePlatform(platform)}>{platform}</Choice>
              ))}
            </Group>
          </div>
          <Field
            label="Pedido para la IA (lo podés editar)"
            hint="Además se usan el brief y los documentos estratégicos revisados del cliente. Lo que escribas acá tiene prioridad."
          >
            <textarea value={editablePrompt} onChange={(e) => setCustomPrompt(e.target.value)} rows={7} className={cn(INPUT, "resize-none leading-relaxed")} />
          </Field>
          {customPrompt !== null && (
            <p className="text-[12px] text-sys-dim">
              Mientras uses tu texto, los cambios de arriba no se aplican.{" "}
              <button type="button" onClick={() => setCustomPrompt(null)} className="text-sys-accent hover:underline">Volver al texto sugerido</button>
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <div className="mb-3">
              <h3 className="text-[13px] font-semibold text-sys-strong">{events.length} publicaciones</h3>
              <p className="text-[12px] text-sys-dim">
                Tocá una celda para editarla.
                {contextSummary && ` Se usó ${contextSummary.briefConnected ? "el brief" : "el pedido, sin brief,"} y ${contextSummary.activeStrategyCount === 1 ? "1 documento estratégico" : `${contextSummary.activeStrategyCount} documentos estratégicos`}.`}
              </p>
            </div>
            <div className={cn(SURFACE, "overflow-x-auto")}>
              <table className="w-full min-w-[900px] table-fixed text-[13px]">
                <thead>
                  <tr className="border-b border-sys-line text-left text-[12px] text-sys-dim">
                    {COLUMNS.map(({ key, label, width }) => <th key={key} scope="col" className={cn("px-3 py-2 font-normal", width)}>{label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {events.map((event, row) => (
                    <tr key={`${event.date}-${row}`} className="border-b border-sys-line last:border-0 hover:bg-sys-hover">
                      {COLUMNS.map(({ key: col }) => (
                        <td key={col} onClick={() => setEditingCell({ row, col })} className={cn("cursor-text px-3 py-2", col === "date" && "tabular-nums", col === "topic" ? "text-sys-strong" : "text-sys-soft")}>
                          {editingCell?.row === row && editingCell.col === col ? (
                            <input
                              autoFocus
                              value={event[col]}
                              onChange={(e) => editCell(row, col, e.target.value)}
                              onBlur={() => setEditingCell(null)}
                              onKeyDown={(e) => e.key === "Enter" && setEditingCell(null)}
                              className="-mx-1.5 w-[calc(100%+0.75rem)] rounded bg-sys-card px-1.5 text-sys-strong outline outline-1 outline-sys-accent"
                            />
                          ) : (
                            <span title={event[col]} className="block truncate">{event[col]}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <Field label="¿Qué querés cambiar?">
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={2}
                placeholder="Ej.: un tono más cercano, carruseles en lugar de los reels del viernes y dos ideas con testimonios"
                className={cn(INPUT, "resize-none")}
              />
            </Field>
            <Button className="mt-2" onClick={() => generateCalendar(true)} loading={generating} disabled={!feedback.trim()}>
              Aplicar cambios con IA
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-4 text-[13px] text-sys-danger">{error}</p>}
    </Modal>
  )
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-[12px] text-sys-dim">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  )
}

function Choice({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button aria-pressed={pressed} onClick={onClick} className={cn("tabular-nums", pressed && "border-sys-accent text-sys-strong")}>{children}</Button>
  )
}
