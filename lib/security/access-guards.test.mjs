import test from "node:test"
import assert from "node:assert/strict"
import { projectModule } from "../../scripts/lib/load-project-module.mjs"

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const PROJECT = "00000000-0000-4000-8000-000000000004"
const event = { titulo: "Publicación", fecha_inicio: "2026-12-30T00:00:00" }

function query(result) {
  const chain = { then: (ok, fail) => Promise.resolve(result).then(ok, fail) }
  for (const name of ["select", "eq", "in", "maybeSingle", "single", "insert", "update", "order", "limit"]) chain[name] = () => chain
  return chain
}

function setup({ user = USER, profile = {}, permission = true, claims = {} } = {}) {
  const inserted = []
  const rpcs = []
  const server = {
    auth: {
      getUser: async () => user ? { data: { user: { id: user, email: "a@quepia.test" } }, error: null } : { data: { user: null }, error: null },
      getClaims: async () => ({ data: { claims: { role: "authenticated", aal: "aal1", ...claims } } }),
    },
    rpc: async (name, args) => { rpcs.push([name, args]); return { data: permission, error: null } },
    from: () => ({ insert: (rows) => { inserted.push(...rows); return query({ data: rows.map(() => ({ id: "x" })), error: null }) } }),
  }
  const row = { id: user, email: "a@quepia.test", role: "user", is_authorized: true, is_active: true, deleted_at: null, ...profile }
  const overrides = {
    "server-only": {},
    "@/lib/sistema/supabase/server": { createClient: async () => server },
    "@/lib/sistema/supabase/admin": { createAdminClient: () => ({ from: () => query({ data: row, error: null }) }) },
  }
  return { overrides, inserted, rpcs }
}

function post(ctx, body) {
  const route = projectModule("app/api/calendar-import/route.ts", ctx.overrides)
  assert.equal(route.GET, undefined)
  return route.POST(new Request("https://quepia.test/api/calendar-import", { method: "POST", body: JSON.stringify(body) }))
}

test("la importación rechaza sin sesión, usuarios deshabilitados, tokens OAuth y admin sin doble factor", async () => {
  for (const [options, status] of [
    [{ user: null }, 401],
    [{ profile: { is_authorized: false } }, 403],
    [{ profile: { is_active: false } }, 403],
    [{ profile: { deleted_at: "2026-01-01" } }, 403],
    [{ claims: { client_id: "oauth" } }, 403],
    [{ profile: { role: "admin" } }, 403],
    [{ permission: false }, 403],
  ]) {
    const ctx = setup(options)
    const response = await post(ctx, { projectId: PROJECT, userId: USER, events: [event] })
    assert.equal(response.status, status, JSON.stringify(options))
    assert.equal(ctx.inserted.length, 0)
  }
})

test("la importación usa el usuario de la sesión y pide permiso de escritura", async () => {
  const ctx = setup()
  const response = await post(ctx, { projectId: PROJECT, userId: OTHER, events: [event] })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { count: 1 })
  assert.equal(ctx.inserted[0].created_by, USER)
  assert.deepEqual(ctx.rpcs, [["sistema_can_write_project", { p_project_id: PROJECT, p_user_id: USER }]])
})

test("la importación valida el contenido antes de escribir", async () => {
  for (const events of [undefined, {}, [], [{ ...event, titulo: " " }], [{ ...event, fecha_inicio: "mañana" }],
    [{ ...event, tipo: "x" }], [{ ...event, color: "red;" }], Array(201).fill(event)]) {
    const ctx = setup()
    assert.equal((await post(ctx, { projectId: PROJECT, events })).status, 400)
    assert.equal(ctx.inserted.length, 0)
  }
})

test("las acciones reservadas al servidor no se pueden invocar desde afuera", async () => {
  const { overrides } = setup({ user: null })
  const { requireSystem, requireUserOrSystem } = projectModule("lib/sistema/auth/require-user.ts", overrides)
  const { runAsSystem } = projectModule("lib/sistema/auth/system-context.ts", overrides)
  assert.throws(() => requireSystem(), /reservada/)
  await assert.rejects(requireUserOrSystem(), /sesión/)
  assert.equal(await runAsSystem(async () => { await Promise.resolve(); requireSystem(); return requireUserOrSystem() }), null)
  assert.throws(() => requireSystem(), /reservada/)
})

test("un enlace de cliente vencido no da acceso", async () => {
  const past = "2020-01-01T00:00:00Z"
  const future = "2999-01-01T00:00:00Z"
  const access = { id: "a", project_id: PROJECT, nombre: "Cliente", expires_at: null }
  const resolve = (direct, session, linked) => {
    const accessResults = [direct, linked]
    const { resolveClientToken } = projectModule("lib/sistema/auth/client-token.ts", {
      "server-only": {},
      "@/lib/sistema/supabase/admin": { createAdminClient: () => ({
        from: (table) => query({ data: table === "sistema_client_access" ? accessResults.shift() : session }),
      }) },
    })
    return resolveClientToken(USER)
  }
  assert.equal((await resolve(access)).project_id, PROJECT)
  assert.equal(await resolve({ ...access, expires_at: past }), null)
  assert.equal((await resolve(null, { client_access_id: "a", expires_at: future }, access)).project_id, PROJECT)
  assert.equal(await resolve(null, { client_access_id: "a", expires_at: past }, access), null)
  assert.equal(await resolve(null, { client_access_id: "a", expires_at: future }, { ...access, expires_at: past }), null)
})
