"use client"

import React, { useRef, useState } from "react"
import {
    Calendar,
    Check,
    CheckCircle2,
    Circle,
    CloudUpload,
    Film,
    Folder,
    GitBranch,
    ImageIcon,
    LayoutGrid,
    Link2,
    MoreHorizontal,
    Paperclip,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { UserAvatar } from "./user-avatar"
import { getTaskDeadlineDateKey, toTaskDeadlineTimestamp } from "@/lib/sistema/task-deadlines"
import { MAX_CARD_THUMBNAILS } from "@/lib/sistema/task-thumbnails"
import type { Subtask, SistemaUser, Task, TaskType, TaskUpdate } from "@/types/sistema"
import { PRIORITY_COLORS, PRIORITY_LABELS, Priority, TASK_TYPE_COLORS, TASK_TYPE_LABELS } from "@/types/sistema"
import type { TaskMenuAnchor } from "@/components/sistema/quepia/task-context-menu"
import { descriptionPreview } from "@/components/sistema/quepia/task-description"
import { uploadAssetFile, type UploadProgressUpdate } from "@/lib/sistema/asset-upload"

const DAY_IN_MS = 24 * 60 * 60 * 1000
const dayNumber = (dateKey: string) => Date.parse(`${dateKey}T00:00:00Z`) / DAY_IN_MS
const formatDay = (dateKey: string, options: Intl.DateTimeFormatOptions) =>
    new Date(`${dateKey}T12:00:00Z`).toLocaleDateString("es-AR", { ...options, timeZone: "UTC" })

export type QuickEditDraft = Pick<TaskUpdate, "titulo" | "priority" | "deadline">

// --- Card design tokens -----------------------------------------------------
// Flat surfaces, 1px borders and a hover that only shifts background/border.
// No elevation or translate: cards must read as rows of a list, not floating chips.
const CARD_BASE =
    "group relative cursor-pointer rounded-lg border px-3 py-2.5 text-left transition-colors duration-150"
const CARD_SURFACE = "border-white/[0.07] bg-[#141619] hover:border-white/[0.14] hover:bg-[#191c21]"
const CARD_SURFACE_NESTED = "border-white/[0.06] bg-[#111316] hover:border-white/[0.12] hover:bg-[#16191d]"
// Tree rail for nested cards (children and subtasks).
const CARD_NESTED_LAYOUT =
    "ml-5 w-[calc(100%-20px)] before:absolute before:inset-y-0 before:-left-3 before:w-px before:bg-white/[0.09]"
const META_ROW = "mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] leading-none text-white/40"
const GHOST_ACTION =
    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white/35 opacity-0 transition-colors duration-150 hover:bg-white/[0.07] hover:text-quepia-cyan focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"

/** El título es el botón que abre la tarea: así se llega con Tab y se abre con Enter. */
const TITLE_BUTTON = "w-full cursor-pointer rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-quepia-cyan"

const PRIORITY_LEVELS: Record<Priority, number> = { P1: 3, P2: 3, P3: 2, P4: 1 }

/** Linear-style priority glyph: three bars filled up to the priority level. */
function PriorityGlyph({ priority }: { priority: Priority }) {
    const level = PRIORITY_LEVELS[priority] ?? 1
    const color = PRIORITY_COLORS[priority]
    return (
        <span
            className="inline-flex items-end gap-[2px]"
            title={`Prioridad: ${PRIORITY_LABELS[priority]}`}
            aria-label={`Prioridad ${PRIORITY_LABELS[priority]}`}
        >
            {[0, 1, 2].map((i) => (
                <span
                    key={i}
                    className="w-[3px] rounded-[1px]"
                    style={{
                        height: `${4 + i * 2.5}px`,
                        backgroundColor: i < level ? color : "rgba(255,255,255,0.16)"
                    }}
                />
            ))}
        </span>
    )
}

/** Renders *emphasis* markers inside a task title. */
function renderTaskTitle(title: string) {
    return title.split(/(\*[^*]+\*)/).map((part, i) => {
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return (
                <span key={i} className="font-semibold text-quepia-cyan">
                    {part.slice(1, -1)}
                </span>
            )
        }
        return <span key={i}>{part}</span>
    })
}

