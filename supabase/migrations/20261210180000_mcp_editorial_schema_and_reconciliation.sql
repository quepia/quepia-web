-- Editorial MCP expansion (Part 1): project timezone, card planned publish date,
-- per-account/platform publication target verification, editorial alerts,
-- append-only Kanban change log, atomic task undo, and unified webhook/polling
-- publication reconciliation.

SET lock_timeout = '5s';
SET statement_timeout = '120s';

DO $preflight$
BEGIN
  IF to_regclass('public.sistema_projects') IS NULL
    OR to_regclass('public.sistema_tasks') IS NULL
    OR to_regclass('public.sistema_columns') IS NULL
    OR to_regclass('public.sistema_assets') IS NULL
    OR to_regclass('public.sistema_asset_versions') IS NULL
    OR to_regclass('public.sistema_zernio_profiles') IS NULL
    OR to_regclass('public.sistema_zernio_accounts') IS NULL
    OR to_regclass('public.sistema_zernio_publications') IS NULL
    OR to_regclass('public.sistema_social_posts') IS NULL
    OR to_regclass('public.sistema_social_project_accounts') IS NULL
    OR to_regclass('private.mcp_operations') IS NULL
    OR to_regclass('private.mcp_operation_undo') IS NULL
    OR to_regclass('private.mcp_config') IS NULL
    OR to_regprocedure('private.mcp_authorize(text,text,text,boolean)') IS NULL
    OR to_regprocedure('private.social_is_global_admin(uuid)') IS NULL
    OR to_regprocedure('public.sistema_can_access_project(uuid,uuid)') IS NULL
    OR to_regprocedure('public.sistema_can_write_project(uuid,uuid)') IS NULL
  THEN
    RAISE EXCEPTION
      'Editorial MCP prerequisites are missing; apply base sistema, MCP, and social migrations first';
  END IF;
END
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. Project timezone & editorial planned publish instant (NO deadline backfill)
-- ---------------------------------------------------------------------------

ALTER TABLE public.sistema_projects
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'America/Argentina/Cordoba';

CREATE OR REPLACE FUNCTION private.validate_project_timezone()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $validate_project_timezone$
BEGIN
  IF NEW.timezone IS NULL OR BTRIM(NEW.timezone) = '' THEN
    NEW.timezone := 'America/Argentina/Cordoba';
  ELSE
    NEW.timezone := BTRIM(NEW.timezone);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_timezone_names AS tz
    WHERE tz.name = NEW.timezone
  ) THEN
    RAISE EXCEPTION 'Zona horaria no válida: %', NEW.timezone
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END
$validate_project_timezone$;

REVOKE EXECUTE ON FUNCTION private.validate_project_timezone()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_sistema_projects_validate_timezone
  ON public.sistema_projects;
CREATE TRIGGER trg_sistema_projects_validate_timezone
  BEFORE INSERT OR UPDATE OF timezone
  ON public.sistema_projects
  FOR EACH ROW
  EXECUTE FUNCTION private.validate_project_timezone();

-- Intentionally left NULL for all existing cards: internal `deadline` must never
-- be converted into a publication date during migration.
ALTER TABLE public.sistema_tasks
  ADD COLUMN IF NOT EXISTS planned_publish_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sistema_tasks_planned_publish
  ON public.sistema_tasks(project_id, planned_publish_at)
  WHERE planned_publish_at IS NOT NULL;

ALTER TABLE public.sistema_zernio_publications
  ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provider_event_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_error TEXT,
  ADD COLUMN IF NOT EXISTS last_observation_source TEXT;

-- ---------------------------------------------------------------------------
-- 2. Signed preview HMAC secret & pure Postgres temporal/scope/hash helpers
-- ---------------------------------------------------------------------------

