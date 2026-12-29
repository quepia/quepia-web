"use client"

/**
 * Piezas compartidas de /sistema. Toda pantalla interna se arma con esto.
 * Colores: tokens `sys-*` de globals.css (Manual de marca V2). Guía: docs/sistema-diseno.md
 */
import React from "react"
import { Loader2, X } from "lucide-react"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { cn } from "@/lib/sistema/utils"

const TOUCH = "[@media(pointer:coarse)]:min-h-10"

const BUTTON = {
    /** Uno solo por pantalla o ventana: la acción principal. */
    primary: "bg-sys-accent font-medium text-sys-on hover:opacity-90",
    secondary: "border border-sys-line text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong",
    ghost: "text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong",
    danger: "border border-sys-line text-sys-danger hover:bg-sys-danger/10",
}

export function Button({ variant = "secondary", loading, className, children, disabled, type = "button", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: keyof typeof BUTTON
    loading?: boolean
}) {
    return (
        <button
            type={type}
            disabled={disabled || loading}
            className={cn(
                "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] transition-[background-color,color,opacity] disabled:cursor-not-allowed disabled:opacity-40",
                TOUCH, BUTTON[variant], className,
            )}
            {...props}
        >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {children}
        </button>
    )
}

/** Botón de solo ícono. `label` es obligatorio: se lee y se ve al pasar el mouse. */
export function IconButton({ label, className, type = "button", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
    return (
        <button
            type={type}
            title={label}
            aria-label={label}
            className={cn(
                "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10",
                className,
            )}
            {...props}
        />
    )
}

/** Clases para input, select y textarea. */
export const INPUT =
    "w-full rounded-md border border-sys-line bg-sys-column px-3 py-1.5 text-[13px] text-sys-strong outline-none transition-colors placeholder:text-sys-dim focus:border-sys-accent disabled:opacity-50 [@media(pointer:coarse)]:py-2.5"

export function Field({ label, hint, error, className, children }: {
    label: React.ReactNode
    hint?: React.ReactNode
    error?: React.ReactNode
    className?: string
    children: React.ReactNode
}) {
    return (
        <label className={cn("block", className)}>
            <span className="mb-1.5 block text-[12px] text-sys-dim">{label}</span>
            {children}
            {error ? <span className="mt-1 block text-[12px] text-sys-danger">{error}</span>
                : hint ? <span className="mt-1 block text-[12px] text-sys-dim">{hint}</span> : null}
        </label>
    )
}

/** Contenedor de una pantalla: ancho, aire y scroll iguales en todas. */
export function Page({ className, wide, children }: { className?: string; wide?: boolean; children: React.ReactNode }) {
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className={cn("mx-auto w-full px-4 py-5 sm:px-6 sm:py-6", wide ? "max-w-none" : "max-w-6xl", className)}>{children}</div>
        </div>
    )
}

