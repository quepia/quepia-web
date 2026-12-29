"use client"

import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"

import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, Lock, Send } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { formatDateTime, paramsQuery, relativeAge, socialFetch, useSocialData, SocialApiError } from "../social-api"
import { EmptyState, INPUT, SURFACE } from "../../ui"
import { Button, Checkbox, ErrorState, Loading, Metrics, PLATFORM_LABEL, Select } from "../social-ui"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import type { TabProps } from "../social-module"

type ThreadRow = {
  id: string; kind: "dm" | "comment"; platform: string; participant_name: string | null; participant_username: string | null
  attention_status: string; assignee_id: string | null; pending_since: string | null; last_activity_at: string | null
  version: number; claimed_by: string | null; account_username: string | null; client_name: string; last_message: string | null
  post_caption: string | null; imported_as_historical: boolean
}
type ThreadDetail = {
  thread: ThreadRow & { account_id: string; project_id: string | null; external_thread_id: string; platform_post_id: string | null }
  account: { platform: string; username: string; is_active: boolean; needs_reconnection: boolean; permissions: string[] }
  client: { name: string }
  post: { permalink: string | null; caption_excerpt: string | null } | null
  projects: Array<{ id: string; name: string }>
  interactions: Array<{ id: string; external_id: string; direction: string; author_name: string | null; author_username: string | null; body: string | null; is_deleted: boolean; attachments: Array<{ type: string; original_type?: string }>; occurred_at: string; origin: string; sent_via: string | null; delivery_status: string | null; parent_external_id: string | null }>
  notes: Array<{ id: string; author_name: string; body: string; created_at: string }>
  events: Array<{ event: string; occurred_at: string }>
  outbox: Array<{ id: string; action_type: string; status: string; last_error: string | null; created_at: string }>
  assignable_admins: Array<{ id: string; name: string }>
}
type AttentionResult = { result: {
  pending_now: { threads: number; oldest_pending_minutes: number | null; unassigned: number }
  first_human_response_minutes: { median_wall: number | null; p90_wall: number | null; median_business: number | null; p90_business: number | null; within_target: number; target_minutes_business: number }
  first_automated_response_minutes: { median_wall: number | null; n: number }
  episodes_opened: number; episodes_with_human_response: number; episodes_answered_only_by_automation: number; episodes_first_answered_outside_quepia_unknown: number
  definitions: Record<string, string>
} }

const STATUS_LABEL: Record<string, string> = { new: "Nuevo", assigned: "Asignado", in_progress: "En atención", waiting: "Esperando respuesta", resolved: "Resuelto" }
const DELIVERY_LABEL: Record<string, string> = { sent: "enviado", delivered: "entregado", read: "leído", failed: "no entregado", pending: "enviando" }
const ORIGIN_LABEL: Record<string, string> = {
  contact: "Contacto", quepia_admin: "Admin (Quepia)", zernio_automation: "Automatización", zernio_human: "Humano en Zernio", external_unknown: "Autoría desconocida",
}

