"use client"

import { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { compareTaskPriority, formatDateKey, getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaUser } from "@/types/sistema"
import { EmptyState, TaskList, TaskListRow } from "./task-list-row"

interface WorkloadViewProps {
  tasks: TaskWithProject[]
  users: SistemaUser[]
  loading: boolean
  onTaskClick: (task: TaskWithProject) => void
}

type Metric = "pending" | "completed"
const RANGES = [7, 14, 30]
const UNASSIGNED = "none"
const OTHERS = "others"

/** Cuántas tareas tiene cada persona por día, desde hoy hacia adelante. */
export function WorkloadView({ tasks, users, loading, onTaskClick }: WorkloadViewProps) {
  const todayStr = getLocalDateKey()
  const [metric, setMetric] = useState<Metric>("pending")
  const [days, setDays] = useState(14)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<{ row: string; column: string } | null>(null)

  // Lo pendiente se mira hacia adelante; lo completado, hacia atrás.
  const start = shiftDateKey(todayStr, (metric === "completed" ? 1 - days : 0) + offset * days)
  const dateKeys = useMemo(() => Array.from({ length: days }, (_, index) => shiftDateKey(start, index)), [days, start])

  const { rows, columns, cells } = useMemo(() => {
    const end = dateKeys[dateKeys.length - 1]
    const known = new Set(users.map((user) => user.id))
    const cells = new Map<string, TaskWithProject[]>()
    const add = (row: string, column: string, task: TaskWithProject) => {
      const key = `${row}|${column}`
      cells.set(key, [...(cells.get(key) || []), task])
    }

    for (const task of tasks) {
      if (task.completed !== (metric === "completed")) continue
      const row = !task.assignee_id ? UNASSIGNED : known.has(task.assignee_id) ? task.assignee_id : OTHERS

      if (metric === "completed") {
        const dateKey = getLocalDateKey(new Date(task.completed_at || task.updated_at))
        if (dateKey < start || dateKey > end) continue
        add(row, dateKey, task)
        add(row, "total", task)
        continue
      }

      const deadline = getTaskDeadlineDateKey(task)
      if (!deadline) add(row, "undated", task)
      else if (deadline < todayStr) add(row, "overdue", task)
      if (deadline && deadline >= start && deadline <= end) add(row, deadline, task)
      add(row, "total", task)
    }

    const hasOthers = Array.from(cells.keys()).some((key) => key.startsWith(`${OTHERS}|`))
    return {
      cells,
      rows: [
        ...users.map((user) => ({ id: user.id, label: user.nombre })),
        ...(hasOthers ? [{ id: OTHERS, label: "Personas sin acceso" }] : []),
        { id: UNASSIGNED, label: "Sin responsable" },
      ],
      columns: metric === "pending"
        ? ["overdue", ...dateKeys, "undated", "total"]
        : [...dateKeys, "total"],
    }
  }, [dateKeys, metric, start, tasks, todayStr, users])

  const columnLabel = (column: string) => ({
    overdue: "Vencidas",
    undated: "Sin fecha",
    total: "Total",
  })[column] || formatDateKey(column, { weekday: "long", day: "numeric", month: "long" })

  const selectedTasks = selected ? [...(cells.get(`${selected.row}|${selected.column}`) || [])].sort(compareTaskPriority) : []
  const selectedRow = rows.find((row) => row.id === selected?.row)
  const rangeLabel = `${formatDateKey(dateKeys[0])} – ${formatDateKey(dateKeys[dateKeys.length - 1], { day: "numeric", month: "short", year: "numeric" })}`

  const segment = (isActive: boolean) => cn("min-h-9 rounded-md px-3 text-xs transition-colors", isActive ? "bg-white/[0.1] text-white" : "text-white/50 hover:text-white")
  const changeRange = (update: () => void) => {
    update()
    setSelected(null)
  }

  return (
    <div className="flex-1 overflow-y-auto px-3 py-5 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-white">Carga</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Qué contar" className="flex rounded-lg border border-white/[0.08] p-0.5">
            {([["pending", "Pendiente"], ["completed", "Completado"]] as const).map(([value, label]) => (
              <button key={value} aria-pressed={metric === value} onClick={() => changeRange(() => { setMetric(value); setOffset(0) })} className={segment(metric === value)}>{label}</button>
            ))}
          </div>
          <div role="group" aria-label="Período" className="flex rounded-lg border border-white/[0.08] p-0.5">
            {RANGES.map((value) => (
              <button key={value} aria-pressed={days === value} onClick={() => changeRange(() => { setDays(value); setOffset(0) })} className={segment(days === value)}>{value} días</button>
            ))}
          </div>
          <div className="flex items-center">
            <button aria-label="Período anterior" onClick={() => changeRange(() => setOffset((value) => value - 1))} className="flex h-10 w-10 items-center justify-center rounded-lg text-white/50 hover:bg-white/[0.06] hover:text-white"><ChevronLeft className="h-4 w-4" /></button>
            <span className="min-w-32 text-center text-xs tabular-nums text-white/60">{rangeLabel}</span>
            <button aria-label="Período siguiente" onClick={() => changeRange(() => setOffset((value) => value + 1))} className="flex h-10 w-10 items-center justify-center rounded-lg text-white/50 hover:bg-white/[0.06] hover:text-white"><ChevronRight className="h-4 w-4" /></button>
            {offset !== 0 && <button onClick={() => changeRange(() => setOffset(0))} className="min-h-10 rounded-lg px-2 text-xs text-quepia-cyan hover:bg-white/[0.06]">Hoy</button>}
          </div>
        </div>
      </div>

      {loading ? <EmptyState>Cargando el equipo…</EmptyState> : (
        <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-white/[0.08] text-white/45">
                <th className="sticky left-0 z-10 min-w-32 bg-[#0a0a0a] px-3 py-2 text-left font-normal sm:min-w-44">Persona</th>
                {columns.map((column, index) => {
                  const isDate = /^\d/.test(column)
                  const showMonth = isDate && (column === dateKeys[0] || column.endsWith("-01"))
                  return (
                    <th key={column} title={isDate ? columnLabel(column) : undefined} className={cn("px-1 py-2 text-center font-normal", isDate ? "min-w-11" : "min-w-20", column === todayStr && "text-quepia-cyan", index > 0 && column === "undated" && "border-l border-white/[0.08]")}>
                      {isDate ? (
                        <>
                          <span className="block text-[10px]">{formatDateKey(column, { weekday: "short" })}</span>
                          <span className="block whitespace-nowrap">{formatDateKey(column, showMonth ? { day: "numeric", month: "short" } : { day: "numeric" })}</span>
                        </>
                      ) : columnLabel(column)}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-white/[0.05] last:border-0">
                  <th scope="row" className={cn("sticky left-0 z-10 max-w-32 truncate bg-[#0a0a0a] px-3 text-left text-sm font-normal sm:max-w-44", row.id === UNASSIGNED ? "text-white/50" : "text-white/85")}>{row.label}</th>
                  {columns.map((column) => {
                    const count = cells.get(`${row.id}|${column}`)?.length || 0
                    const isSelected = selected?.row === row.id && selected.column === column
                    return (
                      <td key={column} className={cn("p-0 text-center", column === "undated" && "border-l border-white/[0.08]")}>
                        {count === 0 ? <span className="text-white/15">·</span> : (
                          <button
                            aria-label={`${row.label}, ${columnLabel(column)}: ${count === 1 ? "1 tarea" : `${count} tareas`}`}
                            aria-pressed={isSelected}
                            onClick={() => setSelected(isSelected ? null : { row: row.id, column })}
                            className={cn(
                              "h-11 w-full transition-colors hover:bg-white/[0.08]",
                              column === "overdue" ? "text-red-400" : "text-white/80",
                              isSelected && "bg-white/[0.12] ring-1 ring-inset ring-quepia-cyan/60"
                            )}
                          >
                            {count}
                          </button>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-6 max-w-4xl">
        {selected && selectedTasks.length > 0 ? (
          <TaskList
            key={`${selected.row}|${selected.column}`}
            title={`${selectedRow?.label} · ${columnLabel(selected.column)}`}
            items={selectedTasks}
            renderItem={(task) => {
              const deadline = getTaskDeadlineDateKey(task)
              return <TaskListRow key={task.id} task={task} onOpen={onTaskClick} aside={deadline && formatDateKey(deadline)} />
            }}
          />
        ) : !loading && (
          <p className="px-1 text-xs text-white/40">
            Tocá un número para ver esas tareas.{metric === "pending" && " El total suma todo lo pendiente de la persona, también lo que cae fuera de estas fechas."}
          </p>
        )}
      </div>
    </div>
  )
}
