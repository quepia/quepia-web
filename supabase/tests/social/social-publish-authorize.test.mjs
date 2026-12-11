import test from "node:test"
import assert from "node:assert/strict"
import { IDS } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc, OAUTH_CLIENT_2_ID, OAUTH_CLIENT_ID } from "./editorial-harness.mjs"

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
