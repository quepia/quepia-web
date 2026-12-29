/**
 * Textos que el usuario escribió y todavía no confirmó la base, por tarea y campo.
 *
 * Viven fuera del componente para que cambiar de tarea, cerrar la ficha o recibir
 * una lectura del servidor nunca pisen lo que se está escribiendo.
 */
const STORAGE_KEY = "quepia:sistema:task-drafts"

const drafts = new Map<string, string>()
const listeners = new Set<() => void>()
let hydrated = false
let version = 0

const keyOf = (taskId: string, field: string) => `${taskId}:${field}`

function hydrate() {
  if (hydrated || typeof window === "undefined") return
  hydrated = true
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || "{}") as Record<string, unknown>
    for (const [key, value] of Object.entries(saved)) {
      if (typeof value === "string" && !drafts.has(key)) drafts.set(key, value)
    }
  } catch {
    // Sin almacenamiento, los borradores duran lo que dure la pestaña.
  }
}

function commit() {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(drafts)))
    } catch {
      // Ídem: la copia en memoria sigue siendo válida.
    }
  }
  version += 1
  listeners.forEach((listener) => listener())
}

export function getTaskDraft(taskId: string, field: string): string | undefined {
  hydrate()
  return drafts.get(keyOf(taskId, field))
}

export function setTaskDraft(taskId: string, field: string, value: string) {
  hydrate()
  if (drafts.get(keyOf(taskId, field)) === value) return
  drafts.set(keyOf(taskId, field), value)
  commit()
}

/** Con `onlyIfValue`, conserva el borrador si se siguió escribiendo después de enviarlo. */
export function clearTaskDraft(taskId: string, field: string, onlyIfValue?: string) {
  hydrate()
  const key = keyOf(taskId, field)
  if (!drafts.has(key)) return
  if (onlyIfValue !== undefined && drafts.get(key) !== onlyIfValue) return
  drafts.delete(key)
  commit()
}

export function subscribeTaskDrafts(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Instantánea para volver a dibujar cuando cambia cualquier borrador. */
export const getTaskDraftsVersion = () => version
