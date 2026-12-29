const TIME_ZONE = "America/Argentina/Cordoba"

/** Instante ISO → valor de un `datetime-local`, en hora de Córdoba. */
export function toDateTimeInput(value?: string | null) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).map(({ type, value: part }) => [type, part]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** Valor de un `datetime-local` en hora de Córdoba (UTC−3, sin horario de verano) → ISO. */
export function fromDateTimeInput(value?: string | null) {
  if (!value) return null
  const date = new Date(`${value.slice(0, 16)}:00-03:00`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Fecha civil (`AAAA-MM-DD…`) → `D/M/AAAA`, sin pasar por UTC. */
export function formatCivilDate(value?: string | null, options?: Intl.DateTimeFormatOptions) {
  const [year, month, day] = (value || "").slice(0, 10).split("-").map(Number)
  if (!year || !month || !day) return ""
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("es-AR", { ...options, timeZone: "UTC" })
}
