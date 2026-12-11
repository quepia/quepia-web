import test from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { IDS, rpc as serviceRpc } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc, OAUTH_CLIENT_2_ID, OAUTH_CLIENT_ID } from "./editorial-harness.mjs"
import { createZernioAdapter } from "../../../lib/social/zernio-adapter.ts"
import { createSocialWorker } from "../../../lib/social/worker.ts"

const db = await createEditorialDb()
await grantMcpCapabilities(db, {
  userId: IDS.admin,
  clientId: OAUTH_CLIENT_ID,
  capabilities: ["tasks.read", "tasks.write", "tasks.structure.write", "tasks.notify", "social.analytics.read"],
})
// Cliente MCP secundario sin permisos sociales para verificar enmascaramiento "desconocido"
await grantMcpCapabilities(db, {
  userId: IDS.admin2,
  clientId: OAUTH_CLIENT_2_ID,
  capabilities: ["tasks.read", "tasks.write"],
})

// Semillas base: 2 clientes, 3 proyectos (AR Córdoba por defecto, AR proyecto 2 del mismo cliente, MX proyecto 3)
const clientA = (await serviceRpc(db, "social_admin_create_client", [IDS.admin, "Camping La Ribera"])).data.id
const clientB = (await serviceRpc(db, "social_admin_create_client", [IDS.admin, "Silvestre MX"])).data.id

const projA1 = (await db.query(
  "INSERT INTO public.sistema_projects(nombre, owner_id, client_id) VALUES ('Camping Principal', $1, $2) RETURNING id, timezone",
  [IDS.admin, clientA],
)).rows[0]
assert.equal(projA1.timezone, "America/Argentina/Cordoba")

const projA2 = (await db.query(
  "INSERT INTO public.sistema_projects(nombre, owner_id, client_id) VALUES ('Camping Eventos', $1, $2) RETURNING id",
  [IDS.admin, clientA],
)).rows[0].id

const projB = (await db.query(
  "INSERT INTO public.sistema_projects(nombre, owner_id, client_id, timezone) VALUES ('Silvestre CDMX', $1, $2, 'America/Mexico_City') RETURNING id, timezone",
  [IDS.admin, clientB],
)).rows[0]
assert.equal(projB.timezone, "America/Mexico_City")

const colTodo = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Por producir', 0) RETURNING id", [projA1.id])).rows[0].id
const colNotified = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Notificado', 1) RETURNING id", [projA1.id])).rows[0].id
const colReady = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Listo para publicar', 2) RETURNING id", [projA1.id])).rows[0].id
const colA2 = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Grilla Eventos', 0) RETURNING id", [projA2])).rows[0].id
const colB = (await db.query("INSERT INTO public.sistema_columns(project_id, nombre, orden) VALUES ($1, 'Programación MX', 0) RETURNING id", [projB.id])).rows[0].id

const profA = (await db.query("INSERT INTO public.sistema_zernio_profiles(project_id, zernio_profile_id, name, client_id) VALUES ($1, 'zp_a1', 'Perfil A1', $2) RETURNING id", [projA1.id, clientA])).rows[0].id
const profA2 = (await db.query("INSERT INTO public.sistema_zernio_profiles(project_id, zernio_profile_id, name, client_id) VALUES ($1, 'zp_a2', 'Perfil A2', $2) RETURNING id", [projA2, clientA])).rows[0].id
const profB = (await db.query("INSERT INTO public.sistema_zernio_profiles(project_id, zernio_profile_id, name, client_id) VALUES ($1, 'zp_b', 'Perfil B', $2) RETURNING id", [projB.id, clientB])).rows[0].id

const accIgA = (await db.query("INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, 'za_ig_a', 'instagram', 'camping.ok', 'Camping IG') RETURNING id", [profA, clientA])).rows[0].id
const accFbA = (await db.query("INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, 'za_fb_a', 'facebook', 'camping.fb', 'Camping FB') RETURNING id", [profA, clientA])).rows[0].id
const accIgA2 = (await db.query("INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, 'za_ig_a2', 'instagram', 'camping.ev', 'Camping Eventos') RETURNING id", [profA2, clientA])).rows[0].id
const accIgB = (await db.query("INSERT INTO public.sistema_zernio_accounts(integration_id, client_id, zernio_account_id, platform, username, display_name) VALUES ($1, $2, 'za_ig_b', 'instagram', 'silvestre.mx', 'Silvestre IG') RETURNING id", [profB, clientB])).rows[0].id

