// Regresiones del calendario editorial, «sin fecha» y eventos (auditoría del
// 29/12/2026). Cada caso falla con las funciones de 20261210181000.
import test, { after } from "node:test"
import assert from "node:assert/strict"
import { IDS, rpc as serviceRpc } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc } from "./editorial-harness.mjs"

const db = await createEditorialDb()
await grantMcpCapabilities(db)
after(() => db.close())

const sql = async (query, args = []) => (await db.query(query, args)).rows
const one = async (query, args = []) => (await sql(query, args))[0]
const ok = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result))
  return result.data
}

const client = (await serviceRpc(db, "social_admin_create_client", [IDS.admin, "Cliente"])).data.id

async function createProject(name, { facebook = true } = {}) {
  const projectId = (await one(
    "INSERT INTO public.sistema_projects(nombre, owner_id, client_id) VALUES ($1, $2, $3) RETURNING id",
    [name, IDS.admin, client],
  )).id
  const profile = (await one(
    "INSERT INTO public.sistema_zernio_profiles(project_id, zernio_profile_id, name, client_id) VALUES ($1, $2, $2, $3) RETURNING id",
    [projectId, `zp_${name}`, client],
  )).id
  const accounts = {}
  for (const platform of facebook ? ["instagram", "facebook"] : ["instagram"]) {
    accounts[platform] = (await one(
      "INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, $3, $4, $3, $3) RETURNING id",
      [profile, client, `${platform}_${name}`, platform],
    )).id
    await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, projectId, accounts[platform], true])
  }
  const columns = {}
  const column = async (title) => {
    columns[title] ??= (await one(
      "INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, $2, $3) RETURNING id",
      [projectId, title, Object.keys(columns).length],
    )).id
    return columns[title]
  }
  const task = async (title, fields = {}) => {
    const { col = "EDICION", ...rest } = fields
    const values = { project_id: projectId, column_id: await column(col), titulo: title, ...rest }
    const keys = Object.keys(values)
    return (await one(
      `INSERT INTO public.sistema_tasks(${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(values),
    )).id
  }
  const target = async (taskId, platform, status, fields = {}) => {
    const values = {
      project_id: projectId, task_id: taskId, client_id: client, account_id: accounts[platform],
      platform, status, evidence_type: "provider_sync", last_verified_at: new Date().toISOString(),
      zernio_post_id: `z_${taskId}_${platform}`, ...fields,
    }
    const keys = Object.keys(values)
    return (await one(
      `INSERT INTO public.sistema_task_publication_targets(${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(values),
    )).id
  }
  const calendar = async (args) => ok(await mcpRpc(db, "mcp_editorial_get_calendar", { project_id: projectId, ...args }))
  const undated = async (args) => ok(await mcpRpc(db, "mcp_editorial_list_undated", { project_id: projectId, ...args }))
  const events = async (args) => ok(await mcpRpc(db, "mcp_editorial_list_events", { project_id: projectId, ...args }))
  return { projectId, task, target, calendar, undated, events }
}

const ids = (data) => data.items.map((item) => item.task_id)

test("rango: la misma fecha tiene que cumplir los dos extremos y ordena la que coincidió", async () => {
  const p = await createProject("rango", { facebook: false })
  const split = await p.task("Vence el 10, sale el 20", {
    deadline: "2026-12-10T12:00:00-03:00", planned_publish_at: "2026-12-20T12:00:00-03:00",
  })
  const day = (date_from, extra = {}) => p.calendar({ date_from, date_to: date_from, date_scope: "any", ...extra })
  assert.deepEqual(ids(await day("2026-12-15")), [])
  const due = await day("2026-12-10")
  assert.deepEqual(ids(due), [split])
  assert.equal(due.items[0].matched_date.kind, "internal_due")
  assert.equal(due.items[0].matched_date.local, "2026-12-10T12:00:00-03:00")
  assert.equal((await day("2026-12-20")).items[0].matched_date.kind, "planned_publish")

  // Se ordena por la fecha que cayó en el rango: split por el 10, otra por el 12.
  const other = await p.task("Sale el 12", { planned_publish_at: "2026-12-12T12:00:00-03:00" })
  const range = { date_from: "2026-12-09", date_to: "2026-12-13", date_scope: "any" }
  assert.deepEqual(ids(await p.calendar(range)), [split, other])
  const first = await p.calendar({ ...range, page_size: 1 })
  assert.deepEqual([ids(first), first.has_more], [[split], true])
  const second = await p.calendar({ ...range, page_size: 1, cursor: first.next_cursor })
  assert.deepEqual([ids(second), second.has_more, second.next_cursor], [[other], false, null])
})

test("red y estado se exigen sobre el mismo destino, y la fecha también", async () => {
  const p = await createProject("red")
  const mixed = await p.task("Publicada en IG, fallida en FB", { planned_publish_at: "2026-12-12T18:00:00-03:00" })
  await p.target(mixed, "instagram", "published", { published_at: "2026-12-12T21:02:00Z", scheduled_for: "2026-12-12T21:00:00Z" })
  await p.target(mixed, "facebook", "failed", { error_code: "X", scheduled_for: "2026-12-14T21:00:00Z" })
  assert.deepEqual(ids(await p.calendar({ platform: "instagram", status: "failed" })), [])
  assert.deepEqual(ids(await p.calendar({ platform: "facebook", status: "failed" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ platform: "instagram", status: "published" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ status: "failed" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ status: "partial" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ platform: "facebook", status: "needs_intervention" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ platform: "instagram", status: "needs_intervention" })), [])
  // El 14 sólo hay algo en Facebook.
  const day14 = { date_from: "2026-12-14", date_to: "2026-12-14" }
  assert.deepEqual(ids(await p.calendar({ ...day14, platform: "facebook" })), [mixed])
  assert.deepEqual(ids(await p.calendar({ ...day14, platform: "instagram" })), [])
})

test("la réplica de Facebook deducida sigue respondiendo a los filtros", async () => {
  const p = await createProject("replica")
  const card = await p.task("Sólo IG", { planned_publish_at: "2026-12-12T18:00:00-03:00" })
  await p.target(card, "instagram", "published", { published_at: "2026-12-12T21:00:00Z" })
  const found = await p.calendar({ platform: "facebook", status: "unverifiable" })
  assert.deepEqual(ids(found), [card])
  assert.equal(found.items[0].overall_publication_status, "partial")
  assert.deepEqual(ids(await p.calendar({ status: "partial" })), [card])
})

test("ninguna pieza queda fuera del calendario y de «sin fecha» a la vez", async () => {
  const p = await createProject("visible", { facebook: false })
  const planned = await p.task("Fecha sólo en el destino", { task_type: "story" })
  await p.target(planned, "instagram", "unscheduled", { planned_publish_at: "2026-12-30T12:00:00-03:00" })
  // Como los reels publicados a los que el proveedor no les informó la hora.
  const noTime = await p.task("Publicada sin hora informada", { task_type: "reel" })
  await p.target(noTime, "instagram", "published", { scheduled_for: "2026-12-29T15:00:00Z" })
  const failed = await p.task("Fallida", { task_type: "reel" })
  await p.target(failed, "instagram", "failed", { error_code: "X", scheduled_for: "2026-12-28T15:00:00Z" })
  // Cancelar en el proveedor deja el destino en unscheduled con la fecha vieja.
  const cancelled = await p.task("Cancelada", { task_type: "reel" })
  await p.target(cancelled, "instagram", "unscheduled", { scheduled_for: "2026-12-27T15:00:00Z" })
  const bare = await p.task("Sin nada", { task_type: "reel" })

  const week = await p.calendar({ date_from: "2026-12-26", date_to: "2026-12-31" })
  assert.deepEqual(ids(week), [failed, noTime, planned])
  assert.deepEqual(week.items.map((i) => i.matched_date.kind), ["provider_schedule", "published_schedule", "target_planned_publish"])
  assert.deepEqual(ids(await p.undated()).sort(), [cancelled, bare].sort())

  const published = await p.calendar({ date_scope: "actual_published" })
  assert.deepEqual(ids(published), [noTime])
  assert.equal(published.items[0].matched_date.exact, false)
  assert.equal(published.items[0].dates.actual_published_at, null, "No se inventa la hora real")
})

test("confirmed_scheduled usa el estado efectivo, no el guardado", async () => {
  const p = await createProject("efectivo", { facebook: false })
  const stale = await p.task("Vencida sin verificar", { task_type: "reel" })
  await p.target(stale, "instagram", "scheduled", {
    scheduled_for: new Date(Date.now() - 86_400_000).toISOString(),
    last_verified_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  })
  const live = await p.task("Programada", { task_type: "reel" })
  await p.target(live, "instagram", "scheduled", { scheduled_for: new Date(Date.now() + 86_400_000).toISOString() })
  const confirmed = await p.calendar({ date_scope: "confirmed_scheduled" })
  assert.deepEqual(ids(confirmed), [live])
  assert.ok(confirmed.items.every((i) => i.dates.confirmed_scheduled_for))
  assert.deepEqual(ids(await p.calendar({ status: "scheduled" })), [live])
  assert.deepEqual(ids(await p.calendar({ status: "unverifiable" })), [stale], "sigue visible en la agenda general")
})

test("las sugerencias sólo se calculan cuando se piden", async () => {
  const p = await createProject("sugerencias", { facebook: false })
  const card = await p.task("Reel", { task_type: "reel", planned_publish_at: "2026-12-12T18:00:00-03:00" })
  assert.equal("link_suggestions" in (await p.calendar()).items[0], false)
  assert.ok(Array.isArray((await p.calendar({ include_suggestions: true })).items[0].link_suggestions))
  const detail = ok(await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: card }))
  assert.ok(Array.isArray(detail.link_suggestions))
})

