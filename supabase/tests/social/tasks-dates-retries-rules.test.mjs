// Regresiones de la entrega 2 de la auditoría del 29/12/2026: fechas sin hora,
// reintentos con la misma clave, reglas del tablero, búsqueda y avisos.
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
const ok = (result) => { assert.equal(result.ok, true, JSON.stringify(result.error)); return result }
const fails = (result, code) => { assert.equal(result.ok, false, JSON.stringify(result.data)); assert.equal(result.error.code, code); return result }
const act = async (name, arg) => ok(await call(name, { idempotency_key: randomUUID(), ...arg }))
const iso = (value) => new Date(value).toISOString()

const newProject = async (nombre, columns = [["Ideas"], ["Edición"], ["Listo"]]) => {
  const id = (await one("INSERT INTO public.sistema_projects(nombre, owner_id) VALUES ($1, $2) RETURNING id", [nombre, IDS.admin])).id
  const cols = []
  for (const [index, [name, wip = null]] of columns.entries()) {
    cols.push((await one("INSERT INTO public.sistema_columns(project_id, nombre, orden, wip_limit) VALUES ($1, $2, $3, $4) RETURNING id", [id, name, index, wip])).id)
  }
  return { id, cols }
}
const board = await newProject("Panadería Ñandú")
const [ideas, edicion, listo] = board.cols
const card = async (title, extra = {}) => (await act("tasks_create_task", { project_id: board.id, column_id: ideas, title, ...extra })).data.entity_id
const row = (id) => one("SELECT * FROM public.sistema_tasks WHERE id = $1", [id])
const preview = async (operations) => ok(await call("tasks_preview_batch_update", { operations }))
const search = async (arg) => ok(await call("tasks_search_tasks", { project_id: board.id, ...arg })).data.items
const titles = (items) => items.map((item) => item.title).sort()

/** Repite exactamente el mismo pedido y exige el resultado original. */
async function retried(name, arg) {
  const request = { idempotency_key: randomUUID(), ...arg }
  const first = ok(await call(name, request))
  const second = ok(await call(name, request))
  assert.equal(second.data.idempotent_replay, true)
  assert.equal(second.data.operation_id, first.data.operation_id)
  assert.deepEqual(second.data.result, first.data.result)
  return { request, first }
}

// ------------------------------------------------------------------ fechas

test("un vencimiento sin hora queda a las 12:00 de la zona del proyecto, en alta, edición y lote", async () => {
  const id = await card("Fecha local", { deadline: "2027-01-10" })
  assert.equal(iso((await row(id)).deadline), "2027-01-10T15:00:00.000Z")
  await act("tasks_update_task", { task_id: id, deadline: "2027-01-11" })
  assert.equal(iso((await row(id)).deadline), "2027-01-11T15:00:00.000Z")
  const operations = [{ task_id: id, changes: { deadline: "2027-01-12" } }]
  const seen = await preview(operations)
  assert.equal(iso(seen.data.items[0].after.deadline), "2027-01-12T15:00:00.000Z")
  await act("tasks_apply_batch_update", { operations, preview_token: seen.data.preview_token })
  const saved = await one("SELECT deadline, due_date::text AS day FROM public.sistema_tasks WHERE id = $1", [id])
  assert.equal(iso(saved.deadline), "2027-01-12T15:00:00.000Z")
  assert.equal(saved.day, "2027-01-12")
})

test("respeta la zona de cada proyecto y no toca un instante explícito", async () => {
  const other = await newProject("Madrid")
  await sql("UPDATE public.sistema_projects SET timezone = 'Europe/Madrid' WHERE id = $1", [other.id])
  const make = async (deadline) => iso((await row((await act("tasks_create_task", { project_id: other.id, title: "x", deadline })).data.entity_id)).deadline)
  assert.equal(await make("2027-01-10"), "2027-01-10T11:00:00.000Z")
  assert.equal(await make("2027-01-10T20:30:00-03:00"), "2027-01-10T23:30:00.000Z")
})

