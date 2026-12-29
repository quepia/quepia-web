import test from "node:test"
import assert from "node:assert/strict"
import { projectModule } from "../../../scripts/lib/load-project-module.mjs"

const { readVerifiedSession } = projectModule("lib/sistema/auth/verified-session.ts", {
  "@/lib/mcp/session-boundary": projectModule("lib/mcp/session-boundary.ts", {}),
})
const web = { sub: "u1", role: "authenticated", aal: "aal2" }

function auth({ claims = web, user = { id: "u1" }, error = null, log = [] } = {}) {
  return {
    getClaims: async () => ({ data: claims ? { claims } : null, error: null }),
    getUser: async () => { log.push("user:start"); await new Promise(setImmediate); log.push("user:end"); return { data: { user }, error } },
  }
}

test("usuario y perfil se piden a la vez, después de verificar la firma", async () => {
  const log = []
  const session = await readVerifiedSession(auth({ log }), async (id) => { log.push(`profile:${id}`); return { data: { id }, error: null } })
  assert.deepEqual(log, ["user:start", "profile:u1", "user:end"])
  assert.equal(session.isDirect, true)
  assert.deepEqual(session.profile.data, { id: "u1" })
})

test("una sesión revocada no entrega usuario ni perfil", async () => {
  const session = await readVerifiedSession(auth({ user: null, error: { message: "revoked" } }), async () => ({ data: { id: "u1" }, error: null }))
  assert.equal(session.user, null)
  assert.equal(session.isDirect, false)
  assert.equal(session.profile, null)
})

test("los tokens OAuth, sin claims o de otro usuario nunca son sesión web", async () => {
  for (const claims of [null, { ...web, client_id: "c" }, { ...web, role: "mcp_authenticated" }, { ...web, sub: undefined }, { ...web, sub: "u2" }]) {
    const session = await readVerifiedSession(auth({ claims }), async () => ({ data: { id: "x" }, error: null }))
    assert.equal(session.user.id, "u1")
    assert.equal(session.isDirect, false)
    assert.equal(session.profile, null)
  }
})
