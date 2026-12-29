"use client"

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import {
    Archive,
    ArrowLeft,
    ArrowRight,
    Check,
    Flag,
    GripVertical,
    LayoutGrid,
    Loader2,
    MoreHorizontal,
    Pencil,
    Plus,
    Trash2,
    X,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { useBoard } from "@/lib/sistema/hooks"
import { describeError } from "@/lib/sistema/board-store"
import { findMoveBlocker, openTasks, orderWithTaskAt, sortTasks, type TaskSortOrder } from "@/lib/sistema/board-rules"
import type { ColumnWithTasks, Task } from "@/types/sistema"
import { QuickEditCard, SubtaskPreviewCard, TaskCard, type QuickEditDraft } from "@/components/sistema/quepia/board-task-card"
import { TaskContextMenu, type TaskMenuAnchor } from "@/components/sistema/quepia/task-context-menu"
import { SendReviewModal } from "@/components/sistema/quepia/send-review-modal"
import { ProjectResources } from "@/components/sistema/quepia/project-resources"
import { ProjectWorkspaceHeader, type ProjectWorkspaceSection } from "@/components/sistema/quepia/project-workspace-header"
import { ZernioProjectControl } from "@/components/sistema/quepia/zernio-project-control"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { trackExperienceMetric } from "@/lib/sistema/experience-metrics"

const StoriesBoard = dynamic(() => import("./stories-board").then(module => module.StoriesBoard), { loading: () => <div className="flex flex-1 items-center justify-center"><Loader2 className="animate-spin text-quepia-cyan" /></div> })
const ArchivedTasksDialog = dynamic(() => import("./archived-tasks-dialog").then(module => module.ArchivedTasksDialog))

// Re-export types for backward compatibility
export type { Task, ColumnWithTasks as ColumnType }

const SORT_LABELS: Record<TaskSortOrder, string> = {
    deadline: "Fecha de vencimiento",
    priority: "Prioridad",
    manual: "Manual",
}

const HEADER_BUTTON =
    "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 px-3 text-xs text-white/70 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:text-white/40"

/** Funciones con identidad fija que siempre usan los datos del último render. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function useStableHandlers<T extends Record<string, (...args: any[]) => any>>(handlers: T): T {
    const latest = useRef(handlers)
    useLayoutEffect(() => { latest.current = handlers })
    const [stable] = useState(() => Object.fromEntries(
        Object.keys(handlers).map((name) => [name, (...args: unknown[]) => latest.current[name](...args)])
    ) as T)
    return stable
}

interface KanbanBoardProps {
    projectId?: string
    projectName: string
    onTaskClick?: (task: Task) => void
    onRefreshRef?: React.MutableRefObject<(() => void) | null>
    userId?: string
    activeWorkspaceSection: ProjectWorkspaceSection
    onWorkspaceSectionChange: (section: ProjectWorkspaceSection) => void
}

export function KanbanBoard({
    projectId,
    projectName,
    onTaskClick,
    onRefreshRef,
    userId,
    activeWorkspaceSection,
    onWorkspaceSectionChange,
}: KanbanBoardProps) {
    const { toast } = useToast()
    const { confirm } = useConfirm()
    const [showCompletedTasks, setShowCompletedTasks] = useState(false)
    const [boardView, setBoardView] = useState<"tasks" | "stories">("tasks")
    const [taskSortOrder, setTaskSortOrder] = useState<TaskSortOrder>("deadline")
    const sortStorageKey = `quepia:kanban:task-sort:${userId || "anonymous"}`

    useEffect(() => {
        try {
            const saved = window.localStorage.getItem(sortStorageKey)
            setTaskSortOrder(saved === "priority" || saved === "manual" ? saved : "deadline")
        } catch {
            setTaskSortOrder("deadline")
        }
    }, [sortStorageKey])

    const changeSortOrder = (order: TaskSortOrder) => {
        setTaskSortOrder(order)
        try {
            window.localStorage.setItem(sortStorageKey, order)
        } catch {
            // Sorting remains available when browser storage is disabled.
        }
    }

    const { columns, loaded, completedLoaded, loadError, actions, refresh } = useBoard(projectId, {
        userId,
        // Historias necesita saber qué tareas ya se completaron.
        includeCompleted: showCompletedTasks || boardView === "stories",
    })

    // Expose refresh to parent via ref
    useEffect(() => {
        if (!onRefreshRef) return
        onRefreshRef.current = refresh
        return () => { onRefreshRef.current = null }
    }, [onRefreshRef, refresh])

    const draggedTask = useRef<Task | null>(null)
    const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null)
    const [dragOverColumnId, setDragOverColumnId] = useState<string | null>(null)
    const [isAddingColumn, setIsAddingColumn] = useState(false)
    const [newColumnName, setNewColumnName] = useState("")
    const [isSavingColumn, setIsSavingColumn] = useState(false)
    const [quickEdit, setQuickEdit] = useState<{ taskId: string; draft?: QuickEditDraft } | null>(null)
    const [menu, setMenu] = useState<{ taskId: string; anchor: TaskMenuAnchor } | null>(null)
    const [isArchiving, setIsArchiving] = useState(false)
    const [showArchived, setShowArchived] = useState(false)
    const [reviewTask, setReviewTask] = useState<Task | null>(null)
    const [isReviewModalOpen, setIsReviewModalOpen] = useState(false)

    const findTask = (taskId: string) => {
        for (const column of columns) {
            const task = column.tasks.find((item) => item.id === taskId)
            if (task) return task
        }
        return undefined
    }

    const showError = (title: string, description: string) => {
        trackExperienceMetric("errors_shown")
        toast({ title, description, variant: "error", duration: 6000 })
    }

    const updateTask = async (task: Task, changes: Parameters<typeof actions.updateTask>[1], errorTitle: string) => {
        const result = await actions.updateTask(task.id, changes)
        if (!result.ok) showError(errorTitle, `${result.error} «${task.titulo}» quedó como estaba.`)
        return result.ok
    }

    /** Mueve en el momento. `beforeId` solo cuenta con orden manual (null = al final). */
    const moveTask = async (task: Task, columnId: string, beforeId: string | null, order: TaskSortOrder) => {
        const target = columns.find((column) => column.id === columnId)
        if (!target) return
        const blocker = findMoveBlocker(task, target, columns)
        if (blocker) {
            trackExperienceMetric("task_move_blocked")
            toast({ ...blocker, variant: "warning", duration: 6000 })
            // Si el bloqueo ya no corre porque alguien avanzó, se ve enseguida.
            void refresh()
            return
        }
        const result = order === "manual"
            ? await actions.placeTask(task.id, columnId, orderWithTaskAt(sortTasks(target.tasks, "manual"), task.id, beforeId))
            : await actions.moveTask(task.id, columnId)
        if (!result.ok) showError("No se pudo mover la tarea", `${result.error} «${task.titulo}» volvió a su lugar.`)
    }

    const reorderWithin = async (taskId: string, beforeId: string | null, from: TaskSortOrder) => {
        const task = findTask(taskId)
        const column = columns.find((item) => item.id === task?.column_id)
        if (!task || !column) return
        const result = await actions.placeTask(task.id, column.id, orderWithTaskAt(sortTasks(column.tasks, from), task.id, beforeId))
        if (!result.ok) showError("No se pudo reordenar", `${result.error} «${task.titulo}» volvió a su lugar.`)
    }

    /** Vecinos visibles de una tarea, para «Subir» y «Bajar». */
    const reorderOptions = (task: Task) => {
        if (taskSortOrder !== "manual") return undefined
        const column = columns.find((item) => item.id === task.column_id)
        const list = sortTasks(column?.tasks.filter((item) => showCompletedTasks || !item.completed) || [], "manual")
        const index = list.findIndex((item) => item.id === task.id)
        return {
            up: index > 0 ? () => { void reorderWithin(task.id, list[index - 1].id, "manual") } : undefined,
            down: index >= 0 && index < list.length - 1
                ? () => { void reorderWithin(task.id, list[index + 2]?.id ?? null, "manual") }
                : undefined,
        }
    }

    const persistColumnMove = async (columnId: string, targetIndex: number) => {
        const ids = columns.map((column) => column.id)
        const sourceIndex = ids.indexOf(columnId)
        const boundedIndex = Math.max(0, Math.min(targetIndex, ids.length - 1))
        if (sourceIndex < 0 || sourceIndex === boundedIndex) return
        ids.splice(boundedIndex, 0, ...ids.splice(sourceIndex, 1))
        const result = await actions.reorderColumns(ids)
        if (!result.ok) showError("No se pudo mover la columna", `${result.error} Se restauró el orden anterior.`)
    }

    const handlers = useStableHandlers({
        openTask: (task: Task) => onTaskClick?.(task),
        openMenu: (task: Task, anchor: TaskMenuAnchor) => setMenu({ taskId: task.id, anchor }),
        toggleComplete: async (task: Task) => {
            const completed = !task.completed
            const saved = await updateTask(task, { completed }, completed ? "No se pudo completar la tarea" : "No se pudo reabrir la tarea")
            if (saved && completed) {
                toast({
                    title: "Tarea completada",
                    description: task.titulo,
                    variant: "success",
                    duration: 6000,
                    action: { label: "Deshacer", onClick: () => { void updateTask(task, { completed: false }, "No se pudo reabrir la tarea") } },
                })
            }
        },
        createTask: async (columnId: string, title: string) => {
            const result = await actions.createTask(columnId, title)
            if (!result.ok) showError("No se pudo crear la tarea", result.error)
            return result.ok
        },
        saveQuickEdit: async (task: Task, draft: QuickEditDraft) => {
            setQuickEdit(null)
            if (Object.keys(draft).length === 0) return
            const saved = await updateTask(task, draft, "No se pudo guardar la edición")
            // Lo escrito no se pierde: el formulario vuelve a abrirse con eso.
            if (!saved) setQuickEdit((current) => current ?? { taskId: task.id, draft })
        },
        cancelQuickEdit: () => setQuickEdit(null),
        assetsUploaded: () => { void refresh() },

        startTaskDrag: (task: Task) => { draggedTask.current = task },
        endTaskDrag: () => { draggedTask.current = null },
        /** Tarea que se está arrastrando y si el lugar exacto importa en esa columna. */
        dragInfo: (columnId: string) => {
            const task = draggedTask.current
            return task ? { taskId: task.id, exact: taskSortOrder === "manual" || task.column_id === columnId } : null
        },
        dropTask: (columnId: string, beforeId: string | null) => {
            const dragged = draggedTask.current
            draggedTask.current = null
            const task = dragged && findTask(dragged.id)
            if (!task) return
            if (task.column_id !== columnId) {
                void moveTask(task, columnId, beforeId, taskSortOrder)
                return
            }
            const column = columns.find((item) => item.id === columnId)
            const current = sortTasks(column?.tasks || [], taskSortOrder)
            const next = orderWithTaskAt(current, task.id, beforeId)
            if (next.every((id, index) => id === current[index].id)) return
            if (taskSortOrder === "manual") {
                void reorderWithin(task.id, beforeId, "manual")
                return
            }
            const from = taskSortOrder
            toast({
                title: `El tablero está ordenado por ${SORT_LABELS[from].toLowerCase()}`,
                description: "Para acomodar las tareas a mano, pasá al orden manual.",
                variant: "info",
                action: {
                    label: "Usar orden manual",
                    onClick: () => {
                        changeSortOrder("manual")
                        handlers.reorderFrom(task.id, beforeId, from)
                    },
                },
            })
        },
        reorderFrom: (taskId: string, beforeId: string | null, from: TaskSortOrder) => { void reorderWithin(taskId, beforeId, from) },

        startColumnDrag: (event: React.DragEvent, columnId: string) => {
            draggedTask.current = null
            setDraggedColumnId(columnId)
            event.dataTransfer.effectAllowed = "move"
            event.dataTransfer.setData("text/plain", columnId)
        },
        overColumn: (columnId: string) => setDragOverColumnId(draggedColumnId === columnId ? null : columnId),
        dropColumn: (targetId: string) => {
            const columnId = draggedColumnId
            setDraggedColumnId(null)
            setDragOverColumnId(null)
            if (columnId) void persistColumnMove(columnId, columns.findIndex((column) => column.id === targetId))
        },
        endColumnDrag: () => {
            setDraggedColumnId(null)
            setDragOverColumnId(null)
        },
        moveColumnBy: (columnId: string, offset: -1 | 1) => {
            void persistColumnMove(columnId, columns.findIndex((column) => column.id === columnId) + offset)
        },
        renameColumn: async (columnId: string, name: string) => {
            const result = await actions.renameColumn(columnId, name)
            if (!result.ok) showError("No se pudo cambiar el nombre", `${result.error} La columna conserva el anterior.`)
        },
        setColumnLimit: async (columnId: string, limit: number | null) => {
            const result = await actions.setColumnLimit(columnId, limit)
            if (!result.ok) showError("No se pudo cambiar el límite", result.error)
        },
        deleteColumn: async (columnId: string) => {
            const column = columns.find((item) => item.id === columnId)
            if (!column) return
            const openCount = openTasks(column).length
            const warnOpen = (count: number) => toast({
                title: "La columna tiene tareas",
                description: `Mové o completá ${count === 1 ? "la tarea abierta" : `las ${count} tareas abiertas`} de «${column.nombre}» antes de eliminarla.`,
                variant: "warning",
                duration: 6000,
            })
            if (openCount > 0) return warnOpen(openCount)
            const accepted = await confirm({
                title: `Eliminar la columna «${column.nombre}»`,
                description: "No se elimina ninguna tarea.",
                confirmText: "Eliminar columna",
                tone: "danger",
            })
            if (!accepted) return

            let result = await actions.deleteColumn(columnId)
            if (result.ok && !result.value.deleted && result.value.open === 0) {
                const { completed } = result.value
                const target = columns.find((item) => item.id !== columnId)
                const label = completed === 1 ? "1 tarea completada" : `${completed} tareas completadas`
                if (!target) {
                    toast({ title: "Es la única columna", description: `Guarda ${label}. Agregá otra columna para poder pasarlas.`, variant: "warning", duration: 6000 })
                    return
                }
                const move = await confirm({
                    title: `«${column.nombre}» guarda ${label}`,
                    description: `Pasan a «${target.nombre}», con sus archivos y comentarios, y la columna se elimina.`,
                    confirmText: "Pasar y eliminar",
                    tone: "danger",
                })
                if (!move) return
                result = await actions.deleteColumn(columnId, target.id)
            }
            if (!result.ok) showError("No se pudo eliminar la columna", result.error)
            else if (!result.value.deleted) warnOpen(result.value.open)
            else toast({ title: "Columna eliminada", variant: "success" })
        },
    })

    const addColumn = async () => {
        const name = newColumnName.trim()
        if (!name || isSavingColumn) return
        setIsSavingColumn(true)
        const result = await actions.createColumn(name)
        setIsSavingColumn(false)
        if (!result.ok) {
            showError("No se pudo agregar la columna", result.error)
            return
        }
        setNewColumnName("")
        setIsAddingColumn(false)
    }

    const deleteTask = async (task: Task) => {
        const accepted = await confirm({
            title: `Eliminar «${task.titulo}»`,
            description: "Se borran también sus comentarios y archivos. No se puede deshacer.",
            confirmText: "Eliminar",
            tone: "danger"
        })
        if (!accepted) return
        const result = await actions.deleteTask(task.id)
        if (!result.ok) {
            showError("No se pudo eliminar la tarea", `${result.error} «${task.titulo}» sigue en el tablero.`)
            return
        }
        trackExperienceMetric("task_deleted")
        toast({ title: "Tarea eliminada", variant: "success" })
    }

    const duplicateTask = async (task: Task) => {
        toast({ title: "Duplicando la tarea…", duration: 1500 })
        const result = await actions.duplicateTask(task)
        if (result.ok) toast({ title: "Tarea duplicada", description: `${task.titulo} (copia)`, variant: "success" })
        else showError("No se pudo duplicar la tarea", result.error)
    }

    const archiveCompleted = async () => {
        if (isArchiving) return
        setIsArchiving(true)
        try {
            const count = await actions.countCompleted()
            if (count === 0) {
                toast({ title: "No hay tareas completadas para archivar" })
                return
            }
            const accepted = await confirm({
                title: count === 1 ? "Archivar 1 tarea completada" : `Archivar ${count} tareas completadas`,
                description: "Salen del tablero con sus comentarios y archivos. Podés recuperarlas desde «Archivadas».",
                confirmText: "Archivar",
            })
            if (!accepted) return
            const result = await actions.archiveCompleted()
            if (!result.ok) {
                showError("No se pudieron archivar", result.error)
                return
            }
            const { batch, count: archived } = result.value
            toast({
                title: archived === 1 ? "1 tarea archivada" : `${archived} tareas archivadas`,
                variant: "success",
                action: {
                    label: "Deshacer",
                    onClick: async () => {
                        const undone = await actions.undoArchive(batch)
                        if (undone.ok) toast({ title: "Volvieron al tablero", variant: "success" })
                        else showError("No se pudo deshacer", undone.error)
                    },
                },
            })
        } catch (error) {
            showError("No se pudieron archivar", describeError(error))
        } finally {
            setIsArchiving(false)
        }
    }

    const closeMenu = useCallback(() => setMenu(null), [])
    const closeArchived = useCallback(() => setShowArchived(false), [])
    const menuTask = menu ? findTask(menu.taskId) : undefined
    const todayKey = getLocalDateKey()

    if (!projectId) {
        return (
            <div className="flex-1 flex items-center justify-center bg-[#0a0a0a]">
                <div className="text-center max-w-sm">
                    <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-center">
                        <LayoutGrid className="h-7 w-7 text-white/20" />
                    </div>
                    <p className="text-white/50 mb-1 font-medium">Sin proyecto seleccionado</p>
                    <p className="text-sm text-white/25">Seleccioná un proyecto desde la barra lateral para ver y gestionar sus tareas</p>
                </div>
            </div>
        )
    }

    return (
        <div className="flex-1 overflow-hidden flex flex-col bg-[#0a0a0a]">
            <ProjectWorkspaceHeader
                projectName={projectName}
                activeSection={activeWorkspaceSection}
                onSectionChange={onWorkspaceSectionChange}
                actions={(
                    <>
                    <div role="group" aria-label="Vista del Kanban" className="flex rounded-lg border border-white/10 p-0.5">
                        {(["tasks", "stories"] as const).map(view => <button key={view} aria-pressed={boardView === view} onClick={() => setBoardView(view)} className={cn("rounded-md px-3 py-1.5 text-xs", boardView === view ? "bg-quepia-cyan/10 text-quepia-cyan" : "text-white/50 hover:text-white")}>{view === "tasks" ? "Tareas" : "Historias"}</button>)}
                    </div>
                    {boardView === "tasks" && (
                        <label className="flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-white/10 px-3 text-xs text-white/70">
                            Ordenar por
                            <select
                                value={taskSortOrder}
                                onChange={(event) => changeSortOrder(event.target.value as TaskSortOrder)}
                                className="min-w-0 rounded bg-[#0a0a0a] text-white outline-none focus-visible:ring-1 focus-visible:ring-quepia-cyan"
                            >
                                {Object.entries(SORT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                        </label>
                    )}
                    <button
                        type="button"
                        aria-pressed={showCompletedTasks}
                        onClick={() => setShowCompletedTasks((prev) => !prev)}
                        className={cn(HEADER_BUTTON, showCompletedTasks && "border-[rgba(42,231,228,0.38)] bg-[rgba(42,231,228,0.1)] text-[#41efec]")}
                    >
                        {showCompletedTasks && !completedLoaded && !loadError && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {showCompletedTasks ? "Ocultar completadas" : "Mostrar completadas"}
                    </button>
                    <button type="button" onClick={() => { void archiveCompleted() }} disabled={isArchiving} className={HEADER_BUTTON}>
                        {isArchiving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Archivar completadas
                    </button>
                    <button type="button" onClick={() => setShowArchived(true)} className={HEADER_BUTTON}>
                        <Archive className="h-3.5 w-3.5" />
                        Archivadas
                    </button>
                    <ZernioProjectControl projectId={projectId} />
                    <ProjectResources projectId={projectId} />
                    </>
                )}
            />

            {loaded && loadError && (
                <div role="alert" className="flex items-center gap-3 border-b border-white/[0.06] px-4 py-2 text-xs text-white/60 sm:px-6">
                    <span>No se pudo actualizar. {loadError} Estás viendo la última versión cargada.</span>
                    <button type="button" onClick={() => { void refresh() }} className="rounded border border-white/15 px-2 py-1 text-white hover:bg-white/10">
                        Reintentar
                    </button>
                </div>
            )}

            {!loaded ? (
                loadError ? (
                    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center" role="alert">
                        <p className="text-sm text-red-400">No se pudo cargar el tablero. {loadError}</p>
                        <button
                            type="button"
                            onClick={() => { void refresh() }}
                            className="rounded-lg border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/10"
                        >
                            Volver a intentar
                        </button>
                    </div>
                ) : (
                    <div className="flex-1 flex items-center justify-center">
                        <Loader2 className="h-8 w-8 animate-spin text-quepia-cyan" aria-label="Cargando el tablero" />
                    </div>
                )
            ) : (
                <>
                    {boardView === "stories" ? <StoriesBoard key={projectId} projectId={projectId} columns={columns} onTaskClick={onTaskClick} onChanged={() => { void refresh() }} /> : null}
                    {/* Keep the task board mounted while changing views. */}
                    <div className={cn("flex-1 snap-x snap-mandatory overflow-x-auto p-3 scroll-px-3 sm:snap-none sm:p-6", boardView === "stories" && "hidden")}>
                        <div className="flex gap-4 h-full min-w-max">
                            {columns.map((column, columnIndex) => (
                                <KanbanColumn
                                    key={column.id}
                                    column={column}
                                    actions={handlers}
                                    taskSortOrder={taskSortOrder}
                                    showCompletedTasks={showCompletedTasks}
                                    todayKey={todayKey}
                                    userId={userId}
                                    quickEdit={quickEdit && column.tasks.some((task) => task.id === quickEdit.taskId) ? quickEdit : null}
                                    isColumnReordering={Boolean(draggedColumnId)}
                                    isColumnDragging={draggedColumnId === column.id}
                                    isColumnDragTarget={dragOverColumnId === column.id}
                                    canMoveColumnLeft={columnIndex > 0}
                                    canMoveColumnRight={columnIndex < columns.length - 1}
                                />
                            ))}

                            {/* Add Column */}
                            {isAddingColumn ? (
                                <form
                                    className="h-fit w-[280px] sm:w-[320px] shrink-0 bg-white/5 border border-white/10 rounded-lg p-3 snap-start"
                                    onSubmit={(event) => {
                                        event.preventDefault()
                                        void addColumn()
                                    }}
                                >
                                    <input
                                        type="text"
                                        placeholder="Nombre de la columna"
                                        aria-label="Nombre de la columna"
                                        value={newColumnName}
                                        onChange={(e) => setNewColumnName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Escape") {
                                                setIsAddingColumn(false)
                                                setNewColumnName("")
                                            }
                                        }}
                                        autoFocus
                                        className="w-full bg-transparent text-sm text-white placeholder:text-white/40 outline-none mb-2"
                                    />
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="submit"
                                            disabled={!newColumnName.trim() || isSavingColumn}
                                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-quepia-cyan text-black disabled:opacity-50"
                                        >
                                            {isSavingColumn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                            {isSavingColumn ? "Agregando…" : "Agregar"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setIsAddingColumn(false)
                                                setNewColumnName("")
                                            }}
                                            className="px-3 py-1 text-xs font-medium rounded text-white/60 hover:text-white"
                                        >
                                            Cancelar
                                        </button>
                                    </div>
                                </form>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setIsAddingColumn(true)}
                                    className="flex h-12 w-[280px] shrink-0 snap-start items-center justify-center gap-2 rounded-lg border border-dashed border-white/10 text-sm text-white/40 transition-colors hover:border-white/20 hover:text-white/60 sm:w-[320px]"
                                >
                                    <Plus className="h-4 w-4" />
                                    <span>Agregar columna</span>
                                </button>
                            )}
                        </div>
                    </div>
                </>
            )}

            {menu && menuTask && (
                <TaskContextMenu
                    key={menu.taskId}
                    task={menuTask}
                    anchor={menu.anchor}
                    columns={columns}
                    onClose={closeMenu}
                    onOpen={handlers.openTask}
                    onQuickEdit={(task) => setQuickEdit({ taskId: task.id })}
                    onMoveToColumn={(task, columnId) => { void moveTask(task, columnId, null, taskSortOrder) }}
                    reorder={reorderOptions(menuTask)}
                    onPriorityChange={(task, priority) => {
                        if (priority !== task.priority) void updateTask(task, { priority }, "No se pudo cambiar la prioridad")
                    }}
                    onDuplicate={(task) => { void duplicateTask(task) }}
                    onSendForReview={(task) => {
                        setReviewTask(task)
                        setIsReviewModalOpen(true)
                    }}
                    onDelete={(task) => { void deleteTask(task) }}
                />
            )}

            {showArchived && <ArchivedTasksDialog actions={actions} onClose={closeArchived} />}

            <SendReviewModal
                isOpen={isReviewModalOpen}
                onClose={() => setIsReviewModalOpen(false)}
                task={reviewTask}
            />
        </div>
    )
}

interface ColumnActions {
    openTask: (task: Task) => void
    openMenu: (task: Task, anchor: TaskMenuAnchor) => void
    toggleComplete: (task: Task) => void
    createTask: (columnId: string, title: string) => Promise<boolean>
    saveQuickEdit: (task: Task, draft: QuickEditDraft) => void
    cancelQuickEdit: () => void
    assetsUploaded: () => void
    startTaskDrag: (task: Task) => void
    endTaskDrag: () => void
    dragInfo: (columnId: string) => { taskId: string; exact: boolean } | null
    dropTask: (columnId: string, beforeId: string | null) => void
    startColumnDrag: (event: React.DragEvent, columnId: string) => void
    overColumn: (columnId: string) => void
    dropColumn: (columnId: string) => void
    endColumnDrag: () => void
    moveColumnBy: (columnId: string, offset: -1 | 1) => void
    renameColumn: (columnId: string, name: string) => void
    setColumnLimit: (columnId: string, limit: number | null) => void
    deleteColumn: (columnId: string) => void
}

interface KanbanColumnProps {
    column: ColumnWithTasks
    actions: ColumnActions
    taskSortOrder: TaskSortOrder
    showCompletedTasks: boolean
    todayKey: string
    userId?: string
    quickEdit: { taskId: string; draft?: QuickEditDraft } | null
    isColumnReordering: boolean
    isColumnDragging: boolean
    isColumnDragTarget: boolean
    canMoveColumnLeft: boolean
    canMoveColumnRight: boolean
}

const DropLine = () => <div aria-hidden className="h-0.5 rounded-full bg-quepia-cyan" />

const KanbanColumn = React.memo(function KanbanColumn({
    column,
    actions,
    taskSortOrder,
    showCompletedTasks,
    todayKey,
    userId,
    quickEdit,
    isColumnReordering,
    isColumnDragging,
    isColumnDragTarget,
    canMoveColumnLeft,
    canMoveColumnRight,
}: KanbanColumnProps) {
    const [showMenu, setShowMenu] = useState(false)
    const [editingName, setEditingName] = useState<string | null>(null)
    const [editingWip, setEditingWip] = useState(false)
    const [wipValue, setWipValue] = useState("")
    const [newTaskTitle, setNewTaskTitle] = useState<string | null>(null)
    /** Destino del arrastre: `beforeId` null es el final; undefined, sin lugar exacto. */
    const [drop, setDrop] = useState<{ beforeId: string | null | undefined } | null>(null)
    const listRef = useRef<HTMLDivElement>(null)
    const menuRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!showMenu) return
        const closeOutside = (event: PointerEvent) => {
            if (!menuRef.current?.contains(event.target as Node)) setShowMenu(false)
        }
        document.addEventListener("pointerdown", closeOutside, true)
        return () => document.removeEventListener("pointerdown", closeOutside, true)
    }, [showMenu])

    const openCount = openTasks(column).length
    const limit = column.wip_limit
    const isAtWipLimit = limit != null && openCount >= limit
    const isNearWipLimit = limit != null && openCount >= limit - 1

    // Cada tarea, seguida de sus hijas si están en la misma columna.
    const organizedTasks = useMemo(() => {
        const tasks = sortTasks(showCompletedTasks ? column.tasks : openTasks(column), taskSortOrder)
        const byId = new Map(tasks.map((task) => [task.id, task]))
        const children = new Map<string, Task[]>()
        const roots: Task[] = []
        for (const task of tasks) {
            const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined
            // Una hija de otra hija se muestra suelta: el árbol tiene un solo nivel.
            if (!parent || (parent.parent_task_id && byId.has(parent.parent_task_id))) roots.push(task)
            else children.set(parent.id, [...(children.get(parent.id) || []), task])
        }
        return roots.flatMap((task) => [
            { task, parentTitle: undefined as string | undefined },
            ...(children.get(task.id) || []).map((child) => ({ task: child, parentTitle: task.titulo as string | undefined })),
        ])
    }, [column, showCompletedTasks, taskSortOrder])

    const startEditing = () => setEditingName(column.nombre)
    const saveName = () => {
        const name = editingName?.trim()
        if (!name) return
        setEditingName(null)
        if (name !== column.nombre) actions.renameColumn(column.id, name)
    }
    const saveWip = () => {
        const value = parseInt(wipValue, 10)
        setEditingWip(false)
        actions.setColumnLimit(column.id, value > 0 ? value : null)
    }
    const submitNewTask = async () => {
        const title = newTaskTitle?.trim()
        if (!title) return
        setNewTaskTitle(null)
        // Si falla, el texto vuelve al formulario.
        if (!await actions.createTask(column.id, title)) setNewTaskTitle((current) => current ?? title)
    }

    const beforeIdAt = (clientY: number, draggedId: string): string | null => {
        for (const item of listRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") || []) {
            if (item.dataset.taskId === draggedId) continue
            const rect = item.getBoundingClientRect()
            if (clientY < rect.top + rect.height / 2) return item.dataset.taskId || null
        }
        return null
    }

    const handleDragOver = (event: React.DragEvent) => {
        if (isColumnReordering) {
            event.preventDefault()
            actions.overColumn(column.id)
            return
        }
        const info = actions.dragInfo(column.id)
        if (!info) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        const beforeId = info.exact ? beforeIdAt(event.clientY, info.taskId) : undefined
        setDrop((current) => (current && current.beforeId === beforeId ? current : { beforeId }))
    }

    const handleDrop = (event: React.DragEvent) => {
        if (isColumnReordering) {
            event.preventDefault()
            actions.dropColumn(column.id)
            return
        }
        const info = actions.dragInfo(column.id)
        setDrop(null)
        if (!info) return
        event.preventDefault()
        actions.dropTask(column.id, beforeIdAt(event.clientY, info.taskId))
    }

    return (
        <section
            aria-label={column.nombre}
            className={cn(
                "w-[280px] sm:w-[320px] flex flex-col shrink-0 rounded-lg border border-white/[0.06] bg-white/[0.012] p-3 transition-colors snap-start",
                drop && "border-[rgba(42,231,228,0.35)]",
                isColumnDragging && "opacity-45",
                isColumnDragTarget && "border-[#2ae7e4]"
            )}
            onDragOver={handleDragOver}
            onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null)
            }}
            onDrop={handleDrop}
        >
            {/* Column Header */}
            <div className="flex items-center justify-between mb-3 group">
                {editingName !== null ? (
                    <div className="flex items-center gap-2 flex-1">
                        <input
                            type="text"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") saveName()
                                if (e.key === "Escape") setEditingName(null)
                            }}
                            autoFocus
                            className="flex-1 bg-white/10 text-sm font-semibold text-white/80 uppercase tracking-wide px-2 py-1 rounded outline-none focus:ring-1 focus:ring-quepia-cyan"
                        />
                        <button
                            type="button"
                            aria-label="Guardar nombre"
                            onClick={saveName}
                            className="p-1 hover:bg-white/10 rounded transition-colors"
                        >
                            <Check className="h-4 w-4 text-green-500" />
                        </button>
                        <button
                            type="button"
                            aria-label="Cancelar"
                            onClick={() => setEditingName(null)}
                            className="p-1 hover:bg-white/10 rounded transition-colors"
                        >
                            <X className="h-4 w-4 text-red-400" />
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <button
                                type="button"
                                draggable
                                onDragStart={(e) => actions.startColumnDrag(e, column.id)}
                                onDragEnd={actions.endColumnDrag}
                                aria-label={`Mover columna ${column.nombre}`}
                                title="Arrastrar para mover la columna"
                                className="-ml-1 flex h-7 w-6 shrink-0 cursor-grab items-center justify-center rounded-md text-white/25 transition-colors hover:bg-white/[0.06] hover:text-white/60 active:cursor-grabbing"
                            >
                                <GripVertical className="h-4 w-4" />
                            </button>
                            <h2 className="min-w-0 text-sm font-semibold text-white/60 uppercase tracking-wide">
                                <button
                                    type="button"
                                    onDoubleClick={startEditing}
                                    title="Doble clic para cambiar el nombre"
                                    className="max-w-[150px] cursor-text truncate rounded px-0.5 text-left outline-none transition-colors hover:text-white/80 focus-visible:ring-1 focus-visible:ring-quepia-cyan"
                                >
                                    {column.nombre}
                                </button>
                            </h2>
                            <span className={cn(
                                "text-sm",
                                isAtWipLimit ? "text-red-400 font-semibold" :
                                    isNearWipLimit ? "text-amber-400" : "text-white/40"
                            )}>
                                {openCount}
                                {column.wip_limit != null && (
                                    <span className="text-white/25">/{column.wip_limit}</span>
                                )}
                            </span>
                        </div>
                        <div className="relative" ref={menuRef} onKeyDown={(event) => { if (event.key === "Escape" && showMenu) { event.stopPropagation(); setShowMenu(false) } }}>
                            <button
                                type="button"
                                onClick={() => setShowMenu(!showMenu)}
                                aria-haspopup="menu"
                                aria-expanded={showMenu}
                                aria-label={`Opciones de la columna ${column.nombre}`}
                                className="p-1 hover:bg-white/10 rounded transition-colors opacity-60 hover:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:p-2"
                            >
                                <MoreHorizontal className="h-4 w-4 text-white/40" />
                            </button>
                            {showMenu && (
                                <div className="absolute right-0 top-full mt-1 bg-[#1a1a1a] border border-white/10 rounded-lg py-1 z-20 min-w-[190px]">
                                    <button
                                        onClick={() => {
                                            setShowMenu(false)
                                            startEditing()
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-white/80 hover:bg-white/5 transition-colors"
                                    >
                                        <Pencil className="h-4 w-4" />
                                        Editar nombre
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!canMoveColumnLeft}
                                        onClick={() => {
                                            setShowMenu(false)
                                            actions.moveColumnBy(column.id, -1)
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-white/80 hover:bg-white/5 transition-colors disabled:cursor-not-allowed disabled:opacity-30"
                                    >
                                        <ArrowLeft className="h-4 w-4" />
                                        Mover a la izquierda
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!canMoveColumnRight}
                                        onClick={() => {
                                            setShowMenu(false)
                                            actions.moveColumnBy(column.id, 1)
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-white/80 hover:bg-white/5 transition-colors disabled:cursor-not-allowed disabled:opacity-30"
                                    >
                                        <ArrowRight className="h-4 w-4" />
                                        Mover a la derecha
                                    </button>
                                    <button
                                        onClick={() => {
                                            setShowMenu(false)
                                            setEditingWip(true)
                                            setWipValue(column.wip_limit?.toString() || "")
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-white/80 hover:bg-white/5 transition-colors"
                                    >
                                        <Flag className="h-4 w-4" />
                                        Límite de tareas {column.wip_limit != null && `(${column.wip_limit})`}
                                    </button>
                                    <div className="border-t border-white/[0.06] my-1" />
                                    <button
                                        onClick={() => {
                                            setShowMenu(false)
                                            actions.deleteColumn(column.id)
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-white/5 transition-colors"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                        Eliminar
                                    </button>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>

            {/* WIP Limit Editor */}
            {editingWip && (
                <div className="mb-3 bg-white/[0.05] border border-white/10 rounded-lg p-3">
                    <p className="text-xs text-white/50 mb-2">Límite de tareas abiertas</p>
                    <div className="flex items-center gap-2">
                        <input
                            type="number"
                            min="0"
                            value={wipValue}
                            onChange={(e) => setWipValue(e.target.value)}
                            placeholder="Sin límite"
                            autoFocus
                            className="flex-1 bg-white/10 text-sm text-white px-2 py-1.5 rounded outline-none focus:ring-1 focus:ring-quepia-cyan"
                            onKeyDown={(e) => {
                                if (e.key === "Enter") saveWip()
                                if (e.key === "Escape") setEditingWip(false)
                            }}
                        />
                        <button
                            type="button"
                            onClick={saveWip}
                            className="px-2 py-1.5 text-xs rounded bg-quepia-cyan text-black font-medium"
                        >
                            OK
                        </button>
                        <button
                            onClick={() => setEditingWip(false)}
                            className="px-2 py-1.5 text-xs rounded text-white/50 hover:text-white"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </div>
            )}

            {/* Tasks */}
            <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto pb-4 pt-1">
                {organizedTasks.map(({ task, parentTitle }) => {
                    const isChild = parentTitle !== undefined
                    const subtasks = isChild ? [] : (task.subtasks || []).filter((subtask) => showCompletedTasks || !subtask.completed)
                    return (
                        // content-visibility: lo que está fuera de la vista no se dibuja.
                        <div key={task.id} data-task-id={task.id} className="space-y-2 [contain-intrinsic-size:auto_88px] [content-visibility:auto]">
                            {drop?.beforeId === task.id && <DropLine />}
                            {quickEdit?.taskId === task.id ? (
                                <QuickEditCard
                                    task={task}
                                    draft={quickEdit.draft}
                                    onSave={actions.saveQuickEdit}
                                    onCancel={actions.cancelQuickEdit}
                                />
                            ) : (
                                <TaskCard
                                    task={task}
                                    isChild={isChild}
                                    parentTitle={parentTitle}
                                    todayKey={todayKey}
                                    userId={userId}
                                    onOpen={actions.openTask}
                                    onOpenMenu={actions.openMenu}
                                    onToggleComplete={actions.toggleComplete}
                                    onDragStart={actions.startTaskDrag}
                                    onDragEnd={actions.endTaskDrag}
                                    onAssetsUploaded={actions.assetsUploaded}
                                />
                            )}
                            {subtasks.map((subtask) => (
                                <SubtaskPreviewCard key={subtask.id} subtask={subtask} parent={task} onOpen={actions.openTask} />
                            ))}
                        </div>
                    )
                })}
                {drop?.beforeId === null && <DropLine />}

                {/* Add Task Form */}
                {newTaskTitle !== null ? (
                    <form
                        className="bg-white/5 border border-white/10 rounded-lg p-3"
                        onSubmit={(event) => {
                            event.preventDefault()
                            void submitNewTask()
                        }}
                    >
                        <input
                            type="text"
                            placeholder="Nombre de la tarea"
                            aria-label="Nombre de la tarea"
                            value={newTaskTitle}
                            onChange={(e) => setNewTaskTitle(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Escape") setNewTaskTitle(null)
                            }}
                            autoFocus
                            className="w-full bg-transparent text-sm text-white placeholder:text-white/40 outline-none"
                        />
                        <div className="flex items-center gap-2 mt-2">
                            <button
                                type="submit"
                                disabled={!newTaskTitle.trim()}
                                className="px-3 py-1 text-xs font-medium rounded bg-quepia-cyan text-black disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Agregar
                            </button>
                            <button
                                type="button"
                                onClick={() => setNewTaskTitle(null)}
                                className="px-3 py-1 text-xs font-medium rounded text-white/60 hover:text-white"
                            >
                                Cancelar
                            </button>
                        </div>
                    </form>
                ) : (
                    <button
                        type="button"
                        onClick={() => setNewTaskTitle("")}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-white/45 transition-colors hover:bg-white/[0.04] hover:text-white/80"
                    >
                        <Plus className="h-4 w-4" />
                        <span>Agregar tarea</span>
                    </button>
                )}
            </div>
        </section>
    )
})
