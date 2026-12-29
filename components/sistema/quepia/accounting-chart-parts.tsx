"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { IconButton } from "@/components/sistema/ui"
import { currentAccountingYear } from "@/lib/sistema/hooks/useAccounting"
import { cn } from "@/lib/sistema/utils"

const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]

/** Cambia de año sin pasar del actual. */
export function YearStepper({ year, onChange }: { year: number; onChange: (year: number) => void }) {
    return (
        <div className="flex items-center">
            <IconButton label="Año anterior" onClick={() => onChange(year - 1)}><ChevronLeft className="h-4 w-4" /></IconButton>
            <span className="min-w-12 text-center text-[13px] font-medium tabular-nums text-sys-strong">{year}</span>
            <IconButton label="Año siguiente" onClick={() => onChange(year + 1)} disabled={year >= currentAccountingYear()}>
                <ChevronRight className="h-4 w-4" />
            </IconButton>
        </div>
    )
}

/** Tope redondo del eje, para que las marcas caigan en números legibles. */
function axisTicks(max: number): number[] {
    if (max <= 0) return [0]
    const rough = max / 4
    const base = 10 ** Math.floor(Math.log10(rough))
    const step = [1, 2, 2.5, 5, 10].map((n) => n * base).find((n) => n >= rough) ?? rough
    return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

const compact = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 })

export interface BarSeries {
    label: string
    /** La serie principal va en acento; las demás, en neutro. */
    main?: boolean
    /** Doce valores, de enero a diciembre. */
    values: number[]
}

/** Barras por mes con eje, leyenda (si hay más de una serie) y detalle al pasar o enfocar. */
export function MonthlyBars({ series, currentMonth, format }: {
    series: BarSeries[]
    /** Mes en curso (1 a 12) si el año mostrado es el actual: los siguientes van atenuados. */
    currentMonth?: number
    format: (value: number) => string
}) {
    const [active, setActive] = useState<number | null>(null)
    const max = Math.max(0, ...series.flatMap((item) => item.values))
    const ticks = axisTicks(max)
    const top = ticks[ticks.length - 1] || 1
    const color = (item: BarSeries) => (item.main ? "bg-sys-accent" : "bg-sys-dim")

    return (
        <div>
            {series.length > 1 && (
                <ul className="mb-4 flex gap-5 text-[12px] text-sys-soft">
                    {series.map((item) => (
                        <li key={item.label} className="flex items-center gap-2">
                            <span className={cn("h-2 w-2 rounded-sm", color(item))} aria-hidden /> {item.label}
                        </li>
                    ))}
                </ul>
            )}
            <div className="flex gap-2 sm:gap-3">
                <div className="relative h-52 w-11 shrink-0 text-right text-[11px] tabular-nums text-sys-dim sm:w-14" aria-hidden>
                    {ticks.map((tick) => (
                        <span key={tick} className="absolute right-0 translate-y-1/2 whitespace-nowrap leading-none" style={{ bottom: `${(tick / top) * 100}%` }}>
                            {compact.format(tick)}
                        </span>
                    ))}
                </div>
                <div className="relative min-w-0 flex-1">
                    <div className="absolute inset-x-0 top-0 h-52" aria-hidden>
                        {ticks.map((tick) => (
                            <span key={tick} className="absolute inset-x-0 h-px bg-sys-line" style={{ bottom: `${(tick / top) * 100}%` }} />
                        ))}
                    </div>
                    <div className="relative flex" onPointerLeave={() => setActive(null)}>
                        {MONTHS.map((month, index) => (
                            <div
                                key={month}
                                role="img"
                                tabIndex={0}
                                aria-label={`${month}: ${series.map((item) => `${item.label} ${format(item.values[index] || 0)}`).join(", ")}`}
                                onPointerEnter={() => setActive(index)}
                                onFocus={() => setActive(index)}
                                onBlur={() => setActive(null)}
                                className={cn("relative min-w-0 flex-1 rounded-sm focus-visible:!outline-offset-[-2px]", active === index && "bg-sys-line/40")}
                            >
                                <div className={cn("flex h-52 items-end justify-center gap-0.5 px-0.5", currentMonth && index + 1 > currentMonth && "opacity-40")}>
                                    {series.map((item) => {
                                        const value = item.values[index] || 0
                                        return (
                                            <span
                                                key={item.label}
                                                className={cn("w-full max-w-5 rounded-t-sm", color(item))}
                                                style={{ height: `${(value / top) * 100}%`, minHeight: value > 0 ? 2 : 0 }}
                                            />
                                        )
                                    })}
                                </div>
                                <span className={cn("block pt-2 text-center text-[11px]", currentMonth === index + 1 ? "font-semibold text-sys-strong" : "text-sys-dim")}>
                                    <span className="sm:hidden">{month[0]}</span><span className="hidden sm:inline">{month}</span>
                                </span>
                                {active === index && (
                                    <div
                                        className={cn(
                                            "pointer-events-none absolute top-0 z-10 rounded-md border border-sys-line bg-sys-panel px-3 py-2 text-[12px]",
                                            index < 6 ? "left-full ml-1" : "right-full mr-1",
                                        )}
                                    >
                                        <p className="mb-1 font-medium text-sys-strong">{month}</p>
                                        {series.map((item) => (
                                            <p key={item.label} className="flex items-center gap-2 whitespace-nowrap text-sys-soft">
                                                <span className={cn("h-2 w-2 rounded-sm", color(item))} />
                                                <span className="mr-3">{item.label}</span>
                                                <span className="ml-auto tabular-nums text-sys-strong">{format(item.values[index] || 0)}</span>
                                            </p>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    )
}

export interface ShareItem {
    id: string
    label: string
    /** Color propio del dato (categoría, cuenta). */
    color?: string
    note?: string
    /** Importe ya formateado. */
    value: React.ReactNode
    percentage: number
}

/** Reparto de un total: nombre, importe y una barra fina con el porcentaje. */
export function ShareList({ items, limit = 8, empty }: { items: ShareItem[]; limit?: number; empty: string }) {
    const [all, setAll] = useState(false)
    if (items.length === 0) return <p className="py-6 text-[13px] text-sys-dim">{empty}</p>
    return (
        <>
            <ul className="space-y-3">
                {(all ? items : items.slice(0, limit)).map((item) => (
                    <li key={item.id}>
                        <div className="flex items-baseline gap-2 text-[13px]">
                            {item.color && <span className="h-2 w-2 shrink-0 self-center rounded-full" style={{ backgroundColor: item.color }} aria-hidden />}
                            <span className="truncate text-sys-soft" title={item.label}>{item.label}</span>
                            {item.note && <span className="shrink-0 text-[12px] text-sys-dim">{item.note}</span>}
                            <span className="ml-auto shrink-0 pl-2 tabular-nums text-sys-strong">{item.value}</span>
                            <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-sys-dim">{Math.round(item.percentage)}%</span>
                        </div>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sys-line">
                            <div className="h-full rounded-full bg-sys-dim" style={{ width: `${Math.max(0, Math.min(100, item.percentage))}%` }} />
                        </div>
                    </li>
                ))}
            </ul>
            {items.length > limit && (
                <button type="button" onClick={() => setAll(!all)} className="mt-3 text-[12px] text-sys-dim hover:text-sys-strong [@media(pointer:coarse)]:min-h-10">
                    {all ? "Ver menos" : `Ver los ${items.length}`}
                </button>
            )}
        </>
    )
}
