-- Lecturas contables para agentes y marcar un cobro pendiente como pagado
-- (auditoría del MCP, 2026-12-29).
--
-- * Listas de cobros, facturas, categorías y contrapartes: solo lectura, con
--   filtros, paginado y respuestas livianas.
-- * mcp_accounting_mark_income_paid cambia un cobro pendiente que ya existe, con
--   clave de idempotencia; anularlo lo devuelve a su estado anterior.
-- * No modifica movimientos ni comprobantes existentes.

-- ---------------------------------------------------------------------------
-- 1. Tipo de operación nuevo
-- ---------------------------------------------------------------------------

-- Se amplía la restricción vigente en vez de reescribir la lista entera, para
-- no perder tipos que otra migración haya sumado.
DO $operation_type$
DECLARE
  definition TEXT;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(con.oid)
  INTO STRICT definition
  FROM pg_catalog.pg_constraint AS con
  WHERE con.conrelid = 'private.mcp_operations'::regclass
    AND con.conname = 'mcp_operations_operation_type_allowed';

  IF position('accounting.mark_income_paid' IN definition) = 0 THEN
    IF position('ARRAY[' IN definition) = 0 THEN
      RAISE EXCEPTION 'Unexpected operation type constraint';
    END IF;
    ALTER TABLE private.mcp_operations
      DROP CONSTRAINT mcp_operations_operation_type_allowed;
    EXECUTE 'ALTER TABLE private.mcp_operations ADD CONSTRAINT mcp_operations_operation_type_allowed '
      || replace(definition, 'ARRAY[', 'ARRAY[''accounting.mark_income_paid''::text, ');
  END IF;
END
$operation_type$;

-- ---------------------------------------------------------------------------
-- 2. Filtros comunes de las listas
-- ---------------------------------------------------------------------------

-- Valida las claves pedidas y devuelve los filtros ya normalizados. Los valores
-- posibles de status, invoice_status y kind los acota cada lista.
CREATE OR REPLACE FUNCTION private.mcp_accounting_list_filters(
  p_request JSONB,
  p_allowed TEXT[],
  p_enums JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_filters$
DECLARE
  request JSONB := COALESCE(p_request, '{}'::JSONB);
  filters JSONB := '{}'::JSONB;
  field TEXT;
  value JSONB;
  text_value TEXT;
  cursor_value JSONB;
BEGIN
  IF jsonb_typeof(request) <> 'object'
    OR NOT private.mcp_json_has_only_keys(request, p_allowed)
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Unknown list fields. Allowed: ' || array_to_string(p_allowed, ', ') || '.'
    );
  END IF;

  FOR field, value IN SELECT entry.key, entry.value FROM jsonb_each(request) AS entry LOOP
    CONTINUE WHEN jsonb_typeof(value) = 'null';
    text_value := value #>> '{}';

    IF field = 'page_size' THEN
      IF jsonb_typeof(value) <> 'number' OR text_value !~ '^[0-9]{1,3}$'
        OR text_value::INTEGER NOT BETWEEN 1 AND 100
      THEN
        RETURN private.mcp_error('invalid_page_size', 'page_size must be an integer between 1 and 100.');
      END IF;
    ELSIF field LIKE 'include_%' THEN
      IF jsonb_typeof(value) <> 'boolean' THEN
        RETURN private.mcp_error('invalid_' || field, field || ' must be a boolean.');
      END IF;
    ELSIF jsonb_typeof(value) <> 'string' THEN
      RETURN private.mcp_error('invalid_' || field, field || ' must be a string.');
    ELSIF field IN ('date_from', 'date_to') THEN
      IF private.mcp_date_value(value) IS NULL THEN
        RETURN private.mcp_error('invalid_' || field, field || ' must use YYYY-MM-DD.');
      END IF;
    ELSIF field = 'period' THEN
      IF text_value !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' THEN
        RETURN private.mcp_error('invalid_period', 'period must use YYYY-MM.');
      END IF;
    ELSIF field LIKE '%\_id' THEN
      IF private.mcp_parse_uuid(text_value) IS NULL THEN
        RETURN private.mcp_error('invalid_' || field, field || ' must be a UUID.');
      END IF;
    ELSIF field = 'currency' THEN
      text_value := upper(text_value);
      IF text_value NOT IN ('ARS', 'USD') THEN
        RETURN private.mcp_error('invalid_currency', 'currency must be ARS or USD.');
      END IF;
      value := to_jsonb(text_value);
    ELSIF field = 'query' THEN
      text_value := lower(btrim(text_value));
      IF char_length(text_value) NOT BETWEEN 1 AND 200 THEN
        RETURN private.mcp_error('invalid_query', 'query must have between 1 and 200 characters.');
      END IF;
      value := to_jsonb(text_value);
    ELSIF field = 'cursor' THEN
      cursor_value := private.mcp_decode_cursor(text_value);
      IF cursor_value IS NULL
        OR jsonb_typeof(cursor_value) <> 'object'
        OR jsonb_typeof(cursor_value -> 'sort') IS DISTINCT FROM 'string'
        OR private.mcp_parse_uuid(cursor_value ->> 'id') IS NULL
      THEN
        RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
      END IF;
      value := cursor_value;
    ELSIF p_enums ? field THEN
      IF NOT (p_enums -> field) ? text_value THEN
        RETURN private.mcp_error(
          'invalid_' || field,
          field || ' must be one of: ' || (
            SELECT string_agg(option, ', ') FROM jsonb_array_elements_text(p_enums -> field) AS option
          ) || '.'
        );
      END IF;
    ELSE
      RETURN private.mcp_error('invalid_request', 'Unknown list field.');
    END IF;

    filters := filters || jsonb_build_object(field, value);
  END LOOP;

  IF filters ->> 'date_from' > filters ->> 'date_to' THEN
    RETURN private.mcp_error('invalid_date_range', 'date_from must not be later than date_to.');
  END IF;

  RETURN private.mcp_ok(filters);