await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, projA1.id, accIgA, true])
await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, projA1.id, accFbA, true])
await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, projA2, accIgA2, true])
await serviceRpc(db, "social_admin_link_project_account", [IDS.admin, projB.id, accIgB, true])

// Tarjetas creadas antes con deadline nunca reciben backfill de planned_publish_at
const legacyTask = (await db.query(
  `INSERT INTO public.sistema_tasks(project_id, column_id, titulo, deadline, completed, task_type, social_copy, orden)
   VALUES ($1, $2, 'Pieza notificada sin evidencia', '2026-12-11T15:00:00Z', true, 'reel', 'Veni al camping este finde con amigos!', 0)
   RETURNING id, planned_publish_at`,
  [projA1.id, colNotified],
)).rows[0]
assert.equal(legacyTask.planned_publish_at, null, "El deadline no debe convertirse en planned_publish_at")

const assetReady = (await db.query(
  "INSERT INTO public.sistema_assets(task_id, project_id, nombre, approval_status, asset_type, created_by) VALUES ($1, $2, 'reel.mp4', 'published', 'reel', $3) RETURNING id",
  [legacyTask.id, projA1.id, IDS.admin],
)).rows[0].id
await db.query(
  "INSERT INTO public.sistema_asset_versions(asset_id, version_number, file_url, notified_at, uploaded_by) VALUES ($1, 1, 'https://files.test/reel.mp4', now(), $2)",
  [assetReady, IDS.admin],
)

test("Criterio 1: Notificado/Listo para publicar/completada/approval=published NO implica publicada; sugerencias nunca confirman", async () => {
  await db.query("UPDATE public.sistema_tasks SET column_id = $1 WHERE id = $2", [colReady, legacyTask.id])
  const checkReady = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: legacyTask.id })
  assert.equal(checkReady.ok, true)
  assert.equal(checkReady.data.overall_publication_status, "unscheduled")
  assert.equal(Date.parse(checkReady.data.dates.internal_due_at), Date.parse("2026-12-11T15:00:00Z"))
  assert.equal(checkReady.data.dates.internal_due_local, "2026-12-11T12:00:00-03:00")
  assert.equal(checkReady.data.dates.planned_publish_at, null)
  assert.equal(checkReady.data.dates.confirmed_scheduled_for, null)
  assert.equal(checkReady.data.dates.actual_published_at, null)

  // Post suelto de analytics con copy coincidente aparece SOLO como sugerencia, sin pasar a published
  const ingestRes = await serviceRpc(db, "social_ingest_posts", [[{
    zernio_account_id: "za_ig_a",
    platform: "instagram",
    platform_post_id: "ig_loose_1",
    published_at: "2026-12-11T16:00:00Z",
    permalink: "https://instagram.com/p/loose_1",
    caption: "Veni al camping este finde con amigos y familia!",
  }], "analytics", "2026-12-11T16:05:00Z"])
  assert.equal(ingestRes.ok, true)

  const withSuggestion = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: legacyTask.id })
  assert.equal(withSuggestion.data.overall_publication_status, "unscheduled")
  assert.equal(withSuggestion.data.link_suggestions.length, 1)
  assert.equal(withSuggestion.data.link_suggestions[0].suggested, true)
  assert.equal(withSuggestion.data.link_suggestions[0].is_confirmed, false)
  assert.equal(withSuggestion.data.link_suggestions[0].evidence_type, "suggestion_only")

  // Intentar inyectar status falso via CHECK en DB falla por invariant CHECK
  await assert.rejects(
    db.query(
      `INSERT INTO public.sistema_task_publication_targets(project_id, client_id, task_id, platform, status, evidence_type)
       VALUES ($1, $2, $3, 'instagram', 'published', 'none')`,
      [projA1.id, clientA, legacyTask.id],
    ),
    /task_pub_targets_published_evidence/,
  )
})

