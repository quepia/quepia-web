// Suscripciones y anulaciones contables del MCP sobre las funciones reales.
import test from "node:test"
import assert from "node:assert/strict"
import { createAccountingDb, USER } from "./accounting-harness.mjs"

const { db, call, one } = await createAccountingDb()
const uuid = () => crypto.randomUUID()
const { id: account } = await one("INSERT INTO accounting_accounts(name, currency, test_balance) VALUES ('Dólares', 'USD', -10) RETURNING id")
const { id: pesos } = await one("INSERT INTO accounting_accounts(name, currency) VALUES ('Pesos', 'ARS') RETURNING id")
const { today } = await one("SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS today")

const subscription = async (amount = "20.00") =>
  (await one("INSERT INTO accounting_subscriptions(name, currency, amount, account_id, anchor_date) VALUES ($1, 'USD', $2, $3, $4) RETURNING id", [uuid(), amount, account, today])).id
const charge = (request) => call("mcp_accounting_confirm_subscription_charge", request)
const charges = async (id) => (await one("SELECT count(*)::int AS n FROM accounting_expenses WHERE subscription_id = $1", [id])).n
const voidOp = (request) => call("mcp_accounting_void_operation", request)
const expense = (extra = {}) =>
  call("mcp_accounting_record_expense", { idempotency_key: uuid(), date: today, description: "Prueba", amount: "100.00", currency: "ARS", account_id: pesos, ...extra })
const income = (extra = {}) =>
  call("mcp_accounting_record_income", { idempotency_key: uuid(), date: today, amount: "100.00", currency: "ARS", account_id: pesos, client_name: "Cliente", ...extra })

test("un saldo negativo se suma a lo que hay que comprar", async () => {
  await subscription("20.00")
  const result = await call("mcp_accounting_list_subscriptions", { horizon_days: 1, buffer_usd: "5.00" })
  const [plan] = result.data.funding
  assert.equal(plan.current_balance, "-10.00")
  assert.equal(plan.to_fund, "35.00")
  await db.query("UPDATE accounting_accounts SET test_balance = 8 WHERE id = $1", [account])
  assert.equal((await call("mcp_accounting_list_subscriptions", { horizon_days: 1, buffer_usd: "5.00" })).data.funding[0].to_fund, "17.00")
})

test("reintentar un débito sin período devuelve el original aunque haya cambiado el precio", async () => {
  const id = await subscription()
  const request = { subscription_id: id, date: today, amount: "45.00", update_subscription_amount: true, idempotency_key: uuid() }
  const first = await charge(request)
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.data.result.period, today)
  const retry = await charge(request)
  assert.equal(retry.data?.idempotent_replay, true, JSON.stringify(retry))
  assert.equal(retry.data.operation_id, first.data.operation_id)

  // Sin importe: el valor por defecto cambió, pero vale el registrado.
  const other = await subscription()
  const plain = { subscription_id: other, date: today, idempotency_key: uuid() }
  const original = await charge(plain)
  await db.query("UPDATE accounting_subscriptions SET amount = 99, account_id = NULL WHERE id = $1", [other])
  assert.equal((await charge(plain)).data.operation_id, original.data.operation_id)
  assert.equal((await charge({ ...plain, amount: "21.00" })).error.code, "idempotency_conflict")
  assert.equal((await charge({ ...plain, subscription_id: id })).error.code, "idempotency_conflict")
  assert.equal(await charges(id), 1)
  assert.equal(await charges(other), 1)
})

test("una clave nueva pegada a un débito avisa antes de cargar el período siguiente", async () => {
  const id = await subscription()
  const request = { subscription_id: id, date: today }
  const first = await charge({ ...request, idempotency_key: uuid() })
  const warned = await charge({ ...request, idempotency_key: uuid() })
  assert.equal(warned.error?.code, "possible_duplicate_charge")
  assert.equal(warned.error.details.recorded_period, today)
  assert.equal(await charges(id), 1)

  const next = warned.error.details.next_period
  assert.equal((await charge({ ...request, idempotency_key: uuid(), period: next })).data.result.period, next)
  assert.equal(await charges(id), 2)
  assert.equal((await charge({ ...request, idempotency_key: uuid(), period: today })).error.code, "already_confirmed")

  // Después de anular el débito, volver a cargarlo no es un duplicado.
  const again = await subscription()
  const wrong = await charge({ subscription_id: again, date: today, idempotency_key: uuid() })
  assert.equal((await voidOp({ operation_id: wrong.data.operation_id })).data.status, "voided")
  assert.equal((await charge({ subscription_id: again, date: today, idempotency_key: uuid() })).ok, true)
  assert.equal(first.ok, true)
})