END
$mcp_accounting_list_filters$;

-- Arma la página con una fila de más para saber si sigue, y audita la lectura.
CREATE OR REPLACE FUNCTION private.mcp_accounting_list_page(
  p_context JSONB,
  p_action TEXT,
  p_rows JSONB,
  p_limit INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_page$
DECLARE
  has_more_value BOOLEAN := jsonb_array_length(p_rows) > p_limit;
  items_value JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(entry.value -> 'item' ORDER BY entry.ordinality), '[]'::JSONB)
  INTO items_value
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS entry(value, ordinality)
  WHERE entry.ordinality <= p_limit;

  PERFORM private.mcp_audit_event(
    'accounting.' || replace(p_action, 'mcp_accounting_list_', '') || '.listed',
    p_action,
    'success',
    (p_context ->> 'user_id')::UUID,
    (p_context ->> 'client_id')::UUID,
    (p_context ->> 'session_id')::UUID,
    NULL,
    'accounting.read',
    jsonb_build_object('result_count', jsonb_array_length(items_value), 'has_more', has_more_value)
  );

  RETURN private.mcp_ok(jsonb_strip_nulls(jsonb_build_object(
    'items', items_value,
    'count', jsonb_array_length(items_value),
    'page_size', p_limit,
    'has_more', has_more_value,
    'next_cursor', CASE WHEN has_more_value THEN
      private.mcp_encode_cursor(p_rows -> (p_limit - 1) -> 'cursor')
    END
  )));
END
$mcp_accounting_list_page$;

CREATE OR REPLACE FUNCTION private.mcp_accounting_voucher_label(
  p_class TEXT,
  p_sales_point INTEGER,
  p_number BIGINT
)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $mcp_accounting_voucher_label$
  SELECT p_class || ' ' || lpad(p_sales_point::TEXT, 5, '0') || '-' || lpad(p_number::TEXT, 8, '0');
$mcp_accounting_voucher_label$;

