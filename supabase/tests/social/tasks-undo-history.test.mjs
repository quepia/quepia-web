// Regresiones de la auditoría del 29/12/2026: borrado de tarjetas con
// historial, vencimientos que no se quitaban y deshacer que se llevaba trabajo
// posterior. Todo corre con los triggers reales del tablero.
import test from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { IDS } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc } from "./editorial-harness.mjs"

const db = await createEditorialDb()
await grantMcpCapabilities(db)

const sql = async (query, params = []) => (await db.query(query, params)).rows
const one = async (query, params = []) => (await sql(query, params))[0]
const call = (name, arg) => mcpRpc(db, `mcp_${name}`, arg)
const act = async (name, arg) => {
  const result = await call(name, { idempotency_key: randomUUID(), ...arg })
  assert.equal(result.ok, true, JSON.stringify(result.error))
  return result
}
const undo = (operation) => call("tasks_void_operation", { operation_id: operation.data.operation_id })
const exists = async (table, id) => (await sql(`SELECT 1 FROM public.${table} WHERE id = $1`, [id])).length === 1
const kinds = (result) => (result.error?.details?.blockers ?? []).map((item) => item.kind).sort()

const project = (await one(
  "INSERT INTO public.sistema_projects(nombre, owner_id) VALUES ('Camping', $1) RETURNING id", [IDS.admin])).id
const column = async (nombre, orden = 0) => (await one(
  "INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, $2, $3) RETURNING id", [project, nombre, orden])).id
const todo = await column("Por producir")
const ready = await column("Listo", 1)
const card = async (titulo, extra = {}) => (await act("tasks_create_task", { project_id: project, column_id: todo, title: titulo, ...extra }))
const cardRow = (id) => one("SELECT * FROM public.sistema_tasks WHERE id = $1", [id])

async function batch(operations) {
  const preview = await call("tasks_preview_batch_update", { operations })
  assert.equal(preview.ok, true, JSON.stringify(preview.error))
  return act("tasks_apply_batch_update", { operations, preview_token: preview.data.preview_token })
}

// ---------------------------------------------------------------- historial

test("una tarjeta editada por MCP se puede borrar y su historial queda", async () => {
  const id = (await card("Borrable")).data.entity_id
  await act("tasks_update_task", { task_id: id, priority: "P1" })
  const before = await sql("SELECT * FROM public.sistema_kanban_change_log WHERE task_id = $1", [id])
  assert.equal(before.length, 1)
  await sql("DELETE FROM public.sistema_tasks WHERE id = $1", [id])
  assert.equal(await exists("sistema_tasks", id), false)
  assert.deepEqual(await sql("SELECT * FROM public.sistema_kanban_change_log WHERE task_id = $1", [id]), before)
})

test("«Limpiar completadas» borra varias con historial, y también un proyecto entero", async () => {
  const other = (await one("INSERT INTO public.sistema_projects(nombre, owner_id) VALUES ('Se borra', $1) RETURNING id", [IDS.admin])).id
  const col = (await one("INSERT INTO public.sistema_columns(project_id, nombre) VALUES ($1, 'A') RETURNING id", [other])).id
  for (const title of ["Uno", "Dos"]) {
    const id = (await act("tasks_create_task", { project_id: other, column_id: col, title })).data.entity_id
    await act("tasks_update_task", { task_id: id, completed: true })
  }
  await sql("DELETE FROM public.sistema_tasks WHERE project_id = $1 AND completed AND titulo = 'Uno'", [other])
  await sql("DELETE FROM public.sistema_projects WHERE id = $1", [other])
  assert.equal((await sql("SELECT 1 FROM public.sistema_kanban_change_log WHERE project_id = $1", [other])).length, 2)
})

test("borrar a la persona que hizo el cambio no toca el historial, que sigue siendo inalterable", async () => {
  const user = randomUUID()
  await sql("INSERT INTO public.sistema_users(id, email, nombre, role, is_active, is_authorized) VALUES ($1, 'x@quepia.test', 'Exintegrante', 'member', true, true)", [user])
  const row = await one(
    `INSERT INTO public.sistema_kanban_change_log(project_id, task_id, actor_id, actor_name, source, before_state, after_state)
     VALUES ($1, $2, $3, 'Exintegrante', 'web', '{}', '{}') RETURNING id`, [project, (await card("Con autor")).data.entity_id, user])
  await sql("DELETE FROM public.sistema_users WHERE id = $1", [user])
  assert.equal((await one("SELECT actor_id FROM public.sistema_kanban_change_log WHERE id = $1", [row.id])).actor_id, user)
  await assert.rejects(sql("DELETE FROM public.sistema_kanban_change_log WHERE id = $1", [row.id]), { code: "55000" })
  await assert.rejects(sql("UPDATE public.sistema_kanban_change_log SET reason = 'x' WHERE id = $1", [row.id]), { code: "55000" })
})

