// Contención real entre sesiones. PGlite tiene una sola conexión, así que esta
// prueba necesita un Postgres descartable:
//   MCP_TEST_DATABASE_URL=postgres://… MCP_TEST_PG_MODULE=/ruta/a/pg/lib/index.js \
//     node --test supabase/tests/mcp/control-plane-concurrency.test.mjs
// Crea y borra los esquemas auth y private: nunca apuntarla a una base real.
import test from "node:test"
import assert from "node:assert/strict"
import { claims, installControlPlane, setGrant } from "./control-plane-harness.mjs"

const url = process.env.MCP_TEST_DATABASE_URL
const skip = url ? false : "falta MCP_TEST_DATABASE_URL"
if (url && !/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("Sólo se admite un Postgres local")

test("una llamada lenta no frena a las demás y el tope se respeta", { skip }, async () => {
  const { default: pg } = await import(process.env.MCP_TEST_PG_MODULE ?? "pg")
  const connect = async () => {
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    await client.query("SELECT set_config('request.jwt.claims', $1, false)", [claims])
    await client.query("SET lock_timeout = '1s'")
    return client
  }
  const admin = await connect()
  const exec = (sql) => admin.query(sql)
  await exec("DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA IF EXISTS private CASCADE; DROP FUNCTION IF EXISTS public.mcp_get_context; DROP FUNCTION IF EXISTS public.sistema_is_admin;")
  await installControlPlane(exec, { fixed: !process.env.MCP_TEST_LEGACY })
  await setGrant(exec, ["accounting.read", "tasks.read", "tasks.write"])

  const seconds = Number((await admin.query("SELECT EXTRACT(SECOND FROM clock_timestamp())::FLOAT8 AS s")).rows[0].s)
  if (seconds > 45) await new Promise((r) => setTimeout(r, (60.2 - seconds) * 1000))

  const slow = await connect()
  const others = await Promise.all(Array.from({ length: 14 }, connect))
  const call = async (client, sql) => (await client.query(`SELECT ${sql} AS r`)).rows[0].r
  try {
    // La primera conexión de la sesión queda abierta sin confirmar.
    await slow.query("BEGIN")
    assert.equal((await call(slow, "private.mcp_authorize('tasks.write', 'lenta', 'write')")).ok, true)

    const started = Date.now()
    const context = await call(others[0], "public.mcp_get_context('{}')")
    assert.equal(context.ok, true, JSON.stringify(context))
    assert.ok(Date.now() - started < 500, `esperó ${Date.now() - started} ms`)

    // 14 a la vez contra un cupo de 10 con 1 en curso: entran exactamente 9.
    await Promise.all(others.map((client) => client.query("BEGIN")))
    const results = await Promise.all(others.map((client) =>
      call(client, "private.mcp_authorize('tasks.write', 'rapida', 'write')")))
    assert.equal(results.filter((r) => r.ok).length, 9)
    assert.ok(results.filter((r) => !r.ok).every((r) => r.error.code === "rate_limit_exceeded"))
    await Promise.all(others.map((client) => client.query("COMMIT")))
    await slow.query("COMMIT")
    assert.equal((await admin.query("SELECT count(*)::INT AS n FROM private.mcp_rate_slots")).rows[0].n, 10)
    assert.equal((await admin.query("SELECT count(*)::INT AS n FROM private.mcp_connections")).rows[0].n, 1)
  } finally {
    await Promise.all([admin, slow, ...others].map((client) => client.end()))
  }
})