test("Aislamiento de proyectos/clientes y enmascaramiento de permisos sociales", async () => {
  // Publicación en projA2 (mismo clientA) no se puede vincular a tarjeta de projA1;
  // y post social de projB (otro cliente) tampoco.
  const taskA2 = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo) VALUES ($1, $2, 'Evento A2') RETURNING id",
    [projA2, colA2],
  )).rows[0].id
  const pubA2 = (await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, account_ids, platform_results)
     VALUES ($1, $2, gen_random_uuid(), 'zp_other_proj', 'published', ARRAY['za_ig_a2'], '[{"platform":"instagram","accountId":"za_ig_a2","status":"published","platformPostId":"ig_a2","platformPostUrl":"https://ig.test/a2","publishedAt":"2026-12-10T10:00:00Z"}]'::jsonb)
     RETURNING id`,
    [projA2, taskA2],
  )).rows[0].id

  const crossProj = await mcpRpc(db, "mcp_editorial_link_publication", {
    idempotency_key: randomUUID(),
    task_id: legacyTask.id,
    publication_id: pubA2,
  })
  assert.equal(crossProj.ok, false)
  assert.equal(crossProj.error.code, "cross_project_link_forbidden")

  // Usuario sin social capability recibe datos sensibles enmascarados como "desconocido"
  await db.query("UPDATE public.sistema_social_posts SET task_id = NULL WHERE platform_post_id = 'ig_loose_1'")
  const pubA1 = (await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, account_ids, platform_results, last_verified_at)
     VALUES ($1, $2, gen_random_uuid(), 'zp_mask_1', 'published', ARRAY['za_ig_a'], '[{"platform":"instagram","accountId":"za_ig_a","status":"published","platformPostId":"ig_real_mask","platformPostUrl":"https://instagram.com/p/masked","publishedAt":"2026-12-10T14:00:00Z"}]'::jsonb, now())
     RETURNING id`,
    [projA1.id, legacyTask.id],
  )).rows[0].id
  assert.ok(pubA1)

  const masked = await mcpRpc(
    db,
    "mcp_editorial_get_task_publications",
    { task_id: legacyTask.id },
    { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID },
  )
  assert.equal(masked.ok, true)
  assert.equal(masked.data.social_details_included, false)
  const igTgt = masked.data.targets.find((t) => t.platform === "instagram")
  assert.equal(igTgt.status, "published")
  assert.equal(igTgt.public_url, "desconocido")
  assert.equal(igTgt.account_username, "desconocido")
  assert.equal(igTgt.zernio_post_id, "desconocido")

  // Limpiar publicación de prueba de legacyTask
  await db.query("DELETE FROM public.sistema_task_publication_targets WHERE task_id = $1", [legacyTask.id])
  await db.query("DELETE FROM public.sistema_zernio_publications WHERE id = $1", [pubA1])
})

