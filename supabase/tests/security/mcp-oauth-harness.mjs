// Plano OAuth del MCP en PGlite: corre las migraciones reales de autorización,
// alta, listado y revocación sobre un esquema `auth` mínimo con las columnas de
// producción (auth.oauth_clients, oauth_authorizations y oauth_consents).
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto"

const migrationsDir = resolve(import.meta.dirname, "../../migrations")
const migration = (suffix) => {
  const name = readdirSync(migrationsDir).find((file) => file.endsWith(suffix))
  if (!name) throw new Error(`Falta la migración ${suffix}`)
  return readFileSync(join(migrationsDir, name), "utf8")
}
// 20260727163000 depende de todo el esquema contable; de ahí solo hacen falta
// la columna granted_by_default y las versiones vigentes de estas funciones.
const extractFunction = (sql, name) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)
  if (start < 0) throw new Error(`Falta ${name}`)
  const tag = sql.slice(start).match(/\nAS (\$\w*\$)/)[1]
  const open = sql.indexOf(tag, start)
  return `${sql.slice(start, sql.indexOf(tag, open + tag.length) + tag.length)};`
}

export const ADMIN = "00000000-0000-4000-8000-000000000001"
export const MEMBER = "00000000-0000-4000-8000-000000000002"
export const ADMIN_SESSION = "00000000-0000-4000-8000-0000000000a1"
export const MEMBER_SESSION = "00000000-0000-4000-8000-0000000000a2"
export const RESOURCE_URI = "https://mcp.quepia.test/mcp"

export const CAPABILITIES = [
  "accounting.expense.write", "accounting.income.write", "accounting.invoice.write",
  "accounting.read", "accounting.transfer.write", "intelligence.read",
  "social.analytics.read", "social.publish.write", "tasks.notify", "tasks.read",
  "tasks.structure.write", "tasks.write",
]

export async function createOAuthDb(pending = []) {
  const db = new PGlite({ extensions: { pgcrypto } })
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE supabase_auth_admin NOLOGIN;
    CREATE ROLE authenticator NOLOGIN;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$SELECT NULLIF(auth.jwt()->>'sub','')::uuid$$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL, oauth_client_id uuid, not_after timestamptz, aal text);
    CREATE TABLE auth.oauth_clients(
      id uuid PRIMARY KEY, client_name text, client_uri text, redirect_uris text NOT NULL,
      client_type text NOT NULL DEFAULT 'public', registration_type text NOT NULL DEFAULT 'dynamic',
      created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
    CREATE TABLE auth.oauth_authorizations(
      authorization_id text PRIMARY KEY, client_id uuid NOT NULL REFERENCES auth.oauth_clients(id),
      user_id uuid, redirect_uri text NOT NULL, status text NOT NULL DEFAULT 'pending', authorization_code text);
    CREATE TABLE auth.oauth_consents(
      user_id uuid NOT NULL, client_id uuid NOT NULL REFERENCES auth.oauth_clients(id),
      granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, UNIQUE(user_id, client_id));
    CREATE TABLE public.sistema_users(
      id uuid PRIMARY KEY, email text, role text, is_active boolean, is_authorized boolean, deleted_at timestamptz, deleted_by uuid);
    CREATE FUNCTION public.sistema_is_admin(p_user_id uuid) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
  `)
  for (const table of [
    "accounts", "expense_categories", "client_payments", "expenses", "expense_subcategories", "transfers",
    "future_investments", "balance_adjustments", "partner_contributions", "contribution_repayments", "counterparties",
  ]) await db.exec(`CREATE TABLE public.accounting_${table}(id uuid PRIMARY KEY, created_by uuid)`)

  // Los cuerpos contables no se ejecutan acá: solo se crean.
  await db.exec("SET check_function_bodies = off")
  await db.exec(migration("_create_mcp_accounting_control_plane.sql"))
  await db.exec(migration("_mcp_oauth_onboarding.sql"))
  await db.exec(migration("_mcp_hook_clock_timestamp.sql"))
  const direct = migration("_mcp_direct_accounting_writes.sql")
  await db.exec("ALTER TABLE private.mcp_capabilities ADD COLUMN IF NOT EXISTS granted_by_default boolean NOT NULL DEFAULT false")
  for (const name of ["private.mcp_default_capabilities", "public.mcp_provision_oauth_client", "public.mcp_web_void_operation"])
    await db.exec(extractFunction(direct, name))
  await db.exec("REVOKE ALL ON FUNCTION public.mcp_web_void_operation(jsonb) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.mcp_web_void_operation(jsonb) TO authenticated")
  for (const capability of CAPABILITIES) await db.query(
    `INSERT INTO private.mcp_capabilities(capability, description, granted_by_default) VALUES ($1,$2,true)
     ON CONFLICT (capability) DO UPDATE SET granted_by_default = true`, [capability, `Descripción de ${capability}`])
  await db.exec(migration("_mcp_capability_denials_by_redirect.sql"))
  for (const suffix of pending) await db.exec(migration(suffix))

  await db.query("INSERT INTO auth.users VALUES ($1),($2)", [ADMIN, MEMBER])
  await db.query(`INSERT INTO public.sistema_users VALUES ($1,'a@x','admin',true,true,null,null),($2,'m@x','member',true,true,null,null)`, [ADMIN, MEMBER])
  await db.query("INSERT INTO auth.sessions(id,user_id) VALUES ($1,$2),($3,$4)", [ADMIN_SESSION, ADMIN, MEMBER_SESSION, MEMBER])
  await db.query(
    `INSERT INTO private.mcp_config(key,value) VALUES ('resource_uri',to_jsonb($1::text))
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [RESOURCE_URI])
  return db
}

export async function addClient(db, id, { name = "Claude Code", redirect = "http://localhost:53682/callback" } = {}) {
  await db.query("INSERT INTO auth.oauth_clients(id,client_name,redirect_uris) VALUES ($1,$2,$3)", [id, name, redirect])
}

export async function webRpc(db, fn, arg = {}, { user = ADMIN, session = ADMIN_SESSION, aal = "aal2", extra = {} } = {}) {
  const claims = JSON.stringify({ sub: user, session_id: session, role: "authenticated", aal, ...extra })
  await db.query("SELECT set_config('request.jwt.claims',$1,false)", [claims])
  await db.exec("SET ROLE authenticated")
  try {
    return (await db.query(`SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(arg)])).rows[0].r
  } finally {
    await db.exec("RESET ROLE")
    await db.exec("SELECT set_config('request.jwt.claims','',false)")
  }
}

// Token que emitiría Supabase Auth para un cliente OAuth ya consentido.
export async function issuedAudience(db, clientId, userId = ADMIN) {
  const event = { user_id: userId, claims: { sub: userId, client_id: clientId, aud: "authenticated", role: "authenticated" } }
  return (await db.query("SELECT public.mcp_custom_access_token_hook($1::jsonb) AS r", [JSON.stringify(event)])).rows[0].r.claims.aud
}
