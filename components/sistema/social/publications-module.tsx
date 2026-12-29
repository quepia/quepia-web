"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CalendarDays, RefreshCw, X } from "lucide-react"
import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import { ZernioPublishingPanel } from "../quepia/zernio-publishing-panel"
import { relativeAge, socialFetch } from "./social-api"
import { Button, Empty, Loading, Panel, Select } from "./social-ui"

type Publication = {
  id: string; zernio_post_id: string | null; project_id: string; task_id: string; content: string; scheduled_for: string | null
  timezone: string; status: string; account_ids: string[]; error_message: string | null
  created_at: string; updated_at: string; last_verified_at: string | null; last_sync_error: string | null
  task: { titulo: string; task_type: string | null } | null; project: { nombre: string } | null
  platform_results: Array<{ platform?: string; status?: string; errorMessage?: string; platformPostUrl?: string; postUrl?: string }> | null
}
type Account = { zernio_account_id: string; username: string | null; display_name: string | null; platform: string }
type Result = {
  publications: Publication[]; accounts: Account[]; total: number
  verification: { oldest: string | null; pending: boolean; failing: number }
}
type Verification = { failed: number; changes: Array<{ title: string; status: string }> }
const LABELS: Record<string, string> = { pending: "Pendiente en Zernio", preparing: "Preparando", draft: "Borrador", scheduled: "Programada", publishing: "Publicando", published: "Publicada correctamente", partial: "Publicación parcial", failed: "Fallida", cancelled: "Cancelada" }
const ACTIVE = ["preparing", "scheduled", "publishing", "partial"]
function date(value: string | null, timezone?: string) {
  return value ? new Date(value).toLocaleString("es-AR", { timeZone: timezone || "America/Argentina/Cordoba", dateStyle: "medium", timeStyle: "short" }) : "Sin horario"
}
const message = (failure: unknown, fallback: string) => failure instanceof Error ? friendlyZernioError(failure.message) : fallback
const titleOf = (item: Publication) => item.task?.titulo || item.project?.nombre || "esta tarea"