export function InboxTab({ scope }: TabProps) {
  const [status, setStatus] = useState("open")
  const [kind, setKind] = useState("")
  const [onlyMine, setOnlyMine] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const listParams = {
    ...scope,
    statuses: status === "open" ? ["new", "assigned", "in_progress", "waiting"] : status ? [status] : undefined,
    kinds: kind ? [kind] : undefined,
    only_mine: onlyMine,
  }
  delete (listParams as Record<string, unknown>).from
  delete (listParams as Record<string, unknown>).to
  const threads = useSocialData<{ threads: ThreadRow[] }>(`/api/admin/social/inbox?${paramsQuery(listParams)}`)
  const attention = useSocialData<AttentionResult>(`/api/admin/social/analytics?op=attention&${paramsQuery(scope)}`)
  const { reload } = threads

  useVisiblePolling(reload, 60_000, !threads.loading)

  const sla = attention.data?.result
  return (
    <div>
      {sla && (
        <Metrics className="mb-5" columns={5} items={[
          { label: "Sin responder", value: sla.pending_now.threads, tone: sla.pending_now.threads ? "warn" : "default", note: sla.pending_now.oldest_pending_minutes !== null ? `El más viejo: ${sla.pending_now.oldest_pending_minutes.toLocaleString("es-AR")} min` : undefined },
          { label: "Primera respuesta (min)", value: sla.first_human_response_minutes.median_business, note: "Mediana, horario laboral", definition: sla.definitions.human_response },
          { label: "Primera respuesta, p90 (min)", value: sla.first_human_response_minutes.p90_business, note: "Horario laboral" },
          { label: "Dentro del objetivo", value: `${sla.first_human_response_minutes.within_target}/${sla.episodes_with_human_response}`, note: `Hasta ${sla.first_human_response_minutes.target_minutes_business} min laborales` },
          { label: "Solo automatización", value: sla.episodes_answered_only_by_automation, definition: "atendidos por automatizaciones sin respuesta humana; se miden por separado." },
        ]} />
      )}
      <div className={cn("mb-3 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center", selected ? "hidden sm:flex" : "grid")}>
        <Select inline label="Estado" value={status} onChange={(value) => { setStatus(value); setSelected(null) }} options={[
          { value: "open", label: "Abiertos" }, { value: "new", label: "Nuevos" }, { value: "waiting", label: "Esperando" },
          { value: "resolved", label: "Resueltos" }, { value: "", label: "Todos los estados" },
        ]} />
        <Select inline label="Tipo" value={kind} onChange={(value) => { setKind(value); setSelected(null) }} options={[{ value: "", label: "Mensajes y comentarios" }, { value: "dm", label: "Mensajes" }, { value: "comment", label: "Comentarios" }]} />
        <Checkbox className="sm:ml-1" checked={onlyMine} onChange={(event) => { setOnlyMine(event.target.checked); setSelected(null) }}>Asignados a mí</Checkbox>
      </div>
      <div className={cn(SURFACE, "overflow-hidden lg:grid lg:h-[680px] lg:grid-cols-[300px_minmax(0,1fr)_260px]")}>
        <aside className={cn("min-h-0 flex-col border-sys-line lg:flex lg:border-r", selected ? "hidden" : "flex")} aria-label="Conversaciones">
          {threads.loading && !threads.data ? <Loading /> : <ErrorState className="m-3" error={threads.error} onRetry={threads.reload} />}
          {threads.data && threads.data.threads.length === 0 && <EmptyState title="No hay conversaciones" description="Probá con otro estado o con todos los clientes." />}
          <ul className="min-h-0 flex-1 divide-y divide-sys-line overflow-y-auto">
            {threads.data?.threads.map((thread) => (
              <li key={thread.id}>
                <button type="button" aria-pressed={selected === thread.id} onClick={() => setSelected(thread.id)} className={cn("w-full px-3 py-2.5 text-left transition-colors hover:bg-sys-hover focus-visible:!outline-offset-[-2px]", selected === thread.id && "bg-sys-line/60")}>
                  <span className="flex items-baseline justify-between gap-2 text-[13px]">
                    <span className="min-w-0 truncate font-medium text-sys-strong">{thread.participant_name || (thread.participant_username ? `@${thread.participant_username}` : "Participante")}</span>
                    {thread.pending_since && <span className="shrink-0 text-[12px] tabular-nums text-sys-warn">{relativeAge(thread.pending_since)}</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-sys-soft">{thread.last_message || thread.post_caption || "—"}</span>
                  <span className="mt-0.5 block truncate text-[12px] text-sys-dim">{thread.kind === "dm" ? "Mensaje" : "Comentario"} · {STATUS_LABEL[thread.attention_status]}{thread.claimed_by ? " · en respuesta" : ""} · {thread.client_name} @{thread.account_username}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        {selected ? <ThreadPanel key={selected} threadId={selected} onChanged={threads.reload} onBack={() => setSelected(null)} /> : (
          <div className="hidden items-center justify-center text-[13px] text-sys-dim lg:col-span-2 lg:flex">Elegí una conversación para verla.</div>
        )}
      </div>
    </div>
  )
}

function ThreadPanel({ threadId, onChanged, onBack }: { threadId: string; onChanged: () => void; onBack: () => void }) {
  const detail = useSocialData<ThreadDetail>(`/api/admin/social/threads/${threadId}`)
  const [text, setText] = useState("")
  const [note, setNote] = useState("")
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<SocialApiError | null>(null)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const data = detail.data
  const lastInbound = useMemo(() => [...(data?.interactions ?? [])].reverse().find((item) => item.direction === "inbound"), [data])

  // El envío termina del lado del servidor: mientras esté en curso se consulta
  // seguido, hasta 45 s. Después alcanza con el aviso y la actualización normal.
  const { reload } = detail
  const inFlight = data?.outbox.filter((item) => ["pending", "sending", "ambiguous"].includes(item.status)).map((item) => item.id).join(",") ?? ""
  const [slowFor, setSlowFor] = useState("")
  useEffect(() => {
    if (!inFlight) return
    const timer = setTimeout(() => setSlowFor(inFlight), 45_000)
    return () => clearTimeout(timer)
  }, [inFlight])
  const slow = Boolean(inFlight) && slowFor === inFlight
  useVisiblePolling(reload, slow ? 30_000 : 2_500, Boolean(inFlight) && !detail.loading)

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      detail.reload()
      onChanged()
    } catch (failure) {
      setError(failure instanceof SocialApiError ? failure : new SocialApiError(0, "error", "Error"))
      if (failure instanceof SocialApiError && failure.code === "version_conflict") detail.reload()
    } finally {
      setBusy(false)
    }
  }

  const back = <Button variant="ghost" className="-ml-1 px-2 lg:hidden" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden /> Conversaciones</Button>
  if (detail.loading && !data) return <div className="lg:col-span-2">{back}<Loading /></div>
  if (!data) return <div className="space-y-3 p-3 lg:col-span-2">{back}<ErrorState error={detail.error} onRetry={detail.reload} /></div>
  const thread = data.thread
  const canReply = data.account.is_active && !data.account.needs_reconnection
  const isComment = thread.kind === "comment"
  const privateAllowed = isComment && ["instagram", "facebook"].includes(data.account.platform)
  const send = (action: string) => act(async () => {
    await socialFetch(`/api/admin/social/threads/${threadId}/replies`, { method: "POST", json: {
      expected_version: thread.version, action, text, reply_to: replyTo ?? lastInbound?.external_id ?? null, request_id: requestId,
    } })
    setText("")
    setRequestId(crypto.randomUUID())
  })
  const update = (changes: Record<string, unknown>) => act(() => socialFetch(`/api/admin/social/threads/${threadId}`, { method: "PATCH", json: { expected_version: thread.version, changes } }))

  return (
    <>
      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="border-b border-sys-line px-4 py-3">
          {back}
          <h2 className="text-[13px] font-semibold text-sys-strong">{thread.participant_name || `@${thread.participant_username ?? "participante"}`}</h2>
          <p className="mt-0.5 text-[12px] text-sys-dim">{isComment ? "Comentarios públicos" : "Mensajes directos"} · {data.client.name} · {PLATFORM_LABEL[data.account.platform]} @{data.account.username}</p>
          {data.post?.caption_excerpt && <p className="mt-0.5 truncate text-[12px] text-sys-dim">Publicación: {data.post.caption_excerpt}</p>}
        </header>
        <ol className="max-h-[50svh] min-h-0 flex-1 space-y-2 overflow-y-auto p-4 lg:max-h-none" aria-label="Conversación" tabIndex={0}>
          {data.interactions.map((item) => (
            <li key={item.id} className={cn("w-fit max-w-[85%] rounded-lg px-3 py-2 text-[13px]", item.direction === "inbound" ? "border border-sys-line bg-sys-card" : "ml-auto bg-sys-line")}>
              <p className="mb-0.5 text-[12px] text-sys-dim">
                {item.direction === "inbound" ? (item.author_name || `@${item.author_username ?? "contacto"}`) : ORIGIN_LABEL[item.origin]}
                {" "}· {formatDateTime(item.occurred_at)}{item.delivery_status ? <span className={cn(item.delivery_status === "failed" && "text-sys-danger")}> · {DELIVERY_LABEL[item.delivery_status] ?? item.delivery_status}</span> : ""}
              </p>
              {item.is_deleted ? <em className="text-sys-dim">Mensaje eliminado por el remitente</em> : <p className="whitespace-pre-wrap break-words text-sys-strong">{item.body}</p>}
              {item.attachments.length > 0 && <p className="mt-1 text-[12px] text-sys-dim">Adjuntos: {item.attachments.map((attachment) => attachment.original_type || attachment.type).join(", ")}</p>}
              {isComment && item.direction === "inbound" && (
                <button type="button" aria-pressed={replyTo === item.external_id} onClick={() => setReplyTo(item.external_id)} className={cn("mt-1 text-[12px] hover:underline [@media(pointer:coarse)]:min-h-10", replyTo === item.external_id ? "font-medium text-sys-accent" : "text-sys-dim")}>{replyTo === item.external_id ? "Respondiendo a este" : "Responder a este"}</button>
              )}
            </li>
          ))}
        </ol>
        <div className="border-t border-sys-line p-3">
          <p className="mb-2 text-[12px] text-sys-dim">
            Respondés como <strong className="font-medium text-sys-strong">@{data.account.username}</strong> ({PLATFORM_LABEL[data.account.platform]}).{" "}
            {!canReply && <span className="text-sys-danger">La cuenta necesita reconexión: no se puede responder.</span>}
          </p>
          <textarea aria-label={isComment ? "Respuesta" : "Mensaje directo"} value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} rows={3} placeholder={isComment ? "Respuesta pública o privada…" : "Mensaje directo…"}
            className={cn(INPUT, "resize-none bg-sys-panel")} />
          <div className="mt-2 flex flex-wrap gap-2">
            {!isComment && <Button variant="primary" disabled={busy || !text.trim() || !canReply} onClick={() => send("send_dm")}><Send className="h-3.5 w-3.5" aria-hidden /> Enviar mensaje</Button>}
            {isComment && <Button variant="primary" disabled={busy || !text.trim() || !canReply} onClick={() => send("reply_comment")}><Send className="h-3.5 w-3.5" aria-hidden /> Responder en público</Button>}
            {privateAllowed && <Button disabled={busy || !text.trim() || !canReply} onClick={() => send("private_reply")} title="Una sola vez por comentario, dentro de 7 días">
              <Lock className="h-3.5 w-3.5" aria-hidden /> Responder en privado</Button>}
          </div>
          {data.outbox.filter((item) => item.status !== "sent").map((item) => (
            <p key={item.id} role="status" className={cn("mt-2 text-[12px]", item.status === "failed" ? "text-sys-danger" : "text-sys-warn")}>
              {item.status === "ambiguous" ? "Envío sin confirmar: se está conciliando con Zernio antes de permitir reenviar." : item.status === "failed" ? `No enviado: ${friendlyZernioError(item.last_error)}` : slow ? "Está tardando más de lo normal. Sigue en cola y se reintenta solo: no hace falta escribirlo de nuevo." : "Enviando…"}
            </p>
          ))}
          <ErrorState error={error} className="mt-2" />
        </div>
      </section>
      <aside aria-label="Atención" className="min-h-0 space-y-4 overflow-y-auto border-t border-sys-line p-3 lg:border-l lg:border-t-0">
        {thread.pending_since && <p className="text-[13px] text-sys-warn">Sin responder desde {formatDateTime(thread.pending_since)}</p>}
        <Select label="Estado" value={thread.attention_status} onChange={(value) => update({ status: value })}
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        <Select label="Responsable (solo admins globales)" value={thread.assignee_id ?? ""} onChange={(value) => update({ assignee_id: value || null })}
          options={[{ value: "", label: "Sin asignar" }, ...data.assignable_admins.map((admin) => ({ value: admin.id, label: admin.name }))]} />
        <Select label="Proyecto (opcional)" value={thread.project_id ?? ""} onChange={(value) => update({ project_id: value || null })}
          options={[{ value: "", label: "Sin proyecto" }, ...data.projects.map((project) => ({ value: project.id, label: project.name }))]} />
        <div className="border-t border-sys-line pt-3">
          <h3 className="text-[13px] font-semibold text-sys-strong">Notas internas</h3>
          <p className="mb-2 text-[12px] text-sys-dim">No se envían al cliente ni a la IA.</p>
          <ul className="mb-3 space-y-2">
            {data.notes.map((item) => (
              <li key={item.id} className="text-[13px] text-sys-soft">
                <p className="whitespace-pre-wrap break-words">{item.body}</p>
                <p className="text-[12px] text-sys-dim">{item.author_name} · {formatDateTime(item.created_at)}</p>
              </li>
            ))}
          </ul>
          <textarea aria-label="Nota interna" value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={5000} placeholder="Escribir una nota"
            className={cn(INPUT, "mb-2 resize-none bg-sys-panel")} />
          <Button disabled={busy || !note.trim()} onClick={() => act(async () => {
            await socialFetch(`/api/admin/social/threads/${threadId}/notes`, { method: "POST", json: { body: note } })
            setNote("")
          })}>Guardar nota</Button>
        </div>
        <details className="border-t border-sys-line pt-2 text-[12px] text-sys-dim">
          <summary className="cursor-pointer py-1 hover:text-sys-strong">Historial de atención</summary>
          <ul className="mt-1 space-y-0.5">{data.events.map((event, index) => <li key={index}>{formatDateTime(event.occurred_at)} · {event.event}</li>)}</ul>
        </details>
      </aside>
    </>
  )
}
