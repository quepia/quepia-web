"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { Search, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { formatDateKey, getLocalDateKey, getTaskDeadlineDateKey, isTaskDeadlineOverdue } from "@/lib/sistema/task-deadlines"
import { EMPTY_TASK_FILTERS, filterTasks, normalizeText, type TaskFilters } from "@/lib/sistema/task-filters"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { PRIORITY_LABELS, type ProjectWithChildren } from "@/types/sistema"
import { EmptyState, ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface SearchViewProps {
  tasks: TaskWithProject[]
  projects: ProjectWithChildren[]
  onTaskClick: (task: TaskWithProject) => void
  onToggleComplete: (task: TaskWithProject) => void
  onProjectOpen: (projectId: string) => void
}

export function SearchView({ tasks, projects, onTaskClick, onToggleComplete, onProjectOpen }: SearchViewProps) {
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS)
  const deferredFilters = useDeferredValue(filters)
  const todayStr = getLocalDateKey()
  const setFilter = <K extends keyof TaskFilters>(key: K, value: TaskFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }))

  const assignees = useMemo(() => {
    const byId = new Map<string, string>()
    for (const task of tasks) {
      if (task.assignee) byId.set(task.assignee.id, task.assignee.nombre)
    }
    return Array.from(byId, ([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
  }, [tasks])

  const results = useMemo(() => filterTasks(tasks, deferredFilters), [deferredFilters, tasks])

  const matchingProjects = useMemo(() => {
    const words = normalizeText(deferredFilters.query).split(/\s+/).filter(Boolean)
    if (words.length === 0) return []
    return projects.filter((project) => words.every((word) => normalizeText(project.nombre).includes(word))).slice(0, 5)
  }, [deferredFilters.query, projects])

  const selects: { key: Exclude<keyof TaskFilters, "query">; label: string; options: { value: string; label: string }[] }[] = [
    { key: "status", label: "Estado", options: [{ value: "all", label: "Pendientes y completadas" }, { value: "pending", label: "Pendientes" }, { value: "completed", label: "Completadas" }] },
    { key: "projectId", label: "Cliente", options: [{ value: "all", label: "Todos los clientes" }, ...projects.map((project) => ({ value: project.id, label: project.nombre }))] },
    { key: "assigneeId", label: "Responsable", options: [{ value: "all", label: "Cualquier responsable" }, { value: "none", label: "Sin responsable" }, ...assignees.map((user) => ({ value: user.id, label: user.nombre }))] },
    { key: "priority", label: "Prioridad", options: [{ value: "all", label: "Cualquier prioridad" }, ...Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label }))] },
    { key: "date", label: "Fecha", options: [{ value: "all", label: "Con o sin fecha" }, { value: "with", label: "Con fecha" }, { value: "without", label: "Sin fecha" }] },
  ]
  const hasFilters = selects.some(({ key }) => filters[key] !== "all")
  const isSearching = hasFilters || filters.query.trim() !== ""

  return (
    <ListViewLayout title="Buscar">
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
          <input
            type="search"
            value={filters.query}
            onChange={(event) => setFilter("query", event.target.value)}
            placeholder="Tarea, cliente, responsable, columna o etiqueta"
            aria-label="Buscar tareas"
            autoFocus
            className="h-11 w-full rounded-lg border border-white/[0.1] bg-white/[0.03] pl-10 pr-3 text-sm text-white outline-none transition-colors placeholder:text-white/35 focus:border-quepia-cyan/60"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selects.map(({ key, label, options }) => (
            <select
              key={key}
              aria-label={label}
              value={filters[key]}
              onChange={(event) => setFilter(key, event.target.value as never)}
              className={cn(
                "h-10 max-w-full rounded-lg border bg-[#111] px-2 text-xs outline-none transition-colors focus-visible:border-quepia-cyan",
                filters[key] === "all" ? "border-white/[0.08] text-white/50" : "border-quepia-cyan/40 text-quepia-cyan"
              )}
            >
              {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ))}
          {isSearching && (
            <button onClick={() => setFilters(EMPTY_TASK_FILTERS)} className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-white/50 hover:text-white">
              <X className="h-3.5 w-3.5" /> Limpiar
            </button>
          )}
        </div>
      </div>

      {matchingProjects.length > 0 && (
        <section>
          <h3 className="mb-1.5 px-1 text-xs font-semibold text-white/60">Clientes</h3>
          <ul className="overflow-hidden rounded-lg border border-white/[0.08]">
            {matchingProjects.map((project) => (
              <li key={project.id} className="border-b border-white/[0.05] last:border-0">
                <button onClick={() => onProjectOpen(project.id)} className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm text-white/85 transition-colors hover:bg-white/[0.03]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                  {project.nombre}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {results.length === 0 ? (
        <EmptyState>{isSearching ? "Ninguna tarea coincide. Probá con menos palabras o limpiá los filtros." : "Todavía no hay tareas."}</EmptyState>
      ) : (
        <TaskList
          // Otra búsqueda empieza otra vez por las primeras 50.
          key={JSON.stringify(deferredFilters)}
          title="Tareas"
          items={results}
          renderItem={(task) => {
            const deadline = getTaskDeadlineDateKey(task)
            return (
              <TaskListRow
                key={task.id}
                task={task}
                onOpen={onTaskClick}
                onToggleComplete={onToggleComplete}
                aside={deadline && (
                  <span className={cn(!task.completed && isTaskDeadlineOverdue(task, todayStr) && "text-red-400")}>
                    {formatDateKey(deadline, deadline.slice(0, 4) === todayStr.slice(0, 4) ? undefined : { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                )}
              />
            )
          }}
        />
      )}
    </ListViewLayout>
  )
}
