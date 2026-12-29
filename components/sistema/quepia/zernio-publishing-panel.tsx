"use client"

import dynamic from "next/dynamic"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, Crop, ExternalLink, Film, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Send, Sparkles, Timer, Trash2, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import { forgetPublishRequest, isUncertainPublish, publishRequestId } from "@/lib/zernio/publish-request"
import { defaultZernioMediaEdit, type ZernioMediaEdit } from "@/lib/zernio/media-formats"
import { ZERNIO_TIME_ZONE } from "@/lib/zernio/publishing-rules"
import { ReelCoverPanel } from "@/components/sistema/quepia/reel-cover-panel"
import {
  DEFAULT_INSTAGRAM_OPTIONS,
  InstagramPublishingOptions,
  type InstagramOptionsDraft,
} from "@/components/sistema/quepia/instagram-publishing-options"

const ZernioMediaPreparer = dynamic(
  () => import("@/components/sistema/quepia/zernio-media-preparer").then((module) => module.ZernioMediaPreparer),
  { ssr: false },
)

const CONNECT_PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "twitter", label: "X / Twitter" },
  { id: "threads", label: "Threads" },
] as const

const HOURS_24 = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"))
const MINUTES = Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0"))

type Account = {
  zernio_account_id: string
  platform: string
  username: string | null
  display_name: string | null
  is_active: boolean
  needs_reconnection: boolean
}

type Asset = {
  id: string
  name: string
  assetType: string
  approvalStatus: string
  currentVersion: number
  previewUrl: string | null
  fileType: string | null
  editable: boolean
  coverUrl: string | null
}

type Publication = {
  id: string
  zernio_post_id: string | null
  status: string
  scheduled_for: string | null
  platform_results: unknown
  error_message: string | null
  created_at: string
  content: string
  account_ids: string[]
  asset_ids: string[]
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {}
}

function instagramDraftFromPost(value: unknown): InstagramOptionsDraft {
  const post = record(value)
  const metadata = record(post.metadata)
  const instagram = record(metadata.instagramOptions)
  const audio = record(instagram.audioConfiguration)
  const trial = record(instagram.trialParams)
  const rawTags = Array.isArray(instagram.userTags) ? instagram.userTags : []
  return {
    ...DEFAULT_INSTAGRAM_OPTIONS,
    publicationType: instagram.contentType === "story" ? "story" : "feed",
    shareToFeed: instagram.shareToFeed !== false,
    commentsEnabled: instagram.commentsEnabled !== false,
    isAiGenerated: instagram.isAiGenerated === true,
    locationId: String(instagram.locationId || ""),
    collaborators: (Array.isArray(instagram.collaborators) ? instagram.collaborators : []).join(", "),
    userTags: rawTags.map((value, index) => {
      const tag = record(value)
      return {
        id: `${String(tag.username || "tag")}-${index}`,
        username: String(tag.username || ""),
        xPercent: Number(tag.x ?? 0.5) * 100,
        yPercent: Number(tag.y ?? 0.5) * 100,
        mediaIndex: Number(tag.mediaIndex || 0),
      }
    }),
    audioName: String(instagram.audioName || ""),
    muteAudio: instagram.muteAudio === true,
    audio: audio.audioId ? { audioId: String(audio.audioId), title: "Audio seleccionado" } : null,
    audioVolume: Number(audio.audioVolume ?? 100),
    videoVolume: Number(audio.videoVolume ?? 100),
    trialReel: Boolean(Object.keys(trial).length),
    trialGraduationStrategy: trial.graduationStrategy === "SS_PERFORMANCE" ? "SS_PERFORMANCE" : "MANUAL",
    isPaidPartnership: instagram.isPaidPartnership === true,
    brandedContentSponsors: (Array.isArray(instagram.brandedContentSponsors) ? instagram.brandedContentSponsors : []).join(", "),
    firstComment: String(instagram.firstComment || ""),
  }
}

type PublishingContext = {
  configured: boolean
  canPublish: boolean
  accounts: Account[]
  assets: Asset[]
  publications: Publication[]
  syncError?: string | null
}

const STATUS_LABELS: Record<string, string> = {
  preparing: "Preparando",
  draft: "Borrador",
  scheduled: "Programada",
  publishing: "Publicando",
  published: "Publicada",
  partial: "Publicación parcial",
  failed: "Falló",
  cancelled: "Cancelada",
}

const ASSET_STATUS_LABELS: Record<string, string> = {
  pending_review: "Pendiente de revisión",
  changes_requested: "Con cambios solicitados",
  approved_internal: "Aprobación interna",
  approved_final: "Aprobación final",
  published: "Publicado",
}

const FIVE_MINUTES = 5 * 60_000
/** Solo para sugerir horarios nuevos: uno ya guardado se muestra tal cual. */
const roundUp = (timestamp: number) => Math.ceil(timestamp / FIVE_MINUTES) * FIVE_MINUTES

