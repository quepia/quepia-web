import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { PGlite } from "@electric-sql/pglite"
import { IDS, claims, installControlPlane, setGrant } from "./control-plane-harness.mjs"

const db = new PGlite()
// MCP_TEST_LEGACY=1 corre contra las funciones anteriores y reproduce las fallas.
await installControlPlane((sql) => db.exec(sql), { fixed: !process.env.MCP_TEST_LEGACY })
await db.query("SELECT set_config('request.jwt.claims', $1, false)", [claims])

const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0]
const context = () => one("SELECT public.mcp_get_context('{}')")
const authorize = (capability, rateClass = "read", action = "prueba") =>
  one("SELECT private.mcp_authorize($1, $3, $2)", [capability, rateClass, action])

// La prueba del tope no puede quedar a caballo de dos minutos.
async function freshMinute() {
  const seconds = Number(await one("SELECT EXTRACT(SECOND FROM clock_timestamp())::FLOAT8"))
  if (seconds > 50) await new Promise((r) => setTimeout(r, (60.2 - seconds) * 1000))
}

beforeEach(async () => {
  await setGrant((sql) => db.exec(sql), ["accounting.read", "accounting.expense.write", "tasks.read", "tasks.write"])
  await db.exec("DELETE FROM private.mcp_rate_budgets; DELETE FROM private.mcp_connections;")
  if (!process.env.MCP_TEST_LEGACY) await db.exec("DELETE FROM private.mcp_rate_slots;")
})

test("se conecta sin permisos contables y cada permiso vale por separado", async () => {
  await setGrant((sql) => db.exec(sql), ["tasks.read", "tasks.write"])
  const result = await context()
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.data.capabilities, ["tasks.read", "tasks.write"])
  assert.equal(result.data.read_only, false)
  assert.equal((await authorize("tasks.write", "write")).ok, true)
  assert.equal((await authorize("accounting.read")).error.code, "missing_capability")
  assert.equal((await authorize("accounting.expense.write", "write")).error.code, "missing_capability")
})

test("un grant sin permisos no conecta y ninguna otra acción puede omitir la capacidad", async () => {
  assert.equal((await authorize(null)).error.code, "missing_capability")
  await setGrant((sql) => db.exec(sql), [])
  assert.equal((await context()).error.code, "missing_capability")
})

test("el interruptor global de sólo lectura se sigue informando", async () => {
  await db.exec("UPDATE private.mcp_config SET value = 'true' WHERE key = 'read_only'")
  try {
    assert.equal((await context()).data.read_only, true)
    assert.equal((await authorize("tasks.write", "write")).error.code, "mcp_read_only")
  } finally {
    await db.exec("UPDATE private.mcp_config SET value = 'false' WHERE key = 'read_only'")
  }
})

test("el tope por minuto es exacto y dice cuánto falta de verdad", async () => {
  await freshMinute()
  for (let used = 1; used <= 10; used += 1) {
    const result = await authorize("tasks.write", "write")
    assert.equal(result.ok, true)
    assert.equal(result.data.rate_remaining, 10 - used)
  }
  const denied = await authorize("tasks.write", "write")
  assert.equal(denied.error.code, "rate_limit_exceeded")
  const left = 60 - Number(await one("SELECT EXTRACT(SECOND FROM clock_timestamp())::FLOAT8"))
  assert.ok(Math.abs(denied.error.details.retry_after_seconds - left) <= 2, JSON.stringify(denied))
  assert.equal((await authorize("tasks.read")).ok, true, "otra capacidad tiene su propio cupo")
  assert.equal(
    await one("SELECT count(*)::INT FROM private.mcp_audit_log WHERE event_type = 'rate_limit.denied'"), 1)
})

test("last_seen_at se actualiza cada tanto, no en cada llamada", async () => {
  await context()
  const seen = () => one("SELECT last_seen_at::TEXT FROM private.mcp_connections")
  const first = await seen()
  await context()
  assert.equal(await seen(), first)
  await db.exec("UPDATE private.mcp_connections SET last_seen_at = now() - INTERVAL '5 minutes'")
  const stale = await seen()
  await context()
  assert.notEqual(await seen(), stale)
  assert.equal(await one("SELECT count(*)::INT FROM private.mcp_connections"), 1)
})

test("revocar el grant o cerrar la sesión corta en la llamada siguiente", async () => {
  assert.equal((await context()).ok, true)
  await db.exec(`UPDATE private.mcp_access_grants SET revoked_at = now()`)
  try {
    assert.equal((await context()).error.code, "missing_capability")
    assert.equal((await authorize("tasks.read")).error.code, "missing_capability")
  } finally {
    await db.exec(`UPDATE private.mcp_access_grants SET revoked_at = NULL`)
  }
  await db.exec("UPDATE auth.sessions SET not_after = now() - INTERVAL '1 second'")
  try {
    assert.equal((await context()).error.code, "invalid_session")
  } finally {
    await db.exec("UPDATE auth.sessions SET not_after = NULL")
  }
})

test("purga el uso viejo y conserva el del minuto actual", async () => {
  await db.exec(`
    INSERT INTO private.mcp_rate_budgets(user_id, client_id, capability, rate_class, window_started_at, request_count)
    VALUES ('${IDS.user}', '${IDS.client}', 'tasks.read', 'read', now() - INTERVAL '2 days', 3),
           ('${IDS.user}', '${IDS.client}', 'tasks.read', 'read', now(), 3);`)
  await authorize("tasks.read")
  await context()
  assert.equal(await one("SELECT count(*)::INT FROM private.mcp_rate_budgets"), 1)
  assert.equal(await one("SELECT count(*)::INT FROM private.mcp_rate_slots"), 1)
})