export function PageHeader({ title, description, actions, className }: {
    title: React.ReactNode
    description?: React.ReactNode
    actions?: React.ReactNode
    className?: string
}) {
    return (
        <header className={cn("mb-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3", className)}>
            <div className="min-w-0">
                <h1 className="text-xl font-semibold text-sys-strong">{title}</h1>
                {description && <p className="mt-1 max-w-[65ch] text-[13px] text-sys-dim">{description}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
    )
}

/** Parte de una pantalla. Se separa con aire y una línea, sin caja. */
export function Section({ title, count, actions, first, className, children }: {
    title?: React.ReactNode
    count?: React.ReactNode
    actions?: React.ReactNode
    /** La primera no lleva línea arriba. */
    first?: boolean
    className?: string
    children: React.ReactNode
}) {
    return (
        <section className={cn(first ? "pb-6" : "border-t border-sys-line py-6", className)}>
            {(title || actions) && (
                <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
                    <h2 className="flex items-baseline gap-2 text-[13px] font-semibold text-sys-strong">
                        {title}
                        {count !== undefined && <span className="font-normal tabular-nums text-sys-dim">{count}</span>}
                    </h2>
                    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                </div>
            )}
            {children}
        </section>
    )
}

/** Superficie para agrupar una lista o una tabla. No se anida. */
export const SURFACE = "rounded-lg bg-sys-column"
/** Fila de lista dentro de una superficie. */
export const ROW = "flex min-h-11 items-center gap-3 px-3 py-2 text-[13px] text-sys-soft transition-colors hover:bg-sys-hover"

const TONES = { default: "text-sys-strong", danger: "text-sys-danger", warn: "text-sys-warn", ok: "text-sys-ok", dim: "text-sys-dim" }
export type Tone = keyof typeof TONES

/** Cifras de resumen en una sola franja. El color va en el número y solo si pide acción. */
export function Stats({ items, className }: {
    items: { label: string; value: React.ReactNode; tone?: Tone; hint?: React.ReactNode; onClick?: () => void }[]
    className?: string
}) {
    return (
        <dl className={cn("grid gap-px overflow-hidden rounded-lg bg-sys-column [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]", className)}>
            {items.map(({ label, value, tone = "default", hint, onClick }) => (
                <div key={label} className={cn("relative bg-sys-column px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sys-line))]", onClick && "transition-colors hover:bg-sys-hover")}>
                    <dt className="text-[12px] text-sys-dim">
                        {onClick ? <button type="button" onClick={onClick} className="after:absolute after:inset-0">{label}</button> : label}
                    </dt>
                    <dd className={cn("mt-1 text-lg font-semibold tabular-nums", TONES[tone])}>{value}</dd>
                    {hint && <dd className="text-[12px] text-sys-dim">{hint}</dd>}
                </div>
            ))}
        </dl>
    )
}

/** Estado en texto de color, sin pastilla. */
export const Status = ({ tone = "dim", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) => (
    <span className={cn("whitespace-nowrap text-[12px] font-medium", TONES[tone], className)}>{children}</span>
)

export function EmptyState({ title, description, action, className }: {
    title: React.ReactNode
    description?: React.ReactNode
    action?: React.ReactNode
    className?: string
}) {
    return (
        <div className={cn("px-4 py-10 text-center", className)}>
            <p className="text-[13px] font-medium text-sys-soft">{title}</p>
            {description && <p className="mx-auto mt-1 max-w-[50ch] text-[13px] text-sys-dim">{description}</p>}
            {action && <div className="mt-4 flex justify-center">{action}</div>}
        </div>
    )
}

export const Loading = ({ label = "Cargando", className }: { label?: string; className?: string }) => (
    <div role="status" className={cn("flex items-center justify-center gap-2 py-10 text-[13px] text-sys-dim", className)}>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}…
    </div>
)

/** Pestañas de una pantalla (texto con línea debajo, como las del proyecto). */
export function TabBar<T extends string>({ items, value, onChange, label, className }: {
    items: { id: T; label: React.ReactNode; count?: number }[]
    value: T
    onChange: (id: T) => void
    label: string
    className?: string
}) {
    return (
        <div role="group" aria-label={label} className={cn("flex gap-5 overflow-x-auto border-b border-sys-line [scrollbar-width:none]", className)}>
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    aria-pressed={value === item.id}
                    onClick={() => onChange(item.id)}
                    className={cn(
                        "-mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 text-[13px] transition-colors focus-visible:!outline-offset-[-2px]",
                        value === item.id ? "border-sys-strong font-medium text-sys-strong" : "border-transparent text-sys-dim hover:text-sys-strong",
                    )}
                >
                    {item.label}
                    {item.count !== undefined && <span className="font-normal tabular-nums text-sys-dim">{item.count}</span>}
                </button>
            ))}
        </div>
    )
}

/** Selector compacto entre 2 a 4 opciones (mes/semana, ingresos/egresos). */
export function Segmented<T extends string>({ items, value, onChange, label, className }: {
    items: { id: T; label: React.ReactNode }[]
    value: T
    onChange: (id: T) => void
    label: string
    className?: string
}) {
    return (
        <div role="group" aria-label={label} className={cn("inline-flex rounded-md bg-sys-column p-0.5", className)}>
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    aria-pressed={value === item.id}
                    onClick={() => onChange(item.id)}
                    className={cn("h-7 rounded px-2.5 text-[13px] transition-colors [@media(pointer:coarse)]:h-9", value === item.id ? "bg-sys-line text-sys-strong" : "text-sys-dim hover:text-sys-strong")}
                >
                    {item.label}
                </button>
            ))}
        </div>
    )
}

const WIDTHS = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-3xl", xl: "sm:max-w-5xl" }

/** Ventana. Escape y tocar afuera cierran; el foco queda adentro. */
export function Modal({ open = true, title, description, size = "md", footer, onClose, className, children }: {
    open?: boolean
    title: React.ReactNode
    description?: React.ReactNode
    size?: keyof typeof WIDTHS
    footer?: React.ReactNode
    onClose: () => void
    className?: string
    children: React.ReactNode
}) {
    const ref = useDialog<HTMLDivElement>(open, onClose)
    const titleId = React.useId()
    if (!open) return null
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5">
            <div className="absolute inset-0 bg-black/60" onClick={onClose} />
            <div
                ref={ref}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className={cn("relative flex max-h-[100svh] w-full flex-col overflow-hidden rounded-t-lg border border-sys-line bg-sys-panel sm:max-h-[90vh] sm:rounded-lg sm:shadow-2xl", WIDTHS[size], className)}
            >
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-sys-line py-3 pl-5 pr-3">
                    <div className="min-w-0 pt-1">
                        <h2 id={titleId} className="text-[15px] font-semibold text-sys-strong">{title}</h2>
                        {description && <p className="mt-0.5 text-[13px] text-sys-dim">{description}</p>}
                    </div>
                    <IconButton label="Cerrar" onClick={onClose}><X className="h-4 w-4" /></IconButton>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
                {footer && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-sys-line px-5 py-3">{footer}</div>}
            </div>
        </div>
    )
}