// ------------------------------------------------------------- vencimientos

test("quitar el vencimiento lo quita: edición, lote y deshacer", async () => {
  const id = (await card("Con fecha")).data.entity_id
  const set = await act("tasks_update_task", { task_id: id, deadline: "2026-12-12T18:00:00-03:00" })
  assert.equal((await undo(set)).data.status, "voided")
  assert.equal((await cardRow(id)).deadline, null, "deshacer")
  assert.equal((await cardRow(id)).due_date, null)

  await act("tasks_update_task", { task_id: id, deadline: "2026-12-12T18:00:00-03:00" })
  const clear = await act("tasks_update_task", { task_id: id, deadline: null })
  assert.equal((await cardRow(id)).deadline, null, "edición")
  assert.equal((await cardRow(id)).due_date, null)
  assert.equal((await undo(clear)).data.status, "voided")
  assert.equal((await cardRow(id)).deadline.toISOString(), "2026-12-12T21:00:00.000Z", "vuelve con su hora")

  await batch([{ task_id: id, changes: { deadline: null } }])
  assert.equal((await cardRow(id)).deadline, null, "lote")
})

test("la web sigue igual: escribe ambos campos, o sólo due_date", async () => {
  const id = (await card("Desde la web")).data.entity_id
  const update = (deadline, due) => sql("UPDATE public.sistema_tasks SET deadline = $2, due_date = $3 WHERE id = $1", [id, deadline, due])
  await update("2026-12-10T12:00:00Z", "2026-12-10")
  let row = await cardRow(id)
  assert.equal(row.deadline.toISOString(), "2026-12-10T12:00:00.000Z")
  assert.equal(row.due_date.toISOString().slice(0, 10), "2026-12-10")
  await update(null, null)
  row = await cardRow(id)
  assert.deepEqual([row.deadline, row.due_date], [null, null])
  await sql("UPDATE public.sistema_tasks SET due_date = '2026-12-11' WHERE id = $1", [id])
  row = await cardRow(id)
  assert.equal(row.deadline.toISOString().slice(0, 10), "2026-12-11")
  // Mismo instante con su fecha espejo (UTC): no se pierde la hora.
  await sql("UPDATE public.sistema_tasks SET deadline = '2026-12-12T21:30:00-03:00' WHERE id = $1", [id])
  await update("2026-12-12T21:30:00-03:00", "2026-12-13")
  assert.equal((await cardRow(id)).deadline.toISOString(), "2026-12-13T00:30:00.000Z")
  const inserted = await one("INSERT INTO public.sistema_tasks(project_id, column_id, titulo, due_date) VALUES ($1, $2, 'Alta', '2026-12-20') RETURNING deadline", [project, todo])
  assert.equal(inserted.deadline.toISOString().slice(0, 10), "2026-12-20")
})

// ----------------------------------------------------------------- deshacer

