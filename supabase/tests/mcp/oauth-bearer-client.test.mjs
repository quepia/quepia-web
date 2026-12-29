// Qué responde la web cuando el token del MCP no sirve o no se pudo verificar.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import vm from "node:vm"
import ts from "typescript"

const source = readFileSync(resolve(import.meta.dirname, "../../../lib/mcp/oauth-bearer-client.ts"), "utf8")
const AUDIENCE = "https://mcp.quepia.test/mcp"
const valid = { role: "mcp_authenticated", client_id: "c", aud: AUDIENCE }

async function check(getClaims) {
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    {
      exports,
      process: { env: { MCP_RESOURCE_URI: AUDIENCE } },
      require: (name) => (name === "server-only" ? {} : { createClient: () => ({ auth: { getClaims } }) }),
    },
  )
  const request = new Request("https://app.quepia.test", { headers: { authorization: "Bearer a.b.c" } })
  return exports.mcpOAuthBearerClient(request)
}

test("token vencido o malformado: 401", async () => {
  assert.equal((await check(async () => ({ data: null, error: { name: "AuthInvalidJwtError", status: 400 } }))).status, 401)
  assert.equal((await check(async () => { throw new Error("Invalid JWT structure") })).status, 401)
})

test("falla pasajera de Supabase: 503", async () => {
  assert.equal((await check(async () => ({ data: null, error: { name: "AuthRetryableFetchError", status: 0 } }))).status, 503)
  assert.equal((await check(async () => ({ data: null, error: { name: "AuthApiError", status: 500 } }))).status, 503)
})

test("token auténtico que no es del MCP: 403; el correcto pasa", async () => {
  assert.equal((await check(async () => ({ data: { claims: { ...valid, role: "authenticated" } }, error: null }))).status, 403)
  assert.equal((await check(async () => ({ data: { claims: { ...valid, aud: "https://otro.test" } }, error: null }))).status, 403)
  assert.ok((await check(async () => ({ data: { claims: valid }, error: null }))).client)
})
