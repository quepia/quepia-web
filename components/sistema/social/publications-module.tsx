"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ExternalLink, RefreshCw, Search, X } from "lucide-react"
import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import { ZernioPublishingPanel } from "../quepia/zernio-publishing-panel"
import { relativeAge, socialFetch } from "./social-api"
import { cn } from "@/lib/sistema/utils"
import { Button, IconButton, INPUT, Page, PageHeader, Status, SURFACE, TabBar } from "../ui"
import { Empty, Loading, Notice, PLATFORM_LABEL, Select } from "./social-ui"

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
// Orden de lectura: lo que sale, lo que falló y después el resto.
const TABS = [
  { id: "scheduled", label: "Programadas" }, { id: "failed", label: "Fallidas" }, { id: "partial", label: "Parciales" },
  { id: "publishing", label: "Publicando" }, { id: "published", label: "Publicadas" }, { id: "draft", label: "Borradores" },
  { id: "preparing", label: "Preparando" }, { id: "cancelled", label: "Canceladas" }, { id: "", label: "Todas" },
]
const EMPTY: Record<string, string> = { scheduled: "No hay publicaciones programadas.", failed: "No hay publicaciones fallidas.", partial: "Ninguna quedó publicada a medias." }
const ACTIVE = ["preparing", "scheduled", "publishing", "partial"]
function date(value: string | null, timezone?: string) {
  return value ? new Date(value).toLocaleString("es-AR", { timeZone: timezone || "America/Argentina/Cordoba", dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) : "Sin horario"
}
const zone = (timezone?: string) => timezone || "America/Argentina/Cordoba"
const dayKey = (value: string, timezone?: string) => new Date(value).toLocaleDateString("en-CA", { timeZone: zone(timezone) })
const time = (value: string, timezone?: string) => new Date(value).toLocaleTimeString("es-AR", { timeZone: zone(timezone), hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
/** "Hoy, martes 29 de diciembre" */
function dayTitle(value: string, timezone?: string) {
  const key = dayKey(value, timezone)
  const name = new Date(value).toLocaleDateString("es-AR", { timeZone: zone(timezone), weekday: "long", day: "numeric", month: "long" })
  if (key === dayKey(new Date().toISOString(), timezone)) return `Hoy, ${name}`
  if (key === dayKey(new Date(Date.now() + 86_400_000).toISOString(), timezone)) return `Mañana, ${name}`
  return name.charAt(0).toUpperCase() + name.slice(1)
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
  // La agenda se agrupa por día; el resto viene por fecha de envío, sin reordenar.
  const groups: { title: string | null; items: Publication[] }[] = []
  for (const item of rows) {
    const title = status === "scheduled" ? item.scheduled_for ? dayTitle(item.scheduled_for, item.timezone) : "Sin horario" : null
    const last = groups.at(-1)
    if (last && last.title === title) last.items.push(item)
    else groups.push({ title, items: [item] })
  }
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 100))

  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[#0a0a0a]">
    <Page>
      <PageHeader
        title="Publicaciones"
        description={<span role="status">
          {verifying ? "Consultando a Zernio…" : freshness?.pending
            ? freshness.oldest ? `Estados verificados con Zernio ${relativeAge(freshness.oldest)}` : "Hay envíos pendientes sin verificar"
            : "Sin envíos pendientes"} · Hora de Argentina
        </span>}
        actions={<Button disabled={verifying} onClick={() => void verify(true)}><RefreshCw className={cn("h-3.5 w-3.5", verifying && "animate-spin")} aria-hidden />Verificar con Zernio</Button>}
      />
      {error && <Notice tone="danger" className="mb-4" action={<Button onClick={() => void load()}>Reintentar</Button>}>{error}</Notice>}
      {(verifyError || Boolean(freshness?.failing)) && <Notice tone="warn" className="mb-4">
        {verifyError ? `No se pudo verificar con Zernio: ${verifyError}` : freshness!.failing === 1 ? "1 envío no se pudo verificar." : `${freshness!.failing} envíos no se pudieron verificar.`} Mostramos el último estado conocido.
      </Notice>}

      <TabBar label="Estado" items={TABS.map((item) => ({ ...item, count: item.id === status && data && !loading ? data.total || 0 : undefined }))} value={status} onChange={(value) => { setStatus(value); setPage(0) }} />
      <div className="my-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 sm:w-80">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sys-dim" aria-hidden />
          <input type="search" aria-label="Buscar tarea, proyecto, cuenta o copy" className={cn(INPUT, "h-8 py-0 pl-8 [@media(pointer:coarse)]:h-10")} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar tarea, proyecto, cuenta o copy" />
        </div>
        <Select inline label="Cuenta" value={account} onChange={(value) => { setAccount(value); setPage(0) }} options={[{ value: "", label: "Todas las cuentas" }, ...(data?.accounts || []).map((item) => ({ value: item.zernio_account_id, label: `${item.display_name || item.username || "Cuenta"} · ${PLATFORM_LABEL[item.platform] ?? item.platform}` }))]} />
      </div>

      {!data ? loading && <Loading label="Cargando publicaciones" /> : rows.length === 0
        ? <Empty hint={!loading && (search || account) ? "Probá con otra búsqueda o con todas las cuentas." : !loading && status === "scheduled" ? "Se programan desde la tarea, con «Publicar con Zernio»." : undefined}>{loading ? "Buscando…" : search || account ? "No hay publicaciones con estos filtros." : EMPTY[status] ?? "No hay publicaciones en este estado."}</Empty>
        : <div aria-busy={loading} className={cn("space-y-5 transition-opacity", loading && "opacity-60")}>
          {groups.map((group) => <section key={group.items[0].id}>
            {group.title && <h2 className="mb-2 text-[13px] font-semibold text-sys-strong">{group.title} <span className="ml-1 font-normal tabular-nums text-sys-dim">{group.items.length}</span></h2>}
            <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
              {group.items.map((item) => <PublicationRow key={item.id} item={item} accounts={accounts} filter={status} busy={acting === item.id} onAct={(action) => void act(item, action)} onOpen={(reuse) => setOpen({ item, reuse })} />)}
            </ul>
          </section>)}
        </div>}

      {data && (page > 0 || pages > 1) && <div className="mt-4 flex items-center justify-between gap-3 text-[12px] tabular-nums text-sys-dim"><span>Página {page + 1} de {pages}</span><div className="flex gap-2"><Button disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><Button disabled={loading || (page + 1) * 100 >= (data?.total || 0)} onClick={() => setPage(page + 1)}>Siguiente</Button></div></div>}
    </Page>

    {/* Panel lateral: tocar afuera no cierra, para no perder lo que se está editando. */}
    {open && <div className="fixed inset-0 z-50 flex justify-end bg-black/60" ref={dialog} role="dialog" aria-modal="true" aria-label={open.reuse ? "Reutilizar publicación" : "Editar publicación"}>
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-sys-line bg-sys-panel">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-sys-line py-3 pl-4 pr-3 sm:pl-6">
          <h2 className="min-w-0 truncate text-[15px] font-semibold text-sys-strong">{open.reuse ? "Reutilizar" : "Editar"} · {open.item.task?.titulo}</h2>
          <IconButton data-autofocus label="Cerrar editor" onClick={() => setOpen(null)}><X className="h-4 w-4" /></IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <ZernioPublishingPanel key={open.item.id} taskId={open.item.task_id} projectId={open.item.project_id} socialCopy={open.item.content} initialPublicationId={open.item.id} reuseInitialPublication={open.reuse} initialPublicationType={open.item.task?.task_type === "story" ? "story" : "feed"} onPublished={() => { setOpen(null); void load() }} />
        </div>
      </div>
    </div>}
  </div>
}

function PublicationRow({ item, accounts, filter, busy, onAct, onOpen }: {
  item: Publication
  accounts: Map<string, Account>
  filter: string
  busy: boolean
  onAct: (action: "cancel" | "retry" | "check") => void
  onOpen: (reuse: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const unconfirmed = item.status === "preparing" && !item.zernio_post_id
  const failed = ["failed", "partial"].includes(item.status)
  const when = item.scheduled_for || item.created_at
  const results = item.platform_results || []
  const links = results.flatMap((result) => {
    const url = result.platformPostUrl || result.postUrl
    return url && /^https:\/\//i.test(url) ? [{ url, platform: result.platform }] : []
  })
  const failures = results.filter((result) => result.errorMessage && result.errorMessage !== item.error_message)
  const label = unconfirmed ? "Sin confirmar" : item.status === "published" ? "Publicada" : LABELS[item.status] || item.status
  const canEdit = ["draft", "scheduled"].includes(item.status)
  const canRetry = failed && Boolean(item.zernio_post_id)
  const canReuse = (item.status === "cancelled" || (item.status === "failed" && !item.zernio_post_id)) && Boolean(item.task)
  return <li className="grid gap-x-4 gap-y-2 px-3 py-3 text-[13px] sm:grid-cols-[84px_minmax(0,1fr)_auto] sm:px-4">
    <p className="tabular-nums sm:pt-px">
      {filter === "scheduled"
        ? <span className="text-[15px] font-semibold leading-5 text-sys-strong">{item.scheduled_for ? time(item.scheduled_for, item.timezone) : "—"}</span>
        : <span className="flex gap-2 text-sys-soft sm:block"><span className="block">{new Date(when).toLocaleDateString("es-AR", { timeZone: zone(item.timezone), day: "numeric", month: "short" }).replace(".", "")}</span><span className="block text-sys-dim">{time(when, item.timezone)}</span></span>}
    </p>

    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="min-w-0 break-words font-medium text-sys-strong">{item.task?.titulo || "Tarea eliminada"}</h3>
        {(filter !== item.status || unconfirmed) && <Status tone={item.status === "published" ? "ok" : failed ? "danger" : unconfirmed ? "warn" : item.status === "scheduled" ? "default" : "dim"}>{label}</Status>}
      </div>
      <p className="mt-0.5 break-words text-sys-soft">
        {item.account_ids.map((id) => { const found = accounts.get(id); return `${found?.display_name || (found?.username ? `@${found.username}` : "Cuenta no disponible")} · ${found ? PLATFORM_LABEL[found.platform] ?? found.platform : "Red social"}` }).join(", ") || "Sin cuentas"}
        <span className="text-sys-dim"> — {item.project?.nombre || "Proyecto"}</span>
      </p>
      {item.error_message && <p className="mt-1.5 break-words text-sys-danger">{friendlyZernioError(item.error_message)}</p>}
      {failures.map((result, index) => <p key={index} className="mt-1 break-words text-sys-danger">{result.platform ? `${PLATFORM_LABEL[result.platform] ?? result.platform}: ` : ""}{friendlyZernioError(result.errorMessage!)}</p>)}
      {ACTIVE.includes(item.status) && item.last_sync_error && <p className="mt-1.5 break-words text-sys-warn">Sin verificar: {friendlyZernioError(item.last_sync_error)}</p>}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="mt-1.5 flex w-full items-start gap-1.5 text-left text-sys-dim hover:text-sys-strong [@media(pointer:coarse)]:min-h-10">
        <ChevronDown className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 transition-transform", expanded && "rotate-180")} aria-hidden />
        <span className={cn("min-w-0 break-words", expanded ? "whitespace-pre-wrap text-sys-soft" : "line-clamp-1")}>{item.content || "Sin copy"}</span>
      </button>
      {expanded && <div className="mt-2 space-y-0.5 pl-5 text-[12px] text-sys-dim">
        {item.scheduled_for && <p>{item.status === "scheduled" ? "Sale" : "Horario"}: {date(item.scheduled_for, item.timezone)}</p>}
        <p>Enviada a Zernio: {date(item.created_at)}{ACTIVE.includes(item.status) && item.last_verified_at ? ` · verificada ${relativeAge(item.last_verified_at)}` : ""}</p>
        {results.map((result, index) => <p key={index}>{PLATFORM_LABEL[result.platform ?? ""] ?? result.platform ?? "Red social"}{result.status ? `: ${LABELS[result.status] || result.status}` : ""}</p>)}
      </div>}
      {links.length > 0 && <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sys-accent hover:underline [@media(pointer:coarse)]:min-h-10">Ver{link.platform ? ` en ${PLATFORM_LABEL[link.platform] ?? link.platform}` : " publicación"}<ExternalLink className="h-3 w-3" aria-hidden /></a>)}</p>}
    </div>

    {(canEdit || canRetry || unconfirmed || canReuse) && <div className="flex flex-wrap items-start gap-1 sm:justify-end">
      {canEdit && <><Button disabled={busy} onClick={() => onOpen(false)}>Editar</Button><Button variant="ghost" disabled={busy} onClick={() => onAct("cancel")}>{busy ? "Cancelando…" : "Cancelar"}</Button></>}
      {canRetry && <Button disabled={busy} onClick={() => onAct("retry")}>{busy ? "Reintentando…" : "Reintentar"}</Button>}
      {unconfirmed && <Button disabled={busy} onClick={() => onAct("check")}>{busy ? "Consultando…" : "Consultar a Zernio"}</Button>}
      {canReuse && <Button onClick={() => onOpen(true)}>Reutilizar como nueva</Button>}
    </div>}
  </li>
}
