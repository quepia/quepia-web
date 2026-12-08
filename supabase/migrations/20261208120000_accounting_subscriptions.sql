-- Suscripciones de Quepia y plan de compra de moneda.
--
-- * accounting_subscriptions guarda lo que se debita solo (software, IA,
--   dominios). No es un gasto: el gasto se crea al confirmar cada débito.
-- * Cada débito confirmado es un accounting_expenses con subscription_id y
--   period_start. El próximo débito se deriva de esos gastos y de anchor_date,
--   así que borrar o anular un gasto devuelve el período a pendiente sin
--   tocar la suscripción.
-- * private.accounting_subscription_overview calcula, por cuenta, cuánto se
--   va a debitar en el horizonte, el saldo actual y cuánto hay que comprar.
--   La web y el MCP usan la misma función.

-- ---------------------------------------------------------------------------
-- 1. Tabla
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.accounting_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL CHECK (char_length(BTRIM(name)) BETWEEN 1 AND 120),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(3) NOT NULL CHECK (currency IN ('ARS', 'USD')),
  billing_cycle VARCHAR(10) NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'yearly')),
  anchor_date DATE NOT NULL,
  account_id UUID REFERENCES public.accounting_accounts(id) ON DELETE SET NULL,
  category_id UUID REFERENCES public.accounting_expense_categories(id) ON DELETE SET NULL,
  subcategory_id UUID REFERENCES public.accounting_expense_subcategories(id) ON DELETE SET NULL,
  counterparty_id UUID REFERENCES public.accounting_counterparties(id) ON DELETE SET NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'cancelled')),
  paid_by VARCHAR(10) NOT NULL DEFAULT 'quepia'
    CHECK (paid_by IN ('quepia', 'partner')),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 2000),
  cancelled_at DATE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.accounting_subscriptions IS
  'Suscripciones con débito automático. Los débitos confirmados son accounting_expenses con subscription_id.';
COMMENT ON COLUMN public.accounting_subscriptions.anchor_date IS
  'Primer débito que se sigue. Los períodos son anchor_date + k meses (o años); los anteriores se ignoran.';
COMMENT ON COLUMN public.accounting_subscriptions.paid_by IS
  'quepia: entra en el plan de compra de moneda. partner: la paga un socio de su bolsillo y solo se muestra.';

CREATE UNIQUE INDEX IF NOT EXISTS accounting_subscriptions_live_name_idx
  ON public.accounting_subscriptions (LOWER(BTRIM(name)))
  WHERE status <> 'cancelled';

CREATE INDEX IF NOT EXISTS accounting_subscriptions_account_idx
  ON public.accounting_subscriptions(account_id);

ALTER TABLE public.accounting_expenses
  ADD COLUMN IF NOT EXISTS subscription_id UUID
    REFERENCES public.accounting_subscriptions(id) ON DELETE SET NULL;

-- Un débito por período: evita confirmar dos veces el mismo mes.
CREATE UNIQUE INDEX IF NOT EXISTS accounting_expenses_subscription_period_idx
  ON public.accounting_expenses(subscription_id, period_start)
  WHERE subscription_id IS NOT NULL;

-- La cuenta de una suscripción tiene que estar en su moneda.
CREATE OR REPLACE FUNCTION private.accounting_subscription_check()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $accounting_subscription_check$
BEGIN
  NEW.name := BTRIM(NEW.name);
  NEW.updated_at := NOW();

  IF NEW.account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.accounting_accounts AS account
    WHERE account.id = NEW.account_id
      AND account.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'La cuenta de la suscripción tiene que estar en %', NEW.currency
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'cancelled' AND NEW.cancelled_at IS NULL THEN
    NEW.cancelled_at := (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE;
  ELSIF NEW.status <> 'cancelled' THEN
    NEW.cancelled_at := NULL;
  END IF;

  RETURN NEW;
END
$accounting_subscription_check$;

DROP TRIGGER IF EXISTS accounting_subscriptions_check ON public.accounting_subscriptions;
CREATE TRIGGER accounting_subscriptions_check
  BEFORE INSERT OR UPDATE ON public.accounting_subscriptions
  FOR EACH ROW EXECUTE FUNCTION private.accounting_subscription_check();

ALTER TABLE public.accounting_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accounting_subscriptions_admin_select ON public.accounting_subscriptions;
CREATE POLICY accounting_subscriptions_admin_select
  ON public.accounting_subscriptions
  FOR SELECT TO authenticated
  USING ((SELECT public.sistema_is_admin((SELECT auth.uid()))));

DROP POLICY IF EXISTS accounting_admin_insert ON public.accounting_subscriptions;
CREATE POLICY accounting_admin_insert
  ON public.accounting_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.sistema_is_admin((SELECT auth.uid()))));

DROP POLICY IF EXISTS accounting_admin_update ON public.accounting_subscriptions;
CREATE POLICY accounting_admin_update
  ON public.accounting_subscriptions
  FOR UPDATE TO authenticated
  USING ((SELECT public.sistema_is_admin((SELECT auth.uid()))))
  WITH CHECK ((SELECT public.sistema_is_admin((SELECT auth.uid()))));

DROP POLICY IF EXISTS accounting_admin_delete ON public.accounting_subscriptions;
CREATE POLICY accounting_admin_delete
  ON public.accounting_subscriptions
  FOR DELETE TO authenticated
  USING ((SELECT public.sistema_is_admin((SELECT auth.uid()))));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_subscriptions TO authenticated;
REVOKE ALL ON public.accounting_subscriptions FROM anon;

-- ---------------------------------------------------------------------------
-- 2. Períodos y próximo débito
-- ---------------------------------------------------------------------------

