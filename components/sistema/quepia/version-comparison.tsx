"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { Columns2, Layers, X, ZoomIn, ZoomOut } from "lucide-react"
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
      className="rounded-md border border-white/10 bg-[#141414] px-2 py-1.5 text-xs text-white outline-none focus:border-quepia-cyan"
    >
      {sorted.map((option) => (
        <option key={option.id} value={option.id}>v{option.version_number} · {formatDate(option.created_at)}</option>
      ))}
    </select>
  )

  const modeClass = (active: boolean) => cn(
    "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors",
    active ? "bg-white/10 text-white" : "text-white/50 hover:text-white/80"
  )

  return (
    <div role="dialog" aria-modal="true" aria-label={`Comparar versiones de ${assetName}`} className="fixed inset-0 z-[70] flex flex-col bg-[#0a0a0a]">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <h2 className="min-w-0 truncate text-sm font-medium text-white">{assetName}</h2>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" aria-pressed={!diffMode} onClick={() => setDiffMode(false)} className={modeClass(!diffMode)}>
            <Columns2 className="h-3.5 w-3.5" /> Lado a lado
          </button>
          <button type="button" aria-pressed={diffMode} onClick={() => setDiffMode(true)} className={modeClass(diffMode)}>
            <Layers className="h-3.5 w-3.5" /> Superpuestas
          </button>
          <button type="button" onClick={onClose} aria-label="Cerrar comparación" className="ml-2 rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2">
        {renderSelect("Versión de la izquierda", left, (id) => setPicked((prev) => ({ ...prev, left: id })))}
        {notesFailed && <span role="alert" className="text-xs text-red-300">No se pudieron cargar todas las notas.</span>}
        {renderSelect("Versión de la derecha", right, (id) => setPicked((prev) => ({ ...prev, right: id })))}
      </div>

      <div className="flex flex-1 overflow-hidden">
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
            <div className="w-px shrink-0 bg-white/10" />
            {renderPanel(right, rightPanelRef, "right")}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 border-t border-white/10 px-4 py-3 text-xs text-white/50">
        <label className="flex items-center gap-2">
          <ZoomOut className="h-4 w-4" />
          <input aria-label="Zoom" type="range" min={10} max={200} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className="w-32 accent-quepia-cyan" />
          <ZoomIn className="h-4 w-4" />
          <span className="w-10 text-center">{zoom}%</span>
        </label>
        {diffMode && (
          <label className="flex items-center gap-2">
            v{left.version_number}
            <input aria-label="Mezcla entre versiones" type="range" min={0} max={100} value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} className="w-32 accent-quepia-cyan" />
            v{right.version_number}
          </label>
        )}
      </div>
    </div>
  )
}

function VersionImage({ version, className }: { version: AssetVersion; className: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p className="p-6 text-xs text-white/50">No se pudo cargar la imagen de v{version.version_number}.</p>
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={imageOf(version)} alt={`v${version.version_number}`} className={className} draggable={false} onError={() => setFailed(true)} />
  )
}
