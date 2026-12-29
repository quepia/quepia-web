"use client"

import { useState, useEffect } from "react"
import { Download, MessageSquare, X } from "lucide-react"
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
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { getAnnotations, createAnnotation, resolveAnnotation } from "@/lib/sistema/actions/assets"
import {
    type AssetWithVersions,
    type Annotation,
    type FeedbackType,
    FEEDBACK_TYPE_LABELS,
    FEEDBACK_TYPE_COLORS,
    type ApprovalStatus,
    APPROVAL_STATUS_LABELS,
} from "@/types/sistema"
import { Button, EmptyState, IconButton, INPUT, Loading, Segmented, Status, type Tone } from "@/components/sistema/ui"

export const STATUS_TONES: Record<ApprovalStatus, Tone> = {
    pending_review: "warn",
    changes_requested: "danger",
    approved_internal: "default",
    approved_final: "ok",
    published: "dim",
}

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

    const dialogRef = useDialog<HTMLDivElement>(isOpen, onClose)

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

    const pending = annotations.filter(a => !a.resolved)
    const resolved = annotations.filter(a => a.resolved)
    const renderNote = (ann: Annotation) => (
        <AnnotationItem
            key={ann.id}
            annotation={ann}
            isSelected={selectedAnnotationId === ann.id}
            onSelect={() => setSelectedAnnotationId(ann.id)}
            onResolve={() => handleResolveToggle(ann)}
        />
    )

    return (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={asset.nombre} className="fixed inset-0 z-[60] flex flex-col bg-sys-panel">
            <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-sys-line px-2 py-2 sm:px-3">
                <div className="flex min-w-0 flex-1 basis-72 items-center gap-2">
                    <IconButton label="Cerrar" onClick={onClose}><X className="h-4 w-4" /></IconButton>
                    <div className="flex min-w-0 flex-1 items-baseline gap-3">
                        <h2 className="truncate text-[15px] font-semibold text-sys-strong">{asset.nombre}</h2>
                        <Status tone={STATUS_TONES[asset.approval_status]} className="shrink-0">{APPROVAL_STATUS_LABELS[asset.approval_status]}</Status>
                    </div>
                </div>

                <div className="flex w-full items-center gap-1 sm:w-auto">
                    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
                        {asset.versions && asset.versions.length > 1 ? (
                            <>
                                <Segmented
                                    label="Versión"
                                    className="shrink-0"
                                    items={asset.versions.map(v => ({ id: v.id, label: `v${v.version_number}` }))}
                                    value={activeVersionId}
                                    onChange={setActiveVersionId}
                                />
                                {canCompare && <Button variant="ghost" className="px-2.5" onClick={() => setShowComparison(true)}>Comparar</Button>}
                            </>
                        ) : <span className="px-2 text-[12px] tabular-nums text-sys-dim">v{activeVersion.version_number}</span>}
                    </div>
                    <IconButton
                        label="Descargar"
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
                    >
                        <Download className="h-4 w-4" />
                    </IconButton>
                    <Button variant="ghost" className="px-2.5" aria-expanded={showSidebar} onClick={() => setShowSidebar(!showSidebar)}>
                        <MessageSquare className="h-4 w-4" />
                        Notas
                        {pending.length > 0 && <span className="tabular-nums text-sys-dim">{pending.length}</span>}
                    </Button>
                </div>
            </header>

            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
                <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[#050505]">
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
                            className="h-full w-full object-contain"
                        />
                    ) : shouldUseIframePreview && iframeUrl ? (
                        <iframe
                            src={iframeUrl}
                            className="h-full w-full border-0"
                            allow="autoplay; fullscreen"
                            title={`Vista previa de ${asset.nombre}`}
                        />
                    ) : (
                        <EmptyState
                            title="Este formato no tiene vista previa"
                            action={<a href={originalUrl} target="_blank" rel="noopener noreferrer" className="text-[13px] text-sys-accent hover:underline">Abrir el archivo original</a>}
                        />
                    )}
                </div>

                {showSidebar && (
                    <aside aria-label="Notas" className="flex h-[42svh] w-full shrink-0 flex-col border-t border-sys-line md:h-auto md:w-[340px] md:border-l md:border-t-0">
                        <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 pl-4 pr-2">
                            <h3 className="text-[13px] font-semibold text-sys-strong">
                                Notas {pending.length > 0 && <span className="ml-1 font-normal tabular-nums text-sys-dim">{pending.length}</span>}
                            </h3>
                            {!draft && <Button variant="ghost" className="px-2" onClick={() => startNote(-1, -1)}>Comentario general</Button>}
                        </div>

                        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
                            {draft && (
                                <div className="space-y-3 border-y border-sys-line px-4 py-3">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-[13px] font-medium text-sys-strong">{draft.x < 0 ? "Comentario general" : "Nota en la imagen"}</span>
                                        <IconButton label="Descartar nota" className="-mr-2" onClick={() => setDraft(null)}><X className="h-4 w-4" /></IconButton>
                                    </div>
                                    <textarea
                                        aria-label="Comentario"
                                        value={draft.content}
                                        onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                                        placeholder="Escribí tu comentario"
                                        autoFocus
                                        rows={3}
                                        className={cn(INPUT, "resize-y leading-5")}
                                    />
                                    <div className="flex items-center gap-2">
                                        <select
                                            aria-label="Tipo de comentario"
                                            value={draft.type}
                                            onChange={(e) => setDraft({ ...draft, type: e.target.value as FeedbackType })}
                                            className={cn(INPUT, "min-w-0 flex-1")}
                                        >
                                            {(Object.entries(FEEDBACK_TYPE_LABELS) as [FeedbackType, string][]).map(([key, label]) => (
                                                <option key={key} value={key}>{label}</option>
                                            ))}
                                        </select>
                                        <Button variant="primary" onClick={handleSaveAnnotation} disabled={!draft.content.trim()} loading={submitting}>Guardar nota</Button>
                                    </div>
                                </div>
                            )}

                            {pending.length > 0 && <ul className="divide-y divide-sys-line">{pending.map(renderNote)}</ul>}

                            {resolved.length > 0 && (
                                <>
                                    <h4 className="border-t border-sys-line px-4 pb-1 pt-4 text-[12px] text-sys-dim">Resueltas <span className="tabular-nums">{resolved.length}</span></h4>
                                    <ul className="divide-y divide-sys-line">{resolved.map(renderNote)}</ul>
                                </>
                            )}

                            {!activeNotes && <Loading label="Cargando notas" />}
                            {activeNotes === "error" && (
                                <p role="alert" className="px-4 py-3 text-[13px] text-sys-danger">
                                    No se pudieron cargar las notas.{" "}
                                    <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
                                </p>
                            )}

                            {!draft && Array.isArray(activeNotes) && annotations.length === 0 && (
                                <EmptyState
                                    title="Sin notas en esta versión"
                                    description={isImage ? "Tocá la imagen para marcar un punto o dejá un comentario general." : "Dejá un comentario general sobre este archivo."}
                                />
                            )}
                        </div>
                    </aside>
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
    return (
        <li className={cn("relative px-4 py-3 transition-colors", isSelected ? "bg-sys-line/60" : "hover:bg-sys-line/30")}>
            {/* El botón cubre la fila: marca la nota en la imagen. */}
            <button type="button" aria-pressed={isSelected} onClick={onSelect} className="flex w-full items-center gap-2 text-left text-[12px] text-sys-dim after:absolute after:inset-0">
                {/* Mismo color que el punto sobre la imagen. */}
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: FEEDBACK_TYPE_COLORS[annotation.feedback_type] }} />
                <span className="min-w-0 flex-1 truncate">{FEEDBACK_TYPE_LABELS[annotation.feedback_type]}</span>
                <span className="shrink-0 tabular-nums">
                    {new Date(annotation.created_at).toLocaleString("es-AR", { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Cordoba' })}
                </span>
            </button>
            <p className={cn("mt-1 whitespace-pre-line break-words text-[13px] leading-5", annotation.resolved ? "text-sys-dim" : "text-sys-strong")}>
                {annotation.contenido}
            </p>
            <Button variant="ghost" className="relative -ml-2 mt-1 h-7 px-2 text-[12px]" onClick={onResolve}>
                {annotation.resolved ? "Reabrir" : "Resolver"}
            </Button>
        </li>
    )
}
