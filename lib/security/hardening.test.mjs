import test from "node:test"
import assert from "node:assert/strict"
import { isVerifiedAdminSession } from "../mcp/session-boundary.ts"
import { adminMfaReturnPath, requiresAdminMfa } from "../sistema/auth/mfa-policy.ts"
import { isNonceProtectedPage, privateContentSecurityPolicy } from "./csp.ts"

test("MFA accepts only first-party sessions with verified assurance", () => {
  assert.equal(isVerifiedAdminSession({ role: "authenticated", aal: "aal2" }), true)
  for (const claims of [null, {}, { role: "authenticated", aal: "aal1" },
    { role: "authenticated", aal: "aal2", client_id: "oauth-client" },
    { role: "mcp_authenticated", aal: "aal2" }]) {
    assert.equal(isVerifiedAdminSession(claims), false)
  }
})

test("MFA protects all social entrypoints and leaves enrollment accessible", () => {
  for (const path of ["/sistema", "/sistema/mcp", "/admin", "/api/zernio/publish", "/api/admin/social/threads/id/replies",
    "/oauth/consent", "/api/oauth/decision", "/api/mcp/oauth/revoke", "/api/mcp/operations/id/void", "/api/mcp/approvals/id"]) {
    assert.equal(requiresAdminMfa(path), true)
  }
  for (const path of ["/auth/mfa", "/auth/login", "/api/webhooks/zernio/operations", "/api/internal/social/process",
    // Los llama el servicio MCP con token, no con la sesión web.
    "/api/social/mcp/publish", "/api/invoicing/mcp", "/oauth-otra", "/api/mcpx"]) {
    assert.equal(requiresAdminMfa(path), false)
  }
})

test("MFA returns to the pending consent and never to a bare API route", () => {
  const params = new URLSearchParams({ authorization_id: "abc.DEF-1" })
  for (const path of ["/oauth/consent", "/api/oauth/decision"])
    assert.equal(adminMfaReturnPath(path, params), "/oauth/consent?authorization_id=abc.DEF-1")
  assert.equal(adminMfaReturnPath("/api/oauth/decision", new URLSearchParams()), "/sistema/mcp")
  assert.equal(adminMfaReturnPath("/api/mcp/oauth/revoke", new URLSearchParams()), "/sistema/mcp")
  assert.equal(adminMfaReturnPath("/api/mcp/operations/id/void", new URLSearchParams()), "/sistema/mcp/actividad")
  assert.equal(adminMfaReturnPath("/api/zernio/x", new URLSearchParams()), "/sistema")
  assert.equal(adminMfaReturnPath("/sistema", new URLSearchParams("view=a&x=1")), "/sistema?view=a&x=1")
})

test("private production pages disallow untrusted inline scripts and eval", () => {
  const policy = privateContentSecurityPolicy("nonce-a")
  const scripts = policy.split("; ").find((p) => p.startsWith("script-src"))
  assert.ok(scripts.includes("'nonce-nonce-a'"))
  assert.ok(scripts.includes("'strict-dynamic'"))
  assert.ok(!scripts.includes("unsafe-inline"))
  assert.ok(!scripts.includes("unsafe-eval"))
  assert.notEqual(policy, privateContentSecurityPolicy("nonce-b"))
  assert.ok(privateContentSecurityPolicy("nonce-a", true).includes("unsafe-eval"))
  assert.equal(isNonceProtectedPage("/auth/mfa"), true)
  assert.equal(isNonceProtectedPage("/sistema"), true)
  assert.equal(isNonceProtectedPage("/sistema-other"), false)
  assert.equal(isNonceProtectedPage("/"), false)
})


test("middleware skips public media but always protects API and private paths", async () => {
  const { projectModule } = await import('../../scripts/lib/load-project-module.mjs')
  const { unstable_doesMiddlewareMatch } = await import('next/experimental/testing/server.js')
  const { config } = projectModule('middleware.ts', {
    '@/lib/supabase/middleware': { updateSession: () => {} },
    '@/lib/security/csp': {},
  })
  for (const path of ['/', '/contacto', '/portfolio', '/cliente/token', '/hero-bg.mp4', '/fonts/site.woff2', '/physics.wasm', '/images/photo.webp']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `https://quepia.com${path}` }), false, path)
  }
  for (const path of ['/api/assets/drive-upload-session', '/api/assets/example.mp4', '/sistema/example.webp', '/admin', '/auth/mfa', '/oauth/consent']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `https://quepia.com${path}` }), true, path)
  }
  for (const path of ['/api/sistema-data/x', '/api/sistema-data.json', '/api/admin/social', '/api/zernio/publish', '/api/admin/other']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `https://quepia.com${path}` }), true, path)
  }
  for (const path of ['/api/sistema-data', '/api/admin/social/threads/id/replies']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `https://quepia.com${path}` }), false, path)
  }
})

test("every social admin handler verifies the administrator itself, since the middleware skips it", async () => {
  const { readdirSync, readFileSync } = await import("node:fs")
  const root = new URL("../../app/api/admin/social/", import.meta.url)
  const routes = readdirSync(root, { recursive: true }).filter((file) => /(^|\/)route\.tsx?$/.test(file))
  assert.ok(routes.length > 20)
  for (const file of routes) {
    const source = readFileSync(new URL(file.split("/").map(encodeURIComponent).join("/"), root), "utf8")
    const handlers = source.split(/^export (?=(?:const|async function|function) (?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b)/m).slice(1)
    assert.ok(handlers.length > 0, file)
    for (const handler of handlers) {
      assert.match(handler, /^(?:const \w+ = adminRoute\b|(?:async )?function \w+\(request: Request\) \{\s*try \{\s*(?:const \w+ = )?await requireSocialAdmin\(request\))/, file)
    }
  }
})
