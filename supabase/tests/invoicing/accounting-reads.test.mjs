// Listas contables y «marcar como pagado» del MCP sobre las funciones reales.
import test from "node:test"
import assert from "node:assert/strict"
import { createAccountingDb } from "./accounting-harness.mjs"

const { db, call, one } = await createAccountingDb()
const uuid = () => crypto.randomUUID()
const { id: pesos } = await one("INSERT INTO accounting_accounts(name, currency) VALUES ('Pesos', 'ARS') RETURNING id")
const { id: banco } = await one("INSERT INTO accounting_accounts(name, currency) VALUES ('Banco', 'ARS') RETURNING id")
const { id: dolares } = await one("INSERT INTO accounting_accounts(name, currency) VALUES ('Dólares', 'USD') RETURNING id")

const payment = async (extra = {}) => {
  const row = { client_name: "Cliente", month: 11, year: 2026, amount: 100, currency: "ARS", status: "paid", payment_date: "2026-11-10", account_id: pesos, ...extra }
  const keys = Object.keys(row)
  return (await one(`INSERT INTO accounting_client_payments(${keys}) VALUES (${keys.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(row))).id
}
const invoice = async (paymentId, status, number, extra = "consumidor_final") =>
  (await one(
    `INSERT INTO accounting_invoices(payment_id, environment, status, idempotency_key, issuer_condition, sales_point, amount_cents, currency,
       voucher_date, service_from, service_to, payment_due_date, receiver_condition, receiver_name, voucher_class, voucher_type, voucher_number, cae, created_via)
     VALUES ($1, 'production', $2, gen_random_uuid()::text, 'monotributo', 3, 10000, 'ARS', '2026-11-12', '2026-11-01', '2026-11-30', '2026-11-30', $4, 'Receptor Uno', 'C', 11, $3, '1', 'mcp') RETURNING id`,
    [paymentId, status, number, extra])).id
const incomes = async (request = {}) => {
  const result = await call("mcp_accounting_list_incomes", request)
  assert.equal(result.ok, true, JSON.stringify(result))
  return result.data
}
const row = (id) => one("SELECT status, payment_date::text, account_id, payment_method FROM accounting_client_payments WHERE id = $1", [id])
const mark = (request) => call("mcp_accounting_mark_income_paid", { idempotency_key: uuid(), date: "2026-12-01", ...request })
const voidOp = (request) => call("mcp_accounting_void_operation", request)

test("los cobros dicen si tienen factura y se filtran por eso", async () => {
  const free = await payment({ client_name: "Sin factura" })
  const manual = await payment({ client_name: "A mano", invoice_number: "0001-9" })
  const done = await payment({ client_name: "Facturado" })
  const invoiceId = await invoice(done, "authorized", 42)
  const rejected = await payment({ client_name: "Rechazado" })
  await invoice(rejected, "rejected", 43)
  const unsure = await payment({ client_name: "Dudoso" })
  await invoice(unsure, "indeterminate", 44)

  const none = await incomes({ status: "paid", invoice_status: "none" })
  assert.deepEqual(new Set(none.items.map((item) => item.payment_id)), new Set([free, rejected]))
  const [authorized] = (await incomes({ invoice_status: "authorized" })).items
  assert.equal(authorized.payment_id, done)
  assert.equal(authorized.invoice_id, invoiceId)
  assert.equal(authorized.invoice_number, "C 00003-00000042")
  assert.equal(authorized.amount, "100.00")
  assert.equal(authorized.period, "2026-11")
  assert.equal((await incomes({ invoice_status: "manual" })).items[0].payment_id, manual)
  assert.equal((await incomes({ invoice_status: "in_progress" })).items[0].payment_id, unsure)
  assert.equal((await incomes({ query: "FACTURA" })).count, 2)
  assert.equal((await incomes({ query: "%" })).count, 0)
})

test("la lista se pagina sin repetir ni saltear y valida los filtros", async () => {
  const seen = []
  let cursor
  do {
    const page = await incomes({ page_size: 2, ...(cursor ? { cursor } : {}) })
    seen.push(...page.items.map((item) => item.payment_id))
    cursor = page.next_cursor
    assert.equal(page.has_more, Boolean(cursor))
  } while (cursor)
  const { n } = await one("SELECT count(*)::int AS n FROM accounting_client_payments")
  assert.equal(seen.length, n)
  assert.equal(new Set(seen).size, n)

  for (const [request, code] of [
    [{ status: "x" }, "invalid_status"], [{ period: "2026-13" }, "invalid_period"], [{ page_size: 0 }, "invalid_page_size"],
    [{ cursor: "zz" }, "invalid_cursor"], [{ account_id: "1" }, "invalid_account_id"], [{ otro: 1 }, "invalid_request"],
    [{ date_from: "2026-12-02", date_to: "2026-12-01" }, "invalid_date_range"],
  ]) assert.equal((await call("mcp_accounting_list_incomes", request)).error?.code, code, JSON.stringify(request))
  assert.equal((await incomes({ period: "2026-10" })).count, 0)
  assert.equal((await incomes({ date_from: "2026-11-11" })).count, 0)
})

test("las facturas traen sus notas y los datos fiscales solo a pedido", async () => {
  const [item, ...rest] = (await call("mcp_accounting_list_invoices", { status: "authorized" })).data.items
  assert.equal(rest.length, 0)
  assert.equal(item.number, "C 00003-00000042")
  assert.equal(item.receiver, undefined)
  await db.query(
    `INSERT INTO accounting_credit_notes(invoice_id, environment, status, idempotency_key, mode, amount_cents, description, voucher_date, sales_point, voucher_class, voucher_type, voucher_number, cae, created_via)
     VALUES ($1, 'production', 'authorized', gen_random_uuid()::text, 'partial', 4000, 'Ajuste', '2026-11-20', 3, 'C', 13, 7, '1', 'mcp')`, [item.invoice_id])
  const full = (await call("mcp_accounting_list_invoices", { payment_id: item.payment_id, include_receiver: true })).data.items[0]
  assert.equal(full.credited_amount, "40.00")
  assert.equal(full.credit_notes[0].number, "C 00003-00000007")
  assert.equal(full.receiver.name, "Receptor Uno")
  const all = (await call("mcp_accounting_list_invoices", {})).data.items.map((entry) => entry.status)
  assert.deepEqual(all.sort(), ["authorized", "indeterminate"])
  assert.equal((await call("mcp_accounting_list_invoices", { status: "rejected" })).data.count, 1)
})

test("categorías y contrapartes salen ordenadas y filtradas", async () => {
  const { id } = await one("INSERT INTO accounting_expense_categories(name) VALUES ('Software') RETURNING id")
  await db.exec("INSERT INTO accounting_expense_categories(name) VALUES ('alquiler')")
  await db.query("INSERT INTO accounting_expense_subcategories(category_id, name) VALUES ($1, 'Diseño')", [id])
  const list = (request) => call("mcp_accounting_list_categories", request)
  assert.deepEqual((await list({})).data.items.map((item) => item.name), ["alquiler", "Software"])
  assert.equal((await list({ query: "diseño" })).data.items[0].subcategories[0].name, "Diseño")
  const first = (await list({ page_size: 1 })).data
  assert.equal((await list({ page_size: 1, cursor: first.next_cursor })).data.items[0].name, "Software")

  await db.exec("INSERT INTO accounting_counterparties(name, kind, is_active) VALUES ('Ana', 'freelancer', true), ('Beto', 'vendor', false)")
  const people = async (request) => (await call("mcp_accounting_list_counterparties", request)).data.items.map((item) => item.name)
  assert.deepEqual(await people({}), ["Ana"])
  assert.deepEqual(await people({ include_inactive: true }), ["Ana", "Beto"])
  assert.deepEqual(await people({ kind: "vendor" }), [])
})

const pending = (extra = {}) => payment({ status: "pending", payment_date: null, expected_payment_date: "2026-11-30", ...extra })

test("marcar como pagado no duplica el cobro, tolera el reintento y se deshace", async () => {
  const id = await pending({ payment_method: "Efectivo" })
  const before = await row(id)
  const count = async () => (await one("SELECT count(*)::int AS n FROM accounting_client_payments")).n
  const total = await count()
  const request = { payment_id: id, account_query: "Banco", payment_method: "Transferencia", idempotency_key: uuid() }
  const first = await mark(request)
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.deepEqual(await row(id), { status: "paid", payment_date: "2026-12-01", account_id: banco, payment_method: "Transferencia" })
  assert.equal(await count(), total)

  const retry = await mark(request)
  assert.equal(retry.data.idempotent_replay, true)
  assert.equal(retry.data.operation_id, first.data.operation_id)
  assert.equal((await mark({ ...request, date: "2026-12-02" })).error.code, "idempotency_conflict")
  assert.equal((await mark({ payment_id: id })).error.code, "already_paid")

  assert.equal((await voidOp({ operation_id: first.data.operation_id })).data.status, "voided")
  assert.deepEqual(await row(id), before)
  assert.equal(await count(), total)
  assert.equal((await mark({ payment_id: id })).ok, true)
})

test("solo se marca un cobro pendiente, con cuenta en su moneda y fecha que ya pasó", async () => {
  assert.equal((await mark({ payment_id: uuid() })).error.code, "payment_not_found")
  assert.equal((await mark({ payment_id: await pending({ status: "cancelled" }) })).error.code, "income_not_pending")
  assert.equal((await mark({ payment_id: await pending({ account_id: null }) })).error.code, "account_required")
  const id = await pending({ status: "overdue" })
  assert.equal((await mark({ payment_id: id, date: "2099-01-01" })).error.code, "invalid_date")
  assert.equal((await mark({ payment_id: id, account_id: dolares })).ok, false)
  assert.equal((await row(id)).status, "overdue")
  assert.equal((await mark({ payment_id: id })).ok, true)
})

test("deshacer un pago marcado avisa si lo editaron o ya se facturó", async () => {
  const id = await pending()
  const { operation_id } = (await mark({ payment_id: id })).data
  await db.query("UPDATE accounting_client_payments SET notes = 'x' WHERE id = $1", [id])
  await db.query("UPDATE accounting_client_payments SET payment_date = '2026-12-05' WHERE id = $1", [id])
  const denied = await voidOp({ operation_id })
  assert.equal(denied.error.code, "record_edited_after")
  assert.deepEqual(denied.error.details.changes.map((change) => change.field), ["payment_date"])

  const invoiceId = await invoice(id, "authorized", 50)
  assert.equal((await voidOp({ operation_id, confirm_edited: true })).error.code, "payment_has_invoice")
  await db.query("UPDATE accounting_invoices SET status = 'discarded' WHERE id = $1", [invoiceId])
  assert.equal((await voidOp({ operation_id, confirm_edited: true })).data.status, "voided")
  assert.equal((await row(id)).status, "pending")
})

test("anular un cobro cargado por el MCP y después marcado avisa antes de borrarlo", async () => {
  const created = await call("mcp_accounting_record_income", { idempotency_key: uuid(), date: "2026-11-30", amount: "100.00", currency: "ARS", status: "pending", account_id: pesos, client_name: "Otro" })
  const marked = await mark({ payment_id: created.data.entity_id })
  assert.equal((await voidOp({ operation_id: created.data.operation_id })).error.code, "record_edited_after")
  assert.equal((await voidOp({ operation_id: marked.data.operation_id })).data.status, "voided")
  assert.equal((await voidOp({ operation_id: created.data.operation_id })).data.status, "voided")
  assert.equal(await row(created.data.entity_id), undefined)
})

test("la lista de RPC permitidas suma las nuevas sin perder ninguna", async () => {
  const { src } = await one("SELECT prosrc AS src FROM pg_proc WHERE proname = 'mcp_postgrest_pre_request'")
  const names = src.match(/'rpc\/\w+'/g)
  assert.equal(new Set(names).size, 59)
  for (const name of ["list_incomes", "list_invoices", "list_categories", "list_counterparties", "mark_income_paid"]) assert.ok(names.includes(`'rpc/mcp_accounting_${name}'`))
})