const LATER_WORK = {
  sistema_assets: (id) => sql("INSERT INTO public.sistema_assets(task_id, project_id, nombre, created_by) VALUES ($1, $2, 'reel.mp4', $3)", [id, project, IDS.admin]),
  sistema_comments: (id) => sql("INSERT INTO public.sistema_comments(task_id, user_id, contenido) VALUES ($1, $2, 'Ojo con esto')", [id, IDS.admin]),
  sistema_subtasks: (id) => sql("INSERT INTO public.sistema_subtasks(task_id, titulo) VALUES ($1, 'Grabar')", [id]),
  sistema_task_links: (id) => sql("INSERT INTO public.sistema_task_links(task_id, titulo, url) VALUES ($1, 'Ref', 'https://x.test')", [id]),
  sistema_client_notification_schedules: (id) => sql("INSERT INTO public.sistema_client_notification_schedules(task_id, project_id) VALUES ($1, $2)", [id, project]),
  sistema_calendar_events: (id) => sql("INSERT INTO public.sistema_calendar_events(project_id, task_id, titulo, fecha_inicio, created_by) VALUES ($1, $2, 'Rodaje', now(), $3)", [project, id, IDS.admin]),
  sistema_zernio_publications: (id) => sql(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids)
     VALUES ($1, $2, gen_random_uuid(), $3, 'scheduled', now() + interval '1 day', ARRAY[]::TEXT[])`, [project, id, randomUUID()]),
}

for (const [table, add] of Object.entries(LATER_WORK)) {
  test(`anular una creación no se lleva ${table}`, async () => {
    const created = await card(`Con ${table}`)
    const id = created.data.entity_id
    await add(id)
    const result = await undo(created)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, "undo_blocked")
    assert.ok(kinds(result).includes(table), JSON.stringify(result.error))
    assert.equal(result.error.details.blockers[0].task_id, id)
    assert.equal(await exists("sistema_tasks", id), true)
    assert.equal((await sql(`SELECT 1 FROM public.${table} WHERE task_id = $1`, [id])).length, 1)
    assert.equal((await one("SELECT status FROM private.mcp_operations WHERE id = $1", [created.data.operation_id])).status, "committed")
  })
}

test("en un lote, una sola tarjeta con trabajo frena todo y dice cuál", async () => {
  const created = await act("tasks_create_tasks_batch", { project_id: project, column_id: todo, tasks: [{ title: "L1" }, { title: "L2" }, { title: "L3" }] })
  const ids = created.data.result.tasks.map((task) => task.task_id)
  await LATER_WORK.sistema_assets(ids[1])
  const result = await undo(created)
  assert.equal(result.error.code, "undo_blocked")
  assert.deepEqual(result.error.details.blockers.map((item) => [item.task_id, item.kind, item.count]), [[ids[1], "sistema_assets", 1]])
  for (const id of ids) assert.equal(await exists("sistema_tasks", id), true)
  await sql("DELETE FROM public.sistema_assets WHERE task_id = $1", [ids[1]])
  assert.equal((await undo(created)).data.status, "voided")
  for (const id of ids) assert.equal(await exists("sistema_tasks", id), false)
})

test("una creación editada después no se anula; sin cambios sí, y limpia sus notificaciones", async () => {
  const edited = await card("Editada")
  await sql("UPDATE public.sistema_tasks SET link = 'https://drive.test/guion' WHERE id = $1", [edited.data.entity_id])
  assert.equal((await undo(edited)).error.code, "undo_superseded")

  const clean = await card("Limpia")
  const id = clean.data.entity_id
  for (const data of [{ taskId: id }, { task_id: id }]) {
    await sql("INSERT INTO public.sistema_notifications(user_id, type, title, link, data) VALUES ($1, 'comment', 'Te asignaron', $2, $3)", [IDS.member, `/sistema?taskId=${id}`, data])
  }
  const other = await card("Otra")
  await sql("INSERT INTO public.sistema_notifications(user_id, type, title, data) VALUES ($1, 'comment', 'Otra', $2)", [IDS.member, { taskId: other.data.entity_id }])
  assert.equal((await undo(clean)).data.status, "voided")
  assert.equal((await sql("SELECT 1 FROM public.sistema_notifications WHERE data::text LIKE $1", [`%${id}%`])).length, 0)
  assert.equal((await sql("SELECT 1 FROM public.sistema_notifications WHERE data->>'taskId' = $1", [other.data.entity_id])).length, 1)
})

test("un aviso enviado por MCP también bloquea; anulado el aviso, se puede anular la tarjeta", async () => {
  const created = await card("Con aviso")
  const id = created.data.entity_id
  const post = await act("tasks_post_update", { task_id: id, message: "Lista", recipient_id: IDS.member })
  assert.equal((await undo(created)).error.code, "undo_blocked")
  assert.equal((await undo(post)).data.status, "voided")
  assert.equal((await undo(created)).data.status, "voided")
  assert.equal((await sql("SELECT 1 FROM public.sistema_notifications WHERE data->>'task_id' = $1", [id])).length, 0)
})

test("anular un proyecto no arrastra subproyectos, columnas ni miembros agregados después", async () => {
  const parent = await act("tasks_create_project", { name: `Padre ${randomUUID()}` })
  const id = parent.data.entity_id
  const child = await act("tasks_create_project", { name: "Hijo", parent_project_id: id })
  let result = await undo(parent)
  assert.equal(result.error.code, "undo_blocked")
  assert.deepEqual(kinds(result), ["sistema_projects"])
  assert.equal((await undo(child)).data.status, "voided")

  const extra = await act("tasks_create_column", { project_id: id, name: "Agregada" })
  await sql("INSERT INTO public.sistema_project_members(project_id, user_id) VALUES ($1, $2)", [id, IDS.member])
  result = await undo(parent)
  assert.deepEqual(kinds(result), ["sistema_columns", "sistema_project_members"])
  assert.equal((await undo(extra)).data.status, "voided")
  await sql("DELETE FROM public.sistema_project_members WHERE project_id = $1 AND user_id = $2", [id, IDS.member])
  assert.equal((await undo(parent)).data.status, "voided")
  assert.equal(await exists("sistema_projects", id), false)
})

test("subtareas: no pisa lo que cambió una persona", async () => {
  const id = (await card("Con subtareas")).data.entity_id
  const added = await act("tasks_add_subtasks", { task_id: id, subtasks: [{ title: "Guion" }] })
  const subtask = added.data.entity_id
  const done = await act("tasks_update_subtask", { subtask_id: subtask, completed: true })
  await sql("UPDATE public.sistema_subtasks SET titulo = 'Guion final' WHERE id = $1", [subtask])
  for (const operation of [done, added]) {
    const result = await undo(operation)
    assert.equal(result.error?.code, "undo_superseded")
    assert.equal(result.error.details.blockers[0].id, subtask)
  }
  assert.equal((await one("SELECT titulo FROM public.sistema_subtasks WHERE id = $1", [subtask])).titulo, "Guion final")
  await sql("UPDATE public.sistema_subtasks SET titulo = 'Guion' WHERE id = $1", [subtask])
  assert.equal((await undo(done)).data.status, "voided")
  assert.equal((await undo(added)).data.status, "voided")
})

test("operaciones anteriores al arreglo: se comparan con lo que quedó registrado", async () => {
  const forget = (operation) => sql("UPDATE private.mcp_operation_undo SET after_snapshot = NULL WHERE operation_id = $1", [operation.data.operation_id])
  const id = (await card("Vieja")).data.entity_id
  const added = await act("tasks_add_subtasks", { task_id: id, subtasks: [{ title: "A", assignee_id: IDS.member }] })
  await forget(added)
  await sql("UPDATE public.sistema_subtasks SET completed = true WHERE id = $1", [added.data.entity_id])
  assert.equal((await undo(added)).error?.code, "undo_superseded")
  await sql("UPDATE public.sistema_subtasks SET completed = false WHERE id = $1", [added.data.entity_id])
  assert.equal((await undo(added)).data.status, "voided")

  const update = await act("tasks_update_task", { task_id: id, priority: "P1" })
  await forget(update)
  await sql("UPDATE public.sistema_tasks SET titulo = 'Vieja, corregida' WHERE id = $1", [id])
  assert.equal((await undo(update)).error?.code, "undo_superseded")
})

test("se pueden deshacer dos cambios seguidos, del último al primero", async () => {
  const created = await card("Cadena")
  const id = created.data.entity_id
  const first = await act("tasks_update_task", { task_id: id, priority: "P1" })
  const second = await act("tasks_update_task", { task_id: id, priority: "P2", column_id: ready })
  assert.equal((await undo(first)).error.code, "undo_superseded")
  for (const operation of [second, first, created]) assert.equal((await undo(operation)).data?.status, "voided")
  assert.equal(await exists("sistema_tasks", id), false)
})

test("etiquetas vacías no rompen el deshacer", async () => {
  const id = (await card("Sin etiquetas")).data.entity_id
  await sql("UPDATE public.sistema_tasks SET labels = NULL WHERE id = $1", [id])
  const update = await act("tasks_update_task", { task_id: id, priority: "P2" })
  assert.equal((await undo(update)).data?.status, "voided")
  assert.equal((await cardRow(id)).labels, null)
})

test("deshacer dependencias no deja un círculo", async () => {
  const [a, b] = [(await card("A")).data.entity_id, (await card("B")).data.entity_id]
  await act("tasks_set_dependencies", { task_id: a, depends_on_task_ids: [b] })
  const removed = await act("tasks_set_dependencies", { task_id: a, depends_on_task_ids: [] })
  const inverse = await act("tasks_set_dependencies", { task_id: b, depends_on_task_ids: [a] })
  assert.equal((await undo(removed)).error?.code, "undo_blocked")
  assert.equal((await undo(inverse)).data.status, "voided")
  assert.equal((await undo(removed)).data.status, "voided")
  assert.equal((await sql("SELECT 1 FROM public.sistema_task_dependencies WHERE task_id = $1 AND depends_on_id = $2", [a, b])).length, 1)
})

test("deshacer un vínculo devuelve la publicación a su tarjeta", async () => {
  const from = (await card("Origen")).data.entity_id
  const to = (await card("Destino")).data.entity_id
  const publication = (await one(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids)
     VALUES ($1, $2, gen_random_uuid(), 'link_1', 'scheduled', now() + interval '1 day', ARRAY['acc_link']) RETURNING id`, [project, from])).id
  const link = await act("editorial_link_publication", { task_id: to, publication_id: publication })
  const where = async () => ({
    publication: (await one("SELECT task_id FROM public.sistema_zernio_publications WHERE id = $1", [publication])).task_id,
    targets: (await sql("SELECT DISTINCT task_id FROM public.sistema_task_publication_targets WHERE publication_id = $1", [publication])).map((row) => row.task_id),
  })
  assert.deepEqual(await where(), { publication: to, targets: [to] })
  assert.equal((await undo(link)).data?.status, "voided")
  assert.deepEqual(await where(), { publication: from, targets: [from] })
})