test("un gasto sin tocar se anula y uno editado explica qué cambió", async () => {
  const untouched = await expense()
  assert.equal((await voidOp({ operation_id: untouched.data.operation_id })).data.status, "voided")

  const edited = await expense()
  const { operation_id, entity_id } = edited.data
  await db.query("UPDATE accounting_expenses SET amount = 120, receipt_url = 'x' WHERE id = $1", [entity_id])
  const denied = await voidOp({ operation_id })
  assert.equal(denied.error?.code, "record_edited_after")
  assert.deepEqual(denied.error.details.changes.map((change) => change.field), ["amount", "receipt_url"])
  assert.match(denied.error.message, /amount, receipt_url/)
  assert.ok(await one("SELECT 1 FROM accounting_expenses WHERE id = $1", [entity_id]))

  assert.equal((await voidOp({ operation_id, confirm_edited: true })).data.status, "voided")
  assert.equal(await one("SELECT 1 FROM accounting_expenses WHERE id = $1", [entity_id]), undefined)
  // La confirmación no queda puesta para la anulación siguiente.
  const later = await expense()
  await db.query("UPDATE accounting_expenses SET notes = 'x' WHERE id = $1", [later.data.entity_id])
  assert.equal((await voidOp({ operation_id: later.data.operation_id })).error.code, "record_edited_after")
})

test("guardar sin cambios no traba la anulación y una fila ya borrada se cierra", async () => {
  const same = await expense()
  await db.query("UPDATE accounting_expenses SET notes = '' WHERE id = $1", [same.data.entity_id])
  assert.equal((await voidOp({ operation_id: same.data.operation_id })).data.status, "voided")
  const gone = await expense()
  await db.query("DELETE FROM accounting_expenses WHERE id = $1", [gone.data.entity_id])
  assert.equal((await voidOp({ operation_id: gone.data.operation_id })).data.status, "voided")
})

test("un débito de suscripción editado también pide confirmación", async () => {
  const id = await subscription()
  const recorded = await charge({ subscription_id: id, date: today, idempotency_key: uuid() })
  await db.query("UPDATE accounting_expenses SET description = 'Otra' WHERE id = $1", [recorded.data.entity_id])
  assert.equal((await voidOp({ operation_id: recorded.data.operation_id })).error.code, "record_edited_after")
})

test("anular un cobro facturado aconseja la nota de crédito", async () => {
  const recorded = await income()
  const invoice = (status, number) => one(
    `INSERT INTO accounting_invoices(payment_id, environment, status, idempotency_key, issuer_condition, sales_point, amount_cents, currency,
       voucher_date, service_from, service_to, payment_due_date, receiver_condition, voucher_class, voucher_type, voucher_number, cae, created_via)
     VALUES ($1, 'production', $2, gen_random_uuid()::text, 'monotributo', 3, 10000, 'ARS', $3, $3, $3, $3, 'consumidor_final', 'C', 11, $4, '1', 'mcp') RETURNING id`,
    [recorded.data.entity_id, status, today, number])
  const { id } = await invoice("authorized", 42)
  for (const extra of [{}, { confirm_edited: true }]) {
    const denied = await voidOp({ operation_id: recorded.data.operation_id, ...extra })
    assert.equal(denied.error?.code, "payment_has_invoice")
    assert.match(denied.error.message, /C 00003-00000042.*nota de crédito/)
    assert.equal(denied.error.details.invoice_id, id)
  }
  await db.query("UPDATE accounting_invoices SET status = 'indeterminate' WHERE id = $1", [id])
  assert.match((await voidOp({ operation_id: recorded.data.operation_id })).error.message, /sin confirmar/)
  await db.query("UPDATE accounting_invoices SET status = 'credited' WHERE id = $1", [id])
  assert.match((await voidOp({ operation_id: recorded.data.operation_id })).error.message, /no se borran/)
  assert.equal((await one("SELECT status FROM private.mcp_operations WHERE id = $1", [recorded.data.operation_id])).status, "committed")

  const free = await income({ status: "pending" })
  assert.equal((await voidOp({ operation_id: free.data.operation_id })).data.status, "voided")
})

test("las tareas siguen usando su propio deshacer", async () => {
  const { id } = await one(
    `INSERT INTO private.mcp_operations(user_id, operation_type, capability, normalized_payload, status, approval_mode, committed_at, entity_table, entity_id)
     VALUES ($1, 'tasks.create_task', 'tasks.write', '{}', 'committed', 'direct', now(), 'sistema_tasks', gen_random_uuid()) RETURNING id`, [USER])
  const undo = () => one("SELECT private.mcp_void_direct_operation($1, $2, NULL, NULL, NULL, 'mcp') AS r", [USER, id])
  await db.exec("SET test.undo_tasks = 'deny'")
  assert.equal((await undo()).r.error.code, "task_changed")
  await db.exec("RESET test.undo_tasks")
  assert.equal((await undo()).r.data.status, "voided")
})
