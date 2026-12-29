"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"
import { ChevronsLeftRight, ChevronsRightLeft, MoreHorizontal, Plus } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { openTasks, sortTasks, type TaskSortOrder } from "@/lib/sistema/board-rules"
import { GROUP_LABELS, columnLabel, dateGroup, isFiltering, matchesFilter, type BoardFilter } from "@/lib/sistema/board-view"
import type { ColumnWithTasks, Task } from "@/types/sistema"
import { QuickEditCard, TaskCard, type QuickEditDraft } from "@/components/sistema/quepia/board-task-card"
import type { TaskMenuAnchor } from "@/components/sistema/quepia/task-context-menu"
import { IconButton } from "@/components/sistema/ui"
import { BoardPopover, PanelDivider, PanelItem } from "./board-popover"

export interface ColumnActions {
    openTask: (task: Task) => void
    openMenu: (task: Task, anchor: TaskMenuAnchor) => void
    toggleComplete: (task: Task) => void
    createTask: (columnId: string, title: string) => Promise<boolean>
    setComposing: (columnId: string | null) => void
    setCollapsed: (columnId: string, collapsed: boolean) => void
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

interface BoardColumnProps {
    column: ColumnWithTasks
    actions: ColumnActions
    filter: BoardFilter
    taskSortOrder: TaskSortOrder
    showCompletedTasks: boolean
    showDescriptions: boolean
    todayKey: string
    userId?: string
    quickEdit: { taskId: string; draft?: QuickEditDraft } | null
    isComposing: boolean
    isCollapsed: boolean
    isColumnReordering: boolean
    isColumnDragging: boolean
    isColumnDragTarget: boolean
    canMoveColumnLeft: boolean
    canMoveColumnRight: boolean
}

const DropLine = () => <div aria-hidden className="h-0.5 rounded-full bg-sys-accent" />

/** Queda abierto después de agregar, para cargar varias seguidas. */
function TaskComposer({ onCreate, onClose }: { onCreate: (title: string) => Promise<boolean>; onClose: () => void }) {
    const [title, setTitle] = useState("")
    const submit = async () => {
        const value = title.trim()
        if (!value) return
        setTitle("")
        // Si falla, el texto vuelve al formulario.
        if (!await onCreate(value)) setTitle((current) => current || value)
    }
    return (
        <form
            className="rounded-lg border border-sys-accent/60 bg-sys-card p-3"
            onSubmit={(event) => {
                event.preventDefault()
                void submit()
            }}
        >
            <textarea
                rows={2}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === "Escape") onClose()
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault()
                        void submit()
                    }
                }}
                placeholder="¿Qué hay que hacer?"
                aria-label="Nombre de la tarea"
                autoFocus
                className="w-full resize-none bg-transparent text-[14px] leading-[1.35] text-sys-strong placeholder:text-sys-dim focus:!outline-none"
            />
            <div className="mt-1 flex items-center justify-end gap-1">
                <button type="button" onClick={onClose} className="rounded-md px-2.5 py-1.5 text-[12px] text-sys-dim hover:text-sys-strong">Cerrar</button>
                <button type="submit" disabled={!title.trim()} className="rounded-md bg-sys-accent px-3 py-1.5 text-[12px] font-medium text-sys-on disabled:opacity-40">Agregar</button>
            </div>
        </form>
    )
}

