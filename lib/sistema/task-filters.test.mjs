import assert from "node:assert/strict"
import test from "node:test"
import { projectModule } from "../../scripts/lib/load-project-module.mjs"

const { EMPTY_TASK_FILTERS, filterTasks, isReferenceColumn } = projectModule("lib/sistema/task-filters.ts")

const task = (changes) => ({
  titulo: "Reel", descripcion: null, labels: null, priority: "P3", completed: false,
  project_id: "p1", assignee_id: null, project: { nombre: "Turismo" }, column: { nombre: "EDICIÓN" }, ...changes,
})
const search = (tasks, changes) => filterTasks(tasks, { ...EMPTY_TASK_FILTERS, ...changes }).map((t) => t.titulo)

test("busca por columna, proyecto y responsable sin tildes", () => {
  const tasks = [task({ titulo: "A" }), task({ titulo: "B", column: { nombre: "IDEAS" }, assignee: { nombre: "José" }, assignee_id: "u1" })]
  assert.deepEqual(search(tasks, { query: "edicion turismo" }), ["A"])
  assert.deepEqual(search(tasks, { query: "jose" }), ["B"])
})

test("filtra lo que no tiene responsable ni fecha", () => {
  const tasks = [task({ titulo: "A", deadline: "2026-12-30T12:00:00Z" }), task({ titulo: "B" }), task({ titulo: "C", assignee_id: "u1" })]
  assert.deepEqual(search(tasks, { assigneeId: "none", date: "without" }), ["B"])
})

test("ordena pendiente y urgente primero sin tocar la lista original", () => {
  const tasks = [task({ titulo: "hecha", priority: "P1", completed: true }), task({ titulo: "media" }), task({ titulo: "urgente", priority: "P1" })]
  assert.deepEqual(search(tasks, {}), ["urgente", "media", "hecha"])
  assert.equal(tasks[0].titulo, "hecha")
})

test("reconoce las columnas de ideas", () => {
  assert.ok(isReferenceColumn("CUENTAS DE INSPIRACIÓN"))
  assert.ok(isReferenceColumn("BACKUPS MENSUALES"))
  assert.ok(!isReferenceColumn("EDICION"))
})
