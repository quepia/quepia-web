import test from "node:test"
import assert from "node:assert/strict"
import { IDS, rpc as serviceRpc } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc, OAUTH_CLIENT_ID } from "./editorial-harness.mjs"

// Regresión: mcp_tasks_get_task leía sistema_task_links.tipo (columna que no
// existe) y toda lectura de tarjeta devolvía tasks_read_failed.
const db = await createEditorialDb()
await grantMcpCapabilities(db, { userId: IDS.admin, clientId: OAUTH_CLIENT_ID, capabilities: ["tasks.read"] })
const client = (await serviceRpc(db, "social_admin_create_client", [IDS.admin, "Camping"])).data.id
const project = (await db.query(
  "INSERT INTO public.sistema_projects(nombre, owner_id, client_id) VALUES ('Camping La Ribera', $1, $2) RETURNING id",
  [IDS.admin, client],
)).rows[0].id
const column = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Publicado', 0) RETURNING id", [project])).rows[0].id
const task = (await db.query(
  `INSERT INTO public.sistema_tasks(project_id, column_id, titulo, deadline, task_type, social_copy, orden)
   VALUES ($1, $2, 'Promos Navidad', '2026-12-10T12:00:00Z', 'carousel', 'Copy', 0) RETURNING id`,
  [project, column],
)).rows[0].id
await db.query("INSERT INTO public.sistema_task_links(task_id, titulo, url) VALUES ($1, 'Drive', 'https://drive.google.com/x')", [task])
await db.query("INSERT INTO public.sistema_subtasks(task_id, titulo, orden) VALUES ($1, 'Revisar copy', 0)", [task])

test("tasks_get_task lee una tarjeta con enlaces y subtareas", async () => {
  const result = await mcpRpc(db, "mcp_tasks_get_task", { task_id: task })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.data.title, "Promos Navidad")
  assert.deepEqual(result.data.links.map(({ url, title }) => ({ url, title })), [{ url: "https://drive.google.com/x", title: "Drive" }])
  assert.equal(result.data.subtasks.length, 1)
  assert.equal(result.data.planned_publish_at, null)
  assert.equal(result.data.project_timezone, "America/Argentina/Cordoba")
})

test("tasks_get_task por búsqueda de título", async () => {
  const result = await mcpRpc(db, "mcp_tasks_get_task", { project_id: project, task_query: "Promos Navidad" })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.data.id, task)
})
