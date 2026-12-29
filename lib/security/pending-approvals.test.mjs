import test from "node:test"
import assert from "node:assert/strict"
import { projectModule } from "../../scripts/lib/load-project-module.mjs"

const A = "00000000-0000-4000-8000-00000000000a"
const B = "00000000-0000-4000-8000-00000000000b"

function setup({ rows, user = true, error = null, corrections = [] }) {
  const updates = []
  const server = {
    from: (table) => {
      if (table === "sistema_annotations") {
        const read = { select: () => read, in: () => read, eq: () => read, then: (ok, fail) => Promise.resolve({ data: corrections, error: null }).then(ok, fail) }
        return read
      }
      const filters = {}
      const chain = {
        update(values) { updates.push({ values, filters }); return chain },
        eq(key, value) { filters[key] = value; return chain },
        select: () => chain,
        then(ok, fail) {
          const hit = rows.filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value))
          return Promise.resolve(error ? { data: null, error } : { data: hit.map(({ id }) => ({ id })), error: null }).then(ok, fail)
        },
      }
      return chain
    },
  }
  class SistemaAccessError extends Error {}
  const actions = projectModule("lib/sistema/actions/assets.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/sistema/supabase/server": { createClient: async () => server },
    "@/lib/sistema/assets-storage": {},
    "@/lib/sistema/asset-urls": {},
    "@/lib/sistema/auth/require-user": {
      SistemaAccessError,
      requireSistemaUser: async () => { if (!user) throw new SistemaAccessError("Tu sesión venció."); return { server } },
    },
  })
  return { actions, updates }
}

const row = (id, extra = {}) => ({ id, current_version: 1, approval_status: "pending_review", access_revoked: false, is_reference: false, ...extra })

test("aprueba solo los archivos confirmados y nunca los que tienen cambios pedidos", async () => {
  const { actions, updates } = setup({ rows: [row(A), row(B, { approval_status: "changes_requested" })] })
  assert.deepEqual(await actions.approvePendingAssets([{ id: A, version: 1 }, { id: B, version: 1 }]),
    { success: true, approved: 1, skipped: 1 })
  assert.deepEqual(updates.map((update) => update.filters.id), [A, B])
  assert.ok(updates.every(({ filters }) => filters.approval_status === "pending_review" && filters.access_revoked === false))
})

test("no aprueba archivos de referencia ni revocados", async () => {
  const { actions } = setup({ rows: [row(A, { is_reference: true }), row(B, { access_revoked: true })] })
  assert.deepEqual(await actions.approvePendingAssets([{ id: A, version: 1 }, { id: B, version: 1 }]),
    { success: true, approved: 0, skipped: 2 })
})

test("no aprueba una versión con correcciones sin resolver", async () => {
  const { actions, updates } = setup({ rows: [row(A), row(B)], corrections: [{ version: { asset_id: A, version_number: 1 } }] })
  assert.deepEqual(await actions.approvePendingAssets([{ id: A, version: 1 }, { id: B, version: 1 }]),
    { success: true, approved: 1, skipped: 1 })
  assert.deepEqual(updates.map((update) => update.filters.id), [B])
})

test("omite un archivo que recibió otra versión después de mostrarse", async () => {
  const { actions } = setup({ rows: [row(A, { current_version: 2 })] })
  assert.deepEqual(await actions.approvePendingAssets([{ id: A, version: 1 }]), { success: true, approved: 0, skipped: 1 })
})

test("sin selección válida o sin sesión no escribe nada", async () => {
  for (const input of [undefined, [], "x", [{ id: "x", version: 1 }], [{ id: A }], Array(51).fill({ id: A, version: 1 })]) {
    const { actions, updates } = setup({ rows: [row(A)] })
    assert.equal((await actions.approvePendingAssets(input)).success, false)
    assert.equal(updates.length, 0)
  }
  const { actions, updates } = setup({ rows: [row(A)], user: false })
  assert.deepEqual(await actions.approvePendingAssets([{ id: A, version: 1 }]), { success: false, error: "Tu sesión venció." })
  assert.equal(updates.length, 0)
})

test("informa el resultado real", () => {
  const { describeApproval } = projectModule("lib/sistema/pending-approvals.ts", {})
  assert.deepEqual(describeApproval(3, 0), { title: "3 archivos aprobados", description: undefined, variant: "success" })
  assert.equal(describeApproval(0, 2).title, "No se aprobó ningún archivo")
  assert.match(describeApproval(2, 1).description, /^1 quedó sin aprobar/)
})
