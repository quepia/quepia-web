"use client"

import { useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/sistema/utils"
import { compareTaskDeadlines, compareTaskPriority, diffDateKeys, formatDateKey, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { isReferenceColumn } from "@/lib/sistema/task-filters"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaUser } from "@/types/sistema"
import { EmptyState, ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface TodayViewProps {
  tasks: TaskWithProject[]
  users: SistemaUser[]
  userId?: string
  onTaskClick: (task: TaskWithProject) => void
  onToggleComplete: (task: TaskWithProject) => void
  onSchedule: (task: TaskWithProject, dateKey: string) => void
  onAssign: (task: TaskWithProject, user: SistemaUser) => void
}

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

  const controlClass = "h-10 rounded-lg border border-white/[0.08] bg-[#111] px-2 text-xs text-white/60 outline-none transition-colors hover:border-white/20 focus-visible:border-quepia-cyan"

  return (
    <ListViewLayout
      title="Hoy"
      subtitle={formatDateKey(todayStr, { weekday: "long", day: "numeric", month: "long" })}
      actions={
        <div role="group" aria-label="De quién" className="flex rounded-lg border border-white/[0.08] p-0.5 text-xs">
          {([["all", "Todo el equipo"], ["mine", "Mías"]] as const).map(([value, label]) => (
            <button
              key={value}
              onClick={() => changeScope(value)}
              aria-pressed={scope === value}
              className={cn("min-h-9 rounded-md px-3 transition-colors", scope === value ? "bg-white/[0.1] text-white" : "text-white/50 hover:text-white")}
            >
              {label}
            </button>
          ))}
        </div>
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
                aside={<span className="text-red-400" title={formatDateKey(deadline, { day: "numeric", month: "long", year: "numeric" })}>{days === 1 ? "Ayer" : `Hace ${days} días`}</span>}
              />
            )
          }}
        />
      )}

      {dueToday.length > 0 ? (
        <TaskList
          title="Para hoy"
          items={dueToday}
          renderItem={(task) => <TaskListRow key={task.id} task={task} onOpen={onTaskClick} onToggleComplete={onToggleComplete} />}
        />
      ) : (
        <EmptyState>
          {scope === "mine"
            ? "No tenés tareas con fecha de hoy. En «Todo el equipo» están las que no tienen responsable."
            : "Ninguna tarea vence hoy."}
        </EmptyState>
      )}

      {undated.length > 0 && (
        <div>
          <TaskList
            title="Sin fecha, para ordenar"
            headerAside={
              <div className="flex flex-wrap items-center gap-2">
                {undatedProjects.length > 1 && (
                  <select aria-label="Cliente" value={activeProjectId} onChange={(event) => setProjectId(event.target.value)} className={controlClass}>
                    <option value="all">Todos los clientes</option>
                    {undatedProjects.map((project) => (
                      <option key={project.id} value={project.id}>{project.nombre} ({project.count})</option>
                    ))}
                  </select>
                )}
                {referenceCount > 0 && (
                  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs text-white/50">
                    <input type="checkbox" checked={showReference} onChange={(event) => setShowReference(event.target.checked)} className="h-4 w-4" />
                    Incluir ideas y referencias ({referenceCount})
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
                  <div className="flex w-full shrink-0 items-center gap-1.5 pb-2 pl-11 sm:w-auto sm:p-0">
                    <select
                      aria-label={`Responsable de «${task.titulo}»`}
                      value={task.assignee_id || ""}
                      onChange={(event) => {
                        const user = users.find((item) => item.id === event.target.value)
                        if (user) onAssign(task, user)
                      }}
                      className={cn(controlClass, "w-32")}
                    >
                      <option value="" disabled>Responsable</option>
                      {task.assignee_id && !users.some((user) => user.id === task.assignee_id) && (
                        <option value={task.assignee_id}>{task.assignee?.nombre || "Asignada"}</option>
                      )}
                      {users.map((user) => <option key={user.id} value={user.id}>{user.nombre}</option>)}
                    </select>
                    <SchedulePicker task={task} onSchedule={onSchedule} className={controlClass} />
                  </div>
                }
              />
            )}
          />
          {toOrganize.length === 0 && <EmptyState>Todo lo que falta ordenar son ideas y referencias.</EmptyState>}
        </div>
      )}
    </ListViewLayout>
  )
}

/** Confirma con «Agendar» o Enter: al escribir una fecha a mano se pasa por valores a medio terminar. */
function SchedulePicker({ task, onSchedule, className }: { task: TaskWithProject; onSchedule: (task: TaskWithProject, dateKey: string) => void; className: string }) {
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
        className={cn(className, "w-32")}
      />
      {value && (
        <button onClick={save} className="h-10 rounded-lg bg-quepia-cyan px-2.5 text-xs font-medium text-black hover:bg-quepia-cyan/90">
          Agendar
        </button>
      )}
    </span>
  )
}
