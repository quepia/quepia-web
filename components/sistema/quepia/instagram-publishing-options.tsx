"use client"

import { useEffect, useState } from "react"
import { ChevronDown, Music2, Plus, Trash2 } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Button, Field, IconButton, INPUT, Segmented, SURFACE } from "../ui"

export type InstagramAudioAsset = {
  audioId: string
  title?: string
  displayArtist?: string
  igUsername?: string
  coverArtworkThumbnailUrl?: string
  downloadUrl?: string
  onPlatformAudioPreviewLink?: string
}

export type InstagramTagDraft = {
  id: string
  username: string
  xPercent: number
  yPercent: number
  mediaIndex: number
}

export type InstagramOptionsDraft = {
  publicationType: "feed" | "story"
  shareToFeed: boolean
  commentsEnabled: boolean
  isAiGenerated: boolean
  locationId: string
  collaborators: string
  userTags: InstagramTagDraft[]
  audioName: string
  muteAudio: boolean
  audio: InstagramAudioAsset | null
  audioVolume: number
  videoVolume: number
  trialReel: boolean
  trialGraduationStrategy: "MANUAL" | "SS_PERFORMANCE"
  isPaidPartnership: boolean
  brandedContentSponsors: string
  firstComment: string
}

export const DEFAULT_INSTAGRAM_OPTIONS: InstagramOptionsDraft = {
  publicationType: "feed",
  shareToFeed: true,
  commentsEnabled: true,
  isAiGenerated: false,
  locationId: "",
  collaborators: "",
  userTags: [],
  audioName: "",
  muteAudio: false,
  audio: null,
  audioVolume: 100,
  videoVolume: 100,
  trialReel: false,
  trialGraduationStrategy: "MANUAL",
  isPaidPartnership: false,
  brandedContentSponsors: "",
  firstComment: "",
}

/** Opción de sí o no, con su explicación. */
function Option({ checked, onChange, hint, children }: { checked: boolean; onChange: (next: boolean) => void; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-start gap-2.5 py-2.5 text-[13px]">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--sys-accent))]" />
      <span>
        <span className="block text-sys-soft">{children}</span>
        {hint && <span className="block text-[12px] text-sys-dim">{hint}</span>}
      </span>
    </label>
  )
}

