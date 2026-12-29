"use client"

import Image from "next/image"
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, ImageIcon, RotateCcw } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Button, IconButton, Modal, SURFACE } from "../ui"
import {
  defaultZernioMediaEdit,
  ZERNIO_MEDIA_FORMATS,
  type ZernioMediaEdit,
  type ZernioMediaFormat,
} from "@/lib/zernio/media-formats"
import {
  INSTAGRAM_REEL_MAX_SECONDS,
  INSTAGRAM_REEL_MIN_SECONDS,
} from "@/lib/zernio/publishing-rules"

export type ZernioPreviewAsset = {
  id: string
  name: string
  previewUrl: string | null
  fileType: string | null
  editable: boolean
  assetType: string
}

type Props = {
  open: boolean
  assets: ZernioPreviewAsset[]
  content: string
  accountLabel: string
  edits: Record<string, ZernioMediaEdit>
  onEditChange: (assetId: string, edit: ZernioMediaEdit) => void
  onOrderChange: (assetIds: string[]) => void
  onClose: () => void
}

const FORMAT_ORDER: ZernioMediaFormat[] = ["original", "portrait", "square", "landscape"]

type VideoMetadata = {
  duration: number
  width: number
  height: number
}

function MediaFrame({
  asset,
  edit,
  onVideoMetadata,
}: {
  asset: ZernioPreviewAsset
  edit: ZernioMediaEdit
  onVideoMetadata?: (metadata: VideoMetadata) => void
}) {
  const preset = ZERNIO_MEDIA_FORMATS[edit.format]
  const cropped = Boolean(preset.width && preset.height && asset.editable)

  if (!asset.previewUrl) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-sys-dim">
        <ImageIcon className="h-8 w-8" />
        <span className="text-[13px]">Vista previa no disponible</span>
      </div>
    )
  }

  if (asset.fileType?.startsWith("video/")) {
    return (
      <video
        src={asset.previewUrl}
        controls
        playsInline
        preload="metadata"
        className="h-full w-full object-contain"
        onLoadedMetadata={(event) => {
          const video = event.currentTarget
          onVideoMetadata?.({
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight,
          })
        }}
      />
    )
  }

  return (
    <Image
      src={asset.previewUrl}
      alt={asset.name}
      fill
      unoptimized
      sizes="(max-width: 768px) 92vw, 520px"
      className="transition-transform duration-150"
      style={cropped
        ? {
            objectFit: "cover",
            objectPosition: `${edit.positionX}% ${edit.positionY}%`,
            transform: `scale(${edit.zoom})`,
            transformOrigin: `${edit.positionX}% ${edit.positionY}%`,
          }
        : { objectFit: "contain" }}
    />
  )
}

