// El emisor de notas de crédito con ARCA y la base simulados: un pedido ya
// autorizado no vuelve a ARCA y la clave viaja a Postgres.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"

const stub = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true })
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return stub("")
    if (specifier === "facturas") {
      return stub(`
        export class ArcaInputError extends Error {}
        export const toArcaSafeErrorMetadata = (error) => ({ name: error.name, message: error.message })
        export const createArcaClient = () => globalThis.fakeArca
      `)
    }
    if (specifier === "./config" && context.parentURL?.includes("/lib/invoicing/")) {
      return stub(`export const loadInvoicingConfig = async () => ({ environment: "test" })`)
    }
    if (specifier === "./supabase-store") return stub("export const createSupabaseArcaStore = () => ({})")
    if (specifier === "./outcome") {
      return stub(`export const recordOutcome = (outcome) => ({ ok: true, status: "authorized", fields: {}, message: "ok", outcome: outcome.kind })`)
    }
    if (specifier.startsWith("./") && context.parentURL?.includes("/lib/invoicing/") && !/\.\w+$/.test(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { issueCreditNote } = await import("./issue-credit-note.ts")
const { issueCreditNoteRequestSchema } = await import("./request-schema.ts")

const invoice = { id: "i", sales_point: 3, voucher_type: 11, voucher_number: 1 }
const note = { id: "n", mode: "partial", amount_cents: 20000, sales_point: 3, voucher_date: "2026-12-29", idempotency_key: "credit-note:n" }
const KEY = "77777777-7777-4777-8777-777777777777"
const request = { invoice_id: "i", mode: "partial", amount: "200.00", description: "Ajuste", idempotency_key: KEY }

function setup(begin) {
  const calls = { rpc: [], issued: 0 }
  globalThis.fakeArca = {
    previewCreditNote: async () => ({ amounts: { sentTotal: note.amount_cents } }),
    issueCreditNote: async () => { calls.issued += 1; return { kind: "authorized" } },
  }
  const db = {
    rpc: async (name, { p_request }) => {
      calls.rpc.push([name, p_request])
      return { data: name.endsWith("_begin") ? begin : { ok: true, data: { credit_note: note, invoice } } }
    },
  }
  return { db, calls }
}

test("una nota nueva manda la clave a la base y se emite una vez", async () => {
  const { db, calls } = setup({ ok: true, data: { credit_note: note, invoice, resumed: false } })
  const result = await issueCreditNote(db, request)
  assert.equal(result.outcome, "authorized")
  assert.equal(calls.rpc[0][1].idempotency_key, KEY)
  assert.equal(calls.rpc[0][1].amount_cents, 20000)
  assert.equal(calls.issued, 1)
})

test("un pedido ya autorizado devuelve la nota sin llamar a ARCA", async () => {
  const { db, calls } = setup({ ok: true, data: { credit_note: note, invoice, resumed: false, already_authorized: true } })
  const result = await issueCreditNote(db, request)
  assert.equal(result.ok, true)
  assert.equal(result.outcome, "already_authorized")
  assert.equal(calls.issued, 0)
  assert.equal(calls.rpc.length, 1)
})

test("un rechazo de la base conserva el motivo y los datos de la nota existente", async () => {
  const { db, calls } = setup({
    ok: false,
    error: { code: "possible_duplicate_credit_note", message: "Ya existe", details: { credit_note_id: "n" } },
  })
  const result = await issueCreditNote(db, request)
  assert.deepEqual([result.code, result.message, result.details], ["possible_duplicate_credit_note", "Ya existe", { credit_note_id: "n" }])
  assert.equal(calls.issued, 0)
})

test("el pedido no admite importe cero ni repetir sin clave", () => {
  const base = { ...request, invoice_id: KEY }
  assert.equal(issueCreditNoteRequestSchema.safeParse(base).success, true)
  assert.equal(issueCreditNoteRequestSchema.safeParse({ ...base, amount: "0" }).success, false)
  const unkeyed = { ...base, idempotency_key: undefined }
  assert.equal(issueCreditNoteRequestSchema.safeParse(unkeyed).success, true)
  assert.equal(issueCreditNoteRequestSchema.safeParse({ ...unkeyed, confirm_repeat: true }).success, false)
})
