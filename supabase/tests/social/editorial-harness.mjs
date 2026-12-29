// Arnés PGlite completo para probar las migraciones editoriales y las RPCs MCP
// reales (`20261210180000`, `20261210181000`) sobre el plano de tareas, Zernio
// y social, sin tocar cuentas reales ni migraciones de producción.
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { IDS, SOCIAL_MIGRATIONS } from "./harness.mjs"
import { applyBoardBaseline, applyDirectOperationFunctions } from "./production-parity.mjs"

const root = resolve(import.meta.dirname, "../../..")
const migrationsDir = join(root, "supabase/migrations")

export const OAUTH_CLIENT_ID = "00000000-0000-4000-9000-000000000010"
export const OAUTH_CLIENT_2_ID = "00000000-0000-4000-9000-000000000011"
export const SESSION_ID = "00000000-0000-4000-9000-000000000020"

const ZERNIO_BASE_MIGRATIONS = [
  "20260817222854_zernio_phase_one.sql",
  "20260817223033_zernio_phase_one_hardening.sql",
]

const EDITORIAL_MIGRATIONS = [
  "20260727210000_mcp_tasks_control_plane.sql",
  "20260727211000_mcp_tasks_read_rpcs.sql",
  "20260727212000_mcp_tasks_write_rpcs.sql",
  "20260727213000_mcp_tasks_detail_rpcs.sql",
  "20260727214000_mcp_tasks_notifications_and_access.sql",
  "20260727220000_mcp_tasks_notify_without_email.sql",
  "20261006152837_mcp_story_task_contract.sql",
  "20261210180000_mcp_editorial_schema_and_reconciliation.sql",
  "20261210181000_mcp_editorial_rpcs_and_allowlist.sql",
  "20261210182000_social_list_publications_read_access.sql",
  "20261210183000_fix_mcp_tasks_get_task_links.sql",
  "20261210184000_mcp_capability_denials_by_redirect.sql",
  "20261211231616_mcp_task_publications_summary.sql",
  "20261211231722_mcp_tasks_get_task_publications.sql",
  "20261229170000_task_deadline_explicit_clear.sql",
  "20261229171500_mcp_editorial_timezone_cost.sql",
  "20261229171700_social_publish_reconcile_and_audit.sql",
  "20261229180500_mcp_editorial_calendar_filters.sql",
  "20261229190000_mcp_tasks_safe_undo_and_history.sql",
  "20261229210000_mcp_tasks_dates_retries_board_rules.sql",
]