INSERT INTO private.mcp_config(key, value, description)
VALUES (
  'batch_preview_hmac_secret',
  to_jsonb(
    encode(
      pg_catalog.sha256(
        convert_to(
          gen_random_uuid()::TEXT || ':' || clock_timestamp()::TEXT || ':' || random()::TEXT,
          'UTF8'
        )
      ),
      'hex'
    )
  ),
  'Secreto interno HMAC-SHA256 para firmar tokens de vista previa del tablero sin escritura.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION private.mcp_hmac_sha256(
  p_secret TEXT,
  p_message TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $mcp_hmac_sha256$
DECLARE
  key_bytes BYTEA := convert_to(COALESCE(p_secret, ''), 'UTF8');
  zero_block BYTEA := decode(repeat('00', 64), 'hex');
  padded_key BYTEA;
  ipad BYTEA := decode(repeat('00', 64), 'hex');
  opad BYTEA := decode(repeat('00', 64), 'hex');
  idx INTEGER;
  key_byte INTEGER;
BEGIN
  IF octet_length(key_bytes) > 64 THEN
    key_bytes := pg_catalog.sha256(key_bytes);
  END IF;

  IF octet_length(key_bytes) < 64 THEN
    padded_key := key_bytes || substring(zero_block FROM 1 FOR (64 - octet_length(key_bytes)));
  ELSE
    padded_key := key_bytes;
  END IF;

  FOR idx IN 0..63 LOOP
    key_byte := get_byte(padded_key, idx);
    ipad := set_byte(ipad, idx, key_byte # 54);
    opad := set_byte(opad, idx, key_byte # 92);
  END LOOP;

  RETURN encode(
    pg_catalog.sha256(
      opad || pg_catalog.sha256(ipad || convert_to(COALESCE(p_message, ''), 'UTF8'))
    ),
    'hex'
  );
END
$mcp_hmac_sha256$;

CREATE OR REPLACE FUNCTION private.editorial_effective_timezone(p_tz TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_effective_timezone$
  SELECT COALESCE(
    (
      SELECT tz.name
      FROM pg_catalog.pg_timezone_names AS tz
      WHERE tz.name = NULLIF(BTRIM(p_tz), '')
      LIMIT 1
    ),
    'America/Argentina/Cordoba'
  );
$editorial_effective_timezone$;

CREATE OR REPLACE FUNCTION private.editorial_format_local(
  p_ts TIMESTAMPTZ,
  p_tz TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_format_local$
DECLARE
  tz_name TEXT;
  offset_seconds INTEGER;
  sign_char TEXT;
  abs_seconds INTEGER;
  off_hours INTEGER;
  off_minutes INTEGER;
BEGIN
  IF p_ts IS NULL THEN
    RETURN NULL;
  END IF;

  tz_name := private.editorial_effective_timezone(p_tz);
  offset_seconds := EXTRACT(
    EPOCH FROM ((p_ts AT TIME ZONE tz_name) - (p_ts AT TIME ZONE 'UTC'))
  )::INTEGER;
  sign_char := CASE WHEN offset_seconds < 0 THEN '-' ELSE '+' END;
  abs_seconds := ABS(offset_seconds);
  off_hours := abs_seconds / 3600;
  off_minutes := (abs_seconds % 3600) / 60;

  RETURN to_char(p_ts AT TIME ZONE tz_name, 'YYYY-MM-DD"T"HH24:MI:SS')
    || sign_char
    || lpad(off_hours::TEXT, 2, '0')
    || ':'
    || lpad(off_minutes::TEXT, 2, '0');
END
$editorial_format_local$;

CREATE OR REPLACE FUNCTION private.editorial_parse_instant(
  p_value JSONB,
  p_tz TEXT DEFAULT 'America/Argentina/Cordoba'
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_parse_instant$
DECLARE
  raw_value TEXT;
  tz_name TEXT;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'string' THEN
    RETURN NULL;
  END IF;

  raw_value := BTRIM(p_value #>> '{}');
  tz_name := private.editorial_effective_timezone(p_tz);

  IF raw_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN (raw_value::DATE + TIME '12:00:00') AT TIME ZONE tz_name;
  END IF;

  IF raw_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(\.[0-9]{1,6})?$' THEN
    RETURN (raw_value::TIMESTAMP) AT TIME ZONE tz_name;
  END IF;

  IF raw_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
    RETURN raw_value::TIMESTAMPTZ;
  END IF;

  RETURN NULL;
EXCEPTION
  WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RETURN NULL;
END
$editorial_parse_instant$;

CREATE OR REPLACE FUNCTION private.editorial_account_belongs_to_project(
  p_project_id UUID,
  p_account_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_account_belongs_to_project$
DECLARE
  project_row public.sistema_projects%ROWTYPE;
  account_row public.sistema_zernio_accounts%ROWTYPE;
BEGIN
  IF p_project_id IS NULL OR p_account_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT project.* INTO project_row
  FROM public.sistema_projects AS project
  WHERE project.id = p_project_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT account.* INTO account_row
  FROM public.sistema_zernio_accounts AS account
  WHERE account.id = p_account_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF project_row.client_id IS NOT NULL
    AND account_row.client_id IS NOT NULL
    AND project_row.client_id <> account_row.client_id
  THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.sistema_social_project_accounts AS link
    WHERE link.project_id = p_project_id
      AND link.account_id = p_account_id
      AND link.valid_to IS NULL
  ) THEN
    RETURN true;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.sistema_social_project_accounts AS link
    WHERE link.project_id = p_project_id
      AND link.account_id = p_account_id
      AND link.valid_to IS NOT NULL
  ) AND EXISTS (
    SELECT 1
    FROM public.sistema_zernio_profiles AS profile
    WHERE profile.id = account_row.integration_id
      AND profile.project_id = p_project_id
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END
$editorial_account_belongs_to_project$;

CREATE OR REPLACE FUNCTION private.mcp_task_state_hash(p_task public.sistema_tasks)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $mcp_task_state_hash$
  SELECT encode(
    pg_catalog.sha256(
      convert_to(
        jsonb_build_object(
          'id', p_task.id::TEXT,
          'project_id', p_task.project_id::TEXT,
          'column_id', p_task.column_id::TEXT,
          'orden', p_task.orden,
          'assignee_id', p_task.assignee_id::TEXT,
          'titulo', p_task.titulo,
          'priority', p_task.priority,
          'completed', COALESCE(p_task.completed, false),
          'deadline_utc', CASE
            WHEN p_task.deadline IS NULL THEN NULL
            ELSE to_char(p_task.deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          END,
          'planned_publish_utc', CASE
            WHEN p_task.planned_publish_at IS NULL THEN NULL
            ELSE to_char(p_task.planned_publish_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          END,
          'social_copy', p_task.social_copy,
          'updated_at_utc', CASE
            WHEN p_task.updated_at IS NULL THEN NULL
            ELSE to_char(p_task.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          END
        )::TEXT,
        'UTF8'
      )
    ),
    'hex'
  );
$mcp_task_state_hash$;

-- ---------------------------------------------------------------------------
-- 3. Server-only tables: targets, editorial events, Kanban change log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sistema_task_publication_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE RESTRICT,
  task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
  account_id UUID REFERENCES public.sistema_zernio_accounts(id) ON DELETE SET NULL,
  provider_account_id TEXT,
  platform TEXT NOT NULL CHECK (char_length(BTRIM(platform)) BETWEEN 1 AND 40),
  replication_mode TEXT NOT NULL DEFAULT 'zernio'
    CHECK (replication_mode IN ('zernio', 'external_manual', 'meta_native_crosspost')),
  publication_id UUID REFERENCES public.sistema_zernio_publications(id) ON DELETE SET NULL,
  social_post_id UUID REFERENCES public.sistema_social_posts(id) ON DELETE SET NULL,
  is_active_attempt BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'unscheduled'
    CHECK (status IN ('unscheduled', 'scheduled', 'published', 'failed', 'unverifiable')),
  raw_provider_status TEXT,
  unverifiable_reason TEXT,
  evidence_type TEXT NOT NULL DEFAULT 'none'
    CHECK (evidence_type IN (
      'none',
      'provider_webhook',
      'provider_sync',
      'provider_analytics_link',
      'explicit_link',
      'local_send_error'
    )),
  planned_publish_at TIMESTAMPTZ,
  scheduled_for TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  public_url TEXT,
  zernio_post_id TEXT,
  platform_post_id TEXT,
  error_code TEXT,
  error_message TEXT,
  provider_event_at TIMESTAMPTZ,
  last_verified_at TIMESTAMPTZ,
  last_sync_attempt_at TIMESTAMPTZ,
  last_sync_error TEXT,
  deleted_detected_at TIMESTAMPTZ,
  linked_by UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
  linked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_pub_targets_account_client_fkey
    FOREIGN KEY (account_id, client_id)
    REFERENCES public.sistema_zernio_accounts(id, client_id),
  CONSTRAINT task_pub_targets_published_evidence CHECK (
    status <> 'published'
    OR (
      evidence_type IN ('provider_webhook', 'provider_sync', 'provider_analytics_link', 'explicit_link')
      AND last_verified_at IS NOT NULL
      AND (
        NULLIF(BTRIM(platform_post_id), '') IS NOT NULL
        OR NULLIF(BTRIM(zernio_post_id), '') IS NOT NULL
        OR social_post_id IS NOT NULL
      )
      AND (
        evidence_type <> 'explicit_link'
        OR social_post_id IS NOT NULL
        OR publication_id IS NOT NULL
      )
    )
  ),
  CONSTRAINT task_pub_targets_scheduled_evidence CHECK (
    status <> 'scheduled'
    OR (
      NULLIF(BTRIM(zernio_post_id), '') IS NOT NULL
      AND scheduled_for IS NOT NULL
      AND evidence_type IN ('provider_webhook', 'provider_sync', 'explicit_link')
      AND last_verified_at IS NOT NULL
    )
  ),
  CONSTRAINT task_pub_targets_failed_evidence CHECK (
    status <> 'failed'
    OR (
      evidence_type IN ('provider_webhook', 'provider_sync', 'local_send_error')
      AND last_verified_at IS NOT NULL
      AND (
        NULLIF(BTRIM(error_message), '') IS NOT NULL
        OR NULLIF(BTRIM(error_code), '') IS NOT NULL
      )
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_task_pub_targets_pub_account
  ON public.sistema_task_publication_targets(
    publication_id,
    platform,
    COALESCE(provider_account_id, '')
  )
  WHERE publication_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_task_pub_targets_planned_slot
  ON public.sistema_task_publication_targets(
    task_id,
    platform,
    COALESCE(provider_account_id, '')
  )
  WHERE publication_id IS NULL AND is_active_attempt;

CREATE INDEX IF NOT EXISTS idx_task_pub_targets_task_active
  ON public.sistema_task_publication_targets(task_id, is_active_attempt, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_pub_targets_project_status
  ON public.sistema_task_publication_targets(project_id, status)
  WHERE is_active_attempt;
CREATE INDEX IF NOT EXISTS idx_task_pub_targets_zernio_post
  ON public.sistema_task_publication_targets(zernio_post_id)
  WHERE zernio_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_pub_targets_social_post
  ON public.sistema_task_publication_targets(social_post_id)
  WHERE social_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_pub_targets_scheduled
  ON public.sistema_task_publication_targets(scheduled_for)
  WHERE is_active_attempt AND scheduled_for IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sistema_editorial_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'publication_confirmed',
      'publication_failed',
      'schedule_changed',
      'upcoming_missing_requirements'
    )),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warning', 'error')),
  project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
  target_id UUID REFERENCES public.sistema_task_publication_targets(id) ON DELETE SET NULL,
  publication_id UUID REFERENCES public.sistema_zernio_publications(id) ON DELETE SET NULL,
  account_id UUID REFERENCES public.sistema_zernio_accounts(id) ON DELETE SET NULL,
  platform TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL
    CHECK (source IN (
      'provider_webhook',
      'provider_sync',
      'provider_analytics',
      'mcp',
      'web',
      'reconciliation',
      'trigger'
    )),
  actor_id UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_editorial_events_project_time
  ON public.sistema_editorial_events(project_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_editorial_events_task_time
  ON public.sistema_editorial_events(task_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_editorial_events_type_time
  ON public.sistema_editorial_events(event_type, occurred_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.sistema_kanban_change_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.sistema_tasks(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.sistema_users(id) ON DELETE SET NULL,
  actor_name TEXT,
  source TEXT NOT NULL CHECK (source IN ('mcp', 'web', 'system')),
  mcp_operation_id UUID,
  mcp_client_id UUID,
  before_state JSONB NOT NULL,
  after_state JSONB NOT NULL,
  changed_fields TEXT[] NOT NULL DEFAULT '{}',
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kanban_change_log_task_time
  ON public.sistema_kanban_change_log(task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kanban_change_log_project_time
  ON public.sistema_kanban_change_log(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kanban_change_log_operation
  ON public.sistema_kanban_change_log(mcp_operation_id)
  WHERE mcp_operation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.editorial_append_only_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $editorial_append_only_guard$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
    USING ERRCODE = '55000';
END
$editorial_append_only_guard$;

DROP TRIGGER IF EXISTS trg_kanban_change_log_append_only
  ON public.sistema_kanban_change_log;
CREATE TRIGGER trg_kanban_change_log_append_only
  BEFORE UPDATE OR DELETE
  ON public.sistema_kanban_change_log
  FOR EACH ROW
  EXECUTE FUNCTION private.editorial_append_only_guard();

DO $editorial_server_only$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'sistema_task_publication_targets',
    'sistema_editorial_events',
    'sistema_kanban_change_log'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM mcp_authenticated', table_name);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', table_name);
  END LOOP;
END
$editorial_server_only$;

-- ---------------------------------------------------------------------------
-- 4. Update MCP operation/undo constraints, snapshots, and atomic undo
-- ---------------------------------------------------------------------------

DO $update_mcp_op_checks$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_class AS rel ON rel.oid = con.conrelid
    JOIN pg_catalog.pg_namespace AS nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'private'
      AND rel.relname = 'mcp_operations'
      AND con.contype = 'c'
      AND con.conname IN (
        'mcp_operations_operation_type_allowed',
        'mcp_operations_entity_table_allowed'
      )
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE private.mcp_operations DROP CONSTRAINT %I',
      constraint_name
    );
  END LOOP;

  FOR constraint_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_class AS rel ON rel.oid = con.conrelid
    JOIN pg_catalog.pg_namespace AS nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'private'
      AND rel.relname = 'mcp_operation_undo'
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%entity_table%'
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE private.mcp_operation_undo DROP CONSTRAINT %I',
      constraint_name
    );
  END LOOP;
END
$update_mcp_op_checks$;

ALTER TABLE private.mcp_operations
  ADD CONSTRAINT mcp_operations_operation_type_allowed
    CHECK (
      operation_type IN (
        'accounting.create_expense',
        'accounting.create_income',
        'accounting.create_transfer',
        'tasks.create_task',
        'tasks.create_tasks_batch',
        'tasks.update_task',
        'tasks.apply_batch_update',
        'tasks.link_publication',
        'tasks.create_subtasks',
        'tasks.update_subtask',
        'tasks.set_dependencies',
        'tasks.add_links',
        'tasks.post_update',
        'tasks.create_column',
        'tasks.create_project'
      )
    ),
  ADD CONSTRAINT mcp_operations_entity_table_allowed
    CHECK (
      entity_table IS NULL
      OR entity_table IN (
        'accounting_expenses',
        'accounting_client_payments',
        'accounting_transfers',
        'sistema_tasks',
        'sistema_subtasks',
        'sistema_comments',
        'sistema_task_links',
        'sistema_task_dependencies',
        'sistema_columns',
        'sistema_projects',
        'sistema_task_publication_targets'
      )
    );

ALTER TABLE private.mcp_operation_undo
  ADD CONSTRAINT mcp_operation_undo_entity_table_allowed
    CHECK (
      entity_table IN (
        'sistema_tasks',
        'sistema_subtasks',
        'sistema_comments',
        'sistema_task_links',
        'sistema_task_dependencies',
        'sistema_columns',
        'sistema_projects',
        'sistema_notifications',
        'sistema_task_publication_targets'
      )
    );

CREATE OR REPLACE FUNCTION private.mcp_tasks_snapshot(p_task_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_snapshot$
  SELECT jsonb_build_object(
    'titulo', task.titulo,
    'descripcion', task.descripcion,
    'priority', task.priority,
    'deadline', task.deadline,
    'planned_publish_at', task.planned_publish_at,
    'labels', to_jsonb(task.labels),
    'assignee_id', task.assignee_id,
    'estimated_hours', task.estimated_hours,
    'column_id', task.column_id,
    'orden', task.orden,
    'completed', task.completed,
    'completed_at', task.completed_at,
    'social_copy', task.social_copy,
    'type_metadata', task.type_metadata,
    'updated_at', task.updated_at
  )
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
$mcp_tasks_snapshot$;

CREATE OR REPLACE FUNCTION private.editorial_target_snapshot(p_target_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_target_snapshot$
  SELECT jsonb_build_object(
    'task_id', target.task_id,
    'project_id', target.project_id,
    'client_id', target.client_id,
    'account_id', target.account_id,
    'provider_account_id', target.provider_account_id,
    'platform', target.platform,
    'replication_mode', target.replication_mode,
    'publication_id', target.publication_id,
    'social_post_id', target.social_post_id,
    'is_active_attempt', target.is_active_attempt,
    'status', target.status,
    'raw_provider_status', target.raw_provider_status,
    'unverifiable_reason', target.unverifiable_reason,
    'evidence_type', target.evidence_type,
    'planned_publish_at', target.planned_publish_at,
    'scheduled_for', target.scheduled_for,
    'published_at', target.published_at,
    'public_url', target.public_url,
    'zernio_post_id', target.zernio_post_id,
    'platform_post_id', target.platform_post_id,
    'error_code', target.error_code,
    'error_message', target.error_message,
    'provider_event_at', target.provider_event_at,
    'last_verified_at', target.last_verified_at,
    'deleted_detected_at', target.deleted_detected_at,
    'linked_by', target.linked_by,
    'linked_at', target.linked_at,
    'updated_at', target.updated_at
  )
  FROM public.sistema_task_publication_targets AS target
  WHERE target.id = p_target_id;
$editorial_target_snapshot$;

-- Two-phase atomic undo: locks and validates EVERY target row before touching
-- any row, so an undo_superseded/undo_blocked rejection never leaves partial
-- restorations behind.
-- La firma suma p_actor_id: se elimina la de dos argumentos para que no queden
-- dos sobrecargas (una llamada con dos argumentos sería ambigua).
DROP FUNCTION IF EXISTS private.mcp_tasks_undo_operation(UUID, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION private.mcp_tasks_undo_operation(
  p_operation_id UUID,
  p_committed_at TIMESTAMPTZ,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_undo_operation$
DECLARE
  undo_row private.mcp_operation_undo%ROWTYPE;
  task_row public.sistema_tasks%ROWTYPE;
  target_row public.sistema_task_publication_targets%ROWTYPE;
  col_project_id UUID;
  actor_name_value TEXT;
  before_json JSONB;
  after_json JSONB;
BEGIN
  -- Phase 1: lock and validate everything before writing anything.
  FOR undo_row IN
    SELECT undo.*
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
    ORDER BY undo.ordinal DESC
  LOOP
    IF undo_row.entity_table = 'sistema_tasks' THEN
      SELECT task.*
      INTO task_row
      FROM public.sistema_tasks AS task
      WHERE task.id = undo_row.entity_id
      FOR UPDATE;

      IF FOUND THEN
        IF p_actor_id IS NOT NULL
          AND NOT public.sistema_can_write_project(task_row.project_id, p_actor_id)
        THEN
          RETURN private.mcp_error(
            'forbidden',
            'You no longer have write permission on the project for this operation.',
            jsonb_build_object('task_id', undo_row.entity_id)
          );
        END IF;

        IF task_row.updated_at IS NOT NULL
          AND p_committed_at IS NOT NULL
          AND task_row.updated_at > p_committed_at
        THEN
          RETURN private.mcp_error(
            'undo_superseded',
            'The task changed after this operation, so nothing was undone.',
            jsonb_build_object('task_id', undo_row.entity_id)
          );
        END IF;
      END IF;
    ELSIF undo_row.entity_table = 'sistema_task_publication_targets' THEN
      SELECT target.*
      INTO target_row
      FROM public.sistema_task_publication_targets AS target
      WHERE target.id = undo_row.entity_id
      FOR UPDATE;

      IF FOUND THEN
        IF p_actor_id IS NOT NULL
          AND NOT public.sistema_can_write_project(target_row.project_id, p_actor_id)
        THEN
          RETURN private.mcp_error(
            'forbidden',
            'You no longer have write permission on the project for this link.',
            jsonb_build_object('target_id', undo_row.entity_id)
          );
        END IF;

        IF (
          target_row.provider_event_at IS NOT NULL
          AND p_committed_at IS NOT NULL
          AND target_row.provider_event_at > p_committed_at
        ) OR (
          target_row.last_verified_at IS NOT NULL
          AND p_committed_at IS NOT NULL
          AND target_row.last_verified_at > p_committed_at
          AND target_row.evidence_type IN ('provider_webhook', 'provider_sync', 'provider_analytics_link')
        ) THEN
          RETURN private.mcp_error(
            'undo_superseded',
            'Provider publication evidence changed after this link, so nothing was undone.',
            jsonb_build_object('target_id', undo_row.entity_id)
          );
        END IF;
      END IF;
    ELSIF undo_row.undo_action = 'delete_row' AND undo_row.entity_table = 'sistema_columns' THEN
      SELECT board_column.project_id
      INTO col_project_id
      FROM public.sistema_columns AS board_column
      WHERE board_column.id = undo_row.entity_id
      FOR UPDATE;

      IF FOUND THEN
        IF p_actor_id IS NOT NULL
          AND NOT public.sistema_can_write_project(col_project_id, p_actor_id)
        THEN
          RETURN private.mcp_error(
            'forbidden',
            'You no longer have write permission on the project.',
            jsonb_build_object('column_id', undo_row.entity_id)
          );
        END IF;

        IF EXISTS (
          SELECT 1
          FROM public.sistema_tasks AS task
          WHERE task.column_id = undo_row.entity_id
        ) THEN
          RETURN private.mcp_error(
            'undo_blocked',
            'The column now holds tasks, so it was not removed.',
            jsonb_build_object('column_id', undo_row.entity_id)
          );
        END IF;
      END IF;
    ELSIF undo_row.undo_action = 'delete_row' AND undo_row.entity_table = 'sistema_projects' THEN
      IF p_actor_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.sistema_projects WHERE id = undo_row.entity_id)
        AND NOT public.sistema_can_write_project(undo_row.entity_id, p_actor_id)
      THEN
        RETURN private.mcp_error(
          'forbidden',
          'You no longer have write permission on the project.',
          jsonb_build_object('project_id', undo_row.entity_id)
        );
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.sistema_tasks AS task
        WHERE task.project_id = undo_row.entity_id
      ) THEN
        RETURN private.mcp_error(
          'undo_blocked',
          'The project now holds tasks, so it was not removed.',
          jsonb_build_object('project_id', undo_row.entity_id)
        );
      END IF;
    ELSIF undo_row.entity_table NOT IN (
      'sistema_subtasks',
      'sistema_comments',
      'sistema_notifications',
      'sistema_task_links',
      'sistema_task_dependencies'
    ) THEN
      RETURN private.mcp_error(
        'operation_not_voidable',
        'The operation points at a table this undo does not know.'
      );
    END IF;
  END LOOP;

  IF p_actor_id IS NOT NULL THEN
    SELECT member.nombre INTO actor_name_value
    FROM public.sistema_users AS member
    WHERE member.id = p_actor_id;
  END IF;

  -- Phase 2: apply all undo steps atomically.
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.actor_user_id', COALESCE(p_actor_id::TEXT, ''), true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', p_operation_id::TEXT, true);

  FOR undo_row IN
    SELECT undo.*
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
    ORDER BY undo.ordinal DESC
  LOOP
    IF undo_row.undo_action = 'delete_row' THEN
      IF undo_row.entity_table = 'sistema_tasks' THEN
        DELETE FROM public.sistema_tasks AS task
        WHERE task.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_task_publication_targets' THEN
        DELETE FROM public.sistema_task_publication_targets AS target
        WHERE target.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_subtasks' THEN
        DELETE FROM public.sistema_subtasks AS subtask
        WHERE subtask.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_comments' THEN
        DELETE FROM public.sistema_comments AS comment
        WHERE comment.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_notifications' THEN
        DELETE FROM public.sistema_notifications AS notification
        WHERE notification.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_task_links' THEN
        DELETE FROM public.sistema_task_links AS link
        WHERE link.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_task_dependencies' THEN
        DELETE FROM public.sistema_task_dependencies AS dependency
        WHERE dependency.task_id = (undo_row.snapshot ->> 'task_id')::UUID
          AND dependency.depends_on_id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_columns' THEN
        DELETE FROM public.sistema_columns AS board_column
        WHERE board_column.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_projects' THEN
        DELETE FROM public.sistema_projects AS project
        WHERE project.id = undo_row.entity_id;
      END IF;
    ELSIF undo_row.undo_action = 'restore_row' THEN
      IF undo_row.entity_table = 'sistema_tasks' THEN
        SELECT task.*
        INTO task_row
        FROM public.sistema_tasks AS task
        WHERE task.id = undo_row.entity_id;

        IF NOT FOUND THEN
          CONTINUE;
        END IF;

        before_json := private.mcp_tasks_snapshot(undo_row.entity_id);

        UPDATE public.sistema_tasks AS task
        SET
          titulo = undo_row.snapshot ->> 'titulo',
          descripcion = undo_row.snapshot ->> 'descripcion',
          priority = undo_row.snapshot ->> 'priority',
          deadline = (undo_row.snapshot ->> 'deadline')::TIMESTAMPTZ,
          planned_publish_at = CASE
            WHEN undo_row.snapshot ? 'planned_publish_at' THEN
              (undo_row.snapshot ->> 'planned_publish_at')::TIMESTAMPTZ
            ELSE task.planned_publish_at
          END,
          labels = ARRAY(
            SELECT jsonb_array_elements_text(
              COALESCE(undo_row.snapshot -> 'labels', '[]'::JSONB)
            )
          ),
          assignee_id = (undo_row.snapshot ->> 'assignee_id')::UUID,
          estimated_hours = (undo_row.snapshot ->> 'estimated_hours')::NUMERIC,
          column_id = (undo_row.snapshot ->> 'column_id')::UUID,
          orden = (undo_row.snapshot ->> 'orden')::INTEGER,
          completed = (undo_row.snapshot ->> 'completed')::BOOLEAN,
          completed_at = (undo_row.snapshot ->> 'completed_at')::TIMESTAMPTZ,
          social_copy = undo_row.snapshot ->> 'social_copy',
          type_metadata = CASE
            WHEN undo_row.snapshot ? 'type_metadata' THEN undo_row.snapshot -> 'type_metadata'
            ELSE task.type_metadata
          END
        WHERE task.id = undo_row.entity_id;

        after_json := private.mcp_tasks_snapshot(undo_row.entity_id);

        INSERT INTO public.sistema_kanban_change_log(
          project_id,
          task_id,
          actor_id,
          actor_name,
          source,
          mcp_operation_id,
          before_state,
          after_state,
          changed_fields,
          reason
        )
        VALUES (
          task_row.project_id,
          undo_row.entity_id,
          p_actor_id,
          actor_name_value,
          'mcp',
          p_operation_id,
          before_json,
          after_json,
          ARRAY['void_restore'],
          'Operación MCP anulada'
        );
      ELSIF undo_row.entity_table = 'sistema_task_publication_targets' THEN
        UPDATE public.sistema_task_publication_targets AS target
        SET
          task_id = (undo_row.snapshot ->> 'task_id')::UUID,
          replication_mode = COALESCE(undo_row.snapshot ->> 'replication_mode', target.replication_mode),
          is_active_attempt = COALESCE((undo_row.snapshot ->> 'is_active_attempt')::BOOLEAN, target.is_active_attempt),
          planned_publish_at = (undo_row.snapshot ->> 'planned_publish_at')::TIMESTAMPTZ,
          social_post_id = CASE
            WHEN undo_row.snapshot ? 'social_post_id' THEN (undo_row.snapshot ->> 'social_post_id')::UUID
            ELSE target.social_post_id
          END,
          status = COALESCE(undo_row.snapshot ->> 'status', target.status),
          raw_provider_status = undo_row.snapshot ->> 'raw_provider_status',
          unverifiable_reason = undo_row.snapshot ->> 'unverifiable_reason',
          evidence_type = COALESCE(undo_row.snapshot ->> 'evidence_type', target.evidence_type),
          scheduled_for = (undo_row.snapshot ->> 'scheduled_for')::TIMESTAMPTZ,
          published_at = (undo_row.snapshot ->> 'published_at')::TIMESTAMPTZ,
          public_url = undo_row.snapshot ->> 'public_url',
          zernio_post_id = undo_row.snapshot ->> 'zernio_post_id',
          platform_post_id = undo_row.snapshot ->> 'platform_post_id',
          error_code = undo_row.snapshot ->> 'error_code',
          error_message = undo_row.snapshot ->> 'error_message',
          last_verified_at = (undo_row.snapshot ->> 'last_verified_at')::TIMESTAMPTZ,
          linked_by = (undo_row.snapshot ->> 'linked_by')::UUID,
          linked_at = (undo_row.snapshot ->> 'linked_at')::TIMESTAMPTZ,
          updated_at = now()
        WHERE target.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_subtasks' THEN
        UPDATE public.sistema_subtasks AS subtask
        SET
          titulo = undo_row.snapshot ->> 'titulo',
          completed = (undo_row.snapshot ->> 'completed')::BOOLEAN,
          assignee_id = (undo_row.snapshot ->> 'assignee_id')::UUID,
          orden = (undo_row.snapshot ->> 'orden')::INTEGER
        WHERE subtask.id = undo_row.entity_id;
      END IF;
    ELSE
      IF undo_row.entity_table = 'sistema_task_dependencies' THEN
        INSERT INTO public.sistema_task_dependencies(task_id, depends_on_id)
        VALUES (
          (undo_row.snapshot ->> 'task_id')::UUID,
          (undo_row.snapshot ->> 'depends_on_id')::UUID
        )
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END LOOP;

  RETURN private.mcp_ok(jsonb_build_object('undone', true));
END
$mcp_tasks_undo_operation$;

CREATE OR REPLACE FUNCTION private.mcp_void_direct_operation(
  p_user_id UUID,
  p_operation_id UUID,
  p_reason TEXT,
  p_client_id UUID,
  p_session_id UUID,
  p_source TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_void_direct_operation$
DECLARE
  operation_row private.mcp_operations%ROWTYPE;
  deleted_count INTEGER := 0;
  undo_result JSONB;
BEGIN
  SELECT operation.*
  INTO operation_row
  FROM private.mcp_operations AS operation
  WHERE operation.id = p_operation_id
    AND operation.user_id = p_user_id
    AND operation.approval_mode = 'direct'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error(
      'operation_not_found',
      'No direct operation matches that identifier.'
    );
  END IF;

  IF operation_row.status = 'voided' THEN
    RETURN private.mcp_ok(
      private.mcp_direct_operation_view(operation_row.id)
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  IF operation_row.status <> 'committed' OR operation_row.entity_id IS NULL THEN
    RETURN private.mcp_error(
      'operation_not_voidable',
      'Only a recorded operation can be voided.',
      jsonb_build_object('status', operation_row.status)
    );
  END IF;

  BEGIN
    IF operation_row.operation_type LIKE 'tasks.%' THEN
      PERFORM pg_catalog.set_config('quepia.actor_user_id', p_user_id::TEXT, true);
      PERFORM pg_catalog.set_config('quepia.change_source', COALESCE(NULLIF(p_source, ''), 'mcp'), true);
      PERFORM pg_catalog.set_config('quepia.mcp_operation_id', operation_row.id::TEXT, true);

      undo_result := private.mcp_tasks_undo_operation(
        operation_row.id,
        operation_row.committed_at,
        p_user_id
      );
      IF NOT COALESCE((undo_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN undo_result;
      END IF;
    ELSIF operation_row.entity_table = 'accounting_expenses' THEN
      DELETE FROM public.accounting_expenses AS expense
      WHERE expense.id = operation_row.entity_id;
      GET DIAGNOSTICS deleted_count = ROW_COUNT;
    ELSIF operation_row.entity_table = 'accounting_client_payments' THEN
      DELETE FROM public.accounting_client_payments AS payment
      WHERE payment.id = operation_row.entity_id;
      GET DIAGNOSTICS deleted_count = ROW_COUNT;
    ELSIF operation_row.entity_table = 'accounting_transfers' THEN
      DELETE FROM public.accounting_transfers AS transfer
      WHERE transfer.id = operation_row.entity_id;
      GET DIAGNOSTICS deleted_count = ROW_COUNT;
    ELSE
      RETURN private.mcp_error(
        'operation_not_voidable',
        'The operation does not point at a known table.'
      );
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_audit_event(
        operation_row.operation_type || '.void_failed',
        'mcp_void_direct_operation',
        'failed',
        p_user_id,
        p_client_id,
        p_session_id,
        operation_row.id,
        operation_row.capability,
        jsonb_build_object('sqlstate', SQLSTATE, 'source', p_source)
      );
      RETURN private.mcp_error(
        'void_failed',
        'The recorded rows could not be undone.'
      );
  END;

  UPDATE private.mcp_operations
  SET
    status = 'voided',
    voided_at = clock_timestamp(),
    voided_by = p_user_id,
    void_reason = p_reason
  WHERE id = operation_row.id;

  PERFORM private.mcp_audit_event(
    operation_row.operation_type || '.voided',
    'mcp_void_direct_operation',
    'success',
    p_user_id,
    p_client_id,
    p_session_id,
    operation_row.id,
    operation_row.capability,
    jsonb_build_object(
      'entity_table', operation_row.entity_table,
      'entity_id', operation_row.entity_id,
      'rows_removed', deleted_count,
      'source', p_source
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_row.id)
    || jsonb_build_object('idempotent_replay', false)
  );
END
$mcp_void_direct_operation$;

-- ---------------------------------------------------------------------------
-- 5. Target observation engine, monotonic state machine & alert deduplication
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.editorial_target_status_rank(p_status TEXT)
RETURNS SMALLINT
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_target_status_rank$
  SELECT CASE p_status
    WHEN 'unscheduled' THEN 10
    WHEN 'unverifiable' THEN 20
    WHEN 'scheduled' THEN 30
    WHEN 'failed' THEN 40
    WHEN 'published' THEN 50
    ELSE 0
  END::SMALLINT;
$editorial_target_status_rank$;

CREATE OR REPLACE FUNCTION private.editorial_emit_event(
  p_event_type TEXT,
  p_severity TEXT,
  p_project_id UUID,
  p_task_id UUID,
  p_target_id UUID,
  p_publication_id UUID,
  p_account_id UUID,
  p_platform TEXT,
  p_dedupe_key TEXT,
  p_source TEXT,
  p_actor_id UUID,
  p_summary TEXT,
  p_payload JSONB DEFAULT '{}'::JSONB,
  p_occurred_at TIMESTAMPTZ DEFAULT now()
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $editorial_emit_event$
BEGIN
  IF NULLIF(BTRIM(p_dedupe_key), '') IS NULL OR p_project_id IS NULL OR p_task_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.sistema_editorial_events(
    event_type,
    severity,
    project_id,
    task_id,
    target_id,
    publication_id,
    account_id,
    platform,
    dedupe_key,
    source,
    actor_id,
    summary,
    payload,
    occurred_at
  )
  VALUES (
    p_event_type,
    COALESCE(NULLIF(p_severity, ''), 'info'),
    p_project_id,
    p_task_id,
    p_target_id,
    p_publication_id,
    p_account_id,
    p_platform,
    p_dedupe_key,
    p_source,
    p_actor_id,
    left(COALESCE(NULLIF(BTRIM(p_summary), ''), p_event_type), 500),
    COALESCE(p_payload, '{}'::JSONB),
    COALESCE(p_occurred_at, now())
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
END
$editorial_emit_event$;

CREATE OR REPLACE FUNCTION private.editorial_upsert_target_observation(
  p_project_id UUID,
  p_task_id UUID,
  p_publication_id UUID,
  p_social_post_id UUID,
  p_account_id UUID,
  p_provider_account_id TEXT,
  p_platform TEXT,
  p_status TEXT,
  p_raw_provider_status TEXT,
  p_unverifiable_reason TEXT,
  p_evidence_type TEXT,
  p_scheduled_for TIMESTAMPTZ,
  p_published_at TIMESTAMPTZ,
  p_public_url TEXT,
  p_zernio_post_id TEXT,
  p_platform_post_id TEXT,
  p_error_code TEXT,
  p_error_message TEXT,
  p_provider_event_at TIMESTAMPTZ,
  p_verified_at TIMESTAMPTZ,
  p_deleted_detected_at TIMESTAMPTZ DEFAULT NULL,
  p_source TEXT DEFAULT 'provider_sync',
  p_emit_alerts BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $editorial_upsert_target_observation$
DECLARE
  project_client_id UUID;
  account_row public.sistema_zernio_accounts%ROWTYPE;
  resolved_account_id UUID := p_account_id;
  resolved_provider_account_id TEXT := NULLIF(BTRIM(p_provider_account_id), '');
  resolved_platform TEXT := lower(COALESCE(NULLIF(BTRIM(p_platform), ''), 'desconocido'));
  existing_target public.sistema_task_publication_targets%ROWTYPE;
  target_id_value UUID;
  target_status TEXT := p_status;
  target_evidence TEXT := COALESCE(NULLIF(p_evidence_type, ''), 'none');
  target_reason TEXT := NULLIF(BTRIM(p_unverifiable_reason), '');
  target_error_code TEXT := NULLIF(BTRIM(p_error_code), '');
  target_error_message TEXT := NULLIF(BTRIM(p_error_message), '');
  target_verified_at TIMESTAMPTZ := p_verified_at;
  target_zernio_post_id TEXT := NULLIF(BTRIM(p_zernio_post_id), '');
  target_platform_post_id TEXT := NULLIF(BTRIM(p_platform_post_id), '');
  target_public_url TEXT := NULLIF(BTRIM(p_public_url), '');
  old_status TEXT;
  old_scheduled_for TIMESTAMPTZ;
  old_rank SMALLINT;
  new_rank SMALLINT;
  is_new_retry_post BOOLEAN := false;
  apply_transition BOOLEAN := true;
  event_source TEXT;
  alert_account_label TEXT;
BEGIN
  IF p_project_id IS NULL OR p_task_id IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'missing_task_or_project');
  END IF;

  SELECT project.client_id INTO project_client_id
  FROM public.sistema_projects AS project
  WHERE project.id = p_project_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'project_not_found');
  END IF;

  IF resolved_account_id IS NOT NULL THEN
    SELECT account.* INTO account_row
    FROM public.sistema_zernio_accounts AS account
    WHERE account.id = resolved_account_id;
  ELSIF resolved_provider_account_id IS NOT NULL THEN
    SELECT account.* INTO account_row
    FROM public.sistema_zernio_accounts AS account
    WHERE account.zernio_account_id = resolved_provider_account_id;
  END IF;

  IF account_row.id IS NOT NULL THEN
    IF private.editorial_account_belongs_to_project(p_project_id, account_row.id)
      AND (
        project_client_id IS NULL
        OR account_row.client_id IS NULL
        OR project_client_id = account_row.client_id
      )
    THEN
      resolved_account_id := account_row.id;
      resolved_provider_account_id := COALESCE(resolved_provider_account_id, account_row.zernio_account_id);
      IF resolved_platform = 'desconocido' THEN
        resolved_platform := lower(account_row.platform);
      END IF;
    ELSE
      resolved_account_id := NULL;
    END IF;
  END IF;

  -- Enforce strict evidence invariants BEFORE touching the table.
  IF target_status = 'published' THEN
    IF target_evidence NOT IN ('provider_webhook', 'provider_sync', 'provider_analytics_link', 'explicit_link')
      OR (target_platform_post_id IS NULL AND target_zernio_post_id IS NULL AND p_social_post_id IS NULL)
      OR (target_evidence = 'explicit_link' AND p_social_post_id IS NULL AND p_publication_id IS NULL)
    THEN
      target_status := 'unverifiable';
      target_evidence := 'none';
      target_reason := COALESCE(target_reason, 'missing_published_provider_evidence');
    ELSE
      target_verified_at := COALESCE(target_verified_at, now());
    END IF;
  ELSIF target_status = 'scheduled' THEN
    IF target_zernio_post_id IS NULL
      OR p_scheduled_for IS NULL
      OR target_evidence NOT IN ('provider_webhook', 'provider_sync', 'explicit_link')
    THEN
      target_status := 'unverifiable';
      target_evidence := 'none';
      target_reason := COALESCE(target_reason, 'missing_provider_schedule_confirmation');
    ELSE
      target_verified_at := COALESCE(target_verified_at, now());
    END IF;
  ELSIF target_status = 'failed' THEN
    IF target_evidence NOT IN ('provider_webhook', 'provider_sync', 'local_send_error') THEN
      target_status := 'unverifiable';
      target_evidence := 'none';
      target_reason := COALESCE(target_reason, 'missing_failure_evidence');
    ELSE
      IF target_error_message IS NULL AND target_error_code IS NULL THEN
        target_error_message := 'Fallo informado por el proveedor sin detalle';
        target_error_code := 'provider_failed_no_message';
      END IF;
      target_verified_at := COALESCE(target_verified_at, now());
    END IF;
  END IF;

  -- Locate existing target row (by publication+platform+account first).
  IF p_publication_id IS NOT NULL THEN
    SELECT target.* INTO existing_target
    FROM public.sistema_task_publication_targets AS target
    WHERE target.publication_id = p_publication_id
      AND target.platform = resolved_platform
      AND COALESCE(target.provider_account_id, '') = COALESCE(resolved_provider_account_id, '')
    FOR UPDATE;

    -- Promote an unscheduled planned slot for this task/platform/account if present.
    IF NOT FOUND AND resolved_provider_account_id IS NOT NULL THEN
      SELECT target.* INTO existing_target
      FROM public.sistema_task_publication_targets AS target
      WHERE target.task_id = p_task_id
        AND target.publication_id IS NULL
        AND target.is_active_attempt
        AND target.platform = resolved_platform
        AND COALESCE(target.provider_account_id, '') = COALESCE(resolved_provider_account_id, '')
      FOR UPDATE;
    END IF;
  ELSE
    SELECT target.* INTO existing_target
    FROM public.sistema_task_publication_targets AS target
    WHERE target.task_id = p_task_id
      AND target.publication_id IS NULL
      AND target.is_active_attempt
      AND target.platform = resolved_platform
      AND COALESCE(target.provider_account_id, '') = COALESCE(resolved_provider_account_id, '')
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    -- Retire prior non-published attempts for the same card+account+platform
    -- when a new real attempt is registered (never retiring a confirmed publish).
    IF p_publication_id IS NOT NULL
      AND resolved_provider_account_id IS NOT NULL
      AND target_status <> 'unscheduled'
    THEN
      UPDATE public.sistema_task_publication_targets AS prior
      SET is_active_attempt = false, updated_at = now()
      WHERE prior.task_id = p_task_id
        AND prior.platform = resolved_platform
        AND COALESCE(prior.provider_account_id, '') = resolved_provider_account_id
        AND prior.is_active_attempt
        AND prior.status IN ('unscheduled', 'unverifiable', 'scheduled', 'failed')
        AND prior.publication_id IS DISTINCT FROM p_publication_id;
    END IF;

    INSERT INTO public.sistema_task_publication_targets(
      project_id,
      client_id,
      task_id,
      account_id,
      provider_account_id,
      platform,
      replication_mode,
      publication_id,
      social_post_id,
      is_active_attempt,
      status,
      raw_provider_status,
      unverifiable_reason,
      evidence_type,
      scheduled_for,
      published_at,
      public_url,
      zernio_post_id,
      platform_post_id,
      error_code,
      error_message,
      provider_event_at,
      last_verified_at,
      last_sync_attempt_at,
      last_sync_error,
      deleted_detected_at
    )
    VALUES (
      p_project_id,
      CASE WHEN resolved_account_id IS NOT NULL THEN account_row.client_id ELSE project_client_id END,
      p_task_id,
      resolved_account_id,
      resolved_provider_account_id,
      resolved_platform,
      'zernio',
      p_publication_id,
      p_social_post_id,
      true,
      target_status,
      NULLIF(BTRIM(p_raw_provider_status), ''),
      CASE WHEN target_status = 'unverifiable' THEN target_reason ELSE NULL END,
      target_evidence,
      p_scheduled_for,
      p_published_at,
      target_public_url,
      target_zernio_post_id,
      target_platform_post_id,
      CASE WHEN target_status = 'failed' THEN target_error_code ELSE NULL END,
      CASE WHEN target_status = 'failed' THEN target_error_message ELSE NULL END,
      p_provider_event_at,
      target_verified_at,
      now(),
      NULL,
      p_deleted_detected_at
    )
    RETURNING id INTO target_id_value;

    old_status := NULL;
    old_scheduled_for := NULL;
  ELSE
    target_id_value := existing_target.id;
    old_status := existing_target.status;
    old_scheduled_for := existing_target.scheduled_for;
    old_rank := private.editorial_target_status_rank(existing_target.status);
    new_rank := private.editorial_target_status_rank(target_status);
    is_new_retry_post := (
      existing_target.status <> 'published'
      AND target_zernio_post_id IS NOT NULL
      AND existing_target.zernio_post_id IS NOT NULL
      AND target_zernio_post_id <> existing_target.zernio_post_id
    );

    -- Monotonic protection against out-of-order / stale events (while permitting
    -- genuine retry attempts that mint a new Zernio post ID):
    IF existing_target.status = 'published' AND target_status <> 'published' THEN
      apply_transition := false;
    ELSIF is_new_retry_post THEN
      apply_transition := true;
    ELSIF p_provider_event_at IS NOT NULL
      AND existing_target.provider_event_at IS NOT NULL
      AND p_provider_event_at < existing_target.provider_event_at
    THEN
      apply_transition := false;
    ELSIF p_provider_event_at IS NOT NULL
      AND existing_target.provider_event_at IS NOT NULL
      AND p_provider_event_at = existing_target.provider_event_at
      AND new_rank < old_rank
    THEN
      apply_transition := false;
    ELSIF p_provider_event_at IS NULL
      AND existing_target.provider_event_at IS NOT NULL
      AND existing_target.status IN ('published', 'failed')
      AND new_rank < old_rank
    THEN
      apply_transition := false;
    END IF;

    IF NOT apply_transition THEN
      -- Even when state does not regress, enrich missing metadata safely.
      UPDATE public.sistema_task_publication_targets AS target
      SET
        account_id = COALESCE(target.account_id, resolved_account_id),
        social_post_id = COALESCE(target.social_post_id, p_social_post_id),
        zernio_post_id = COALESCE(target.zernio_post_id, target_zernio_post_id),
        platform_post_id = COALESCE(target.platform_post_id, target_platform_post_id),
        public_url = COALESCE(target.public_url, target_public_url),
        published_at = COALESCE(target.published_at, p_published_at),
        deleted_detected_at = COALESCE(target.deleted_detected_at, p_deleted_detected_at),
        last_sync_attempt_at = now(),
        updated_at = now()
      WHERE target.id = existing_target.id;

      RETURN jsonb_build_object(
        'applied', false,
        'reason', 'stale_or_non_regressing_state',
        'target_id', existing_target.id,
        'status', existing_target.status
      );
    END IF;

    -- Retire any older non-published attempt if promoting an unlinked slot.
    IF existing_target.publication_id IS NULL
      AND p_publication_id IS NOT NULL
      AND resolved_provider_account_id IS NOT NULL
    THEN
      UPDATE public.sistema_task_publication_targets AS prior
      SET is_active_attempt = false, updated_at = now()
      WHERE prior.task_id = p_task_id
        AND prior.id <> existing_target.id
        AND prior.platform = resolved_platform
        AND COALESCE(prior.provider_account_id, '') = resolved_provider_account_id
        AND prior.is_active_attempt
        AND prior.status IN ('unscheduled', 'unverifiable', 'scheduled', 'failed');
    END IF;

    UPDATE public.sistema_task_publication_targets AS target
    SET
      client_id = COALESCE(
        target.client_id,
        CASE WHEN resolved_account_id IS NOT NULL THEN account_row.client_id ELSE project_client_id END
      ),
      account_id = COALESCE(resolved_account_id, target.account_id),
      provider_account_id = COALESCE(resolved_provider_account_id, target.provider_account_id),
      publication_id = COALESCE(target.publication_id, p_publication_id),
      social_post_id = COALESCE(p_social_post_id, target.social_post_id),
      status = target_status,
      raw_provider_status = COALESCE(NULLIF(BTRIM(p_raw_provider_status), ''), target.raw_provider_status),
      unverifiable_reason = CASE
        WHEN target_status = 'unverifiable' THEN target_reason
        ELSE NULL
      END,
      evidence_type = CASE
        WHEN target.status = 'published' AND target_evidence = 'none' THEN target.evidence_type
        ELSE target_evidence
      END,
      scheduled_for = CASE
        WHEN target_status = 'published' THEN COALESCE(p_scheduled_for, target.scheduled_for)
        ELSE COALESCE(p_scheduled_for, target.scheduled_for)
      END,
      published_at = COALESCE(p_published_at, target.published_at),
      public_url = COALESCE(target_public_url, target.public_url),
      zernio_post_id = COALESCE(target_zernio_post_id, target.zernio_post_id),
      platform_post_id = COALESCE(target_platform_post_id, target.platform_post_id),
      error_code = CASE
        WHEN target_status = 'failed' THEN target_error_code
        ELSE NULL
      END,
      error_message = CASE
        WHEN target_status = 'failed' THEN target_error_message
        ELSE NULL
      END,
      provider_event_at = CASE
        WHEN is_new_retry_post THEN p_provider_event_at
        WHEN p_provider_event_at IS NULL THEN target.provider_event_at
        WHEN target.provider_event_at IS NULL THEN p_provider_event_at
        ELSE GREATEST(target.provider_event_at, p_provider_event_at)
      END,
      last_verified_at = CASE
        WHEN target_verified_at IS NULL THEN target.last_verified_at
        WHEN target.last_verified_at IS NULL THEN target_verified_at
        ELSE GREATEST(target.last_verified_at, target_verified_at)
      END,
      last_sync_attempt_at = now(),
      last_sync_error = NULL,
      deleted_detected_at = COALESCE(p_deleted_detected_at, target.deleted_detected_at),
      updated_at = now()
    WHERE target.id = existing_target.id;
  END IF;

  IF p_emit_alerts THEN
    event_source := CASE
      WHEN p_source IN ('provider_webhook', 'provider_sync', 'provider_analytics', 'mcp', 'web', 'reconciliation', 'trigger')
        THEN p_source
      ELSE 'provider_sync'
    END;
    alert_account_label := COALESCE(
      NULLIF(account_row.display_name, ''),
      NULLIF('@' || NULLIF(account_row.username, ''), '@'),
      resolved_provider_account_id,
      resolved_platform
    );

    IF target_status = 'published' AND old_status IS DISTINCT FROM 'published' THEN
      PERFORM private.editorial_emit_event(
        'publication_confirmed',
        'info',
        p_project_id,
        p_task_id,
        target_id_value,
        p_publication_id,
        resolved_account_id,
        resolved_platform,
        'publication_confirmed:' || target_id_value::TEXT || ':' || COALESCE(target_zernio_post_id, target_platform_post_id, p_social_post_id::TEXT, 'confirmed'),
        event_source,
        NULL,
        'Publicación confirmada en ' || resolved_platform || ' (' || alert_account_label || ')',
        jsonb_strip_nulls(
          jsonb_build_object(
            'platform', resolved_platform,
            'account_label', alert_account_label,
            'zernio_post_id', target_zernio_post_id,
            'platform_post_id', target_platform_post_id,
            'public_url', target_public_url,
            'published_at', p_published_at
          )
        ),
        COALESCE(p_published_at, p_provider_event_at, target_verified_at, now())
      );
    ELSIF target_status = 'failed'
      AND (
        old_status IS DISTINCT FROM 'failed'
        OR existing_target.error_message IS DISTINCT FROM target_error_message
      )
    THEN
      PERFORM private.editorial_emit_event(
        'publication_failed',
        'error',
        p_project_id,
        p_task_id,
        target_id_value,
        p_publication_id,
        resolved_account_id,
        resolved_platform,
        'publication_failed:' || target_id_value::TEXT || ':' || COALESCE(target_zernio_post_id, 'local') || ':' || md5(COALESCE(target_error_code, '') || '|' || COALESCE(target_error_message, '')),
        event_source,
        NULL,
        'Fallo al publicar en ' || resolved_platform || ' (' || alert_account_label || '): ' || COALESCE(target_error_message, 'sin detalle'),
        jsonb_strip_nulls(
          jsonb_build_object(
            'platform', resolved_platform,
            'account_label', alert_account_label,
            'zernio_post_id', target_zernio_post_id,
            'error_code', target_error_code,
            'error_message', target_error_message
          )
        ),
        COALESCE(p_provider_event_at, target_verified_at, now())
      );
    END IF;

    IF old_scheduled_for IS NOT NULL
      AND p_scheduled_for IS DISTINCT FROM old_scheduled_for
      AND target_status IN ('scheduled', 'published')
    THEN
      PERFORM private.editorial_emit_event(
        'schedule_changed',
        'info',
        p_project_id,
        p_task_id,
        target_id_value,
        p_publication_id,
        resolved_account_id,
        resolved_platform,
        'schedule_changed:target:' || target_id_value::TEXT || ':' || to_char(old_scheduled_for AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || '->' || COALESCE(to_char(p_scheduled_for AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'), 'null') || ':' || pg_catalog.txid_current()::TEXT,
        event_source,
        NULL,
        'Cambio de programación confirmada en ' || resolved_platform || ' (' || alert_account_label || ')',
        jsonb_strip_nulls(
          jsonb_build_object(
            'field', 'confirmed_scheduled_for',
            'platform', resolved_platform,
            'account_label', alert_account_label,
            'old_at', old_scheduled_for,
            'new_at', p_scheduled_for
          )
        ),
        COALESCE(p_provider_event_at, target_verified_at, now())
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'applied', true,
    'target_id', target_id_value,
    'status', target_status
  );
END
$editorial_upsert_target_observation$;

CREATE OR REPLACE FUNCTION private.editorial_sync_targets_from_publication(
  p_publication_id UUID,
  p_source TEXT DEFAULT 'provider_sync',
  p_emit_alerts BOOLEAN DEFAULT true,
  p_platforms_override JSONB DEFAULT NULL,
  p_provider_event_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $editorial_sync_targets_from_publication$
DECLARE
  pub_row public.sistema_zernio_publications%ROWTYPE;
  platforms_array JSONB;
  entry JSONB;
  seen_provider_accounts TEXT[] := '{}';
  account_ref TEXT;
  account_row public.sistema_zernio_accounts%ROWTYPE;
  entry_platform TEXT;
  entry_raw_status TEXT;
  mapped_status TEXT;
  mapped_evidence TEXT;
  mapped_reason TEXT;
  entry_scheduled_for TIMESTAMPTZ;
  entry_published_at TIMESTAMPTZ;
  entry_platform_post_id TEXT;
  entry_public_url TEXT;
  entry_error_code TEXT;
  entry_error_message TEXT;
  entry_event_at TIMESTAMPTZ;
  verified_ts TIMESTAMPTZ;
  missing_account_id TEXT;
  synced_count INTEGER := 0;
BEGIN
  SELECT pub.* INTO pub_row
  FROM public.sistema_zernio_publications AS pub
  WHERE pub.id = p_publication_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('synced', 0);
  END IF;

  platforms_array := COALESCE(
    CASE
      WHEN p_platforms_override IS NOT NULL AND jsonb_typeof(p_platforms_override) = 'array'
        THEN p_platforms_override
      ELSE NULL
    END,
    CASE
      WHEN jsonb_typeof(pub_row.platform_results) = 'array' THEN pub_row.platform_results
      ELSE '[]'::JSONB
    END
  );

  verified_ts := COALESCE(pub_row.last_verified_at, pub_row.updated_at, pub_row.created_at, now());

  FOR entry IN SELECT value FROM jsonb_array_elements(platforms_array) LOOP
    CONTINUE WHEN jsonb_typeof(entry) <> 'object';

    account_ref := COALESCE(
      NULLIF(BTRIM(entry ->> 'provider_account_id'), ''),
      NULLIF(BTRIM(entry -> 'accountId' ->> '_id'), ''),
      NULLIF(BTRIM(entry -> 'accountId' ->> 'id'), ''),
      NULLIF(BTRIM(entry ->> 'accountId'), '')
    );
    entry_platform := lower(COALESCE(NULLIF(BTRIM(entry ->> 'platform'), ''), ''));

    account_row := NULL;
    IF account_ref IS NOT NULL THEN
      SELECT account.* INTO account_row
      FROM public.sistema_zernio_accounts AS account
      WHERE account.zernio_account_id = account_ref;
      IF account_row.id IS NOT NULL THEN
        IF entry_platform = '' THEN
          entry_platform := lower(account_row.platform);
        END IF;
      END IF;
    END IF;

    IF entry_platform = '' THEN
      entry_platform := 'desconocido';
    END IF;
    IF account_ref IS NOT NULL THEN
      seen_provider_accounts := array_append(seen_provider_accounts, account_ref);
    END IF;

    entry_raw_status := lower(COALESCE(NULLIF(BTRIM(entry ->> 'status'), ''), ''));
    entry_scheduled_for := COALESCE(
      private.editorial_parse_instant(entry -> 'scheduledFor', 'UTC'),
      private.editorial_parse_instant(entry -> 'scheduled_for', 'UTC'),
      pub_row.scheduled_for
    );
    entry_published_at := COALESCE(
      private.editorial_parse_instant(entry -> 'publishedAt', 'UTC'),
      private.editorial_parse_instant(entry -> 'published_at', 'UTC')
    );
    entry_platform_post_id := COALESCE(
      NULLIF(BTRIM(entry ->> 'platformPostId'), ''),
      NULLIF(BTRIM(entry ->> 'platform_post_id'), '')
    );
    entry_public_url := COALESCE(
      NULLIF(BTRIM(entry ->> 'platformPostUrl'), ''),
      NULLIF(BTRIM(entry ->> 'public_url'), ''),
      NULLIF(BTRIM(entry ->> 'postUrl'), ''),
      NULLIF(BTRIM(entry ->> 'permalink'), '')
    );
    entry_error_code := COALESCE(
      NULLIF(BTRIM(entry ->> 'errorCode'), ''),
      NULLIF(BTRIM(entry ->> 'error_code'), '')
    );
    entry_error_message := COALESCE(
      NULLIF(BTRIM(entry ->> 'errorMessage'), ''),
      NULLIF(BTRIM(entry ->> 'error_message'), ''),
      NULLIF(BTRIM(entry ->> 'error'), '')
    );
    entry_event_at := COALESCE(
      private.editorial_parse_instant(entry -> 'providerEventAt', 'UTC'),
      private.editorial_parse_instant(entry -> 'provider_event_at', 'UTC'),
      p_provider_event_at,
      pub_row.provider_event_at
    );

    mapped_reason := NULL;
    IF pub_row.zernio_post_id IS NULL THEN
      IF pub_row.status = 'failed' THEN
        mapped_status := 'failed';
        mapped_evidence := 'local_send_error';
        entry_error_message := COALESCE(entry_error_message, pub_row.error_message, 'Error local antes de enviar a Zernio');
        entry_error_code := COALESCE(entry_error_code, 'local_send_error');
      ELSIF pub_row.status = 'draft' THEN
        mapped_status := 'unscheduled';
        mapped_evidence := 'none';
      ELSE
        mapped_status := 'unverifiable';
        mapped_evidence := 'none';
        mapped_reason := 'missing_zernio_post_id';
      END IF;
    ELSIF entry_raw_status = 'published' THEN
      mapped_status := 'published';
      mapped_evidence := p_source;
    ELSIF entry_raw_status = 'failed' THEN
      mapped_status := 'failed';
      mapped_evidence := p_source;
    ELSIF entry_raw_status IN ('scheduled', 'pending') AND pub_row.status IN ('scheduled', 'partial', 'publishing') THEN
      IF entry_scheduled_for IS NOT NULL THEN
        mapped_status := 'scheduled';
        mapped_evidence := p_source;
      ELSE
        mapped_status := 'unverifiable';
        mapped_evidence := 'none';
        mapped_reason := 'missing_scheduled_timestamp';
      END IF;
    ELSIF entry_raw_status = 'draft' OR pub_row.status IN ('draft', 'cancelled') THEN
      mapped_status := 'unscheduled';
      mapped_evidence := 'none';
    ELSIF pub_row.status = 'scheduled' AND entry_scheduled_for IS NOT NULL AND entry_raw_status = '' THEN
      mapped_status := 'scheduled';
      mapped_evidence := p_source;
    ELSE
      mapped_status := 'unverifiable';
      mapped_evidence := 'none';
      mapped_reason := COALESCE(NULLIF(entry_raw_status, ''), 'unrecognized_or_pending_provider_status');
    END IF;

    PERFORM private.editorial_upsert_target_observation(
      pub_row.project_id,
      pub_row.task_id,
      pub_row.id,
      NULL,
      account_row.id,
      account_ref,
      entry_platform,
      mapped_status,
      COALESCE(NULLIF(entry_raw_status, ''), pub_row.status),
      mapped_reason,
      mapped_evidence,
      entry_scheduled_for,
      entry_published_at,
      entry_public_url,
      pub_row.zernio_post_id,
      entry_platform_post_id,
      entry_error_code,
      entry_error_message,
      entry_event_at,
      verified_ts,
      NULL,
      p_source,
      p_emit_alerts
    );
    synced_count := synced_count + 1;
  END LOOP;

  -- Seed / reconcile any target account in pub_row.account_ids that was omitted
  -- from Zernio's platform_results array (e.g. missing Facebook result or
  -- pre-submission preparing/draft/failed state).
  FOREACH missing_account_id IN ARRAY COALESCE(pub_row.account_ids, '{}'::TEXT[]) LOOP
    CONTINUE WHEN missing_account_id = ANY(seen_provider_accounts);

    account_row := NULL;
    SELECT account.* INTO account_row
    FROM public.sistema_zernio_accounts AS account
    WHERE account.zernio_account_id = missing_account_id;

    entry_platform := COALESCE(lower(NULLIF(account_row.platform, '')), 'desconocido');
    mapped_reason := NULL;
    entry_error_code := NULL;
    entry_error_message := NULL;

    IF pub_row.status IN ('draft', 'cancelled') THEN
      mapped_status := 'unscheduled';
      mapped_evidence := 'none';
    ELSIF pub_row.status = 'failed' AND pub_row.zernio_post_id IS NULL THEN
      mapped_status := 'failed';
      mapped_evidence := 'local_send_error';
      entry_error_code := 'local_send_error';
      entry_error_message := COALESCE(pub_row.error_message, 'Error local antes de enviar a Zernio');
    ELSIF pub_row.status = 'scheduled' AND pub_row.zernio_post_id IS NOT NULL AND pub_row.scheduled_for IS NOT NULL THEN
      mapped_status := 'scheduled';
      mapped_evidence := p_source;
    ELSE
      mapped_status := 'unverifiable';
      mapped_evidence := 'none';
      mapped_reason := CASE
        WHEN pub_row.zernio_post_id IS NULL THEN 'missing_zernio_post_id'
        WHEN account_row.id IS NULL THEN 'unknown_provider_account'
        WHEN account_row.provider_removed_at IS NOT NULL OR NOT account_row.is_active OR account_row.needs_reconnection THEN 'account_without_active_coverage'
        ELSE 'missing_provider_platform_result'
      END;
    END IF;

    PERFORM private.editorial_upsert_target_observation(
      pub_row.project_id,
      pub_row.task_id,
      pub_row.id,
      NULL,
      account_row.id,
      missing_account_id,
      entry_platform,
      mapped_status,
      pub_row.status,
      mapped_reason,
      mapped_evidence,
      pub_row.scheduled_for,
      NULL,
      NULL,
      pub_row.zernio_post_id,
      NULL,
      entry_error_code,
      entry_error_message,
      entry_event_at,
      verified_ts,
      NULL,
      p_source,
      p_emit_alerts
    );
    synced_count := synced_count + 1;
  END LOOP;

  RETURN jsonb_build_object('synced', synced_count);
END
$editorial_sync_targets_from_publication$;

CREATE OR REPLACE FUNCTION private.editorial_sync_target_from_social_post(
  p_post_id UUID,
  p_source TEXT DEFAULT 'provider_analytics',
  p_emit_alerts BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $editorial_sync_target_from_social_post$
DECLARE
  post_row public.sistema_social_posts%ROWTYPE;
  pub_row public.sistema_zernio_publications%ROWTYPE;
  account_row public.sistema_zernio_accounts%ROWTYPE;
  project_client_id UUID;
BEGIN
  SELECT post.* INTO post_row
  FROM public.sistema_social_posts AS post
  WHERE post.id = p_post_id;
  IF NOT FOUND OR post_row.task_id IS NULL OR post_row.publication_id IS NULL THEN
    RETURN;
  END IF;

  SELECT pub.* INTO pub_row
  FROM public.sistema_zernio_publications AS pub
  WHERE pub.id = post_row.publication_id;
  IF NOT FOUND OR pub_row.task_id <> post_row.task_id THEN
    RETURN;
  END IF;

  SELECT project.client_id INTO project_client_id
  FROM public.sistema_projects AS project
  WHERE project.id = pub_row.project_id;

  SELECT account.* INTO account_row
  FROM public.sistema_zernio_accounts AS account
  WHERE account.id = post_row.account_id;

  IF NOT private.editorial_account_belongs_to_project(pub_row.project_id, post_row.account_id)
    OR (project_client_id IS NOT NULL AND account_row.client_id IS NOT NULL AND project_client_id <> account_row.client_id)
  THEN
    RETURN;
  END IF;

  PERFORM private.editorial_upsert_target_observation(
    pub_row.project_id,
    pub_row.task_id,
    pub_row.id,
    post_row.id,
    post_row.account_id,
    account_row.zernio_account_id,
    post_row.platform,
    CASE
      WHEN post_row.published_at IS NOT NULL AND NULLIF(BTRIM(post_row.platform_post_id), '') IS NOT NULL
        THEN 'published'
      ELSE 'unverifiable'
    END,
    COALESCE(post_row.provider_sync_status, 'analytics_synced'),
    CASE
      WHEN post_row.published_at IS NULL THEN 'missing_published_timestamp_in_analytics'
      ELSE NULL
    END,
    'provider_analytics_link',
    pub_row.scheduled_for,
    post_row.published_at,
    post_row.permalink,
    COALESCE(post_row.zernio_post_id, pub_row.zernio_post_id),
    post_row.platform_post_id,
    NULL,
    NULL,
    COALESCE(post_row.metrics_observed_at, post_row.published_at),
    COALESCE(post_row.metrics_observed_at, post_row.updated_at, now()),
    CASE WHEN post_row.is_deleted THEN COALESCE(post_row.deleted_detected_at, now()) ELSE NULL END,
    p_source,
    p_emit_alerts
  );
END
$editorial_sync_target_from_social_post$;

-- Triggers for automatic target & event derivation
CREATE OR REPLACE FUNCTION private.editorial_on_publication_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $editorial_on_publication_change$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.status IS NOT DISTINCT FROM OLD.status
    AND NEW.zernio_post_id IS NOT DISTINCT FROM OLD.zernio_post_id
    AND NEW.scheduled_for IS NOT DISTINCT FROM OLD.scheduled_for
    AND NEW.account_ids IS NOT DISTINCT FROM OLD.account_ids
    AND NEW.platform_results IS NOT DISTINCT FROM OLD.platform_results
    AND NEW.error_message IS NOT DISTINCT FROM OLD.error_message
    AND NEW.provider_event_at IS NOT DISTINCT FROM OLD.provider_event_at
    AND NEW.last_verified_at IS NOT DISTINCT FROM OLD.last_verified_at
    AND NEW.last_observation_source IS NOT DISTINCT FROM OLD.last_observation_source
  THEN
    RETURN NEW;
  END IF;

  PERFORM private.editorial_sync_targets_from_publication(
    NEW.id,
    COALESCE(
      NULLIF(BTRIM(NEW.last_observation_source), ''),
      CASE WHEN NEW.zernio_post_id IS NOT NULL THEN 'provider_sync' ELSE 'none' END
    ),
    true,
    NULL,
    NEW.provider_event_at
  );
  RETURN NEW;
END
$editorial_on_publication_change$;

DROP TRIGGER IF EXISTS trg_editorial_sync_publication_targets
  ON public.sistema_zernio_publications;
CREATE TRIGGER trg_editorial_sync_publication_targets
  AFTER INSERT OR UPDATE
  ON public.sistema_zernio_publications
  FOR EACH ROW
  EXECUTE FUNCTION private.editorial_on_publication_change();

CREATE OR REPLACE FUNCTION private.editorial_on_social_post_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $editorial_on_social_post_change$
BEGIN
  PERFORM private.editorial_sync_target_from_social_post(NEW.id, 'provider_analytics', true);
  RETURN NEW;
END
$editorial_on_social_post_change$;

DROP TRIGGER IF EXISTS trg_editorial_sync_social_post_targets
  ON public.sistema_social_posts;
CREATE TRIGGER trg_editorial_sync_social_post_targets
  AFTER INSERT OR UPDATE OF publication_id, task_id, permalink, published_at, is_deleted, platform_post_id
  ON public.sistema_social_posts
  FOR EACH ROW
  WHEN (NEW.publication_id IS NOT NULL AND NEW.task_id IS NOT NULL)
  EXECUTE FUNCTION private.editorial_on_social_post_change();

CREATE OR REPLACE FUNCTION private.editorial_on_task_schedule_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $editorial_on_task_schedule_changed$
DECLARE
  actor_uuid UUID;
  source_value TEXT;
  mcp_op_text TEXT;
  txid_text TEXT := pg_catalog.txid_current()::TEXT;
BEGIN
  actor_uuid := private.mcp_parse_uuid(
    COALESCE(
      NULLIF(pg_catalog.current_setting('quepia.actor_user_id', true), ''),
      auth.uid()::TEXT
    )
  );
  source_value := COALESCE(
    NULLIF(pg_catalog.current_setting('quepia.change_source', true), ''),
    CASE
      WHEN NULLIF(auth.jwt() ->> 'client_id', '') IS NOT NULL THEN 'mcp'
      ELSE 'web'
    END
  );
  IF source_value NOT IN ('mcp', 'web', 'trigger', 'reconciliation') THEN
    source_value := 'trigger';
  END IF;
  mcp_op_text := NULLIF(pg_catalog.current_setting('quepia.mcp_operation_id', true), '');

  IF OLD.deadline IS DISTINCT FROM NEW.deadline THEN
    PERFORM private.editorial_emit_event(
      'schedule_changed',
      'info',
      NEW.project_id,
      NEW.id,
      NULL,
      NULL,
      NULL,
      NULL,
      'schedule_changed:task_deadline:' || NEW.id::TEXT || ':' || txid_text,
      source_value,
      actor_uuid,
      'Cambio de vencimiento interno en "' || left(COALESCE(NEW.titulo, 'Tarjeta'), 120) || '"',
      jsonb_strip_nulls(
        jsonb_build_object(
          'field', 'deadline',
          'old_at', OLD.deadline,
          'new_at', NEW.deadline,
          'mcp_operation_id', mcp_op_text
        )
      ),
      clock_timestamp()
    );
  END IF;

  IF OLD.planned_publish_at IS DISTINCT FROM NEW.planned_publish_at THEN
    PERFORM private.editorial_emit_event(
      'schedule_changed',
      'info',
      NEW.project_id,
      NEW.id,
      NULL,
      NULL,
      NULL,
      NULL,
      'schedule_changed:task_planned_publish:' || NEW.id::TEXT || ':' || txid_text,
      source_value,
      actor_uuid,
      'Cambio de fecha de salida prevista en "' || left(COALESCE(NEW.titulo, 'Tarjeta'), 120) || '"',
      jsonb_strip_nulls(
        jsonb_build_object(
          'field', 'planned_publish_at',
          'old_at', OLD.planned_publish_at,
          'new_at', NEW.planned_publish_at,
          'mcp_operation_id', mcp_op_text
        )
      ),
      clock_timestamp()
    );
  END IF;

  RETURN NEW;
END
$editorial_on_task_schedule_changed$;

DROP TRIGGER IF EXISTS trg_editorial_task_schedule_changed
  ON public.sistema_tasks;
CREATE TRIGGER trg_editorial_task_schedule_changed
  AFTER UPDATE
  ON public.sistema_tasks
  FOR EACH ROW
  WHEN (
    OLD.deadline IS DISTINCT FROM NEW.deadline
    OR OLD.planned_publish_at IS DISTINCT FROM NEW.planned_publish_at
  )
  EXECUTE FUNCTION private.editorial_on_task_schedule_changed();

-- ---------------------------------------------------------------------------
-- 6. Harden social_ingest_posts against cross-project / cross-client task link
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.social_ingest_posts(
  p_items JSONB,
  p_source TEXT,
  p_observed_at TIMESTAMPTZ DEFAULT now()
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $social_ingest_posts$
DECLARE
  item JSONB;
  metric RECORD;
  account_row public.sistema_zernio_accounts%ROWTYPE;
  post_row public.sistema_social_posts%ROWTYPE;
  publication_row public.sistema_zernio_publications%ROWTYPE;
  project_client UUID;
  linked_pub_id UUID;
  linked_task_id UUID;
  written INTEGER := 0;
  skipped_unknown INTEGER := 0;
  skipped_unassigned INTEGER := 0;
  attribution_conflicts INTEGER := 0;
  metric_values INTEGER := 0;
  provider_time TIMESTAMPTZ;
  origin_value TEXT;
  unknown_accounts TEXT[] := '{}';
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR p_source NOT IN ('analytics', 'delta', 'single') THEN
    RETURN private.social_error('invalid_request', 'Entrada de ingesta inválida');
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO account_row FROM public.sistema_zernio_accounts
    WHERE zernio_account_id = item ->> 'zernio_account_id';
    IF NOT FOUND THEN
      skipped_unknown := skipped_unknown + 1;
      IF NOT (item ->> 'zernio_account_id' = ANY(unknown_accounts)) AND cardinality(unknown_accounts) < 20 THEN
        unknown_accounts := array_append(unknown_accounts, item ->> 'zernio_account_id');
      END IF;
      CONTINUE;
    END IF;
    IF account_row.client_id IS NULL THEN
      skipped_unassigned := skipped_unassigned + 1;
      CONTINUE;
    END IF;
    IF COALESCE(item ->> 'platform_post_id', '') = '' THEN
      skipped_unknown := skipped_unknown + 1;
      CONTINUE;
    END IF;

    provider_time := COALESCE((item ->> 'provider_synced_at')::TIMESTAMPTZ, p_observed_at);
    publication_row := NULL;
    linked_pub_id := NULL;
    linked_task_id := NULL;
    project_client := NULL;

    IF NULLIF(item ->> 'zernio_post_id', '') IS NOT NULL THEN
      SELECT * INTO publication_row FROM public.sistema_zernio_publications
      WHERE zernio_post_id = item ->> 'zernio_post_id';
      IF FOUND THEN
        SELECT client_id INTO project_client
        FROM public.sistema_projects
        WHERE id = publication_row.project_id;

        IF project_client = account_row.client_id
          AND private.editorial_account_belongs_to_project(publication_row.project_id, account_row.id)
        THEN
          linked_pub_id := publication_row.id;
          linked_task_id := publication_row.task_id;
        ELSE
          attribution_conflicts := attribution_conflicts + 1;
        END IF;
      END IF;
    END IF;

    origin_value := CASE
      WHEN linked_pub_id IS NOT NULL THEN 'quepia'
      WHEN NULLIF(item ->> 'zernio_post_id', '') IS NOT NULL THEN 'zernio_api'
      ELSE 'external'
    END;

    INSERT INTO public.sistema_social_posts AS post (
      client_id, account_id, platform, platform_post_id, zernio_external_post_id, zernio_post_id, origin,
      publication_id, task_id, format, media_type, media_product_type, is_ad, published_at, permalink,
      thumbnail_url, caption_excerpt, is_deleted, deleted_detected_at, provider_sync_status, metrics_observed_at, updated_at
    ) VALUES (
      account_row.client_id, account_row.id, COALESCE(NULLIF(item ->> 'platform', ''), account_row.platform),
      item ->> 'platform_post_id', NULLIF(item ->> 'zernio_external_post_id', ''), NULLIF(item ->> 'zernio_post_id', ''),
      origin_value, linked_pub_id, linked_task_id,
      private.social_format_for(item ->> 'media_type', item ->> 'media_product_type'),
      NULLIF(item ->> 'media_type', ''), NULLIF(item ->> 'media_product_type', ''),
      COALESCE((item ->> 'is_ad')::BOOLEAN, false), (item ->> 'published_at')::TIMESTAMPTZ,
      NULLIF(item ->> 'permalink', ''), NULLIF(item ->> 'thumbnail_url', ''), left(item ->> 'caption', 500),
      COALESCE((item ->> 'is_deleted')::BOOLEAN, false),
      CASE WHEN COALESCE((item ->> 'is_deleted')::BOOLEAN, false) THEN now() END,
      NULLIF(item ->> 'sync_status', ''), provider_time, now()
    )
    ON CONFLICT (account_id, platform_post_id) DO UPDATE SET
      zernio_external_post_id = COALESCE(EXCLUDED.zernio_external_post_id, post.zernio_external_post_id),
      zernio_post_id = COALESCE(EXCLUDED.zernio_post_id, post.zernio_post_id),
      origin = CASE WHEN post.origin = 'quepia' THEN 'quepia' ELSE EXCLUDED.origin END,
      publication_id = COALESCE(post.publication_id, EXCLUDED.publication_id),
      task_id = COALESCE(post.task_id, EXCLUDED.task_id),
      format = CASE WHEN EXCLUDED.format = 'unknown' THEN post.format ELSE EXCLUDED.format END,
      media_type = COALESCE(EXCLUDED.media_type, post.media_type),
      media_product_type = COALESCE(EXCLUDED.media_product_type, post.media_product_type),
      published_at = COALESCE(EXCLUDED.published_at, post.published_at),
      permalink = COALESCE(EXCLUDED.permalink, post.permalink),
      thumbnail_url = COALESCE(EXCLUDED.thumbnail_url, post.thumbnail_url),
      caption_excerpt = COALESCE(EXCLUDED.caption_excerpt, post.caption_excerpt),
      is_deleted = CASE WHEN provider_time >= COALESCE(post.metrics_observed_at, '-infinity') THEN EXCLUDED.is_deleted ELSE post.is_deleted END,
      deleted_detected_at = CASE WHEN EXCLUDED.is_deleted AND NOT post.is_deleted THEN now() ELSE post.deleted_detected_at END,
      provider_sync_status = COALESCE(EXCLUDED.provider_sync_status, post.provider_sync_status),
      metrics_observed_at = GREATEST(post.metrics_observed_at, EXCLUDED.metrics_observed_at),
      updated_at = now()
    RETURNING * INTO post_row;
    written := written + 1;

    IF post_row.publication_id IS NOT NULL THEN
      SELECT client_id INTO project_client FROM public.sistema_projects
      WHERE id = (SELECT project_id FROM public.sistema_zernio_publications WHERE id = post_row.publication_id);
      IF project_client = post_row.client_id THEN
        INSERT INTO public.sistema_social_post_projects(client_id, post_id, project_id, is_primary, attribution_source)
        SELECT post_row.client_id, post_row.id, publication.project_id, true, 'publication'
        FROM public.sistema_zernio_publications AS publication
        WHERE publication.id = post_row.publication_id
          AND NOT EXISTS (SELECT 1 FROM public.sistema_social_post_projects WHERE post_id = post_row.id AND is_primary)
        ON CONFLICT DO NOTHING;
      ELSE
        attribution_conflicts := attribution_conflicts + 1;
      END IF;
    END IF;

    IF jsonb_typeof(item -> 'metrics') = 'object' THEN
      FOR metric IN SELECT key, value FROM jsonb_each(item -> 'metrics') LOOP
        CONTINUE WHEN jsonb_typeof(metric.value) <> 'number';
        CONTINUE WHEN NOT EXISTS (
          SELECT 1 FROM public.sistema_social_metric_definitions WHERE metric_key = metric.key AND is_current AND scope = 'post'
        );
        PERFORM private.social_record_metric(post_row.id, metric.key, (metric.value #>> '{}')::NUMERIC,
          p_observed_at, provider_time, p_source);
        metric_values := metric_values + 1;
      END LOOP;
    END IF;
  END LOOP;

  RETURN private.social_ok(jsonb_build_object(
    'written', written,
    'metric_values', metric_values,
    'skipped_unknown_account', skipped_unknown,
    'skipped_unassigned_client', skipped_unassigned,
    'attribution_conflicts', attribution_conflicts,
    'unknown_accounts', to_jsonb(unknown_accounts)
  ));
END
$social_ingest_posts$;

-- ---------------------------------------------------------------------------
-- 7. Worker RPCs for webhook + polling reconciliation & upcoming alert scan
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.social_apply_publication_observation(
  p_observation JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $social_apply_publication_observation$
DECLARE
  pub_id_value UUID;
  zernio_post_id_value TEXT;
  pub_row public.sistema_zernio_publications%ROWTYPE;
  source_value TEXT := COALESCE(NULLIF(BTRIM(p_observation ->> 'source'), ''), 'provider_sync');
  event_ts TIMESTAMPTZ := private.editorial_parse_instant(p_observation -> 'event_timestamp', 'UTC');
  observed_ts TIMESTAMPTZ := COALESCE(
    private.editorial_parse_instant(p_observation -> 'observed_at', 'UTC'),
    now()
  );
  incoming_status TEXT := lower(NULLIF(BTRIM(p_observation ->> 'post_status'), ''));
  incoming_scheduled TIMESTAMPTZ := private.editorial_parse_instant(p_observation -> 'scheduled_for', 'UTC');
  incoming_platforms JSONB := COALESCE(
    CASE
      WHEN jsonb_typeof(p_observation -> 'platforms') = 'array' THEN p_observation -> 'platforms'
      ELSE NULL
    END,
    '[]'::JSONB
  );
  merged_platforms JSONB;
  next_pub_status TEXT;
  next_error_message TEXT;
  pub_entries_total INTEGER := 0;
  pub_entries_published INTEGER := 0;
  pub_entries_failed INTEGER := 0;
  expected_accounts_count INTEGER := 0;
  is_stale_event BOOLEAN := false;
BEGIN
  IF jsonb_typeof(COALESCE(p_observation, '{}'::JSONB)) <> 'object' THEN
    RETURN private.social_error('invalid_request', 'p_observation debe ser un objeto JSON');
  END IF;

  IF COALESCE((p_observation ->> 'is_test')::BOOLEAN, false) THEN
    RETURN private.social_ok(jsonb_build_object('ignored', true, 'reason', 'test_event'));
  END IF;

  pub_id_value := private.mcp_parse_uuid(p_observation ->> 'local_publication_id');
  zernio_post_id_value := NULLIF(BTRIM(p_observation ->> 'zernio_post_id'), '');

  IF pub_id_value IS NOT NULL THEN
    SELECT pub.* INTO pub_row
    FROM public.sistema_zernio_publications AS pub
    WHERE pub.id = pub_id_value
    FOR UPDATE;
  ELSIF zernio_post_id_value IS NOT NULL THEN
    SELECT pub.* INTO pub_row
    FROM public.sistema_zernio_publications AS pub
    WHERE pub.zernio_post_id = zernio_post_id_value
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN private.social_ok(jsonb_build_object('matched', false, 'reason', 'unknown_publication'));
  END IF;

  -- Ignore out-of-order post-level events only when no per-platform payload
  -- is carried; per-platform entries are guarded independently per destination
  -- so a slightly delayed sibling webhook (e.g. IG before FB) still applies.
  IF jsonb_array_length(incoming_platforms) = 0
    AND event_ts IS NOT NULL
    AND pub_row.provider_event_at IS NOT NULL
    AND event_ts < pub_row.provider_event_at
  THEN
    is_stale_event := true;
  END IF;

  IF is_stale_event THEN
    UPDATE public.sistema_zernio_publications
    SET last_sync_attempt_at = observed_ts, updated_at = now()
    WHERE id = pub_row.id;

    RETURN private.social_ok(jsonb_build_object(
      'matched', true,
      'applied', false,
      'reason', 'stale_provider_event',
      'publication_id', pub_row.id
    ));
  END IF;

  -- Preserve existing platform entries (including their own providerEventAt) when
  -- a per-platform webhook arrives, and avoid letting an older event overwrite a
  -- newer platform entry for the same destination.
  IF jsonb_array_length(incoming_platforms) > 0 THEN
    WITH existing_entries AS (
      SELECT
        entry,
        COALESCE(
          NULLIF(BTRIM(entry -> 'accountId' ->> '_id'), ''),
          NULLIF(BTRIM(entry -> 'accountId' ->> 'id'), ''),
          NULLIF(BTRIM(entry ->> 'accountId'), ''),
          NULLIF(BTRIM(entry ->> 'provider_account_id'), ''),
          ''
        ) AS acc_key,
        lower(COALESCE(NULLIF(BTRIM(entry ->> 'platform'), ''), '')) AS plat_key,
        COALESCE(
          private.editorial_parse_instant(entry -> 'providerEventAt', 'UTC'),
          private.editorial_parse_instant(entry -> 'provider_event_at', 'UTC')
        ) AS entry_event_ts
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(pub_row.platform_results) = 'array' THEN pub_row.platform_results ELSE '[]'::JSONB END
      ) AS entry
    ),
    incoming_entries AS (
      SELECT
        jsonb_strip_nulls(
          jsonb_build_object(
            'platform', lower(NULLIF(BTRIM(entry ->> 'platform'), '')),
            'accountId', NULLIF(BTRIM(entry ->> 'provider_account_id'), ''),
            'status', lower(NULLIF(BTRIM(entry ->> 'status'), '')),
            'platformPostId', NULLIF(BTRIM(entry ->> 'platform_post_id'), ''),
            'platformPostUrl', NULLIF(BTRIM(entry ->> 'public_url'), ''),
            'publishedAt', NULLIF(BTRIM(entry ->> 'published_at'), ''),
            'scheduledFor', NULLIF(BTRIM(entry ->> 'scheduled_for'), ''),
            'errorCode', NULLIF(BTRIM(entry ->> 'error_code'), ''),
            'errorMessage', NULLIF(BTRIM(entry ->> 'error_message'), ''),
            'providerEventAt', COALESCE(
              private.editorial_parse_instant(entry -> 'provider_event_at', 'UTC'),
              event_ts
            )
          )
        ) AS entry,
        COALESCE(NULLIF(BTRIM(entry ->> 'provider_account_id'), ''), '') AS acc_key,
        lower(COALESCE(NULLIF(BTRIM(entry ->> 'platform'), ''), '')) AS plat_key,
        COALESCE(
          private.editorial_parse_instant(entry -> 'provider_event_at', 'UTC'),
          event_ts
        ) AS inc_event_ts
      FROM jsonb_array_elements(incoming_platforms) AS entry
    ),
    accepted_incoming AS (
      SELECT inc.entry, inc.acc_key, inc.plat_key
      FROM incoming_entries AS inc
      WHERE NOT EXISTS (
        SELECT 1
        FROM existing_entries AS ex
        WHERE ex.plat_key = inc.plat_key
          AND (ex.acc_key = inc.acc_key OR ex.acc_key = '' OR inc.acc_key = '')
          AND ex.entry_event_ts IS NOT NULL
          AND inc.inc_event_ts IS NOT NULL
          AND inc.inc_event_ts < ex.entry_event_ts
      )
      AND NOT EXISTS (
        SELECT 1
        FROM existing_entries AS ex
        WHERE ex.plat_key = inc.plat_key
          AND (ex.acc_key = inc.acc_key OR ex.acc_key = '' OR inc.acc_key = '')
          AND lower(COALESCE(ex.entry ->> 'status', '')) = 'published'
          AND lower(COALESCE(inc.entry ->> 'status', '')) <> 'published'
      )
    ),
    combined AS (
      SELECT acc.entry
      FROM accepted_incoming AS acc
      UNION ALL
      SELECT ex.entry
      FROM existing_entries AS ex
      WHERE NOT EXISTS (
        SELECT 1
        FROM accepted_incoming AS acc
        WHERE acc.plat_key = ex.plat_key
          AND (acc.acc_key = ex.acc_key OR acc.acc_key = '' OR ex.acc_key = '')
      )
    )
    SELECT COALESCE(jsonb_agg(combined.entry), '[]'::JSONB)
    INTO merged_platforms
    FROM combined;
  ELSE
    merged_platforms := pub_row.platform_results;
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE lower(COALESCE(item ->> 'status', '')) = 'published')::INTEGER,
    COUNT(*) FILTER (WHERE lower(COALESCE(item ->> 'status', '')) = 'failed')::INTEGER
  INTO pub_entries_total, pub_entries_published, pub_entries_failed
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(merged_platforms) = 'array' THEN merged_platforms ELSE '[]'::JSONB END
  ) AS item;
  expected_accounts_count := COALESCE(array_length(pub_row.account_ids, 1), 0);

  next_pub_status := CASE
    WHEN pub_entries_total > 0
      AND pub_entries_published = pub_entries_total
      AND (expected_accounts_count = 0 OR pub_entries_published >= expected_accounts_count)
      THEN 'published'
    WHEN pub_entries_published > 0 AND pub_entries_failed > 0
      THEN 'partial'
    WHEN pub_entries_total > 0
      AND pub_entries_failed = pub_entries_total
      AND (expected_accounts_count = 0 OR pub_entries_failed >= expected_accounts_count)
      THEN 'failed'
    WHEN pub_entries_published > 0
      THEN 'partial'
    WHEN pub_row.status = 'published'
      THEN 'published'
    WHEN incoming_status IN ('preparing', 'draft', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'cancelled')
      THEN incoming_status
    ELSE pub_row.status
  END;

  next_error_message := (
    SELECT COALESCE(NULLIF(BTRIM(item ->> 'errorMessage'), ''), NULLIF(BTRIM(item ->> 'error_message'), ''))
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(merged_platforms) = 'array' THEN merged_platforms ELSE '[]'::JSONB END
    ) AS item
    WHERE lower(COALESCE(item ->> 'status', '')) = 'failed'
      AND COALESCE(NULLIF(BTRIM(item ->> 'errorMessage'), ''), NULLIF(BTRIM(item ->> 'error_message'), '')) IS NOT NULL
    LIMIT 1
  );

  -- Canonical single-path update: trg_editorial_sync_publication_targets fires
  -- once after this UPDATE and propagates each platform entry cleanly.
  UPDATE public.sistema_zernio_publications
  SET
    zernio_post_id = COALESCE(zernio_post_id_value, zernio_post_id),
    status = next_pub_status,
    scheduled_for = COALESCE(incoming_scheduled, scheduled_for),
    platform_results = merged_platforms,
    error_message = CASE
      WHEN next_pub_status IN ('failed', 'partial') THEN COALESCE(next_error_message, error_message)
      ELSE NULL
    END,
    provider_event_at = CASE
      WHEN event_ts IS NULL THEN provider_event_at
      WHEN provider_event_at IS NULL THEN event_ts
      ELSE GREATEST(provider_event_at, event_ts)
    END,
    last_verified_at = GREATEST(COALESCE(last_verified_at, '-infinity'::TIMESTAMPTZ), observed_ts),
    last_sync_attempt_at = observed_ts,
    last_sync_error = NULL,
    last_observation_source = CASE WHEN source_value = 'provider_webhook' THEN 'provider_webhook' ELSE 'provider_sync' END,
    updated_at = now()
  WHERE id = pub_row.id;

  RETURN private.social_ok(jsonb_build_object(
    'matched', true,
    'applied', true,
    'publication_id', pub_row.id,
    'status', next_pub_status
  ));
END
$social_apply_publication_observation$;

CREATE OR REPLACE FUNCTION public.social_record_publication_sync_failure(
  p_publication_id UUID,
  p_error TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $social_record_publication_sync_failure$
DECLARE
  clean_error TEXT := left(COALESCE(NULLIF(BTRIM(p_error), ''), 'Error al consultar Zernio'), 1000);
BEGIN
  UPDATE public.sistema_zernio_publications
  SET
    last_sync_attempt_at = now(),
    last_sync_error = clean_error
  WHERE id = p_publication_id;

  IF NOT FOUND THEN
    RETURN private.social_error('not_found', 'Publicación inexistente');
  END IF;

  UPDATE public.sistema_task_publication_targets
  SET
    last_sync_attempt_at = now(),
    last_sync_error = clean_error,
    updated_at = now()
  WHERE publication_id = p_publication_id
    AND is_active_attempt
    AND status <> 'published';

  RETURN private.social_ok(jsonb_build_object('publication_id', p_publication_id, 'recorded', true));
END
$social_record_publication_sync_failure$;

CREATE OR REPLACE FUNCTION public.social_publications_needing_reconciliation(
  p_limit INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $social_publications_needing_reconciliation$
  SELECT private.social_ok(
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', candidate.id,
          'zernio_post_id', candidate.zernio_post_id,
          'project_id', candidate.project_id,
          'task_id', candidate.task_id,
          'status', candidate.status,
          'scheduled_for', candidate.scheduled_for,
          'last_verified_at', candidate.last_verified_at
        )
        ORDER BY candidate.last_sync_attempt_at ASC NULLS FIRST, candidate.scheduled_for ASC NULLS LAST
      ),
      '[]'::JSONB
    )
  )
  FROM (
    SELECT
      pub.id,
      pub.zernio_post_id,
      pub.project_id,
      pub.task_id,
      pub.status,
      pub.scheduled_for,
      pub.last_verified_at,
      pub.last_sync_attempt_at
    FROM public.sistema_zernio_publications AS pub
    WHERE pub.zernio_post_id IS NOT NULL
      AND (
        pub.status IN ('preparing', 'scheduled', 'publishing', 'partial')
        OR EXISTS (
          SELECT 1
          FROM public.sistema_task_publication_targets AS target
          WHERE target.publication_id = pub.id
            AND target.is_active_attempt
            AND target.status IN ('scheduled', 'unverifiable')
        )
      )
      AND (
        pub.last_sync_attempt_at IS NULL
        OR pub.last_sync_attempt_at < now() - interval '5 minutes'
        OR (pub.scheduled_for IS NOT NULL AND pub.scheduled_for <= now() + interval '30 minutes'
          AND (pub.last_verified_at IS NULL OR pub.last_verified_at < pub.scheduled_for + interval '5 minutes'))
      )
    ORDER BY pub.last_sync_attempt_at ASC NULLS FIRST, pub.scheduled_for ASC NULLS LAST
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100))
  ) AS candidate;
$social_publications_needing_reconciliation$;

-- Shared read-only evaluator for upcoming releases with missing requirements.
-- Never writes to any table.
CREATE OR REPLACE FUNCTION private.editorial_upcoming_requirement_issues(
  p_user_id UUID DEFAULT NULL,
  p_project_id UUID DEFAULT NULL,
  p_task_id UUID DEFAULT NULL,
  p_platform TEXT DEFAULT NULL,
  p_assignee_id UUID DEFAULT NULL,
  p_lookahead_hours INTEGER DEFAULT 24
)
RETURNS TABLE (
  project_id UUID,
  task_id UUID,
  project_name TEXT,
  project_timezone TEXT,
  task_title TEXT,
  release_at TIMESTAMPTZ,
  release_source TEXT,
  missing_reasons TEXT[],
  severity TEXT,
  dedupe_key TEXT,
  summary TEXT,
  payload JSONB
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_upcoming_requirement_issues$
  WITH candidate_tasks AS (
    SELECT
      task.id AS task_id,
      task.project_id,
      project.nombre AS project_name,
      private.editorial_effective_timezone(project.timezone) AS project_timezone,
      task.titulo AS task_title,
      task.assignee_id,
      task.completed,
      task.social_copy,
      task.type_metadata,
      COALESCE(
        (
          SELECT MIN(target.scheduled_for)
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.status = 'scheduled'
            AND target.scheduled_for IS NOT NULL
        ),
        (
          SELECT MIN(target.planned_publish_at)
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.planned_publish_at IS NOT NULL
        ),
        task.planned_publish_at
      ) AS effective_release_at,
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.status = 'scheduled'
            AND target.scheduled_for IS NOT NULL
        ) THEN 'confirmed_scheduled_for'
        WHEN EXISTS (
          SELECT 1
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.planned_publish_at IS NOT NULL
        ) THEN 'target_planned_publish_at'
        ELSE 'task_planned_publish_at'
      END AS release_source
    FROM public.sistema_tasks AS task
    JOIN public.sistema_projects AS project ON project.id = task.project_id
    WHERE (p_user_id IS NULL OR public.sistema_can_access_project(task.project_id, p_user_id))
      AND (p_project_id IS NULL OR task.project_id = p_project_id)
      AND (p_task_id IS NULL OR task.id = p_task_id)
      AND (p_assignee_id IS NULL OR task.assignee_id = p_assignee_id)
      AND (
        p_platform IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND lower(target.platform) = lower(p_platform)
        )
      )
  ),
  windowed AS (
    SELECT
      ct.*,
      (
        SELECT COUNT(*)
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id AND target.is_active_attempt
      ) AS total_targets,
      (
        SELECT COUNT(*)
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id AND target.is_active_attempt AND target.status = 'published'
      ) AS published_targets,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id AND target.is_active_attempt AND target.status = 'unscheduled'
      ) AS has_unscheduled_target,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id AND target.is_active_attempt AND target.status = 'failed'
      ) AS has_failed_target,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id AND target.is_active_attempt AND target.status = 'unverifiable'
      ) AS has_unverifiable_target,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = ct.task_id
          AND target.is_active_attempt
          AND target.status = 'scheduled'
          AND target.scheduled_for IS NOT NULL
          AND target.scheduled_for < now() - interval '15 minutes'
          AND (target.last_verified_at IS NULL OR target.last_verified_at < target.scheduled_for + interval '5 minutes')
      ) AS has_stale_scheduled_target,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        JOIN public.sistema_zernio_accounts AS account ON account.id = target.account_id
        WHERE target.task_id = ct.task_id
          AND target.is_active_attempt
          AND (account.needs_reconnection OR NOT account.is_active OR account.provider_removed_at IS NOT NULL)
      ) AS has_disconnected_account,
      (
        SELECT COUNT(*)
        FROM public.sistema_assets AS asset
        WHERE asset.task_id = ct.task_id AND NOT COALESCE(asset.access_revoked, false)
      ) AS asset_count,
      EXISTS (
        SELECT 1
        FROM public.sistema_assets AS asset
        WHERE asset.task_id = ct.task_id
          AND NOT COALESCE(asset.access_revoked, false)
          AND asset.approval_status = 'changes_requested'
      ) AS has_changes_requested,
      EXISTS (
        SELECT 1
        FROM public.sistema_assets AS asset
        WHERE asset.task_id = ct.task_id
          AND NOT COALESCE(asset.access_revoked, false)
          AND asset.approval_status NOT IN ('approved_final', 'published')
      ) AS has_unapproved_assets,
      EXISTS (
        SELECT 1
        FROM public.sistema_task_dependencies AS dep
        JOIN public.sistema_tasks AS blocker ON blocker.id = dep.depends_on_id
        WHERE dep.task_id = ct.task_id
          AND NOT COALESCE(blocker.completed, false)
      ) AS has_open_blockers,
      (
        NULLIF(BTRIM(ct.social_copy), '') IS NULL
        AND NULLIF(BTRIM(ct.type_metadata -> 'story' ->> 'headline'), '') IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.sistema_zernio_publications AS pub
          WHERE pub.task_id = ct.task_id
            AND pub.status <> 'cancelled'
            AND NULLIF(BTRIM(pub.content), '') IS NOT NULL
        )
      ) AS no_copy_recorded
    FROM candidate_tasks AS ct
    WHERE ct.effective_release_at IS NOT NULL
      AND ct.effective_release_at >= now() - interval '2 hours'
      AND ct.effective_release_at <= now() + make_interval(hours => GREATEST(1, LEAST(COALESCE(p_lookahead_hours, 24), 168)))
  ),
  computed AS (
    SELECT
      w.*,
      array_remove(ARRAY[
        CASE WHEN w.total_targets = 0 OR w.has_unscheduled_target THEN 'unscheduled_in_provider' END,
        CASE WHEN w.has_failed_target THEN 'target_failed' END,
        CASE WHEN w.has_unverifiable_target THEN 'target_unverifiable' END,
        CASE WHEN w.has_stale_scheduled_target THEN 'stale_sync_verification' END,
        CASE WHEN w.has_disconnected_account THEN 'account_needs_reconnection' END,
        CASE WHEN w.has_changes_requested THEN 'approval_changes_requested' END,
        CASE WHEN w.asset_count > 0 AND w.has_unapproved_assets THEN 'approval_pending' END,
        CASE WHEN w.has_open_blockers THEN 'blocking_dependencies_open' END,
        CASE WHEN w.no_copy_recorded THEN 'copy_unconfirmed_on_card' END,
        CASE WHEN w.asset_count = 0 THEN 'final_files_unconfirmed_in_system' END
      ]::TEXT[], NULL) AS reasons
    FROM windowed AS w
    WHERE NOT (w.total_targets > 0 AND w.published_targets = w.total_targets)
  )
  SELECT
    c.project_id,
    c.task_id,
    c.project_name,
    c.project_timezone,
    c.task_title,
    c.effective_release_at AS release_at,
    c.release_source,
    c.reasons AS missing_reasons,
    CASE
      WHEN c.has_failed_target OR c.has_stale_scheduled_target OR c.has_disconnected_account OR c.has_changes_requested THEN 'error'
      ELSE 'warning'
    END AS severity,
    'upcoming_req:' || c.task_id::TEXT || ':' || to_char(c.effective_release_at AT TIME ZONE c.project_timezone, 'YYYY-MM-DD') || ':' || md5(array_to_string(c.reasons, ',')) AS dedupe_key,
    'Salida próxima con requisitos pendientes en "' || left(COALESCE(c.task_title, 'Tarjeta'), 100) || '": ' || array_to_string(c.reasons, ', ') AS summary,
    jsonb_build_object(
      'release_at', c.effective_release_at,
      'release_local', private.editorial_format_local(c.effective_release_at, c.project_timezone),
      'release_source', c.release_source,
      'missing_reasons', to_jsonb(c.reasons),
      'project_name', c.project_name
    ) AS payload
  FROM computed AS c
  WHERE cardinality(c.reasons) > 0;
$editorial_upcoming_requirement_issues$;

CREATE OR REPLACE FUNCTION public.social_scan_editorial_alerts(
  p_lookahead_hours INTEGER DEFAULT 24
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $social_scan_editorial_alerts$
DECLARE
  issue_row RECORD;
  inserted_count INTEGER := 0;
BEGIN
  FOR issue_row IN
    SELECT *
    FROM private.editorial_upcoming_requirement_issues(NULL, NULL, NULL, NULL, NULL, p_lookahead_hours)
  LOOP
    INSERT INTO public.sistema_editorial_events(
      event_type,
      severity,
      project_id,
      task_id,
      dedupe_key,
      source,
      summary,
      payload,
      occurred_at
    )
    VALUES (
      'upcoming_missing_requirements',
      issue_row.severity,
      issue_row.project_id,
      issue_row.task_id,
      issue_row.dedupe_key,
      'reconciliation',
      issue_row.summary,
      issue_row.payload,
      now()
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
    IF FOUND THEN
      inserted_count := inserted_count + 1;
    END IF;
  END LOOP;

  RETURN private.social_ok(jsonb_build_object(
    'lookahead_hours', GREATEST(1, LEAST(COALESCE(p_lookahead_hours, 24), 168)),
    'alerts_created', inserted_count
  ));
END
$social_scan_editorial_alerts$;

-- Allow manual sync request for 'publications.reconcile'.
CREATE OR REPLACE FUNCTION public.social_admin_request_sync(p_actor UUID, p_kinds TEXT[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $social_admin_request_sync$
DECLARE
  kind_value TEXT;
  created INTEGER := 0;
  social_err_detail TEXT;
BEGIN
  PERFORM private.social_require_admin(p_actor);
  FOREACH kind_value IN ARRAY COALESCE(p_kinds, '{}') LOOP
    CONTINUE WHEN NOT kind_value = ANY(ARRAY[
      'inventory.reconcile',
      'health.check',
      'analytics.delta',
      'analytics.bootstrap',
      'followers.daily',
      'timeline.backfill',
      'ig_insights.refresh',
      'inbox.backfill',
      'automations.sync',
      'publications.reconcile'
    ]);
    INSERT INTO public.sistema_social_jobs(kind, dedupe_key, priority, created_by)
    VALUES (kind_value, 'manual:' || kind_value, 15, p_actor)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN created := created + 1; END IF;
  END LOOP;
  PERFORM private.social_audit(p_actor, 'admin', NULL, 'sync', NULL, 'sync.requested', jsonb_build_object('kinds', to_jsonb(p_kinds)));
  RETURN private.social_ok(jsonb_build_object('enqueued', created));
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  GET STACKED DIAGNOSTICS social_err_detail = PG_EXCEPTION_DETAIL;
  RETURN private.social_error(COALESCE(NULLIF(social_err_detail, ''), 'error'), SQLERRM);
END
$social_admin_request_sync$;

-- Silent historical backfill of existing Zernio publications (no historical
-- alerts emitted, no deadlines converted to publication dates).
DO $backfill_targets$
DECLARE
  pub_id_value UUID;
  post_id_value UUID;
BEGIN
  FOR pub_id_value IN
    SELECT pub.id
    FROM public.sistema_zernio_publications AS pub
    ORDER BY pub.created_at ASC
  LOOP
    PERFORM private.editorial_sync_targets_from_publication(pub_id_value, 'provider_sync', false, NULL, NULL);
  END LOOP;

  FOR post_id_value IN
    SELECT post.id
    FROM public.sistema_social_posts AS post
    WHERE post.publication_id IS NOT NULL AND post.task_id IS NOT NULL
  LOOP
    PERFORM private.editorial_sync_target_from_social_post(post_id_value, 'provider_analytics', false);
  END LOOP;
END
$backfill_targets$;

-- ---------------------------------------------------------------------------
-- 8. Explicit privilege revocation & grants
-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION private.mcp_hmac_sha256(TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_effective_timezone(TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_format_local(TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_parse_instant(JSONB, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_account_belongs_to_project(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.mcp_task_state_hash(public.sistema_tasks) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_append_only_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_target_snapshot(UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_target_status_rank(TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_emit_event(TEXT, TEXT, UUID, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_upsert_target_observation(UUID, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_sync_targets_from_publication(UUID, TEXT, BOOLEAN, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_sync_target_from_social_post(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_on_publication_change() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_on_social_post_change() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_on_task_schedule_changed() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_upcoming_requirement_issues(UUID, UUID, UUID, TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated, service_role;

DO $service_rpc_grants$
DECLARE
  function_signature TEXT;
BEGIN
  FOREACH function_signature IN ARRAY ARRAY[
    'public.social_apply_publication_observation(jsonb)',
    'public.social_record_publication_sync_failure(uuid,text)',
    'public.social_publications_needing_reconciliation(integer)',
    'public.social_scan_editorial_alerts(integer)',
    'public.social_admin_request_sync(uuid,text[])',
    'public.social_ingest_posts(jsonb,text,timestamptz)'
  ]
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', function_signature);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM mcp_authenticated', function_signature);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', function_signature);
  END LOOP;
END
$service_rpc_grants$;

NOTIFY pgrst, 'reload schema';