-- anchor + k meses sumados desde el ancla (no encadenados), así un 31 vuelve
-- a 31 después de febrero.
CREATE OR REPLACE FUNCTION private.accounting_subscription_period(
  p_anchor DATE,
  p_cycle TEXT,
  p_index INTEGER
)
RETURNS DATE
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $accounting_subscription_period$
  SELECT (
    p_anchor + make_interval(
      months => p_index * CASE WHEN p_cycle = 'yearly' THEN 12 ELSE 1 END
    )
  )::DATE;
$accounting_subscription_period$;

-- Primer período desde el ancla que no tiene débito confirmado.
CREATE OR REPLACE FUNCTION private.accounting_subscription_next_due(
  p_subscription_id UUID
)
RETURNS DATE
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $accounting_subscription_next_due$
  WITH subscription AS (
    SELECT
      s.id,
      s.anchor_date,
      s.billing_cycle,
      (
        SELECT COUNT(*)::INTEGER
        FROM public.accounting_expenses AS e
        WHERE e.subscription_id = s.id
          AND e.period_start >= s.anchor_date
      ) AS confirmed_count
    FROM public.accounting_subscriptions AS s
    WHERE s.id = p_subscription_id
  )
  SELECT MIN(candidate.period)
  FROM subscription
  CROSS JOIN LATERAL (
    SELECT private.accounting_subscription_period(
      subscription.anchor_date,
      subscription.billing_cycle,
      k
    ) AS period
    FROM generate_series(0, subscription.confirmed_count) AS k
  ) AS candidate
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.accounting_expenses AS e
    WHERE e.subscription_id = subscription.id
      AND e.period_start = candidate.period
  );
$accounting_subscription_next_due$;

-- Un período válido es anchor + k ciclos con k >= 0.
CREATE OR REPLACE FUNCTION private.accounting_subscription_is_period(
  p_anchor DATE,
  p_cycle TEXT,
  p_period DATE
)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $accounting_subscription_is_period$
  SELECT p_period >= p_anchor AND EXISTS (
    SELECT 1
    FROM generate_series(
      0,
      GREATEST(
        0,
        ((EXTRACT(YEAR FROM p_period) - EXTRACT(YEAR FROM p_anchor)) * 12
          + EXTRACT(MONTH FROM p_period) - EXTRACT(MONTH FROM p_anchor))::INTEGER
      )
    ) AS k
    WHERE private.accounting_subscription_period(p_anchor, p_cycle, k) = p_period
  );
$accounting_subscription_is_period$;

CREATE OR REPLACE FUNCTION private.accounting_month_label(p_date DATE)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $accounting_month_label$
  SELECT (ARRAY[
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
  ])[EXTRACT(MONTH FROM p_date)::INTEGER] || ' ' || EXTRACT(YEAR FROM p_date)::INTEGER;
$accounting_month_label$;