test("deadline_from y deadline_to sin hora cubren el día local completo", async () => {
  const at = async (title, deadline) => card(title, { deadline })
  await at("Borde inicio", "2027-02-05T00:00:00-03:00")
  await at("Borde noche", "2027-02-05T23:30:00-03:00")
  await at("Día siguiente", "2027-02-06T00:00:00-03:00")
  await at("Día anterior", "2027-02-04T23:59:00-03:00")
  assert.deepEqual(titles(await search({ deadline_from: "2027-02-05", deadline_to: "2027-02-05" })), ["Borde inicio", "Borde noche"])
  assert.deepEqual(titles(await search({ deadline_from: "2027-02-05T23:30:00-03:00", deadline_to: "2027-02-06T03:00:00Z" })), ["Borde noche", "Día siguiente"])
  fails(await call("tasks_search_tasks", { deadline_from: "2027-02-06", deadline_to: "2027-02-05" }), "invalid_deadline_range")
})

// -------------------------------------------------------------- reintentos

test("repetir un movimiento devuelve el resultado original", async () => {
  const id = await card("Mover una vez")
  await retried("tasks_update_task", { task_id: id, column_id: edicion })
  await retried("tasks_update_task", { task_id: id, column_id: listo, title: "Movida y renombrada" })
})

test("repetir un cambio de título buscado por título también", async () => {
  await card("Título viejo único")
  await retried("tasks_update_task", { task_query: "Título viejo único", title: "Otro nombre" })
})

test("repetir la creación de una columna o un proyecto devuelve el original", async () => {
  const { request } = await retried("tasks_create_column", { project_id: board.id, name: "Archivo final" })
  await retried("tasks_create_project", { name: "Proyecto repetido", columns: ["A", "B"] })
  assert.equal((await sql("SELECT 1 FROM public.sistema_columns WHERE nombre = 'Archivo final'")).length, 1)
  fails(await call("tasks_create_column", { ...request, idempotency_key: randomUUID() }), "column_already_exists")
  fails(await call("tasks_create_column", { ...request, wip_limit: 3 }), "idempotency_conflict")
  fails(await call("tasks_create_project", { idempotency_key: randomUUID(), name: "proyecto REPETIDO" }), "project_already_exists")
  await sql("DELETE FROM public.sistema_columns WHERE nombre = 'Archivo final'")
})

test("repetir subtareas, dependencias, enlaces, alta, lote de altas y comentario", async () => {
  const id = await card("Con todo")
  const blocker = await card("Bloqueante")
  const { first } = await retried("tasks_add_subtasks", { task_query: "Con todo", subtasks: [{ title: "s1" }] })
  await retried("tasks_update_subtask", { subtask_id: first.data.entity_id, completed: true })
  await retried("tasks_set_dependencies", { task_id: id, depends_on_task_ids: [blocker] })
  await retried("tasks_add_links", { task_id: id, links: [{ url: "https://quepia.com/a" }] })
  await retried("tasks_create_task", { project_id: board.id, title: "Alta repetida" })
  await retried("tasks_create_tasks_batch", { project_id: board.id, tasks: [{ title: "L1" }, { title: "L2" }] })
  await retried("tasks_post_update", { task_id: id, message: "Hola" })
  assert.equal((await sql("SELECT 1 FROM public.sistema_comments WHERE task_id = $1", [id])).length, 1)
})

test("un lote ya aplicado se recupera aunque el token haya vencido, y otro pedido no", async () => {
  const id = await card("Lote vencido")
  const operations = [{ task_id: id, changes: { priority: "P1" } }]
  const token = (await preview(operations)).data.preview_token
  const key = randomUUID()
  const first = ok(await call("tasks_apply_batch_update", { idempotency_key: key, operations, preview_token: token }))
  // Un token inservible equivale a uno vencido: la comprobación es la misma.
  const again = ok(await call("tasks_apply_batch_update", { idempotency_key: key, operations, preview_token: "vencido" }))
  assert.equal(again.data.operation_id, first.data.operation_id)
  assert.equal(again.data.idempotent_replay, true)
  fails(await call("tasks_apply_batch_update", { idempotency_key: key, preview_token: "vencido", operations: [{ task_id: id, changes: { priority: "P2" } }] }), "invalid_preview_token")
  fails(await call("tasks_apply_batch_update", { idempotency_key: randomUUID(), preview_token: "vencido", operations }), "invalid_preview_token")
})

