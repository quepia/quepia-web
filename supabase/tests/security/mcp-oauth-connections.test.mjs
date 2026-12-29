import test from "node:test"
import assert from "node:assert/strict"
import {
  ADMIN, ADMIN_SESSION, CAPABILITIES, MEMBER, MEMBER_SESSION, RESOURCE_URI,
  addClient, createOAuthDb, issuedAudience, webRpc,
} from "./mcp-oauth-harness.mjs"

const id = (n) => `00000000-0000-4000-9000-0000000000${n}`
const CLAUDE = id("c1"), CHATGPT = id("c2"), HALF = id("c3"), REVOKED = id("c4")

const db = await createOAuthDb(["_mcp_oauth_request_details.sql", "_mcp_web_actions_require_aal2.sql"])
await addClient(db, CLAUDE)
await addClient(db, CHATGPT, { name: "ChatGPT", redirect: "https://chatgpt.com/connector/oauth/abc" })
await addClient(db, HALF)
await addClient(db, REVOKED)

const consent = (client) => db.query("INSERT INTO auth.oauth_consents(user_id,client_id) VALUES ($1,$2)", [ADMIN, client])
const request = (authorizationId, client, user = ADMIN) => db.query(
  "INSERT INTO auth.oauth_authorizations(authorization_id,client_id,user_id,redirect_uri) VALUES ($1,$2,$3,'http://localhost/cb')",
  [authorizationId, client, user])
const details = (authorizationId, options) => webRpc(db, "mcp_get_oauth_request", { authorization_id: authorizationId }, options)
const listed = async (client) => (await webRpc(db, "mcp_list_oauth_clients")).data.clients.find((c) => c.id === client)
const granted = async (client) => (await db.query(
  `SELECT gc.capability FROM private.mcp_access_grant_capabilities gc JOIN private.mcp_access_grants g ON g.id=gc.grant_id
   WHERE g.client_id=$1 AND g.revoked_at IS NULL ORDER BY 1`, [client])).rows.map((r) => r.capability)

test("la base exige doble factor para conectar, revocar y anular", async () => {
  for (const [fn, arg] of [
    ["mcp_provision_oauth_client", { client_id: CLAUDE }],
    ["mcp_revoke_oauth_client_grant", { client_id: CLAUDE }],
    ["mcp_web_void_operation", { operation_id: id("ff") }],
  ]) for (const aal of ["aal1", null]) {
    const result = await webRpc(db, fn, arg, { aal })
    assert.equal(result.ok, false, fn)
    assert.equal(result.error.code, "aal2_required", fn)
  }
  assert.deepEqual(await granted(CLAUDE), [])
})

test("sin doble factor el panel sigue siendo legible y quien no administra queda afuera", async () => {
  assert.equal((await webRpc(db, "mcp_list_oauth_clients", {}, { aal: "aal1" })).ok, true)
  for (const fn of ["mcp_list_oauth_clients", "mcp_get_oauth_request"])
    assert.equal((await webRpc(db, fn, {}, { user: MEMBER, session: MEMBER_SESSION })).error.code, "forbidden")
})

test("la pantalla informa exactamente lo que la aprobación concede", async () => {
  await request("auth-claude", CLAUDE)
  await request("auth-chatgpt", CHATGPT)
  for (const [authorizationId, client, expected, denied] of [
    ["auth-claude", CLAUDE, CAPABILITIES, []],
    ["auth-chatgpt", CHATGPT, CAPABILITIES.filter((c) => c !== "social.publish.write"), ["social.publish.write"]],
  ]) {
    const before = (await details(authorizationId)).data
    assert.equal(before.client_id, client)
    assert.equal(before.connection_state, "none")
    assert.deepEqual(before.capabilities.map((c) => c.id), expected)
    assert.ok(before.capabilities.every((c) => c.description))
    assert.deepEqual(before.denied_capabilities, denied)
    await consent(client)
    const provisioned = await webRpc(db, "mcp_provision_oauth_client", { client_id: client })
    assert.equal(provisioned.ok, true)
    // Las conexiones siguen funcionando con el mínimo actual.
    assert.equal(provisioned.data.policy.min_aal, "aal1")
    assert.deepEqual(await granted(client), expected)
    assert.equal((await details(authorizationId)).data.connection_state, "active")
    assert.equal(await issuedAudience(db, client), RESOURCE_URI)
  }
})

test("una solicitud ajena o inexistente no revela nada", async () => {
  await request("auth-ajena", CLAUDE, MEMBER)
  for (const authorizationId of ["auth-ajena", "no-existe"])
    assert.equal((await details(authorizationId)).error.code, "oauth_request_not_found")
  assert.equal((await webRpc(db, "mcp_get_oauth_request", {})).error.code, "invalid_request")
  assert.equal((await details("auth-claude", { extra: { client_id: CLAUDE } })).ok, false)
})

test("una conexión a medio aprobar se ve, se descarta y se vuelve a conectar", async () => {
  await consent(HALF)
  await request("auth-half", HALF)
  // El fallo: consentida en Supabase, sin permiso propio, el token no sirve.
  assert.equal(await issuedAudience(db, HALF), "authenticated")
  assert.equal((await details("auth-half")).data.connection_state, "none")
  const row = await listed(HALF)
  assert.equal(row.consented, true)
  assert.equal(row.enabled, false)
  assert.equal(row.grant, undefined)
  const revoke = await webRpc(db, "mcp_revoke_oauth_client_grant", { client_id: HALF })
  assert.equal(revoke.ok, true)
  await db.query("UPDATE auth.oauth_consents SET revoked_at=now() WHERE client_id=$1", [HALF])
  assert.equal(await listed(HALF), undefined)
  await webRpc(db, "mcp_provision_oauth_client", { client_id: HALF })
  assert.equal(await issuedAudience(db, HALF), RESOURCE_URI)
})

test("una revocación a propósito no se restaura sola aunque quede el consentimiento", async () => {
  await consent(REVOKED)
  await request("auth-revoked", REVOKED)
  await webRpc(db, "mcp_provision_oauth_client", { client_id: REVOKED })
  await webRpc(db, "mcp_revoke_oauth_client_grant", { client_id: REVOKED })
  assert.equal((await details("auth-revoked")).data.connection_state, "revoked")
  await webRpc(db, "mcp_list_oauth_clients")
  assert.deepEqual(await granted(REVOKED), [])
  assert.equal(await issuedAudience(db, REVOKED), "authenticated")
})

test("un cliente deshabilitado no cuenta como conexión activa", async () => {
  await db.query("UPDATE private.mcp_client_policies SET enabled=false WHERE client_id=$1", [CHATGPT])
  assert.equal((await details("auth-chatgpt")).data.connection_state, "revoked")
  await db.query("UPDATE private.mcp_client_policies SET enabled=true WHERE client_id=$1", [CHATGPT])
})

test("el último uso sale de la auditoría aunque la sesión ya no exista", async () => {
  assert.equal((await listed(CLAUDE)).last_used_at, undefined)
  await db.query(
    `INSERT INTO private.mcp_audit_log(event_type,action,outcome,actor_user_id,client_id,session_id,created_at)
     VALUES ('context.read','mcp_get_context','success',$1,$2,$3,'2026-10-01T12:00:00Z')`, [ADMIN, CLAUDE, ADMIN_SESSION])
  const row = await listed(CLAUDE)
  assert.equal(new Date(row.last_used_at).toISOString(), "2026-10-01T12:00:00.000Z")
  assert.ok(row.registered_at)
})
