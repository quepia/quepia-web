"use client"

import { useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/sistema/utils"
import { compareTaskDeadlines, compareTaskPriority, diffDateKeys, formatDateKey, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { isReferenceColumn } from "@/lib/sistema/task-filters"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaUser } from "@/types/sistema"
import { Button, EmptyState, INPUT, Segmented } from "@/components/sistema/ui"
import { ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface TodayViewProps {
  tasks: TaskWithProject[]
  users: SistemaUser[]
  userId?: string
  onTaskClick: (task: TaskWithProject) => void
  onToggleComplete: (task: TaskWithProject) => void
  onSchedule: (task: TaskWithProject, dateKey: string) => void
  onAssign: (task: TaskWithProject, user: SistemaUser) => void
}

const TOUCH = "h-8 py-0 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:py-0"
/** Controles de cada fila: sin marco hasta que se usan, para que la lista se lea primero. */
const ROW_CONTROL = cn(INPUT, TOUCH, "border-transparent bg-transparent px-1.5 text-[12px] text-sys-dim hover:border-sys-line hover:text-sys-strong")

const SCOPE_KEY = "quepia:sistema:today-scope"
type Scope = "all" | "mine"

export function TodayView({ tasks, users, userId, onTaskClick, onToggleComplete, onSchedule, onAssign }: TodayViewProps) {
  const todayStr = getLocalDateKey()
  const [scope, setScope] = useState<Scope>("all")
  const [showReference, setShowReference] = useState(false)
  const [projectId, setProjectId] = useState("all")

  useEffect(() => {
    if (window.localStorage.getItem(SCOPE_KEY) === "mine") setScope("mine")
  }, [])

  const changeScope = (next: Scope) => {
    setScope(next)
    window.localStorage.setItem(SCOPE_KEY, next)
  }

  const { overdue, dueToday, undated } = useMemo(() => {
    const open = tasks.filter((task) => !task.completed)
    const mine = scope === "mine" ? open.filter((task) => task.assignee_id === userId) : open
    return {
      overdue: mine.filter((task) => (getTaskDeadlineDateKey(task) || "9999") < todayStr).sort(compareTaskDeadlines),
      dueToday: mine.filter((task) => getTaskDeadlineDateKey(task) === todayStr).sort(compareTaskPriority),
      undated: mine.filter((task) => !getTaskDeadlineDateKey(task)),
    }
  }, [scope, tasks, todayStr, userId])

  const undatedProjects = useMemo(() => {
    const counts = new Map<string, { nombre: string; count: number }>()
    for (const task of undated) {
      if (!showReference && isReferenceColumn(task.column?.nombre)) continue
      const current = counts.get(task.project_id) || { nombre: task.project?.nombre || "Sin nombre", count: 0 }
      counts.set(task.project_id, { ...current, count: current.count + 1 })
    }
    return Array.from(counts, ([id, value]) => ({ id, ...value })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
  }, [showReference, undated])

  // Si el cliente elegido se quedó sin tareas por ordenar, se vuelve a mostrar todo.
  const activeProjectId = undatedProjects.some((project) => project.id === projectId) ? projectId : "all"
  const referenceCount = undated.filter((task) => isReferenceColumn(task.column?.nombre)).length
  const toOrganize = undated
    .filter((task) => showReference || !isReferenceColumn(task.column?.nombre))
    .filter((task) => activeProjectId === "all" || task.project_id === activeProjectId)
    .sort((a, b) => compareTaskPriority(a, b) || b.updated_at.localeCompare(a.updated_at))

  return (
    <ListViewLayout
      title="Hoy"
      subtitle={formatDateKey(todayStr, { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (letter) => letter.toUpperCase())}
      actions={
        <Segmented
          label="De quién"
          items={[{ id: "all", label: "Todo el equipo" }, { id: "mine", label: "Mías" }]}
          value={scope}
          onChange={changeScope}
        />
      }
    >
      {overdue.length > 0 && (
        <TaskList
          title="Vencidas"
          items={overdue}
          renderItem={(task) => {
            const deadline = getTaskDeadlineDateKey(task)!
            const days = diffDateKeys(deadline, todayStr)
            return (
              <TaskListRow
                key={task.id}
                task={task}
                onOpen={onTaskClick}
                onToggleComplete={onToggleComplete}
                aside={<span className="text-sys-danger" title={formatDateKey(deadline, { day: "numeric", month: "long", year: "numeric" })}>{days === 1 ? "Ayer" : `Hace ${days} días`}</span>}
              />
            )
          }}
        />
      )}

      {dueToday.length > 0 ? (
        <TaskList
          title="Para hoy"
          items={dueToday}
          renderItem={(task) => <TaskListRow key={task.id} task={task} onOpen={onTaskClick} onToggleComplete={onToggleComplete} aside="" />}
        />
      ) : (
        <EmptyState
          title={scope === "mine" ? "No tenés tareas con fecha de hoy" : "Ninguna tarea vence hoy"}
          description={scope === "mine" ? "En «Todo el equipo» están las que no tienen responsable." : undefined}
        />
      )}

      {undated.length > 0 && (
        <div>
          <TaskList
            title="Sin fecha, para ordenar"
            headerAside={
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {undatedProjects.length > 1 && (
                  <select aria-label="Cliente" value={activeProjectId} onChange={(event) => setProjectId(event.target.value)} className={cn(INPUT, TOUCH, "w-52 max-w-full px-2")}>
                    <option value="all">Todos los clientes</option>
                    {undatedProjects.map((project) => (
                      <option key={project.id} value={project.id}>{project.nombre} ({project.count})</option>
                    ))}
                  </select>
                )}
                {referenceCount > 0 && (
                  <label className="flex min-h-8 cursor-pointer items-center gap-2 text-[12px] text-sys-dim [@media(pointer:coarse)]:min-h-10">
                    <input type="checkbox" checked={showReference} onChange={(event) => setShowReference(event.target.checked)} className="h-4 w-4 accent-[rgb(var(--sys-accent))]" />
                    Incluir ideas y referencias <span className="tabular-nums">{referenceCount}</span>
                  </label>
                )}
              </div>
            }
            items={toOrganize}
            renderItem={(task) => (
              <TaskListRow
                key={task.id}
                task={task}
                onOpen={onTaskClick}
                onToggleComplete={onToggleComplete}
                controls={
                  <div className="flex w-full shrink-0 flex-wrap items-center gap-1 pb-2 pl-[34px] pr-2 [@container(min-width:600px)]:w-auto [@container(min-width:600px)]:p-0 [@container(min-width:600px)]:pr-1.5">
                    <select
                      aria-label={`Responsable de «${task.titulo}»`}
                      value={task.assignee_id || ""}
                      onChange={(event) => {
                        const user = users.find((item) => item.id === event.target.value)
                        if (user) onAssign(task, user)
                      }}
                      className={cn(ROW_CONTROL, "w-32", task.assignee_id && "text-sys-soft")}
                    >
                      <option value="" disabled>Responsable</option>
                      {task.assignee_id && !users.some((user) => user.id === task.assignee_id) && (
                        <option value={task.assignee_id}>{task.assignee?.nombre || "Asignada"}</option>
                      )}
                      {users.map((user) => <option key={user.id} value={user.id}>{user.nombre}</option>)}
                    </select>
                    <SchedulePicker task={task} onSchedule={onSchedule} />
                  </div>
                }
              />
            )}
          />
          {toOrganize.length === 0 && <EmptyState title="Todo lo que falta ordenar son ideas y referencias" />}
        </div>
      )}
    </ListViewLayout>
  )
}

/** Confirma con «Agendar» o Enter: al escribir una fecha a mano se pasa por valores a medio terminar. */
function SchedulePicker({ task, onSchedule }: { task: TaskWithProject; onSchedule: (task: TaskWithProject, dateKey: string) => void }) {
  const [value, setValue] = useState("")
  const save = () => {
    if (value && value >= "2020-01-01") onSchedule(task, value)
  }

  return (
    <span className="flex items-center gap-1">
      <input
        type="date"
        aria-label={`Fecha de «${task.titulo}»`}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && save()}
        className={cn(ROW_CONTROL, "w-32", value && "text-sys-strong")}
      />
      {value && (
        <Button variant="primary" onClick={save} className="px-2.5 text-[12px]">Agendar</Button>
      )}
    </span>
  )
}
