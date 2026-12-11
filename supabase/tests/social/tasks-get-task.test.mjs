import test from "node:test"
import assert from "node:assert/strict"
import { IDS, rpc as serviceRpc } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc, OAUTH_CLIENT_2_ID, OAUTH_CLIENT_ID } from "./editorial-harness.mjs"

// Regresión: mcp_tasks_get_task leía sistema_task_links.tipo (columna que no
// existe) y toda lectura de tarjeta devolvía tasks_read_failed.
const db = await createEditorialDb()
await grantMcpCapabilities(db, { userId: IDS.admin, clientId: OAUTH_CLIENT_ID, capabilities: ["tasks.read", "social.analytics.read"] })
// Segundo cliente sin permiso social, para comprobar el enmascarado.
await grantMcpCapabilities(db, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID, capabilities: ["tasks.read"] })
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

// ---------------------------------------------------------------------------
// Datos para el resumen de publicaciones vinculadas (antes de los tests: la
// conexión es única y el rol MCP queda activo mientras corre cada uno)
// ---------------------------------------------------------------------------
const profile = (await db.query("INSERT INTO public.sistema_zernio_profiles(project_id, zernio_profile_id, name, client_id) VALUES ($1, 'zp', 'Perfil', $2) RETURNING id", [project, client])).rows[0].id
const addAccount = async (zernioId, platform, username) => {
  const id = (await db.query(
    "INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id",
    [profile, client, zernioId, platform, username],
  )).rows[0].id
  await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, project, id, true])
  return id
}
await addAccount("za_ig", "instagram", "camping.ok")

const newTask = async (title) => (await db.query(
  "INSERT INTO public.sistema_tasks(project_id, column_id, titulo, task_type, orden) VALUES ($1, $2, $3, 'reel', 1) RETURNING id",
  [project, column, title],
)).rows[0].id
const newPublication = async (taskId, { postId = null, status, scheduledFor = null, accounts = ["za_ig"], results = [], verifiedAt = null }) => (await db.query(
  `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids, platform_results, last_verified_at)
   VALUES ($1, $2, gen_random_uuid(), $3, $4, $5, $6, $7::jsonb, $8) RETURNING id`,
  [project, taskId, postId, status, scheduledFor, accounts, JSON.stringify(results), verifiedAt],
)).rows[0].id
const summary = async (taskId, options) => {
  const result = await mcpRpc(db, "mcp_tasks_get_task", { task_id: taskId }, options)
  assert.equal(result.ok, true, JSON.stringify(result))
  return result.data.publications
}

const publishedTask = await newTask("Publicada")
await newPublication(publishedTask, {
  postId: "zp_p", status: "published", scheduledFor: "2026-12-10T22:00:00Z", verifiedAt: "2026-12-10T22:06:00Z",
  results: [{ platform: "instagram", accountId: "za_ig", status: "published", platformPostId: "ig_1", platformPostUrl: "https://instagram.com/p/uno", publishedAt: "2026-12-10T22:01:00Z" }],
})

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

test("sin registro vinculado devuelve «sin verificar», no «sin programar»", async () => {
  const result = await summary(task)
  assert.deepEqual(result, {
    status: "unverifiable",
    status_label: "sin verificar",
    reason: "no_linked_record",
    linked_count: 0,
    last_verified_at: null,
    last_verified_local: null,
    items: [],
  })
})

test("un destino declarado sin registro del proveedor tampoco es «sin programar»", async () => {
  const taskId = await newTask("Destino declarado")
  await db.query(
    "INSERT INTO public.sistema_task_publication_targets(project_id, client_id, task_id, platform, status, evidence_type) VALUES ($1, $2, $3, 'instagram', 'unscheduled', 'none')",
    [project, client, taskId],
  )
  for (const options of [undefined, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID }]) {
    const result = await summary(taskId, options)
    assert.equal(result.status_label, "sin verificar")
    assert.equal(result.reason, "no_linked_record")
    assert.equal(result.linked_count, 0)
    assert.equal(result.items[0].linked, false)
    assert.equal(result.items[0].status_label, "sin verificar")
  }
})

test("publicación programada: red, cuenta, hora local y última verificación", async () => {
  const taskId = await newTask("Programada")
  await newPublication(taskId, { postId: "zp_s", status: "scheduled", scheduledFor: "2099-12-11T22:00:00Z", verifiedAt: "2026-12-11T13:13:00Z" })
  const result = await summary(taskId)
  assert.equal(result.status, "scheduled")
  assert.equal(result.linked_count, 1)
  const [item] = result.items
  assert.equal(item.linked, true)
  assert.equal(item.platform, "instagram")
  assert.equal(item.account_username, "camping.ok")
  assert.equal(item.status_label, "programado")
  assert.equal(item.scheduled_for_local, "2099-12-11T19:00:00-03:00")
  assert.equal(item.published_at, null)
  assert.equal(item.last_verified_local, "2026-12-11T10:13:00-03:00")
})

