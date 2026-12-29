"use client"

import React, { useRef, useState } from "react"
import { Check, CloudUpload, Film, Folder, ImageIcon, LayoutGrid, ListChecks, MoreHorizontal } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { UserAvatar } from "./user-avatar"
import { getTaskDeadlineDateKey, toTaskDeadlineTimestamp } from "@/lib/sistema/task-deadlines"
import { FORMAT_LABELS, cardLabels, cardTitle, reviewState, shortDay, taskDates, taskFormat } from "@/lib/sistema/board-view"
import type { SistemaUser, Task, TaskUpdate } from "@/types/sistema"
import { PRIORITY_LABELS, Priority } from "@/types/sistema"
import type { TaskMenuAnchor } from "@/components/sistema/quepia/task-context-menu"
import { descriptionPreview } from "@/components/sistema/quepia/task-description"
import { uploadAssetFile, type UploadProgressUpdate } from "@/lib/sistema/asset-upload"

export type QuickEditDraft = Pick<TaskUpdate, "titulo" | "priority" | "deadline">

const ICON_BUTTON =
    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sys-dim opacity-0 transition-opacity hover:bg-sys-line/70 hover:text-sys-strong focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9"

/** Los *asteriscos* del título se muestran como énfasis. */
function renderTaskTitle(title: string) {
    return title.split(/(\*[^*]+\*)/).map((part, i) => {
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return (
                <span key={i} className="text-sys-accent">
                    {part.slice(1, -1)}
                </span>
            )
        }
        return <span key={i}>{part}</span>
    })
}

type CardAsset = NonNullable<Task["assets"]>[number]

function assetKind(asset: CardAsset): { icon: typeof Film; label: string } {
    if (asset.asset_type === "carousel") return { icon: LayoutGrid, label: "Carrusel" }
    if (asset.asset_type === "folder") return { icon: Folder, label: "Carpeta" }
    if (asset.asset_type === "reel") return { icon: Film, label: "Reel" }
    if (asset.file_type?.startsWith("video/")) return { icon: Film, label: "Video" }
    return { icon: ImageIcon, label: "Imagen" }
}

