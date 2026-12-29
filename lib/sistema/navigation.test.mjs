import assert from "node:assert/strict"
import test from "node:test"
import { resolveDashboardRoute } from "./navigation.ts"

const route = (query, isAdmin = true) => resolveDashboardRoute(new URLSearchParams(query), isAdmin)

test("quien no es admin cae en el dashboard sin dar vueltas", () => {
  assert.deepEqual(route("view=accounting", false), {
    view: "dashboard", projectId: null, section: "production", taskId: null, denied: true,
  })
  assert.equal(route("view=accounting", true).view, "accounting")
})

test("Filtros ahora es Buscar y una sección desconocida va al dashboard", () => {
  assert.equal(route("view=filters").view, "search")
  assert.equal(route("view=no-existe").view, "dashboard")
  assert.equal(route("view=constructor").view, "dashboard")
})

test("abre el proyecto desde los dos formatos de enlace", () => {
  assert.equal(route("project=p1&section=intelligence").section, "intelligence")
  assert.equal(route("projectId=p1&assetId=a1").projectId, "p1")
})

test("una tarea se abre sobre la vista en la que estás", () => {
  assert.deepEqual(route("view=today&taskId=t1"), {
    view: "today", projectId: null, section: "production", taskId: "t1", denied: false,
  })
})
