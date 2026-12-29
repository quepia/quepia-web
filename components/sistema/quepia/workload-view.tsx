"use client"

import { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { compareTaskPriority, formatDateKey, getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { SistemaUser } from "@/types/sistema"
import { Button, IconButton, Loading, Page, PageHeader, Segmented, SURFACE } from "@/components/sistema/ui"
import { TaskList, TaskListRow } from "./task-list-row"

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

  const changeRange = (update: () => void) => {
    update()
    setSelected(null)
  }

  return (
    <Page wide>
      <PageHeader
        title="Carga"
        description={metric === "pending" ? "Tareas pendientes de cada persona, según el día en que vencen" : "Tareas que terminó cada persona por día"}
        actions={
          <>
            <Segmented
              label="Qué contar"
              items={[{ id: "pending", label: "Pendiente" }, { id: "completed", label: "Completado" }]}
              value={metric}
              onChange={(value) => changeRange(() => { setMetric(value); setOffset(0) })}
            />
            <Segmented
              label="Período"
              items={RANGES.map((value) => ({ id: String(value), label: `${value} días` }))}
              value={String(days)}
              onChange={(value) => changeRange(() => { setDays(Number(value)); setOffset(0) })}
            />
            <div className="flex items-center">
              <IconButton label="Período anterior" onClick={() => changeRange(() => setOffset((value) => value - 1))}><ChevronLeft className="h-4 w-4" /></IconButton>
              <span className="min-w-36 text-center text-[13px] tabular-nums text-sys-soft">{rangeLabel}</span>
              <IconButton label="Período siguiente" onClick={() => changeRange(() => setOffset((value) => value + 1))}><ChevronRight className="h-4 w-4" /></IconButton>
              {offset !== 0 && <Button variant="ghost" onClick={() => changeRange(() => setOffset(0))} className="px-2">Hoy</Button>}
            </div>
          </>
        }
      />

      {loading ? <Loading label="Cargando el equipo" /> : (
        <div className={cn(SURFACE, "overflow-x-auto")}>
          <table className="w-full border-separate border-spacing-0 text-[13px] tabular-nums [&_tbody_tr:not(:last-child)>*]:border-b [&_tbody_tr>*]:border-sys-line/60 [&_thead_th]:border-b [&_thead_th]:border-sys-line">
            <thead>
              <tr className="text-[12px] text-sys-dim">
                <th className="sticky left-0 z-10 min-w-32 bg-sys-column px-3 py-2 text-left align-bottom font-normal sm:min-w-44">Persona</th>
                {columns.map((column, index) => {
                  const isDate = /^\d/.test(column)
                  const showMonth = isDate && (column === dateKeys[0] || column.endsWith("-01"))
                  return (
                    <th key={column} title={isDate ? columnLabel(column) : undefined} className={cn("px-1 py-2 text-center align-bottom font-normal", isDate ? "min-w-11" : "min-w-20", column === todayStr && "bg-sys-card font-semibold text-sys-strong", index > 0 && column === "undated" && "border-l")}>
                      {isDate ? (
                        <>
                          <span className="block text-[11px]">{column === todayStr ? "hoy" : formatDateKey(column, { weekday: "short" })}</span>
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
                <tr key={row.id}>
                  <th scope="row" className={cn("sticky left-0 z-10 max-w-32 truncate bg-sys-column px-3 text-left font-normal sm:max-w-44", row.id === UNASSIGNED ? "text-sys-dim" : "text-sys-strong")}>{row.label}</th>
                  {columns.map((column) => {
                    const count = cells.get(`${row.id}|${column}`)?.length || 0
                    const isSelected = selected?.row === row.id && selected.column === column
                    return (
                      <td key={column} className={cn("h-10 p-0 text-center", column === todayStr && "bg-sys-card", column === "undated" && "border-l")}>
                        {count === 0 ? <span className="text-sys-dim/60">·</span> : (
                          <button
                            aria-label={`${row.label}, ${columnLabel(column)}: ${count === 1 ? "1 tarea" : `${count} tareas`}`}
                            aria-pressed={isSelected}
                            onClick={() => setSelected(isSelected ? null : { row: row.id, column })}
                            className={cn(
                              "h-10 w-full transition-colors hover:bg-sys-hover",
                              column === "overdue" ? "text-sys-danger" : "text-sys-strong",
                              column === "total" && "font-semibold",
                              isSelected && "bg-sys-line hover:bg-sys-line"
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

      <div className="mt-6 max-w-5xl">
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
          <p className="max-w-[75ch] text-[12px] text-sys-dim">
            Tocá un número para ver esas tareas.{metric === "pending" && " El total suma todo lo pendiente de la persona, también lo que cae fuera de estas fechas."}
          </p>
        )}
      </div>
    </Page>
  )
}
