"use client"

import { useMemo } from "react"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { EmptyState } from "@/components/sistema/ui"
import { ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface InboxViewProps {
  tasks: TaskWithProject[]
  onTaskClick: (task: TaskWithProject) => void
}

function formatElapsed(value: string) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60_000)
  if (minutes < 1) return "Recién"
  if (minutes < 60) return `Hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Hace ${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? "Hace 1 día" : `Hace ${days} días`
}

/** Tareas tocadas en la última semana. Los avisos personales viven en la campana. */
export function InboxView({ tasks, onTaskClick }: InboxViewProps) {
  const recentTasks = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86_400_000
    return tasks
      .filter((task) => new Date(task.updated_at).getTime() > weekAgo)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  }, [tasks])

  return (
    <ListViewLayout title="Actividad" subtitle="Tareas que cambiaron en los últimos 7 días">
      {recentTasks.length === 0
        ? <EmptyState title="Nadie cambió tareas en la última semana" />
        : (
          <TaskList
            items={recentTasks}
            renderItem={(task) => <TaskListRow key={task.id} task={task} onOpen={onTaskClick} aside={formatElapsed(task.updated_at)} />}
          />
        )}
    </ListViewLayout>
  )
}
