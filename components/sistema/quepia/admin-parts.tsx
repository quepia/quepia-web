"use client"

/** Piezas que comparten las pantallas de administración. */
import React from "react"
import { MoreHorizontal, Search, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { BoardPopover } from "./board-popover"

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

/** Búsqueda sin distinguir tildes ni mayúsculas. */
export const matches = (query: string, ...values: (string | null | undefined)[]) =>
    values.some((value) => normalize(value || "").includes(normalize(query.trim())))

export function SearchField({ value, onChange, label, className }: {
    value: string
    onChange: (value: string) => void
    label: string
    className?: string
}) {
    return (
        <div className={cn("flex h-8 w-full items-center gap-2 rounded-md bg-sys-column px-2.5 text-sys-dim transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgb(var(--sys-accent)/0.7)] sm:w-64 [@media(pointer:coarse)]:h-10", className)}>
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <input
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key !== "Escape" || !value) return
                    event.preventDefault()
                    onChange("")
                }}
                placeholder={label}
                aria-label={label}
                className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-sys-strong placeholder:text-sys-dim focus:!outline-none"
            />
            {value && (
                <button type="button" onClick={() => onChange("")} aria-label="Borrar la búsqueda" className="shrink-0 hover:text-sys-strong">
                    <X className="h-3.5 w-3.5" />
                </button>
            )}
        </div>
    )
}

/** «16 trabajos», o «3 de 16» cuando hay una búsqueda. */
export const Count = ({ shown, total, unit, searching }: { shown: number; total: number; unit: string; searching: boolean }) => (
    <span className="shrink-0 text-[12px] tabular-nums text-sys-dim">{searching ? `${shown} de ${total}` : `${total} ${unit}`}</span>
)

/** Acciones ocasionales de una fila. */
export function RowMenu({ label, children }: { label: string; children: (close: () => void) => React.ReactNode }) {
    return (
        <BoardPopover label={label} align="right" trigger={<MoreHorizontal className="h-4 w-4" />} triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10">
            {children}
        </BoardPopover>
    )
}

export const TABLE = "w-full text-left text-[13px] text-sys-soft"
export const TH = "whitespace-nowrap px-3 py-2.5 text-[12px] font-normal text-sys-dim"
export const TD = "px-3 py-2 align-middle"
export const TR = "border-t border-sys-line transition-colors hover:bg-sys-hover"
/** Celda principal: ocupa lo que sobra y recorta el texto largo. */
export const MAIN = "w-full max-w-0"
/** Título de fila que abre la edición. */
export const ROW_TITLE = "block max-w-full truncate text-left font-medium text-sys-strong hover:underline [@media(pointer:coarse)]:py-1.5"

export const CHECKBOX = "h-4 w-4 shrink-0 cursor-pointer accent-[rgb(var(--sys-accent))]"