-- ---------------------------------------------------------------------------
-- 3. Vista general y plan de compra de moneda
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.accounting_subscription_overview(
  p_horizon_days INTEGER DEFAULT 31,
  p_buffer_usd NUMERIC DEFAULT 5,
  p_buffer_ars NUMERIC DEFAULT 0,
  p_include_inactive BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE -- usa una tabla temporal
SECURITY DEFINER
SET search_path = ''
AS $accounting_subscription_overview$
DECLARE
  today_value DATE := (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE;
  horizon_end DATE;
  items_value JSONB;
  funding_value JSONB;
  totals_value JSONB;
BEGIN
  horizon_end := today_value + GREATEST(1, LEAST(COALESCE(p_horizon_days, 31), 366)) - 1;

  CREATE TEMP TABLE IF NOT EXISTS pg_temp.subscription_state (
    id UUID,
    name TEXT,
    amount NUMERIC(12, 2),
    currency TEXT,
    billing_cycle TEXT,
    anchor_date DATE,
    next_due DATE,
    account_id UUID,
    account_name TEXT,
    category_id UUID,
    category_name TEXT,
    subcategory_id UUID,
    subcategory_name TEXT,
    status TEXT,
    paid_by TEXT,
    notes TEXT,
    cancelled_at DATE,
    last_expense_id UUID,
    last_charge_date DATE,
    last_charge_amount NUMERIC(12, 2),
    last_charge_period DATE,
    due_dates DATE[]
  ) ON COMMIT DROP;
  TRUNCATE pg_temp.subscription_state;

  INSERT INTO pg_temp.subscription_state
  SELECT
    s.id,
    s.name,
    s.amount,
    s.currency,
    s.billing_cycle,
    s.anchor_date,
    next_due.value,
    s.account_id,
    account.name,
    s.category_id,
    category.name,
    s.subcategory_id,
    subcategory.name,
    s.status,
    s.paid_by,
    s.notes,
    s.cancelled_at,
    last_charge.id,
    last_charge.date,
    last_charge.amount,
    last_charge.period_start,
    CASE
      WHEN s.status <> 'active' THEN ARRAY[]::DATE[]
      ELSE ARRAY(
        SELECT private.accounting_subscription_period(s.anchor_date, s.billing_cycle, k)
        FROM generate_series(0, 400) AS k
        WHERE private.accounting_subscription_period(s.anchor_date, s.billing_cycle, k)
            BETWEEN next_due.value AND horizon_end
          AND NOT EXISTS (
            SELECT 1
            FROM public.accounting_expenses AS e
            WHERE e.subscription_id = s.id
              AND e.period_start = private.accounting_subscription_period(
                s.anchor_date, s.billing_cycle, k
              )
          )
        ORDER BY k
      )
    END
  FROM public.accounting_subscriptions AS s
  CROSS JOIN LATERAL (
    SELECT private.accounting_subscription_next_due(s.id) AS value
  ) AS next_due
  LEFT JOIN public.accounting_accounts AS account ON account.id = s.account_id
  LEFT JOIN public.accounting_expense_categories AS category ON category.id = s.category_id
  LEFT JOIN public.accounting_expense_subcategories AS subcategory ON subcategory.id = s.subcategory_id
  LEFT JOIN LATERAL (
    SELECT e.id, e.date, e.amount, e.period_start
    FROM public.accounting_expenses AS e
    WHERE e.subscription_id = s.id
    ORDER BY e.period_start DESC NULLS LAST, e.date DESC, e.created_at DESC
    LIMIT 1
  ) AS last_charge ON true
  WHERE p_include_inactive OR s.status = 'active';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object(
        'id', st.id,
        'name', st.name,
        'amount', to_char(st.amount, 'FM9999999990.00'),
        'currency', st.currency,
        'billing_cycle', st.billing_cycle,
        'monthly_equivalent', to_char(
          ROUND(st.amount / CASE WHEN st.billing_cycle = 'yearly' THEN 12 ELSE 1 END, 2),
          'FM9999999990.00'
        ),
        'anchor_date', st.anchor_date,
        'next_charge_date', CASE WHEN st.status = 'active' THEN st.next_due END,
        'days_until_next_charge', CASE WHEN st.status = 'active' THEN st.next_due - today_value END,
        'overdue', st.status = 'active' AND st.next_due < today_value,
        'charges_in_horizon', to_jsonb(st.due_dates),
        'account_id', st.account_id,
        'account_name', st.account_name,
        'category_id', st.category_id,
        'category_name', st.category_name,
        'subcategory_id', st.subcategory_id,
        'subcategory_name', st.subcategory_name,
        'status', st.status,
        'paid_by', st.paid_by,
        'notes', st.notes,
        'cancelled_at', st.cancelled_at,
        'last_charge', CASE WHEN st.last_expense_id IS NULL THEN NULL ELSE jsonb_build_object(
          'expense_id', st.last_expense_id,
          'date', st.last_charge_date,
          'amount', to_char(st.last_charge_amount, 'FM9999999990.00'),
          'period', st.last_charge_period
        ) END,
        'amount_changed', st.last_expense_id IS NOT NULL
          AND st.last_charge_amount <> st.amount
      ))
      ORDER BY
        CASE st.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
        st.next_due NULLS LAST,
        st.name
    ),
    '[]'::JSONB
  )
  INTO items_value
  FROM pg_temp.subscription_state AS st;

  -- Plan por cuenta: lo que se debita en el horizonte (incluye lo vencido sin
  -- confirmar) contra el saldo actual de la cuenta.
  WITH due AS (
    SELECT
      st.account_id,
      st.currency,
      SUM(st.amount * cardinality(st.due_dates)) AS due_total,
      MIN(st.due_dates[1]) AS first_charge,
      jsonb_agg(
        jsonb_build_object(
          'subscription_id', st.id,
          'name', st.name,
          'amount', to_char(st.amount, 'FM9999999990.00'),
          'dates', to_jsonb(st.due_dates)
        )
        ORDER BY st.due_dates[1], st.name
      ) AS charges
    FROM pg_temp.subscription_state AS st
    WHERE st.status = 'active'
      AND st.paid_by = 'quepia'
      AND cardinality(st.due_dates) > 0
    GROUP BY st.account_id, st.currency
  ),
  balances AS (
    SELECT a.id, a.name, a.currency, a.current_balance
    FROM public.get_accounting_accounts() AS a
  ),
  plan AS (
    SELECT
      due.account_id,
      COALESCE(balances.name, 'Sin cuenta asignada') AS account_name,
      due.currency,
      due.due_total,
      CASE WHEN due.currency = 'USD' THEN COALESCE(p_buffer_usd, 0) ELSE COALESCE(p_buffer_ars, 0) END AS buffer,
      CASE WHEN due.account_id IS NULL THEN 0 ELSE GREATEST(COALESCE(balances.current_balance, 0), 0) END AS balance,
      due.first_charge,
      due.charges
    FROM due
    LEFT JOIN balances ON balances.id = due.account_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object(
        'account_id', plan.account_id,
        'account_name', plan.account_name,
        'currency', plan.currency,
        'due_total', to_char(plan.due_total, 'FM9999999990.00'),
        'buffer', to_char(plan.buffer, 'FM9999999990.00'),
        'current_balance', to_char(plan.balance, 'FM9999999990.00'),
        'to_fund', to_char(GREATEST(plan.due_total + plan.buffer - plan.balance, 0), 'FM9999999990.00'),
        'to_fund_rounded', to_char(CEIL(GREATEST(plan.due_total + plan.buffer - plan.balance, 0)), 'FM9999999990'),
        'fund_before', plan.first_charge,
        'charges', plan.charges
      ))
      ORDER BY plan.currency DESC, plan.account_name
    ),
    '[]'::JSONB
  )
  INTO funding_value
  FROM plan;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'currency', totals.currency,
        'paid_by', totals.paid_by,
        'monthly_total', to_char(totals.monthly_total, 'FM9999999990.00'),
        'subscription_count', totals.subscription_count
      )
      ORDER BY totals.paid_by DESC, totals.currency DESC
    ),
    '[]'::JSONB
  )
  INTO totals_value
  FROM (
    SELECT
      st.currency,
      st.paid_by,
      SUM(ROUND(st.amount / CASE WHEN st.billing_cycle = 'yearly' THEN 12 ELSE 1 END, 2)) AS monthly_total,
      COUNT(*)::INTEGER AS subscription_count
    FROM pg_temp.subscription_state AS st
    WHERE st.status = 'active'
    GROUP BY st.currency, st.paid_by
  ) AS totals;

  RETURN jsonb_build_object(
    'as_of', today_value,
    'horizon_end', horizon_end,
    'horizon_days', horizon_end - today_value + 1,
    'items', items_value,
    'funding', funding_value,
    'monthly_totals', totals_value
  );