test("el calendario arma sólo las tarjetas de la página", async () => {
  const p = await createProject("pagina", { facebook: false })
  for (let i = 0; i < 6; i += 1) {
    await p.task(`Pieza ${i}`, { task_type: "reel", planned_publish_at: `2026-12-0${i + 1}T12:00:00-03:00` })
  }
  await db.exec("SET track_functions = 'all'")
  const calls = async () => {
    await db.exec("SELECT pg_stat_force_next_flush(); SELECT 1;")
    return Number((await one("SELECT COALESCE(sum(calls), 0) AS n FROM pg_stat_user_functions WHERE funcname = 'editorial_build_card'")).n)
  }
  const before = await calls()
  const page = await p.calendar({ page_size: 2 })
  assert.deepEqual([page.count, page.has_more], [2, true])
  assert.equal(await calls() - before, 2)
})

test("sin fecha: sólo piezas publicables, con el recuento de lo que quedó afuera", async () => {
  const p = await createProject("undated", { facebook: false })
  const pieces = [
    await p.task("Podcast 03 · recorte 1 min", { labels: ["Noviembre", "Podcast"] }),
    await p.task("3 mitos del seguro (A CÁMARA)", { col: "POR GRABAR" }),
    await p.task("CARRUSEL 18 NOV", { col: "POR SUBIRSE" }),
    await p.task("Historia frenada", { col: "HISTORIAS", labels: ["Historias", "FRENADA"] }),
    await p.task("Reel que ya se edita", { labels: ["idea", "reel"] }),
    await p.task("Guion con copy cargado", { col: "IDEAS", labels: ["idea"], social_copy: "Texto final" }),
    await p.task("REEL · La fila (guion de Cami)", { col: "IDEAS", labels: ["Reel"] }),
  ]
  await p.task("Reel: Dónde estamos", { col: "IDEAS", labels: ["reel", "idea"] })
  await p.task("Idea infográfico", { col: "IDEAS", labels: ["Ideas", "Historias"] })
  await p.task("Plantilla de guion de reels", { col: "PLANIFICACION", labels: ["plantilla", "reels"] })
  await p.task("Brief Mensual", { col: "BACKUPS MENSUALES" })
  await p.task("Manual de marca del Cuartel", { col: "LISTO PARA PUBLICAR", labels: ["manual de marca"] })
  await p.task("Pergamino", { col: "PLANIFICACION" })

  const result = await p.undated()
  assert.deepEqual(ids(result).sort(), pieces.sort())
  assert.deepEqual(result.excluded, { idea_or_reference: 3, backup_or_brief: 1, brand_manual: 1, other_task: 1 })
  const everything = await p.undated({ include_excluded: true })
  assert.equal(everything.count, 13)
  assert.equal(everything.items.find((i) => i.title === "Brief Mensual").card_class, "backup_or_brief")

  // Paginado completo, sin repetir ni saltear.
  const seen = []
  let cursor
  do {
    const page = await p.undated({ page_size: 4, ...(cursor ? { cursor } : {}) })
    seen.push(...ids(page))
    cursor = page.next_cursor
    assert.equal(page.has_more, Boolean(cursor))
  } while (cursor)
  assert.deepEqual(seen, ids(result))
  const invalid = await mcpRpc(db, "mcp_editorial_list_undated", { cursor: "bm9wZQ" })
  assert.equal(invalid.error.code, "invalid_cursor")
})

