"use client"

import { useMemo } from "react"
import { cn } from "@/lib/sistema/utils"
import { formatDateKey, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { flattenWorkProjects, isGroupingFolder } from "@/lib/sistema/project-tree"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { ProjectWithChildren } from "@/types/sistema"
import { EmptyState, Loading, SURFACE } from "@/components/sistema/ui"
import { ListViewLayout } from "./task-list-row"

interface PortfolioViewProps {
  projects: ProjectWithChildren[]
  tasks: TaskWithProject[]
  loading: boolean
  onProjectClick: (projectId: string) => void
}

interface ProjectProgress {
  total: number
  completed: number
  overdue: number
  next: string | null
}

const NO_PROGRESS: ProjectProgress = { total: 0, completed: 0, overdue: 0, next: null }

function useProjectProgress(tasks: TaskWithProject[]) {
  const todayStr = getLocalDateKey()
  return useMemo(() => {
    const map = new Map<string, ProjectProgress>()
    for (const task of tasks) {
      const current = map.get(task.project_id) || { total: 0, completed: 0, overdue: 0, next: null }
      current.total += 1
      if (task.completed) {
        current.completed += 1
      } else {
        const deadline = getTaskDeadlineDateKey(task)
        if (deadline && deadline < todayStr) current.overdue += 1
        if (deadline && deadline >= todayStr && (!current.next || deadline < current.next)) current.next = deadline
      }
      map.set(task.project_id, current)
    }
    return map
  }, [tasks, todayStr])
}

/** Una fila por cliente con sus cifras alineadas. La usan el inicio y «Avance de clientes». */
export function ProjectTable({ projects, tasks, onProjectClick, showCompleted = true, noteFor }: {
  projects: ProjectWithChildren[]
  tasks: TaskWithProject[]
  onProjectClick: (projectId: string) => void
  showCompleted?: boolean
  /** Aclaración corta junto al nombre. */
  noteFor?: (project: ProjectWithChildren) => string | null
}) {
  const progressById = useProjectProgress(tasks)

  return (
    <div className={cn(SURFACE, "overflow-hidden")}>
      <table className="w-full table-fixed text-left text-[13px]">
        <thead className="border-b border-sys-line text-[12px] text-sys-dim">
          <tr>
            <th className="px-3 py-2 font-normal">Cliente</th>
            {showCompleted && <th className="hidden w-44 px-3 py-2 font-normal sm:table-cell">Completado</th>}
            <th className="w-[4.5rem] px-2 py-2 text-right font-normal sm:w-24">Abiertas</th>
            <th className="w-[4.5rem] py-2 pl-2 pr-3 text-right font-normal sm:w-24 sm:px-2">Vencidas</th>
            <th className="hidden w-32 px-3 py-2 text-right font-normal sm:table-cell">Próxima fecha</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => {
            const progress = progressById.get(project.id) || NO_PROGRESS
            const percent = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0
            const open = progress.total - progress.completed
            const note = noteFor?.(project)
            return (
              <tr
                key={project.id}
                onClick={() => onProjectClick(project.id)}
                className="cursor-pointer border-b border-sys-line/60 transition-colors last:border-0 hover:bg-sys-hover"
              >
                <td className="px-3">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      onProjectClick(project.id)
                    }}
                    className="flex min-h-11 w-full items-center gap-2.5 py-1.5 text-left sm:min-h-10"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                    <span className="min-w-0">
                      <span className="block truncate text-sys-strong" title={project.nombre}>{project.nombre}</span>
                      {progress.next && <span className="block text-[12px] text-sys-dim sm:hidden">Próxima: {formatDateKey(progress.next)}</span>}
                    </span>
                    {note && <span className="hidden shrink-0 text-[12px] text-sys-dim sm:inline">{note}</span>}
                  </button>
                </td>
                {showCompleted && (
                  <td className="hidden px-3 sm:table-cell">
                    {progress.total > 0 ? (
                      <span className="flex items-center gap-3 text-[12px] tabular-nums text-sys-dim">
                        <span className="h-1 flex-1 overflow-hidden rounded-full bg-sys-line">
                          <span className="block h-full rounded-full bg-sys-dim" style={{ width: `${percent}%` }} />
                        </span>
                        <span className="w-10 text-right">{percent} %</span>
                      </span>
                    ) : <span className="text-[12px] text-sys-dim">Sin tareas</span>}
                  </td>
                )}
                <td className={cn("px-2 text-right tabular-nums", open > 0 ? "text-sys-strong" : "text-sys-dim")}>{open}</td>
                <td className={cn("pl-2 pr-3 text-right tabular-nums sm:px-2", progress.overdue > 0 ? "font-medium text-sys-danger" : "text-sys-dim")}>{progress.overdue}</td>
                <td className="hidden px-3 text-right tabular-nums text-sys-dim sm:table-cell">{progress.next ? formatDateKey(progress.next) : "—"}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Cómo viene cada cliente: cuánto falta, qué está atrasado y qué vence primero. */
export function PortfolioView({ projects, tasks, loading, onProjectClick }: PortfolioViewProps) {
  const groups = useMemo(() => {
    const folders = projects.filter(isGroupingFolder)
    const loose = projects.filter((project) => !isGroupingFolder(project))
    return [
      { id: "loose", title: folders.length > 0 ? "Sin carpeta" : null, items: flattenWorkProjects(loose) },
      ...folders.map((folder) => ({ id: folder.id, title: folder.nombre, items: flattenWorkProjects(folder.children || []) })),
    ].filter((group) => group.items.length > 0)
  }, [projects])

  if (loading) return <ListViewLayout title="Avance de clientes"><Loading label="Cargando clientes" /></ListViewLayout>

  return (
    <ListViewLayout title="Avance de clientes" subtitle="Cuánto falta, qué está atrasado y qué vence primero en cada uno">
      {groups.length === 0 && <EmptyState title="Todavía no tenés clientes asignados" description="Cuando te sumen a uno, aparece acá con sus cifras." />}
      {groups.map((group) => (
        <section key={group.id}>
          {group.title && (
            <h2 className="mb-2 flex items-baseline gap-2 text-[13px] font-semibold text-sys-strong">
              {group.title} <span className="font-normal tabular-nums text-sys-dim">{group.items.length}</span>
            </h2>
          )}
          <ProjectTable projects={group.items} tasks={tasks} onProjectClick={onProjectClick} />
        </section>
      ))}
    </ListViewLayout>
  )
}
