"use client"

import { useState, type ReactNode } from "react"
import { Check } from "lucide-react"
import { Button, Page, PageHeader, SURFACE } from "@/components/sistema/ui"
import { columnLabel } from "@/lib/sistema/board-view"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { cn } from "@/lib/sistema/utils"
import { PRIORITY_LABELS } from "@/types/sistema"
import { UserAvatar } from "./user-avatar"

interface TaskListRowProps {
  task: TaskWithProject
  onOpen: (task: TaskWithProject) => void
  onToggleComplete?: (task: TaskWithProject) => void
  /** Texto a la derecha: la fecha, hace cuánto cambió. Vacío (""), guarda el lugar para alinear con otra lista. */
  aside?: ReactNode
  /** Controles propios de la vista; no abren la tarea. */
  controls?: ReactNode
}

/**
 * La misma fila de tarea en todas las vistas generales. Se acomoda al ancho de
 * su lista, no al de la pantalla: con lugar, cliente, etapa y responsable van en
 * columnas; sin lugar, en un segundo renglón.
 */
export function TaskListRow({ task, onOpen, onToggleComplete, aside, controls }: TaskListRowProps) {
  const column = task.column?.nombre ? columnLabel(task.column.nombre) : null
  const details = [task.project?.nombre, column, controls ? null : task.assignee?.nombre].filter(Boolean).join(" · ")
  const priority = !task.completed && (task.priority === "P1" || task.priority === "P2") && (
    <span className={cn("font-medium", task.priority === "P1" ? "text-sys-danger" : "text-sys-warn")}>{PRIORITY_LABELS[task.priority]}</span>
  )

  return (
    <li className="flex flex-wrap items-center border-b border-sys-line/60 transition-colors last:border-0 hover:bg-sys-hover [@container(min-width:600px)]:flex-nowrap">
      {onToggleComplete && (
        <button
          type="button"
          onClick={() => onToggleComplete(task)}
          title={task.completed ? "Marcar como pendiente" : "Completar"}
          aria-label={task.completed ? `Marcar «${task.titulo}» como pendiente` : `Completar «${task.titulo}»`}
          className="group flex h-11 w-10 shrink-0 items-center justify-center [@container(min-width:600px)]:h-10"
        >
          <span className={cn(
            "flex h-4 w-4 items-center justify-center rounded-full border transition-colors",
            task.completed ? "border-sys-ok bg-sys-ok text-sys-column" : "border-sys-dim/70 text-transparent group-hover:border-sys-ok group-hover:text-sys-ok",
          )}>
            <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden />
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={() => onOpen(task)}
        className={cn(
          "flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 pr-3 text-left text-[12px] text-sys-dim [@container(min-width:600px)]:min-h-10 [@container(min-width:600px)]:py-1.5",
          !onToggleComplete && "pl-3",
        )}
      >
        <span className="min-w-0 flex-1">
          <span
            title={`${task.titulo} (prioridad ${PRIORITY_LABELS[task.priority]?.toLowerCase()})`}
            className={cn("line-clamp-2 text-[13px] leading-[1.4] [overflow-wrap:anywhere] [@container(min-width:600px)]:line-clamp-1", task.completed ? "text-sys-soft" : "text-sys-strong")}
          >
            {task.titulo}
          </span>
          {(details || priority) && (
            <span className="mt-0.5 block truncate [@container(min-width:600px)]:hidden">{priority}{priority && details && " · "}{details}</span>
          )}
        </span>
        {priority && <span className="hidden shrink-0 [@container(min-width:600px)]:block">{priority}</span>}
        <span className="hidden w-36 shrink-0 truncate [@container(min-width:600px)]:block" title={task.project?.nombre}>{task.project?.nombre}</span>
        <span className="hidden w-28 shrink-0 truncate [@container(min-width:760px)]:block" title={column || undefined}>{column}</span>
        {!controls && (
          <span className="hidden w-[22px] shrink-0 [@container(min-width:600px)]:block">
            {task.assignee && <UserAvatar name={task.assignee.nombre} avatarUrl={task.assignee.avatar_url} size={22} />}
          </span>
        )}
        {aside !== undefined && aside !== null && <span className="shrink-0 text-right tabular-nums [@container(min-width:600px)]:w-20">{aside}</span>}
      </button>
      {controls}
    </li>
  )
}

/** Superficie de una lista de tareas. */
export const TaskRows = ({ children }: { children: ReactNode }) => (
  <ul className={cn(SURFACE, "overflow-hidden [container-type:inline-size]")}>{children}</ul>
)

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
        <div className="mb-2 flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 className="flex items-baseline gap-2 text-[13px] font-semibold text-sys-strong">
            {title} <span className="font-normal tabular-nums text-sys-dim">{items.length}</span>
          </h2>
          {headerAside}
        </div>
      )}
      {items.length > 0 && <TaskRows>{items.slice(0, visible).map(renderItem)}</TaskRows>}
      {items.length > visible && (
        <Button variant="ghost" onClick={() => setVisible((count) => count + PAGE_SIZE)} className="mt-2">
          Ver {Math.min(PAGE_SIZE, items.length - visible)} más de {items.length - visible}
        </Button>
      )}
    </section>
  )
}

/** Encabezado y ancho comunes de las vistas de lista. */
export function ListViewLayout({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Page className="max-w-5xl">
      <PageHeader title={title} description={subtitle} actions={actions} />
      <div className="space-y-7">{children}</div>
    </Page>
  )
}
