// Prueba la migración real de propuestas y CRM sobre PGlite: guardado entero o
// nada, decisión pública y creación sin duplicados.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { PGlite } from "@electric-sql/pglite"

const root = resolve(import.meta.dirname, "../../..")
const USER = "00000000-0000-4000-8000-000000000001"
const PROJECT = "00000000-0000-4000-8000-0000000000b1"

const db = new PGlite()
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql AS $$ SELECT '${USER}'::UUID $$;
  CREATE TABLE sistema_projects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), nombre TEXT NOT NULL, color TEXT, icon TEXT, owner_id UUID NOT NULL);
  CREATE TABLE accounting_client_payments (id UUID PRIMARY KEY, project_id UUID REFERENCES sistema_projects(id), month INTEGER NOT NULL, year INTEGER NOT NULL,
    amount DECIMAL(12,2) NOT NULL, currency VARCHAR(3), status VARCHAR(20), notes TEXT);
  CREATE TABLE sistema_proposals (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), proposal_number BIGSERIAL, project_id UUID, client_access_id UUID,
    client_name TEXT, client_email TEXT, title TEXT NOT NULL, summary TEXT, currency VARCHAR DEFAULT 'ARS', status VARCHAR DEFAULT 'draft',
    public_token UUID DEFAULT gen_random_uuid(), total_amount NUMERIC DEFAULT 0, sent_at TIMESTAMPTZ, changes_requested_at TIMESTAMPTZ,
    accepted_at TIMESTAMPTZ, rejected_at TIMESTAMPTZ, auto_create_payment BOOLEAN DEFAULT false, accounting_payment_id UUID, created_by UUID);
  CREATE TABLE sistema_proposal_sections (id UUID PRIMARY KEY, proposal_id UUID REFERENCES sistema_proposals(id) ON DELETE CASCADE, title TEXT NOT NULL,
    description TEXT, position INTEGER, moodboard_links JSONB);
  CREATE TABLE sistema_proposal_items (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), proposal_id UUID REFERENCES sistema_proposals(id) ON DELETE CASCADE,
    section_id UUID REFERENCES sistema_proposal_sections(id) ON DELETE SET NULL, title TEXT NOT NULL, description TEXT, quantity NUMERIC, unit_price NUMERIC, total_price NUMERIC, position INTEGER);
  CREATE TABLE sistema_proposal_comments (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), proposal_id UUID, author_name TEXT NOT NULL, content TEXT NOT NULL, is_client BOOLEAN);
  CREATE TABLE sistema_proposal_templates (id UUID PRIMARY KEY, name TEXT NOT NULL, description TEXT, currency VARCHAR, created_by UUID);
  CREATE TABLE sistema_proposal_template_sections (id UUID PRIMARY KEY, template_id UUID, title TEXT NOT NULL, description TEXT, position INTEGER, moodboard_links JSONB);
  CREATE TABLE sistema_proposal_template_items (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), template_id UUID, section_id UUID, title TEXT NOT NULL,
    description TEXT, quantity NUMERIC, unit_price NUMERIC, total_price NUMERIC, position INTEGER);
  CREATE TABLE sistema_crm_leads (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_name TEXT NOT NULL, contact_name TEXT, email TEXT,
    service_interest TEXT, estimated_budget NUMERIC, notes TEXT, proposal_id UUID, project_id UUID);
  INSERT INTO sistema_projects VALUES ('${PROJECT}', 'Proyecto', null, 'hash', '${USER}');
