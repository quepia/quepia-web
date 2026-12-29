const DEFAULT_TASK_TIME_ZONE = "America/Argentina/Cordoba"

export interface TaskDeadlineFields {
  deadline?: string | null
  due_date?: string | null
}

export function getDateKeyFromValue(value?: string | null) {
  if (!value) return null
  return value.split("T")[0] || null
}

export function getTaskDeadlineDateKey(task: TaskDeadlineFields) {
  return getDateKeyFromValue(task.deadline) || task.due_date || null
}

export function toTaskDeadlineTimestamp(dateKey?: string | null) {
  return dateKey ? `${dateKey}T12:00:00` : null
}

export function getLocalDateKey(date = new Date(), timeZone = DEFAULT_TASK_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)

  const year = parts.find((part) => part.type === "year")?.value
  const month = parts.find((part) => part.type === "month")?.value
  const day = parts.find((part) => part.type === "day")?.value

  if (!year || !month || !day) {
    return date.toISOString().split("T")[0]
  }

  return `${year}-${month}-${day}`
}

export function compareTaskDeadlines(a: TaskDeadlineFields, b: TaskDeadlineFields) {
  return (getTaskDeadlineDateKey(a) || "").localeCompare(getTaskDeadlineDateKey(b) || "")
}

const PRIORITY_RANK: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 }

/** Urgente primero; a igual prioridad, la que vence antes. */
export function compareTaskPriority<T extends TaskDeadlineFields & { priority: string }>(a: T, b: T) {
  const rank = (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3)
  if (rank !== 0) return rank
  return (getTaskDeadlineDateKey(a) || "9999").localeCompare(getTaskDeadlineDateKey(b) || "9999")
}

export function isTaskDeadlineOverdue(task: TaskDeadlineFields, todayKey = getLocalDateKey()) {
  const deadline = getTaskDeadlineDateKey(task)
  return Boolean(deadline && deadline < todayKey)
}

// Córdoba no tiene horario de verano: el desfase es fijo.
const CORDOBA_OFFSET = "-03:00"
const DAY_MS = 86_400_000

function dateKeyToUtc(dateKey: string) {
  return new Date(`${dateKey}T12:00:00Z`)
}

/** Suma (o resta) días a una clave AAAA-MM-DD sin pasar por la zona del navegador. */
export function shiftDateKey(dateKey: string, days: number) {
  return new Date(dateKeyToUtc(dateKey).getTime() + days * DAY_MS).toISOString().slice(0, 10)
}

/** Días de calendario entre dos claves: positivo si `to` es posterior a `from`. */
export function diffDateKeys(from: string, to: string) {
  return Math.round((dateKeyToUtc(to).getTime() - dateKeyToUtc(from).getTime()) / DAY_MS)
}

export function formatDateKey(dateKey: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) {
  return dateKeyToUtc(dateKey).toLocaleDateString("es-AR", { ...options, timeZone: "UTC" })
}

/** «Hoy», «Mañana», «Ayer» o la fecha corta. */
export function formatRelativeDateKey(dateKey: string, todayKey = getLocalDateKey()) {
  const days = diffDateKeys(todayKey, dateKey)
  if (days === 0) return "Hoy"
  if (days === 1) return "Mañana"
  if (days === -1) return "Ayer"
  const sameYear = dateKey.slice(0, 4) === todayKey.slice(0, 4)
  return formatDateKey(dateKey, sameYear
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "numeric" })
}

export interface CalendarEventDateFields {
  fecha_inicio: string
  todo_el_dia?: boolean | null
}

/**
 * Día en que se muestra un evento. Los de todo el día guardan solo la fecha
 * (a las 00:00 o 12:00 UTC), así que se leen tal cual; los que tienen hora se
 * pasan a la hora de Córdoba.
 */
export function getEventDateKey(event: CalendarEventDateFields) {
  if (event.todo_el_dia !== false) return event.fecha_inicio.split("T")[0]
  return getLocalDateKey(new Date(event.fecha_inicio))
}

/** Hora HH:MM en Córdoba, o null si es de todo el día. */
export function getEventTime(event: CalendarEventDateFields) {
  if (event.todo_el_dia !== false) return null
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: DEFAULT_TASK_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(event.fecha_inicio))
}

export function buildEventTimestamp(dateKey: string, time?: string | null) {
  return time ? `${dateKey}T${time.slice(0, 5)}:00${CORDOBA_OFFSET}` : `${dateKey}T12:00:00Z`
}

/** Próxima vez que cae una fecha anual; si es hoy, devuelve hoy. */
export function getNextYearlyDateKey(month: number, day: number, todayKey = getLocalDateKey()) {
  const thisYear = Number(todayKey.slice(0, 4))
  for (let year = thisYear; year <= thisYear + 8; year += 1) {
    const date = new Date(Date.UTC(year, month - 1, day, 12))
    // El 29 de febrero solo existe en los años bisiestos.
    if (date.getUTCMonth() !== month - 1) continue
    const key = date.toISOString().slice(0, 10)
    if (key >= todayKey) return key
  }
  return `${thisYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}
