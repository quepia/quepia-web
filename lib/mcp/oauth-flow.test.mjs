// Recorrido completo del consentimiento con los módulos reales de la web y
// dobles de Supabase: la página (GET), la decisión (POST) y el middleware.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { NextRequest } from "next/server.js"
import * as nextServer from "next/server.js"
import ts from "typescript"
import { projectModule } from "../../scripts/lib/load-project-module.mjs"

const USER = "223e4567-e89b-42d3-a456-426614174000"
const SESSION = "523e4567-e89b-42d3-a456-426614174000"
const NEW_CLIENT = "123e4567-e89b-42d3-a456-426614174000"
const AUTH_ID = "authorization_01"
const COOKIE = "623e4567-e89b-42d3-a456-426614174000"
const COOKIE_NAME = projectModule("lib/mcp/oauth-csrf-cookie.ts").MCP_OAUTH_CSRF_COOKIE_NAME
const { createOAuthCsrfToken } = projectModule("lib/mcp/oauth-csrf.ts")
// Una sola clase de error: los módulos se cargan por separado y usan instanceof.
const errors = projectModule("lib/mcp/errors.ts")
const RETURN_URL = "http://localhost:53682/callback?code=c&state=s"

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.invalid"
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "k"

function world({ aal = "aal2", state = "none", resolved = false, provisionFails = false, revokeFails = false } = {}) {
  const calls = []
  const ok = (data) => ({ data: { ok: true, data, error: null }, error: null })
  const supabase = {
    rpc: async (name) => {
      calls.push(name)
      if (name === "mcp_list_oauth_clients") return ok({
        resource_uri: "https://mcp.quepia.test/mcp",
        // Ya hay un "Claude Code" aprobado con OTRO client_id.
        clients: [{ id: "723e4567-e89b-42d3-a456-426614174000", name: "Claude Code", enabled: true, min_aal: "aal1",
          grant: { id: SESSION, expires_at: null, active: true, lifetime: "oauth_grant" } }],
      })
      if (name === "mcp_get_oauth_request") return ok({
        client_id: NEW_CLIENT, client_name: "Claude Code", connection_state: state,
        capabilities: [{ id: "accounting.invoice.write", description: "x" }], denied_capabilities: [],
      })
      if (name === "mcp_provision_oauth_client") return provisionFails
        ? { data: null, error: { message: "timeout" } } : ok({})
      throw new Error(name)
    },
    auth: {
      getSession: async () => ({ data: { session: { access_token: "t" } }, error: null }),
      oauth: {
        getAuthorizationDetails: async () => ({ error: null, data: resolved ? { redirect_url: RETURN_URL } : {
          authorization_id: AUTH_ID, redirect_uri: "http://localhost:53682/callback", scope: "openid",
          client: { id: NEW_CLIENT, name: "Claude Code" }, user: { id: USER, email: "a@quepia.test" },
        } }),
        revokeGrant: async ({ clientId }) => {
          calls.push(`revokeGrant:${clientId}`)
          return { error: revokeFails ? { status: 500 } : null }
        },
      },
    },
  }
  const session = { supabase, user: { id: USER, email: "a@quepia.test" }, aal, sessionId: SESSION }
  globalThis.fetch = async (url, init) => {
    calls.push(`consent:${JSON.parse(init.body).action}`)
    return Response.json({ redirect_url: RETURN_URL })
  }
  return { calls, overrides: {
    "server-only": {}, "next/server": nextServer, "@/lib/mcp/errors": errors,
    "@/lib/mcp/server": { getMcpWebSession: async () => session },
  } }
}

