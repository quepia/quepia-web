"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { X } from "lucide-react"
import { IconButton, INPUT, Segmented } from "@/components/sistema/ui"
import { getAnnotations } from "@/lib/sistema/actions/assets"
import { isLikelyImageAsset } from "@/lib/sistema/asset-link-utils"
import { useEscapeLayer } from "@/lib/sistema/hooks/useEscapeLayer"
import { cn } from "@/lib/sistema/utils"
import { FEEDBACK_TYPE_COLORS, type Annotation, type AssetVersion } from "@/types/sistema"

const imageOf = (version: AssetVersion) => version.preview_url || version.file_url || ""

/** Solo las imágenes se pueden superponer o mirar lado a lado. */
export function comparableVersions(versions: AssetVersion[] = []) {
  return versions
    .filter((version) => imageOf(version) && isLikelyImageAsset(version.file_type, version.original_filename || version.storage_path || version.file_url))
    .sort((a, b) => a.version_number - b.version_number)
}

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Argentina/Cordoba" })

interface VersionComparisonProps {
  versions: AssetVersion[]
  /** Queda a la derecha; a la izquierda va la anterior. */
  currentVersionId?: string
  onClose: () => void
  assetName: string
}

export default function VersionComparison({ versions, currentVersionId, onClose, assetName }: VersionComparisonProps) {
  useEscapeLayer(true, onClose)
  const sorted = useMemo(() => comparableVersions(versions), [versions])

  const [picked, setPicked] = useState<{ left?: string; right?: string }>({})
  const found = sorted.findIndex((version) => version.id === currentVersionId)
  const currentIndex = Math.max(1, found === -1 ? sorted.length - 1 : found)
  const right = sorted.find((version) => version.id === picked.right) || sorted[currentIndex]
  const left = sorted.find((version) => version.id === picked.left) || sorted[currentIndex - 1]

  const [zoom, setZoom] = useState(100)
  const [diffMode, setDiffMode] = useState(false)
  const [opacity, setOpacity] = useState(50)
  const [notes, setNotes] = useState<Record<string, Annotation[] | "error">>({})

  const leftId = left?.id
  const rightId = right?.id
  useEffect(() => {
    let cancelled = false
    for (const id of new Set([leftId, rightId])) {
      if (!id) continue
      getAnnotations(id)
        .then((result) => result.success && result.data ? result.data : "error" as const, () => "error" as const)
        .then((data) => { if (!cancelled) setNotes((prev) => ({ ...prev, [id]: data })) })
    }
    return () => { cancelled = true }
  }, [leftId, rightId])

  const leftPanelRef = useRef<HTMLDivElement>(null)
  const rightPanelRef = useRef<HTMLDivElement>(null)
  const syncing = useRef(false)
  const handleScroll = useCallback((source: "left" | "right") => {
    if (syncing.current) return
    syncing.current = true
    const from = source === "left" ? leftPanelRef.current : rightPanelRef.current
    const to = source === "left" ? rightPanelRef.current : leftPanelRef.current
    if (from && to) {
      to.scrollTop = from.scrollTop
      to.scrollLeft = from.scrollLeft
    }
    requestAnimationFrame(() => { syncing.current = false })
  }, [])

  if (!left || !right) return null

  const notesFailed = notes[left.id] === "error" || notes[right.id] === "error"
  const scale = { transform: `scale(${zoom / 100})`, transformOrigin: "top left" }

  // Coordenada negativa: comentario general, no tiene punto en la imagen.
  const renderDots = (versionId: string) => {
    const list = notes[versionId]
    if (!Array.isArray(list)) return null
    return list.filter((note) => note.x_percent >= 0 && note.y_percent >= 0).map((note) => (
      <div
        key={note.id}
        title={note.contenido}
        className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
        style={{ left: `${note.x_percent}%`, top: `${note.y_percent}%`, backgroundColor: FEEDBACK_TYPE_COLORS[note.feedback_type] }}
      />
    ))
  }

  const renderPanel = (version: AssetVersion, ref: RefObject<HTMLDivElement | null>, side: "left" | "right") => (
    <div ref={ref} onScroll={() => handleScroll(side)} className="relative flex-1 overflow-auto">
      <div className="relative inline-block" style={scale}>
        <VersionImage key={version.id} version={version} className="block max-w-none" />
        {renderDots(version.id)}
      </div>
    </div>
  )

  const renderSelect = (label: string, version: AssetVersion, onPick: (id: string) => void) => (
    <select
      aria-label={label}
      value={version.id}
      onChange={(event) => onPick(event.target.value)}
      className={cn(INPUT, "w-auto min-w-0 max-w-full")}
    >
      {sorted.map((option) => (
        <option key={option.id} value={option.id}>v{option.version_number} · {formatDate(option.created_at)}</option>
      ))}
    </select>
  )

  return (
    <div role="dialog" aria-modal="true" aria-label={`Comparar versiones de ${assetName}`} className="fixed inset-0 z-[70] flex flex-col bg-sys-panel">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-sys-line px-2 py-2 sm:px-3">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-2">
          <IconButton label="Cerrar comparación" onClick={onClose}><X className="h-4 w-4" /></IconButton>
          <h2 className="truncate text-[15px] font-semibold text-sys-strong">{assetName}</h2>
        </div>
        <Segmented
          label="Modo de comparación"
          items={[{ id: "side", label: "Lado a lado" }, { id: "over", label: "Superpuestas" }]}
          value={diffMode ? "over" : "side"}
          onChange={(mode) => setDiffMode(mode === "over")}
        />
      </header>

      <div className="flex shrink-0 items-center justify-between gap-3 px-3 py-2">
        {renderSelect("Versión de la izquierda", left, (id) => setPicked((prev) => ({ ...prev, left: id })))}
        {notesFailed && <span role="alert" className="text-[12px] text-sys-danger">No se pudieron cargar todas las notas.</span>}
        {renderSelect("Versión de la derecha", right, (id) => setPicked((prev) => ({ ...prev, right: id })))}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden bg-[#050505]">
        {diffMode ? (
          <div className="relative flex-1 overflow-auto">
            <div className="relative inline-block" style={scale}>
              <VersionImage key={left.id} version={left} className="block max-w-none" />
              {renderDots(left.id)}
              <div className="absolute inset-0" style={{ opacity: opacity / 100 }}>
                <VersionImage key={right.id} version={right} className="block h-full w-full object-contain" />
                {renderDots(right.id)}
              </div>
            </div>
          </div>
        ) : (
          <>
            {renderPanel(left, leftPanelRef, "left")}
            <div className="w-px shrink-0 bg-sys-line" />
            {renderPanel(right, rightPanelRef, "right")}
          </>
        )}
      </div>

      <footer className="flex min-h-12 shrink-0 flex-wrap items-center justify-center gap-x-8 gap-y-1 border-t border-sys-line px-4 py-2 text-[12px] tabular-nums text-sys-dim">
        <label className="flex min-h-8 items-center gap-2">
          Zoom
          <input type="range" min={10} max={200} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className="w-36 accent-sys-accent" />
          <span className="w-10 text-right">{zoom}%</span>
        </label>
        {diffMode && (
          <label className="flex min-h-8 items-center gap-2">
            v{left.version_number}
            <input aria-label="Mezcla entre versiones" type="range" min={0} max={100} value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} className="w-36 accent-sys-accent" />
            v{right.version_number}
          </label>
        )}
      </footer>
    </div>
  )
}

function VersionImage({ version, className }: { version: AssetVersion; className: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p className="p-6 text-[13px] text-sys-dim">No se pudo cargar la imagen de v{version.version_number}.</p>
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={imageOf(version)} alt={`v${version.version_number}`} className={className} draggable={false} onError={() => setFailed(true)} />
  )
}
