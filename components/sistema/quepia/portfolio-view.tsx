"use client"

import { useMemo } from "react"
import { cn } from "@/lib/sistema/utils"
import { formatDateKey, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { flattenWorkProjects, isGroupingFolder } from "@/lib/sistema/project-tree"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { ProjectWithChildren } from "@/types/sistema"
import { EmptyState, ListViewLayout } from "./task-list-row"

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

/** Cómo viene cada cliente: cuánto falta, qué está atrasado y qué vence primero. */
export function PortfolioView({ projects, tasks, loading, onProjectClick }: PortfolioViewProps) {
  const todayStr = getLocalDateKey()

  const progressById = useMemo(() => {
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

  const groups = useMemo(() => {
    const folders = projects.filter(isGroupingFolder)
    const loose = projects.filter((project) => !isGroupingFolder(project))
    return [
      { id: "loose", title: folders.length > 0 ? "Sin carpeta" : null, items: flattenWorkProjects(loose) },
      ...folders.map((folder) => ({ id: folder.id, title: folder.nombre, items: flattenWorkProjects(folder.children || []) })),
    ].filter((group) => group.items.length > 0)
  }, [projects])

  if (loading) return <ListViewLayout title="Avance de clientes"><EmptyState>Cargando clientes…</EmptyState></ListViewLayout>

  return (
    <ListViewLayout title="Avance de clientes" subtitle="Tareas de cada cliente">
      {groups.length === 0 && <EmptyState>Todavía no tenés clientes asignados.</EmptyState>}
      {groups.map((group) => (
        <section key={group.id}>
          {group.title && <h3 className="mb-1.5 px-1 text-xs font-semibold text-white/60">{group.title}</h3>}
          <div className="overflow-hidden rounded-lg border border-white/[0.08]">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="border-b border-white/[0.08] text-xs text-white/45">
                <tr>
                  <th className="px-3 py-2 font-normal">Cliente</th>
                  <th className="hidden w-40 px-3 py-2 font-normal sm:table-cell">Completado</th>
                  <th className="w-20 px-2 py-2 text-right font-normal">Abiertas</th>
                  <th className="w-20 px-2 py-2 text-right font-normal">Vencidas</th>
                  <th className="hidden w-28 px-3 py-2 text-right font-normal sm:table-cell">Próxima fecha</th>
                </tr>
              </thead>
              <tbody>
                {group.items.map((project) => {
                  const progress = progressById.get(project.id) || { total: 0, completed: 0, overdue: 0, next: null }
                  const percent = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0
                  return (
                    <tr
                      key={project.id}
                      onClick={() => onProjectClick(project.id)}
                      className="cursor-pointer border-b border-white/[0.05] transition-colors last:border-0 hover:bg-white/[0.03]"
                    >
                      <td className="px-3">
                        <button
                          onClick={(event) => {
                            event.stopPropagation()
                            onProjectClick(project.id)
                          }}
                          className="flex min-h-11 w-full items-center gap-2.5 text-left text-white/85"
                        >
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                          <span className="truncate">{project.nombre}</span>
                        </button>
                      </td>
                      <td className="hidden px-3 sm:table-cell">
                        {progress.total > 0 ? (
                          <span className="flex items-center gap-2 text-xs tabular-nums text-white/50">
                            <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                              <span className="block h-full rounded-full bg-white/50" style={{ width: `${percent}%` }} />
                            </span>
                            {percent} %
                          </span>
                        ) : <span className="text-xs text-white/35">Sin tareas</span>}
                      </td>
                      <td className="px-2 text-right tabular-nums text-white/70">{progress.total - progress.completed}</td>
                      <td className={cn("px-2 text-right tabular-nums", progress.overdue > 0 ? "text-red-400" : "text-white/30")}>{progress.overdue}</td>
                      <td className="hidden px-3 text-right text-xs tabular-nums text-white/50 sm:table-cell">{progress.next ? formatDateKey(progress.next) : "—"}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </ListViewLayout>
  )
}