`)
await db.exec(readFileSync(join(root, "supabase/migrations/20261229172545_proposals_crm_atomic.sql"), "utf8"))

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0]
const count = async (table) => Number((await one(`SELECT count(*) AS n FROM ${table}`)).n)
const item = (patch = {}) => ({ section_temp_id: "a", title: "Diseño", quantity: 2, unit_price: 150000.5, position: 0, ...patch })
const save = async (proposal, items = [item()], sections = [{ temp_id: "a", title: "Servicios", position: 0 }]) =>
  (await one("SELECT sistema_save_proposal($1, $2, $3) AS id", [{ title: "P", project_id: PROJECT, ...proposal }, JSON.stringify(sections), JSON.stringify(items)])).id
const proposal = (id) => one("SELECT * FROM sistema_proposals WHERE id = $1", [id])
const decide = async (id, decision, comment = null) =>
  (await one("SELECT sistema_submit_proposal_decision((SELECT public_token FROM sistema_proposals WHERE id = $1), $2, $3) AS r", [id, decision, comment])).r

test("el total sale de los ítems y cada ítem queda en su sección", async () => {
  const id = await save({ total_amount: 1 })
  assert.equal(Number((await proposal(id)).total_amount), 300001)
  const row = await one("SELECT s.title, i.total_price FROM sistema_proposal_items i JOIN sistema_proposal_sections s ON s.id = i.section_id WHERE i.proposal_id = $1", [id])
  assert.equal(row.title, "Servicios")
  assert.equal(Number(row.total_price), 300001)
})

test("si falla un ítem, la propuesta queda como estaba", async () => {
  const id = await save({ title: "Original" })
  await assert.rejects(save({ id, title: "Nueva" }, [item(), item({ title: null })]))
  assert.equal((await proposal(id)).title, "Original")
  assert.equal((await db.query("SELECT 1 FROM sistema_proposal_items WHERE proposal_id = $1", [id])).rows.length, 1)
})

test("editar no cambia el estado y una propuesta inexistente avisa", async () => {
  const id = await save({})
  await decide(id, "accepted")
  await save({ id, title: "Corregida", status: "draft" })
  assert.equal((await proposal(id)).status, "accepted")
  await assert.rejects(save({ id: USER }), /ya no existe/)
})

test("aceptar dos veces crea un solo cobro", async () => {
  const before = await count("accounting_client_payments")
  const id = await save({ auto_create_payment: true })
  assert.deepEqual(await decide(id, "accepted"), { status: "accepted", payment_failed: false })
  const { accepted_at: acceptedAt } = await proposal(id)
  await decide(id, "accepted")
  assert.equal(await count("accounting_client_payments"), before + 1)
  assert.deepEqual((await proposal(id)).accepted_at, acceptedAt)
  const again = (await one("SELECT sistema_create_proposal_payment($1) AS r", [id])).r
  assert.equal(again.created, false)
  assert.equal(await count("accounting_client_payments"), before + 1)
})

test("si el cobro no se puede crear, la aceptación vale igual", async () => {
  const id = await save({ auto_create_payment: true, currency: "EUR" })
  assert.deepEqual(await decide(id, "accepted"), { status: "accepted", payment_failed: true })
  assert.equal((await proposal(id)).status, "accepted")
})

test("solo admite respuestas válidas y una aceptada no se deshace", async () => {
  const id = await save({})
  for (const bad of ["draft", "sent", "cualquiera", null]) await assert.rejects(decide(id, bad), /no es válida/)
  await assert.rejects(decide(id, "changes_requested", "  "), /qué cambios/)
  await decide(id, "changes_requested", "Otro color")
  assert.equal((await one("SELECT content FROM sistema_proposal_comments WHERE proposal_id = $1", [id])).content, "Otro color")
  await decide(id, "accepted")
  await assert.rejects(decide(id, "rejected"), /ya fue aceptada/)
})

test("no se cobra una propuesta sin aceptar", async () => {
  const id = await save({})
  await assert.rejects(db.query("SELECT sistema_create_proposal_payment($1)", [id]), /todavía no fue aceptada/)
})

test("desde un contacto: pesos, mismo importe al editar y sin duplicados", async () => {
  const lead = (await one("INSERT INTO sistema_crm_leads (company_name, estimated_budget) VALUES ('ACME', 608000) RETURNING id")).id
  const create = async (fn) => (await one(`SELECT ${fn}($1) AS r`, [lead])).r
  const first = await create("sistema_create_proposal_from_lead")
  assert.deepEqual(await create("sistema_create_proposal_from_lead"), { id: first.id, created: false })
  const row = await proposal(first.id)
  assert.equal(row.currency, "ARS")
  assert.equal(Number(row.total_amount), 608000)
  assert.equal(Number((await one("SELECT sum(total_price) AS t FROM sistema_proposal_items WHERE proposal_id = $1", [first.id])).t), 608000)

  const projects = await count("sistema_projects")
  const project = await create("sistema_create_project_from_lead")
  assert.equal((await create("sistema_create_project_from_lead")).id, project.id)
  assert.equal(await count("sistema_projects"), projects + 1)
  assert.equal((await proposal(first.id)).project_id, project.id)
})

test("la plantilla se guarda entera o no se guarda", async () => {
  const sql = "SELECT sistema_save_proposal_template($1, $2, $3)"
  const sections = JSON.stringify([{ temp_id: "a", title: "S", position: 0 }])
  await assert.rejects(db.query(sql, [{ name: "T" }, sections, JSON.stringify([item({ title: null })])]))
  assert.equal(await count("sistema_proposal_templates"), 0)
  await db.query(sql, [{ name: "T" }, sections, JSON.stringify([item()])])
  assert.equal(await count("sistema_proposal_templates"), 1)
})

test("nadie sin sesión ejecuta estas funciones y la decisión es solo del servidor", async () => {
  const { rows } = await db.query(`SELECT proname, has_function_privilege('anon', oid, 'EXECUTE') AS anon,
    has_function_privilege('authenticated', oid, 'EXECUTE') AS auth FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'sistema_%'`)
  assert.equal(rows.length, 6)
  for (const row of rows) {
    assert.equal(row.anon, false, row.proname)
    assert.equal(row.auth, row.proname !== "sistema_submit_proposal_decision", row.proname)
  }
})
