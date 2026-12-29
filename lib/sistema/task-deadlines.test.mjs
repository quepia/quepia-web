import assert from "node:assert/strict"
import test from "node:test"
import {
  buildEventTimestamp, compareTaskPriority, diffDateKeys, formatRelativeDateKey, getEventDateKey, getEventTime,
  getLocalDateKey, getNextYearlyDateKey, shiftDateKey,
} from "./task-deadlines.ts"

test("después de las 21 en Córdoba sigue siendo hoy", () => {
  assert.equal(getLocalDateKey(new Date("2026-12-30T01:30:00Z")), "2026-12-29")
})

test("los eventos de todo el día conservan su fecha, guardados a las 00:00 o a las 12:00 UTC", () => {
  assert.equal(getEventDateKey({ fecha_inicio: "2026-12-01T00:00:00+00:00", todo_el_dia: true }), "2026-12-01")
  assert.equal(getEventDateKey({ fecha_inicio: "2026-12-01T12:00:00+00:00", todo_el_dia: true }), "2026-12-01")
  assert.equal(getEventTime({ fecha_inicio: "2026-12-01T12:00:00+00:00", todo_el_dia: true }), null)
})

test("un evento con hora va y vuelve sin cambiar de día ni de hora", () => {
  const stored = new Date(buildEventTimestamp("2026-12-31", "22:15")).toISOString()
  assert.equal(stored, "2027-01-01T01:15:00.000Z")
  assert.equal(getEventDateKey({ fecha_inicio: stored, todo_el_dia: false }), "2026-12-31")
  assert.equal(getEventTime({ fecha_inicio: stored, todo_el_dia: false }), "22:15")
})

test("suma y resta días cruzando meses y años", () => {
  assert.equal(shiftDateKey("2026-12-31", 1), "2027-01-01")
  assert.equal(shiftDateKey("2028-03-01", -1), "2028-02-29")
  assert.equal(diffDateKeys("2026-12-29", "2027-01-01"), 3)
  assert.equal(diffDateKeys("2026-12-29", "2026-12-28"), -1)
})

test("Hoy, Mañana y Ayer salen del calendario, no de las horas que faltan", () => {
  assert.equal(formatRelativeDateKey("2026-12-29", "2026-12-29"), "Hoy")
  assert.equal(formatRelativeDateKey("2026-12-30", "2026-12-29"), "Mañana")
  assert.equal(formatRelativeDateKey("2026-12-28", "2026-12-29"), "Ayer")
})

test("la efeméride de hoy es hoy y la de enero se ve desde diciembre", () => {
  assert.equal(getNextYearlyDateKey(12, 29, "2026-12-29"), "2026-12-29")
  assert.equal(getNextYearlyDateKey(1, 1, "2026-12-29"), "2027-01-01")
  assert.equal(getNextYearlyDateKey(2, 29, "2026-12-29"), "2028-02-29")
})

test("lo urgente va primero", () => {
  const order = ["P3", "P1", "P4", "P2"].map((priority) => ({ priority })).sort(compareTaskPriority)
  assert.deepEqual(order.map((task) => task.priority), ["P1", "P2", "P3", "P4"])
})