test("sin fecha omite lo vacío y muestra las etiquetas", async () => {
  const p = await createProject("compacto", { facebook: false })
  await p.task("Reel pelado", { task_type: "reel", labels: ["NO PUBLICAR"], assignee_id: IDS.member })
  const [item] = (await p.undated()).items
  assert.deepEqual(item.labels, ["NO PUBLICAR"])
  assert.equal(item.assignee.name, "Integrante")
  for (const key of ["copy", "approval", "final_files", "targets", "link_suggestions", "intervention_reasons", "completed_at"]) {
    assert.equal(key in item, false, key)
  }
  assert.doesNotMatch(JSON.stringify(item), /desconocido|null/)
})

test("vacío no es lo mismo que desconocido", async () => {
  const p = await createProject("vacio", { facebook: false })
  await p.task("Pelada", { planned_publish_at: "2026-12-12T18:00:00-03:00" })
  const [item] = (await p.calendar()).items
  assert.deepEqual(item.assignee, { id: null, name: null, state: "sin_asignar" })
  assert.deepEqual(item.copy, { value: null, state: "sin_cargar", source: "none" })
  assert.equal(item.approval.status, "sin_archivos")
  assert.equal(item.approval.state, "sin_cargar")
  assert.equal(item.final_files.status, "sin_archivos")
  assert.equal(item.final_files.state, "sin_cargar")
  assert.equal(item.format, "sin_definir")
  // Un archivo cargado sin versión comprobable sigue siendo desconocido.
  const withAsset = await p.task("Con archivo", { planned_publish_at: "2026-12-13T18:00:00-03:00" })
  await sql(
    "INSERT INTO public.sistema_assets(task_id, project_id, nombre, approval_status, asset_type, created_by) VALUES ($1, $2, 'x.mp4', 'pending_review', 'single', $3)",
    [withAsset, p.projectId, IDS.admin],
  )
  assert.equal((await p.calendar()).items[1].final_files.status, "desconocido")
})

