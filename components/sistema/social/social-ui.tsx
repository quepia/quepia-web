"use client"

/** Piezas de datos de los módulos de redes. La base visual es components/sistema/ui.tsx. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/sistema/utils"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import { Button, EmptyState, INPUT, Loading, Section, Stats, Status, SURFACE, type Tone } from "../ui"
import { formatValue, type SocialApiError } from "./social-api"

export { Button, Loading }

/** Parte de una pantalla con explicación opcional debajo del título. */
export function Panel({ title, description, actions, count, first, children, className }: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  count?: ReactNode
  first?: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <Section title={title} count={count} actions={actions} first={first} className={cn("min-w-0", className)}>
      {description && <p className="-mt-2 mb-3 max-w-[80ch] text-[12px] text-sys-dim">{description}</p>}
      {children}
    </Section>
  )
}

/** Aviso en una línea: el color va en el texto, sin fondo. */
export function Notice({ tone = "default", action, className, children }: { tone?: "default" | "warn" | "danger"; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-sys-line px-3 py-2 text-[13px]",
        tone === "danger" ? "text-sys-danger" : tone === "warn" ? "text-sys-warn" : "text-sys-soft",
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-52 break-words">{children}</div>
      {action}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }: { error: SocialApiError | Error | null; onRetry?: () => void; className?: string }) {
  if (!error) return null
  if ("code" in error && error.code === "setup_required") {
    return (
      <Notice tone="warn" className={className} action={onRetry && <Button onClick={onRetry}>Comprobar de nuevo</Button>}>
        <h2 className="font-medium">Gestión social: configuración pendiente</h2>
        <p className="mt-0.5 text-sys-soft">Falta completar la instalación del módulo en este entorno. Las funciones sociales estarán disponibles cuando termine la configuración.</p>
      </Notice>
    )
  }
  const forbidden = "status" in error && (error.status === 403 || error.status === 401)
  return (
    <Notice tone="danger" className={className} action={onRetry && !forbidden && <Button onClick={onRetry}>Reintentar</Button>}>
      <p>{forbidden ? "Este módulo es exclusivo de administradores globales activos de Quepia." : friendlyZernioError(error.message)}</p>
      {"code" in error && error.code && !forbidden && <p className="text-[12px] text-sys-dim">Código: {String(error.code)}</p>}
    </Notice>
  )
}

export const Empty = ({ children, hint }: { children: ReactNode; hint?: ReactNode }) => <EmptyState title={children} description={hint} className={SURFACE} />

const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  partial: { label: "Cobertura parcial", tone: "warn" },
  no_data: { label: "Sin datos", tone: "dim" },
  not_supported: { label: "No soportado", tone: "dim" },
  unverified: { label: "Sin validar", tone: "warn" },
  pending: { label: "Pendiente", tone: "warn" },
  alias: { label: "Duplica otra métrica (no se suma)", tone: "dim" },
}

export function StatusTag({ status }: { status?: string | null }) {
  if (!status || status === "valid") return null
  const meta = STATUS_META[status] ?? { label: status, tone: "dim" as const }
  return <Status tone={meta.tone} className="whitespace-normal font-normal">{meta.label}</Status>
}

type Delta = { absolute?: number | null; percent?: number | null; reason?: string | null }
export type Metric = {
  label: string
  value: unknown
  unit?: string
  status?: string | null
  tone?: Tone
  /** Cómo se calcula. Se lee en «Cómo se calculan» debajo de la franja. */
  definition?: string
  /** Dato corto a la vista, debajo del número. */
  note?: ReactNode
  delta?: Delta | null
}

/** Cifras de resumen con su comparación; las definiciones quedan en un desplegable. */
export function Metrics({ items, columns = 4, className }: { items: Metric[]; columns?: 2 | 3 | 4 | 5 | 6; className?: string }) {
  const definitions = items.filter((item) => item.definition)
  const grid = {
    2: "",
    3: "sm:![grid-template-columns:repeat(3,minmax(0,1fr))]",
    4: "sm:![grid-template-columns:repeat(4,minmax(0,1fr))]",
    5: "sm:![grid-template-columns:repeat(3,minmax(0,1fr))] lg:![grid-template-columns:repeat(5,minmax(0,1fr))]",
    6: "sm:![grid-template-columns:repeat(3,minmax(0,1fr))] xl:![grid-template-columns:repeat(6,minmax(0,1fr))]",
  }[columns]
  return (
    <div className={className}>
      <Stats
        className={cn("![grid-template-columns:repeat(2,minmax(0,1fr))]", grid, items.length % 2 === 1 && "[&>:last-child]:col-span-2 sm:[&>:last-child]:col-span-1")}
        items={items.map(({ label, value, unit, status, tone, note, delta }) => ({
          label,
          tone,
          value: status === "not_supported" || status === "unverified" || status === "no_data" ? "—" : formatValue(value, unit),
          hint: status || delta || note ? (
            <span className="flex flex-col">
              {delta && <DeltaText delta={delta} unit={unit} />}
              {note}
              <StatusTag status={status} />
            </span>
          ) : undefined,
        }))}
      />
      {definitions.length > 0 && (
        <details className="mt-2 text-[12px] text-sys-dim">
          <summary className="w-fit cursor-pointer py-1 hover:text-sys-strong">Cómo se calculan</summary>
          <dl className="mt-1 max-w-[80ch] space-y-1">
            {definitions.map((item) => <div key={item.label}><dt className="inline text-sys-soft">{item.label}: </dt><dd className="inline">{item.definition}</dd></div>)}
          </dl>
        </details>
      )}
    </div>
  )
}

