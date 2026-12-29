"use client"

import { useMemo } from "react"
import { compareTaskPriority, formatDateKey, getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { EmptyState } from "@/components/sistema/ui"
import { ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface UpcomingViewProps {
  tasks: TaskWithProject[]
  onTaskClick: (task: TaskWithProject) => void
  onToggleComplete: (task: TaskWithProject) => void
}

export function UpcomingView({ tasks, onTaskClick, onToggleComplete }: UpcomingViewProps) {
  const todayStr = getLocalDateKey()

  const groups = useMemo(() => {
    const byDate = new Map<string, TaskWithProject[]>()
    for (const task of tasks) {
      const deadline = getTaskDeadlineDateKey(task)
      if (task.completed || !deadline || deadline <= todayStr) continue
      byDate.set(deadline, [...(byDate.get(deadline) || []), task])
    }
    return Array.from(byDate, ([dateKey, items]) => ({ dateKey, items: items.sort(compareTaskPriority) }))
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
  }, [tasks, todayStr])

  const tomorrow = shiftDateKey(todayStr, 1)
  const label = (dateKey: string) => {
    const full = formatDateKey(dateKey, {
      weekday: "long", day: "numeric", month: "long",
      ...(dateKey.slice(0, 4) !== todayStr.slice(0, 4) ? { year: "numeric" } : {}),
    })
    return dateKey === tomorrow ? `Mañana, ${full}` : full.charAt(0).toUpperCase() + full.slice(1)
  }

  return (
    <ListViewLayout title="Próximas" subtitle="Lo que vence desde mañana, por día">
      {groups.length === 0 && <EmptyState title="No hay nada agendado desde mañana" description="Las tareas sin fecha se ordenan desde «Hoy»." />}
      {groups.map(({ dateKey, items }) => (
        <TaskList
          key={dateKey}
          title={label(dateKey)}
          items={items}
          renderItem={(task) => <TaskListRow key={task.id} task={task} onOpen={onTaskClick} onToggleComplete={onToggleComplete} />}
        />
      ))}
    </ListViewLayout>
  )
}
