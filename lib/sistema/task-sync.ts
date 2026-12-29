import type { ColumnWithTasks, Task } from "@/types/sistema"

/**
 * Puente entre la ficha de una tarea y las listas que la muestran. La ficha
 * publica lo que la base confirmó y las listas lo aplican sin volver a pedir todo;
 * a la inversa, la ficha se dibuja al instante con lo que la lista ya tenía.
 *
 * `null` significa que la tarea se eliminó.
 */
export type TaskPatch = Partial<Task> | null

const RECENT_PATCH_MS = 60_000

const listeners = new Set<(taskId: string, patch: TaskPatch) => void>()
let recentPatches: { taskId: string; patch: TaskPatch; at: number }[] = []
const knownTasks = new Map<string, Task>()
const knownSiblings = new Map<string, string[]>()

export function publishTaskPatch(taskId: string, patch: TaskPatch) {
  const now = Date.now()
  recentPatches = [...recentPatches.filter((entry) => now - entry.at < RECENT_PATCH_MS), { taskId, patch, at: now }]
  const known = knownTasks.get(taskId)
  if (known) {
    if (patch) knownTasks.set(taskId, mergeTaskPatch(known, patch))
    else knownTasks.delete(taskId)
  }
  listeners.forEach((listener) => listener(taskId, patch))
}

export function subscribeTaskPatches(listener: (taskId: string, patch: TaskPatch) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function mergeTaskPatch<T extends Task>(task: T, patch: Partial<Task>): T {
  const next = { ...task, ...patch }
  // Las listas guardan la miniatura de YouTube ya firmada: no volver a la ruta privada.
  const before = task.type_metadata?.youtube
  const after = patch.type_metadata?.youtube
  if (after && typeof after === "object") {
    const samePath = before?.thumbnail_path && before.thumbnail_path === after.thumbnail_path
    const reference = after.thumbnail_url
    next.type_metadata = {
      ...patch.type_metadata,
      youtube: {
        ...after,
        thumbnail_url: samePath
          ? before.thumbnail_url
          : typeof reference === "string" && /^https?:\/\//i.test(reference) ? reference : null,
      },
    }
  }
  return next
}

export function applyTaskPatchToList<T extends Task>(tasks: T[], taskId: string, patch: TaskPatch): T[] {
  if (!tasks.some((task) => task.id === taskId)) return tasks
  if (!patch) return tasks.filter((task) => task.id !== taskId)
  return tasks.map((task) => task.id === taskId ? mergeTaskPatch(task, patch) : task)
}

export function applyTaskPatchToColumns(columns: ColumnWithTasks[], taskId: string, patch: TaskPatch): ColumnWithTasks[] {
  const source = columns.find((column) => column.tasks.some((task) => task.id === taskId))
  if (!source) return columns
  const targetId = patch?.column_id
  if (!targetId || targetId === source.id || !columns.some((column) => column.id === targetId)) {
    return columns.map((column) => column === source
      ? { ...column, tasks: applyTaskPatchToList(column.tasks, taskId, patch) }
      : column)
  }
  const moved = mergeTaskPatch(source.tasks.find((task) => task.id === taskId)!, patch!)
  return columns.map((column) => {
    if (column === source) return { ...column, tasks: column.tasks.filter((task) => task.id !== taskId) }
    if (column.id !== targetId) return column
    return { ...column, tasks: [...column.tasks, moved].sort((a, b) => a.orden - b.orden) }
  })
}

/** Una lectura que salió antes de un cambio confirmado no puede deshacerlo. */
export function applyRecentTaskPatches(columns: ColumnWithTasks[], loadStartedAt: number): ColumnWithTasks[] {
  return recentPatches
    .filter((entry) => entry.at >= loadStartedAt)
    .reduce((current, entry) => applyTaskPatchToColumns(current, entry.taskId, entry.patch), columns)
}

export function rememberTasks(tasks: Task[]) {
  tasks.forEach((task) => knownTasks.set(task.id, task))
}

/**
 * Las tarjetas traen la descripción recortada y casi nada de `type_metadata`:
 * completan una tarea ya conocida, pero nunca la reemplazan. Así la ficha no
 * abre con un texto incompleto que alguien pueda guardar encima del original.
 */
export function rememberColumns(columns: ColumnWithTasks[]) {
  columns.forEach((column) => {
    column.tasks.forEach((task) => {
      const known = knownTasks.get(task.id)
      if (!known) return
      const card: Partial<Task> = { ...task }
      delete card.descripcion
      delete card.type_metadata
      knownTasks.set(task.id, { ...known, ...card })
    })
    knownSiblings.set(column.id, column.tasks.map((task) => task.id))
  })
}

export function getKnownTask(taskId?: string) {
  return taskId ? knownTasks.get(taskId) || null : null
}

export function getKnownSiblingIds(taskId: string, columnId?: string | null) {
  const ids = columnId ? knownSiblings.get(columnId) : undefined
  return ids?.includes(taskId) ? ids : null
}
