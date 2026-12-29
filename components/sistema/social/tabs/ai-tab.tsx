"use client"

import { useRef, useState } from "react"
import { cn } from "@/lib/sistema/utils"
import { formatDateTime, socialFetch, useSocialData, SocialApiError } from "../social-api"
import { INPUT, SURFACE } from "../../ui"
import { Button, ErrorState, Loading, Panel } from "../social-ui"
import type { TabProps } from "../social-module"

type Item = { statement: string; evidence_refs: number[]; rationale?: string; evaluation_metric?: string; success_criterion?: string }
type Report = { summary: string; data_sufficiency: string; findings: Item[]; interpretations: Item[]; limitations: Item[]; recommendations: Item[]; next_experiments: Item[]; removed_findings?: number }
type Stored = {
  run: { id: string; question: string; status: string; scope: Record<string, unknown>; model: string | null; prompt_version: string | null; input_tokens: number | null; output_tokens: number | null; estimated_cost_usd: number | null; started_at: string; actor_name: string; result: Report | null; error: string | null }
  evidence: Array<{ seq: number; op: string; params: Record<string, unknown>; query_hash: string; result: unknown; evidence: Record<string, unknown> }>
  insights: Array<{ id: string; kind: string; statement: string; review_status: string }>
}
type HistoryRow = { id: string; question: string; status: string; started_at: string; actor_name: string; period: { from: string; to: string } }

const SUGGESTED = [
  "¿Qué cambió en este período frente al anterior y qué contenido explica la variación?",
  "¿Qué formatos rinden mejor comparando publicaciones a igual edad (7 días)?",
  "¿Subió la interacción por publicar más o mejoró el rendimiento por publicación?",
  "¿Qué cuentas requieren atención y qué datos faltan para sacar conclusiones?",
  "¿Qué hipótesis conviene probar en el próximo calendario de contenido?",
]

const RUN_LABEL: Record<string, string> = { completed: "Listo", failed: "Falló", cancelled: "Cancelado", running: "En curso" }
const REVIEW_LABEL: Record<string, string> = { accepted: "Aceptar", rejected: "Descartar", done: "Hecho" }

const OP_LABEL: Record<string, string> = {
  coverage: "Cobertura y frescura", compare_periods: "Comparación de períodos", rank_posts: "Ranking", overview: "Resumen",
  timeseries: "Serie temporal", compare_formats: "Formatos", post_performance: "Publicación", attention: "Atención (agregado)", definitions: "Definiciones",
}