REVOKE EXECUTE ON FUNCTION private.mcp_accounting_list_filters(JSONB, TEXT[], JSONB) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.mcp_accounting_list_page(JSONB, TEXT, JSONB, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.mcp_accounting_voucher_label(TEXT, INTEGER, BIGINT) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Listas
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_accounting_list_incomes(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_incomes$
DECLARE
  authorization_result JSONB;
  filters JSONB;
  page_limit INTEGER;
  rows_value JSONB;
BEGIN
  authorization_result := private.mcp_authorize('accounting.read', 'mcp_accounting_list_incomes', 'read');
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  filters := private.mcp_accounting_list_filters(
    p_request,
    ARRAY['date_from', 'date_to', 'period', 'status', 'invoice_status', 'account_id', 'project_id', 'currency', 'query', 'page_size', 'cursor'],
    '{"status": ["pending", "paid", "overdue", "cancelled"], "invoice_status": ["none", "manual", "in_progress", "authorized", "conflict", "credited"]}'::JSONB
  );
  IF NOT COALESCE((filters ->> 'ok')::BOOLEAN, false) THEN
    RETURN filters;
  END IF;
  filters := filters -> 'data';
  page_limit := COALESCE((filters ->> 'page_size')::INTEGER, 25);

  WITH payments AS (
    SELECT
      payment.id,
      payment.status,
      payment.amount,
      payment.currency,
      payment.payment_method,
      payment.payment_date,
      payment.expected_payment_date,
      payment.notes,
      payment.account_id,
      payment.project_id,
      NULLIF(btrim(payment.invoice_number), '') AS manual_number,
      COALESCE(project.nombre, payment.client_name) AS client,
      account.name AS account_name,
      to_char(make_date(payment.year, payment.month, 1), 'YYYY-MM') AS period,
      -- La fecha que ordena: la real si se cobró; si no, la prevista o el mes.
      COALESCE(
        payment.payment_date,
        payment.expected_payment_date,
        make_date(payment.year, payment.month, 1)
      ) AS sort_date,
      invoice.id AS invoice_id,
      invoice.status AS invoice_row_status,
      private.mcp_accounting_voucher_label(
        invoice.voucher_class, invoice.sales_point, invoice.voucher_number
      ) AS voucher
    FROM public.accounting_client_payments AS payment
    LEFT JOIN public.sistema_projects AS project ON project.id = payment.project_id
    LEFT JOIN public.accounting_accounts AS account ON account.id = payment.account_id
    LEFT JOIN LATERAL (
      SELECT candidate.*
      FROM public.accounting_invoices AS candidate
      WHERE candidate.payment_id = payment.id
        AND candidate.environment = 'production'
        AND candidate.status NOT IN ('rejected', 'discarded')
      ORDER BY (candidate.status = 'credited'), candidate.created_at DESC
      LIMIT 1
    ) AS invoice ON true
  ),
  labeled AS (
    SELECT
      payments.*,
      CASE
        WHEN invoice_row_status IN ('pending', 'indeterminate') THEN 'in_progress'
        WHEN invoice_row_status IS NOT NULL THEN invoice_row_status
        WHEN manual_number IS NOT NULL THEN 'manual'
        ELSE 'none'
      END AS invoice_status
    FROM payments
  ),
  page AS (
    SELECT labeled.*
    FROM labeled
    WHERE (filters ->> 'date_from' IS NULL OR sort_date >= (filters ->> 'date_from')::DATE)
      AND (filters ->> 'date_to' IS NULL OR sort_date <= (filters ->> 'date_to')::DATE)
      AND (filters ->> 'period' IS NULL OR period = filters ->> 'period')
      AND (filters ->> 'status' IS NULL OR status = filters ->> 'status')
      AND (filters ->> 'invoice_status' IS NULL OR invoice_status = filters ->> 'invoice_status')
      AND (filters ->> 'account_id' IS NULL OR account_id = (filters ->> 'account_id')::UUID)
      AND (filters ->> 'project_id' IS NULL OR project_id = (filters ->> 'project_id')::UUID)
      AND (filters ->> 'currency' IS NULL OR currency = filters ->> 'currency')
      AND (
        filters ->> 'query' IS NULL
        OR position(filters ->> 'query' IN lower(concat_ws(' ', client, notes, manual_number, voucher))) > 0
      )
      AND (
        NOT filters ? 'cursor'
        OR (sort_date, id) < (
          (filters #>> '{cursor,sort}')::DATE, (filters #>> '{cursor,id}')::UUID
        )
      )
    ORDER BY sort_date DESC, id DESC
    LIMIT page_limit + 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'cursor', jsonb_build_object('sort', page.sort_date::TEXT, 'id', page.id),
      'item', jsonb_strip_nulls(jsonb_build_object(
        'payment_id', page.id,
        'status', page.status,
        'client', page.client,
        'project_id', page.project_id,
        'amount', to_char(page.amount, 'FM9999999990.00'),
        'currency', page.currency,
        'period', page.period,
        'payment_date', page.payment_date,
        'expected_payment_date', page.expected_payment_date,
        'account_id', page.account_id,
        'account_name', page.account_name,
        'payment_method', page.payment_method,
        'notes', left(NULLIF(btrim(page.notes), ''), 200),
        'invoice_status', page.invoice_status,
        'invoice_id', page.invoice_id,
        'invoice_number', COALESCE(page.voucher, page.manual_number)
      ))
    )
    ORDER BY page.sort_date DESC, page.id DESC
  ), '[]'::JSONB)
  INTO rows_value
  FROM page;

  RETURN private.mcp_accounting_list_page(
    authorization_result -> 'data', 'mcp_accounting_list_incomes', rows_value, page_limit
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error('accounting_read_failed', 'The list could not be read.');
END
$mcp_accounting_list_incomes$;

CREATE OR REPLACE FUNCTION public.mcp_accounting_list_invoices(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_invoices$
DECLARE
  authorization_result JSONB;
  filters JSONB;
  page_limit INTEGER;
  rows_value JSONB;
BEGIN
  authorization_result := private.mcp_authorize('accounting.read', 'mcp_accounting_list_invoices', 'read');
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  filters := private.mcp_accounting_list_filters(
    p_request,
    ARRAY['date_from', 'date_to', 'status', 'payment_id', 'project_id', 'query', 'include_receiver', 'page_size', 'cursor'],
    '{"status": ["pending", "authorized", "rejected", "indeterminate", "conflict", "discarded", "credited"]}'::JSONB
  );
  IF NOT COALESCE((filters ->> 'ok')::BOOLEAN, false) THEN
    RETURN filters;
  END IF;
  filters := filters -> 'data';
  page_limit := COALESCE((filters ->> 'page_size')::INTEGER, 25);

  WITH invoices AS (
    SELECT
      invoice.*,
      COALESCE(project.nombre, payment.client_name) AS client,
      private.mcp_accounting_voucher_label(
        invoice.voucher_class, invoice.sales_point, invoice.voucher_number
      ) AS voucher
    FROM public.accounting_invoices AS invoice
    JOIN public.accounting_client_payments AS payment ON payment.id = invoice.payment_id
    LEFT JOIN public.sistema_projects AS project ON project.id = payment.project_id
    WHERE invoice.environment = 'production'
      AND (filters ->> 'project_id' IS NULL OR payment.project_id = (filters ->> 'project_id')::UUID)
  ),
  page AS (
    SELECT invoices.*
    FROM invoices
    WHERE (filters ->> 'date_from' IS NULL OR voucher_date >= (filters ->> 'date_from')::DATE)
      AND (filters ->> 'date_to' IS NULL OR voucher_date <= (filters ->> 'date_to')::DATE)
      -- Sin filtro quedan afuera los intentos que no llegaron a ser factura.
      AND CASE
        WHEN filters ? 'status' THEN status = filters ->> 'status'
        ELSE status NOT IN ('rejected', 'discarded')
      END
      AND (filters ->> 'payment_id' IS NULL OR payment_id = (filters ->> 'payment_id')::UUID)
      AND (
        filters ->> 'query' IS NULL
        OR position(filters ->> 'query' IN lower(concat_ws(' ', client, receiver_name, description, voucher))) > 0
      )
      AND (
        NOT filters ? 'cursor'
        OR (voucher_date, id) < (
          (filters #>> '{cursor,sort}')::DATE, (filters #>> '{cursor,id}')::UUID
        )
      )
    ORDER BY voucher_date DESC, id DESC
    LIMIT page_limit + 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'cursor', jsonb_build_object('sort', page.voucher_date::TEXT, 'id', page.id),
      'item', jsonb_strip_nulls(jsonb_build_object(
        'invoice_id', page.id,
        'payment_id', page.payment_id,
        'status', page.status,
        'number', page.voucher,
        'voucher_date', page.voucher_date,
        'client', page.client,
        'amount', to_char(page.amount_cents / 100.0, 'FM9999999990.00'),
        'currency', page.currency,
        'description', page.description,
        'service_from', page.service_from,
        'service_to', page.service_to,
        'credited_amount', CASE WHEN notes.credited_cents > 0 THEN
          to_char(notes.credited_cents / 100.0, 'FM9999999990.00') END,
        'credit_notes', notes.items,
        'receiver', CASE WHEN COALESCE((filters ->> 'include_receiver')::BOOLEAN, false) THEN
          jsonb_build_object(
            'condition', page.receiver_condition,
            'doc_type', page.receiver_doc_type,
            'doc_number', page.receiver_doc_number,
            'name', page.receiver_name
          ) END
      ))
    )
    ORDER BY page.voucher_date DESC, page.id DESC
  ), '[]'::JSONB)
  INTO rows_value
  FROM page
  LEFT JOIN LATERAL (
    SELECT
      sum(note.amount_cents) FILTER (WHERE note.status = 'authorized') AS credited_cents,
      jsonb_agg(
        jsonb_build_object(
          'credit_note_id', note.id,
          'status', note.status,
          'number', private.mcp_accounting_voucher_label(
            note.voucher_class, note.sales_point, note.voucher_number
          ),
          'voucher_date', note.voucher_date,
          'amount', to_char(note.amount_cents / 100.0, 'FM9999999990.00')
        )
        ORDER BY note.created_at
      ) AS items
    FROM public.accounting_credit_notes AS note
    WHERE note.invoice_id = page.id
      AND note.status NOT IN ('rejected', 'discarded')
  ) AS notes ON true;

  RETURN private.mcp_accounting_list_page(
    authorization_result -> 'data', 'mcp_accounting_list_invoices', rows_value, page_limit
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error('accounting_read_failed', 'The list could not be read.');
END
$mcp_accounting_list_invoices$;

CREATE OR REPLACE FUNCTION public.mcp_accounting_list_categories(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_categories$
DECLARE
  authorization_result JSONB;
  filters JSONB;
  page_limit INTEGER;
  rows_value JSONB;
BEGIN
  authorization_result := private.mcp_authorize('accounting.read', 'mcp_accounting_list_categories', 'read');
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  filters := private.mcp_accounting_list_filters(
    p_request,
    ARRAY['query', 'page_size', 'cursor'],
    '{}'::JSONB
  );
  IF NOT COALESCE((filters ->> 'ok')::BOOLEAN, false) THEN
    RETURN filters;
  END IF;
  filters := filters -> 'data';
  page_limit := COALESCE((filters ->> 'page_size')::INTEGER, 100);

  WITH page AS (
    SELECT
      category.id,
      category.name,
      category.description,
      lower(category.name) AS sort_name,
      subcategories.items AS subcategories
    FROM public.accounting_expense_categories AS category
    LEFT JOIN LATERAL (
      SELECT
        jsonb_agg(
          jsonb_build_object('subcategory_id', subcategory.id, 'name', subcategory.name)
          ORDER BY subcategory.name
        ) AS items,
        string_agg(subcategory.name, ' ') AS names
      FROM public.accounting_expense_subcategories AS subcategory
      WHERE subcategory.category_id = category.id
    ) AS subcategories ON true
    WHERE (
        filters ->> 'query' IS NULL
        OR position(
          filters ->> 'query'
          IN lower(concat_ws(' ', category.name, category.description, subcategories.names))
        ) > 0
      )
      AND (
        NOT filters ? 'cursor'
        OR (lower(category.name), category.id)
          > (filters #>> '{cursor,sort}', (filters #>> '{cursor,id}')::UUID)
      )
    ORDER BY lower(category.name), category.id
    LIMIT page_limit + 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'cursor', jsonb_build_object('sort', page.sort_name, 'id', page.id),
      'item', jsonb_strip_nulls(jsonb_build_object(
        'category_id', page.id,
        'name', page.name,
        'description', page.description,
        'subcategories', page.subcategories
      ))
    )
    ORDER BY page.sort_name, page.id
  ), '[]'::JSONB)
  INTO rows_value
  FROM page;

  RETURN private.mcp_accounting_list_page(
    authorization_result -> 'data', 'mcp_accounting_list_categories', rows_value, page_limit
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error('accounting_read_failed', 'The list could not be read.');
END
$mcp_accounting_list_categories$;

CREATE OR REPLACE FUNCTION public.mcp_accounting_list_counterparties(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_list_counterparties$
DECLARE
  authorization_result JSONB;
  filters JSONB;
  page_limit INTEGER;
  rows_value JSONB;
BEGIN
  authorization_result := private.mcp_authorize('accounting.read', 'mcp_accounting_list_counterparties', 'read');
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  filters := private.mcp_accounting_list_filters(
    p_request,
    ARRAY['query', 'kind', 'include_inactive', 'page_size', 'cursor'],
    '{"kind": ["team_member", "freelancer", "vendor", "partner", "other"]}'::JSONB
  );
  IF NOT COALESCE((filters ->> 'ok')::BOOLEAN, false) THEN
    RETURN filters;
  END IF;
  filters := filters -> 'data';
  page_limit := COALESCE((filters ->> 'page_size')::INTEGER, 50);

  WITH page AS (
    SELECT
      counterparty.id,
      counterparty.name,
      counterparty.kind,
      counterparty.is_active,
      lower(counterparty.name) AS sort_name
    FROM public.accounting_counterparties AS counterparty
    WHERE (counterparty.is_active OR COALESCE((filters ->> 'include_inactive')::BOOLEAN, false))
      AND (filters ->> 'kind' IS NULL OR counterparty.kind = filters ->> 'kind')
      AND (
        filters ->> 'query' IS NULL
        OR position(filters ->> 'query' IN lower(counterparty.name)) > 0
      )
      AND (
        NOT filters ? 'cursor'
        OR (lower(counterparty.name), counterparty.id)
          > (filters #>> '{cursor,sort}', (filters #>> '{cursor,id}')::UUID)
      )
    ORDER BY lower(counterparty.name), counterparty.id
    LIMIT page_limit + 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'cursor', jsonb_build_object('sort', page.sort_name, 'id', page.id),
      'item', jsonb_build_object(
        'counterparty_id', page.id,
        'name', page.name,
        'kind', page.kind,
        'is_active', page.is_active
      )
    )
    ORDER BY page.sort_name, page.id
  ), '[]'::JSONB)
  INTO rows_value
  FROM page;

  RETURN private.mcp_accounting_list_page(
    authorization_result -> 'data', 'mcp_accounting_list_counterparties', rows_value, page_limit
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error('accounting_read_failed', 'The list could not be read.');
END
$mcp_accounting_list_counterparties$;

-- ---------------------------------------------------------------------------
-- 4. Cobro pendiente → pagado
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_accounting_mark_income_paid(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_mark_income_paid$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  idempotency_uuid UUID;
  payment_id_value UUID;
  paid_date DATE;
  payment_row public.accounting_client_payments%ROWTYPE;
  existing_operation private.mcp_operations%ROWTYPE;
  request_value JSONB;
  reference_result JSONB;
  account_id_value UUID;
  method_result JSONB;
  method_value TEXT;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'accounting.income.write',
    'mcp_accounting_mark_income_paid',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['idempotency_key', 'payment_id', 'date', 'account_id', 'account_query', 'payment_method']
    )
    OR NOT (p_request ? 'idempotency_key' AND p_request ? 'payment_id' AND p_request ? 'date')
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, payment_id and date are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error('invalid_idempotency_key', 'idempotency_key must be a UUID.');
  END IF;
  payment_id_value := private.mcp_parse_uuid(p_request ->> 'payment_id');
  IF payment_id_value IS NULL THEN
    RETURN private.mcp_error('invalid_payment_id', 'payment_id must be a UUID.');
  END IF;
  paid_date := private.mcp_date_value(p_request -> 'date');
  IF paid_date IS NULL THEN
    RETURN private.mcp_error('invalid_date', 'date must use YYYY-MM-DD.');
  END IF;

  method_result := private.mcp_optional_text(p_request, 'payment_method', 50);
  IF NOT COALESCE((method_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN method_result;
  END IF;
  method_value := method_result -> 'data' ->> 'value';

  -- Bloquear el cobro ordena los pedidos simultáneos sobre la misma fila.
  SELECT * INTO payment_row
  FROM public.accounting_client_payments AS payment
  WHERE payment.id = payment_id_value
  FOR UPDATE;

  request_value := jsonb_strip_nulls(jsonb_build_object(
    'payment_id', payment_id_value,
    'date', paid_date,
    'account_id', p_request -> 'account_id',
    'account_query', p_request -> 'account_query',
    'payment_method', method_value
  ));

  -- El reintento se resuelve antes de mirar el estado: el cobro ya figura pagado.
  SELECT * INTO existing_operation
  FROM private.mcp_operations AS operation
  WHERE operation.user_id = (context_data ->> 'user_id')::UUID
    AND operation.client_id = (context_data ->> 'client_id')::UUID
    AND operation.operation_type = 'accounting.mark_income_paid'
    AND operation.idempotency_key = idempotency_uuid::TEXT
    AND operation.status IN ('committed', 'voided');
  IF FOUND THEN
    IF existing_operation.normalized_payload -> 'request' IS DISTINCT FROM request_value THEN
      RETURN private.mcp_error(
        'idempotency_conflict',
        'The idempotency key already belongs to a different record.',
        jsonb_build_object('operation_id', existing_operation.id)
      );
    END IF;
    RETURN private.mcp_ok(
      private.mcp_direct_operation_view(existing_operation.id)
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  IF payment_row.id IS NULL THEN
    RETURN private.mcp_error(
      'payment_not_found',
      'No existe un cobro con ese payment_id. Buscalo con accounting_list_incomes.'
    );
  END IF;
  IF payment_row.status = 'paid' THEN
    RETURN private.mcp_error(
      'already_paid',
      'Ese cobro ya figura como pagado: no hay nada que registrar.',
      jsonb_strip_nulls(jsonb_build_object(
        'payment_id', payment_row.id,
        'payment_date', payment_row.payment_date
      ))
    );
  END IF;
  IF payment_row.status IS NULL OR payment_row.status NOT IN ('pending', 'overdue') THEN
    RETURN private.mcp_error(
      'income_not_pending',
      'Solo un cobro pendiente o vencido se puede marcar como pagado. Este está cancelado: revisalo en Contabilidad.',
      jsonb_build_object('payment_id', payment_row.id, 'status', payment_row.status)
    );
  END IF;
  -- El saldo cuenta los cobros pagados sin mirar la fecha: una fecha futura
  -- mostraría plata que todavía no entró.
  IF paid_date > (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE THEN
    RETURN private.mcp_error('invalid_date', 'date is in the future: the payment has not been received yet.');
  END IF;

  account_id_value := payment_row.account_id;
  IF p_request ? 'account_id' OR p_request ? 'account_query' THEN
    reference_result := private.mcp_resolve_reference(
      'account', p_request, 'account_id', 'account_query', payment_row.currency
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    account_id_value := (reference_result -> 'data' ->> 'id')::UUID;
  END IF;
  IF account_id_value IS NULL THEN
    RETURN private.mcp_error(
      'account_required',
      'Este cobro no tiene cuenta asignada: indicá en qué cuenta entró con account_id o account_query.'
    );
  END IF;
  method_value := COALESCE(method_value, payment_row.payment_method);

  normalized_payload := jsonb_strip_nulls(jsonb_build_object(
    'payment_id', payment_row.id,
    'date', paid_date,
    'amount', to_char(payment_row.amount, 'FM9999999990.00'),
    'currency', payment_row.currency,
    'account_id', account_id_value,
    'project_id', payment_row.project_id,
    'client_name', payment_row.client_name,
    'payment_method', method_value,
    'request', request_value
  ));

  open_result := private.mcp_direct_operation_open(
    context_data,
    'accounting.mark_income_paid',
    'accounting.income.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_write_risk(payment_row.amount, payment_row.currency, paid_date)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  UPDATE public.accounting_client_payments AS payment
  SET
    status = 'paid',
    payment_date = paid_date,
    account_id = account_id_value,
    payment_method = method_value
  WHERE payment.id = payment_row.id;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'accounting_client_payments',
    payment_row.id,
    jsonb_build_object(
      'payment_id', payment_row.id,
      'status', 'paid',
      'date', paid_date,
      'amount', to_char(payment_row.amount, 'FM9999999990.00'),
      'currency', payment_row.currency,
      'account_id', account_id_value,
      'previous', jsonb_build_object(
        'status', payment_row.status,
        'payment_date', payment_row.payment_date,
        'account_id', payment_row.account_id,
        'payment_method', payment_row.payment_method
      )
    )
  );

  PERFORM private.mcp_audit_event(
    'accounting.income.marked_paid',
    'mcp_accounting_mark_income_paid',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'accounting.income.write',
    jsonb_build_object('payment_id', payment_row.id, 'idempotency_key', idempotency_uuid)
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'accounting.income.mark_paid_failed',
      'mcp_accounting_mark_income_paid',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      NULL,
      'accounting.income.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error('income_mark_paid_failed', 'The income could not be marked as paid.');
END
$mcp_accounting_mark_income_paid$;

-- ---------------------------------------------------------------------------
-- 5. Anular: volver un cobro a su estado anterior
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mcp_accounting_void_block(
  p_operation private.mcp_operations
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_void_block$
DECLARE
  payload JSONB := p_operation.normalized_payload;
  current_row JSONB;
  expected JSONB;
  changes JSONB;
  touched BOOLEAN;
  -- El débito de una suscripción arma la descripción y la categoría solo: el
  -- registro no las guarda, así que no se puede asegurar que sigan iguales.
  is_subscription BOOLEAN := payload ->> 'source' IS NOT DISTINCT FROM 'subscription_charge';
  invoice_row public.accounting_invoices%ROWTYPE;
  invoice_label TEXT;
BEGIN
  IF p_operation.entity_table = 'accounting_expenses' THEN
    SELECT to_jsonb(expense) INTO current_row
    FROM public.accounting_expenses AS expense
    WHERE expense.id = p_operation.entity_id
    FOR UPDATE;

    IF is_subscription THEN
      expected := jsonb_build_object(
        'date', payload -> 'date',
        'amount', payload -> 'amount',
        'currency', payload -> 'currency',
        'account_id', payload -> 'account_id',
        'notes', payload -> 'notes',
        'period_start', payload -> 'period',
        'subscription_id', payload -> 'subscription_id',
        'expense_type', 'subscription',
        'project_id', NULL,
        'receipt_url', NULL
      );
    ELSE
      expected := jsonb_build_object(
        'date', payload -> 'date',
        'description', payload -> 'description',
        'amount', payload -> 'amount',
        'currency', payload -> 'currency',
        'account_id', payload -> 'account_id',
        'category_id', payload -> 'category_id',
        'counterparty_id', payload -> 'counterparty_id',
        'project_id', payload -> 'project_id',
        'notes', payload -> 'notes',
        'subcategory_id', NULL,
        'provider', NULL,
        'receipt_url', NULL,
        'expense_type', NULL,
        'period_start', NULL,
        'subscription_id', NULL
      );
    END IF;
  ELSIF p_operation.entity_table = 'accounting_client_payments' THEN
    SELECT to_jsonb(payment) INTO current_row
    FROM public.accounting_client_payments AS payment
    WHERE payment.id = p_operation.entity_id
    FOR UPDATE;

    SELECT * INTO invoice_row
    FROM public.accounting_invoices AS invoice
    WHERE invoice.payment_id = p_operation.entity_id
      AND invoice.environment = 'production'
      AND invoice.status NOT IN ('rejected', 'discarded')
    ORDER BY (invoice.status = 'credited'), invoice.created_at DESC
    LIMIT 1;

    IF FOUND THEN
      invoice_label := COALESCE(
        invoice_row.voucher_class || ' '
          || lpad(invoice_row.sales_point::TEXT, 5, '0') || '-'
          || lpad(invoice_row.voucher_number::TEXT, 8, '0'),
        'sin número todavía'
      );
      RETURN private.mcp_error(
        'payment_has_invoice',
        CASE
          WHEN invoice_row.status = 'authorized' THEN
            'No se anuló: este cobro tiene la factura ' || invoice_label
              || ' autorizada en ARCA. Para corregirla hay que emitir una nota de crédito (accounting_issue_credit_note con ese invoice_id, o desde el cobro en Contabilidad). El cobro no se borra porque respalda el comprobante.'
          WHEN invoice_row.status = 'credited' THEN
            'No se anuló: este cobro respalda la factura ' || invoice_label
              || ' y su nota de crédito, que son comprobantes fiscales y no se borran. Si el cobro no corresponde, cambiá su estado en Contabilidad → Ingresos.'
          WHEN invoice_row.status = 'conflict' THEN
            'No se anuló: la factura de este cobro quedó en conflicto con ARCA y una persona tiene que revisarla.'
          ELSE
            'No se anuló: este cobro tiene una factura enviada a ARCA sin confirmar. Repetí accounting_issue_invoice con el mismo payment_id para conocer el resultado y después decidí.'
        END,
        jsonb_strip_nulls(jsonb_build_object(
          'payment_id', p_operation.entity_id,
          'invoice_id', invoice_row.id,
          'invoice_status', invoice_row.status,
          'voucher_number', invoice_row.voucher_number
        ))
      );
    END IF;

    -- Marcar como cobrado se deshace volviendo a los valores anteriores: solo
    -- importa que esos campos sigan como los dejó la operación.
    IF p_operation.operation_type = 'accounting.mark_income_paid' THEN
      expected := jsonb_build_object(
        'status', 'paid',
        'payment_date', payload -> 'date',
        'account_id', payload -> 'account_id',
        'payment_method', payload -> 'payment_method'
      );
    ELSE
    expected := jsonb_build_object(
      'amount', payload -> 'amount',
      'currency', payload -> 'currency',
      'status', payload -> 'status',
      'account_id', payload -> 'account_id',
      'project_id', payload -> 'project_id',
      'client_name', payload -> 'client_name',
      'payment_method', payload -> 'payment_method',
      'invoice_number', payload -> 'invoice_number',
      'notes', payload -> 'notes',
      'year', split_part(payload ->> 'period', '-', 1)::INTEGER,
      'month', split_part(payload ->> 'period', '-', 2)::INTEGER,
      'payment_date', CASE WHEN payload ->> 'status' = 'paid' THEN payload ->> 'date' END,
      'expected_payment_date', CASE WHEN payload ->> 'status' = 'pending' THEN payload ->> 'date' END
    );
    END IF;
  ELSIF p_operation.entity_table = 'accounting_transfers' THEN
    SELECT to_jsonb(transfer) INTO current_row
    FROM public.accounting_transfers AS transfer
    WHERE transfer.id = p_operation.entity_id
    FOR UPDATE;

    expected := jsonb_build_object(
      'date', payload -> 'date',
      'amount', payload -> 'amount',
      'currency', payload -> 'currency',
      'from_account_id', payload -> 'from_account_id',
      'to_account_id', payload -> 'to_account_id',
      'exchange_rate', payload -> 'exchange_rate',
      'commission', payload -> 'commission',
      'tax', payload -> 'tax',
      'notes', payload -> 'notes'
    );
  ELSE
    RETURN NULL;
  END IF;

  -- Alguien ya borró la fila desde la web: anular solo cierra la operación.
  IF current_row IS NULL
    OR COALESCE(pg_catalog.current_setting('quepia.void_confirm_edited', true), '') = 'on'
  THEN
    RETURN NULL;
  END IF;

  -- Las transferencias no guardan fecha de edición: se comparan siempre.
  touched := NOT (current_row ? 'updated_at')
    OR (current_row ->> 'updated_at')::TIMESTAMPTZ > (current_row ->> 'created_at')::TIMESTAMPTZ;
  IF NOT COALESCE(touched, false) THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object(
      'field', field.key,
      'recorded', field.value,
      'current', current_row -> field.key
    )
    ORDER BY field.key
  )
  INTO changes
  FROM jsonb_each(expected) AS field
  WHERE CASE
    WHEN field.key IN ('amount', 'exchange_rate', 'commission', 'tax') THEN
      COALESCE((expected ->> field.key)::NUMERIC, 0)
        <> COALESCE((current_row ->> field.key)::NUMERIC, 0)
    ELSE
      NULLIF(expected ->> field.key, '') IS DISTINCT FROM NULLIF(current_row ->> field.key, '')
  END;

  IF changes IS NULL AND NOT is_subscription THEN
    RETURN NULL;
  END IF;

  IF p_operation.operation_type = 'accounting.mark_income_paid' THEN
    RETURN private.mcp_error(
      'record_edited_after',
      'No se anuló: alguien editó este cobro después de marcarlo como pagado (cambió: '
        || (
          SELECT string_agg(change ->> 'field', ', ')
          FROM jsonb_array_elements(changes) AS change
        )
        || '). Mostrale las diferencias al usuario y, si igual quiere volverlo a su estado anterior, repetí con confirm_edited en true.',
      jsonb_strip_nulls(jsonb_build_object(
        'entity_table', p_operation.entity_table,
        'entity_id', p_operation.entity_id,
        'edited_at', current_row -> 'updated_at',
        'changes', changes
      ))
    );
  END IF;

  RETURN private.mcp_error(
    'record_edited_after',
    'No se anuló: alguien editó este movimiento después de registrarlo'
      || COALESCE(
        ' (cambió: ' || (
          SELECT string_agg(change ->> 'field', ', ')
          FROM jsonb_array_elements(changes) AS change
        ) || ')',
        ''
      )
      || '. Anularlo borra también esos cambios. Mostrale las diferencias al usuario y, si igual quiere borrarlo, repetí con confirm_edited en true o eliminalo desde Contabilidad.',
    jsonb_strip_nulls(jsonb_build_object(
      'entity_table', p_operation.entity_table,
      'entity_id', p_operation.entity_id,
      'edited_at', current_row -> 'updated_at',
      'changes', COALESCE(changes, '[]'::JSONB)
    ))
  );
END
$mcp_accounting_void_block$;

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
  accounting_block JSONB;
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
    IF operation_row.operation_type LIKE 'accounting.%' THEN
      accounting_block := private.mcp_accounting_void_block(operation_row);
      IF accounting_block IS NOT NULL THEN
        PERFORM private.mcp_audit_event(
          operation_row.operation_type || '.void_denied',
          'mcp_void_direct_operation',
          'denied',
          p_user_id,
          p_client_id,
          p_session_id,
          operation_row.id,
          operation_row.capability,
          jsonb_build_object('reason', accounting_block #>> '{error,code}', 'source', p_source)
        );
        RETURN accounting_block;
      END IF;
    END IF;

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
    ELSIF operation_row.operation_type = 'accounting.mark_income_paid' THEN
      -- El cobro existía antes de la operación: vuelve a como estaba, no se borra.
      UPDATE public.accounting_client_payments AS payment
      SET
        status = operation_row.result -> 'previous' ->> 'status',
        payment_date = (operation_row.result -> 'previous' ->> 'payment_date')::DATE,
        account_id = (operation_row.result -> 'previous' ->> 'account_id')::UUID,
        payment_method = operation_row.result -> 'previous' ->> 'payment_method'
      WHERE payment.id = operation_row.entity_id;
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
-- 6. Lista de RPC permitidas: versión vigente + 5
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
        'rpc/mcp_accounting_list_incomes',
        'rpc/mcp_accounting_list_invoices',
        'rpc/mcp_accounting_list_categories',
        'rpc/mcp_accounting_list_counterparties',
        'rpc/mcp_accounting_mark_income_paid',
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
        'rpc/social_publish_authorize',
        'rpc/mcp_editorial_get_calendar',
        'rpc/mcp_editorial_list_undated',
        'rpc/mcp_editorial_get_task_publications',
        'rpc/mcp_editorial_list_events',
        'rpc/mcp_editorial_link_publication',
        'rpc/mcp_tasks_preview_batch_update',
        'rpc/mcp_tasks_apply_batch_update'
      ]::TEXT[]
    )
  THEN
    RAISE EXCEPTION
      'OAuth Data API access is limited to the MCP machine RPC allowlist'
      USING ERRCODE = '42501';
  END IF;
END
$function$;

-- ---------------------------------------------------------------------------
-- 7. Permisos
-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.mcp_accounting_list_incomes(JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_list_invoices(JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_list_categories(JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_list_counterparties(JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.mcp_accounting_mark_income_paid(JSONB) FROM PUBLIC, anon, authenticated, service_role;

DO $accounting_reads_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_list_incomes(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_list_invoices(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_list_categories(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_list_counterparties(JSONB) TO mcp_authenticated;
    GRANT EXECUTE ON FUNCTION public.mcp_accounting_mark_income_paid(JSONB) TO mcp_authenticated;
  END IF;
END
$accounting_reads_grants$;

NOTIFY pgrst, 'reload schema';
