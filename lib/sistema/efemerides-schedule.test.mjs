import assert from "node:assert/strict"
import test from "node:test"
import { projectModule } from "../../scripts/lib/load-project-module.mjs"

const { getDueEfemerideReminders, getEfemerideOccurrence } = projectModule("lib/sistema/efemerides-schedule.ts")

const anioNuevo = { id: "an", fecha_mes: 1, fecha_dia: 1, dias_anticipacion: 14 }
const finDeAnio = { id: "fa", fecha_mes: 12, fecha_dia: 31, dias_anticipacion: 7 }

test("Año Nuevo se avisa en diciembre, con el año que viene", () => {
  const due = getDueEfemerideReminders([anioNuevo], new Set(), "2026-12-20")
  assert.equal(due.length, 1)
  assert.equal(due[0].year, 2027)
  assert.equal(due[0].daysLeft, 12)
})

test("no repite el aviso ya registrado para ese año", () => {
  assert.equal(getDueEfemerideReminders([anioNuevo], new Set(["an:2027"]), "2026-12-29").length, 0)
  assert.equal(getDueEfemerideReminders([anioNuevo], new Set(["an:2026"]), "2026-12-29").length, 1)
})

test("respeta los días de anticipación", () => {
  assert.equal(getDueEfemerideReminders([finDeAnio], new Set(), "2026-12-23").length, 0)
  assert.equal(getDueEfemerideReminders([finDeAnio], new Set(), "2026-12-24").length, 1)
})

test("la efeméride de hoy no salta al año que viene", () => {
  assert.deepEqual(getEfemerideOccurrence(12, 31, "2026-12-31"), { dateKey: "2026-12-31", year: 2026, daysLeft: 0 })
})