export function AiTab({ scope, scopes }: TabProps) {
  const [question, setQuestion] = useState("")
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<SocialApiError | null>(null)
  const [openRun, setOpenRun] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const history = useSocialData<HistoryRow[]>(`/api/admin/social/analyses${scope.client_ids?.length ? `?client_id=${scope.client_ids[0]}` : ""}`)

  const clientLabel = scope.client_ids?.length ? scopes.clients.find((client) => client.id === scope.client_ids![0])?.name : "Toda la agencia"
  const accountLabel = scope.account_ids?.length ? scopes.accounts.find((account) => account.id === scope.account_ids![0])?.username : null
  const projectLabel = scope.project_ids?.length ? scopes.projects.find((project) => project.id === scope.project_ids![0])?.name : null

  const run = async () => {
    controller.current = new AbortController()
    setRunning(true)
    setError(null)
    try {
      const result = await socialFetch<{ runId: string; status: string; error?: string }>("/api/admin/social/analyses", {
        method: "POST", json: { question, scope }, signal: controller.current.signal,
      })
      if (result.status !== "completed") setError(new SocialApiError(0, result.status, result.error ?? "El análisis no se completó"))
      setOpenRun(result.runId)
      history.reload()
    } catch (failure) {
      if ((failure as Error).name === "AbortError") setError(new SocialApiError(0, "cancelled", "Análisis cancelado"))
      else setError(failure as SocialApiError)
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="grid gap-x-8 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0">
        <Panel first title="Preguntar sobre las métricas">
          <textarea aria-label="Pregunta" value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} maxLength={2000} placeholder="¿Qué querés entender?" className={cn(INPUT, "py-2")} />
          <p className="mt-1.5 text-[12px] text-sys-dim">
            Sobre <span className="text-sys-soft">{clientLabel}</span>{projectLabel ? ` · proyecto ${projectLabel}` : ""}{accountLabel ? ` · @${accountLabel}` : ""}{scope.platforms?.length ? ` · ${scope.platforms.join(", ")}` : ""}, del {scope.from} al {scope.to}, hora de Córdoba.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={running} disabled={question.trim().length < 3} onClick={run}>{running ? "Analizando…" : "Analizar"}</Button>
            {running && <Button variant="ghost" onClick={() => controller.current?.abort()}>Cancelar</Button>}
          </div>
          {running && <p role="status" className="mt-2 text-[12px] text-sys-dim">Consultando métricas, comparando y verificando cada cifra contra la evidencia…</p>}
          <ErrorState error={error} className="mt-3" />
          {!openRun && (
            <>
              <h3 className="mb-1.5 mt-6 text-[12px] text-sys-dim">Para empezar</h3>
              <ul className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")}>
                {SUGGESTED.map((text) => (
                  <li key={text}><button type="button" onClick={() => setQuestion(text)} className="min-h-11 w-full px-3 py-2 text-left text-[13px] text-sys-soft transition-colors hover:bg-sys-hover hover:text-sys-strong focus-visible:!outline-offset-[-2px]">{text}</button></li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-4 max-w-[75ch] text-[12px] text-sys-dim">La IA solo lee las métricas de Quepia. No recibe mensajes directos, notas internas ni credenciales, y no puede publicar, responder ni activar reglas.</p>
        </Panel>
        {openRun && <AnalysisReport key={openRun} runId={openRun} />}
      </div>
      <Panel first title="Análisis anteriores" className="border-t border-sys-line pt-6 lg:border-0 lg:pt-0">
        {history.loading && !history.data ? <Loading /> : <ErrorState error={history.error} onRetry={history.reload} />}
        {history.data?.length === 0 && <p className="text-[13px] text-sys-dim">Todavía no hay análisis.</p>}
        <ul className="-mx-2 space-y-0.5">
          {history.data?.map((row) => (
            <li key={row.id}>
              <button type="button" aria-pressed={openRun === row.id} onClick={() => setOpenRun(row.id)} className={cn("w-full rounded-md px-2 py-2 text-left transition-colors hover:bg-sys-line/60", openRun === row.id && "bg-sys-line/60")}>
                <span className="line-clamp-2 text-[13px] text-sys-strong">{row.question}</span>
                <span className="mt-0.5 block text-[12px] text-sys-dim">{formatDateTime(row.started_at)} · {row.actor_name}{row.status !== "completed" && <span className={cn(row.status === "failed" && "text-sys-danger")}> · {RUN_LABEL[row.status] ?? row.status}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}

function Findings({ title, items, onRef }: { title: string; items: Item[]; onRef: (seq: number) => void }) {
  if (!items.length) return null
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] font-semibold text-sys-strong">{title}</h3>
      <ul className="divide-y divide-sys-line border-y border-sys-line">
        {items.map((item, index) => (
          <li key={index} className="py-2.5 text-[13px] text-sys-soft">
            <p className="max-w-[75ch]">
              {item.statement}
              {item.evidence_refs.map((ref) => (
                <button key={ref} type="button" onClick={() => onRef(ref)} aria-label={`Ver evidencia ${ref}`} className="ml-1 rounded px-1 text-[12px] tabular-nums text-sys-accent hover:underline [@media(pointer:coarse)]:px-2 [@media(pointer:coarse)]:py-2">[{ref}]</button>
              ))}
            </p>
            {item.rationale && <p className="mt-1 max-w-[75ch] text-[12px] text-sys-dim">Por qué: {item.rationale}</p>}
            {item.evaluation_metric && <p className="text-[12px] text-sys-dim">Cómo evaluarlo: {item.evaluation_metric}</p>}
            {item.success_criterion && <p className="text-[12px] text-sys-dim">Criterio de éxito: {item.success_criterion}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function AnalysisReport({ runId }: { runId: string }) {
  const stored = useSocialData<Stored>(`/api/admin/social/analyses/${runId}`)
  const [evidenceOpen, setEvidenceOpen] = useState<number | null>(null)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<SocialApiError | null>(null)
  if (stored.loading && !stored.data) return <Loading label="Cargando análisis" />
  if (!stored.data) return <ErrorState error={stored.error} onRetry={stored.reload} />
  const { run, evidence, insights } = stored.data
  const report = run.result
  const review = async (id: string, status: string) => {
    setReviewing(id)
    setReviewError(null)
    try {
      await socialFetch(`/api/admin/social/insights/${id}`, { method: "PATCH", json: { status } })
      stored.reload()
    } catch (failure) {
      setReviewError(failure instanceof SocialApiError ? failure : new SocialApiError(0, "network", "No se pudo guardar. Reintentá."))
    } finally { setReviewing(null) }
  }
  const followUps = insights.filter((insight) => insight.kind === "recommendation" || insight.kind === "experiment")
  return (
    <Panel title={run.question} description={`${formatDateTime(run.started_at)} · ${run.actor_name}`}>
      {run.error && <p className="mb-3 text-[13px] text-sys-danger">{run.error}</p>}
      {report && (
        <div className="space-y-6">
          <div>
            <p className="max-w-[75ch] text-[13px] leading-6 text-sys-strong">{report.summary}</p>
            <p className={cn("mt-1 text-[12px]", report.data_sufficiency === "suficiente" ? "text-sys-dim" : "text-sys-warn")}>
              Evidencia {report.data_sufficiency}{report.removed_findings ? ` · ${report.removed_findings} hallazgo(s) retirado(s) por cifras no rastreables` : ""}
            </p>
          </div>
          <Findings title="Hallazgos (hechos verificables)" items={report.findings} onRef={setEvidenceOpen} />
          <Findings title="Interpretaciones posibles (hipótesis)" items={report.interpretations} onRef={setEvidenceOpen} />
          <Findings title="Recomendaciones" items={report.recommendations} onRef={setEvidenceOpen} />
          <Findings title="Próximo experimento" items={report.next_experiments} onRef={setEvidenceOpen} />
          <Findings title="Limitaciones" items={report.limitations} onRef={setEvidenceOpen} />
        </div>
      )}
      {followUps.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-1.5 text-[13px] font-semibold text-sys-strong">Seguimiento de recomendaciones</h3>
          <ul className="divide-y divide-sys-line border-y border-sys-line">
            {followUps.map((insight) => (
              <li key={insight.id} className="flex flex-col gap-2 py-2 text-[13px] sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 text-sys-soft">{insight.statement}</span>
                <span className="flex shrink-0 gap-1" role="group" aria-label="Decisión">
                  {["accepted", "rejected", "done"].map((status) => (
                    <Button key={status} variant="ghost" aria-pressed={insight.review_status === status} disabled={reviewing === insight.id} onClick={() => void review(insight.id, status)}
                      className={cn("px-2", insight.review_status === status && "bg-sys-line font-medium text-sys-strong")}>
                      {REVIEW_LABEL[status]}
                    </Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <ErrorState error={reviewError} className="mt-2" />
        </section>
      )}
      <details className="mt-6 text-[12px] text-sys-dim" open={evidenceOpen !== null}>
        <summary className="w-fit cursor-pointer py-1 hover:text-sys-strong">Evidencia y datos técnicos ({evidence.length} consultas)</summary>
        <p className="mt-1">Modelo {run.model ?? "—"}{run.prompt_version ? ` · ${run.prompt_version}` : ""} · tokens {run.input_tokens ?? "—"}/{run.output_tokens ?? "—"} · {run.estimated_cost_usd !== null ? `USD ${run.estimated_cost_usd}` : "costo no configurado"}</p>
        <ul className="mt-2 divide-y divide-sys-line border-y border-sys-line">
          {evidence.map((item) => (
            <li key={item.seq} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <span className="text-[13px] text-sys-soft">[{item.seq}] {OP_LABEL[item.op] ?? item.op}</span>
                <span className="flex items-center gap-2">datos al {formatDateTime(item.evidence?.data_as_of as string)} · {item.query_hash?.slice(0, 10)}
                  <Button variant="ghost" className="px-2 text-[12px]" aria-expanded={evidenceOpen === item.seq} onClick={() => setEvidenceOpen(evidenceOpen === item.seq ? null : item.seq)}>{evidenceOpen === item.seq ? "Ocultar" : "Ver datos"}</Button>
                </span>
              </div>
              {evidenceOpen === item.seq && <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-sys-column p-3 text-[11px] text-sys-soft">{JSON.stringify({ params: item.params, result: item.result }, null, 2)}</pre>}
            </li>
          ))}
        </ul>
      </details>
    </Panel>
  )
}