test("eventos: el período también rige para las alertas en vivo", async () => {
  const p = await createProject("alertas", { facebook: false })
  await p.task("Próxima", { task_type: "reel", planned_publish_at: new Date(Date.now() + 3_600_000).toISOString() })
  const types = { event_types: ["upcoming_missing_requirements"] }
  assert.equal((await p.events({ ...types, date_from: "2020-01-01", date_to: "2020-01-02" })).count, 0)
  assert.equal((await p.events(types)).count, 1)
  const today = (await one("SELECT to_char(now() AT TIME ZONE 'America/Argentina/Cordoba', 'YYYY-MM-DD') AS d")).d
  assert.equal((await p.events({ ...types, date_from: today, date_to: today })).count, 1)
})

test("eventos: un día es el día local completo y se avisa si hay más", async () => {
  const p = await createProject("eventos", { facebook: false })
  const card = await p.task("Reel", { task_type: "reel" })
  await sql("DELETE FROM public.sistema_editorial_events WHERE project_id = $1", [p.projectId])
  const at = ["2026-12-09T23:59:00-03:00", "2026-12-10T00:00:00-03:00", "2026-12-10T12:00:00-03:00", "2026-12-10T23:59:59-03:00", "2026-12-11T00:00:00-03:00"]
  for (const [i, when] of at.entries()) {
    await sql(
      `INSERT INTO public.sistema_editorial_events(event_type, severity, project_id, task_id, dedupe_key, source, summary, payload, occurred_at)
       VALUES ('schedule_changed', 'info', $1, $2, $3, 'web', 'Cambio', '{}', $4)`,
      [p.projectId, card, `ev_${i}`, when],
    )
  }
  const day = { date_from: "2026-12-10", date_to: "2026-12-10" }
  const all = await p.events(day)
  assert.deepEqual([all.count, all.has_more, all.next_cursor], [3, false, null])
  const first = await p.events({ ...day, limit: 2 })
  assert.deepEqual([first.count, first.has_more], [2, true])
  const rest = await p.events({ ...day, limit: 2, cursor: first.next_cursor })
  assert.deepEqual([rest.count, rest.has_more], [1, false])
  assert.deepEqual([...first.items, ...rest.items].map((i) => i.event_id), all.items.map((i) => i.event_id))
})
