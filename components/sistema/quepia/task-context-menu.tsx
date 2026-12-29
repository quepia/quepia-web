"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
    ArrowDown,
    ArrowUp,
    Check,
    ChevronLeft,
    ChevronRight,
    Columns3,
    Copy,
    CornerUpRight,
    Edit3,
    Flag,
    Link2,
    Maximize2,
    Trash2,
} from "lucide-react"
import type { Column, Priority, Task } from "@/types/sistema"
import { PRIORITY_COLORS, PRIORITY_LABELS } from "@/types/sistema"
import { cn } from "@/lib/sistema/utils"
import { columnLabel } from "@/lib/sistema/board-view"
import { useToast } from "@/components/ui/toast-provider"

export interface TaskMenuAnchor {
    x: number
    y: number
    /** Elemento que recupera el foco al cerrar. */
    trigger?: HTMLElement | null
}

interface TaskContextMenuProps {
    task: Task
    anchor: TaskMenuAnchor
    columns: Pick<Column, "id" | "nombre">[]
    onClose: () => void
    onOpen: (task: Task) => void
    onQuickEdit: (task: Task) => void
    onMoveToColumn: (task: Task, columnId: string) => void
    /** Solo con orden manual. Sin función, la opción aparece deshabilitada. */
    reorder?: { up?: () => void; down?: () => void }
    onPriorityChange: (task: Task, priority: Priority) => void
    onDuplicate: (task: Task) => void
    onSendForReview?: (task: Task) => void
    onDelete: (task: Task) => void
}

const EDGE = 8
const ITEM =
    "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] text-sys-soft outline-none transition-colors hover:bg-sys-line/60 hover:text-sys-strong focus-visible:bg-sys-line/60 disabled:cursor-not-allowed disabled:opacity-35 [@media(pointer:coarse)]:py-2.5"
const ICON = "h-3.5 w-3.5 shrink-0 text-sys-dim"