export function ZernioMediaPreparer({
  open,
  assets,
  content,
  accountLabel,
  edits,
  onEditChange,
  onOrderChange,
  onClose,
}: Props) {
  const [activeAssetId, setActiveAssetId] = useState<string | null>(assets[0]?.id || null)
  const [videoMetadata, setVideoMetadata] = useState<Record<string, VideoMetadata>>({})

  useEffect(() => {
    if (!assets.some((asset) => asset.id === activeAssetId)) setActiveAssetId(assets[0]?.id || null)
  }, [activeAssetId, assets])

  const activeIndex = Math.max(0, assets.findIndex((asset) => asset.id === activeAssetId))
  const activeAsset = assets[activeIndex] || null
  const activeEdit = activeAsset
    ? edits[activeAsset.id] || defaultZernioMediaEdit(activeAsset.id)
    : null
  const isReel = assets.length === 1 && assets[0]?.assetType === "reel"
  const activeVideoMetadata = activeAsset ? videoMetadata[activeAsset.id] : null
  const reelFileTypeValid = Boolean(activeAsset?.fileType && ["video/mp4", "video/quicktime"].includes(activeAsset.fileType))
  const reelDurationValid = activeVideoMetadata
    ? activeVideoMetadata.duration >= INSTAGRAM_REEL_MIN_SECONDS
      && activeVideoMetadata.duration <= INSTAGRAM_REEL_MAX_SECONDS
    : null
  const reelAspectValid = activeVideoMetadata
    ? Math.abs((activeVideoMetadata.width / activeVideoMetadata.height) - (9 / 16)) < 0.02
    : null
  const commonFormat = useMemo(() => {
    const firstEditable = assets.find((asset) => asset.editable)
    return firstEditable
      ? (edits[firstEditable.id]?.format || "original")
      : "original"
  }, [assets, edits])

  if (!open) return null

  const applyFormat = (format: ZernioMediaFormat) => {
    assets.forEach((asset) => {
      if (!asset.editable) return
      const current = edits[asset.id] || defaultZernioMediaEdit(asset.id)
      onEditChange(asset.id, { ...current, format })
    })
  }

  const move = (index: number, direction: -1 | 1) => {
    const asset = assets[index]
    const next = index + direction
    if (!asset || next < 0 || next >= assets.length) return
    if (asset.id !== activeAssetId) setActiveAssetId(asset.id)
    const order = assets.map((item) => item.id)
    ;[order[index], order[next]] = [order[next], order[index]]
    onOrderChange(order)
  }

  const showAsset = (index: number) => {
    const normalized = (index + assets.length) % assets.length
    setActiveAssetId(assets[normalized]?.id || null)
  }

  const preset = activeEdit ? ZERNIO_MEDIA_FORMATS[activeEdit.format] : ZERNIO_MEDIA_FORMATS.original
  const aspectRatio = isReel
    ? "9 / 16"
    : preset.width && preset.height
      ? `${preset.width} / ${preset.height}`
      : "4 / 5"

  return (
    <div className="relative z-[120]">
      <Modal
        size="xl"
        title={`Vista previa del ${isReel ? "reel" : "post"}`}
        description={isReel ? "Vista 9:16 sin recorte; al publicar se normaliza a MP4/H.264." : "El original no se modifica. El recorte se genera al publicar."}
        onClose={onClose}
        footer={<Button variant="primary" onClick={onClose}>Usar esta {isReel ? "vista previa" : "preparación"}</Button>}
      >
        <div className="grid gap-6 sm:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
          <section aria-label="Vista previa" className="min-w-0">
            <div className={cn("mx-auto overflow-hidden rounded-lg border border-sys-line bg-sys-card", isReel ? "max-w-[300px]" : "max-w-[460px]")}>
              <p className="truncate px-3 py-2.5 text-[13px] font-medium text-sys-strong">{accountLabel || "Cuenta seleccionada"}</p>
              <div className="relative overflow-hidden bg-black" style={{ aspectRatio }}>
                {activeAsset && activeEdit ? (
                  <MediaFrame
                    asset={activeAsset}
                    edit={activeEdit}
                    onVideoMetadata={(metadata) => setVideoMetadata((current) => (
                      current[activeAsset.id]?.duration === metadata.duration
                        && current[activeAsset.id]?.width === metadata.width
                        && current[activeAsset.id]?.height === metadata.height
                        ? current
                        : { ...current, [activeAsset.id]: metadata }
                    ))}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-[13px] text-[#bbb]">Seleccioná al menos un archivo</div>
                )}
                {assets.length > 1 && (
                  <>
                    <button type="button" aria-label="Placa anterior" onClick={() => showAsset(activeIndex - 1)} className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-[#fff]">
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label="Placa siguiente" onClick={() => showAsset(activeIndex + 1)} className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-[#fff]">
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <span className="absolute right-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[12px] tabular-nums text-[#fff]">{activeIndex + 1}/{assets.length}</span>
                  </>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words px-3 py-3 text-[13px] leading-relaxed text-sys-soft">{content || "Sin copy"}</p>
            </div>
            <p className="mt-2 text-center text-[12px] text-sys-dim">Aproximada: Instagram puede mostrarla con diferencias.</p>
          </section>

          <div className="min-w-0 space-y-5 text-[13px]">
            {isReel ? (
              <section>
                <h3 className="font-semibold text-sys-strong">Reel vertical, 9:16</h3>
                <p className="mt-1 text-sys-dim">Se publica este único video, completo y sin recortes. Antes de enviarlo se convierte a MP4/H.264, 1080 × 1920 y 30 fps.</p>
                <ul className="mt-3 divide-y divide-sys-line border-y border-sys-line">
                  <Requirement ok>Un único archivo de video</Requirement>
                  <Requirement ok={reelFileTypeValid}>{reelFileTypeValid ? "Formato MP4 o MOV compatible" : "El archivo debe ser MP4 o MOV"}</Requirement>
                  <Requirement ok={reelDurationValid}>{activeVideoMetadata
                    ? `${activeVideoMetadata.duration.toFixed(1)} s, ${reelDurationValid ? "duración compatible" : "debe durar entre 3 s y 15 min"}`
                    : "Duración: se verifica al cargar el video"}</Requirement>
                  <Requirement ok={reelAspectValid}>{activeVideoMetadata
                    ? `${activeVideoMetadata.width} × ${activeVideoMetadata.height}, ${reelAspectValid ? "vertical 9:16" : "se adaptará a 1080 × 1920"}`
                    : "Resolución: se verifica al cargar el video"}</Requirement>
                </ul>
                {activeAsset && <p className="mt-3 truncate text-[12px] text-sys-dim">Archivo: {activeAsset.name}</p>}
              </section>
            ) : (
              <section>
                <h3 className="mb-2 font-semibold text-sys-strong">{assets.length > 1 ? "Formato del carrusel" : "Formato"}</h3>
                <div className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")} role="group" aria-label="Formato">
                  {FORMAT_ORDER.map((format) => {
                    const item = ZERNIO_MEDIA_FORMATS[format]
                    const active = commonFormat === format
                    return (
                      <button key={format} type="button" aria-pressed={active} onClick={() => applyFormat(format)} className="flex min-h-10 w-full items-center gap-3 px-3 py-1.5 text-left transition-colors hover:bg-sys-hover focus-visible:!outline-offset-[-2px]">
                        <span className={cn(active ? "font-medium text-sys-strong" : "text-sys-soft")}>{item.label}</span>
                        <span className="min-w-0 flex-1 truncate text-[12px] text-sys-dim">{item.hint}</span>
                        <Check className={cn("h-4 w-4 shrink-0 text-sys-accent", !active && "invisible")} aria-hidden />
                      </button>
                    )
                  })}
                </div>
                {assets.length > 1 && commonFormat === "original" && (
                  <p className="mt-2 text-[12px] text-sys-warn">En Instagram, la primera placa define la proporción de todo el carrusel. Elegí un formato común para evitar recortes automáticos.</p>
                )}
              </section>
            )}

            {activeAsset && activeEdit && !isReel && (
              <section className="border-t border-sys-line pt-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="min-w-0 truncate font-semibold text-sys-strong">Encuadre{assets.length > 1 && ` de la placa ${activeIndex + 1}`}</h3>
                  <IconButton label="Restablecer encuadre" onClick={() => onEditChange(activeAsset.id, { ...defaultZernioMediaEdit(activeAsset.id), format: commonFormat })}><RotateCcw className="h-3.5 w-3.5" /></IconButton>
                </div>
                {!activeAsset.editable ? (
                  <p className="text-sys-dim">Este archivo no se puede recortar acá: el recorte está disponible para imágenes guardadas en el sistema.</p>
                ) : activeEdit.format === "original" ? (
                  <p className="text-sys-dim">Elegí 4:5, 1:1 o 1.91:1 para habilitar zoom y posición.</p>
                ) : (
                  <div className="space-y-3">
                    <Slider label="Zoom" output={`${activeEdit.zoom.toFixed(2)}×`} min={1} max={3} step={0.01} value={activeEdit.zoom} onChange={(zoom) => onEditChange(activeAsset.id, { ...activeEdit, zoom })} />
                    <Slider label="Posición horizontal" output={`${Math.round(activeEdit.positionX)}%`} min={0} max={100} step={1} value={activeEdit.positionX} onChange={(positionX) => onEditChange(activeAsset.id, { ...activeEdit, positionX })} />
                    <Slider label="Posición vertical" output={`${Math.round(activeEdit.positionY)}%`} min={0} max={100} step={1} value={activeEdit.positionY} onChange={(positionY) => onEditChange(activeAsset.id, { ...activeEdit, positionY })} />
                  </div>
                )}
              </section>
            )}

            {!isReel && assets.length > 1 && (
              <section className="border-t border-sys-line pt-4">
                <h3 className="mb-2 font-semibold text-sys-strong">Orden de placas <span className="ml-1 font-normal tabular-nums text-sys-dim">{assets.length}</span></h3>
                <ol className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")}>
                  {assets.map((asset, index) => (
                    <li key={asset.id} className={cn("flex items-center gap-1 pr-1", asset.id === activeAssetId && "bg-sys-line/60")}>
                      <button type="button" aria-label={`Ver placa ${index + 1}: ${asset.name}`} aria-pressed={asset.id === activeAssetId} onClick={() => setActiveAssetId(asset.id)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-3 text-left focus-visible:!outline-offset-[-2px]">
                        <span className="w-4 shrink-0 tabular-nums text-sys-dim">{index + 1}</span>
                        <span className="min-w-0 truncate text-sys-soft">{asset.name}</span>
                      </button>
                      <IconButton label="Mover placa hacia atrás" disabled={index === 0} onClick={() => move(index, -1)}><ChevronUp className="h-4 w-4" /></IconButton>
                      <IconButton label="Mover placa hacia adelante" disabled={index === assets.length - 1} onClick={() => move(index, 1)}><ChevronDown className="h-4 w-4" /></IconButton>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}

/** `null`: todavía no se sabe. */
function Requirement({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-center gap-2 py-2", ok === false ? "text-sys-warn" : "text-sys-soft")}>
      {ok ? <Check className="h-4 w-4 shrink-0 text-sys-ok" aria-hidden /> : ok === false ? <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> : <Circle className="h-4 w-4 shrink-0 text-sys-dim" aria-hidden />}
      {children}
    </li>
  )
}

function Slider({ label, output, value, onChange, ...range }: { label: string; output: string; min: number; max: number; step: number; value: number; onChange: (value: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-[12px] text-sys-dim"><span>{label}</span><span className="tabular-nums text-sys-soft">{output}</span></span>
      <input type="range" {...range} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-full accent-[rgb(var(--sys-accent))] [@media(pointer:coarse)]:h-8" />
    </label>
  )
}
