"use client"

import { useState, useEffect } from "react"
import {
    X,
    MessageSquare,
    CheckCircle2,
    AlertCircle,
    Send,
    Maximize2,
    Minimize2,
    GitCompare,
    Download,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import {
    isExternalAssetSource,
    isGoogleDriveUrl,
    isLikelyImageAsset,
    isLikelyVideoAsset,
    toGoogleDrivePreviewUrl,
} from "@/lib/sistema/asset-link-utils"
// Use the wrapper to avoid SSR issues
import AnnotationCanvasWrapper from "./annotation-canvas-wrapper"
import VersionComparison, { comparableVersions } from "./version-comparison"
import { useToast } from "@/components/ui/toast-provider"
import { currentVersionOf } from "@/lib/sistema/hooks/useAssets"
import { useAnnotationDraft } from "@/lib/sistema/hooks/useAnnotationDraft"
import { useEscapeLayer } from "@/lib/sistema/hooks/useEscapeLayer"
import { getAnnotations, createAnnotation, resolveAnnotation } from "@/lib/sistema/actions/assets"
import {
    type AssetWithVersions,
    type Annotation,
    type FeedbackType,
    FEEDBACK_TYPE_LABELS,
    FEEDBACK_TYPE_COLORS,
    APPROVAL_STATUS_LABELS,
    APPROVAL_STATUS_COLORS
} from "@/types/sistema"

interface AssetDetailModalProps {
    asset: AssetWithVersions
    initialVersionId?: string
    isOpen: boolean
    onClose: () => void
}

export function AssetDetailModal({
    asset,
    initialVersionId,
    isOpen,
    onClose
}: AssetDetailModalProps) {
    const { toast } = useToast()
    const [pickedVersionId, setActiveVersionId] = useState(initialVersionId)
    const activeVersion = asset.versions?.find(v => v.id === pickedVersionId) || currentVersionOf(asset)
    const activeVersionId = activeVersion?.id || ""

    // Cada respuesta queda atada a su versión: una lenta no pisa la que se está mirando.
    const [notes, setNotes] = useState<Record<string, Annotation[] | "error">>({})
    const [attempt, setAttempt] = useState(0)
    const activeNotes = notes[activeVersionId]
    const annotations = Array.isArray(activeNotes) ? activeNotes : []

    const { draft, setDraft, placeDraft } = useAnnotationDraft(activeVersionId)
    const [submitting, setSubmitting] = useState(false)
    const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
    const [showSidebar, setShowSidebar] = useState(true)
    const [showComparison, setShowComparison] = useState(false)
    const canCompare = comparableVersions(asset.versions).length > 1

    useEscapeLayer(isOpen, onClose)

    useEffect(() => {
        if (!isOpen || !activeVersionId) return
        let cancelled = false
        getAnnotations(activeVersionId)
            .then(res => res.success && res.data ? res.data : "error" as const, () => "error" as const)
            .then(data => { if (!cancelled) setNotes(prev => ({ ...prev, [activeVersionId]: data })) })
        return () => { cancelled = true }
    }, [isOpen, activeVersionId, attempt])

    const updateNotes = (versionId: string, change: (list: Annotation[]) => Annotation[]) =>
        setNotes(prev => {
            const list = prev[versionId]
            return { ...prev, [versionId]: change(Array.isArray(list) ? list : []) }
        })

    const startNote = (x: number, y: number) => {
        placeDraft(x, y)
        setSelectedAnnotationId(null)
        setShowSidebar(true)
    }

    const handleSaveAnnotation = async () => {
        if (!draft?.content.trim() || !activeVersionId || submitting) return
        const versionId = activeVersionId

        setSubmitting(true)
        const res = await createAnnotation({
            asset_version_id: versionId,
            x_percent: draft.x,
            y_percent: draft.y,
            feedback_type: draft.type,
            contenido: draft.content.trim()
        }).catch(() => null)
        setSubmitting(false)

        const saved = res?.success ? res.data : undefined
        if (!saved) {
            toast({ title: "No se guardó la nota", description: "Tu texto sigue ahí. Probá de nuevo.", variant: "error" })
            return
        }
        updateNotes(versionId, list => [...list, saved])
        setDraft(null, versionId)
    }

    const handleResolveToggle = async (ann: Annotation) => {
        const mark = (resolved: boolean) => updateNotes(ann.asset_version_id, list =>
            list.map(a => a.id === ann.id ? { ...a, resolved } : a))
        mark(!ann.resolved)
        const res = await resolveAnnotation(ann.id, !ann.resolved).catch(() => ({ success: false as const, error: "No pudimos conectarnos. Probá de nuevo." }))
        if (!res.success) {
            mark(ann.resolved)
            toast({ title: "No se actualizó la nota", description: res.error, variant: "error" })
        }
    }

    if (!isOpen || !activeVersion) return null

    const sourcePath = activeVersion.storage_path || activeVersion.file_url
    const originalUrl = activeVersion.file_url || sourcePath || ""
    const previewUrl = activeVersion.preview_url || activeVersion.file_url || sourcePath || ""
    const fileNameOrUrl = activeVersion.original_filename || sourcePath || originalUrl
    const isImage = isLikelyImageAsset(activeVersion.file_type, fileNameOrUrl)
    const isGoogleDrive = isGoogleDriveUrl(sourcePath || originalUrl)
    const isVideo = !isGoogleDrive && isLikelyVideoAsset(activeVersion.file_type, fileNameOrUrl)
    const isExternalSource = isExternalAssetSource(sourcePath)
    const shouldUseIframePreview = (isGoogleDrive && !(isImage && activeVersion.preview_url)) || (asset.asset_type === "reel" && isExternalSource && !isImage && !isVideo)
    const iframeUrl = isGoogleDrive
        ? toGoogleDrivePreviewUrl(sourcePath || originalUrl) || originalUrl
        : (sourcePath || originalUrl)

    // Group annotations
    const activeAnnotations = annotations
    const pendingReview = activeAnnotations.filter(a => !a.resolved)
    const resolved = activeAnnotations.filter(a => a.resolved)

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-sm">
            <div className="relative w-full h-full flex flex-col md:flex-row overflow-hidden">

                {/* Main Canvas Area */}
                <div className="flex-1 relative bg-[#050505] flex flex-col">
                    {/* Header Overlay */}
                    <div className="absolute top-0 left-0 right-0 p-4 z-10 flex items-center justify-between bg-gradient-to-b from-black/80 to-transparent pointer-events-none">
                        <div className="pointer-events-auto flex items-center gap-3">
                            <button onClick={onClose} className="p-2 bg-black/50 hover:bg-white/10 rounded-full text-white transition-colors">
                                <X className="w-5 h-5" />
                            </button>
                            <div>
                                <h2 className="text-white font-medium text-lg drop-shadow-md">{asset.nombre}</h2>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs text-white/60 bg-black/40 px-2 py-0.5 rounded">v{activeVersion.version_number}</span>
                                    <span
                                        className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                                        style={{
                                            backgroundColor: APPROVAL_STATUS_COLORS[asset.approval_status] + '30',
                                            color: APPROVAL_STATUS_COLORS[asset.approval_status] // Use 100% opacity color for text
                                        }}
                                    >
                                        {APPROVAL_STATUS_LABELS[asset.approval_status]}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="pointer-events-auto flex items-center gap-2">
                            {asset.versions && asset.versions.length > 1 && (
                                <>
                                    {canCompare && <button
                                        onClick={() => setShowComparison(true)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-black/50 hover:bg-white/10 rounded-lg text-white/70 hover:text-white transition-colors border border-white/10 text-xs"
                                        title="Comparar versiones"
                                    >
                                        <GitCompare className="w-3.5 h-3.5" />
                                        Comparar
                                    </button>}
                                    <div className="bg-black/50 rounded-lg p-1 flex items-center gap-1 border border-white/10">
                                        {asset.versions.map(v => (
                                            <button
                                                key={v.id}
                                                onClick={() => setActiveVersionId(v.id)}
                                                className={cn(
                                                    "px-2 py-1 text-xs rounded hover:bg-white/10 transition-colors",
                                                    v.id === activeVersionId ? "bg-quepia-cyan/20 text-quepia-cyan font-medium" : "text-white/60"
                                                )}
                                            >
                                                v{v.version_number}
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                            <button
                                onClick={() => {
                                    if (!originalUrl) return

                                    if (isExternalSource) {
                                        window.open(sourcePath || originalUrl, "_blank", "noopener,noreferrer")
                                        return
                                    }

                                    const link = document.createElement("a")
                                    link.href = originalUrl
                                    link.download = activeVersion.original_filename || asset.nombre
                                    link.target = "_blank"
                                    document.body.appendChild(link)
                                    link.click()
                                    document.body.removeChild(link)
                                }}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-black/50 hover:bg-white/10 rounded-lg text-white/70 hover:text-white transition-colors border border-white/10 text-xs"
                                title="Descargar"
                            >
                                <Download className="w-3.5 h-3.5" />
                                Descargar
                            </button>
                            <button
                                onClick={() => setShowSidebar(!showSidebar)}
                                className="p-2 bg-black/50 hover:bg-white/10 rounded-lg text-white/70 hover:text-white transition-colors border border-white/10"
                                title={showSidebar ? "Ocultar panel" : "Ver panel"}
                            >
                                {showSidebar ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 w-full h-full relative bg-black flex items-center justify-center">
                        {isImage ? (
                            <AnnotationCanvasWrapper
                                imageUrl={previewUrl}
                                annotations={annotations.filter(ann => ann.x_percent >= 0 && ann.y_percent >= 0)}
                                onAddAnnotation={startNote}
                                onSelectAnnotation={(ann) => {
                                    setSelectedAnnotationId(ann.id)
                                    if (!showSidebar) setShowSidebar(true)
                                }}
                                selectedAnnotationId={selectedAnnotationId}
                            />
                        ) : isVideo ? (
                            <video
                                src={previewUrl}
                                poster={activeVersion.thumbnail_url || undefined}
                                controls
                                playsInline
                                className="w-full h-full object-contain bg-black"
                            />
                        ) : shouldUseIframePreview && iframeUrl ? (
                            <div className="w-full h-full">
                                <iframe
                                    src={iframeUrl}
                                    className="w-full h-full border-0"
                                    allow="autoplay; fullscreen"
                                    title="Asset Preview"
                                />
                            </div>
                        ) : (
                            <div className="w-full h-full flex items-center justify-center flex-col gap-4">
                                <p className="text-white/50">Vista previa no disponible para este formato</p>
                                <a
                                    href={originalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-quepia-cyan hover:underline"
                                >
                                    Abrir archivo original
                                </a>
                            </div>
                        )}
                    </div>
                </div>

                {/* Right Sidebar */}
                {showSidebar && (
                    <div className="w-full md:w-[350px] bg-[#111] border-l border-white/10 flex flex-col h-[50vh] md:h-full shadow-2xl z-20">
                        <div className="p-4 border-b border-white/10 flex items-center justify-between">
                            <h3 className="text-white font-medium flex items-center gap-2">
                                <MessageSquare className="w-4 h-4 text-quepia-cyan" />
                                Comentarios
                            </h3>
                            {!draft && (
                                <button type="button" onClick={() => startNote(-1, -1)} className="text-xs text-quepia-cyan hover:underline">
                                    Comentario general
                                </button>
                            )}
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-6">
                            {/* Creation Form */}
                            {draft && (
                                <div className="bg-white/[0.05] border border-quepia-cyan/50 rounded-lg p-3 animate-in slide-in-from-right-2 fade-in duration-200">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-xs font-medium text-white/70">{draft.x < 0 ? "Comentario general" : "Nota en la imagen"}</span>
                                        <button type="button" aria-label="Descartar nota" onClick={() => setDraft(null)} className="text-white/30 hover:text-white">
                                            <X className="w-3 h-3" />
                                        </button>
                                    </div>

                                    <div className="space-y-3">
                                        <div>
                                            <label className="text-[10px] text-white/40 mb-1 block">Tipo de comentario</label>
                                            <select
                                                value={draft.type}
                                                onChange={(e) => setDraft({ ...draft, type: e.target.value as FeedbackType })}
                                                className="w-full bg-black/40 border border-white/10 rounded px-2 py-1.5 text-xs text-white/80 outline-none focus:border-quepia-cyan"
                                            >
                                                {(Object.entries(FEEDBACK_TYPE_LABELS) as [FeedbackType, string][]).map(([key, label]) => (
                                                    <option key={key} value={key}>{label}</option>
                                                ))}
                                            </select>
                                        </div>

                                        <textarea
                                            value={draft.content}
                                            onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                                            placeholder="Escribí tu comentario"
                                            autoFocus
                                            className="w-full bg-black/40 border border-white/10 rounded px-3 py-2 text-sm text-white placeholder:text-white/20 min-h-[80px] outline-none focus:border-quepia-cyan resize-none"
                                        />

                                        <div className="flex justify-end pt-1">
                                            <button
                                                onClick={handleSaveAnnotation}
                                                disabled={!draft.content.trim() || submitting}
                                                className="bg-quepia-cyan text-black text-xs font-semibold px-4 py-2 rounded-md hover:bg-quepia-cyan/90 disabled:opacity-50 flex items-center gap-2"
                                            >
                                                {submitting ? "Guardando..." : "Guardar nota"}
                                                {!submitting && <Send className="w-3 h-3" />}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* List - Pending */}
                            {pendingReview.length > 0 && (
                                <div className="space-y-3">
                                    {pendingReview.map(ann => (
                                        <AnnotationItem
                                            key={ann.id}
                                            annotation={ann}
                                            isSelected={selectedAnnotationId === ann.id}
                                            onSelect={() => setSelectedAnnotationId(ann.id)}
                                            onResolve={() => handleResolveToggle(ann)}
                                        />
                                    ))}
                                </div>
                            )}

                            {/* List - Resolved */}
                            {resolved.length > 0 && (
                                <div className="space-y-3 pt-4 border-t border-white/5">
                                    <h4 className="text-xs font-semibold text-white/30 uppercase tracking-wider mb-2">Resueltos</h4>
                                    {resolved.map(ann => (
                                        <AnnotationItem
                                            key={ann.id}
                                            annotation={ann}
                                            isSelected={selectedAnnotationId === ann.id}
                                            onSelect={() => setSelectedAnnotationId(ann.id)}
                                            onResolve={() => handleResolveToggle(ann)}
                                        />
                                    ))}
                                </div>
                            )}

                            {!activeNotes && <p className="text-xs text-white/40">Cargando notas…</p>}
                            {activeNotes === "error" && (
                                <p role="alert" className="text-xs text-red-300">
                                    No se pudieron cargar las notas.{" "}
                                    <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
                                </p>
                            )}

                            {!draft && Array.isArray(activeNotes) && annotations.length === 0 && (
                                <div className="text-center py-10 text-white/20">
                                    <div className="w-12 h-12 rounded-full bg-white/5 mx-auto flex items-center justify-center mb-3">
                                        <AlertCircle className="w-6 h-6 opacity-30" />
                                    </div>
                                    <p className="text-sm">Sin anotaciones</p>
                                    <p className="text-xs mt-1 max-w-[200px] mx-auto opacity-60">{isImage ? "Hacé clic en la imagen para marcar un punto o dejá un comentario general." : "Dejá un comentario general sobre este archivo."}</p>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {showComparison && (
                <VersionComparison
                    onClose={() => setShowComparison(false)}
                    versions={asset.versions || []}
                    currentVersionId={currentVersionOf(asset)?.id}
                    assetName={asset.nombre}
                />
            )}
        </div>
    )
}

function AnnotationItem({
    annotation,
    isSelected,
    onSelect,
    onResolve
}: {
    annotation: Annotation,
    isSelected: boolean,
    onSelect: () => void,
    onResolve: () => void
}) {
    const color = FEEDBACK_TYPE_COLORS[annotation.feedback_type]

    return (
        <div
            onClick={onSelect}
            className={cn(
                "p-3 rounded-lg border transition-all cursor-pointer group relative",
                isSelected
                    ? "bg-white/[0.08] border-quepia-cyan/30"
                    : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.04]",
                annotation.resolved && "opacity-50 hover:opacity-100"
            )}
            style={isSelected ? { borderLeft: `3px solid ${color}` } : { borderLeft: `3px solid transparent` }}
        >
            <div className="flex items-start gap-2 mb-1">
                <span
                    className="w-2 h-2 rounded-full mt-1.5 shrink-0"
                    style={{ backgroundColor: color }}
                />
                <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-white/90 truncate">
                            {FEEDBACK_TYPE_LABELS[annotation.feedback_type]}
                        </span>
                        <span className="text-[10px] text-white/30">
                            {new Date(annotation.created_at).toLocaleString("es-AR", { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Cordoba' })}
                        </span>
                    </div>
                </div>
            </div>

            <p className="text-sm text-white/70 pl-4 break-words leading-relaxed">
                {annotation.contenido}
            </p>

            <div className="flex items-center justify-end mt-2 pt-2 border-t border-white/[0.03] gap-2">
                <button
                    onClick={(e) => { e.stopPropagation(); onResolve() }}
                    className={cn(
                        "text-[10px] flex items-center gap-1 px-2 py-1 rounded transition-colors",
                        annotation.resolved
                            ? "bg-white/10 text-white/60 hover:text-white"
                            : "bg-green-500/10 text-green-400 hover:bg-green-500/20"
                    )}
                >
                    <CheckCircle2 className="w-3 h-3" />
                    {annotation.resolved ? "Reabrir" : "Resolver"}
                </button>
            </div>
        </div>
    )
}