test("programación vencida sin verificación posterior queda «sin verificar»", async () => {
  const taskId = await newTask("Vencida")
  await newPublication(taskId, { postId: "zp_v", status: "scheduled", scheduledFor: "2020-01-01T12:00:00Z", verifiedAt: "2019-12-31T12:00:00Z" })
  const result = await summary(taskId)
  assert.equal(result.status_label, "sin verificar")
  assert.equal(result.items[0].reason, "stale_sync_past_scheduled_time")
  assert.equal(result.linked_count, 1)
})

test("publicada: hora real y enlace; sin permiso social se enmascaran cuenta y enlace", async () => {
  const [item] = (await summary(publishedTask)).items
  assert.equal(item.status_label, "publicado")
  assert.equal(item.scheduled_for_local, "2026-12-10T19:00:00-03:00")
  assert.equal(item.published_at_local, "2026-12-10T19:01:00-03:00")
  assert.equal(item.public_url, "https://instagram.com/p/uno")

  const masked = await summary(publishedTask, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID })
  assert.equal(masked.status, "published")
  assert.equal(masked.linked_count, 1)
  assert.equal(masked.items[0].public_url, "desconocido")
  assert.equal(masked.items[0].account_username, "desconocido")
  assert.equal(masked.items[0].account_label, "desconocido")
})

test("publicada sin hora ni enlace del proveedor: no se inventan", async () => {
  const taskId = await newTask("Publicada por webhook")
  await newPublication(taskId, {
    postId: "zp_w", status: "published", scheduledFor: "2026-12-11T22:00:00Z", verifiedAt: "2026-12-11T22:05:52Z",
    results: [{ platform: "instagram", accountId: "za_ig", status: "published", platformPostId: "ig_2" }],
  })
  const [item] = (await summary(taskId)).items
  assert.equal(item.status, "published")
  assert.equal(item.published_at, null)
  assert.equal(item.public_url, null)
})

test("borrador vinculado es «sin programar» y publicación cancelada es «cancelado»", async () => {
  const draftTask = await newTask("Borrador")
  await newPublication(draftTask, { postId: "zp_d", status: "draft" })
  const draft = await summary(draftTask)
  assert.equal(draft.status_label, "sin programar")
  assert.equal(draft.linked_count, 1)

  const cancelledTask = await newTask("Cancelada")
  const publication = await newPublication(cancelledTask, { postId: "zp_c", status: "scheduled", scheduledFor: "2099-12-11T22:00:00Z" })
  await db.query("UPDATE public.sistema_zernio_publications SET status = 'cancelled' WHERE id = $1", [publication])
  const cancelled = await summary(cancelledTask)
  assert.equal(cancelled.status_label, "cancelado")
  assert.equal(cancelled.linked_count, 1)
  assert.equal(cancelled.items[0].status_label, "cancelado")
})

test("coincide con editorial_get_task_publications y no escribe en publicaciones", async () => {
  const snapshot = async () => (await db.query(
    "SELECT (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.sistema_zernio_publications p) AS pubs, (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.sistema_task_publication_targets t) AS targets",
  )).rows[0]
  const before = await snapshot()
  const result = await summary(publishedTask)
  const editorial = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: publishedTask })
  assert.equal(result.status, editorial.data.overall_publication_status)
  assert.equal(result.items.length, editorial.data.targets.length)
  assert.deepEqual(await snapshot(), before)
})

test("los parámetros de la herramienta no cambian", async () => {
  const result = await mcpRpc(db, "mcp_tasks_get_task", { task_id: task, include_publications: true })
  assert.equal(result.error.code, "invalid_request")
})

// Va al final: sumar Facebook al proyecto agrega la cobertura deducida.
test("réplica de Facebook deducida figura sin verificar y no cuenta como vínculo", async () => {
  await addAccount("za_fb", "facebook", "camping.fb")
  const result = await summary(publishedTask)
  assert.equal(result.status_label, "publicado en parte")
  assert.equal(result.linked_count, 1)
  assert.equal(result.reason, "facebook_replication_not_verifiable_in_provider")
  const facebook = result.items.find((item) => item.platform === "facebook")
  assert.equal(facebook.linked, false)
  assert.equal(facebook.status_label, "sin verificar")
})
