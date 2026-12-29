import test from "node:test"
import assert from "node:assert/strict"
import { IDS } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc, OAUTH_CLIENT_2_ID, OAUTH_CLIENT_ID, SESSION_ID } from "./editorial-harness.mjs"

// social_publish_authorize: las consultas aceptan el permiso de solo lectura
// social.analytics.read; las escrituras siguen exigiendo social.publish.write.
const db = await createEditorialDb()
await grantMcpCapabilities(db, { userId: IDS.admin, clientId: OAUTH_CLIENT_ID, capabilities: ["tasks.read", "social.analytics.read"] })
await grantMcpCapabilities(db, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID, capabilities: ["social.publish.write"] })
await grantMcpCapabilities(db, { userId: IDS.member, clientId: OAUTH_CLIENT_2_ID, capabilities: ["social.publish.write", "social.analytics.read"] })

const PROJECT = "00000000-0000-4000-8000-0000000000aa"
const TASK = "00000000-0000-4000-8000-0000000000bb"
const authorize = (action, extra = {}, who = {}) => mcpRpc(db, "social_publish_authorize", {
  action, rate_class: "read", project_id: PROJECT, task_id: TASK, ...extra,
}, who)

test("solo lectura: consulta publicaciones por tarjeta con social.analytics.read", async () => {
  const result = await authorize("social_list_publications")
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.data.capability, "social.analytics.read")
  const targets = await authorize("social_list_publish_targets")
  assert.equal(targets.ok, true)
})

test("solo lectura: ninguna escritura pasa, aunque el cliente declare rate_class read", async () => {
  for (const action of ["social_publish_task", "social_cancel_publication", "social_retry_publication", "social_attach_media", "social_remove_media", "social_create_media_upload"]) {
    const result = await authorize(action)
    assert.equal(result.ok, false, action)
    assert.equal(result.error.code, "missing_capability", action)
  }
})

test("social.publish.write sigue habilitando lectura y escritura", async () => {
  const who = { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID }
  const read = await authorize("social_list_publications", {}, who)
  assert.equal(read.ok, true)
  assert.equal(read.data.capability, "social.publish.write")
  const write = await authorize("social_publish_task", { rate_class: "write" }, who)
  assert.equal(write.ok, true)
})

test("sin administrador global no hay acceso, ni siquiera de lectura", async () => {
  const result = await authorize("social_list_publications", {}, { userId: IDS.member, clientId: OAUTH_CLIENT_2_ID })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, "forbidden")
})

test("acción desconocida rechazada", async () => {
  const result = await authorize("social_delete_everything")
  assert.equal(result.error.code, "invalid_request")
})

const lastAudit = async () => (await db.query("SELECT * FROM private.mcp_audit_log ORDER BY id DESC LIMIT 1")).rows[0]

test("la auditoría identifica la conexión y la sesión", async () => {
  await authorize("social_list_publications")
  const read = await lastAudit()
  assert.deepEqual([read.event_type, read.client_id, read.session_id, read.capability],
    ["tool.read", OAUTH_CLIENT_ID, SESSION_ID, "social.analytics.read"])
  await authorize("social_publish_task", {}, { userId: IDS.admin2, clientId: OAUTH_CLIENT_2_ID })
  const write = await lastAudit()
  assert.deepEqual([write.event_type, write.client_id, write.session_id], ["tool.write", OAUTH_CLIENT_2_ID, SESSION_ID])
})

test("una lectura permitida no pide antes el permiso de publicar", async () => {
  // Se envuelve mcp_authorize para ver qué permisos se le piden.
  await db.exec(`
    CREATE TABLE private.asked(capability text);
    ALTER FUNCTION private.mcp_authorize(TEXT, TEXT, TEXT, BOOLEAN) RENAME TO mcp_authorize_original;
    CREATE FUNCTION private.mcp_authorize(a TEXT, b TEXT, c TEXT DEFAULT 'read', d BOOLEAN DEFAULT true) RETURNS JSONB
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
    BEGIN INSERT INTO private.asked VALUES (a); RETURN private.mcp_authorize_original(a, b, c, d); END $$;`)
  await authorize("social_list_publications")
  await authorize("social_publish_task")
  const { rows } = await db.query("SELECT capability FROM private.asked")
  assert.deepEqual(rows.map((row) => row.capability), ["social.analytics.read", "social.publish.write"])
})
