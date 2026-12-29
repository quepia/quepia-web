"use client"

import React, { useMemo } from "react"
import { ListFilter, Loader2, Plus, Search, SlidersHorizontal, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { TaskSortOrder } from "@/lib/sistema/board-rules"
import {
    EMPTY_FILTER, FORMAT_LABELS, UNASSIGNED, isFiltering, matchesFocus, taskFormat,
    type BoardFilter, type BoardFocus, type TaskFormat,
} from "@/lib/sistema/board-view"
import type { SistemaUser, Task } from "@/types/sistema"
import { UserAvatar } from "./user-avatar"
import { BoardPopover, PanelDivider, PanelItem, PanelTitle } from "./board-popover"

export const SORT_LABELS: Record<TaskSortOrder, string> = {
    deadline: "Fecha",
    priority: "Prioridad",
    manual: "Manual",
}

const FOCUS_LABELS: Record<BoardFocus, string> = {
    late: "Atrasadas",
    soon: "Próximos 7 días",
    review: "En revisión",
}

interface BoardToolbarProps {
    /** Todas las tareas abiertas del tablero, sin filtrar. */
    tasks: Task[]
    todayKey: string
    filter: BoardFilter
    onFilterChange: (filter: BoardFilter) => void
    sortOrder: TaskSortOrder
    onSortChange: (order: TaskSortOrder) => void
    showCompleted: boolean
    loadingCompleted: boolean
    onToggleCompleted: () => void
    showDescriptions: boolean
    onToggleDescriptions: () => void
    archiving: boolean
    onArchiveCompleted: () => void
    onOpenArchived: () => void
    onAddColumn: () => void
    onNewTask?: () => void
}

export function BoardToolbar({
    tasks, todayKey, filter, onFilterChange, sortOrder, onSortChange,
    showCompleted, loadingCompleted, onToggleCompleted, showDescriptions, onToggleDescriptions,
    archiving, onArchiveCompleted, onOpenArchived, onAddColumn, onNewTask,
}: BoardToolbarProps) {
    const summary = useMemo(() => {
        const focus: Record<BoardFocus, number> = { late: 0, soon: 0, review: 0 }
        const formats = new Map<TaskFormat, number>()
        const people = new Map<string, { person: SistemaUser | null; count: number }>()
        for (const task of tasks) {
            for (const key of Object.keys(focus) as BoardFocus[]) if (matchesFocus(task, key, todayKey)) focus[key] += 1
            const format = taskFormat(task)
            if (format) formats.set(format, (formats.get(format) || 0) + 1)
            const id = task.assignee_id || UNASSIGNED
            const entry = people.get(id) || { person: (task as Task & { assignee?: SistemaUser | null }).assignee || null, count: 0 }
            people.set(id, { ...entry, count: entry.count + 1 })
        }
        return { focus, formats: [...formats].sort((a, b) => b[1] - a[1]), people: [...people].sort((a, b) => Number(a[0] === UNASSIGNED) - Number(b[0] === UNASSIGNED)) }
    }, [tasks, todayKey])

    const set = (changes: Partial<BoardFilter>) => onFilterChange({ ...filter, ...changes })
    const person = filter.person && summary.people.find(([id]) => id === filter.person)?.[1].person
    const active = [
        filter.format && FORMAT_LABELS[filter.format],
        filter.person && (person ? person.nombre.split(" ")[0] : "Sin asignar"),
    ].filter(Boolean).join(", ")

    return (
        <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-2 sm:px-5">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-sys-column px-2.5 text-sys-dim transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgb(var(--sys-accent)/0.7)] sm:w-52 sm:flex-none [@media(pointer:coarse)]:h-10">
                <Search className="h-3.5 w-3.5 shrink-0" />
                <input
                    value={filter.text}
                    onChange={(event) => set({ text: event.target.value })}
                    onKeyDown={(event) => { if (event.key === "Escape" && filter.text) { event.stopPropagation(); set({ text: "" }) } }}
                    placeholder="Buscar en el tablero"
                    aria-label="Buscar en el tablero"
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-sys-strong placeholder:text-sys-dim focus:!outline-none"
                />
                {filter.text && (
                    <button type="button" onClick={() => set({ text: "" })} aria-label="Borrar la búsqueda" className="shrink-0 hover:text-sys-strong">
                        <X className="h-3.5 w-3.5" />
                    </button>
                )}
            </label>

            {/* Lo que pide atención. Sin tareas, el botón no aparece. En el celular va en su propia fila. */}
            <div className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {(Object.keys(FOCUS_LABELS) as BoardFocus[]).map((key) => (summary.focus[key] > 0 || filter.focus === key) && (
                <button
                    key={key}
                    type="button"
                    aria-pressed={filter.focus === key}
                    onClick={() => set({ focus: filter.focus === key ? null : key })}
                    className={cn(
                        "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-card [@media(pointer:coarse)]:h-10",
                        filter.focus === key && "bg-sys-strong text-sys-column hover:bg-sys-strong",
                    )}
                >
                    {FOCUS_LABELS[key]}
                    <span className={cn(
                        "tabular-nums",
                        filter.focus === key ? "opacity-70" : key === "late" ? "font-medium text-sys-danger" : "text-sys-dim",
                    )}>
                        {summary.focus[key]}
                    </span>
                </button>
            ))}
            </div>

            <BoardPopover
                label="Filtrar por formato o persona"
                triggerClassName={active ? "text-sys-accent hover:text-sys-accent" : undefined}
                trigger={<><ListFilter className="h-3.5 w-3.5" /><span className="max-w-40 truncate max-sm:hidden">{active || "Filtrar"}</span></>}
            >
                {(close) => (
                    <>
                        {summary.formats.length > 0 && <PanelTitle>Formato</PanelTitle>}
                        {summary.formats.map(([format, count]) => (
                            <PanelItem key={format} checked={filter.format === format} count={count} onClick={() => set({ format: filter.format === format ? null : format })}>
                                {FORMAT_LABELS[format]}
                            </PanelItem>
                        ))}
                        <PanelTitle>Persona</PanelTitle>
                        {summary.people.map(([id, { person: item, count }]) => (
                            <PanelItem key={id} checked={filter.person === id} count={count} onClick={() => set({ person: filter.person === id ? null : id })}>
                                {item && <UserAvatar name={item.nombre} avatarUrl={item.avatar_url} size={18} fontSize={8} />}
                                <span className="truncate">{item?.nombre || (id === UNASSIGNED ? "Sin asignar" : "Otra persona")}</span>
                            </PanelItem>
                        ))}
                        {active && (
                            <>
                                <PanelDivider />
                                <PanelItem onClick={() => { set({ format: null, person: null }); close() }}>Quitar estos filtros</PanelItem>
                            </>
                        )}
                    </>
                )}
            </BoardPopover>

            {isFiltering(filter) && (
                <button type="button" onClick={() => onFilterChange(EMPTY_FILTER)} className="h-8 shrink-0 rounded-md px-2 text-[13px] text-sys-dim hover:text-sys-strong">
                    Limpiar
                </button>
            )}

            <div className="flex items-center gap-1 sm:ml-auto">
                <BoardPopover
                    label="Opciones de vista"
                    align="right"
                    trigger={<>{loadingCompleted || archiving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}<span className="max-sm:hidden">Vista</span></>}
                >
                    {(close) => (
                        <>
                            <PanelTitle>Ordenar por</PanelTitle>
                            {(Object.keys(SORT_LABELS) as TaskSortOrder[]).map((order) => (
                                <PanelItem key={order} checked={sortOrder === order} onClick={() => onSortChange(order)}>{SORT_LABELS[order]}</PanelItem>
                            ))}
                            <PanelDivider />
                            <PanelItem checked={showDescriptions} onClick={onToggleDescriptions}>Mostrar descripciones</PanelItem>
                            <PanelItem checked={showCompleted} onClick={onToggleCompleted}>Mostrar completadas</PanelItem>
                            <PanelDivider />
                            <PanelItem onClick={() => { close(); onAddColumn() }}>Agregar columna</PanelItem>
                            <PanelItem disabled={archiving} onClick={() => { close(); onArchiveCompleted() }}>Archivar completadas</PanelItem>
                            <PanelItem onClick={() => { close(); onOpenArchived() }}>Ver archivadas</PanelItem>
                        </>
                    )}
                </BoardPopover>
                {onNewTask && (
                    <button
                        type="button"
                        onClick={onNewTask}
                        aria-label="Nueva tarea"
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sys-accent px-3 text-[13px] font-medium text-sys-on transition-opacity hover:opacity-90 [@media(pointer:coarse)]:h-10"
                    >
                        <Plus className="h-3.5 w-3.5" />
                        <span className="max-sm:hidden">Nueva tarea</span>
                    </button>
                )}
            </div>
        </div>
    )
}
