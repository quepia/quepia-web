"use client"

import React, { useEffect, useRef, useState } from "react"
import { Check } from "lucide-react"
import { cn } from "@/lib/sistema/utils"

export const BOARD_BUTTON =
    "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-card hover:text-sys-strong disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-10"

export const BOARD_PANEL = "rounded-lg border border-sys-line bg-sys-panel p-1 shadow-[0_8px_24px_rgb(0_0_0/0.28)]"

/** Botón con un panel debajo. Se cierra con Escape, al tocar afuera o desde el contenido. */
export function BoardPopover({ label, trigger, triggerClassName, align = "left", children }: {
    label: string
    trigger: React.ReactNode
    triggerClassName?: string
    align?: "left" | "right"
    children: (close: () => void) => React.ReactNode
}) {
    const [open, setOpen] = useState(false)
    const rootRef = useRef<HTMLDivElement>(null)
    const buttonRef = useRef<HTMLButtonElement>(null)
    const close = () => setOpen(false)

    useEffect(() => {
        if (!open) return
        const closeOutside = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
        }
        document.addEventListener("pointerdown", closeOutside, true)
        return () => document.removeEventListener("pointerdown", closeOutside, true)
    }, [open])

    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (!open) return
        if (event.key === "Escape") {
            event.stopPropagation()
            close()
            buttonRef.current?.focus()
            return
        }
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
        if (!step) return
        event.preventDefault()
        const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[data-panel] button:not(:disabled)") || [])
        const current = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(current + step + items.length) % items.length]?.focus()
    }

    return (
        <div ref={rootRef} className="relative shrink-0" onKeyDown={handleKeyDown}>
            <button
                ref={buttonRef}
                type="button"
                aria-label={label}
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className={cn(BOARD_BUTTON, open && "bg-sys-card text-sys-strong", triggerClassName)}
            >
                {trigger}
            </button>
            {open && (
                <div
                    data-panel
                    className={cn(BOARD_PANEL, "absolute top-full z-30 mt-1 max-h-[70vh] w-60 overflow-y-auto", align === "right" ? "right-0" : "right-0 sm:left-0 sm:right-auto")}
                >
                    {children(close)}
                </div>
            )}
        </div>
    )
}

export const PanelTitle = ({ children }: { children: React.ReactNode }) => (
    <p className="px-2 pb-1 pt-2 text-[11px] font-medium text-sys-dim">{children}</p>
)

export const PanelDivider = () => <div className="my-1 h-px bg-sys-line" />

export function PanelItem({ checked, count, danger, className, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    /** Con valor, la opción se puede marcar. */
    checked?: boolean
    count?: number
    danger?: boolean
}) {
    return (
        <button
            type="button"
            aria-pressed={checked}
            className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-sys-soft transition-colors hover:bg-sys-line/60 hover:text-sys-strong disabled:cursor-not-allowed disabled:opacity-40 focus-visible:!outline-offset-[-2px] [@media(pointer:coarse)]:py-2.5",
                danger && "text-sys-danger hover:text-sys-danger",
                className,
            )}
            {...props}
        >
            <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
            {count !== undefined && <span className="tabular-nums text-sys-dim">{count}</span>}
            {checked !== undefined && <Check className={cn("h-3.5 w-3.5 shrink-0 text-sys-accent", !checked && "invisible")} aria-hidden />}
        </button>
    )
}
