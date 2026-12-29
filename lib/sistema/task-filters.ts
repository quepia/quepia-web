import { compareTaskPriority, getTaskDeadlineDateKey } from "./task-deadlines"

export interface FilterableTask {
  titulo: string
  descripcion?: string | null
  social_copy?: string | null
  labels?: string[] | null
  priority: string
  completed: boolean
  deadline?: string | null
  due_date?: string | null
  project_id: string
  assignee_id?: string | null
  project?: { nombre: string } | null
  assignee?: { nombre: string } | null
  column?: { nombre: string } | null
}

export interface TaskFilters {
  query: string
  priority: string
  status: "all" | "pending" | "completed"
  projectId: string
  /** Id de la persona, "all" o "none" para las que no tienen responsable. */
  assigneeId: string
  date: "all" | "with" | "without"
}

export const EMPTY_TASK_FILTERS: TaskFilters = {
  query: "",
  priority: "all",
  status: "all",
  projectId: "all",
  assigneeId: "all",
  date: "all",
}

/** Sin tildes ni mayúsculas: «edicion» encuentra «EDICIÓN». */
export function normalizeText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
}

function searchableText(task: FilterableTask) {
  return normalizeText([
    task.titulo,
    task.project?.nombre,
    task.assignee?.nombre,
    task.column?.nombre,
    ...(task.labels || []),
    task.descripcion,
    task.social_copy,
  ].filter(Boolean).join("\n"))
}

/** Tienen que aparecer todas las palabras, en cualquier campo y orden. */
export function filterTasks<T extends FilterableTask>(tasks: T[], filters: TaskFilters): T[] {
  const words = normalizeText(filters.query).split(/\s+/).filter(Boolean)

  const matches = tasks.filter((task) => {
    if (filters.priority !== "all" && task.priority !== filters.priority) return false
    if (filters.status !== "all" && task.completed !== (filters.status === "completed")) return false
    if (filters.projectId !== "all" && task.project_id !== filters.projectId) return false
    if (filters.assigneeId === "none" && task.assignee_id) return false
    if (filters.assigneeId !== "all" && filters.assigneeId !== "none" && task.assignee_id !== filters.assigneeId) return false
    if (filters.date !== "all" && Boolean(getTaskDeadlineDateKey(task)) !== (filters.date === "with")) return false
    if (words.length === 0) return true
    const text = searchableText(task)
    return words.every((word) => text.includes(word))
  })

  const inTitle = new Set(words.length === 0 ? [] : matches.filter((task) => {
    const title = normalizeText(task.titulo)
    return words.every((word) => title.includes(word))
  }))

  // Primero lo pendiente, después lo que coincide en el título y lo más urgente.
  return matches.sort((a, b) =>
    Number(a.completed) - Number(b.completed)
    || Number(inTitle.has(b)) - Number(inTitle.has(a))
    || compareTaskPriority(a, b))
}

/** Columnas que guardan ideas y referencias: no son trabajo para agendar. */
export function isReferenceColumn(name?: string | null) {
  return /\b(ideas?|inspiracion|backups?|referencias?)\b/.test(normalizeText(name || ""))
}