function dateTimeLocalValue(timestamp: number) {
  const date = new Date(timestamp)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: ZERNIO_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

function defaultScheduleValue() {
  return dateTimeLocalValue(roundUp(Date.now() + 60 * 60 * 1000))
}

function minimumScheduleValue() {
  return dateTimeLocalValue(Date.now() + FIVE_MINUTES)
}

function maximumMediaScheduleValue() {
  return dateTimeLocalValue(Date.now() + (7 * 24 * 60 * 60 * 1000) - FIVE_MINUTES)
}

function findPublicationUrls(value: unknown): string[] {
  const urls = new Set<string>()
  const visit = (item: unknown) => {
    if (!item) return
    if (typeof item === "string" && /^https:\/\//i.test(item)) {
      urls.add(item)
      return
    }
    if (Array.isArray(item)) {
      item.forEach(visit)
      return
    }
    if (typeof item === "object") {
      Object.entries(item as Record<string, unknown>).forEach(([key, child]) => {
        if (/url$/i.test(key)) visit(child)
        else if (typeof child === "object") visit(child)
      })
    }
  }
  visit(value)
  return Array.from(urls)
}

export function ZernioPublishingPanel({
  taskId,
  projectId,
  socialCopy,
  onPublished,
  initialPublicationId,
  reuseInitialPublication = false,
  initialAssetId,
  initialPublicationType = "feed",
}: {
  taskId: string
  projectId: string
  socialCopy: string
  onPublished?: () => void
  initialPublicationId?: string
  /** Usa la publicación inicial como base de una nueva, en vez de editarla. */
  reuseInitialPublication?: boolean
  initialAssetId?: string
  initialPublicationType?: "feed" | "story"
}) {
  const { confirm } = useConfirm()
  const { toast } = useToast()
  const [timingLoading, setTimingLoading] = useState(false)
  const [timingError, setTimingError] = useState("")
  const [timingResult, setTimingResult] = useState<{ note: string; suggestions: { scheduledFor: string; reason: string; basis: string }[]; sources: { title: string; url: string }[] } | null>(null)
  const timingRequest = useRef(0)
  const [context, setContext] = useState<PublishingContext | null>(null)
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [content, setContentValue] = useState(socialCopy)
  // Lo que se escribió (o se cargó de otra publicación) no se pisa si cambia el copy de la tarea.
  const contentTouched = useRef(false)
  const setContent = useCallback((value: string, touched = true) => {
    contentTouched.current = touched
    setContentValue(value)
  }, [])
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [selectedAssets, setSelectedAssets] = useState<string[]>([])
  const [mediaEdits, setMediaEdits] = useState<Record<string, ZernioMediaEdit>>({})
  const [preparerOpen, setPreparerOpen] = useState(false)
  const [mode, setMode] = useState<"now" | "schedule" | "draft">("now")
  const [scheduledFor, setScheduledFor] = useState(defaultScheduleValue)
  const [scheduleMinimum, setScheduleMinimum] = useState(minimumScheduleValue)
  const [scheduleMaximum, setScheduleMaximum] = useState(maximumMediaScheduleValue)
  const [instagramOptions, setInstagramOptions] = useState<InstagramOptionsDraft>({ ...DEFAULT_INSTAGRAM_OPTIONS, publicationType: initialPublicationType })
  const [editingPublicationId, setEditingPublicationId] = useState<string | null>(null)
  // Abierto sobre una publicación: no se envía nada hasta terminar de cargarla.
  const [ready, setReady] = useState(!initialPublicationId)
  const [historyAction, setHistoryAction] = useState<string | null>(null)
  const initializedAssetTaskRef = useRef<string | null>(null)

  const scheduledDate = scheduledFor.slice(0, 10)
  const scheduledHour = scheduledFor.slice(11, 13) || "00"
  const scheduledMinute = scheduledFor.slice(14, 16) || "00"

  const updateScheduledDate = (date: string) => {
    setScheduledFor(date ? `${date}T${scheduledHour}:${scheduledMinute}` : "")
  }

  const updateScheduledTime = (hour: string, minute: string) => {
    const date = scheduledDate || defaultScheduleValue().slice(0, 10)
    setScheduledFor(`${date}T${hour}:${minute}`)
  }

  const load = useCallback(async (verify = false) => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/zernio/publish?taskId=${encodeURIComponent(taskId)}${verify ? "&verify=1" : ""}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo cargar Zernio")
      const next = data as PublishingContext
      setContext(next)
      setSelectedAccounts((current) => current.filter((id) => next.accounts.some((account) => account.zernio_account_id === id)))
      setMediaEdits((current) => Object.fromEntries(next.assets.map((asset) => [
        asset.id,
        current[asset.id] || defaultZernioMediaEdit(asset.id),
      ])))
      setSelectedAssets((current) => {
        const available = new Set(next.assets.map((asset) => asset.id))
        if (initializedAssetTaskRef.current !== taskId) {
          initializedAssetTaskRef.current = taskId
          if (initialAssetId) return available.has(initialAssetId) ? [initialAssetId] : []
          if (initialPublicationType === "story") {
            const approved = next.assets.find(asset => ["approved_final", "published"].includes(asset.approvalStatus) && asset.fileType?.startsWith("image/"))
            return approved ? [approved.id] : []
          }
          const firstReel = next.assets.find((asset) => asset.assetType === "reel")
          return firstReel ? [firstReel.id] : next.assets.map((asset) => asset.id)
        }
        return current.filter((id) => available.has(id))
      })
    } catch (loadError) {
      setError(loadError instanceof Error ? friendlyZernioError(loadError.message) : "No se pudo cargar Zernio")
    } finally {
      setLoading(false)
    }
  }, [taskId, initialAssetId, initialPublicationType])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!contentTouched.current) setContent(socialCopy, false)
  }, [socialCopy, setContent])

  const unapprovedSelected = useMemo(
    () => (context?.assets || []).filter((asset) =>
      selectedAssets.includes(asset.id) && !["approved_final", "published"].includes(asset.approvalStatus),
    ),
    [context?.assets, selectedAssets],
  )
  const selectedPreviewAssets = useMemo(
    () => selectedAssets
      .map((assetId) => context?.assets.find((asset) => asset.id === assetId))
      .filter((asset): asset is Asset => Boolean(asset)),
    [context?.assets, selectedAssets],
  )
  const selectedAccountLabel = useMemo(
    () => selectedAccounts
      .map((accountId) => context?.accounts.find((account) => account.zernio_account_id === accountId))
      .filter((account): account is Account => Boolean(account))
      .map((account) => account.display_name || account.username || account.platform)
      .join(" · "),
    [context?.accounts, selectedAccounts],
  )
  const selectedIsReel = selectedPreviewAssets.length === 1 && selectedPreviewAssets[0]?.assetType === "reel"
  const selectedHasInstagram = selectedAccounts.some((accountId) => (
    context?.accounts.find((account) => account.zernio_account_id === accountId)?.platform.toLowerCase() === "instagram"
  ))
  const selectedInstagramAccounts = useMemo(() => selectedAccounts
    .map((accountId) => context?.accounts.find((account) => account.zernio_account_id === accountId))
    .filter((account): account is Account => Boolean(account && account.platform.toLowerCase() === "instagram"))
    .map((account) => ({
      id: account.zernio_account_id,
      label: account.display_name || account.username || "Instagram",
    })), [context?.accounts, selectedAccounts])
  const selectedIsInstagramReel = selectedIsReel && selectedHasInstagram
    && instagramOptions.publicationType !== "story"
  const selectedHasVideo = selectedPreviewAssets.some((asset) => asset.fileType?.startsWith("video/"))
  const timingFormat = selectedHasInstagram && instagramOptions.publicationType === "story" ? "story" : selectedIsReel ? "reel" : selectedAssets.length > 1 ? "carousel" : selectedHasVideo ? "video" : selectedAssets.length ? "image" : "text"
  useEffect(() => {
    timingRequest.current += 1
    setTimingResult(null)
    setTimingError("")
    setTimingLoading(false)
  }, [taskId, selectedAccounts, timingFormat, scheduledDate, content])

  const analyzeTiming = async () => {
    const requestId = ++timingRequest.current
    setTimingLoading(true)
    setTimingError("")
    setTimingResult(null)
    try {
      const response = await fetch("/api/zernio/schedule-suggestions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, accountIds: selectedAccounts, format: timingFormat, date: scheduledDate, content: content.slice(0, 5000) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error?.message || data?.error || "No se pudieron analizar los horarios")
      if (requestId === timingRequest.current) setTimingResult(data)
    } catch (error) {
      if (requestId === timingRequest.current) setTimingError(error instanceof Error ? error.message : "No se pudieron analizar los horarios")
    } finally {
      if (requestId === timingRequest.current) setTimingLoading(false)
    }
  }

  const storySelectionIsValid = !selectedHasInstagram
    || instagramOptions.publicationType !== "story"
    || selectedAssets.length === 1
  const preparedAssetsCount = selectedAssets.filter((assetId) => mediaEdits[assetId]?.format !== "original").length
  const scheduleIsValid = mode !== "schedule" || (
    Boolean(scheduledFor)
    && scheduledFor >= scheduleMinimum
    && (selectedAssets.length === 0 || scheduledFor <= scheduleMaximum)
  )

  const activate = async () => {
    setAction("activate")
    setError("")
    try {
      const response = await fetch("/api/zernio/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo activar Zernio")
      await load()
    } catch (activateError) {
      setError(activateError instanceof Error ? friendlyZernioError(activateError.message) : "No se pudo activar Zernio")
    } finally {
      setAction(null)
    }
  }

  const connect = async (platform: string, loginMethod?: "facebook_login") => {
    setAction(platform)
    setError("")
    try {
      const response = await fetch("/api/zernio/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, taskId, platform, loginMethod }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.authUrl) throw new Error(data?.error || "No se pudo iniciar la conexión")
      window.location.assign(data.authUrl)
    } catch (connectError) {
      setError(connectError instanceof Error ? friendlyZernioError(connectError.message) : "No se pudo iniciar la conexión")
      setAction(null)
    }
  }

  const publish = async () => {
    const label = editingPublicationId
      ? "guardar los cambios"
      : mode === "now" ? "publicar ahora" : mode === "draft" ? "guardar este borrador" : "programar esta publicación"
    const approvalWarning = unapprovedSelected.length > 0
      ? ` ${unapprovedSelected.length} archivo(s) no tienen aprobación final.`
      : ""
    const when = mode === "schedule" ? ` Sale el ${new Date(`${scheduledFor}:00-03:00`).toLocaleString("es-AR", { timeZone: ZERNIO_TIME_ZONE, dateStyle: "full", timeStyle: "short" })}.` : ""
    if (!await confirm({
      title: `¿${label.charAt(0).toUpperCase()}${label.slice(1)}?`,
      description: `${selectedAccounts.length} cuenta(s): ${selectedAccountLabel}.${when}${approvalWarning}`,
      confirmText: editingPublicationId ? "Guardar" : mode === "now" ? "Publicar" : mode === "draft" ? "Guardar borrador" : "Programar",
      cancelText: "Volver",
    })) return

    setAction("publish")
    setError("")
    setSuccess("")
    try {
      const payload = {
        taskId,
        publicationId: editingPublicationId,
        content,
        accountIds: selectedAccounts,
        assetIds: selectedAssets,
        mediaEdits: selectedAssets.map((assetId) => mediaEdits[assetId] || defaultZernioMediaEdit(assetId)),
        scheduledFor: mode === "schedule" ? scheduledFor : null,
        publishingMode: mode,
        instagramOptions: {
          publicationType: instagramOptions.publicationType,
          shareToFeed: instagramOptions.shareToFeed,
          commentsEnabled: instagramOptions.commentsEnabled,
          isAiGenerated: instagramOptions.isAiGenerated,
          locationId: instagramOptions.locationId,
          collaborators: instagramOptions.collaborators.split(",").map((value) => value.trim()).filter(Boolean),
          userTags: instagramOptions.userTags
            .filter((tag) => tag.username.trim())
            .map((tag) => ({
              username: tag.username,
              ...(selectedIsReel ? {} : {
                x: tag.xPercent / 100,
                y: tag.yPercent / 100,
                mediaIndex: tag.mediaIndex,
              }),
            })),
          audioName: instagramOptions.audioName,
          muteAudio: instagramOptions.muteAudio,
          audioConfiguration: instagramOptions.audio ? {
            audioId: instagramOptions.audio.audioId,
            audioVolume: instagramOptions.audioVolume,
            videoVolume: instagramOptions.videoVolume,
          } : null,
          trialReel: instagramOptions.trialReel,
          trialGraduationStrategy: instagramOptions.trialGraduationStrategy,
          isPaidPartnership: instagramOptions.isPaidPartnership,
          brandedContentSponsors: instagramOptions.brandedContentSponsors.split(",").map((value) => value.trim()).filter(Boolean),
          firstComment: instagramOptions.firstComment,
        },
      }
      const body = JSON.stringify(payload)
      const requestId = editingPublicationId ? undefined : publishRequestId(sessionStorage, taskId, body)
      let response: Response | null = null
      let data: { error?: string; details?: unknown; warnings?: string[]; publication?: { status?: string; replayed?: boolean } } | null = null
      try {
        response = await fetch("/api/zernio/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestId ? JSON.stringify({ ...payload, requestId }) : body,
        })
        data = await response.json()
      } catch { /* sin respuesta legible: queda en duda */ }
      const uncertain = isUncertainPublish(data)
      if (requestId && !uncertain) forgetPublishRequest(sessionStorage, taskId)
      if (uncertain || !response?.ok || !data) {
        if (uncertain) {
          await load()
          throw new Error(editingPublicationId
            ? "Se cortó la conexión y no sabemos si el cambio se guardó. Actualizá y revisalo."
            : "Todavía no sabemos si Zernio recibió el envío. Esperá un minuto y volvé a tocar el botón sin cambiar nada: averiguamos qué pasó y no se publica dos veces.")
        }
        throw new Error(data?.error || "Zernio no pudo crear la publicación")
      }
      const status = data.publication?.status || ""
      if (status === "failed" || status === "partial") {
        await load()
        throw new Error(status === "partial"
          ? "Se publicó solo en algunas cuentas. Mirá el detalle en «Últimos envíos» y reintentá las que faltan."
          : "La red rechazó la publicación. Mirá el motivo en «Últimos envíos».")
      }
      const done = editingPublicationId
        ? "Cambios guardados en Zernio."
        : status === "published" ? "Publicada y confirmada."
          : status === "scheduled" ? "Publicación programada."
            : status === "draft" ? "Borrador guardado."
              : "Zernio la está publicando. Te avisamos cuando se confirme."
      setSuccess(done)
      toast({ title: done, description: data.warnings?.join(" "), variant: data.warnings?.length ? "warning" : "success" })
      setEditingPublicationId(null)
      await load()
      onPublished?.()
    } catch (publishError) {
      setError(publishError instanceof Error ? friendlyZernioError(publishError.message) : "Zernio no pudo crear la publicación")
    } finally {
      setAction(null)
    }
  }

  const editPublication = useCallback(async (publication: Pick<Publication, "id">, reuse = false) => {
    setHistoryAction(`edit:${publication.id}`)
    setError("")
    setSuccess("")
    try {
      const response = await fetch(`/api/zernio/publications/${encodeURIComponent(publication.id)}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo cargar la publicación")
      const local = data.publication as Publication
      const availableAccounts = new Set((context?.accounts || []).map((account) => account.zernio_account_id))
      const availableAssets = new Set((context?.assets || []).map((asset) => asset.id))
      setContent(local.content || "")
      setSelectedAccounts((local.account_ids || []).filter((id) => availableAccounts.has(id)))
      setSelectedAssets((local.asset_ids || []).filter((id) => availableAssets.has(id)))
      setInstagramOptions(reuse
        ? { ...DEFAULT_INSTAGRAM_OPTIONS, userTags: [], publicationType: initialPublicationType }
        : instagramDraftFromPost(data.post))
      const metadata = record(record(data.post).metadata)
      const edits = Array.isArray(metadata.mediaEdits) ? metadata.mediaEdits : []
      setMediaEdits({
        ...Object.fromEntries([...availableAssets].map((assetId) => [assetId, defaultZernioMediaEdit(assetId)])),
        ...Object.fromEntries(edits.map((value) => {
          const edit = record(value)
          return [String(edit.assetId || ""), edit as unknown as ZernioMediaEdit]
        }).filter(([assetId]) => Boolean(assetId))),
      })
      const minimum = minimumScheduleValue()
      setScheduleMinimum(minimum)
      setScheduleMaximum(maximumMediaScheduleValue())
      if (local.status === "draft" && !reuse) setMode("draft")
      else {
        const saved = local.scheduled_for ? dateTimeLocalValue(new Date(local.scheduled_for).getTime()) : ""
        setMode("schedule")
        // Al reutilizar, un horario que ya pasó no sirve; al editar se muestra el real.
        setScheduledFor(saved && (!reuse || saved >= minimum) ? saved : defaultScheduleValue())
      }
      setEditingPublicationId(reuse ? null : local.id)
      setReady(true)
      setSuccess(reuse
        ? "Cargamos el copy, las cuentas y los archivos. Se va a crear una publicación nueva: revisá el horario y las opciones de Instagram."
        : "Publicación cargada para editar.")
    } catch (editError) {
      setError(editError instanceof Error ? friendlyZernioError(editError.message) : "No se pudo cargar la publicación")
    } finally {
      setHistoryAction(null)
    }
  }, [context, initialPublicationType, setContent])

  const openedPublicationRef = useRef<string | null>(null)
  useEffect(() => {
    if (!context || !initialPublicationId || openedPublicationRef.current === initialPublicationId) return
    openedPublicationRef.current = initialPublicationId
    void editPublication({ id: initialPublicationId }, reuseInitialPublication)
  }, [context, initialPublicationId, reuseInitialPublication, editPublication])

  const cancelPublication = async (publication: Publication) => {
    if (!await confirm({
      title: "¿Cancelar la publicación?",
      description: "No se va a publicar. Después podés reutilizarla como nueva.",
      confirmText: "Cancelar publicación", cancelText: "Volver", tone: "danger",
    })) return
    setHistoryAction(`cancel:${publication.id}`)
    setError("")
    try {
      const response = await fetch(`/api/zernio/publications/${encodeURIComponent(publication.id)}`, { method: "DELETE" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo cancelar la publicación")
      if (editingPublicationId === publication.id) setEditingPublicationId(null)
      setSuccess("Publicación cancelada.")
      await load()
    } catch (cancelError) {
      setError(cancelError instanceof Error ? friendlyZernioError(cancelError.message) : "No se pudo cancelar la publicación")
    } finally {
      setHistoryAction(null)
    }
  }

  const retryPublication = async (publication: Publication) => {
    if (!await confirm({
      title: "¿Reintentar la publicación?",
      description: "Se vuelve a enviar a las cuentas donde falló.",
      confirmText: "Reintentar", cancelText: "Volver",
    })) return
    setHistoryAction(`retry:${publication.id}`)
    setError("")
    try {
      const response = await fetch(`/api/zernio/publications/${encodeURIComponent(publication.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo reintentar la publicación")
      const status = data?.publication?.status
      if (["failed", "partial"].includes(status)) {
        await load()
        throw new Error("Volvió a fallar. Mirá el motivo en «Últimos envíos».")
      }
      setSuccess(status === "published" ? "Publicada y confirmada." : "Reintento enviado a Zernio.")
      await load()
    } catch (retryError) {
      setError(retryError instanceof Error ? friendlyZernioError(retryError.message) : "No se pudo reintentar la publicación")
    } finally {
      setHistoryAction(null)
    }
  }

  const toggle = (value: string, current: string[], setter: (next: string[]) => void) => {
    setter(current.includes(value) ? current.filter((item) => item !== value) : [...current, value])
  }

  const toggleAsset = (asset: Asset) => {
    setSelectedAssets((current) => {
      if (current.includes(asset.id)) return current.filter((item) => item !== asset.id)
      const currentHasReel = current.some((assetId) => context?.assets.find((item) => item.id === assetId)?.assetType === "reel")
      if (asset.assetType === "reel" || currentHasReel) return [asset.id]
      return [...current, asset.id]
    })
  }

  const selectScheduleMode = () => {
    const minimum = minimumScheduleValue()
    const maximum = maximumMediaScheduleValue()
    setScheduleMinimum(minimum)
    setScheduleMaximum(maximum)
    setScheduledFor((current) => current >= minimum ? current : defaultScheduleValue())
    setMode("schedule")
  }

  const reorderSelectedAssets = (orderedIds: string[]) => {
    setSelectedAssets((current) => [
      ...orderedIds.filter((id) => current.includes(id)),
      ...current.filter((id) => !orderedIds.includes(id)),
    ])
  }

  return (
    <div className="pb-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-sys-strong">Publicación con Zernio</h3>
          </div>
          <p className="mt-1 text-xs text-sys-dim">Publicá o programá el contenido cuando esté listo.</p>
        </div>
        <button type="button" onClick={() => void load(true)} disabled={loading} className="rounded-lg p-1.5 hover:bg-sys-line/60" aria-label="Actualizar estado de Zernio">
          <RefreshCw className={cn("h-3.5 w-3.5 text-sys-dim", loading && "animate-spin")} />
        </button>
      </div>

      {loading && !context ? (
        <div className="flex justify-center py-5"><Loader2 className="h-4 w-4 animate-spin text-sys-accent" /></div>
      ) : !context ? null
      : !context.canPublish ? (
        <p className="rounded-lg border border-sys-warn/10 bg-sys-warn/[0.04] p-3 text-xs text-sys-warn">
          La publicación está reservada a operadores con rol administrador.
        </p>
      ) : !context.configured ? (
        <div className="flex flex-col gap-3 rounded-lg border border-sys-line bg-sys-column px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium text-sys-soft">Zernio todavía no está conectado</p>
            <p className="mt-0.5 text-[11px] text-sys-dim">Activá el perfil social del proyecto para publicar desde esta tarea.</p>
          </div>
          <button
            type="button"
            onClick={() => void activate()}
            disabled={action === "activate"}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-sys-accent px-3 py-2 text-xs font-semibold text-sys-on disabled:opacity-50"
          >
            {action === "activate" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Activar
          </button>
        </div>
      ) : context.accounts.length === 0 ? (
        <div>
          <p className="mb-3 text-xs text-sys-dim">Conectá al menos una cuenta para comenzar.</p>
          <div className="flex flex-wrap gap-2">
            {CONNECT_PLATFORMS.map((platform) => (
              <button
                key={platform.id}
                type="button"
                onClick={() => void connect(platform.id)}
                disabled={Boolean(action)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sys-line px-3 py-2 text-xs text-sys-soft hover:border-sys-accent/30 hover:text-sys-accent disabled:opacity-40"
              >
                {action === platform.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                {platform.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {editingPublicationId ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-sys-accent/20 bg-sys-accent/[0.06] px-3 py-2 text-xs text-sys-accent">
              <span className="inline-flex items-center gap-1.5"><Pencil className="h-3.5 w-3.5" />Editando una publicación existente</span>
              <button type="button" onClick={() => { setEditingPublicationId(null); setContent(socialCopy, false); setMode("now"); setInstagramOptions({ ...DEFAULT_INSTAGRAM_OPTIONS, userTags: [] }) }} className="inline-flex items-center gap-1 text-sys-dim hover:text-sys-strong"><X className="h-3 w-3" />Salir</button>
            </div>
          ) : null}
          <div>
            <p className="mb-2 text-xs font-medium text-sys-soft">Cuentas de destino</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {context.accounts.map((account) => {
                const unavailable = !account.is_active || account.needs_reconnection
                return (
                  <label key={account.zernio_account_id} className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors",
                    selectedAccounts.includes(account.zernio_account_id)
                      ? "border-sys-accent/35 bg-sys-accent/[0.07] text-sys-strong"
                      : "border-sys-line bg-sys-column text-sys-dim",
                    unavailable && "cursor-not-allowed opacity-45",
                  )}>
                    <input
                      type="checkbox"
                      checked={selectedAccounts.includes(account.zernio_account_id)}
                      disabled={unavailable}
                      onChange={() => toggle(account.zernio_account_id, selectedAccounts, setSelectedAccounts)}
                      className="accent-[rgb(var(--sys-accent))]"
                    />
                    <span className="capitalize">{account.platform}</span>
                    <span className="truncate text-sys-dim">{account.display_name || account.username}</span>
                  </label>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-sys-soft">Copy a publicar</p>
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={4}
              placeholder="Texto de la publicación"
              className="w-full resize-y rounded-lg border border-sys-line bg-sys-column px-3 py-2 text-sm text-sys-strong outline-none placeholder:text-sys-dim focus:border-sys-accent/40"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-sys-soft">Assets actuales</p>
                <span className="text-[11px] text-sys-dim">La aprobación del cliente no es obligatoria</span>
              </div>
              {selectedAssets.length > 0 && (
                <button type="button" onClick={() => setPreparerOpen(true)} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-sys-accent/25 bg-sys-accent/[0.06] px-2.5 py-1.5 text-[11px] text-sys-accent hover:bg-sys-accent/10">
                  {selectedIsReel ? <Film className="h-3.5 w-3.5" /> : <Crop className="h-3.5 w-3.5" />}
                  {selectedIsReel ? "Previsualizar Reel" : "Previsualizar y preparar"}
                </button>
              )}
            </div>
            {context.assets.length === 0 ? (
              <p className="rounded-lg border border-sys-line p-3 text-xs text-sys-dim">No hay assets cargados. Podés publicar texto si la plataforma lo admite.</p>
            ) : (
              <div className="space-y-2">
                {context.assets.map((asset) => {
                  const approved = ["approved_final", "published"].includes(asset.approvalStatus)
                  return (
                    <label key={asset.id} className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs",
                      selectedAssets.includes(asset.id) ? "border-sys-line bg-sys-column" : "border-sys-line text-sys-dim",
                    )}>
                      <input
                        type="checkbox"
                        checked={selectedAssets.includes(asset.id)}
                        onChange={() => toggleAsset(asset)}
                        className="accent-[rgb(var(--sys-accent))]"
                      />
                      {asset.assetType === "reel" && <Film className="h-3.5 w-3.5 shrink-0 text-sys-soft" />}
                      <span className="min-w-0 flex-1 truncate text-sys-soft">{asset.name} · v{asset.currentVersion}</span>
                      {asset.assetType === "reel" && <span className="rounded-full bg-sys-line px-1.5 py-0.5 text-[11px] text-sys-soft">Reel</span>}
                      <span className={approved ? "text-sys-ok" : "text-sys-warn"}>
                        {ASSET_STATUS_LABELS[asset.approvalStatus] || asset.approvalStatus}
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
            {unapprovedSelected.length > 0 && (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-sys-warn/10 bg-sys-warn/[0.04] p-2.5 text-[11px] text-sys-warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Vas a publicar {unapprovedSelected.length} asset(s) sin aprobación final. Está permitido para administradores y se confirmará antes de enviar.
              </div>
            )}
            {preparedAssetsCount > 0 && (
              <p className="mt-2 text-[11px] text-sys-accent/70">{preparedAssetsCount} imagen(es) se enviarán con el recorte preparado. Los originales quedan intactos.</p>
            )}
          </div>

          {selectedIsInstagramReel ? (
            <ReelCoverPanel
              taskId={taskId}
              projectId={projectId}
              assetId={selectedPreviewAssets[0]?.id}
              onCoverChanged={() => {
                void load()
                onPublished?.()
              }}
            />
          ) : null}

          {selectedHasInstagram && selectedInstagramAccounts.length > 0 ? (
            <InstagramPublishingOptions
              taskId={taskId}
              accounts={selectedInstagramAccounts}
              isReel={selectedIsReel}
              hasVideo={selectedHasVideo}
              mediaCount={selectedAssets.length}
              value={instagramOptions}
              onChange={setInstagramOptions}
              onReconnect={() => void connect("instagram", "facebook_login")}
              reconnecting={action === "instagram"}
            />
          ) : null}

          <div>
            <div className="mb-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setMode("now")}
                className={cn("rounded-lg border px-3 py-1.5 text-xs", mode === "now" ? "border-sys-accent/35 bg-sys-accent/10 text-sys-accent" : "border-sys-line text-sys-dim")}
              >
                Publicar ahora
              </button>
              <button
                type="button"
                onClick={selectScheduleMode}
                className={cn("rounded-lg border px-3 py-1.5 text-xs", mode === "schedule" ? "border-sys-accent/35 bg-sys-accent/10 text-sys-accent" : "border-sys-line text-sys-dim")}
              >
                Programar
              </button>
              <button
                type="button"
                onClick={() => setMode("draft")}
                className={cn("rounded-lg border px-3 py-1.5 text-xs", mode === "draft" ? "border-sys-accent/35 bg-sys-accent/10 text-sys-accent" : "border-sys-line text-sys-dim")}
              >
                Borrador
              </button>
            </div>
            {mode === "schedule" && (
              <div className="mb-2">
                <button type="button" onClick={() => void analyzeTiming()} disabled={timingLoading || !selectedAccounts.length || !scheduledDate} className="inline-flex items-center gap-1.5 rounded-lg border border-sys-accent/25 px-3 py-1.5 text-xs text-sys-accent hover:bg-sys-accent/10 disabled:opacity-40">
                  {timingLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {timingLoading ? "Analizando histórico y tendencias…" : "Sugerir horarios con IA"}
                </button>
                <div aria-live="polite">
                  {timingError && <p className="mt-2 text-xs text-sys-danger">{timingError}</p>}
                  {timingResult && <div className="mt-2 space-y-2 rounded-lg border border-sys-accent/15 bg-sys-accent/[0.03] p-3">
                    <p className="text-[11px] text-sys-dim">{timingResult.note} · Hora de Córdoba</p>
                    {timingResult.suggestions.map((suggestion, index) => <div key={suggestion.scheduledFor} className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-sys-strong">{index === 0 ? "✦ " : ""}{new Date(`${suggestion.scheduledFor}:00-03:00`).toLocaleString("es-AR", { timeZone: ZERNIO_TIME_ZONE, weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</p>
                        <p className="text-[11px] text-sys-dim">{suggestion.reason}</p>
                      </div>
                      <button type="button" onClick={() => { setScheduledFor(suggestion.scheduledFor); setTimingResult(null) }} disabled={suggestion.scheduledFor < minimumScheduleValue() || suggestion.scheduledFor > maximumMediaScheduleValue()} className="shrink-0 rounded-md border border-sys-accent/25 px-2 py-1 text-[11px] text-sys-accent disabled:opacity-40">Usar horario</button>
                    </div>)}
                    {timingResult.sources.length > 0 && <details className="text-[11px] text-sys-dim"><summary className="cursor-pointer">Fuentes de tendencias</summary><div className="mt-1 flex flex-wrap gap-2">{timingResult.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" className="text-sys-accent hover:underline">{source.title}</a>)}</div></details>}
                  </div>}
                </div>
              </div>
            )}
            {mode === "schedule" && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sys-line bg-sys-column px-3 py-2">
                <Timer className="h-3.5 w-3.5 text-sys-dim" />
                <input
                  type="date"
                  aria-label="Fecha de publicación"
                  value={scheduledDate}
                  min={scheduleMinimum.slice(0, 10)}
                  max={selectedAssets.length > 0 ? scheduleMaximum.slice(0, 10) : undefined}
                  onChange={(event) => updateScheduledDate(event.target.value)}
                  className="min-w-32 flex-1 bg-transparent text-xs text-sys-soft outline-none [color-scheme:dark]"
                />
                <div className="flex items-center gap-1" aria-label="Hora de publicación en formato de 24 horas">
                  <select
                    aria-label="Hora (00 a 23)"
                    value={scheduledHour}
                    onChange={(event) => updateScheduledTime(event.target.value, scheduledMinute)}
                    className="rounded-md border border-sys-line bg-sys-column px-1.5 py-1 text-xs text-sys-soft outline-none focus:border-sys-accent/35"
                  >
                    {HOURS_24.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
                  </select>
                  <span className="text-xs text-sys-dim">:</span>
                  <select
                    aria-label="Minutos (00 a 59)"
                    value={scheduledMinute}
                    onChange={(event) => updateScheduledTime(scheduledHour, event.target.value)}
                    className="rounded-md border border-sys-line bg-sys-column px-1.5 py-1 text-xs text-sys-soft outline-none focus:border-sys-accent/35"
                  >
                    {MINUTES.map((minute) => <option key={minute} value={minute}>{minute}</option>)}
                  </select>
                </div>
                <span className="text-[11px] text-sys-dim">24 h · Córdoba</span>
              </div>
            )}
            {mode === "schedule" && (
              <p className={cn("mt-1.5 text-[11px]", scheduleIsValid ? "text-sys-dim" : "text-sys-danger")}>
                {scheduleIsValid
                  ? "Los contenidos con archivos pueden programarse hasta 7 días por la vigencia temporal en Zernio."
                  : selectedAssets.length > 0 && scheduledFor > scheduleMaximum
                    ? "Con archivos, elegí una fecha dentro de los próximos 7 días."
                    : "Elegí una fecha futura en horario de Córdoba."}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void publish()}
            disabled={!ready || Boolean(historyAction) || action === "publish" || selectedAccounts.length === 0 || (!content.trim() && selectedAssets.length === 0) || !scheduleIsValid || !storySelectionIsValid}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-sys-accent px-4 py-2.5 text-sm font-semibold text-sys-on disabled:cursor-not-allowed disabled:opacity-40"
          >
            {action === "publish" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {editingPublicationId
              ? "Guardar cambios"
              : mode === "now"
                ? `Publicar ${instagramOptions.publicationType === "story" ? "Story" : selectedIsReel ? "Reel" : "ahora"}`
                : mode === "draft"
                  ? "Guardar borrador"
                  : `Programar ${instagramOptions.publicationType === "story" ? "Story" : selectedIsReel ? "Reel" : "publicación"}`}
          </button>
          {!storySelectionIsValid ? <p className="text-[11px] text-sys-danger">Las Stories requieren exactamente un asset.</p> : null}
        </div>
      )}

      {(error || context?.syncError) && (
        <p className="mt-3 rounded-lg border border-sys-danger/15 bg-sys-danger/[0.05] p-2.5 text-xs text-sys-danger">{error || (context?.syncError ? friendlyZernioError(context.syncError) : null)}</p>
      )}
      {success && (
        <p className="mt-3 flex items-center gap-2 rounded-lg border border-sys-ok/15 bg-sys-ok/[0.05] p-2.5 text-xs text-sys-ok">
          <CheckCircle2 className="h-3.5 w-3.5" />{success}
        </p>
      )}

      {(context?.publications?.length || 0) > 0 && (
        <div className="mt-4 border-t border-sys-line pt-3">
          <p className="mb-2 text-[11px] font-medium text-sys-dim">Últimos envíos</p>
          <div className="space-y-2">
            {context!.publications.slice(0, 4).map((publication) => {
              const urls = findPublicationUrls(publication.platform_results)
              return (
                <div key={publication.id} className="rounded-lg border border-sys-line bg-sys-column px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className={cn(
                      "text-xs",
                      publication.status === "published" ? "text-sys-ok" : publication.status === "failed" ? "text-sys-danger" : "text-sys-soft",
                    )}>
                      {STATUS_LABELS[publication.status] || publication.status}
                    </span>
                    <span className="text-[11px] text-sys-dim">{new Date(publication.created_at).toLocaleString("es-AR", { timeZone: ZERNIO_TIME_ZONE })}</span>
                  </div>
                  {publication.error_message && <p className="mt-1 text-[11px] text-sys-danger">{friendlyZernioError(publication.error_message)}</p>}
                  {publication.scheduled_for && publication.status === "scheduled" && (
                    <p className="mt-1 text-[11px] text-sys-dim">Programada para {new Date(publication.scheduled_for).toLocaleString("es-AR", { timeZone: ZERNIO_TIME_ZONE })}</p>
                  )}
                  {urls.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {urls.slice(0, 4).map((url, index) => (
                        <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-sys-accent hover:underline">
                          Ver publicación {urls.length > 1 ? index + 1 : ""}<ExternalLink className="h-3 w-3" />
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {publication.status === "cancelled" ? (
                      <button type="button" onClick={() => void editPublication(publication, true)} disabled={Boolean(historyAction)} className="inline-flex items-center gap-1 rounded-md border border-sys-line px-2 py-1 text-[11px] text-sys-dim hover:text-sys-strong disabled:opacity-40">
                        {historyAction === `edit:${publication.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}Reutilizar como nueva
                      </button>
                    ) : null}
                    {["draft", "scheduled"].includes(publication.status) ? (
                      <>
                        <button type="button" onClick={() => void editPublication(publication)} disabled={Boolean(historyAction)} className="inline-flex items-center gap-1 rounded-md border border-sys-line px-2 py-1 text-[11px] text-sys-dim hover:text-sys-strong disabled:opacity-40">
                          {historyAction === `edit:${publication.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Pencil className="h-3 w-3" />}Editar
                        </button>
                        <button type="button" onClick={() => void cancelPublication(publication)} disabled={Boolean(historyAction)} className="inline-flex items-center gap-1 rounded-md border border-sys-danger/10 px-2 py-1 text-[11px] text-sys-danger hover:text-sys-danger disabled:opacity-40">
                          {historyAction === `cancel:${publication.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}Cancelar
                        </button>
                      </>
                    ) : null}
                    {["failed", "partial"].includes(publication.status) ? (
                      <button type="button" onClick={() => void retryPublication(publication)} disabled={Boolean(historyAction)} className="inline-flex items-center gap-1 rounded-md border border-sys-warn/10 px-2 py-1 text-[11px] text-sys-warn hover:text-sys-warn disabled:opacity-40">
                        {historyAction === `retry:${publication.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}Reintentar
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <ZernioMediaPreparer
        open={preparerOpen}
        assets={selectedPreviewAssets}
        content={content}
        accountLabel={selectedAccountLabel}
        edits={mediaEdits}
        onEditChange={(assetId, edit) => setMediaEdits((current) => ({ ...current, [assetId]: edit }))}
        onOrderChange={reorderSelectedAssets}
        onClose={() => setPreparerOpen(false)}
      />
    </div>
  )
}