export function TaskContextMenu({
    task,
    anchor,
    columns,
    onClose,
    onOpen,
    onQuickEdit,
    onMoveToColumn,
    reorder,
    onPriorityChange,
    onDuplicate,
    onSendForReview,
    onDelete,
}: TaskContextMenuProps) {
    const { toast } = useToast()
    const menuRef = useRef<HTMLDivElement>(null)
    const [page, setPage] = useState<"main" | "columns">("main")
    const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

    const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || [])

    // Medir antes de pintar: el menú nunca queda cortado por el borde de la pantalla.
    useLayoutEffect(() => {
        const menu = menuRef.current
        if (!menu) return
        const { width, height } = menu.getBoundingClientRect()
        setPosition({
            left: Math.max(EDGE, Math.min(anchor.x, window.innerWidth - width - EDGE)),
            top: Math.max(EDGE, Math.min(anchor.y, window.innerHeight - height - EDGE)),
        })
    }, [anchor, page])

    // Recién con posición deja de estar oculto: antes no puede recibir el foco.
    const isPlaced = position !== null
    useEffect(() => {
        if (isPlaced) items()[0]?.focus({ preventScroll: true })
    }, [page, isPlaced])

    useEffect(() => {
        const closeOutside = (event: Event) => {
            if (!menuRef.current?.contains(event.target as Node)) onClose()
        }
        document.addEventListener("pointerdown", closeOutside, true)
        document.addEventListener("scroll", closeOutside, true)
        window.addEventListener("resize", onClose)
        return () => {
            document.removeEventListener("pointerdown", closeOutside, true)
            document.removeEventListener("scroll", closeOutside, true)
            window.removeEventListener("resize", onClose)
        }
    }, [onClose])

    const closeAndRestoreFocus = () => {
        onClose()
        anchor.trigger?.focus({ preventScroll: true })
    }

    const run = (action: () => void) => () => {
        closeAndRestoreFocus()
        action()
    }

    const handleKeyDown = (event: React.KeyboardEvent) => {
        event.stopPropagation()
        if (event.key === "Escape") {
            event.preventDefault()
            if (page === "columns") setPage("main")
            else closeAndRestoreFocus()
            return
        }
        if (event.key === "Tab") {
            event.preventDefault()
            closeAndRestoreFocus()
            return
        }
        const list = items()
        const current = list.indexOf(document.activeElement as HTMLButtonElement)
        const target = event.key === "ArrowDown" ? (current + 1) % list.length
            : event.key === "ArrowUp" ? (current - 1 + list.length) % list.length
                : event.key === "Home" ? 0
                    : event.key === "End" ? list.length - 1
                        : null
        if (target === null) return
        event.preventDefault()
        list[target]?.focus()
    }

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(`${window.location.origin}/sistema?taskId=${task.id}`)
            toast({ title: "Enlace copiado", variant: "success" })
        } catch {
            toast({ title: "No se pudo copiar el enlace", description: "El navegador bloqueó el portapapeles.", variant: "error" })
        }
    }

    return createPortal(
        <div
            ref={menuRef}
            role="menu"
            aria-label={`Acciones de ${task.titulo}`}
            onKeyDown={handleKeyDown}
            onContextMenu={(event) => event.preventDefault()}
            className="fixed z-50 max-h-[calc(100dvh-16px)] w-60 overflow-y-auto rounded-lg border border-sys-line bg-sys-panel p-1 text-sys-strong shadow-[0_8px_24px_rgb(0_0_0/0.28)]"
            style={position ?? { left: 0, top: 0, visibility: "hidden" }}
        >
            {page === "columns" ? (
                <>
                    <button type="button" role="menuitem" className={cn(ITEM, "text-sys-dim")} onClick={() => setPage("main")}>
                        <ChevronLeft className={ICON} />
                        Mover a columna
                    </button>
                    <div className="my-1 h-px bg-sys-line" />
                    {columns.map((column) => {
                        const isCurrent = column.id === task.column_id
                        return (
                            <button
                                key={column.id}
                                type="button"
                                role="menuitem"
                                disabled={isCurrent}
                                className={ITEM}
                                onClick={run(() => onMoveToColumn(task, column.id))}
                            >
                                <span className="min-w-0 flex-1 truncate">{columnLabel(column.nombre)}</span>
                                {isCurrent && <Check className="h-4 w-4 shrink-0" aria-label="Columna actual" />}
                            </button>
                        )
                    })}
                </>
            ) : (
                <>
                    <button type="button" role="menuitem" className={ITEM} onClick={run(() => onOpen(task))}>
                        <Maximize2 className={ICON} />
                        Abrir tarea
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className={ITEM}
                        onClick={() => {
                            // El foco pasa al formulario, no vuelve al botón.
                            onClose()
                            onQuickEdit(task)
                        }}
                    >
                        <Edit3 className={ICON} />
                        Edición rápida
                    </button>

                    <div className="my-1 h-px bg-sys-line" />

                    <button type="button" role="menuitem" aria-haspopup="menu" className={ITEM} onClick={() => setPage("columns")}>
                        <Columns3 className={ICON} />
                        <span className="flex-1">Mover a columna</span>
                        <ChevronRight className={ICON} />
                    </button>
                    {reorder && (
                        <>
                            <button type="button" role="menuitem" className={ITEM} disabled={!reorder.up} onClick={reorder.up && run(reorder.up)}>
                                <ArrowUp className={ICON} />
                                Subir
                            </button>
                            <button type="button" role="menuitem" className={ITEM} disabled={!reorder.down} onClick={reorder.down && run(reorder.down)}>
                                <ArrowDown className={ICON} />
                                Bajar
                            </button>
                        </>
                    )}

                    <div className="px-2 py-1.5">
                        <div className="mb-1 text-[11px] font-medium text-sys-dim">Prioridad</div>
                        <div className="flex gap-1">
                            {(["P1", "P2", "P3", "P4"] as Priority[]).map((priority) => (
                                <button
                                    key={priority}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={task.priority === priority}
                                    aria-label={`Prioridad ${PRIORITY_LABELS[priority]}`}
                                    title={PRIORITY_LABELS[priority]}
                                    onClick={run(() => onPriorityChange(task, priority))}
                                    className={cn(
                                        "flex h-7 w-7 items-center justify-center rounded outline-none hover:bg-sys-line/60 focus-visible:bg-sys-line/60 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10",
                                        task.priority === priority && "bg-sys-line ring-1 ring-sys-dim/40"
                                    )}
                                >
                                    <Flag className="h-3.5 w-3.5" style={{ color: PRIORITY_COLORS[priority] }} />
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="my-1 h-px bg-sys-line" />

                    <button type="button" role="menuitem" className={ITEM} onClick={run(() => onDuplicate(task))}>
                        <Copy className={ICON} />
                        Duplicar
                    </button>
                    <button type="button" role="menuitem" className={ITEM} onClick={run(() => { void copyLink() })}>
                        <Link2 className={ICON} />
                        Copiar enlace
                    </button>
                    {onSendForReview && (
                        <button type="button" role="menuitem" className={ITEM} onClick={run(() => onSendForReview(task))}>
                            <CornerUpRight className={ICON} />
                            Enviar a revisión
                        </button>
                    )}

                    <div className="my-1 h-px bg-sys-line" />

                    <button
                        type="button"
                        role="menuitem"
                        className={cn(ITEM, "text-sys-danger hover:text-sys-danger")}
                        onClick={run(() => onDelete(task))}
                    >
                        <Trash2 className="h-4 w-4 shrink-0" />
                        Eliminar
                    </button>
                </>
            )}
        </div>,
        document.body
    )
}