export const BoardColumn = React.memo(function BoardColumn({
    column,
    actions,
    filter,
    taskSortOrder,
    showCompletedTasks,
    showDescriptions,
    todayKey,
    userId,
    quickEdit,
    isComposing,
    isCollapsed,
    isColumnReordering,
    isColumnDragging,
    isColumnDragTarget,
    canMoveColumnLeft,
    canMoveColumnRight,
}: BoardColumnProps) {
    const [editingName, setEditingName] = useState<string | null>(null)
    const [wipValue, setWipValue] = useState<string | null>(null)
    /** Destino del arrastre: `beforeId` null es el final; undefined, sin lugar exacto. */
    const [drop, setDrop] = useState<{ beforeId: string | null | undefined } | null>(null)
    const sectionRef = useRef<HTMLElement>(null)
    const listRef = useRef<HTMLDivElement>(null)

    const label = columnLabel(column.nombre)
    const openCount = openTasks(column).length
    const limit = column.wip_limit
    const filtering = isFiltering(filter)

    useEffect(() => {
        if (isComposing) sectionRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
    }, [isComposing])

    // Cada tarea, seguida de sus hijas si están en la misma columna.
    const rows = useMemo(() => {
        const visible = (showCompletedTasks ? column.tasks : openTasks(column)).filter((task) => matchesFilter(task, filter, todayKey))
        const tasks = sortTasks(visible, taskSortOrder)
        const byId = new Map(tasks.map((task) => [task.id, task]))
        const children = new Map<string, Task[]>()
        const roots: Task[] = []
        for (const task of tasks) {
            const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined
            // Una hija de otra hija se muestra suelta: el árbol tiene un solo nivel.
            if (!parent || (parent.parent_task_id && byId.has(parent.parent_task_id))) roots.push(task)
            else children.set(parent.id, [...(children.get(parent.id) || []), task])
        }
        // Con orden por fecha, la columna se parte en tramos. Uno solo no necesita título.
        const groups = taskSortOrder === "deadline" ? roots.map((task) => dateGroup(task, todayKey)) : []
        const showGroups = new Set(groups).size > 1
        return roots.flatMap((task, index) => [
            {
                task,
                parentTitle: undefined as string | undefined,
                group: showGroups && groups[index] !== groups[index - 1]
                    ? { id: groups[index], count: groups.filter((item) => item === groups[index]).length }
                    : null,
            },
            ...(children.get(task.id) || []).map((child) => ({ task: child, parentTitle: task.titulo as string | undefined, group: null })),
        ])
    }, [column, filter, showCompletedTasks, taskSortOrder, todayKey])

    const saveName = () => {
        const name = editingName?.trim()
        setEditingName(null)
        if (name && name !== column.nombre) actions.renameColumn(column.id, name)
    }
    const saveWip = () => {
        const value = parseInt(wipValue || "", 10)
        setWipValue(null)
        actions.setColumnLimit(column.id, value > 0 ? value : null)
    }

    const beforeIdAt = (clientY: number, draggedId: string): string | null => {
        for (const item of listRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") || []) {
            if (item.dataset.taskId === draggedId) continue
            const rect = item.getBoundingClientRect()
            if (clientY < rect.top + rect.height / 2) return item.dataset.taskId || null
        }
        return null
    }

    const dropHandlers = {
        onDragOver: (event: React.DragEvent) => {
            if (isColumnReordering) {
                event.preventDefault()
                actions.overColumn(column.id)
                return
            }
            const info = actions.dragInfo(column.id)
            if (!info) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "move"
            const beforeId = info.exact && !isCollapsed ? beforeIdAt(event.clientY, info.taskId) : undefined
            setDrop((current) => (current && current.beforeId === beforeId ? current : { beforeId }))
        },
        onDragLeave: (event: React.DragEvent) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null)
        },
        onDrop: (event: React.DragEvent) => {
            if (isColumnReordering) {
                event.preventDefault()
                actions.dropColumn(column.id)
                return
            }
            const info = actions.dragInfo(column.id)
            setDrop(null)
            if (!info) return
            event.preventDefault()
            actions.dropTask(column.id, isCollapsed ? null : beforeIdAt(event.clientY, info.taskId))
        },
    }
    const surface = cn(
        "shrink-0 snap-start rounded-xl bg-sys-column transition-[background-color,box-shadow]",
        (drop || isColumnDragTarget) && "shadow-[inset_0_0_0_1.5px_rgb(var(--sys-accent))]",
        isColumnDragging && "opacity-45",
    )

    if (isCollapsed) {
        return (
            <section aria-label={label} className={cn(surface, "w-10 [@media(pointer:coarse)]:w-11")} {...dropHandlers}>
                <button
                    type="button"
                    draggable
                    onDragStart={(event) => actions.startColumnDrag(event, column.id)}
                    onDragEnd={actions.endColumnDrag}
                    onClick={() => actions.setCollapsed(column.id, false)}
                    aria-expanded={false}
                    title={`Abrir «${label}»`}
                    className="flex h-full w-full flex-col items-center gap-3 rounded-xl py-3 text-[13px] text-sys-dim transition-colors hover:text-sys-strong focus-visible:!outline-offset-[-2px]"
                >
                    <ChevronsLeftRight className="h-3.5 w-3.5" aria-hidden />
                    <span className="tabular-nums">{openCount}</span>
                    <span className="max-h-64 truncate font-medium [writing-mode:vertical-rl]">{label}</span>
                </button>
            </section>
        )
    }

    return (
        <section ref={sectionRef} aria-label={label} className={cn(surface, "flex w-[84vw] max-w-[304px] flex-col sm:w-[304px]")} {...dropHandlers}>
            <header
                draggable={editingName === null}
                onDragStart={(event) => actions.startColumnDrag(event, column.id)}
                onDragEnd={actions.endColumnDrag}
                className={cn("flex h-11 shrink-0 items-center gap-2 pl-4 pr-2", editingName === null && "cursor-grab active:cursor-grabbing")}
            >
                {editingName !== null ? (
                    <input
                        value={editingName}
                        onChange={(event) => setEditingName(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") saveName()
                            if (event.key === "Escape") setEditingName(null)
                        }}
                        onBlur={saveName}
                        autoFocus
                        aria-label="Nombre de la columna"
                        className="min-w-0 flex-1 rounded-md bg-sys-card px-2 py-1 text-[13px] font-medium text-sys-strong focus:!outline focus:!outline-1 focus:!outline-offset-0 focus:!outline-sys-accent"
                    />
                ) : (
                    <>
                        <h2 className="min-w-0 truncate text-[13px] font-semibold text-sys-strong" title={column.nombre} onDoubleClick={() => setEditingName(column.nombre)}>{label}</h2>
                        <span
                            className={cn("flex-1 whitespace-nowrap text-[13px] tabular-nums text-sys-dim", limit != null && openCount >= limit && "font-medium text-sys-danger")}
                            title={limit != null ? `${openCount} de ${limit} tareas abiertas` : undefined}
                        >
                            {filtering ? `${rows.length} de ${openCount}` : limit != null ? `${openCount}/${limit}` : openCount}
                        </span>
                        <IconButton label={`Plegar «${label}»`} aria-expanded onClick={() => actions.setCollapsed(column.id, true)} className="-mr-1.5 hover:bg-sys-card">
                            <ChevronsRightLeft className="h-3.5 w-3.5" />
                        </IconButton>
                        <BoardPopover
                            label={`Opciones de la columna ${label}`}
                            align="right"
                            trigger={<MoreHorizontal className="h-4 w-4" />}
                            triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10"
                        >
                            {(close) => {
                                const run = (action: () => void) => () => { close(); action() }
                                return (
                                    <>
                                        <PanelItem onClick={run(() => actions.setComposing(column.id))}>Agregar tarea</PanelItem>
                                        <PanelDivider />
                                        <PanelItem onClick={run(() => setEditingName(column.nombre))}>Cambiar nombre</PanelItem>
                                        <PanelItem onClick={run(() => setWipValue(limit?.toString() || ""))}>
                                            {limit != null ? `Límite de tareas: ${limit}` : "Poner un límite de tareas"}
                                        </PanelItem>
                                        <PanelItem disabled={!canMoveColumnLeft} onClick={run(() => actions.moveColumnBy(column.id, -1))}>Mover a la izquierda</PanelItem>
                                        <PanelItem disabled={!canMoveColumnRight} onClick={run(() => actions.moveColumnBy(column.id, 1))}>Mover a la derecha</PanelItem>
                                        <PanelDivider />
                                        <PanelItem danger onClick={run(() => actions.deleteColumn(column.id))}>Eliminar columna</PanelItem>
                                    </>
                                )
                            }}
                        </BoardPopover>
                    </>
                )}
            </header>

            {wipValue !== null && (
                <form
                    className="mx-2 mb-2 flex items-center gap-2 rounded-lg bg-sys-card p-2"
                    onSubmit={(event) => {
                        event.preventDefault()
                        saveWip()
                    }}
                >
                    <input
                        type="number"
                        min="0"
                        value={wipValue}
                        onChange={(event) => setWipValue(event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Escape") setWipValue(null) }}
                        placeholder="Sin límite"
                        aria-label="Límite de tareas abiertas"
                        autoFocus
                        className="min-w-0 flex-1 bg-transparent px-1 text-[13px] text-sys-strong placeholder:text-sys-dim focus:!outline-none"
                    />
                    <button type="button" onClick={() => setWipValue(null)} className="px-1 text-[12px] text-sys-dim hover:text-sys-strong">Cancelar</button>
                    <button type="submit" className="rounded-md bg-sys-accent px-2.5 py-1 text-[12px] font-medium text-sys-on">Guardar</button>
                </form>
            )}

            <div ref={listRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2 pt-0.5">
                {rows.map(({ task, parentTitle, group }) => (
                    <React.Fragment key={task.id}>
                        {group && (
                            <h3 className="flex items-baseline gap-2 px-2 pb-0.5 pt-3 text-[12px] font-medium text-sys-dim first:pt-0">
                                {GROUP_LABELS[group.id]}
                                <span className="font-normal tabular-nums">{group.count}</span>
                            </h3>
                        )}
                        {/* content-visibility: lo que está fuera de la vista no se dibuja. */}
                        <div data-task-id={task.id} className={cn("space-y-1.5 [contain-intrinsic-size:auto_104px] [content-visibility:auto]", parentTitle !== undefined && "pl-4")}>
                            {drop?.beforeId === task.id && <DropLine />}
                            {quickEdit?.taskId === task.id ? (
                                <QuickEditCard task={task} draft={quickEdit.draft} onSave={actions.saveQuickEdit} onCancel={actions.cancelQuickEdit} />
                            ) : (
                                <TaskCard
                                    task={task}
                                    parentTitle={parentTitle}
                                    todayKey={todayKey}
                                    userId={userId}
                                    showDescription={showDescriptions}
                                    onOpen={actions.openTask}
                                    onOpenMenu={actions.openMenu}
                                    onToggleComplete={actions.toggleComplete}
                                    onDragStart={actions.startTaskDrag}
                                    onDragEnd={actions.endTaskDrag}
                                    onAssetsUploaded={actions.assetsUploaded}
                                />
                            )}
                        </div>
                    </React.Fragment>
                ))}
                {drop?.beforeId === null && <DropLine />}
                {rows.length === 0 && filtering && openCount > 0 && (
                    <p className="px-2 py-1 text-[12px] text-sys-dim">Ninguna coincide con el filtro.</p>
                )}
            </div>

            {/* Siempre a la vista, sin bajar hasta el final de la columna. */}
            <div className="shrink-0 px-2 pb-2">
                {isComposing ? (
                    <TaskComposer onCreate={(title) => actions.createTask(column.id, title)} onClose={() => actions.setComposing(null)} />
                ) : (
                    <button
                        type="button"
                        onClick={() => actions.setComposing(column.id)}
                        className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-sys-dim transition-colors hover:bg-sys-card hover:text-sys-strong [@media(pointer:coarse)]:h-10"
                    >
                        <Plus className="h-3.5 w-3.5" />
                        Agregar tarea
                    </button>
                )}
            </div>
        </section>
    )
})
