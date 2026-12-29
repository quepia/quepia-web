"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { Search, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { formatDateKey, getLocalDateKey, getTaskDeadlineDateKey, isTaskDeadlineOverdue } from "@/lib/sistema/task-deadlines"
import { EMPTY_TASK_FILTERS, filterTasks, normalizeText, type TaskFilters } from "@/lib/sistema/task-filters"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { PRIORITY_LABELS, type ProjectWithChildren } from "@/types/sistema"
import { Button, EmptyState, INPUT, SURFACE } from "@/components/sistema/ui"
import { ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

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
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sys-dim" aria-hidden />
          <input
            type="search"
            value={filters.query}
            onChange={(event) => setFilter("query", event.target.value)}
            placeholder="Tarea, cliente, responsable, columna o etiqueta"
            aria-label="Buscar tareas"
            autoFocus
            className={cn(INPUT, "h-10 pl-9")}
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
                INPUT, "h-8 w-auto min-w-0 max-w-full py-0 pl-2 pr-1 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:py-0",
                // En el celular van de a dos por renglón.
                "max-sm:w-[calc(50%-0.25rem)]",
                filters[key] === "all" ? "text-sys-dim" : "border-sys-dim font-medium"
              )}
            >
              {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ))}
          {isSearching && (
            <Button variant="ghost" onClick={() => setFilters(EMPTY_TASK_FILTERS)} className="px-2">
              <X className="h-3.5 w-3.5" aria-hidden /> Limpiar
            </Button>
          )}
        </div>
      </div>

      {matchingProjects.length > 0 && (
        <section>
          <h2 className="mb-2 text-[13px] font-semibold text-sys-strong">Clientes</h2>
          <ul className={cn(SURFACE, "overflow-hidden")}>
            {matchingProjects.map((project) => (
              <li key={project.id} className="border-b border-sys-line/60 last:border-0">
                <button onClick={() => onProjectOpen(project.id)} className="flex min-h-10 w-full items-center gap-2.5 px-3 text-left text-[13px] text-sys-strong transition-colors hover:bg-sys-hover">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                  {project.nombre}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {results.length === 0 ? (
        isSearching
          ? <EmptyState title="Ninguna tarea coincide" description="Probá con menos palabras o limpiá los filtros." />
          : <EmptyState title="Todavía no hay tareas" />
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
                aside={!deadline ? "" : (
                  <span className={cn(!task.completed && isTaskDeadlineOverdue(task, todayStr) && "text-sys-danger")}>
                    {formatDateKey(deadline, deadline.slice(0, 4) === todayStr.slice(0, 4) ? undefined : { day: "numeric", month: "numeric", year: "2-digit" })}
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
