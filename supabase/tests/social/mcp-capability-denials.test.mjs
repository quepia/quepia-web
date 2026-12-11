import test from "node:test"
import assert from "node:assert/strict"
import { IDS } from "./harness.mjs"
import { createEditorialDb, grantMcpCapabilities, mcpRpc } from "./editorial-harness.mjs"

// ChatGPT (redirect https://chatgpt.com/...) consulta publicaciones y el
// calendario editorial, pero nunca recibe social.publish.write, aunque el
// aprovisionamiento lo otorgue por defecto en cada reconexión.
const CHATGPT = "00000000-0000-4000-9000-0000000000c1"
const CLAUDE = "00000000-0000-4000-9000-0000000000c2"
const ALL = ["tasks.read", "tasks.write", "social.analytics.read", "social.publish.write", "intelligence.read"]

const db = await createEditorialDb()
await db.query(
  "INSERT INTO auth.oauth_clients(id, name, redirect_uris) VALUES ($1, 'ChatGPT', 'https://chatgpt.com/connector/oauth/abc'), ($2, 'Claude', 'https://claude.ai/api/mcp/auth_callback')",
  [CHATGPT, CLAUDE],
)
await db.query("INSERT INTO private.mcp_client_policies(client_id, enabled) VALUES ($1, true), ($2, true)", [CHATGPT, CLAUDE])
// Igual que el aprovisionamiento: inserta todas las capacidades por defecto.
await grantMcpCapabilities(db, { userId: IDS.admin, clientId: CHATGPT, capabilities: ALL })
await grantMcpCapabilities(db, { userId: IDS.admin, clientId: CLAUDE, capabilities: ALL })

const caps = async (clientId) => (await db.query(
  `SELECT gc.capability FROM private.mcp_access_grant_capabilities gc
   JOIN private.mcp_access_grants g ON g.id = gc.grant_id WHERE g.client_id = $1 ORDER BY 1`, [clientId])).rows.map((r) => r.capability)
const clientCaps = async (clientId) => (await db.query(
  "SELECT capability FROM private.mcp_client_capabilities WHERE client_id = $1 ORDER BY 1", [clientId])).rows.map((r) => r.capability)
const authorize = (clientId, action) => mcpRpc(db, "social_publish_authorize", { action, project_id: null }, { userId: IDS.admin, clientId })

test("ChatGPT no recibe social.publish.write; Claude sí", async () => {
  assert.equal((await caps(CHATGPT)).includes("social.publish.write"), false)
  assert.equal((await clientCaps(CHATGPT)).includes("social.publish.write"), false)
  assert.deepEqual(await caps(CHATGPT), ["intelligence.read", "social.analytics.read", "tasks.read", "tasks.write"])
  assert.equal((await caps(CLAUDE)).includes("social.publish.write"), true)
})

test("ChatGPT consulta publicaciones pero no puede publicar", async () => {
  const read = await authorize(CHATGPT, "social_list_publications")
  assert.equal(read.ok, true, JSON.stringify(read))
  assert.equal(read.data.capability, "social.analytics.read")
  for (const action of ["social_publish_task", "social_cancel_publication", "social_attach_media", "social_retry_publication"]) {
    const write = await authorize(CHATGPT, action)
    assert.equal(write.ok, false, action)
    assert.equal(write.error.code, "missing_capability", action)
  }
})

test("una reconexión que vuelve a otorgar los permisos por defecto no habilita publicar", async () => {
  const grant = (await db.query("SELECT id FROM private.mcp_access_grants WHERE client_id = $1", [CHATGPT])).rows[0].id
  await db.query("INSERT INTO private.mcp_access_grant_capabilities(grant_id, capability) VALUES ($1, 'social.publish.write') ON CONFLICT DO NOTHING", [grant])
  await db.query("INSERT INTO private.mcp_client_capabilities(client_id, capability) VALUES ($1, 'social.publish.write') ON CONFLICT DO NOTHING", [CHATGPT])
  assert.equal((await caps(CHATGPT)).includes("social.publish.write"), false)
  assert.equal((await clientCaps(CHATGPT)).includes("social.publish.write"), false)
})
