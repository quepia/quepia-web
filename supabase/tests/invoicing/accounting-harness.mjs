// Base PGlite con la contabilidad del MCP: tablas con las columnas de
// producción (2026-12-29) y las funciones reales tomadas de las migraciones.
// ARCA no interviene: las facturas se insertan ya autorizadas.
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto"

const root = resolve(import.meta.dirname, "../../..")
const migrations = join(root, "supabase/migrations")
const file = (suffix) => readFileSync(join(migrations, readdirSync(migrations).find((name) => name.endsWith(suffix))), "utf8")

/** Texto de una función tal como la define esa migración. */
function fn(suffix, name) {
  const sql = file(suffix)
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)
  if (start < 0) throw new Error(`${name} no está en ${suffix}`)
  const tag = /AS\s+(\$\w+\$)/.exec(sql.slice(start))[1]
  const open = sql.indexOf(tag, start) + tag.length
  return `${sql.slice(start, sql.indexOf(tag, open))}${tag};`
}

export const USER = "00000000-0000-4000-8000-000000000001"
const CLIENT = "00000000-0000-4000-8000-0000000000c1"

export async function createAccountingDb() {
  const db = new PGlite({ extensions: { pgcrypto } })
  await db.exec(readFileSync(join(root, "supabase/tests/social/bootstrap.sql"), "utf8"))
  await db.exec(`
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE FUNCTION private.mcp_parse_uuid(p_value TEXT) RETURNS UUID LANGUAGE plpgsql IMMUTABLE AS $$
    BEGIN RETURN p_value::UUID; EXCEPTION WHEN OTHERS THEN RETURN NULL; END $$;
    CREATE OR REPLACE FUNCTION private.mcp_authorize(p_capability TEXT, p_action TEXT, p_rate_class TEXT DEFAULT 'read', p_consume_rate BOOLEAN DEFAULT true)
    RETURNS JSONB LANGUAGE sql AS $$ SELECT private.mcp_ok('{"user_id":"${USER}","client_id":"${CLIENT}"}'::JSONB) $$;
    CREATE FUNCTION public.sistema_is_admin(p_user_id UUID) RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION private.mcp_config_numeric(TEXT, NUMERIC) RETURNS NUMERIC LANGUAGE sql AS $$ SELECT $2 $$;
    CREATE FUNCTION private.mcp_config_integer(TEXT, INTEGER) RETURNS INTEGER LANGUAGE sql AS $$ SELECT $2 $$;
    CREATE FUNCTION private.mcp_tasks_undo_operation(UUID, TIMESTAMPTZ, UUID) RETURNS JSONB LANGUAGE sql AS $$
      SELECT CASE WHEN current_setting('test.undo_tasks', true) = 'deny'
        THEN private.mcp_error('task_changed', 'La tarea cambió.') ELSE private.mcp_ok('{}'::JSONB) END $$;
    CREATE FUNCTION public.update_accounting_updated_at() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

    CREATE TABLE private.mcp_operations(
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, client_id UUID, session_id UUID, grant_id UUID,
      operation_type TEXT, capability TEXT, idempotency_key TEXT, normalized_payload JSONB, payload_hash TEXT,
      risk_level SMALLINT, risk_reasons JSONB, status TEXT NOT NULL DEFAULT 'awaiting_approval',
      prepared_at TIMESTAMPTZ DEFAULT now(), expires_at TIMESTAMPTZ, approved_at TIMESTAMPTZ, committed_at TIMESTAMPTZ,
      result JSONB, failure_code TEXT, approval_mode TEXT, entity_table TEXT, entity_id UUID,
      voided_at TIMESTAMPTZ, voided_by UUID, void_reason TEXT);
    CREATE UNIQUE INDEX ON private.mcp_operations(user_id, client_id, operation_type, idempotency_key) WHERE status <> 'expired';

    CREATE TABLE public.accounting_accounts(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR NOT NULL, currency VARCHAR(3), is_active BOOLEAN DEFAULT true, test_balance NUMERIC DEFAULT 0);
    CREATE TABLE public.accounting_expense_categories(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR NOT NULL, description TEXT, color VARCHAR, is_default BOOLEAN, created_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE public.accounting_expense_subcategories(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), category_id UUID, name VARCHAR NOT NULL, created_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE public.accounting_counterparties(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR NOT NULL, kind VARCHAR NOT NULL DEFAULT 'vendor', is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE public.accounting_expenses(
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), date DATE NOT NULL, category_id UUID, description TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL,
      currency VARCHAR(3), provider VARCHAR, receipt_url TEXT, notes TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
      created_by UUID, account_id UUID, subcategory_id UUID, counterparty_id UUID, project_id UUID, expense_type VARCHAR, period_start DATE,
      classification_source VARCHAR, classification_confidence NUMERIC);
    CREATE TABLE public.accounting_client_payments(
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), project_id UUID, month INTEGER NOT NULL, year INTEGER NOT NULL, amount NUMERIC(12,2) NOT NULL,
      currency VARCHAR(3), status VARCHAR, expected_payment_date DATE, payment_date DATE, payment_method VARCHAR, invoice_number VARCHAR, notes TEXT,
      created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), created_by UUID, account_id UUID, client_name VARCHAR);
    CREATE TRIGGER t1 BEFORE UPDATE ON public.accounting_expenses FOR EACH ROW EXECUTE FUNCTION public.update_accounting_updated_at();
    CREATE TRIGGER t2 BEFORE UPDATE ON public.accounting_client_payments FOR EACH ROW EXECUTE FUNCTION public.update_accounting_updated_at();
    CREATE FUNCTION private.sistema_user_is_authorized(p_user_id UUID) RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.get_accounting_accounts() RETURNS TABLE(id UUID, name VARCHAR, currency VARCHAR, current_balance NUMERIC) LANGUAGE sql AS $$
      SELECT id, name, currency, test_balance FROM public.accounting_accounts $$;
    INSERT INTO public.sistema_users(id, email, nombre, role, is_active, is_authorized) VALUES ('${USER}', 'a@quepia.test', 'Admin', 'admin', true, true);
  `)
  for (const suffix of ["_arca_invoicing.sql", "_invoice_description.sql", "_arca_credit_notes.sql"]) await db.exec(file(suffix))

  const direct = "_mcp_direct_accounting_writes.sql"
  for (const name of ["mcp_optional_text", "mcp_resolve_reference", "mcp_write_risk", "mcp_direct_operation_view", "mcp_direct_operation_open", "mcp_direct_operation_commit", "mcp_direct_operation_fail"]) {
    await db.exec(fn(direct, `private.${name}`))
  }
  for (const name of ["mcp_date_value", "mcp_money_value", "mcp_encode_cursor", "mcp_decode_cursor"]) {
    const source = readdirSync(migrations).find((candidate) => file(candidate).includes(`CREATE OR REPLACE FUNCTION private.${name}(`))
    await db.exec(fn(source, `private.${name}`))
  }
  for (const name of ["mcp_accounting_record_expense", "mcp_accounting_record_income"]) await db.exec(fn(direct, `public.${name}`))
  await db.exec(file("_accounting_subscriptions.sql"))
  await db.exec(file("_mcp_accounting_money_safety.sql"))
  await db.exec("ALTER TABLE private.mcp_operations ADD CONSTRAINT mcp_operations_operation_type_allowed CHECK (operation_type IN ('accounting.create_expense', 'accounting.create_income', 'tasks.create_task'))")
  await db.exec(file("_mcp_accounting_reads_and_mark_paid.sql"))

  const call = async (name, request) =>
    (await db.query(`SELECT public.${name}($1::JSONB) AS r`, [JSON.stringify(request)])).rows[0].r
  const one = async (sql, params) => (await db.query(sql, params)).rows[0]
  return { db, call, one }
}
