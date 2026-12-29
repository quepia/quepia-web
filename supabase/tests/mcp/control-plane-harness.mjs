// Plano de control MCP con las tablas y funciones REALES de
// 20260726131541 (no los stubs de los otros arneses), sobre cualquier
// ejecutor con `exec(sql)`: PGlite o un Postgres de verdad.
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dirname, "../../..")
const migration = (name) => readFileSync(join(root, "supabase/migrations", name), "utf8")
const BASE = migration("20260726131541_create_mcp_accounting_control_plane.sql")

export const IDS = {
  user: "00000000-0000-4000-8000-000000000001",
  client: "00000000-0000-4000-8000-0000000000c1",
  session: "00000000-0000-4000-8000-0000000000a1",
  grant: "00000000-0000-4000-8000-0000000000b1",
}

const AUDIENCE = "https://mcp.quepia.test/mcp"

function table(name) {
  const match = new RegExp(`CREATE TABLE private\\.${name} \\([\\s\\S]*?\\n\\);`).exec(BASE)
  if (!match) throw new Error(`Falta la tabla ${name}`)
  return match[0]
}

function fn(name) {
  const match = new RegExp(
    `CREATE OR REPLACE FUNCTION ${name.replace(".", "\\.")}\\([\\s\\S]*?AS (\\$\\w*\\$)[\\s\\S]*?\\1;`,
  ).exec(BASE)
  if (!match) throw new Error(`Falta la función ${name}`)
  return match[0]
}

export async function installControlPlane(exec, { fixed = true } = {}) {
  await exec(`
    DO $$ DECLARE r TEXT; BEGIN
      FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','mcp_authenticated'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE 'CREATE ROLE ' || r; END IF;
      END LOOP;
    END $$;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE TABLE auth.users(id UUID PRIMARY KEY);
    CREATE TABLE auth.oauth_clients(id UUID PRIMARY KEY, deleted_at TIMESTAMPTZ);
    CREATE TABLE auth.sessions(id UUID PRIMARY KEY, user_id UUID, oauth_client_id UUID, not_after TIMESTAMPTZ);
    CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS
      $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::JSONB $$;
    CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT (auth.jwt() ->> 'sub')::UUID $$;
    CREATE FUNCTION public.sistema_is_admin(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT true $$;
  `)
  for (const name of [
    "mcp_config", "mcp_capabilities", "mcp_client_policies", "mcp_client_capabilities",
    "mcp_access_grants", "mcp_access_grant_capabilities", "mcp_connections",
    "mcp_audit_log", "mcp_rate_budgets",
  ]) await exec(table(name))
  await exec(/CREATE UNIQUE INDEX mcp_connections_active_session_idx[\s\S]*?;/.exec(BASE)[0])
  for (const name of [
    "private.mcp_ok", "private.mcp_error", "private.mcp_parse_uuid", "private.mcp_aal_rank",
    "private.mcp_jwt_has_audience", "private.mcp_json_has_only_keys", "private.mcp_audit_event",
    "private.mcp_authorize", "public.mcp_get_context",
  ]) await exec(fn(name))
  if (fixed) await exec(migration("20261229171600_mcp_authorize_contention.sql"))

  await exec(`
    INSERT INTO private.mcp_config(key, value) VALUES ('enabled', 'true'), ('read_only', 'false');
    INSERT INTO private.mcp_capabilities(capability, description) VALUES
      ('accounting.read', 'x'), ('accounting.expense.write', 'x'), ('tasks.read', 'x'), ('tasks.write', 'x');
    INSERT INTO auth.users VALUES ('${IDS.user}');
    INSERT INTO auth.oauth_clients(id) VALUES ('${IDS.client}');
    INSERT INTO auth.sessions(id, user_id, oauth_client_id) VALUES ('${IDS.session}', '${IDS.user}', '${IDS.client}');
    INSERT INTO private.mcp_client_policies(client_id, required_audience, enabled) VALUES ('${IDS.client}', '${AUDIENCE}', true);
    INSERT INTO private.mcp_client_capabilities(client_id, capability)
      SELECT '${IDS.client}', capability FROM private.mcp_capabilities;
    INSERT INTO private.mcp_access_grants(id, user_id, client_id) VALUES ('${IDS.grant}', '${IDS.user}', '${IDS.client}');
  `)
}

export const claims = JSON.stringify({
  sub: IDS.user, client_id: IDS.client, session_id: IDS.session, aal: "aal1", aud: AUDIENCE,
})

export async function setGrant(exec, capabilities) {
  await exec(`DELETE FROM private.mcp_access_grant_capabilities;`)
  for (const capability of capabilities) {
    await exec(`INSERT INTO private.mcp_access_grant_capabilities(grant_id, capability) VALUES ('${IDS.grant}', '${capability}');`)
  }
}