/** La pieza, si tiene miniatura generada; si no, el ícono de su tipo. Nunca el archivo original. */
function Cover({ assets, youtubeUrl }: { assets: CardAsset[]; youtubeUrl: string | null }) {
    const [failed, setFailed] = useState<string[]>([])
    const url = [youtubeUrl, ...assets.map((asset) => asset.thumbnail_url)].find((item) => item && !failed.includes(item))
    if (!url && assets.length === 0) return null
    const { icon: Icon, label } = assets[0] ? assetKind(assets[0]) : { icon: Film, label: "Video" }

    return (
        <div className="relative h-[60px] w-12 shrink-0 overflow-hidden rounded-md bg-sys-line/60" title={assets.length > 1 ? `${assets.length} archivos` : label}>
            {url ? (
                // La miniatura ya viene chica y firmada: optimizarla otra vez solo suma demora.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                    src={url}
                    alt={label}
                    width={48}
                    height={60}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onError={() => setFailed((current) => [...current, url])}
                    className="h-full w-full object-cover"
                />
            ) : (
                <span className="flex h-full items-center justify-center"><Icon className="h-4 w-4 text-sys-dim" aria-label={label} /></span>
            )}
            {assets.length > 1 && (
                <span className="absolute bottom-0.5 right-0.5 rounded bg-[rgb(0_0_0/0.72)] px-1 text-[10px] font-medium leading-4 text-[#fff]">{assets.length}</span>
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
            className="w-full cursor-default rounded-lg border border-sys-accent/60 bg-sys-card p-3 text-left"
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
                className="mb-3 w-full border-none bg-transparent p-0 text-[13.5px] font-medium leading-[1.35] text-sys-strong outline-none placeholder:text-sys-dim"
                placeholder="Nombre de la tarea"
                aria-label="Nombre de la tarea"
                autoFocus
            />
            <div className="mb-3 flex items-center gap-2">
                <select
                    value={priority}
                    onChange={(event) => setPriority(event.target.value as Priority)}
                    aria-label="Prioridad"
                    className="cursor-pointer appearance-none rounded-md border border-sys-line bg-transparent px-2 py-1 text-[12px] text-sys-soft outline-none hover:bg-sys-hover"
                >
                    {Object.entries(PRIORITY_LABELS).map(([key, label]) => (
                        <option key={key} value={key} className="bg-sys-panel">{label}</option>
                    ))}
                </select>
                <input
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    aria-label="Vencimiento"
                    className="cursor-pointer rounded-md border border-sys-line bg-transparent px-2 py-1 text-[12px] text-sys-soft outline-none hover:bg-sys-hover [color-scheme:dark]"
                />
            </div>
            <div className="flex justify-end gap-2 ">
                <button
                    type="button"
                    onClick={onCancel}
                    className="rounded-md px-2.5 py-1.5 text-[12px] text-sys-dim transition-colors hover:text-sys-strong"
                >
                    Cancelar
                </button>
                <button
                    type="button"
                    onClick={save}
                    disabled={!canSave}
                    className="rounded-md bg-sys-accent px-3 py-1.5 text-[12px] font-medium text-sys-on transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                    Guardar
                </button>
            </div>
        </div>
    )
}

interface TaskCardProps {
    task: Task & { assignee?: SistemaUser | null }
    /** Título de la tarea de la que depende, si tiene. */
    parentTitle?: string
    /** Hoy en Córdoba (YYYY-MM-DD). */
    todayKey: string
    userId?: string
    showDescription: boolean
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
    parentTitle,
    todayKey,
    userId,
    showDescription,
    onOpen,
    onOpenMenu,
    onToggleComplete,
    onDragStart,
    onDragEnd,
    onAssetsUploaded,
}: TaskCardProps) {
    const [showSubtasks, setShowSubtasks] = useState(false)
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

    const format = taskFormat(task)
    const labels = cardLabels(task)
    const { due, publish } = taskDates(task)
    const isOpen = !task.completed
    const review = isOpen ? reviewState(task) : null
    const assets = task.assets || []
    const subtasks = task.subtasks || []
    const doneSubtasks = subtasks.filter((subtask) => subtask.completed).length
    const parentLabel = task.parent_task?.titulo || parentTitle
    const description = showDescription && task.descripcion ? descriptionPreview(task.descripcion) : ""
    // La entrega solo suma si es otro día que la salida.
    const showDue = due && (!publish || (isOpen && due !== publish.key))
    const youtubeUrl = task.type_metadata?.youtube?.thumbnail_url
    const urgent = isOpen && (task.priority === "P1" || task.priority === "P2")
    const completeLabel = task.completed ? "Marcar como pendiente" : "Marcar como completada"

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
                "group relative cursor-pointer rounded-lg border border-transparent bg-sys-card px-3 pb-2.5 pt-2 text-left transition-colors hover:bg-sys-hover [body[data-sistema-theme=light]_&]:border-sys-line",
                isDragging && "opacity-40",
                task.completed && "opacity-60",
                isFileDragOver && "border-sys-accent",
            )}
        >
            {isFileDragOver && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 rounded-lg bg-sys-card text-[12px] text-sys-strong">
                    <CloudUpload className="h-4 w-4 text-sys-accent" />
                    Soltá para subir archivos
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

            <div className="flex h-6 items-center gap-2 text-[12px] text-sys-dim [@media(pointer:coarse)]:h-9">
                <button
                    type="button"
                    onClick={(event) => {
                        event.stopPropagation()
                        onToggleComplete(task)
                    }}
                    title={completeLabel}
                    aria-label={`${completeLabel}: ${task.titulo}`}
                    className="group/check -m-1.5 shrink-0 p-1.5"
                >
                    <span className={cn(
                        "flex h-[15px] w-[15px] items-center justify-center rounded-full border transition-colors",
                        task.completed ? "border-sys-ok bg-sys-ok text-sys-card" : "border-sys-dim/70 text-transparent group-hover/check:border-sys-ok group-hover/check:text-sys-ok",
                    )}>
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </span>
                </button>
                <span className="min-w-0 flex-1 truncate" title={parentLabel ? `Parte de: ${parentLabel}` : undefined}>
                    {format ? FORMAT_LABELS[format] : parentLabel ? "Subtarea" : "Tarea"}
                    {parentLabel && ` de ${parentLabel}`}
                </span>
                {urgent && (
                    <span className={cn("shrink-0 font-medium group-hover:hidden group-focus-within:hidden [@media(hover:none)]:!inline", task.priority === "P1" ? "text-sys-danger" : "text-sys-warn")}>
                        {PRIORITY_LABELS[task.priority]}
                    </span>
                )}
                <span className={cn("-mr-1.5 flex shrink-0 items-center", "[@media(hover:hover)]:absolute [@media(hover:hover)]:right-3")}>
                    {userId && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation()
                                fileInputRef.current?.click()
                            }}
                            className={ICON_BUTTON}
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
                        className={ICON_BUTTON}
                    >
                        <MoreHorizontal className="h-4 w-4" />
                    </button>
                </span>
            </div>

            <div className="mt-1 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    {/* El título es el botón que abre la tarea: así se llega con Tab y se abre con Enter. */}
                    <button
                        type="button"
                        title={task.titulo}
                        className={cn(
                            "line-clamp-3 w-full cursor-pointer rounded-sm text-left text-[14px] font-medium leading-[1.35] [overflow-wrap:anywhere] focus-visible:!outline-offset-2",
                            task.completed ? "text-sys-dim" : "text-sys-strong",
                        )}
                    >
                        {renderTaskTitle(cardTitle(task))}
                    </button>
                    {description && <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-sys-dim">{description}</p>}
                    {labels.length > 0 && (
                        <p className="mt-1 truncate text-[12px] text-sys-dim" title={labels.join(", ")}>
                            {labels.slice(0, 2).join(", ")}{labels.length > 2 && ` +${labels.length - 2}`}
                        </p>
                    )}
                    {(publish || showDue || review || subtasks.length > 0 || task.assignee) && (
                        <div className="mt-1.5 flex items-center gap-2 text-[12px] leading-5 text-sys-dim">
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
                                {showDue && (
                                    <span className={cn(isOpen && (due < todayKey ? "font-medium text-sys-danger" : due === todayKey && "font-medium text-sys-warn"))}>
                                        {isOpen && due < todayKey ? "Venció" : "Vence"} {shortDay(due, todayKey).toLowerCase()}
                                    </span>
                                )}
                                {publish && (
                                    <span className={cn("tabular-nums", isOpen ? "text-sys-soft" : "", isOpen && (publish.key < todayKey ? "font-medium text-sys-danger" : publish.key === todayKey && "font-medium text-sys-warn"))}>
                                        {publish.key < todayKey ? "Salía" : "Sale"} {shortDay(publish.key, todayKey).toLowerCase()} {publish.time}
                                    </span>
                                )}
                                {review === "changes" && <span className="text-sys-danger">Cambios pedidos</span>}
                                {review === "pending" && <span className="text-sys-warn">En revisión</span>}
                                {review === "approved" && <span className="inline-flex items-center gap-1 text-sys-ok"><Check className="h-3 w-3" />Aprobado</span>}
                                {subtasks.length > 0 && (
                                    <button
                                        type="button"
                                        aria-expanded={showSubtasks}
                                        aria-label={`${doneSubtasks} de ${subtasks.length} subtareas listas`}
                                        title="Ver subtareas"
                                        onClick={(event) => {
                                            event.stopPropagation()
                                            setShowSubtasks((value) => !value)
                                        }}
                                        className="inline-flex items-center gap-1 tabular-nums hover:text-sys-strong"
                                    >
                                        <ListChecks className="h-3.5 w-3.5" />
                                        {doneSubtasks}/{subtasks.length}
                                    </button>
                                )}
                            </div>
                            {task.assignee && (
                                <UserAvatar name={task.assignee.nombre} avatarUrl={task.assignee.avatar_url} size={20} fontSize={9} fallbackClassName="bg-sys-line" className="shrink-0 self-end text-sys-strong" />
                            )}
                        </div>
                    )}
                </div>
                <Cover assets={assets} youtubeUrl={typeof youtubeUrl === "string" && /^https?:/i.test(youtubeUrl) ? youtubeUrl : null} />
            </div>

            {showSubtasks && subtasks.length > 0 && (
                <ul className="mt-1.5 space-y-1 text-[12px] leading-[1.4]">
                    {subtasks.map((subtask) => (
                        <li key={subtask.id} className={cn("flex gap-2", subtask.completed ? "text-sys-dim" : "text-sys-soft")}>
                            <span aria-hidden className="w-3 shrink-0 text-center">{subtask.completed ? "✓" : "·"}</span>
                            <span className={cn("min-w-0", subtask.completed && "line-through")}>{subtask.titulo}</span>
                        </li>
                    ))}
                </ul>
            )}

            {uploadQueue.length > 0 && (
                <div className="mt-2 space-y-1.5">
                    {uploadQueue.slice(0, 2).map((u) => (
                        <div key={u.id} title={u.message}>
                            <div className="mb-1 flex items-center justify-between text-[10px] leading-none text-sys-dim">
                                <span className="max-w-[150px] truncate">{u.fileName || u.id}</span>
                                <span>{u.stage === "error" ? "Error" : `${u.percent}%`}</span>
                            </div>
                            <div className="h-[3px] w-full overflow-hidden rounded-full bg-sys-line">
                                <div
                                    className={cn(
                                        "h-full transition-all",
                                        u.stage === "error" ? "bg-sys-danger" : "bg-sys-accent"
                                    )}
                                    style={{ width: `${Math.min(100, Math.max(0, u.percent))}%` }}
                                />
                            </div>
                        </div>
                    ))}
                    {uploadQueue.length > 2 && (
                        <div className="text-[10px] text-sys-dim">+{uploadQueue.length - 2} más</div>
                    )}
                </div>
            )}
        </div>
    )
})