export const SubtaskPreviewCard = React.memo(function SubtaskPreviewCard({ subtask, parent, onOpen }: {
    subtask: Subtask
    parent: Task
    onOpen: (task: Task) => void
}) {
    return (
        <div
            onClick={() => onOpen(parent)}
            className={cn(CARD_BASE, CARD_SURFACE_NESTED, CARD_NESTED_LAYOUT, subtask.completed && "opacity-55")}
        >
            <div className="flex items-start gap-2.5">
                <div className="mt-[1px] shrink-0">
                    {subtask.completed ? (
                        <CheckCircle2 className="h-[15px] w-[15px] text-white/30" />
                    ) : (
                        <Circle className="h-[15px] w-[15px] text-white/25" />
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <button
                        type="button"
                        className={cn(
                            TITLE_BUTTON,
                            "text-[13px] font-medium leading-[1.35]",
                            subtask.completed ? "text-white/40 line-through decoration-white/20" : "text-white/85"
                        )}
                    >
                        {subtask.titulo}
                    </button>
                    <p className="mt-0.5 truncate text-[11px] leading-none text-white/30">{parent.titulo}</p>
                    <div className={META_ROW}>
                        <span className="inline-flex items-center gap-1 text-white/30">
                            <GitBranch className="h-3 w-3" />
                            Subtarea
                        </span>
                    </div>
                </div>
            </div>
        </div>
    )
})

type CardAsset = NonNullable<Task["assets"]>[number]

function assetKind(asset: CardAsset): { icon: typeof Film; label: string } {
    if (asset.asset_type === "carousel") return { icon: LayoutGrid, label: "Carrusel" }
    if (asset.asset_type === "folder") return { icon: Folder, label: "Carpeta" }
    if (asset.asset_type === "reel") return { icon: Film, label: "Reel" }
    if (asset.file_type?.startsWith("video/")) return { icon: Film, label: "Video" }
    return { icon: ImageIcon, label: "Imagen" }
}

/** Miniatura generada o, si no hay, el ícono del tipo. Nunca el archivo original. */
function AssetThumb({ asset }: { asset: CardAsset }) {
    const [failedUrl, setFailedUrl] = useState<string | null>(null)
    const { icon: Icon, label } = assetKind(asset)
    const url = asset.thumbnail_url && asset.thumbnail_url !== failedUrl ? asset.thumbnail_url : null

    return (
        <div
            title={label}
            className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-[5px] border border-white/[0.08] bg-white/[0.04]"
        >
            {url ? (
                <>
                    {/* La miniatura ya viene chica y firmada: optimizarla otra vez solo suma demora. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={url}
                        alt={label}
                        width={28}
                        height={28}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        onError={() => setFailedUrl(url)}
                        className="h-full w-full object-cover"
                    />
                    {asset.asset_type && asset.asset_type !== "single" && (
                        <span className="absolute bottom-0 right-0 flex h-3 w-3 items-center justify-center rounded-tl-[4px] bg-black/70">
                            <Icon className="h-2 w-2 text-white/70" />
                        </span>
                    )}
                </>
            ) : (
                <Icon className="h-3.5 w-3.5 text-white/40" aria-label={label} />
            )}
        </div>
    )
}

export function QuickEditCard({ task, draft, onSave, onCancel }: {
    task: Task
    /** Lo que se había escrito cuando falló el guardado anterior. */
    draft?: QuickEditDraft
    onSave: (task: Task, changes: QuickEditDraft) => void
    onCancel: () => void
}) {
    const [title, setTitle] = useState(draft?.titulo ?? task.titulo)
    const [priority, setPriority] = useState<Priority>(draft?.priority ?? task.priority ?? "P4")
    const [date, setDate] = useState((draft?.deadline !== undefined ? draft.deadline?.split("T")[0] : getTaskDeadlineDateKey(task)) || "")
    const canSave = title.trim().length > 0

    const save = () => {
        if (!canSave) return
        const changes: QuickEditDraft = {}
        if (title.trim() !== task.titulo) changes.titulo = title.trim()
        if (priority !== task.priority) changes.priority = priority
        if (date !== (getTaskDeadlineDateKey(task) || "")) changes.deadline = toTaskDeadlineTimestamp(date)
        onSave(task, changes)
    }

    return (
        <div
            className="w-full cursor-default rounded-lg border border-quepia-cyan/40 bg-[#16191d] p-3 text-left"
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation()
                    onCancel()
                }
                if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") save()
            }}
        >
            <input
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="mb-3 w-full border-none bg-transparent p-0 text-[13.5px] font-medium leading-[1.35] text-white outline-none placeholder:text-white/25"
                placeholder="Nombre de la tarea"
                aria-label="Nombre de la tarea"
                autoFocus
            />
            <div className="mb-3 flex items-center gap-2">
                <select
                    value={priority}
                    onChange={(event) => setPriority(event.target.value as Priority)}
                    aria-label="Prioridad"
                    className="cursor-pointer appearance-none rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-white/75 outline-none hover:bg-white/[0.08]"
                >
                    {Object.entries(PRIORITY_LABELS).map(([key, label]) => (
                        <option key={key} value={key} className="bg-[#16191d]">{label}</option>
                    ))}
                </select>
                <input
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    aria-label="Vencimiento"
                    className="cursor-pointer rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-white/75 outline-none hover:bg-white/[0.08] [color-scheme:dark]"
                />
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.06] pt-2.5">
                <button
                    type="button"
                    onClick={onCancel}
                    className="rounded-md px-2.5 py-1.5 text-[11px] text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white/80"
                >
                    Cancelar
                </button>
                <button
                    type="button"
                    onClick={save}
                    disabled={!canSave}
                    className="rounded-md bg-quepia-cyan px-3 py-1.5 text-[11px] font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                    Guardar
                </button>
            </div>
        </div>
    )
}

interface TaskCardProps {
    task: Task & { assignee?: SistemaUser | null }
    isChild: boolean
    parentTitle?: string
    /** Hoy en Córdoba (YYYY-MM-DD). */
    todayKey: string
    userId?: string
    onOpen: (task: Task) => void
    onOpenMenu: (task: Task, anchor: TaskMenuAnchor) => void
    onToggleComplete: (task: Task) => void
    onDragStart: (task: Task) => void
    onDragEnd: () => void
    onAssetsUploaded: () => void
}

// Todas las propiedades son estables: una tarjeta se redibuja solo si cambia su tarea.
export const TaskCard = React.memo(function TaskCard({
    task,
    isChild,
    parentTitle,
    todayKey,
    userId,
    onOpen,
    onOpenMenu,
    onToggleComplete,
    onDragStart,
    onDragEnd,
    onAssetsUploaded,
}: TaskCardProps) {
    const [uploadQueue, setUploadQueue] = useState<UploadProgressUpdate[]>([])
    const [isFileDragOver, setIsFileDragOver] = useState(false)
    const [isDragging, setIsDragging] = useState(false)
    const fileInputRef = useRef<HTMLInputElement>(null)

    const updateUploadQueue = (update: UploadProgressUpdate) => {
        setUploadQueue((prev) => {
            const idx = prev.findIndex((u) => u.id === update.id)
            if (idx === -1) return [...prev, update]
            const next = [...prev]
            next[idx] = { ...next[idx], ...update }
            return next
        })
    }

    const handleFilesUpload = async (list: File[]) => {
        if (!userId || list.length === 0) return
        setUploadQueue([])
        for (const file of list) {
            try {
                await uploadAssetFile({
                    file,
                    taskId: task.id,
                    projectId: task.project_id,
                    userId,
                    onProgress: updateUploadQueue,
                })
            } catch (err: unknown) {
                updateUploadQueue({
                    id: `${file.name}-${Date.now()}`,
                    fileName: file.name,
                    percent: 0,
                    stage: "error",
                    message: err instanceof Error ? err.message : "Error subiendo archivo",
                })
            }
        }
        // Quedan a la vista solo los que fallaron.
        setUploadQueue((prev) => prev.filter((item) => item.stage === "error"))
        onAssetsUploaded()
    }

    const hasFiles = (event: React.DragEvent) => Boolean(userId) && Array.from(event.dataTransfer?.types || []).includes("Files")

    const priority = task.priority || "P4"
    const deadlineDate = getTaskDeadlineDateKey(task)
    const dueDayOffset = deadlineDate ? dayNumber(deadlineDate) - dayNumber(todayKey) : null
    const isOverdue = dueDayOffset !== null && dueDayOffset < 0 && !task.completed
    const isDueSoon = dueDayOffset !== null && dueDayOffset >= 0 && dueDayOffset <= 2 && !task.completed
    const dueLabel = !deadlineDate ? null
        : dueDayOffset === 0 ? "Hoy"
            : dueDayOffset === 1 ? "Mañana"
                : dueDayOffset === -1 ? "Ayer"
                    : formatDay(deadlineDate, { day: "numeric", month: "short" })

    // Structured briefs start with an uppercase heading; show the first real lines instead.
    const descriptionSummary = task.descripcion ? descriptionPreview(task.descripcion) : ""

    const assets = task.assets || []
    const shownAssets = assets.slice(0, MAX_CARD_THUMBNAILS)
    const pendingAssets = assets.filter(a => a.approval_status === "pending_review").length
    const changesRequestedAssets = assets.filter(a => a.approval_status === "changes_requested").length
    const approvedAssets = assets.filter(a => ["approved_internal", "approved_final", "published"].includes(a.approval_status)).length

    const youtube = task.type_metadata?.youtube
    const youtubeThumbUrl = typeof youtube?.thumbnail_url === "string" && /^https?:/i.test(youtube.thumbnail_url) ? youtube.thumbnail_url : null

    // Breadcrumb shown above the title when the task hangs from a parent.
    const parentLabel = task.parent_task?.titulo || parentTitle || (task.parent_task_id ? "Subtarea" : null)
    const visibleLabels = task.labels?.slice(0, 2) ?? []
    const extraLabels = (task.labels?.length ?? 0) - visibleLabels.length

    return (
        <div
            draggable
            onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move"
                event.dataTransfer.setData("text/plain", task.titulo)
                setIsDragging(true)
                onDragStart(task)
            }}
            onDragEnd={() => {
                setIsDragging(false)
                onDragEnd()
            }}
            onClick={() => onOpen(task)}
            onContextMenu={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onOpenMenu(task, { x: event.clientX, y: event.clientY })
            }}
            onDragOver={(event) => {
                if (!hasFiles(event)) return
                event.preventDefault()
                event.stopPropagation()
                setIsFileDragOver(true)
            }}
            onDragLeave={() => setIsFileDragOver(false)}
            onDrop={(event) => {
                if (!hasFiles(event)) return
                event.preventDefault()
                event.stopPropagation()
                setIsFileDragOver(false)
                void handleFilesUpload(Array.from(event.dataTransfer.files))
            }}
            className={cn(
                CARD_BASE,
                isChild ? cn(CARD_SURFACE_NESTED, CARD_NESTED_LAYOUT) : CARD_SURFACE,
                isDragging && "opacity-40 border-[rgba(42,231,228,0.45)]",
                task.completed && "opacity-55",
                // Overdue is the only state that earns a full-height accent rail.
                isOverdue && "after:absolute after:inset-y-2 after:left-0 after:w-[2px] after:rounded-r-full after:bg-red-500/70",
                isFileDragOver && "border-[#2ae7e4] bg-[rgba(42,231,228,0.08)]"
            )}
        >
            {isFileDragOver && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border border-dashed border-[rgba(42,231,228,0.6)] bg-[#0a0a0a]/80">
                    <div className="flex items-center gap-1.5 text-[11px] text-white/75">
                        <CloudUpload className="h-3.5 w-3.5 text-quepia-cyan" />
                        Soltá para subir archivos
                    </div>
                </div>
            )}

            <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
                className="hidden"
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                    const files = Array.from(event.target.files || [])
                    // Permite volver a elegir el mismo archivo.
                    event.target.value = ""
                    void handleFilesUpload(files)
                }}
            />

            <div className="flex items-start gap-2.5">
                {/* Complete toggle — neutral by default so it never competes with the title. */}
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation()
                        onToggleComplete(task)
                    }}
                    className="group/check mt-[1px] shrink-0"
                    title={task.completed ? "Marcar como pendiente" : "Marcar como completada"}
                    aria-label={task.completed ? "Marcar como pendiente" : "Marcar como completada"}
                >
                    {task.completed ? (
                        <div className="flex h-[15px] w-[15px] items-center justify-center rounded-full bg-white/20">
                            <Check className="h-2.5 w-2.5 text-white/80" />
                        </div>
                    ) : (
                        <div className="flex h-[15px] w-[15px] items-center justify-center rounded-full border border-white/25 transition-colors group-hover/check:border-quepia-cyan group-hover/check:bg-[rgba(42,231,228,0.12)]">
                            <Check className="h-2 w-2 text-quepia-cyan opacity-0 transition-opacity group-hover/check:opacity-100" />
                        </div>
                    )}
                </button>

                <div className="min-w-0 flex-1">
                    {parentLabel && (
                        <div className="mb-1 flex items-center gap-1 text-[11px] leading-none text-white/30">
                            <GitBranch className="h-3 w-3 shrink-0" />
                            <span className="truncate" title={parentLabel}>{parentLabel}</span>
                        </div>
                    )}

                    <button
                        type="button"
                        className={cn(
                            TITLE_BUTTON,
                            "text-[13.5px] font-medium leading-[1.35]",
                            task.completed ? "text-white/40 line-through decoration-white/20" : "text-white/90"
                        )}
                    >
                        {renderTaskTitle(task.titulo)}
                    </button>

                    {descriptionSummary && (
                        <p className="mt-1 line-clamp-2 text-[12px] font-normal leading-[1.45] text-white/40">
                            {descriptionSummary}
                        </p>
                    )}

                    {/* Media preview: YouTube frame wins over the asset strip. */}
                    {youtubeThumbUrl ? (
                        <div className="mt-2 overflow-hidden rounded-md border border-white/[0.07] bg-black/30">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={youtubeThumbUrl} alt="" className="h-20 w-full object-cover" loading="lazy" decoding="async" draggable={false} />
                        </div>
                    ) : shownAssets.length > 0 && (
                        <div className="mt-2 flex items-center gap-1">
                            {shownAssets.map((asset) => <AssetThumb key={asset.id} asset={asset} />)}
                            {assets.length > shownAssets.length && (
                                <span className="ml-0.5 text-[10px] text-white/30">+{assets.length - shownAssets.length}</span>
                            )}
                        </div>
                    )}

                    {/* Metadata: one flat row, colour reserved for what needs action. */}
                    <div className={META_ROW}>
                        {priority !== "P4" && <PriorityGlyph priority={priority} />}

                        {deadlineDate && (
                            <span
                                className={cn(
                                    "inline-flex items-center gap-1",
                                    isOverdue ? "font-medium text-red-400" : isDueSoon ? "text-amber-400" : "text-white/40"
                                )}
                                title={formatDay(deadlineDate, { day: "numeric", month: "long", year: "numeric" })}
                            >
                                <Calendar className="h-3 w-3" />
                                {dueLabel}
                            </span>
                        )}

                        {task.task_type && (
                            <span className="inline-flex items-center gap-1.5 text-white/45">
                                <span
                                    className="h-1.5 w-1.5 rounded-full"
                                    style={{ backgroundColor: TASK_TYPE_COLORS[task.task_type as TaskType] }}
                                />
                                {TASK_TYPE_LABELS[task.task_type as TaskType]}
                            </span>
                        )}

                        {assets.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-white/40" title={`${assets.length} archivo(s) · ${approvedAssets} aprobado(s)`}>
                                <Paperclip className="h-3 w-3" />
                                {assets.length}
                            </span>
                        )}

                        {/* A single review signal: blockers first, then pending. */}
                        {changesRequestedAssets > 0 ? (
                            <span className="inline-flex items-center gap-1 text-red-400/85" title="Archivos con cambios pedidos">
                                <span className="h-1.5 w-1.5 rounded-full bg-red-400/85" />
                                {changesRequestedAssets}
                            </span>
                        ) : pendingAssets > 0 ? (
                            <span className="inline-flex items-center gap-1 text-amber-400/85" title="Archivos esperando revisión">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-400/85" />
                                {pendingAssets}
                            </span>
                        ) : assets.length > 0 && approvedAssets === assets.length ? (
                            <Check className="h-3 w-3 text-emerald-400/80" aria-label="Archivos aprobados" />
                        ) : null}

                        {visibleLabels.map((label, i) => (
                            <span key={i} className="rounded border border-white/[0.09] px-1.5 py-px text-[10px] leading-[14px] text-white/45">
                                {label}
                            </span>
                        ))}
                        {extraLabels > 0 && (
                            <span className="text-[10px] text-white/30">+{extraLabels}</span>
                        )}

                        {task.estimated_hours && (
                            <span className="font-mono text-[10px] text-white/30">{task.estimated_hours}h</span>
                        )}

                        {task.link && <Link2 className="h-3 w-3 text-white/30" aria-label="Tiene enlace" />}

                        {(youtube?.published_url || youtube?.source_url) && (
                            <span className="text-[10px] font-medium text-red-400/70">YouTube</span>
                        )}
                    </div>

                    {uploadQueue.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                            {uploadQueue.slice(0, 2).map((u) => (
                                <div key={u.id} title={u.message}>
                                    <div className="mb-1 flex items-center justify-between text-[10px] leading-none text-white/40">
                                        <span className="max-w-[150px] truncate">{u.fileName || u.id}</span>
                                        <span>{u.stage === "error" ? "Error" : `${u.percent}%`}</span>
                                    </div>
                                    <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/[0.07]">
                                        <div
                                            className={cn(
                                                "h-full transition-all",
                                                u.stage === "error" ? "bg-red-400/70" : "bg-quepia-cyan"
                                            )}
                                            style={{ width: `${Math.min(100, Math.max(0, u.percent))}%` }}
                                        />
                                    </div>
                                </div>
                            ))}
                            {uploadQueue.length > 2 && (
                                <div className="text-[10px] text-white/30">+{uploadQueue.length - 2} más</div>
                            )}
                        </div>
                    )}
                </div>

                {/* Trailing rail: actions, then the persistent assignee. */}
                <div className="flex shrink-0 items-center gap-1">
                    {userId && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation()
                                fileInputRef.current?.click()
                            }}
                            className={GHOST_ACTION}
                            title="Subir archivos"
                            aria-label={`Subir archivos a ${task.titulo}`}
                        >
                            <CloudUpload className="h-3.5 w-3.5" />
                        </button>
                    )}

                    <button
                        type="button"
                        aria-haspopup="menu"
                        aria-label={`Más acciones de ${task.titulo}`}
                        title="Más acciones"
                        onClick={(event) => {
                            event.stopPropagation()
                            const rect = event.currentTarget.getBoundingClientRect()
                            onOpenMenu(task, { x: rect.left, y: rect.bottom + 4, trigger: event.currentTarget })
                        }}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white/40 outline-none transition-colors hover:bg-white/[0.07] hover:text-white focus-visible:ring-1 focus-visible:ring-quepia-cyan [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9"
                    >
                        <MoreHorizontal className="h-4 w-4" />
                    </button>

                    {task.assignee && (
                        <UserAvatar
                            name={task.assignee.nombre}
                            avatarUrl={task.assignee.avatar_url}
                            size={20}
                            fontSize={9}
                            className="border border-black/30"
                        />
                    )}
                </div>
            </div>
        </div>
    )
})