export function DeltaText({ delta, unit }: { delta: Delta; unit?: string }) {
  if (delta.absolute === null || delta.absolute === undefined) return <span className="text-[12px] text-sys-dim">Sin comparación</span>
  const sign = delta.absolute > 0 ? "+" : ""
  return (
    <span className="text-[12px] tabular-nums text-sys-dim">
      {sign}{unit === "ratio" ? `${(Number(delta.absolute) * 100).toLocaleString("es-AR", { maximumFractionDigits: 2 })} p.p.` : formatValue(delta.absolute, unit)}{" "}
      {delta.percent !== null && delta.percent !== undefined
        ? `(${sign}${Number(delta.percent).toLocaleString("es-AR")}%)`
        : `(% no disponible${delta.reason === "denominador_cero" ? ": base 0" : ""})`}
    </span>
  )
}

/** `inline`: sin etiqueta a la vista (barras de filtros, donde la opción ya dice qué es). */
export function Select({ label, value, onChange, options, inline, className }: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
  inline?: boolean
  className?: string
}) {
  const select = (
    <select
      aria-label={inline ? label : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(INPUT, "h-8 truncate py-0 pl-2.5 pr-1 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:py-0", inline && "sm:w-auto sm:max-w-52", inline && className)}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )
  if (inline) return select
  return <label className={cn("block min-w-0", className)}><span className="mb-1.5 block text-[12px] text-sys-dim">{label}</span>{select}</label>
}

export const Checkbox = ({ className, children, ...props }: React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className={cn("flex min-h-8 cursor-pointer items-center gap-2 text-[13px] text-sys-soft has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 [@media(pointer:coarse)]:min-h-10", className)}>
    <input type="checkbox" className="h-4 w-4 shrink-0 accent-[rgb(var(--sys-accent))]" {...props} /> {children}
  </label>
)