test("vaciar el copy con una clave ya usada es un pedido distinto", async () => {
  const id = await card("Copy", { social_copy: "Texto" })
  const key = randomUUID()
  ok(await call("tasks_update_task", { idempotency_key: key, task_id: id, title: "Copy 2" }))
  fails(await call("tasks_update_task", { idempotency_key: key, task_id: id, title: "Copy 2", social_copy: null }), "idempotency_conflict")
  assert.equal((await row(id)).social_copy, "Texto")
  const sub = (await act("tasks_add_subtasks", { task_id: id, subtasks: [{ title: "s", assignee_id: IDS.admin }] })).data.entity_id
  const subKey = randomUUID()
  ok(await call("tasks_update_subtask", { idempotency_key: subKey, subtask_id: sub, title: "s2" }))
  fails(await call("tasks_update_subtask", { idempotency_key: subKey, subtask_id: sub, title: "s2", assignee_id: null }), "idempotency_conflict")
})

test("el mismo pedido escrito de otra forma sigue siendo una repetición", async () => {
  const id = await card("Equivalente")
  const key = randomUUID()
  const first = ok(await call("tasks_update_task", { idempotency_key: key, task_id: id, column_id: edicion }))
  const second = ok(await call("tasks_update_task", { idempotency_key: key, task_id: id, column_query: "Edición" }))
  assert.equal(second.data.operation_id, first.data.operation_id)
})

test("mover a la columna donde ya está sigue avisando que no hay cambios", async () => {
  const id = await card("Quieta")
  const key = randomUUID()
  fails(await call("tasks_update_task", { idempotency_key: key, task_id: id, column_id: ideas }), "nothing_to_update")
  ok(await call("tasks_update_task", { idempotency_key: key, task_id: id, column_id: edicion }))
})

// --------------------------------------------------------------- get_task

test("tasks_get_task respeta el proyecto indicado", async () => {
  const other = await newProject("Otro cliente")
  await act("tasks_create_task", { project_id: other.id, title: "Placa repetida" })
  const mine = await card("Placa repetida")
  const found = ok(await call("tasks_get_task", { project_id: board.id, task_query: "placa repetida" }))
  assert.equal(found.data.id, mine)
  fails(await call("tasks_get_task", { project_id: other.id, task_id: mine }), "invalid_task")
  fails(await call("tasks_get_task", { task_query: "placa repetida" }), "ambiguous_task_query")
})

test("tasks_get_task trae enlace, tipo y archivos", async () => {
  const id = await card("Con archivo", { task_type: "reel" })
  await sql("UPDATE public.sistema_tasks SET link = 'https://drive.google.com/x' WHERE id = $1", [id])
  const asset = (await one("INSERT INTO public.sistema_assets(task_id, project_id, nombre, asset_type, created_by) VALUES ($1, $2, 'reel.mp4', 'reel', $3) RETURNING id", [id, board.id, IDS.admin])).id
  await sql("INSERT INTO public.sistema_asset_versions(asset_id, version_number, file_url, file_type, uploaded_by) VALUES ($1, 1, 'privado', 'video/mp4', $2)", [asset, IDS.admin])
  const { data } = ok(await call("tasks_get_task", { task_id: id }))
  assert.equal(data.link, "https://drive.google.com/x")
  assert.equal(data.task_type, "reel")
  assert.equal(data.task_path, `/sistema?taskId=${id}`)
  assert.equal(data.files.length, 1)
  assert.equal(data.files[0].name, "reel.mp4")
  assert.equal(data.files[0].file_type, "video/mp4")
  assert.equal(JSON.stringify(data).includes("privado"), false)
})

// ------------------------------------------------------ reglas del tablero

const reasons = (result) => (result.error?.details?.blockers ?? []).map((item) => item.reason).sort()

test("no mueve a una columna llena, ni suelta ni en lote; sí si el mismo lote libera lugar", async () => {
  const wip = await newProject("Con límite", [["Uno"], ["Dos", 1], ["Tres"]])
  const make = async (title) => (await act("tasks_create_task", { project_id: wip.id, title })).data.entity_id
  const [a, b, c] = [await make("a"), await make("b"), await make("c")]
  await act("tasks_update_task", { task_id: a, column_id: wip.cols[1] })
  const refused = fails(await call("tasks_update_task", { idempotency_key: randomUUID(), task_id: b, column_id: wip.cols[1] }), "move_blocked")
  assert.deepEqual(reasons(refused), ["column_full"])
  assert.equal((await row(b)).column_id, wip.cols[0])

  const bad = [{ task_id: b, changes: { column_id: wip.cols[1] } }]
  const seen = await preview(bad)
  assert.equal(seen.data.can_apply, false)
  assert.equal(seen.data.blockers[0].reason, "column_full")
  fails(await call("tasks_apply_batch_update", { idempotency_key: randomUUID(), operations: bad, preview_token: seen.data.preview_token }), "move_blocked")

  const swap = [{ task_id: a, changes: { column_id: wip.cols[2] } }, { task_id: c, changes: { column_id: wip.cols[1] } }]
  const good = await preview(swap)
  assert.equal(good.data.can_apply, true)
  await act("tasks_apply_batch_update", { operations: swap, preview_token: good.data.preview_token })
  assert.equal((await row(c)).column_id, wip.cols[1])
})

