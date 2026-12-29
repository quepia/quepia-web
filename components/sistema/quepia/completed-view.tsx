"use client"

import { useMemo } from "react"
import { diffDateKeys, formatRelativeDateKey, getLocalDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import { EmptyState } from "@/components/sistema/ui"
import { ListViewLayout, TaskList, TaskListRow } from "./task-list-row"

interface CompletedViewProps {
  tasks: TaskWithProject[]
  onTaskClick: (task: TaskWithProject) => void
  onToggleComplete: (task: TaskWithProject) => void
}

export function CompletedView({ tasks, onTaskClick, onToggleComplete }: CompletedViewProps) {
  const todayStr = getLocalDateKey()

  const { groups, total } = useMemo(() => {
    const completed = tasks
      .filter((task) => task.completed)
      .map((task) => {
        const at = task.completed_at || task.updated_at
        return { task, at, dateKey: getLocalDateKey(new Date(at)) }
      })
      .sort((a, b) => b.at.localeCompare(a.at))

    const labels = ["Hoy", "Ayer", "Últimos 7 días", "Anteriores"]
    const buckets = labels.map((label) => ({ label, items: [] as typeof completed }))
    for (const item of completed) {
      const days = diffDateKeys(item.dateKey, todayStr)
      buckets[days <= 0 ? 0 : days === 1 ? 1 : days < 7 ? 2 : 3].items.push(item)
    }
    return { groups: buckets.filter((bucket) => bucket.items.length > 0), total: completed.length }
  }, [tasks, todayStr])

  return (
    <ListViewLayout title="Completadas" subtitle={total === 1 ? "1 tarea" : `${total} tareas`}>
      {groups.length === 0 && <EmptyState title="Todavía no hay tareas completadas" description="Cuando marques una con el tilde, queda acá y la podés reabrir." />}
      {groups.map(({ label, items }) => (
        <TaskList
          key={label}
          title={label}
          items={items}
          renderItem={({ task, dateKey }) => (
            <TaskListRow
              key={task.id}
              task={task}
              onOpen={onTaskClick}
              onToggleComplete={onToggleComplete}
              aside={formatRelativeDateKey(dateKey, todayStr)}
            />
          )}
        />
      ))}
    </ListViewLayout>
  )
}