test("Criterio 2 y 4: IG publicado / FB fallido, cobertura FB sin Zernio, webhooks duplicados/atrasados, stale sync y reintento", async () => {
  const splitTask = (await db.query(
    `INSERT INTO public.sistema_tasks(project_id, column_id, titulo, planned_publish_at, social_copy, orden)
     VALUES ($1, $2, 'Carrusel Promo Verano', '2026-12-12T18:00:00-03:00', 'Promo verano 2026 en Villa Carlos Paz', 1)
     RETURNING id`,
    [projA1.id, colTodo],
  )).rows[0].id

  const pubSplit = (await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids)
     VALUES ($1, $2, gen_random_uuid(), 'zp_split_1', 'scheduled', '2026-12-12T21:00:00Z', ARRAY['za_ig_a', 'za_fb_a'])
     RETURNING id`,
    [projA1.id, splitTask],
  )).rows[0].id
  assert.ok(pubSplit)

  // Webhook 1: IG publicado, FB fallido (t=10:05Z)
  const obs1 = {
    source: "provider_webhook",
    event_type: "post.partial",
    event_timestamp: "2026-12-12T21:05:00Z",
    observed_at: "2026-12-12T21:05:05Z",
    zernio_post_id: "zp_split_1",
    post_status: "partial",
    scheduled_for: "2026-12-12T21:00:00Z",
    is_test: false,
    platforms: [
      {
        platform: "instagram",
        provider_account_id: "za_ig_a",
        status: "published",
        platform_post_id: "ig_post_split",
        public_url: "https://instagram.com/p/split_ig",
        published_at: "2026-12-12T21:02:00Z",
      },
      {
        platform: "facebook",
        provider_account_id: "za_fb_a",
        status: "failed",
        error_code: "META_PERMISSION",
        error_message: "Falta permiso pages_manage_posts en Facebook",
      },
    ],
  }
  const apply1 = await serviceRpc(db, "social_apply_publication_observation", [obs1])
  assert.equal(apply1.ok, true)
  assert.equal(apply1.data.status, "partial")

  // Webhook duplicado exacto + webhook atrasado (21:00Z < 21:05Z) intentando pisar IG a scheduled
  const dup = await serviceRpc(db, "social_apply_publication_observation", [obs1])
  assert.equal(dup.ok, true)
  const staleObs = {
    source: "provider_webhook",
    event_type: "post.scheduled",
    event_timestamp: "2026-12-12T20:55:00Z",
    observed_at: "2026-12-12T21:10:00Z",
    zernio_post_id: "zp_split_1",
    post_status: "scheduled",
    scheduled_for: "2026-12-12T21:00:00Z",
    is_test: false,
    platforms: [
      { platform: "instagram", provider_account_id: "za_ig_a", status: "scheduled", scheduled_for: "2026-12-12T21:00:00Z" },
    ],
  }
  await serviceRpc(db, "social_apply_publication_observation", [staleObs])

  // Test: true debe ignorarse
  const testRes = await serviceRpc(db, "social_apply_publication_observation", [{ ...obs1, is_test: true }])
  assert.equal(testRes.data.ignored, true)

  const splitView = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: splitTask })
  assert.equal(splitView.data.overall_publication_status, "partial")
  const ig = splitView.data.targets.find((t) => t.platform === "instagram")
  const fb = splitView.data.targets.find((t) => t.platform === "facebook")
  assert.equal(ig.status, "published")
  assert.equal(ig.public_url, "https://instagram.com/p/split_ig")
  assert.equal(fb.status, "failed")
  assert.match(fb.error_message, /pages_manage_posts/)

  // Eventos no duplicados: 1 publication_confirmed (IG) y 1 publication_failed (FB)
  const evRes = await mcpRpc(db, "mcp_editorial_list_events", { task_id: splitTask, include_live_upcoming: false })
  assert.equal(evRes.data.items.filter((e) => e.event_type === "publication_confirmed").length, 1)
  assert.equal(evRes.data.items.filter((e) => e.event_type === "publication_failed").length, 1)

  // Caso réplica nativa a Facebook sin target en Zernio => FB queda unverifiable
  const nativeTask = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo, planned_publish_at) VALUES ($1, $2, 'Solo IG en Zernio', '2026-12-13T18:00:00-03:00') RETURNING id",
    [projA1.id, colTodo],
  )).rows[0].id
  await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, account_ids, platform_results, last_verified_at)
     VALUES ($1, $2, gen_random_uuid(), 'zp_native_ig', 'published', ARRAY['za_ig_a'], '[{"platform":"instagram","accountId":"za_ig_a","status":"published","platformPostId":"ig_only_1","platformPostUrl":"https://instagram.com/p/only1","publishedAt":"2026-12-13T21:00:00Z"}]'::jsonb, now())`,
    [projA1.id, nativeTask],
  )
  const nativeView = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: nativeTask })
  assert.equal(nativeView.data.overall_publication_status, "partial")
  const virtualFb = nativeView.data.targets.find((t) => t.platform === "facebook")
  assert.equal(virtualFb.status, "unverifiable")
  assert.equal(virtualFb.replication_mode, "meta_native_crosspost")
  assert.equal(virtualFb.is_virtual_coverage, true)

  // Caso sync atrasado (>15m después de scheduled_for sin verificación posterior) se calcula en lectura como unverifiable
  const staleSchedTask = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo) VALUES ($1, $2, 'Programada atrasada') RETURNING id",
    [projA2, colA2],
  )).rows[0].id
  const pastTime = new Date(Date.now() - 45 * 60_000).toISOString()
  const verifiedBefore = new Date(Date.now() - 90 * 60_000).toISOString()
  await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids, platform_results, last_verified_at)
     VALUES ($1, $2, gen_random_uuid(), 'zp_stale_1', 'scheduled', $3, ARRAY['za_ig_a2'], $4::jsonb, $5)`,
    [projA2, staleSchedTask, pastTime, JSON.stringify([{ platform: "instagram", accountId: "za_ig_a2", status: "scheduled", scheduledFor: pastTime }]), verifiedBefore],
  )
  const staleView = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: staleSchedTask })
  assert.equal(staleView.data.overall_publication_status, "unverifiable")
  assert.equal(staleView.data.targets[0].is_stale_sync, true)
  assert.equal(staleView.data.targets[0].unverifiable_reason, "stale_sync_past_scheduled_time")

  // Integración worker webhook.process + publications.reconcile sin tocar approval_status
  const reconTask = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo) VALUES ($1, $2, 'Reconciliación worker') RETURNING id",
    [projA2, colA2],
  )).rows[0].id
  const reconAsset = (await db.query(
    "INSERT INTO public.sistema_assets(task_id, project_id, nombre, approval_status, created_by) VALUES ($1, $2, 'flyer.png', 'approved_final', $3) RETURNING id",
    [reconTask, projA2, IDS.admin],
  )).rows[0].id
  await db.query(
    `INSERT INTO public.sistema_zernio_publications(project_id, task_id, request_id, zernio_post_id, status, scheduled_for, account_ids, platform_results, last_verified_at)
     VALUES ($1, $2, gen_random_uuid(), 'zp_worker_pub', 'scheduled', '2026-12-10T10:00:00Z', ARRAY['za_ig_a2'], '[{"platform":"instagram","accountId":"za_ig_a2","status":"scheduled"}]'::jsonb, '2026-12-10T09:00:00Z')`,
    [projA2, reconTask],
  )

  const fakeWorkerZernio = createZernioAdapter({
    apiKey: "test",
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname.replace("/api/v1", "")
      if (path === "/posts/zp_worker_pub") {
        return new Response(JSON.stringify({
          post: {
            _id: "zp_worker_pub",
            status: "published",
            scheduledFor: "2026-12-10T10:00:00Z",
            updatedAt: "2026-12-10T10:03:00Z",
            platforms: [{
              platform: "instagram",
              accountId: "za_ig_a2",
              status: "published",
              platformPostId: "ig_worker_99",
              platformPostUrl: "https://instagram.com/p/worker99",
              publishedAt: "2026-12-10T10:02:00Z",
            }],
          },
        }), { status: 200, headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "55" } })
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 })
    },
  })
  const worker = createSocialWorker({
    rpc: async (fn, args = {}) => {
      const placeholders = Object.keys(args)
      const named = placeholders.map((k, i) => `${k} => $${i + 1}`).join(", ")
      const vals = placeholders.map((k) => {
        const v = args[k]
        return v !== null && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) ? JSON.stringify(v) : v
      })
      await db.exec("SET ROLE service_role")
      try {
        const res = await db.query(`SELECT public.${fn}(${named}) AS r`, vals)
        const env = res.rows[0].r
        if (env && typeof env === "object" && "ok" in env) {
          if (!env.ok) throw new Error(env.error?.message || "rpc error")
          return env.data
        }
        return env
      } finally {
        await db.exec("RESET ROLE")
      }
    },
    zernio: fakeWorkerZernio,
    log: () => {},
  })

  await serviceRpc(db, "social_enqueue_job", ["publications.reconcile", "{}", `recon:${randomUUID()}`])
  await worker.runOnce({ workerId: "ed-w1", budgetMs: 10_000, kinds: ["publications.reconcile"], schedule: false })

  const reconView = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: reconTask })
  assert.equal(reconView.data.overall_publication_status, "published")
  assert.equal(reconView.data.targets[0].public_url, "https://instagram.com/p/worker99")
  // El worker nuevo no muta sistema_assets.approval_status
  const assetCheck = await db.query("SELECT approval_status FROM public.sistema_assets WHERE id = $1", [reconAsset])
  assert.equal(assetCheck.rows[0].approval_status, "approved_final")

  // Reintento genuino (failed -> scheduled) con un nuevo zernio_post_id
  await serviceRpc(db, "social_apply_publication_observation", [{
    source: "provider_sync",
    event_type: "post.scheduled",
    event_timestamp: "2026-12-12T21:10:00Z",
    observed_at: "2026-12-12T21:10:05Z",
    local_publication_id: pubSplit,
    zernio_post_id: "zp_split_retry_2",
    post_status: "partial",
    scheduled_for: "2026-12-12T21:30:00Z",
    is_test: false,
    platforms: [
      { platform: "facebook", provider_account_id: "za_fb_a", status: "scheduled", scheduled_for: "2026-12-12T21:30:00Z" },
    ],
  }])
  const retriedView = await mcpRpc(db, "mcp_editorial_get_task_publications", { task_id: splitTask })
  assert.equal(retriedView.data.targets.find((t) => t.platform === "facebook").status, "scheduled")
  assert.equal(retriedView.data.targets.find((t) => t.platform === "instagram").status, "published")
})

test("Criterio 3: 4 fechas, zonas horarias, 'desconocido' y vista separada de tarjetas sin fecha", async () => {
  // Tarjeta sin fecha de publicación pero CON deadline interno -> aparece en editorial_list_undated
  const undatedTask = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo, deadline, task_type) VALUES ($1, $2, 'Story sin fecha salida', '2026-12-20T18:00:00Z', 'story') RETURNING id",
    [projA1.id, colTodo],
  )).rows[0].id

  const undated = await mcpRpc(db, "mcp_editorial_list_undated", { project_id: projA1.id })
  const foundUndated = undated.data.items.find((i) => i.task_id === undatedTask)
  assert.ok(foundUndated)
  assert.equal(foundUndated.copy.value, "desconocido")
  assert.equal(foundUndated.approval.status, "desconocido")
  assert.equal(foundUndated.final_files.status, "desconocido")

  // Tarjeta en México (America/Mexico_City = UTC-6) a las 22:00 local = 04:00Z del día siguiente
  const mxTask = (await db.query(
    "INSERT INTO public.sistema_tasks(project_id, column_id, titulo, planned_publish_at, task_type) VALUES ($1, $2, 'Post Noche MX', '2026-12-18T22:00:00-06:00', 'post') RETURNING id",
    [projB.id, colB],
  )).rows[0].id

  const calMx = await mcpRpc(db, "mcp_editorial_get_calendar", {
    project_id: projB.id,
    date_from: "2026-12-18",
    date_to: "2026-12-18",
  })
  const itemMx = calMx.data.items.find((i) => i.task_id === mxTask)
  assert.ok(itemMx, "Debe respetar el rango local del proyecto en America/Mexico_City")
  assert.equal(itemMx.project_timezone, "America/Mexico_City")
  assert.equal(itemMx.dates.planned_publish_local, "2026-12-18T22:00:00-06:00")
  assert.equal(itemMx.task_path, `/sistema?taskId=${mxTask}`)
})

test("Criterio 5: Preview zero-write + firma HMAC + rechazo por concurrencia + apply atómico + replay + undo atómico", async () => {
  const t1 = (await db.query("INSERT INTO public.sistema_tasks(project_id, column_id, titulo, priority) VALUES ($1, $2, 'Lote Card 1', 'P3') RETURNING id", [projA1.id, colTodo])).rows[0].id
  const t2 = (await db.query("INSERT INTO public.sistema_tasks(project_id, column_id, titulo, priority) VALUES ($1, $2, 'Lote Card 2', 'P4') RETURNING id", [projA1.id, colTodo])).rows[0].id

  const ops = [
    { task_id: t1, changes: { column_id: colReady, planned_publish_at: "2026-12-22T15:00:00-03:00", assignee_id: IDS.member } },
    { task_id: t2, changes: { column_id: colReady, priority: "P1" } },
  ]

  const opsCountBefore = (await db.query("SELECT count(*)::int AS n FROM private.mcp_operations")).rows[0].n
  const logCountBefore = (await db.query("SELECT count(*)::int AS n FROM public.sistema_kanban_change_log")).rows[0].n

  const preview = await mcpRpc(db, "mcp_tasks_preview_batch_update", {
    project_id: projA1.id,
    operations: ops,
  })
  assert.equal(preview.ok, true)
  assert.equal(preview.data.write_applied, false)
  assert.equal(preview.data.count, 2)
  assert.ok(preview.data.preview_token.startsWith("v1."))

  // Preview escribió CERO filas en tablero/operaciones/changelog
  assert.equal((await db.query("SELECT count(*)::int AS n FROM private.mcp_operations")).rows[0].n, opsCountBefore)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.sistema_kanban_change_log")).rows[0].n, logCountBefore)
  assert.equal((await db.query("SELECT column_id FROM public.sistema_tasks WHERE id = $1", [t1])).rows[0].column_id, colTodo)

  // Token adulterado es rechazado
  const tampered = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: randomUUID(),
    preview_token: preview.data.preview_token.slice(0, -1) + (preview.data.preview_token.endsWith("a") ? "b" : "a"),
    operations: ops,
  })
  assert.equal(tampered.ok, false)
  assert.equal(tampered.error.code, "invalid_preview_token")

  // Token usado por otro actor/cliente es rechazado
  const wrongActor = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: randomUUID(),
    preview_token: preview.data.preview_token,
    operations: ops,
  }, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID })
  assert.equal(wrongActor.ok, false)
  assert.equal(wrongActor.error.code, "invalid_preview_token")

  // Edición concurrente de t2 antes del apply debe rechazar TODO el lote sin aplicar t1
  await db.query("UPDATE public.sistema_tasks SET priority = 'P2' WHERE id = $1", [t2])
  const conflict = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: randomUUID(),
    preview_token: preview.data.preview_token,
    operations: ops,
  })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.error.code, "concurrent_modification")
  assert.equal(conflict.error.details.conflicts.length, 1)
  assert.equal(conflict.error.details.conflicts[0].task_id, t2)
  // Confirmar que t1 siguió intacta en colTodo
  assert.equal((await db.query("SELECT column_id FROM public.sistema_tasks WHERE id = $1", [t1])).rows[0].column_id, colTodo)

  // Nuevo preview + apply exitoso + replay idempotente
  const preview2 = await mcpRpc(db, "mcp_tasks_preview_batch_update", { project_id: projA1.id, operations: ops })
  assert.equal(preview2.ok, true)

  const idemKey = randomUUID()
  const applied = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: idemKey,
    preview_token: preview2.data.preview_token,
    operations: ops,
    reason: "Aprobar salida de verano",
  })
  assert.equal(applied.ok, true)
  assert.equal(applied.data.status, "committed")
  assert.equal(applied.data.idempotent_replay, false)

  // Replay idempotente tras el commit devuelve la operación original
  const replay = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: idemKey,
    preview_token: preview2.data.preview_token,
    operations: ops,
    reason: "Aprobar salida de verano",
  })
  assert.equal(replay.ok, true)
  assert.equal(replay.data.idempotent_replay, true)
  assert.equal(replay.data.operation_id, applied.data.operation_id)

  // Se registró changelog + evento schedule_changed atribuido al MCP
  const logs = await db.query("SELECT task_id, actor_id, source, changed_fields FROM public.sistema_kanban_change_log WHERE mcp_operation_id = $1 ORDER BY task_id", [applied.data.operation_id])
  assert.equal(logs.rows.length, 2)
  assert.equal(logs.rows[0].source, "mcp")

  // Undo atómico falla completamente si t1 fue editada después, sin revertir t2 ni t1
  await db.query("UPDATE public.sistema_tasks SET titulo = 'Editada por humano' WHERE id = $1", [t1])
  const failedUndo = await mcpRpc(db, "mcp_tasks_void_operation", { operation_id: applied.data.operation_id, reason: "Probar rollback" })
  assert.equal(failedUndo.ok, false)
  assert.equal(failedUndo.error.code, "undo_superseded")
  const t2AfterFailedUndo = (await db.query("SELECT column_id, priority FROM public.sistema_tasks WHERE id = $1", [t2])).rows[0]
  assert.equal(t2AfterFailedUndo.column_id, colReady, "Undo fallido no debe dejar restaurada a t2 a medias")
  assert.equal(t2AfterFailedUndo.priority, "P1")

  // Snapshots antiguos sin clave planned_publish_at la preservan al anular
  const legacyTaskOp = (await db.query(
    `INSERT INTO public.sistema_tasks(project_id, column_id, titulo, planned_publish_at)
     VALUES ($1, $2, 'Con fecha nueva', '2026-12-25T15:00:00Z') RETURNING id`,
    [projA1.id, colTodo],
  )).rows[0].id
  const opLegacy = (await db.query(
    `INSERT INTO private.mcp_operations(user_id, client_id, session_id, grant_id, operation_type, capability, idempotency_key, normalized_payload, payload_hash, approval_mode, status, committed_at, entity_table, entity_id)
     VALUES ($1, $2, '00000000-0000-4000-9000-000000000020', (SELECT id FROM private.mcp_access_grants LIMIT 1), 'tasks.update_task', 'tasks.write', $3, '{}'::jsonb, 'abc', 'direct', 'committed', now() + interval '1 hour', 'sistema_tasks', $4)
     RETURNING id`,
    [IDS.admin, OAUTH_CLIENT_ID, randomUUID(), legacyTaskOp],
  )).rows[0].id
  await db.query(
    `INSERT INTO private.mcp_operation_undo(operation_id, ordinal, undo_action, entity_table, entity_id, snapshot)
     VALUES ($1, 0, 'restore_row', 'sistema_tasks', $2, jsonb_build_object('titulo', 'Viejo titulo', 'priority', 'P4', 'labels', '[]'::jsonb, 'column_id', $3::text, 'orden', 0, 'completed', false))`,
    [opLegacy, legacyTaskOp, colTodo],
  )
  const voidLegacy = await mcpRpc(db, "mcp_tasks_void_operation", { operation_id: opLegacy, reason: "Undo pre-migracion" })
  assert.equal(voidLegacy.ok, true)
  const legacyRestored = (await db.query("SELECT titulo, planned_publish_at FROM public.sistema_tasks WHERE id = $1", [legacyTaskOp])).rows[0]
  assert.equal(legacyRestored.titulo, "Viejo titulo")
  assert.ok(legacyRestored.planned_publish_at !== null, "Snapshot previo sin planned_publish_at no debe borrarla")

  // Preview en TimeZone UTC y apply en America/Mexico_City no genera falsos conflictos
  const tzTask = (await db.query("INSERT INTO public.sistema_tasks(project_id, column_id, titulo) VALUES ($1, $2, 'Cross TZ') RETURNING id", [projB.id, colB])).rows[0].id
  const tzOps = [{ task_id: tzTask, changes: { priority: "P1" } }]
  await db.exec("SET TIME ZONE 'UTC'")
  const prevUtc = await mcpRpc(db, "mcp_tasks_preview_batch_update", { project_id: projB.id, operations: tzOps })
  await db.exec("SET TIME ZONE 'America/Mexico_City'")
  const applyMx = await mcpRpc(db, "mcp_tasks_apply_batch_update", {
    idempotency_key: randomUUID(),
    preview_token: prevUtc.data.preview_token,
    operations: tzOps,
  })
  await db.exec("RESET TIME ZONE")
  assert.equal(applyMx.ok, true)
})