END
$accounting_subscription_overview$;

-- ---------------------------------------------------------------------------
-- 4. Confirmar un débito (núcleo compartido por la web y el MCP)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.accounting_subscription_record_charge(
  p_subscription_id UUID,
  p_charge_date DATE,
  p_amount NUMERIC DEFAULT NULL,
  p_account_id UUID DEFAULT NULL,
  p_period DATE DEFAULT NULL,
  p_update_amount BOOLEAN DEFAULT false,
  p_notes TEXT DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $accounting_subscription_record_charge$
DECLARE
  subscription_row public.accounting_subscriptions%ROWTYPE;
  period_value DATE;
  amount_value NUMERIC(12, 2);
  account_value UUID;
  existing_expense UUID;
  expense_id_value UUID;
  previous_amount NUMERIC(12, 2);
BEGIN
  SELECT s.* INTO subscription_row
  FROM public.accounting_subscriptions AS s
  WHERE s.id = p_subscription_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error('subscription_not_found', 'The subscription does not exist.');
  END IF;

  IF subscription_row.status = 'cancelled' THEN
    RETURN private.mcp_error(
      'subscription_cancelled',
      'The subscription is cancelled; reactivate it before confirming charges.'
    );
  END IF;

  IF p_charge_date IS NULL THEN
    RETURN private.mcp_error('invalid_date', 'The charge date is required.');
  END IF;

  period_value := COALESCE(p_period, private.accounting_subscription_next_due(subscription_row.id));
  IF NOT private.accounting_subscription_is_period(
    subscription_row.anchor_date, subscription_row.billing_cycle, period_value
  ) THEN
    RETURN private.mcp_error(
      'invalid_period',
      'period must be one of the subscription billing dates on or after its anchor.',
      jsonb_build_object(
        'anchor_date', subscription_row.anchor_date,
        'next_charge_date', private.accounting_subscription_next_due(subscription_row.id)
      )
    );
  END IF;

  SELECT e.id INTO existing_expense
  FROM public.accounting_expenses AS e
  WHERE e.subscription_id = subscription_row.id
    AND e.period_start = period_value;

  IF existing_expense IS NOT NULL THEN
    RETURN private.mcp_error(
      'already_confirmed',
      'That billing period already has a confirmed charge.',
      jsonb_build_object('expense_id', existing_expense, 'period', period_value)
    );
  END IF;

  amount_value := COALESCE(p_amount, subscription_row.amount);
  IF amount_value IS NULL OR amount_value <= 0 THEN
    RETURN private.mcp_error('invalid_amount', 'amount must be greater than zero.');
  END IF;

  account_value := COALESCE(p_account_id, subscription_row.account_id);
  IF account_value IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.accounting_accounts AS account
    WHERE account.id = account_value
      AND account.is_active
      AND account.currency = subscription_row.currency
  ) THEN
    RETURN private.mcp_error(
      'invalid_account',
      'The charge needs an active account in the subscription currency.'
    );
  END IF;

  INSERT INTO public.accounting_expenses(
    date,
    description,
    amount,
    currency,
    account_id,
    category_id,
    subcategory_id,
    counterparty_id,
    provider,
    notes,
    expense_type,
    period_start,
    subscription_id,
    classification_source,
    classification_confidence,
    created_by
  )
  VALUES (
    p_charge_date,
    subscription_row.name || ' — ' || private.accounting_month_label(period_value),
    amount_value,
    subscription_row.currency,
    account_value,
    subscription_row.category_id,
    subscription_row.subcategory_id,
    subscription_row.counterparty_id,
    subscription_row.name,
    NULLIF(BTRIM(p_notes), ''),
    'subscription',
    period_value,
    subscription_row.id,
    'subscription',
    1,
    p_user_id
  )
  RETURNING id INTO expense_id_value;

  previous_amount := subscription_row.amount;
  IF COALESCE(p_update_amount, false) AND amount_value <> subscription_row.amount THEN
    UPDATE public.accounting_subscriptions
    SET amount = amount_value
    WHERE id = subscription_row.id;
  END IF;

  RETURN private.mcp_ok(jsonb_strip_nulls(jsonb_build_object(
    'expense_id', expense_id_value,
    'subscription_id', subscription_row.id,
    'name', subscription_row.name,
    'period', period_value,
    'date', p_charge_date,
    'amount', to_char(amount_value, 'FM9999999990.00'),
    'currency', subscription_row.currency,
    'account_id', account_value,
    'subscription_amount_updated', COALESCE(p_update_amount, false) AND amount_value <> previous_amount,
    'differs_from_subscription_amount', amount_value <> previous_amount,
    'next_charge_date', private.accounting_subscription_next_due(subscription_row.id)
  )));
END
$accounting_subscription_record_charge$;

