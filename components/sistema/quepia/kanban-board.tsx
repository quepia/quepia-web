"use client"

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { Loader2, Plus } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { EMPTY_FILTER, columnLabel, isFiltering, matchesFilter, type BoardFilter } from "@/lib/sistema/board-view"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { useBoard } from "@/lib/sistema/hooks"
import { describeError } from "@/lib/sistema/board-store"
import { findMoveBlocker, openTasks, orderWithTaskAt, sortTasks, type TaskSortOrder } from "@/lib/sistema/board-rules"
import type { ColumnWithTasks, Task } from "@/types/sistema"
import { BoardColumn } from "@/components/sistema/quepia/board-column"
import { BoardToolbar, SORT_LABELS } from "@/components/sistema/quepia/board-toolbar"
import type { QuickEditDraft } from "@/components/sistema/quepia/board-task-card"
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

/** Preferencias de quien mira. Sin almacenamiento, el tablero funciona igual. */
function readStored<T>(key: string, fallback: T): T {
    try {
        return JSON.parse(window.localStorage.getItem(key) || "null") ?? fallback
    } catch {
        return fallback
    }
}
function writeStored(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Queda solo para esta visita.
    }
}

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

const focusInView = (input: HTMLInputElement | null) => {
    if (!input || document.activeElement === input) return
    input.focus()
    input.scrollIntoView({ block: "nearest", inline: "end" })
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
    const isStories = activeWorkspaceSection === "stories"
    const [showDescriptions, setShowDescriptions] = useState(false)
    const [filter, setFilter] = useState<BoardFilter>(EMPTY_FILTER)
    /** Lo que la persona plegó o abrió a mano; el resto se pliega solo si está vacío. */
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
    const [composingId, setComposingId] = useState<string | null>(null)
    const collapsedKey = `quepia:kanban:collapsed:${projectId || ""}`
    const descriptionsKey = "quepia:kanban:descriptions"

    useEffect(() => {
        setCollapsed(readStored(collapsedKey, {}))
        setShowDescriptions(readStored(descriptionsKey, false))
    }, [collapsedKey])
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
        includeCompleted: showCompletedTasks || isStories,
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
        setComposing: (columnId: string | null) => {
            setComposingId(columnId)
            // Una tarea nueva no pasaría el filtro: se agregaría sin verse.
            if (columnId) setFilter(EMPTY_FILTER)
        },
        setCollapsed: (columnId: string, value: boolean) => {
            const next = { ...collapsed, [columnId]: value }
            setCollapsed(next)
            writeStored(collapsedKey, next)
            if (value && composingId === columnId) setComposingId(null)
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
                description: `Mové o completá ${count === 1 ? "la tarea abierta" : `las ${count} tareas abiertas`} de «${columnLabel(column.nombre)}» antes de eliminarla.`,
                variant: "warning",
                duration: 6000,
            })
            if (openCount > 0) return warnOpen(openCount)
            const accepted = await confirm({
                title: `Eliminar la columna «${columnLabel(column.nombre)}»`,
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
                    title: `«${columnLabel(column.nombre)}» guarda ${label}`,
                    description: `Pasan a «${columnLabel(target.nombre)}», con sus archivos y comentarios, y la columna se elimina.`,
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

    const closeColumnForm = () => {
        setIsAddingColumn(false)
        setNewColumnName("")
    }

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
        closeColumnForm()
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
    const boardTasks = useMemo(() => columns.flatMap(openTasks), [columns])
    const filtering = isFiltering(filter)
    const matches = (column: ColumnWithTasks) => column.tasks.some((task) => (showCompletedTasks || !task.completed) && matchesFilter(task, filter, todayKey))
    const hasMatches = !filtering || columns.some(matches)
    const isCollapsed = (column: ColumnWithTasks) => {
        if (composingId === column.id) return false
        if (filtering) return hasMatches && !matches(column)
        // Un tablero recién creado se muestra entero, aunque no tenga tareas.
        return collapsed[column.id] ?? (boardTasks.length > 0 && !(showCompletedTasks ? column.tasks : openTasks(column)).length)
    }

    if (!projectId) {
        return (
            <div className="flex flex-1 items-center justify-center bg-[#0a0a0a] px-6 text-center">
                <p className="max-w-sm text-sm text-sys-dim">Elegí un proyecto en la barra lateral para ver sus tareas.</p>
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
                    <ZernioProjectControl projectId={projectId} />
                    <ProjectResources projectId={projectId} />
                    </>
                )}
            />

            {!isStories && loaded && (
                <BoardToolbar
                    tasks={boardTasks}
                    todayKey={todayKey}
                    filter={filter}
                    onFilterChange={setFilter}
                    sortOrder={taskSortOrder}
                    onSortChange={changeSortOrder}
                    showCompleted={showCompletedTasks}
                    loadingCompleted={showCompletedTasks && !completedLoaded && !loadError}
                    onToggleCompleted={() => setShowCompletedTasks((value) => !value)}
                    showDescriptions={showDescriptions}
                    onToggleDescriptions={() => {
                        setShowDescriptions(!showDescriptions)
                        writeStored(descriptionsKey, !showDescriptions)
                    }}
                    archiving={isArchiving}
                    onArchiveCompleted={() => { void archiveCompleted() }}
                    onOpenArchived={() => setShowArchived(true)}
                    onAddColumn={() => setIsAddingColumn(true)}
                    onNewTask={columns[0] && (() => handlers.setComposing(columns[0].id))}
                />
            )}

            {loaded && loadError && (
                <div role="alert" className="flex items-center gap-3 border-b border-sys-line px-4 py-2 text-xs text-sys-soft sm:px-6">
                    <span>No se pudo actualizar. {loadError} Estás viendo la última versión cargada.</span>
                    <button type="button" onClick={() => { void refresh() }} className="rounded border border-sys-line px-2 py-1 text-sys-strong hover:bg-sys-line/60">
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
                            className="rounded-lg border border-sys-line px-4 py-2 text-sm text-sys-strong hover:bg-sys-line/60"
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
                    {isStories ? <StoriesBoard key={projectId} projectId={projectId} columns={columns} onTaskClick={onTaskClick} onChanged={() => { void refresh() }} /> : null}
                    {!isStories && !hasMatches && (
                        <p role="status" className="px-3 pb-2 text-[13px] text-sys-dim sm:px-5">Ninguna tarea coincide con el filtro.</p>
                    )}
                    {/* El tablero sigue montado al pasar a Historias. */}
                    <div className={cn("min-h-0 flex-1 snap-x snap-proximity overflow-x-auto px-3 pb-3 scroll-px-3 sm:snap-none sm:px-5 sm:pb-4", isStories && "hidden")}>
                        <div className="flex h-full min-w-max gap-2">
                            {columns.map((column, columnIndex) => (
                                <BoardColumn
                                    key={column.id}
                                    column={column}
                                    actions={handlers}
                                    filter={filter}
                                    showDescriptions={showDescriptions}
                                    isComposing={composingId === column.id}
                                    isCollapsed={isCollapsed(column)}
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

                            {isAddingColumn ? (
                                <form
                                    className="h-fit w-[304px] shrink-0 snap-start rounded-xl bg-sys-column p-3"
                                    onSubmit={(event) => {
                                        event.preventDefault()
                                        void addColumn()
                                    }}
                                >
                                    <input
                                        placeholder="Nombre de la columna"
                                        aria-label="Nombre de la columna"
                                        value={newColumnName}
                                        onChange={(event) => setNewColumnName(event.target.value)}
                                        onKeyDown={(event) => { if (event.key === "Escape") closeColumnForm() }}
                                        // El formulario está al final: hay que llevar la vista hasta ahí.
                                        ref={focusInView}
                                        className="w-full bg-transparent text-[13px] font-medium text-sys-strong placeholder:text-sys-dim focus:!outline-none"
                                    />
                                    <div className="mt-2 flex items-center justify-end gap-1">
                                        <button type="button" onClick={closeColumnForm} className="rounded-md px-2.5 py-1.5 text-[12px] text-sys-dim hover:text-sys-strong">
                                            Cancelar
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={!newColumnName.trim() || isSavingColumn}
                                            className="inline-flex items-center gap-1.5 rounded-md bg-sys-accent px-3 py-1.5 text-[12px] font-medium text-sys-on disabled:opacity-40"
                                        >
                                            {isSavingColumn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                            Agregar
                                        </button>
                                    </div>
                                </form>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setIsAddingColumn(true)}
                                    aria-label="Agregar columna"
                                    title="Agregar columna"
                                    className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl text-sys-dim transition-colors hover:bg-sys-column hover:text-sys-strong"
                                >
                                    <Plus className="h-4 w-4" />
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