test("no pasa a la columna final con subtareas bloqueantes sin terminar", async () => {
  const id = await card("Bloqueada por subtarea")
  const sub = (await act("tasks_add_subtasks", { task_id: id, subtasks: [{ title: "falta" }] })).data.entity_id
  const move = (column) => call("tasks_update_task", { idempotency_key: randomUUID(), task_id: id, column_id: column })
  await sql("UPDATE public.sistema_tasks SET blocking_subtasks = true WHERE id = $1", [id])
  ok(await move(edicion))
  assert.deepEqual(reasons(fails(await move(listo), "move_blocked")), ["blocking_subtasks"])
  await act("tasks_update_subtask", { subtask_id: sub, completed: true })
  ok(await move(listo))
})

test("no mueve con dependencias abiertas; un lote que las cierra a la vez sí", async () => {
  const dep = await card("Primero esto")
  const id = await card("Después esto")
  await act("tasks_set_dependencies", { task_id: id, depends_on_task_ids: [dep] })
  const refused = fails(await call("tasks_update_task", { idempotency_key: randomUUID(), task_id: id, column_id: edicion }), "move_blocked")
  assert.deepEqual(refused.error.details.blockers[0].blocked_by.map((item) => item.title), ["Primero esto"])
  const both = [{ task_id: id, changes: { column_id: listo } }, { task_id: dep, changes: { column_id: listo } }]
  const seen = await preview(both)
  assert.equal(seen.data.can_apply, true)
  await act("tasks_apply_batch_update", { operations: both, preview_token: seen.data.preview_token })
  assert.equal((await row(id)).column_id, listo)
})

test("las completadas no ocupan lugar ni bloquean, igual que en la web", async () => {
  const wip = await newProject("Completadas", [["Uno"], ["Dos", 1], ["Tres"]])
  const make = async (title) => (await act("tasks_create_task", { project_id: wip.id, title })).data.entity_id
  const [a, b, c] = [await make("a"), await make("b"), await make("c")]
  await act("tasks_update_task", { task_id: a, column_id: wip.cols[1] })
  // Entra terminada: no ocupa lugar en la columna llena.
  await act("tasks_update_task", { task_id: c, column_id: wip.cols[1], completed: true })
  // Completar la que ocupa el lugar, en el mismo lote, lo libera.
  const operations = [{ task_id: a, changes: { completed: true } }, { task_id: b, changes: { column_id: wip.cols[1] } }]
  const seen = await preview(operations)
  assert.equal(seen.data.can_apply, true)
  await act("tasks_apply_batch_update", { operations, preview_token: seen.data.preview_token })
  const d = await make("d")
  await act("tasks_set_dependencies", { task_id: d, depends_on_task_ids: [a] })
  await act("tasks_update_task", { task_id: d, column_id: wip.cols[2] })
})

// --------------------------------------------------------------- búsqueda

test("la búsqueda no distingue acentos y trae nombres, fechas locales y enlace", async () => {
  const id = await card("Campaña de otoño", { assignee_id: IDS.admin, planned_publish_at: "2027-03-10", description: "x".repeat(600) })
  const [item] = await search({ query: "CAMPANA de otono" })
  assert.equal(item.id, id)
  assert.equal(item.column_name, "Ideas")
  assert.equal(item.project_name, "Panadería Ñandú")
  assert.ok(item.assignee_name)
  assert.equal(item.task_path, `/sistema?taskId=${id}`)
  assert.match(item.planned_publish_local, /12:00/)
  assert.equal(item.description_truncated, true)
  assert.ok(item.description.length < 300)
  const [full] = await search({ query: "campaña", include_description: true })
  assert.equal(full.description.length, 600)
  assert.equal(full.description_truncated, false)
  const byNames = ok(await call("tasks_search_tasks", { project_query: "panaderia nandu", column_query: "IDEAS", query: "otoño" }))
  assert.equal(byNames.data.items[0].id, id)
})

