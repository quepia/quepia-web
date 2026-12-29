"use client"

import { useState, type ReactNode } from "react"
import { CheckCircle2, Circle } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { PRIORITY_COLORS, PRIORITY_LABELS } from "@/types/sistema"

interface TaskListRowProps {
  task: TaskWithProject
  onOpen: (task: TaskWithProject) => void
  onToggleComplete?: (task: TaskWithProject) => void
  /** Texto a la derecha: la fecha, hace cuánto cambió. */
  aside?: ReactNode
  /** Controles propios de la vista; no abren la tarea. */
  controls?: ReactNode
}

/** La misma fila de tarea en todas las vistas generales. */
export function TaskListRow({ task, onOpen, onToggleComplete, aside, controls }: TaskListRowProps) {
  const details = [task.project?.nombre, task.column?.nombre, task.assignee?.nombre].filter(Boolean).join(" · ")

  return (
    <li className="flex flex-wrap items-center border-b border-white/[0.05] pr-2 transition-colors last:border-0 hover:bg-white/[0.03] sm:flex-nowrap">
      {onToggleComplete && (
        <button
          type="button"
          onClick={() => onToggleComplete(task)}
          aria-label={task.completed ? `Marcar «${task.titulo}» como pendiente` : `Completar «${task.titulo}»`}
          className="group flex h-11 w-11 shrink-0 items-center justify-center"
        >
          {task.completed
            ? <CheckCircle2 className="h-[18px] w-[18px] text-green-400" />
            : <Circle className="h-[18px] w-[18px] text-white/25 transition-colors group-hover:text-green-400" />}
        </button>
      )}
      <button
        type="button"
        onClick={() => onOpen(task)}
        className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-2 text-left", !onToggleComplete && "pl-3")}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: PRIORITY_COLORS[task.priority] }}
          title={`Prioridad ${PRIORITY_LABELS[task.priority]?.toLowerCase()}`}
        />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm", task.completed ? "text-white/40 line-through" : "text-white/85")}>
            {task.titulo}
          </span>
          {details && <span className="block truncate text-xs text-white/40">{details}</span>}
        </span>
        {aside && <span className="shrink-0 text-xs tabular-nums text-white/40">{aside}</span>}
      </button>
      {controls}
    </li>
  )
}

const PAGE_SIZE = 50

interface TaskListProps<T> {
  title?: ReactNode
  /** Aclaración o acciones a la derecha del título. */
  headerAside?: ReactNode
  items: T[]
  renderItem: (item: T) => ReactNode
}

/** Lista con título y de a 50 filas, para que cientos de tareas no traben la pantalla. */
export function TaskList<T>({ title, headerAside, items, renderItem }: TaskListProps<T>) {
  const [visible, setVisible] = useState(PAGE_SIZE)

  return (
    <section>
      {title && (
        <div className="mb-1.5 flex min-h-7 flex-wrap items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-semibold text-white/60">
            {title} <span className="font-normal tabular-nums text-white/35">{items.length}</span>
          </h3>
          {headerAside}
        </div>
      )}
      {items.length > 0 && (
        <ul className="overflow-hidden rounded-lg border border-white/[0.08]">
          {items.slice(0, visible).map(renderItem)}
        </ul>
      )}
      {items.length > visible && (
        <button
          onClick={() => setVisible((count) => count + PAGE_SIZE)}
          className="mt-2 min-h-10 w-full rounded-lg text-xs text-white/50 transition-colors hover:bg-white/[0.04] hover:text-white"
        >
          Ver {Math.min(PAGE_SIZE, items.length - visible)} más de {items.length - visible}
        </button>
      )}
    </section>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-white/[0.06] px-4 py-10 text-center text-sm text-white/45">{children}</p>
}

/** Encabezado y ancho comunes de las vistas de lista. */
export function ListViewLayout({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-3 py-5 sm:px-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-lg font-semibold text-white">{title}</h2>
            {subtitle && <span className="text-sm text-white/40">{subtitle}</span>}
          </div>
          {actions}
        </div>
        <div className="space-y-6">{children}</div>
      </div>
    </div>
  )
}