REVOKE EXECUTE ON FUNCTION private.accounting_subscription_overview(INTEGER, NUMERIC, NUMERIC, BOOLEAN) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.accounting_subscription_record_charge(UUID, DATE, NUMERIC, UUID, DATE, BOOLEAN, TEXT, UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.accounting_subscription_next_due(UUID) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 5. RPCs de la web (sesión normal, solo administradores)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_accounting_subscriptions_overview(
  p_horizon_days INTEGER DEFAULT 31,
  p_buffer_usd NUMERIC DEFAULT 5
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $get_accounting_subscriptions_overview$
BEGIN
  IF NOT public.sistema_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo administradores' USING ERRCODE = '42501';
  END IF;

  RETURN private.accounting_subscription_overview(
    p_horizon_days, p_buffer_usd, 0, true
  );
END
$get_accounting_subscriptions_overview$;

CREATE OR REPLACE FUNCTION public.accounting_confirm_subscription_charge(
  p_subscription_id UUID,
  p_charge_date DATE,
  p_amount NUMERIC DEFAULT NULL,
  p_account_id UUID DEFAULT NULL,
  p_period DATE DEFAULT NULL,
  p_update_amount BOOLEAN DEFAULT false,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $accounting_confirm_subscription_charge$
BEGIN
  IF NOT public.sistema_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo administradores' USING ERRCODE = '42501';
  END IF;

  RETURN private.accounting_subscription_record_charge(
    p_subscription_id,
    p_charge_date,
    ROUND(p_amount, 2),
    p_account_id,
    p_period,
    p_update_amount,
    p_notes,
    auth.uid()
  );
END
$accounting_confirm_subscription_charge$;

REVOKE EXECUTE ON FUNCTION public.get_accounting_subscriptions_overview(INTEGER, NUMERIC) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.accounting_confirm_subscription_charge(UUID, DATE, NUMERIC, UUID, DATE, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_accounting_subscriptions_overview(INTEGER, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_confirm_subscription_charge(UUID, DATE, NUMERIC, UUID, DATE, BOOLEAN, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPCs del MCP
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_accounting_list_subscriptions(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_subscriptions$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  horizon_value INTEGER := 31;
  buffer_value NUMERIC(12, 2) := 5;
  include_inactive BOOLEAN := false;
  overview JSONB;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['horizon_days', 'buffer_usd', 'include_inactive']
    )
  THEN
    RETURN private.mcp_error('invalid_request', 'Unknown subscription-list fields.');
  END IF;

  IF p_request ? 'horizon_days' THEN
    IF jsonb_typeof(p_request -> 'horizon_days') <> 'number'
      OR (p_request ->> 'horizon_days') !~ '^[0-9]+$'
    THEN
      RETURN private.mcp_error('invalid_horizon_days', 'horizon_days must be an integer.');
    END IF;
    horizon_value := (p_request ->> 'horizon_days')::INTEGER;
    IF horizon_value NOT BETWEEN 1 AND 366 THEN
      RETURN private.mcp_error('invalid_horizon_days', 'horizon_days must be between 1 and 366.');
    END IF;
  END IF;

  IF p_request ? 'buffer_usd' THEN
    IF jsonb_typeof(p_request -> 'buffer_usd') <> 'string'
      OR (p_request ->> 'buffer_usd') !~ '^(0|[1-9][0-9]{0,9})\.[0-9]{2}$'
    THEN
      RETURN private.mcp_error(
        'invalid_buffer_usd',
        'buffer_usd must be a decimal string with exactly two decimals.'
      );
    END IF;
    buffer_value := (p_request ->> 'buffer_usd')::NUMERIC(12, 2);
  END IF;

  IF p_request ? 'include_inactive' THEN
    IF jsonb_typeof(p_request -> 'include_inactive') <> 'boolean' THEN
      RETURN private.mcp_error('invalid_include_inactive', 'include_inactive must be a boolean.');
    END IF;
    include_inactive := (p_request ->> 'include_inactive')::BOOLEAN;
  END IF;

  authorization_result := private.mcp_authorize(
    'accounting.read',
    'mcp_accounting_list_subscriptions',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  overview := private.accounting_subscription_overview(
    horizon_value, buffer_value, 0, include_inactive
  );

  PERFORM private.mcp_audit_event(
    'accounting.subscriptions.listed',
    'mcp_accounting_list_subscriptions',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    'accounting.read',
    jsonb_build_object('result_count', jsonb_array_length(overview -> 'items'))
  );

  RETURN private.mcp_ok(overview);
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'accounting_read_failed',
      'Subscriptions could not be read.'
    );
END
$mcp_accounting_list_subscriptions$;

CREATE OR REPLACE FUNCTION public.mcp_accounting_save_subscription(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_save_subscription$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  optional_result JSONB;
  subscription_id_value UUID;
  existing public.accounting_subscriptions%ROWTYPE;
  is_update BOOLEAN;
  name_value TEXT;
  amount_value NUMERIC(12, 2);
  currency_value TEXT;
  cycle_value TEXT;
  anchor_value DATE;
  account_value UUID;
  category_value UUID;
  status_value TEXT;
  paid_by_value TEXT;
  notes_value TEXT;
  duplicate_id UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'accounting.expense.write',
    'mcp_accounting_save_subscription',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'subscription_id', 'name', 'amount', 'currency', 'billing_cycle',
        'next_charge_date', 'account_id', 'account_query', 'category_id',
        'category_query', 'status', 'paid_by', 'notes'
      ]
    )
  THEN
    RETURN private.mcp_error('invalid_request', 'Unknown subscription fields.');
  END IF;

  is_update := p_request ? 'subscription_id';

  IF is_update THEN
    subscription_id_value := private.mcp_parse_uuid(p_request ->> 'subscription_id');
    IF subscription_id_value IS NULL THEN
      RETURN private.mcp_error('invalid_subscription_id', 'subscription_id must be a UUID.');
    END IF;
    SELECT s.* INTO existing
    FROM public.accounting_subscriptions AS s
    WHERE s.id = subscription_id_value
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN private.mcp_error('subscription_not_found', 'The subscription does not exist.');
    END IF;
  ELSIF NOT (
    p_request ? 'name'
    AND p_request ? 'amount'
    AND p_request ? 'currency'
    AND p_request ? 'next_charge_date'
  ) THEN
    RETURN private.mcp_error(
      'invalid_request',
      'A new subscription needs name, amount, currency and next_charge_date.'
    );
  END IF;

  -- name
  IF p_request ? 'name' THEN
    IF jsonb_typeof(p_request -> 'name') <> 'string'
      OR char_length(BTRIM(p_request ->> 'name')) NOT BETWEEN 1 AND 120
    THEN
      RETURN private.mcp_error('invalid_name', 'name must contain 1-120 characters.');
    END IF;
    name_value := BTRIM(p_request ->> 'name');
  ELSE
    name_value := existing.name;
  END IF;

  -- amount
  IF p_request ? 'amount' THEN
    amount_value := private.mcp_money_value(p_request -> 'amount');
    IF amount_value IS NULL OR amount_value <= 0 THEN
      RETURN private.mcp_error(
        'invalid_amount',
        'amount must be a positive decimal string with exactly two decimals.'
      );
    END IF;
  ELSE
    amount_value := existing.amount;
  END IF;

  -- currency
  IF p_request ? 'currency' THEN
    currency_value := UPPER(COALESCE(p_request ->> 'currency', ''));
    IF jsonb_typeof(p_request -> 'currency') <> 'string'
      OR currency_value NOT IN ('ARS', 'USD')
    THEN
      RETURN private.mcp_error('invalid_currency', 'currency must be ARS or USD.');
    END IF;
  ELSE
    currency_value := existing.currency;
  END IF;

  -- billing_cycle
  IF p_request ? 'billing_cycle' THEN
    cycle_value := p_request ->> 'billing_cycle';
    IF jsonb_typeof(p_request -> 'billing_cycle') <> 'string'
      OR cycle_value NOT IN ('monthly', 'yearly')
    THEN
      RETURN private.mcp_error('invalid_billing_cycle', 'billing_cycle must be monthly or yearly.');
    END IF;
  ELSE
    cycle_value := COALESCE(existing.billing_cycle, 'monthly');
  END IF;

  -- next_charge_date: fija el ancla de los períodos
  IF p_request ? 'next_charge_date' THEN
    anchor_value := private.mcp_date_value(p_request -> 'next_charge_date');
    IF anchor_value IS NULL THEN
      RETURN private.mcp_error('invalid_next_charge_date', 'next_charge_date must use YYYY-MM-DD.');
    END IF;
  ELSE
    anchor_value := existing.anchor_date;
  END IF;

  -- account
  IF p_request ? 'account_id' OR p_request ? 'account_query' THEN
    reference_result := private.mcp_resolve_reference(
      'account', p_request, 'account_id', 'account_query', currency_value
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    account_value := (reference_result -> 'data' ->> 'id')::UUID;
  ELSE
    account_value := existing.account_id;
  END IF;

  IF account_value IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.accounting_accounts AS a
    WHERE a.id = account_value AND a.currency = currency_value
  ) THEN
    RETURN private.mcp_error(
      'invalid_account',
      'The account must use the subscription currency.'
    );
  END IF;

  -- category
  IF p_request ? 'category_id' OR p_request ? 'category_query' THEN
    reference_result := private.mcp_resolve_reference(
      'category', p_request, 'category_id', 'category_query'
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    category_value := (reference_result -> 'data' ->> 'id')::UUID;
  ELSIF is_update THEN
    category_value := existing.category_id;
  ELSE
    SELECT c.id INTO category_value
    FROM public.accounting_expense_categories AS c
    WHERE LOWER(c.name) = 'software'
    ORDER BY c.created_at
    LIMIT 1;
  END IF;

  -- status
  IF p_request ? 'status' THEN
    status_value := p_request ->> 'status';
    IF jsonb_typeof(p_request -> 'status') <> 'string'
      OR status_value NOT IN ('active', 'paused', 'cancelled')
    THEN
      RETURN private.mcp_error('invalid_status', 'status must be active, paused or cancelled.');
    END IF;
  ELSE
    status_value := COALESCE(existing.status, 'active');
  END IF;

  -- paid_by
  IF p_request ? 'paid_by' THEN
    paid_by_value := p_request ->> 'paid_by';
    IF jsonb_typeof(p_request -> 'paid_by') <> 'string'
      OR paid_by_value NOT IN ('quepia', 'partner')
    THEN
      RETURN private.mcp_error('invalid_paid_by', 'paid_by must be quepia or partner.');
    END IF;
  ELSE
    paid_by_value := COALESCE(existing.paid_by, 'quepia');
  END IF;

  -- notes
  IF p_request ? 'notes' THEN
    optional_result := private.mcp_optional_text(p_request, 'notes', 2000);
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    notes_value := optional_result -> 'data' ->> 'value';
  ELSE
    notes_value := existing.notes;
  END IF;

  IF status_value <> 'cancelled' THEN
    SELECT s.id INTO duplicate_id
    FROM public.accounting_subscriptions AS s
    WHERE LOWER(BTRIM(s.name)) = LOWER(name_value)
      AND s.status <> 'cancelled'
      AND s.id IS DISTINCT FROM subscription_id_value
    LIMIT 1;
    IF duplicate_id IS NOT NULL THEN
      RETURN private.mcp_error(
        'subscription_exists',
        'A live subscription with that name already exists; update it with subscription_id.',
        jsonb_build_object('subscription_id', duplicate_id)
      );
    END IF;
  END IF;

  IF is_update THEN
    UPDATE public.accounting_subscriptions
    SET
      name = name_value,
      amount = amount_value,
      currency = currency_value,
      billing_cycle = cycle_value,
      anchor_date = anchor_value,
      account_id = account_value,
      category_id = category_value,
      subcategory_id = CASE WHEN category_value IS DISTINCT FROM existing.category_id THEN NULL ELSE existing.subcategory_id END,
      status = status_value,
      paid_by = paid_by_value,
      notes = notes_value
    WHERE id = subscription_id_value;
  ELSE
    INSERT INTO public.accounting_subscriptions(
      name, amount, currency, billing_cycle, anchor_date, account_id,
      category_id, status, paid_by, notes, created_by
    )
    VALUES (
      name_value, amount_value, currency_value, cycle_value, anchor_value,
      account_value, category_value, status_value, paid_by_value, notes_value,
      (context_data ->> 'user_id')::UUID
    )
    RETURNING id INTO subscription_id_value;
  END IF;

  PERFORM private.mcp_audit_event(
    CASE WHEN is_update THEN 'accounting.subscription.updated' ELSE 'accounting.subscription.created' END,
    'mcp_accounting_save_subscription',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    'accounting.expense.write',
    jsonb_build_object('subscription_id', subscription_id_value)
  );

  RETURN private.mcp_ok(jsonb_strip_nulls(jsonb_build_object(
    'subscription_id', subscription_id_value,
    'created', NOT is_update,
    'name', name_value,
    'amount', to_char(amount_value, 'FM9999999990.00'),
    'currency', currency_value,
    'billing_cycle', cycle_value,
    'anchor_date', anchor_value,
    'next_charge_date', CASE WHEN status_value = 'active'
      THEN private.accounting_subscription_next_due(subscription_id_value) END,
    'account_id', account_value,
    'category_id', category_value,
    'status', status_value,
    'paid_by', paid_by_value
  )));
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'accounting.subscription.save_failed',
      'mcp_accounting_save_subscription',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      NULL,
      'accounting.expense.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'subscription_save_failed',
      'The subscription could not be saved.'
    );
END
$mcp_accounting_save_subscription$;

-- Confirma un débito como gasto. Pasa por el registro de operaciones del MCP
-- (tipo accounting.create_expense), así accounting_void_operation lo puede
-- anular y el período vuelve a quedar pendiente.
CREATE OR REPLACE FUNCTION public.mcp_accounting_confirm_subscription_charge(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_confirm_subscription_charge$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  optional_result JSONB;
  idempotency_uuid UUID;
  subscription_id_value UUID;
  subscription_row public.accounting_subscriptions%ROWTYPE;
  charge_date DATE;
  period_value DATE;
  amount_value NUMERIC(12, 2);
  account_value UUID;
  update_amount BOOLEAN := false;
  notes_value TEXT;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  charge_result JSONB;
BEGIN
  authorization_result := private.mcp_authorize(
    'accounting.expense.write',
    'mcp_accounting_confirm_subscription_charge',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key', 'subscription_id', 'date', 'amount', 'period',
        'account_id', 'account_query', 'update_subscription_amount', 'notes'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'subscription_id'
      AND p_request ? 'date'
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, subscription_id and date are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error('invalid_idempotency_key', 'idempotency_key must be a UUID.');
  END IF;

  subscription_id_value := private.mcp_parse_uuid(p_request ->> 'subscription_id');
  IF subscription_id_value IS NULL THEN
    RETURN private.mcp_error('invalid_subscription_id', 'subscription_id must be a UUID.');
  END IF;

  SELECT s.* INTO subscription_row
  FROM public.accounting_subscriptions AS s
  WHERE s.id = subscription_id_value;
  IF NOT FOUND THEN
    RETURN private.mcp_error('subscription_not_found', 'The subscription does not exist.');
  END IF;

  charge_date := private.mcp_date_value(p_request -> 'date');
  IF charge_date IS NULL THEN
    RETURN private.mcp_error('invalid_date', 'date must use YYYY-MM-DD.');
  END IF;

  IF p_request ? 'period' THEN
    period_value := private.mcp_date_value(p_request -> 'period');
    IF period_value IS NULL THEN
      RETURN private.mcp_error('invalid_period', 'period must use YYYY-MM-DD.');
    END IF;
  ELSE
    period_value := private.accounting_subscription_next_due(subscription_id_value);
  END IF;

  IF p_request ? 'amount' THEN
    amount_value := private.mcp_money_value(p_request -> 'amount');
    IF amount_value IS NULL OR amount_value <= 0 THEN
      RETURN private.mcp_error(
        'invalid_amount',
        'amount must be a positive decimal string with exactly two decimals.'
      );
    END IF;
  ELSE
    amount_value := subscription_row.amount;
  END IF;

  IF p_request ? 'account_id' OR p_request ? 'account_query' THEN
    reference_result := private.mcp_resolve_reference(
      'account', p_request, 'account_id', 'account_query', subscription_row.currency
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    account_value := (reference_result -> 'data' ->> 'id')::UUID;
  ELSE
    account_value := subscription_row.account_id;
  END IF;

  IF p_request ? 'update_subscription_amount' THEN
    IF jsonb_typeof(p_request -> 'update_subscription_amount') <> 'boolean' THEN
      RETURN private.mcp_error(
        'invalid_update_subscription_amount',
        'update_subscription_amount must be a boolean.'
      );
    END IF;
    update_amount := (p_request ->> 'update_subscription_amount')::BOOLEAN;
  END IF;

  optional_result := private.mcp_optional_text(p_request, 'notes', 2000);
  IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN optional_result;
  END IF;
  notes_value := optional_result -> 'data' ->> 'value';

  normalized_payload := jsonb_strip_nulls(jsonb_build_object(
    'source', 'subscription_charge',
    'subscription_id', subscription_id_value,
    'date', to_char(charge_date, 'YYYY-MM-DD'),
    'period', to_char(period_value, 'YYYY-MM-DD'),
    'amount', to_char(amount_value, 'FM9999999990.00'),
    'currency', subscription_row.currency,
    'account_id', account_value,
    'update_subscription_amount', update_amount,
    'notes', notes_value
  ));

  open_result := private.mcp_direct_operation_open(
    context_data,
    'accounting.create_expense',
    'accounting.expense.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_write_risk(amount_value, subscription_row.currency, charge_date)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  charge_result := private.accounting_subscription_record_charge(
    subscription_id_value,
    charge_date,
    amount_value,
    account_value,
    period_value,
    update_amount,
    notes_value,
    (context_data ->> 'user_id')::UUID
  );

  IF NOT COALESCE((charge_result ->> 'ok')::BOOLEAN, false) THEN
    PERFORM private.mcp_direct_operation_fail(
      operation_id_value,
      COALESCE(charge_result #>> '{error,code}', 'subscription_charge_failed')
    );
    RETURN charge_result;
  END IF;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'accounting_expenses',
    (charge_result #>> '{data,expense_id}')::UUID,
    charge_result -> 'data'
  );

  PERFORM private.mcp_audit_event(
    'accounting.subscription.charge_confirmed',
    'mcp_accounting_confirm_subscription_charge',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'accounting.expense.write',
    jsonb_build_object(
      'subscription_id', subscription_id_value,
      'expense_id', charge_result #>> '{data,expense_id}',
      'idempotency_key', idempotency_uuid
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'accounting.subscription.charge_failed',
      'mcp_accounting_confirm_subscription_charge',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      operation_id_value,
      'accounting.expense.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'subscription_charge_failed',
      'The charge could not be recorded.'
    );
END
$mcp_accounting_confirm_subscription_charge$;

REVOKE EXECUTE ON FUNCTION public.mcp_accounting_list_subscriptions(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_save_subscription(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_confirm_subscription_charge(JSONB) FROM PUBLIC, anon, authenticated;

DO $subscription_mcp_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_list_subscriptions(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_save_subscription(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_confirm_subscription_charge(JSONB) TO mcp_authenticated;
  END IF;
END
$subscription_mcp_grants$;

-- ---------------------------------------------------------------------------
-- 7. Allowlist de PostgREST para tokens OAuth: suma las tres RPC nuevas.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_postgrest_pre_request()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  raw_client_id TEXT := NULLIF(auth.jwt() ->> 'client_id', '');
  client_id_value UUID;
  jwt_role TEXT := COALESCE(auth.jwt() ->> 'role', '');
  request_path TEXT;
  request_method TEXT;
BEGIN
  IF raw_client_id IS NULL THEN
    IF jwt_role = 'mcp_authenticated' THEN
      RAISE EXCEPTION
        'The isolated MCP role requires a valid OAuth client_id'
        USING ERRCODE = '42501';
    END IF;

    RETURN;
  END IF;

  client_id_value := private.mcp_parse_uuid(raw_client_id);
  IF client_id_value IS NULL
    OR jwt_role <> 'mcp_authenticated'
  THEN
    RAISE EXCEPTION
      'OAuth requests require the isolated MCP database role'
      USING ERRCODE = '42501';
  END IF;

  request_path := NULLIF(
    pg_catalog.current_setting('request.path', true),
    ''
  );
  request_method := NULLIF(
    UPPER(pg_catalog.current_setting('request.method', true)),
    ''
  );

  IF request_path IS NULL OR request_method IS NULL THEN
    RAISE EXCEPTION
      'PostgREST request metadata is required for OAuth requests'
      USING ERRCODE = '42501';
  END IF;

  request_path := pg_catalog.ltrim(request_path, '/');

  IF request_method <> 'POST'
    OR request_path <> ALL (
      ARRAY[
        'rpc/mcp_get_context',
        'rpc/mcp_accounting_list_accounts',
        'rpc/mcp_accounting_list_expenses',
        'rpc/mcp_accounting_list_recent_operations',
        'rpc/mcp_accounting_record_expense',
        'rpc/mcp_accounting_record_income',
        'rpc/mcp_accounting_record_transfer',
        'rpc/mcp_accounting_void_operation',
        'rpc/mcp_accounting_list_subscriptions',
        'rpc/mcp_accounting_save_subscription',
        'rpc/mcp_accounting_confirm_subscription_charge',
        'rpc/accounting_invoice_begin',
        'rpc/accounting_invoice_complete',
        'rpc/accounting_invoice_store',
        'rpc/accounting_invoice_set_snapshot',
        'rpc/accounting_credit_note_begin',
        'rpc/accounting_credit_note_complete',
        'rpc/invoicing_settings_get',
        'rpc/mcp_tasks_list_projects',
        'rpc/mcp_tasks_list_columns',
        'rpc/mcp_tasks_list_members',
        'rpc/mcp_tasks_search_tasks',
        'rpc/mcp_tasks_get_task',
        'rpc/mcp_tasks_create_task',
        'rpc/mcp_tasks_create_tasks_batch',
        'rpc/mcp_tasks_update_task',
        'rpc/mcp_tasks_add_subtasks',
        'rpc/mcp_tasks_update_subtask',
        'rpc/mcp_tasks_set_dependencies',
        'rpc/mcp_tasks_add_links',
        'rpc/mcp_tasks_create_column',
        'rpc/mcp_tasks_create_project',
        'rpc/mcp_tasks_post_update',
        'rpc/mcp_tasks_list_recent_operations',
        'rpc/mcp_tasks_void_operation',
        'rpc/mcp_intelligence_get_project_context',
        'rpc/mcp_social_list_scopes',
        'rpc/mcp_social_get_metric_definitions',
        'rpc/mcp_social_get_data_coverage',
        'rpc/mcp_social_get_overview',
        'rpc/mcp_social_get_timeseries',
        'rpc/mcp_social_compare_periods',
        'rpc/mcp_social_rank_posts',
        'rpc/mcp_social_get_post_performance',
        'rpc/mcp_social_compare_formats',
        'rpc/mcp_social_get_attention_metrics',
        'rpc/social_publish_authorize'
      ]::TEXT[]
    )
  THEN
    RAISE EXCEPTION
      'OAuth Data API access is limited to the MCP machine RPC allowlist'
      USING ERRCODE = '42501';
  END IF;
END
$function$;