// `until` corta antes de esa migración, para comparar el antes y el después.
export async function createEditorialDb({ until } = {}) {
  const db = new PGlite()
  // Como en producción: si no, las fechas sin zona usan la de la computadora.
  await db.exec("SET TIME ZONE 'UTC'")
  await db.exec(readFileSync(join(root, "supabase/tests/social/bootstrap.sql"), "utf8"))

  // Extensiones, tablas del tablero/assets/calendario y stub fiel del plano MCP
  // previo a tareas (`20260726131541` + `20260727163000`) para correr las
  // migraciones reales sin stubs simulados.
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE OR REPLACE FUNCTION extensions.digest(data BYTEA, algorithm TEXT)
    RETURNS BYTEA
    LANGUAGE SQL
    IMMUTABLE
    AS $$
      SELECT pg_catalog.sha256(data);
    $$;
    GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    GRANT EXECUTE ON FUNCTION extensions.digest(BYTEA, TEXT) TO PUBLIC;

    CREATE TABLE IF NOT EXISTS auth.oauth_clients (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'Test MCP Client',
      redirect_uris TEXT NOT NULL DEFAULT 'https://claude.ai/api/mcp/auth_callback',
      deleted_at TIMESTAMPTZ
    );

    ALTER TABLE public.sistema_projects
      ADD COLUMN IF NOT EXISTS descripcion TEXT,
      ADD COLUMN IF NOT EXISTS color TEXT DEFAULT '#dc4a3e',
      ADD COLUMN IF NOT EXISTS icon TEXT DEFAULT 'folder',
      ADD COLUMN IF NOT EXISTS orden INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS logo_url TEXT,
      ADD COLUMN IF NOT EXISTS resources JSONB DEFAULT '[]'::JSONB;

    CREATE TABLE IF NOT EXISTS public.sistema_project_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES public.sistema_users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (project_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS public.sistema_columns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
      nombre TEXT NOT NULL,
      orden INTEGER NOT NULL DEFAULT 0,
      wip_limit INTEGER,
      color TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    ALTER TABLE public.sistema_tasks
      ADD COLUMN IF NOT EXISTS column_id UUID REFERENCES public.sistema_columns(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS descripcion TEXT,
      ADD COLUMN IF NOT EXISTS link TEXT,
      ADD COLUMN IF NOT EXISTS assignee_id UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS priority TEXT DEFAULT 'P4',
      ADD COLUMN IF NOT EXISTS due_date DATE,
      ADD COLUMN IF NOT EXISTS deadline TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS labels TEXT[] DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS orden INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS completed BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS task_type TEXT,
      ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC(5,1),
      ADD COLUMN IF NOT EXISTS blocking_subtasks BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS type_metadata JSONB DEFAULT '{}'::JSONB,
      ADD COLUMN IF NOT EXISTS social_copy TEXT,
      ADD COLUMN IF NOT EXISTS parent_task_id UUID,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now(),
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

    CREATE OR REPLACE FUNCTION public.test_touch_updated_at()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $$
    BEGIN
      NEW.updated_at := clock_timestamp();
      RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS trg_test_sistema_tasks_updated_at ON public.sistema_tasks;
    CREATE TRIGGER trg_test_sistema_tasks_updated_at
      BEFORE UPDATE ON public.sistema_tasks
      FOR EACH ROW
      EXECUTE FUNCTION public.test_touch_updated_at();

    CREATE TABLE IF NOT EXISTS public.sistema_subtasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      titulo TEXT NOT NULL,
      completed BOOLEAN DEFAULT false,
      assignee_id UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
      orden INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_task_links (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      titulo TEXT,
      url TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_task_dependencies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      depends_on_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE (task_id, depends_on_id)
    );

    CREATE TABLE IF NOT EXISTS public.sistema_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      user_id UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
      author_name TEXT,
      contenido TEXT NOT NULL,
      source TEXT DEFAULT 'user',
      is_client BOOLEAN DEFAULT false,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_notification_preferences (
      user_id UUID PRIMARY KEY REFERENCES public.sistema_users(id) ON DELETE CASCADE,
      in_app_enabled BOOLEAN DEFAULT true,
      email_enabled BOOLEAN DEFAULT true,
      frequency TEXT DEFAULT 'immediate'
    );

    CREATE TABLE IF NOT EXISTS public.accounting_accounts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS public.accounting_expenses (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
    CREATE TABLE IF NOT EXISTS public.accounting_client_payments (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
    CREATE TABLE IF NOT EXISTS public.accounting_transfers (id UUID PRIMARY KEY DEFAULT gen_random_uuid());

    CREATE TABLE IF NOT EXISTS public.sistema_labels (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nombre TEXT NOT NULL,
      color TEXT DEFAULT '#6b7280',
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_calendar_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
      titulo TEXT NOT NULL,
      descripcion TEXT,
      tipo TEXT DEFAULT 'otro',
      fecha_inicio TIMESTAMPTZ NOT NULL,
      fecha_fin TIMESTAMPTZ,
      todo_el_dia BOOLEAN DEFAULT true,
      color TEXT DEFAULT '#6b7280',
      task_id UUID REFERENCES public.sistema_tasks(id) ON DELETE SET NULL,
      created_by UUID NOT NULL REFERENCES public.sistema_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_assets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
      nombre TEXT NOT NULL,
      descripcion TEXT,
      current_version INTEGER DEFAULT 1,
      approval_status TEXT DEFAULT 'pending_review',
      asset_type TEXT NOT NULL DEFAULT 'single',
      access_revoked BOOLEAN DEFAULT false,
      iteration_count INTEGER DEFAULT 0,
      created_by UUID NOT NULL REFERENCES public.sistema_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.sistema_asset_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      asset_id UUID NOT NULL REFERENCES public.sistema_assets(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      file_url TEXT NOT NULL,
      file_type TEXT,
      file_size INTEGER,
      thumbnail_url TEXT,
      notes TEXT,
      notified_at TIMESTAMPTZ,
      notified_by UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
      uploaded_by UUID NOT NULL REFERENCES public.sistema_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE (asset_id, version_number)
    );

    CREATE OR REPLACE FUNCTION public.sistema_is_admin(check_user_id UUID DEFAULT auth.uid())
    RETURNS BOOLEAN
    LANGUAGE SQL
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $$
      SELECT EXISTS (
        SELECT 1
        FROM public.sistema_users AS u
        WHERE u.id = check_user_id
          AND u.role = 'admin'
          AND u.is_active
          AND u.is_authorized
          AND u.deleted_at IS NULL
      );
    $$;

    CREATE OR REPLACE FUNCTION public.sistema_can_access_project(p_project_id UUID, p_user_id UUID DEFAULT auth.uid())
    RETURNS BOOLEAN
    LANGUAGE SQL
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $$
      SELECT public.sistema_is_admin(p_user_id)
        OR EXISTS (
          SELECT 1
          FROM public.sistema_projects AS p
          WHERE p.id = p_project_id AND p.owner_id = p_user_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.sistema_project_members AS pm
          WHERE pm.project_id = p_project_id AND pm.user_id = p_user_id
        );
    $$;

    CREATE OR REPLACE FUNCTION public.sistema_can_write_project(p_project_id UUID, p_user_id UUID DEFAULT auth.uid())
    RETURNS BOOLEAN
    LANGUAGE SQL
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $$
      SELECT public.sistema_is_admin(p_user_id)
        OR EXISTS (
          SELECT 1
          FROM public.sistema_projects AS p
          WHERE p.id = p_project_id AND p.owner_id = p_user_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.sistema_project_members AS pm
          WHERE pm.project_id = p_project_id
            AND pm.user_id = p_user_id
            AND pm.role IN ('owner', 'admin', 'member')
        );
    $$;

    CREATE TABLE IF NOT EXISTS private.mcp_config (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO private.mcp_config(key, value, description) VALUES
      ('enabled', 'true'::JSONB, 'MCP active'),
      ('read_only', 'false'::JSONB, 'Read only kill switch')
    ON CONFLICT (key) DO NOTHING;

    CREATE TABLE IF NOT EXISTS private.mcp_operations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL,
      client_id UUID NOT NULL,
      session_id UUID NOT NULL,
      grant_id UUID NOT NULL,
      operation_type TEXT NOT NULL,
      capability TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      normalized_payload JSONB NOT NULL,
      payload_hash TEXT NOT NULL,
      risk_level SMALLINT NOT NULL DEFAULT 1,
      risk_reasons JSONB NOT NULL DEFAULT '[]'::JSONB,
      status TEXT NOT NULL DEFAULT 'awaiting_approval',
      approval_mode TEXT NOT NULL DEFAULT 'direct',
      entity_table TEXT,
      entity_id UUID,
      result JSONB,
      failure_code TEXT,
      approved_at TIMESTAMPTZ,
      approved_by UUID,
      committed_at TIMESTAMPTZ,
      voided_at TIMESTAMPTZ,
      voided_by UUID,
      void_reason TEXT,
      expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '60 seconds',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_test_mcp_ops_idem
      ON private.mcp_operations(user_id, client_id, operation_type, idempotency_key)
      WHERE status <> 'expired';

    CREATE TABLE IF NOT EXISTS private.mcp_rate_budgets (
      user_id UUID NOT NULL,
      client_id UUID NOT NULL,
      capability TEXT NOT NULL,
      rate_class TEXT NOT NULL,
      window_started_at TIMESTAMPTZ NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, client_id, capability, rate_class, window_started_at)
    );

    CREATE TABLE IF NOT EXISTS private.mcp_audit_log (
      id BIGSERIAL PRIMARY KEY,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      user_id UUID,
      client_id UUID,
      session_id UUID,
      operation_id UUID,
      capability TEXT,
      details JSONB NOT NULL DEFAULT '{}'::JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION private.mcp_jwt_claims() RETURNS JSONB
    LANGUAGE SQL STABLE AS $$ SELECT auth.jwt(); $$;

    CREATE OR REPLACE FUNCTION private.mcp_parse_uuid(p_value TEXT) RETURNS UUID
    LANGUAGE plpgsql IMMUTABLE AS $$
    BEGIN
      IF p_value IS NULL OR BTRIM(p_value) = '' THEN RETURN NULL; END IF;
      RETURN BTRIM(p_value)::UUID;
    EXCEPTION WHEN OTHERS THEN RETURN NULL;
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_config_integer(p_key TEXT, p_default INTEGER) RETURNS INTEGER
    LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT COALESCE((SELECT (value #>> '{}')::INTEGER FROM private.mcp_config WHERE key = p_key), p_default);
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_optional_text(p_request JSONB, p_key TEXT, p_max_length INTEGER)
    RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
    DECLARE text_value TEXT;
    BEGIN
      IF NOT (p_request ? p_key) OR jsonb_typeof(p_request -> p_key) = 'null' THEN
        RETURN private.mcp_ok(jsonb_build_object('value', NULL));
      END IF;
      IF jsonb_typeof(p_request -> p_key) <> 'string' THEN
        RETURN private.mcp_error('invalid_' || p_key, p_key || ' must be a string.');
      END IF;
      text_value := NULLIF(BTRIM(p_request ->> p_key), '');
      IF text_value IS NOT NULL AND char_length(text_value) > p_max_length THEN
        RETURN private.mcp_error('invalid_' || p_key, p_key || ' too long.');
      END IF;
      RETURN private.mcp_ok(jsonb_build_object('value', text_value));
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_encode_cursor(p_value JSONB) RETURNS TEXT
    LANGUAGE SQL IMMUTABLE AS $$
      SELECT RTRIM(TRANSLATE(REPLACE(REPLACE(encode(convert_to(p_value::TEXT, 'UTF8'), 'base64'), E'\n', ''), E'\r', ''), '+/', '-_'), '=');
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_decode_cursor(p_value TEXT) RETURNS JSONB
    LANGUAGE plpgsql IMMUTABLE AS $$
    DECLARE pad INT; b64 TEXT;
    BEGIN
      IF p_value IS NULL OR char_length(p_value) NOT BETWEEN 1 AND 512 OR p_value !~ '^[A-Za-z0-9_-]+$' OR char_length(p_value) % 4 = 1 THEN
        RETURN NULL;
      END IF;
      pad := (4 - (char_length(p_value) % 4)) % 4;
      b64 := TRANSLATE(p_value, '-_', '+/') || repeat('=', pad);
      RETURN convert_from(decode(b64, 'base64'), 'UTF8')::JSONB;
    EXCEPTION WHEN OTHERS THEN RETURN NULL;
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_default_capabilities() RETURNS JSONB
    LANGUAGE SQL STABLE AS $$
      SELECT COALESCE(jsonb_agg(capability ORDER BY capability), '[]'::JSONB)
      FROM private.mcp_capabilities WHERE granted_by_default;
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_audit_event(
      p_event TEXT, p_action TEXT, p_outcome TEXT, p_user UUID, p_client UUID, p_session UUID,
      p_operation UUID, p_capability TEXT, p_details JSONB
    ) RETURNS VOID LANGUAGE SQL SECURITY DEFINER SET search_path = '' AS $$
      INSERT INTO private.mcp_audit_log(event_type, action, outcome, user_id, client_id, session_id, operation_id, capability, details)
      VALUES (p_event, p_action, p_outcome, p_user, p_client, p_session, p_operation, p_capability, COALESCE(p_details, '{}'::JSONB));
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_authorize_web(
      p_action TEXT, p_require_aal2 BOOLEAN DEFAULT false
    ) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
    DECLARE uid UUID := auth.uid();
    BEGIN
      IF uid IS NULL OR NOT public.sistema_is_admin(uid) THEN
        RETURN private.mcp_error('forbidden', 'Admin web required.');
      END IF;
      RETURN private.mcp_ok(jsonb_build_object('user_id', uid));
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_recent_window(p_request JSONB)
    RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
      SELECT private.mcp_ok(jsonb_build_object(
        'hours', COALESCE((p_request ->> 'hours')::INTEGER, 24),
        'limit', COALESCE((p_request ->> 'limit')::INTEGER, 50),
        'include_voided', COALESCE((p_request ->> 'include_voided')::BOOLEAN, true)
      ));
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_authorize(
      p_capability TEXT, p_action TEXT, p_rate_class TEXT DEFAULT 'read', p_consume_rate BOOLEAN DEFAULT true
    ) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
    DECLARE
      claims JSONB := private.mcp_jwt_claims();
      uid UUID := private.mcp_parse_uuid(claims ->> 'sub');
      cid UUID := private.mcp_parse_uuid(claims ->> 'client_id');
      sid UUID := private.mcp_parse_uuid(claims ->> 'session_id');
      gid UUID;
      ro BOOLEAN := COALESCE((SELECT (value #>> '{}')::BOOLEAN FROM private.mcp_config WHERE key = 'read_only'), false);
    BEGIN
      IF uid IS NULL THEN RETURN private.mcp_error('unauthenticated', 'A valid user JWT is required.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM private.mcp_client_policies WHERE client_id = cid AND enabled) THEN
        RETURN private.mcp_error('client_not_allowed', 'OAuth client is not allowed.');
      END IF;
      IF p_rate_class = 'write' AND ro THEN
        RETURN private.mcp_error('mcp_read_only', 'MCP server is in read-only mode.');
      END IF;
      SELECT g.id INTO gid
      FROM private.mcp_access_grants AS g
      JOIN private.mcp_access_grant_capabilities AS gc ON gc.grant_id = g.id
      JOIN private.mcp_client_capabilities AS cc ON cc.client_id = g.client_id AND cc.capability = gc.capability
      WHERE g.user_id = uid AND g.client_id = cid AND g.revoked_at IS NULL AND gc.capability = p_capability
      LIMIT 1;
      IF NOT FOUND THEN
        RETURN private.mcp_error('missing_capability', 'Capability not granted.', jsonb_build_object('required_capability', p_capability));
      END IF;
      IF p_consume_rate THEN
        INSERT INTO private.mcp_rate_budgets(user_id, client_id, capability, rate_class, window_started_at, request_count)
        VALUES (uid, cid, p_capability, p_rate_class, date_trunc('minute', now()), 1)
        ON CONFLICT (user_id, client_id, capability, rate_class, window_started_at)
        DO UPDATE SET request_count = private.mcp_rate_budgets.request_count + 1, updated_at = clock_timestamp();
      END IF;
      RETURN private.mcp_ok(jsonb_build_object(
        'user_id', uid,
        'client_id', cid,
        'session_id', COALESCE(sid, '00000000-0000-4000-9000-000000000020'::UUID),
        'grant_id', gid,
        'capability', p_capability,
        'read_only', ro
      ));
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_direct_operation_view(p_operation_id UUID)
    RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT jsonb_strip_nulls(jsonb_build_object(
        'operation_id', op.id, 'operation_type', op.operation_type, 'status', op.status,
        'payload', op.normalized_payload, 'risk_level', op.risk_level, 'risk_reasons', op.risk_reasons,
        'entity_table', op.entity_table, 'entity_id', op.entity_id,
        'recorded_at', op.committed_at, 'voided_at', op.voided_at, 'void_reason', op.void_reason, 'result', op.result
      ))
      FROM private.mcp_operations AS op WHERE op.id = p_operation_id;
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_direct_operation_open(
      p_context JSONB, p_operation_type TEXT, p_capability TEXT, p_idempotency_key TEXT,
      p_normalized_payload JSONB, p_risk JSONB
    ) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
    DECLARE
      uid UUID := (p_context ->> 'user_id')::UUID;
      cid UUID := (p_context ->> 'client_id')::UUID;
      phash TEXT := encode(pg_catalog.sha256(convert_to(p_normalized_payload::TEXT, 'UTF8')), 'hex');
      opid UUID;
      existing private.mcp_operations%ROWTYPE;
    BEGIN
      UPDATE private.mcp_operations SET status = 'expired'
      WHERE user_id = uid AND client_id = cid AND operation_type = p_operation_type
        AND idempotency_key = p_idempotency_key AND status IN ('awaiting_approval', 'approved', 'failed');

      INSERT INTO private.mcp_operations(
        user_id, client_id, session_id, grant_id, operation_type, capability,
        idempotency_key, normalized_payload, payload_hash, risk_level, risk_reasons, approval_mode
      ) VALUES (
        uid, cid, (p_context ->> 'session_id')::UUID, (p_context ->> 'grant_id')::UUID,
        p_operation_type, p_capability, p_idempotency_key, p_normalized_payload, phash,
        (p_risk ->> 'level')::SMALLINT, COALESCE(p_risk -> 'reasons', '[]'::JSONB), 'direct'
      )
      ON CONFLICT (user_id, client_id, operation_type, idempotency_key) WHERE status <> 'expired' DO NOTHING
      RETURNING id INTO opid;

      IF opid IS NOT NULL THEN
        RETURN private.mcp_ok(jsonb_build_object('operation_id', opid, 'payload_hash', phash, 'idempotent_replay', false));
      END IF;

      SELECT op.* INTO existing FROM private.mcp_operations AS op
      WHERE op.user_id = uid AND op.client_id = cid AND op.operation_type = p_operation_type
        AND op.idempotency_key = p_idempotency_key AND op.status <> 'expired' FOR UPDATE;

      IF existing.payload_hash <> phash THEN
        RETURN private.mcp_error('idempotency_conflict', 'The idempotency key belongs to another payload.');
      END IF;
      RETURN private.mcp_ok(jsonb_build_object('operation_id', existing.id, 'payload_hash', phash, 'idempotent_replay', true, 'view', private.mcp_direct_operation_view(existing.id)));
    END; $$;

    CREATE OR REPLACE FUNCTION private.mcp_direct_operation_commit(
      p_operation_id UUID, p_entity_table TEXT, p_entity_id UUID, p_result JSONB
    ) RETURNS VOID LANGUAGE SQL VOLATILE SECURITY DEFINER SET search_path = '' AS $$
      UPDATE private.mcp_operations SET
        status = 'committed', committed_at = clock_timestamp(), entity_table = p_entity_table,
        entity_id = p_entity_id, result = p_result, failure_code = NULL
      WHERE id = p_operation_id;
    $$;

    CREATE OR REPLACE FUNCTION private.mcp_direct_operation_fail(p_operation_id UUID, p_failure_code TEXT)
    RETURNS VOID LANGUAGE SQL VOLATILE SECURITY DEFINER SET search_path = '' AS $$
      UPDATE private.mcp_operations SET status = 'failed', failure_code = p_failure_code WHERE id = p_operation_id;
    $$;
  `)

  // Capacidad que en producción crea 20261123120000_mcp_social_publishing.
  await db.exec(`
    INSERT INTO private.mcp_capabilities(capability, description, granted_by_default)
    VALUES ('social.publish.write', 'Publicar en redes vía Zernio.', true)
    ON CONFLICT (capability) DO NOTHING;
  `)

  await applyBoardBaseline(db)
  await applyDirectOperationFunctions(db)

  for (const name of [...ZERNIO_BASE_MIGRATIONS, ...SOCIAL_MIGRATIONS, ...EDITORIAL_MIGRATIONS]) {
    if (name === until) break
    try {
      await db.exec(readFileSync(join(migrationsDir, name), "utf8"))
    } catch (error) {
      error.message = `${name}: ${error.message}`
      throw error
    }
  }

  await db.exec(`
    INSERT INTO public.sistema_users(id, email, nombre, role, is_active, is_authorized, deleted_at) VALUES
      ('${IDS.admin}', 'admin@quepia.test', 'Admin', 'admin', true, true, NULL),
      ('${IDS.admin2}', 'admin2@quepia.test', 'Admin 2', 'admin', true, true, NULL),
      ('${IDS.member}', 'member@quepia.test', 'Integrante', 'member', true, true, NULL),
      ('${IDS.revoked}', 'revoked@quepia.test', 'Revocado', 'admin', false, true, NULL),
      ('${IDS.unauthorized}', 'pending@quepia.test', 'Pendiente', 'admin', true, false, NULL);

    INSERT INTO auth.oauth_clients(id, name) VALUES
      ('${OAUTH_CLIENT_ID}', 'Client Primary'),
      ('${OAUTH_CLIENT_2_ID}', 'Client Secondary');

    INSERT INTO private.mcp_client_policies(client_id, enabled) VALUES
      ('${OAUTH_CLIENT_ID}', true),
      ('${OAUTH_CLIENT_2_ID}', true)
    ON CONFLICT (client_id) DO NOTHING;
  `)

  return db
}

export async function grantMcpCapabilities(db, {
  userId = IDS.admin,
  clientId = OAUTH_CLIENT_ID,
  capabilities = ["tasks.read", "tasks.write", "tasks.structure.write", "tasks.notify", "social.analytics.read"],
} = {}) {
  for (const cap of capabilities) {
    await db.query(
      "INSERT INTO private.mcp_client_capabilities(client_id, capability) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [clientId, cap],
    )
  }
  const grantRes = await db.query(
    `INSERT INTO private.mcp_access_grants(user_id, client_id) VALUES ($1, $2) RETURNING id`,
    [userId, clientId],
  )
  const grantId = grantRes.rows[0].id
  for (const cap of capabilities) {
    await db.query(
      "INSERT INTO private.mcp_access_grant_capabilities(grant_id, capability) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [grantId, cap],
    )
  }
  return grantId
}

export async function mcpRpc(db, fn, arg = {}, {
  userId = IDS.admin,
  clientId = OAUTH_CLIENT_ID,
  sessionId = SESSION_ID,
  role = "mcp_authenticated",
} = {}) {
  const claims = JSON.stringify({
    sub: userId,
    client_id: clientId,
    session_id: sessionId,
    role,
    aal: "aal1",
  })
  await db.query("SELECT set_config('request.jwt.claims', $1, false)", [claims])
  await db.exec(`SET ROLE ${role}`)
  try {
    const res = await db.query(`SELECT public.${fn}($1::JSONB) AS r`, [JSON.stringify(arg)])
    return res.rows[0].r
  } finally {
    await db.exec("RESET ROLE")
    await db.query("SELECT set_config('request.jwt.claims', '', false)")
  }
}