async function openPage(options, params = {}) {
  const { calls, overrides } = world(options)
  const jsx = (type, props) => ({ type, props })
  const named = (name) => ({ [name]: name })
  const modules = {
    ...overrides,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/navigation": { redirect: (to) => { throw Object.assign(new Error("redirect"), { to }) } },
    "next/headers": { cookies: async () => ({ get: () => ({ value: COOKIE }) }) },
    "lucide-react": { AlertTriangle: "a", SearchX: "s", Unplug: "u" },
    "@/components/sistema/mcp/mcp-shell": named("McpShell"),
    "@/components/sistema/mcp/status-card": named("StatusCard"),
    "@/components/sistema/mcp/oauth-consent-card": { OAuthConsentCard: "OAuthConsentCard", OAuthReconnectCard: "OAuthReconnectCard" },
  }
  const code = ts.transpileModule(readFileSync("app/oauth/consent/page.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loaded = {}
  new Function("require", "exports", code)(
    (id) => modules[id] ?? projectModule(`${id.replace("@/", "")}.ts`, overrides), loaded)
  try {
    const element = await loaded.default({ searchParams: Promise.resolve({ authorization_id: AUTH_ID, ...params }) })
    return { calls, element, shows: element.props.children?.type ?? element.type.name }
  } catch (error) {
    if (!error.to) throw error
    return { calls, to: error.to }
  }
}

async function decide(options, { decision = "approve", token } = {}) {
  const { calls, overrides } = world(options)
  const { POST } = projectModule("app/api/oauth/decision/route.ts", overrides)
  const csrf = token ?? createOAuthCsrfToken({ authorizationId: AUTH_ID, userId: USER, sessionId: SESSION, cookieSecret: COOKIE })
  const response = await POST(new NextRequest(`https://quepia.com/api/oauth/decision?authorization_id=${AUTH_ID}`, {
    method: "POST",
    headers: { origin: "https://quepia.com", "sec-fetch-site": "same-origin", cookie: `${COOKIE_NAME}=${COOKIE}`,
      "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ authorization_id: AUTH_ID, decision, csrf_token: csrf }).toString(),
  }))
  return { calls, response, location: response.headers.get("location") }
}

const mutations = (calls) => calls.filter((c) => /^(consent|revokeGrant|mcp_provision|mcp_revoke)/.test(c))

test("un cliente nuevo con el nombre de uno aprobado ve la pantalla y el GET no aprueba nada", async () => {
  const page = await openPage()
  assert.equal(page.shows, "OAuthConsentCard")
  assert.deepEqual(mutations(page.calls), [])
})

test("sin doble factor se verifica primero y se vuelve a la misma solicitud", async () => {
  const mfa = `/auth/mfa?redirectTo=${encodeURIComponent(`/oauth/consent?authorization_id=${AUTH_ID}`)}`
  const page = await openPage({ aal: "aal1" })
  assert.equal(page.to, mfa)
  const post = await decide({ aal: "aal1" })
  assert.equal(post.response.status, 303)
  assert.equal(post.location, `https://quepia.com${mfa}`)
  assert.deepEqual(mutations([...page.calls, ...post.calls]), [])
})

test("la reconexión directa solo vale para un client_id con permiso vigente", async () => {
  assert.equal((await openPage({ resolved: true, state: "active" })).to, RETURN_URL)
  for (const state of ["none", "revoked"]) {
    const page = await openPage({ resolved: true, state })
    assert.equal(page.shows, "OAuthReconnectCard")
    assert.deepEqual(mutations(page.calls), [])
    const post = await decide({ resolved: true, state })
    assert.match(post.location, /error=connection_incomplete/)
    assert.deepEqual(mutations(post.calls), [])
  }
  assert.match((await decide({ resolved: true, state: "active" }, { decision: "deny" })).location, /connection_incomplete/)
})

test("aprobar exige un POST con CSRF válido", async () => {
  const rejected = await decide({}, { token: `v1.1785095200.${"A".repeat(43)}` })
  assert.equal(rejected.response.status, 403)
  assert.deepEqual(mutations(rejected.calls), [])
  const approved = await decide()
  assert.equal(approved.response.status, 200)
  assert.deepEqual(mutations(approved.calls), ["consent:approve", "mcp_provision_oauth_client"])
  assert.deepEqual(mutations((await decide({}, { decision: "deny" })).calls), ["consent:deny"])
})

test("si falla el alta propia se deshace el consentimiento y se explica", async () => {
  for (const revokeFails of [false, true]) {
    const post = await decide({ provisionFails: true, revokeFails })
    assert.deepEqual(mutations(post.calls), ["consent:approve", "mcp_provision_oauth_client", `revokeGrant:${NEW_CLIENT}`])
    assert.match(post.location, /error=connection_incomplete/)
    assert.doesNotMatch(await post.response.text(), /code=c/)
  }
  // Con un permiso vigente, deshacer cortaría sesiones que funcionan.
  const existing = await decide({ provisionFails: true, state: "active" })
  assert.deepEqual(mutations(existing.calls), ["consent:approve", "mcp_provision_oauth_client"])
  assert.equal((await openPage({}, { error: "connection_incomplete" })).element.props.title, "La conexión quedó sin terminar")
})

test("el middleware pide doble factor al administrador y conserva la solicitud", async () => {
  const run = async (path, { method = "GET", aal = "aal1" } = {}) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: {
      id: USER, email: "a@quepia.test", role: "admin", is_authorized: true, is_active: true, deleted_at: null } }) }
    const { updateSession } = projectModule("lib/supabase/middleware.ts", {
      "next/server": nextServer,
      "@supabase/ssr": { createServerClient: () => ({ from: () => query, auth: {
        getClaims: async () => ({ data: { claims: { sub: USER, role: "authenticated", aal, session_id: SESSION } } }),
        getUser: async () => ({ data: { user: { id: USER, email: "a@quepia.test" } } }) } }) },
    })
    return updateSession(new NextRequest(`https://quepia.com${path}`, { method }))
  }
  const consent = `/auth/mfa?redirectTo=${encodeURIComponent(`/oauth/consent?authorization_id=${AUTH_ID}`)}`
  const page = await run(`/oauth/consent?authorization_id=${AUTH_ID}`)
  assert.equal(page.headers.get("location"), `https://quepia.com${consent}`)
  const form = await run(`/api/oauth/decision?authorization_id=${AUTH_ID}`, { method: "POST" })
  assert.equal(form.status, 303)
  assert.equal(form.headers.get("location"), `https://quepia.com${consent}`)
  const api = await run("/api/mcp/operations/x/void", { method: "POST" })
  assert.equal(api.status, 403)
  assert.equal((await api.json()).code, "mfa_required")
  assert.equal((await run(`/oauth/consent?authorization_id=${AUTH_ID}`, { aal: "aal2" })).headers.get("location"), null)
  // La verificación misma no puede exigirse a sí misma.
  assert.equal((await run(`/auth/mfa?redirectTo=x`)).headers.get("location"), null)
})