export function PublicationsModule() {
  const { confirm } = useConfirm()
  const { toast } = useToast()
  const [data, setData] = useState<Result | null>(null)
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState("scheduled")
  const [account, setAccount] = useState("")
  const [search, setSearch] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [error, setError] = useState("")
  const [verifyError, setVerifyError] = useState("")
  const [loading, setLoading] = useState(true)
  const [verifying, setVerifying] = useState(false)
  const [acting, setActing] = useState<string | null>(null)
  const [open, setOpen] = useState<{ item: Publication; reuse: boolean } | null>(null)
  const generation = useRef(0)
  const verifyInFlight = useRef(false)
  const dialog = useDialog<HTMLDivElement>(Boolean(open), () => setOpen(null))

  // La lista sale de la base: no espera a Zernio y conserva lo anterior mientras carga.
  const load = useCallback(async () => {
    const request = ++generation.current
    setLoading(true)
    try {
      const next = await socialFetch<Result>(`/api/admin/social/publications?${new URLSearchParams({ page: String(page), status, account, search: searchQuery })}`)
      if (request !== generation.current) return
      setData(next)
      setError("")
    } catch (failure) {
      if (request === generation.current) setError(message(failure, "No se pudieron cargar las publicaciones"))
    } finally { if (request === generation.current) setLoading(false) }
  }, [page, status, account, searchQuery])
  const latestLoad = useRef(load)
  useEffect(() => { latestLoad.current = load; void load() }, [load])
  useEffect(() => {
    const timer = setTimeout(() => { setSearchQuery((current) => { if (current !== search) setPage(0); return search }) }, 300)
    return () => clearTimeout(timer)
  }, [search])

  const verify = useCallback(async (force: boolean) => {
    if (verifyInFlight.current) return
    verifyInFlight.current = true
    setVerifying(true)
    try {
      const result = await socialFetch<Verification>("/api/admin/social/publications", { method: "POST", json: { force } })
      setVerifyError("")
      for (const change of result.changes) {
        toast({ title: `${change.title}: ${LABELS[change.status] || change.status}`, variant: change.status === "published" ? "success" : "error" })
      }
      await latestLoad.current()
    } catch (failure) {
      setVerifyError(message(failure, "No se pudo consultar a Zernio"))
    } finally { verifyInFlight.current = false; setVerifying(false) }
  }, [toast])
  useEffect(() => { void verify(false) }, [verify])
  useVisiblePolling(() => verify(false), 180_000)

  const accounts = useMemo(() => new Map(data?.accounts.map((item) => [item.zernio_account_id, item]) || []), [data])
  const rows = data?.publications || []
  async function act(item: Publication, action: "cancel" | "retry" | "check") {
    if (action === "cancel" && !await confirm({
      title: "¿Cancelar la publicación?",
      description: `“${titleOf(item)}” no se va a publicar. Después podés reutilizarla como nueva.`,
      confirmText: "Cancelar publicación", cancelText: "Volver", tone: "danger",
    })) return
    if (action === "retry" && !await confirm({
      title: "¿Reintentar la publicación?",
      description: `Se vuelve a enviar “${titleOf(item)}” a las cuentas donde falló.`,
      confirmText: "Reintentar", cancelText: "Volver",
    })) return
    setActing(item.id)
    try {
      const { publication } = await socialFetch<{ publication: { status: string } }>(`/api/zernio/publications/${encodeURIComponent(item.id)}`, action === "cancel" ? { method: "DELETE" } : { method: "POST", json: { action: "retry" } })
      const failed = ["failed", "partial"].includes(publication.status)
      toast({ title: action === "cancel" ? "Publicación cancelada" : `Zernio respondió: ${LABELS[publication.status] || publication.status}`, variant: failed ? "error" : "success" })
    } catch (failure) {
      toast({ title: action === "cancel" ? "No se canceló" : action === "check" ? "Todavía sin confirmar" : "No se reintentó", description: message(failure, "Actualizá la lista y probá de nuevo."), variant: "error" })
    } finally { setActing(null); void load() }
  }
  const freshness = data?.verification
  return <div className="h-full flex-1 overflow-auto bg-[#0a0a0a] p-4 text-white sm:p-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold"><CalendarDays className="h-5 w-5" />Publicaciones</h1>
        <p role="status" className="mt-1 text-sm text-white/50">
          {verifying ? "Consultando a Zernio…" : freshness?.pending
            ? freshness.oldest ? `Pendientes verificadas con Zernio ${relativeAge(freshness.oldest)}` : "Hay envíos pendientes sin verificar"
            : "Sin envíos pendientes"} · horario de Argentina
        </p>
      </div>
      <Button disabled={verifying} onClick={() => void verify(true)}><RefreshCw className={`mr-2 h-4 w-4 ${verifying ? "animate-spin" : ""}`} />Verificar con Zernio</Button>
    </div>
    {error && <p role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-400/20 p-3 text-sm text-red-200">{error}<button className="underline" onClick={() => void load()}>Reintentar</button></p>}
    {(verifyError || Boolean(freshness?.failing)) && <p role="alert" className="mb-4 rounded-lg border border-amber-400/20 p-3 text-sm text-amber-200">
      {verifyError ? `No se pudo verificar con Zernio: ${verifyError}` : `${freshness!.failing} envío(s) no se pudieron verificar.`} Mostramos el último estado conocido.
    </p>}
    <Panel title="Agenda de publicaciones" description={data ? `${data.total || 0} envío(s) con estos filtros.` : undefined}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-white/50">Buscar tarea, proyecto, cuenta o copy<input className="h-8 rounded-md border border-white/10 bg-[#141414] px-3 text-sm text-white" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ej. Brandalise" /></label>
        <Select label="Estado" value={status} onChange={(value) => { setStatus(value); setPage(0) }} options={[{ value: "", label: "Todos" }, ...Object.entries(LABELS).filter(([value]) => value !== "pending").map(([value, label]) => ({ value, label }))]} />
        <Select label="Cuenta" value={account} onChange={(value) => { setAccount(value); setPage(0) }} options={[{ value: "", label: "Todas" }, ...(data?.accounts || []).map((item) => ({ value: item.zernio_account_id, label: `${item.display_name || item.username || "Cuenta"} · ${item.platform}` }))]} />
      </div>
      {!data ? loading && <Loading label="Cargando publicaciones" /> : rows.length === 0 ? <Empty>{loading ? "Buscando…" : "No hay publicaciones con estos filtros."}</Empty> : <div aria-busy={loading} className={`space-y-3 transition-opacity ${loading ? "opacity-60" : ""}`}>{rows.map((item) => {
        const busy = acting === item.id
        const unconfirmed = item.status === "preparing" && !item.zernio_post_id
        return <article key={item.id} className="rounded-lg border border-white/10 bg-white/[0.02] p-4">
          <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-medium">{item.task?.titulo || "Tarea eliminada"}</h2><p className="text-xs text-white/50">{item.project?.nombre || "Proyecto"}</p></div><span className={`text-sm ${item.status === "published" ? "text-emerald-300" : ["failed", "partial"].includes(item.status) ? "text-red-300" : item.status === "cancelled" ? "text-white/50" : "text-amber-200"}`}>{unconfirmed ? "Sin confirmar" : LABELS[item.status] || item.status}</span></div>
          <p className="mt-1 text-xs text-white/40">Enviado a Zernio: {date(item.created_at)}{ACTIVE.includes(item.status) && item.last_verified_at ? ` · verificado ${relativeAge(item.last_verified_at)}` : ""}</p>
          {ACTIVE.includes(item.status) && item.last_sync_error && <p className="mt-1 flex items-start gap-1 text-xs text-amber-200"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />Sin verificar: {friendlyZernioError(item.last_sync_error)}</p>}
          <div className="my-2 flex flex-wrap gap-2">{item.account_ids.map((id) => { const a = accounts.get(id); return <span key={id} className="rounded-md bg-white/5 px-2 py-1 text-xs">{a?.display_name || (a?.username ? `@${a.username}` : "Cuenta no disponible")} · {a?.platform || "Red social"}</span> })}</div>
          {item.scheduled_for && <p className="text-sm text-white/70">{item.status === "scheduled" ? "Sale" : "Horario"}: {date(item.scheduled_for, item.timezone)}</p>}
          <p className="mt-2 whitespace-pre-wrap break-words text-sm text-white/60">{item.content || "Sin copy"}</p>
          {item.error_message && <p className="mt-2 text-sm text-red-300">{friendlyZernioError(item.error_message)}</p>}
          <div className="mt-2 space-y-1">{(item.platform_results || []).map((result, index) => { const url = result.platformPostUrl || result.postUrl; return <p key={index} className="text-xs text-white/50">{result.platform} {result.status ? `· ${LABELS[result.status] || result.status}` : ""} {result.errorMessage && result.errorMessage !== item.error_message && <span className="text-red-300">{friendlyZernioError(result.errorMessage)}</span>} {url && /^https:\/\//i.test(url) && <a href={url} target="_blank" rel="noopener noreferrer" className="underline">Ver publicación</a>}</p> })}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {["draft", "scheduled"].includes(item.status) && <><Button disabled={busy} onClick={() => setOpen({ item, reuse: false })}>Editar publicación</Button><Button disabled={busy} onClick={() => void act(item, "cancel")}>{busy ? "Cancelando…" : "Cancelar"}</Button></>}
            {["failed", "partial"].includes(item.status) && item.zernio_post_id && <Button disabled={busy} onClick={() => void act(item, "retry")}>{busy ? "Reintentando…" : "Reintentar"}</Button>}
            {unconfirmed && <Button disabled={busy} onClick={() => void act(item, "check")}>{busy ? "Consultando…" : "Consultar a Zernio"}</Button>}
            {(item.status === "cancelled" || (item.status === "failed" && !item.zernio_post_id)) && item.task && <Button onClick={() => setOpen({ item, reuse: true })}>Reutilizar como nueva</Button>}
          </div>
        </article>
      })}</div>}
      <div className="mt-4 flex items-center justify-between gap-3 text-xs text-white/50"><span>Página {page + 1} · hasta 100 publicaciones por página</span><div className="flex gap-2"><Button disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><Button disabled={loading || (page + 1) * 100 >= (data?.total || 0)} onClick={() => setPage(page + 1)}>Siguiente</Button></div></div>
    </Panel>
    {open && <div className="fixed inset-0 z-50 flex justify-end bg-black/70" ref={dialog} role="dialog" aria-modal="true" aria-label={open.reuse ? "Reutilizar publicación" : "Editar publicación"}><div className="h-full w-full max-w-3xl overflow-y-auto border-l border-white/10 bg-[#101010] p-5"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{open.reuse ? "Reutilizar" : "Editar"} · {open.item.task?.titulo}</h2><button data-autofocus aria-label="Cerrar editor" onClick={() => setOpen(null)}><X className="h-5 w-5" /></button></div><ZernioPublishingPanel key={open.item.id} taskId={open.item.task_id} projectId={open.item.project_id} socialCopy={open.item.content} initialPublicationId={open.item.id} reuseInitialPublication={open.reuse} initialPublicationType={open.item.task?.task_type === "story" ? "story" : "feed"} onPublished={() => { setOpen(null); void load() }} /></div></div>}
  </div>
}