/** Tabla en una superficie; si no entra, se desplaza adentro. */
export function DataTable({ label, minWidth, head, children }: {
  label: string
  minWidth: number
  head: Array<{ label: string; right?: boolean; title?: string }>
  children: ReactNode
}) {
  return (
    <div className={cn(SURFACE, "overflow-x-auto")} role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-[13px] text-sys-soft [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-2.5" style={{ minWidth }}>
        <thead>
          <tr className="text-left text-[12px] text-sys-dim">
            {head.map((column) => <th key={column.label} scope="col" title={column.title} className={cn("font-normal", column.right && "text-right")}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody className="[&>tr:hover]:bg-sys-hover [&>tr]:border-t [&>tr]:border-sys-line">{children}</tbody>
      </table>
    </div>
  )
}

export function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null
  return <ul className="mt-3 space-y-1 text-[12px] text-sys-warn">{items.map((item) => <li key={item}>{item}</li>)}</ul>
}

/** "2026-12-01" → "1 dic". Lo que no es fecha queda igual. */
export function shortDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value
  return new Date(`${value.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "")
}

/** Límites y marcas redondas para el eje vertical. */
function niceScale(low: number, high: number, unit?: string) {
  const rough = (high - low) / 3 || 1
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max([1, 2, 5, 10].map((factor) => factor * power).find((value) => value >= rough)!, unit ? 0 : 1)
  const min = Math.floor(low / step) * step
  const count = Math.max(1, Math.ceil((high - min) / step - 1e-9))
  return { min, max: min + step * count, ticks: Array.from({ length: count + 1 }, (_, index) => min + step * index) }
}

/** Serie única con crosshair y tooltip; vista de tabla accesible. */
export function LineChart({ points, unit, title }: { points: Array<{ label: string; value: number | null; note?: string }>; unit?: string; title: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const [width, setWidth] = useState(640)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [asTable, points.length])
  const height = 220
  const pad = { top: 12, right: 12, bottom: 26, left: 56 }
  const { min, max, ticks } = useMemo(() => {
    const values = points.flatMap((point) => point.value === null ? [] : [point.value])
    if (!values.length) return { min: 0, max: 1, ticks: [0, 1] }
    return niceScale(Math.min(...values), Math.max(...values), unit)
  }, [points, unit])
  if (points.length === 0) return <Empty>Sin datos para el período.</Empty>
  const x = (index: number) => pad.left + (points.length === 1 ? 0 : (index / (points.length - 1)) * (width - pad.left - pad.right))
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min)) * (height - pad.top - pad.bottom)
  let path = ""
  points.forEach((point, index) => {
    if (point.value === null) return
    const previous = points[index - 1]
    path += `${!previous || previous.value === null ? "M" : "L"}${x(index).toFixed(1)},${y(point.value).toFixed(1)} `
  })
  // Un dato aislado entre huecos no dibuja línea: se marca con un punto.
  const isolated = points.flatMap((point, index) => point.value !== null && (points[index - 1]?.value ?? null) === null && (points[index + 1]?.value ?? null) === null ? [index] : [])
  const labelCount = Math.min(points.length, width < 480 ? 3 : 6)
  const labels = Array.from(new Set(Array.from({ length: labelCount }, (_, index) => Math.round((index / Math.max(1, labelCount - 1)) * (points.length - 1)))))
  const active = hover !== null ? points[hover] : null
  return (
    <figure className="w-full">
      <div className="mb-2 flex items-center justify-between gap-3">
        <figcaption className="text-[12px] text-sys-dim">{title}</figcaption>
        <Button variant="ghost" className="-mr-3" onClick={() => setAsTable((value) => !value)}>{asTable ? "Ver gráfico" : "Ver tabla"}</Button>
      </div>
      {asTable ? (
        <div className={cn(SURFACE, "max-h-64 overflow-auto")}>
          <table className="w-full text-[13px]">
            <tbody>
              {points.map((point) => (
                <tr key={point.label} className="border-b border-sys-line last:border-0">
                  <td className="px-3 py-1.5 text-sys-soft">{point.label}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-sys-strong">{point.value === null ? <span className="text-sys-dim">Sin dato</span> : formatValue(point.value, unit)}</td>
                  {points.some((item) => item.note) && <td className="px-3 py-1.5 text-[12px] text-sys-dim">{point.note}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={box} className="relative w-full">
          <svg viewBox={`0 0 ${width} ${height}`} className="block w-full touch-pan-y" style={{ height }} role="img" aria-label={title}
            onPointerLeave={() => setHover(null)}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              const relative = ((event.clientX - rect.left) / rect.width) * width
              const index = Math.round(((relative - pad.left) / (width - pad.left - pad.right)) * (points.length - 1))
              setHover(Math.max(0, Math.min(points.length - 1, index)))
            }}>
            {ticks.map((value) => (
              <g key={value}>
                <line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="stroke-sys-line" strokeWidth="1" />
                <text x={pad.left - 8} y={y(value) + 4} textAnchor="end" fontSize="11" className="fill-sys-dim tabular-nums">{formatValue(value, unit)}</text>
              </g>
            ))}
            {labels.map((index) => (
              <text key={index} x={x(index)} y={height - 6} fontSize="11" textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"} className="fill-sys-dim">{shortDay(points[index].label)}</text>
            ))}
            <path d={path} fill="none" className="stroke-sys-accent" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {isolated.map((index) => <circle key={index} cx={x(index)} cy={y(points[index].value!)} r="4" className="fill-sys-accent" />)}
            {hover !== null && active && (
              <>
                <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={height - pad.bottom} className="stroke-sys-dim" strokeWidth="1" />
                {active.value !== null && <circle cx={x(hover)} cy={y(active.value)} r="4" className="fill-sys-accent" />}
              </>
            )}
          </svg>
          {active && hover !== null && (
            <div className="pointer-events-none absolute top-1 max-w-56 rounded-md border border-sys-line bg-sys-panel px-2.5 py-1.5 text-[12px]"
              style={x(hover) > width / 2 ? { right: width - x(hover) + 10 } : { left: x(hover) + 10 }}>
              <div className="font-semibold tabular-nums text-sys-strong">{active.value === null ? "Sin dato" : formatValue(active.value, unit)}</div>
              <div className="text-sys-dim">{active.label}</div>
              {active.note && <div className="text-sys-dim">{active.note}</div>}
            </div>
          )}
        </div>
      )}
    </figure>
  )
}

export const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn",
  threads: "Threads", twitter: "X", pinterest: "Pinterest", bluesky: "Bluesky",
}

export const FORMAT_LABEL: Record<string, string> = {
  reel: "Reel", image: "Imagen", carousel: "Carrusel", video: "Video", story: "Historia", text: "Texto", unknown: "Sin clasificar",
}