export function InstagramPublishingOptions({
  taskId,
  accounts,
  isReel,
  hasVideo,
  mediaCount,
  value,
  onChange,
  onReconnect,
  reconnecting,
}: {
  taskId: string
  accounts: Array<{ id: string; label: string }>
  isReel: boolean
  hasVideo: boolean
  mediaCount: number
  value: InstagramOptionsDraft
  onChange: (next: InstagramOptionsDraft) => void
  onReconnect: () => void
  reconnecting: boolean
}) {
  const [audioQuery, setAudioQuery] = useState("")
  const [audioResults, setAudioResults] = useState<InstagramAudioAsset[]>([])
  const [audioLoading, setAudioLoading] = useState(false)
  const [audioError, setAudioError] = useState("")
  const [audioAccountId, setAudioAccountId] = useState(accounts[0]?.id || "")
  const [quotas, setQuotas] = useState<Array<{ accountId: string; label: string; quotaUsage: number; quotaTotal: number; quotaDurationSeconds: number }>>([])
  const [quotaError, setQuotaError] = useState("")
  const isStory = value.publicationType === "story"

  useEffect(() => {
    setAudioAccountId((current) => accounts.some((account) => account.id === current) ? current : accounts[0]?.id || "")
  }, [accounts])

  useEffect(() => {
    let cancelled = false
    const loadQuota = async () => {
      setQuotaError("")
      setQuotas([])
      try {
        const results = await Promise.allSettled(accounts.map(async (account) => {
          const params = new URLSearchParams({ taskId, accountId: account.id })
          const response = await fetch(`/api/zernio/instagram/quota?${params.toString()}`, { cache: "no-store" })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data?.error || "No se pudo consultar la cuota")
          return { accountId: account.id, label: account.label, ...data }
        }))
        const available = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : [])
        if (!cancelled) {
          setQuotas(available)
          if (available.length === 0) setQuotaError("No se pudo consultar la cuota")
        }
      } catch (error) {
        if (!cancelled) setQuotaError(error instanceof Error ? error.message : "No se pudo consultar la cuota")
      }
    }
    void loadQuota()
    return () => { cancelled = true }
  }, [accounts, taskId])

  const update = <K extends keyof InstagramOptionsDraft>(key: K, next: InstagramOptionsDraft[K]) => {
    onChange({ ...value, [key]: next })
  }

  const searchAudio = async () => {
    setAudioLoading(true)
    setAudioError("")
    try {
      const params = new URLSearchParams({ taskId, accountId: audioAccountId })
      if (audioQuery.trim()) params.set("q", audioQuery.trim())
      const response = await fetch(`/api/zernio/instagram/audio?${params.toString()}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo buscar música en Instagram")
      setAudioResults(Array.isArray(data?.audio) ? data.audio : [])
    } catch (error) {
      setAudioError(error instanceof Error ? error.message : "No se pudo buscar música en Instagram")
      setAudioResults([])
    } finally {
      setAudioLoading(false)
    }
  }

  const addTag = () => {
    update("userTags", [...value.userTags, {
      id: crypto.randomUUID(),
      username: "",
      xPercent: 50,
      yPercent: 50,
      mediaIndex: 0,
    }])
  }

  const changeTag = (id: string, patch: Partial<InstagramTagDraft>) => {
    update("userTags", value.userTags.map((tag) => tag.id === id ? { ...tag, ...patch } : tag))
  }

  return (
    <details open className="group border-t border-sys-line pt-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1 text-[13px] font-semibold text-sys-strong [&::-webkit-details-marker]:hidden">
        Opciones de Instagram
        <ChevronDown className="h-4 w-4 text-sys-dim transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Segmented
            label="Tipo de publicación"
            items={[{ id: "feed", label: isReel ? "Reel" : "Feed" }, { id: "story", label: "Historia" }]}
            value={value.publicationType}
            onChange={(next) => update("publicationType", next)}
          />
          <p className="text-[12px] tabular-nums text-sys-dim">
            {quotas.length > 0
              ? <>Publicaciones disponibles: {quotas.map((quota) => `${accounts.length > 1 ? `${quota.label} ` : ""}${Math.max(0, quota.quotaTotal - quota.quotaUsage)} de ${quota.quotaTotal}`).join(", ")}</>
              : quotaError ? <span className="text-sys-warn">Cuota no disponible</span> : "Consultando cuota…"}
          </p>
        </div>
        {isStory ? <p className="text-[12px] text-sys-dim">Las historias no llevan texto, ubicación, colaboradores, comentarios ni colaboración pagada. Instagram las elimina después de 24 horas.</p> : null}

        {isReel && !isStory ? (
          <section>
            <h4 className="mb-2 text-[12px] text-sys-dim">Música de Instagram</h4>
            {accounts.length > 1 ? <select value={audioAccountId} onChange={(event) => setAudioAccountId(event.target.value)} className={cn(INPUT, "mb-2")} aria-label="Cuenta usada para buscar música">{accounts.map((account) => <option key={account.id} value={account.id}>{account.label}</option>)}</select> : null}
            <div className="flex gap-2">
              <input aria-label="Buscar música" value={audioQuery} onChange={(event) => setAudioQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void searchAudio() } }} placeholder="Canción o artista; vacío muestra tendencias" className={cn(INPUT, "min-w-0")} />
              <Button loading={audioLoading} onClick={() => void searchAudio()} className="h-auto">Buscar</Button>
            </div>
            {audioError ? (
              <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px] text-sys-warn">
                <p className="min-w-0 flex-1 basis-52">{audioError}</p>
                <Button loading={reconnecting} onClick={onReconnect}>Reconectar Instagram con Facebook</Button>
              </div>
            ) : null}
            {audioResults.length > 0 ? (
              <div className={cn(SURFACE, "mt-2 max-h-56 divide-y divide-sys-line overflow-y-auto")}>
                {audioResults.map((audio) => (
                  <button key={audio.audioId} type="button" aria-pressed={value.audio?.audioId === audio.audioId} onClick={() => update("audio", audio)} className={cn("flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-sys-hover focus-visible:!outline-offset-[-2px]", value.audio?.audioId === audio.audioId && "bg-sys-line/60")}>
                    {audio.coverArtworkThumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={audio.coverArtworkThumbnailUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                    ) : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-sys-line text-sys-dim"><Music2 className="h-4 w-4" aria-hidden /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-sys-strong">{audio.title || "Audio de Instagram"}</span>
                      <span className="block truncate text-[12px] text-sys-dim">{audio.displayArtist || (audio.igUsername ? `@${audio.igUsername}` : "Instagram")}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {value.audio ? (
              <div className="mt-3 space-y-2 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sys-strong"><span className="text-sys-dim">Elegida:</span> {value.audio.title || "Audio seleccionado"}</span>
                  <Button variant="ghost" onClick={() => update("audio", null)}>Quitar</Button>
                </div>
                {value.audio.downloadUrl ? <audio controls preload="none" src={value.audio.downloadUrl} className="h-8 w-full" /> : null}
                <label className="block text-[12px] text-sys-dim">Volumen de música: {value.audioVolume}%<input type="range" min="0" max="100" value={value.audioVolume} onChange={(event) => update("audioVolume", Number(event.target.value))} className="mt-1 w-full accent-[rgb(var(--sys-accent))]" /></label>
                <label className="block text-[12px] text-sys-dim">Volumen original del video: {value.videoVolume}%<input type="range" min="0" max="100" value={value.videoVolume} onChange={(event) => update("videoVolume", Number(event.target.value))} className="mt-1 w-full accent-[rgb(var(--sys-accent))]" /></label>
              </div>
            ) : null}
            <p className="mt-2 text-[12px] text-sys-dim">El catálogo de música y las colaboraciones pagadas requieren conexión mediante Facebook.</p>
          </section>
        ) : null}

        {!isStory ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Colaboradores" hint="Hasta 3, separados por coma."><input value={value.collaborators} onChange={(event) => update("collaborators", event.target.value)} placeholder="@cuenta1, @cuenta2" className={INPUT} /></Field>
            <Field label="Ubicación" hint="Debe ser una página con dirección cargada."><input inputMode="numeric" value={value.locationId} onChange={(event) => update("locationId", event.target.value.replace(/\D/g, ""))} placeholder="ID de página de Facebook" className={INPUT} /></Field>
            {isReel ? <Field label="Nombre del audio original"><input value={value.audioName} onChange={(event) => update("audioName", event.target.value)} maxLength={100} placeholder="Ej. Sonido original Quepia" className={INPUT} /></Field> : null}
            <Field label="Primer comentario automático" className="sm:col-span-2"><textarea value={value.firstComment} onChange={(event) => update("firstComment", event.target.value)} rows={2} maxLength={2200} placeholder="Hashtags, información adicional o enlace" className={cn(INPUT, "resize-y")} /></Field>
          </div>
        ) : null}

        <section>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[12px] text-sys-dim">Etiquetar personas</h4>
            <Button variant="ghost" onClick={addTag} disabled={value.userTags.length >= 20}><Plus className="h-3.5 w-3.5" aria-hidden />Agregar</Button>
          </div>
          <div className="space-y-2">
            {value.userTags.map((tag) => (
              <div key={tag.id} className="flex items-end gap-2">
                <div className={cn("grid min-w-0 flex-1 gap-2", !isReel && "grid-cols-3 sm:grid-cols-[minmax(0,1fr)_72px_72px_72px]")}>
                  <Field label="Usuario" className={cn(!isReel && "col-span-3 sm:col-span-1")}><input value={tag.username} onChange={(event) => changeTag(tag.id, { username: event.target.value })} placeholder="@usuario" className={INPUT} /></Field>
                  {!isReel ? <>
                    <Field label="X %"><input type="number" min="0" max="100" value={tag.xPercent} onChange={(event) => changeTag(tag.id, { xPercent: Number(event.target.value) })} className={INPUT} /></Field>
                    <Field label="Y %"><input type="number" min="0" max="100" value={tag.yPercent} onChange={(event) => changeTag(tag.id, { yPercent: Number(event.target.value) })} className={INPUT} /></Field>
                    <Field label="Archivo n.º"><input type="number" min="1" max={Math.max(1, mediaCount)} value={tag.mediaIndex + 1} onChange={(event) => changeTag(tag.id, { mediaIndex: Math.max(0, Number(event.target.value) - 1) })} className={INPUT} /></Field>
                  </> : null}
                </div>
                <IconButton label={`Quitar etiqueta ${tag.username || "vacía"}`} onClick={() => update("userTags", value.userTags.filter((item) => item.id !== tag.id))}><Trash2 className="h-4 w-4" /></IconButton>
              </div>
            ))}
          </div>
        </section>

        <div className="divide-y divide-sys-line border-y border-sys-line">
          {isReel && !isStory ? <Option checked={value.shareToFeed} onChange={(next) => update("shareToFeed", next)} hint="El reel también aparece en el feed principal.">Mostrar también en el feed</Option> : null}
          {!isStory ? <Option checked={value.commentsEnabled} onChange={(next) => update("commentsEnabled", next)}>Permitir comentarios</Option> : null}
          {isReel && !isStory ? <Option checked={value.muteAudio} onChange={(next) => update("muteAudio", next)}>Silenciar audio original</Option> : null}
          {isStory && hasVideo ? <Option checked={value.muteAudio} onChange={(next) => update("muteAudio", next)}>Silenciar video de la historia</Option> : null}
          <Option checked={value.isAiGenerated} onChange={(next) => update("isAiGenerated", next)}>Etiquetar contenido generado con IA</Option>
          {isReel && !isStory ? (
            <div>
              <Option checked={value.trialReel} onChange={(next) => update("trialReel", next)} hint="Se muestra primero a personas que no siguen la cuenta.">Reel de prueba</Option>
              {value.trialReel ? <select aria-label="Cuándo pasa al feed" value={value.trialGraduationStrategy} onChange={(event) => update("trialGraduationStrategy", event.target.value as InstagramOptionsDraft["trialGraduationStrategy"])} className={cn(INPUT, "mb-3")}><option value="MANUAL">Pasar al feed manualmente</option><option value="SS_PERFORMANCE">Pasar automáticamente si funciona bien</option></select> : null}
            </div>
          ) : null}
          {!isStory ? (
            <div>
              <Option checked={value.isPaidPartnership} onChange={(next) => update("isPaidPartnership", next)} hint="Muestra la etiqueta de colaboración pagada de Instagram.">Colaboración pagada</Option>
              {value.isPaidPartnership ? <input aria-label="Marcas de la colaboración" value={value.brandedContentSponsors} onChange={(event) => update("brandedContentSponsors", event.target.value)} placeholder="@marca1, @marca2 (opcional)" className={cn(INPUT, "mb-3")} /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </details>
  )
}