test("los comodines se buscan como texto", async () => {
  await card("Descuento 100% real")
  assert.deepEqual(titles(await search({ query: "100%" })), ["Descuento 100% real"])
  assert.deepEqual(await search({ query: "Desc_ento" }), [])
})

test("filtra sin responsable y por fecha prevista de publicación", async () => {
  await card("Libre marzo", { planned_publish_at: "2027-03-20T23:30:00-03:00" })
  await card("Con dueño marzo", { planned_publish_at: "2027-03-20", assignee_id: IDS.admin })
  const range = { planned_publish_from: "2027-03-20", planned_publish_to: "2027-03-20" }
  assert.deepEqual(titles(await search(range)), ["Con dueño marzo", "Libre marzo"])
  assert.deepEqual(titles(await search({ ...range, unassigned: true })), ["Libre marzo"])
  fails(await call("tasks_search_tasks", { unassigned: true, assignee_id: IDS.admin }), "invalid_request")
})

// ------------------------------------------------------------------- otros

test("acepta task_type y deduce story cuando viene una historia", async () => {
  assert.equal((await row(await card("R", { task_type: "reel" }))).task_type, "reel")
  assert.equal((await row(await card("H", { story: { headline: "Hola" } }))).task_type, "story")
  const id = await card("Luego historia")
  assert.equal((await row(id)).task_type, null)
  const change = await act("tasks_update_task", { task_id: id, story: { headline: "Hola" } })
  assert.equal((await row(id)).task_type, "story")
  ok(await call("tasks_void_operation", { operation_id: change.data.operation_id }))
  assert.equal((await row(id)).task_type, null)
  await act("tasks_update_task", { task_id: id, task_type: "video" })
  await act("tasks_update_task", { task_id: id, story: { headline: "Hola" } })
  assert.equal((await row(id)).task_type, "video")
  await act("tasks_update_task", { task_id: id, task_type: null })
  assert.equal((await row(id)).task_type, null)
  fails(await call("tasks_create_task", { idempotency_key: randomUUID(), project_id: board.id, title: "x", task_type: "podcast" }), "invalid_task_type")
})

test("rechaza quitar y asignar responsable en el mismo pedido", async () => {
  const id = await card("Contradictoria", { assignee_id: IDS.admin })
  const both = { assignee_id: null, assignee_query: "a" }
  fails(await call("tasks_update_task", { idempotency_key: randomUUID(), task_id: id, ...both }), "ambiguous_member_selector")
  fails(await call("tasks_preview_batch_update", { operations: [{ task_id: id, changes: both }] }), "ambiguous_member_selector")
  const sub = (await act("tasks_add_subtasks", { task_id: id, subtasks: [{ title: "s" }] })).data.entity_id
  fails(await call("tasks_update_subtask", { idempotency_key: randomUUID(), subtask_id: sub, ...both }), "ambiguous_member_selector")
  assert.equal((await row(id)).assignee_id, IDS.admin)
})

test("avisa si se mueve la fecha prevista de una tarjeta ya programada, sin reprogramarla", async () => {
  const id = await card("Programada", { planned_publish_at: "2027-04-01" })
  await sql(`INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, status, scheduled_for, content, created_by)
    VALUES ($1, $2, gen_random_uuid(), 'scheduled', '2027-04-01T15:00:00Z', 'x', $3)`, [board.id, id, IDS.admin])
  const moved = await act("tasks_update_task", { task_id: id, planned_publish_at: "2027-04-02" })
  assert.equal(moved.data.result.warnings[0].code, "publication_already_scheduled")
  assert.match(moved.data.result.warnings[0].message, /no se reprogramó/)
  const operations = [{ task_id: id, changes: { planned_publish_at: "2027-04-03" } }]
  const seen = await preview(operations)
  assert.equal(seen.data.items[0].warnings.length, 1)
  const applied = await act("tasks_apply_batch_update", { operations, preview_token: seen.data.preview_token })
  assert.equal(applied.data.result.tasks[0].warnings.length, 1)
  assert.equal(iso((await one("SELECT scheduled_for FROM public.sistema_zernio_publications WHERE task_id = $1", [id])).scheduled_for), "2027-04-01T15:00:00.000Z")
  const back = await act("tasks_update_task", { task_id: id, planned_publish_at: "2027-04-01" })
  assert.equal(back.data.result.warnings, undefined)
})
