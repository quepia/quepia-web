import { diffDateKeys, getLocalDateKey, getNextYearlyDateKey } from "./task-deadlines"

export interface EfemerideSchedule {
  id: string
  fecha_mes: number
  fecha_dia: number
  dias_anticipacion: number
}

export interface EfemerideReminder<T extends EfemerideSchedule> {
  efemeride: T
  dateKey: string
  /** Año de la próxima vez que ocurre: el 1/1 avisado en diciembre es del año que viene. */
  year: number
  daysLeft: number
}

export function getEfemerideOccurrence(mes: number, dia: number, todayKey = getLocalDateKey()) {
  const dateKey = getNextYearlyDateKey(mes, dia, todayKey)
  return { dateKey, year: Number(dateKey.slice(0, 4)), daysLeft: diffDateKeys(todayKey, dateKey) }
}

/** Efemérides dentro de su plazo de aviso que todavía no se avisaron para ese año. */
export function getDueEfemerideReminders<T extends EfemerideSchedule>(
  efemerides: T[],
  notifiedKeys: Set<string>,
  todayKey = getLocalDateKey(),
): EfemerideReminder<T>[] {
  return efemerides
    .map((efemeride) => ({
      efemeride,
      ...getEfemerideOccurrence(efemeride.fecha_mes, efemeride.fecha_dia, todayKey),
    }))
    .filter(({ efemeride, year, daysLeft }) =>
      daysLeft >= 0
      && daysLeft <= efemeride.dias_anticipacion
      && !notifiedKeys.has(`${efemeride.id}:${year}`))
}
