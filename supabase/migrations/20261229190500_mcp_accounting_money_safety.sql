-- Contabilidad y facturación por MCP: arreglos de riesgo de dinero.
--
-- * Notas de crédito con clave por intento: un reintento devuelve la misma
--   nota y un pedido distinto se rechaza en vez de retomar la anterior.
-- * Débito de suscripción: la clave se resuelve antes que el período.
-- * Plan de compra: un saldo negativo se suma a lo que hay que fondear.
-- * Un cobro con número de factura manual no se vuelve a facturar.
-- * Anular avisa si el movimiento se editó después o si tiene comprobantes.
--
-- No modifica movimientos ni comprobantes. Las firmas no cambian.

-- ---------------------------------------------------------------------------
-- 1. Notas de crédito: clave por intento
-- ---------------------------------------------------------------------------

-- idempotency_key identifica la nota ante el SDK de ARCA; request_key es la
-- clave que manda quien pide. Las notas anteriores quedan sin clave.
ALTER TABLE public.accounting_credit_notes
  ADD COLUMN request_key UUID;

COMMENT ON COLUMN public.accounting_credit_notes.request_key IS
  'Clave de idempotencia del pedido (web o MCP). Null en notas pedidas sin clave.';

-- Una nota rechazada o descartada no emitió nada: su clave se puede reusar.
CREATE UNIQUE INDEX accounting_credit_notes_request_key_idx
  ON public.accounting_credit_notes(request_key)
  WHERE request_key IS NOT NULL AND status NOT IN ('rejected', 'discarded');

CREATE OR REPLACE FUNCTION public.accounting_credit_note_begin(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $accounting_credit_note_begin$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  invoice_row public.accounting_invoices%ROWTYPE;
  existing_note public.accounting_credit_notes%ROWTYPE;
  new_note public.accounting_credit_notes%ROWTYPE;
  mode_value TEXT := p_request ->> 'mode';
  amount_value BIGINT;
  credited_value BIGINT;
  description_value TEXT := NULLIF(btrim(COALESCE(p_request ->> 'description', '')), '');
  voucher_date_value DATE;
  note_id_value UUID := gen_random_uuid();
  request_key_value UUID := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  confirm_repeat_value BOOLEAN := COALESCE(p_request -> 'confirm_repeat' = 'true'::JSONB, false);
  matched_by_key BOOLEAN := false;
  existing_details JSONB;
BEGIN
  authorization_result := private.invoicing_authorize('accounting_credit_note_begin', true);
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'invoice_id', 'environment', 'mode', 'amount_cents', 'description',
        'voucher_date', 'idempotency_key', 'confirm_repeat'
      ]
    )
    OR private.mcp_parse_uuid(p_request ->> 'invoice_id') IS NULL
    OR p_request ->> 'environment' NOT IN ('test', 'production')
    OR mode_value NOT IN ('total', 'partial')
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'invoice_id, environment and mode (total or partial) are required.'
    );
  END IF;

  IF description_value IS NULL OR char_length(description_value) > 500 THEN
    RETURN private.mcp_error(
      'invalid_request',
      'description is required and must be at most 500 characters.'
    );
  END IF;

  IF (p_request ? 'idempotency_key') AND request_key_value IS NULL THEN
    RETURN private.mcp_error('invalid_idempotency_key', 'idempotency_key must be a UUID.');
  END IF;

  IF mode_value = 'partial' THEN
    IF jsonb_typeof(p_request -> 'amount_cents') IS DISTINCT FROM 'number'
      OR (p_request ->> 'amount_cents') !~ '^[0-9]{1,15}$'
      OR (p_request ->> 'amount_cents')::BIGINT <= 0
    THEN
      RETURN private.mcp_error('invalid_amount', 'amount_cents must be a positive integer.');
    END IF;
    amount_value := (p_request ->> 'amount_cents')::BIGINT;
  END IF;

  BEGIN
    voucher_date_value := (p_request ->> 'voucher_date')::DATE;
  EXCEPTION
    WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN private.mcp_error('invalid_request', 'Dates must use YYYY-MM-DD.');
  END;

  SELECT * INTO invoice_row
  FROM public.accounting_invoices AS invoice
  WHERE invoice.id = (p_request ->> 'invoice_id')::UUID
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error('invoice_not_found', 'The invoice does not exist.');
  END IF;
  IF invoice_row.environment <> p_request ->> 'environment' THEN
    RETURN private.mcp_error(
      'environment_mismatch',
      'The invoice belongs to another ARCA environment.'
    );
  END IF;

  -- La factura bloqueada ordena los pedidos simultáneos. Primero se busca la
  -- clave del intento; después, cualquier nota sin confirmar de esta factura.
  IF request_key_value IS NOT NULL THEN
    SELECT * INTO existing_note
    FROM public.accounting_credit_notes AS note
    WHERE note.request_key = request_key_value
      AND note.status NOT IN ('rejected', 'discarded');
    matched_by_key := FOUND;
  END IF;

  IF NOT matched_by_key THEN
    SELECT * INTO existing_note
    FROM public.accounting_credit_notes AS note
    WHERE note.invoice_id = invoice_row.id
      AND note.status IN ('pending', 'indeterminate');
  END IF;

  -- Una nota total ya autorizada es única por factura: repetir el pedido sin
  -- clave devuelve esa misma.
  IF existing_note.id IS NULL AND request_key_value IS NULL AND mode_value = 'total' THEN
    SELECT * INTO existing_note
    FROM public.accounting_credit_notes AS note
    WHERE note.invoice_id = invoice_row.id
      AND note.status = 'authorized'
      AND note.mode = 'total';
    IF FOUND THEN
      RETURN private.mcp_ok(
        jsonb_build_object(
          'credit_note', to_jsonb(existing_note),
          'invoice', to_jsonb(invoice_row),
          'resumed', false,
          'already_authorized', true
        )
      );
    END IF;
  END IF;

  IF existing_note.id IS NOT NULL THEN
    existing_details := jsonb_strip_nulls(
      jsonb_build_object(
        'credit_note_id', existing_note.id,
        'invoice_id', existing_note.invoice_id,
        'status', existing_note.status,
        'mode', existing_note.mode,
        'amount_cents', existing_note.amount_cents,
        'description', existing_note.description,
        'voucher_date', existing_note.voucher_date,
        'idempotency_key', existing_note.request_key
      )
    );

    IF existing_note.invoice_id <> invoice_row.id
      OR existing_note.mode <> mode_value
      OR (mode_value = 'partial' AND existing_note.amount_cents <> amount_value)
      OR existing_note.description <> description_value
      OR (voucher_date_value IS NOT NULL AND existing_note.voucher_date <> voucher_date_value)
      OR (NOT matched_by_key AND existing_note.request_key <> request_key_value)
    THEN
      RETURN private.mcp_error(
        CASE WHEN matched_by_key THEN 'idempotency_conflict' ELSE 'credit_note_in_progress' END,
        CASE WHEN matched_by_key
          THEN 'Esa clave ya se usó para otra nota de crédito ('
          ELSE 'Hay una nota de crédito sin confirmar en esta factura ('
        END
          || CASE existing_note.mode WHEN 'total' THEN 'total' ELSE 'parcial' END
          || ' de $ ' || to_char(existing_note.amount_cents / 100.0, 'FM9999999999990.00')
          || ', «' || existing_note.description || '», fecha ' || existing_note.voucher_date
          || ') y este pedido es distinto. No se emitió nada. '
          || CASE WHEN matched_by_key
            THEN 'Para otra nota usá una clave nueva.'
            ELSE 'Primero repetí ese mismo pedido'
              || COALESCE(' con idempotency_key ' || existing_note.request_key, '')
              || ' para confirmar su resultado; después pedí la otra.'
          END,
        existing_details
      );
    END IF;

    IF existing_note.status = 'conflict' THEN
      RETURN private.mcp_error(
        'credit_note_conflict',
        'ARCA tiene otro comprobante en el número reservado para esta nota. Una persona tiene que revisarlo antes de reintentar.',
        existing_details
      );
    END IF;

    IF existing_note.request_key IS NULL AND request_key_value IS NOT NULL THEN
      UPDATE public.accounting_credit_notes AS note
      SET request_key = request_key_value
      WHERE note.id = existing_note.id
      RETURNING * INTO existing_note;
    END IF;

    RETURN private.mcp_ok(
      jsonb_build_object(
        'credit_note', to_jsonb(existing_note),
        'invoice', to_jsonb(invoice_row),
        'resumed', existing_note.status IN ('pending', 'indeterminate'),
        'already_authorized', existing_note.status = 'authorized'
      )
    );
  END IF;

  IF invoice_row.status <> 'authorized' THEN
    RETURN private.mcp_error(
      'invoice_not_creditable',
      'Only an authorized invoice that is not fully credited can receive a credit note.'
    );
  END IF;

  SELECT COALESCE(sum(note.amount_cents), 0) INTO credited_value
  FROM public.accounting_credit_notes AS note
  WHERE note.invoice_id = invoice_row.id
    AND note.status IN ('authorized', 'conflict');

  IF mode_value = 'total' THEN
    IF credited_value > 0 THEN
      RETURN private.mcp_error(
        'invoice_partially_credited',
        'The invoice already has credit notes; credit the remaining amount with a partial note.'
      );
    END IF;
    amount_value := invoice_row.amount_cents;
  END IF;

  IF credited_value + amount_value > invoice_row.amount_cents THEN
    RETURN private.mcp_error(
      'amount_exceeds_invoice',
      'The credit notes would exceed the invoice total.',
      jsonb_build_object(
        'invoice_amount_cents', invoice_row.amount_cents,
        'credited_amount_cents', credited_value,
        'available_amount_cents', invoice_row.amount_cents - credited_value
      )
    );
  END IF;

  -- Dos parciales por el mismo importe pueden ser legítimas, pero también son
  -- la huella de un reintento cuya respuesta se perdió. Sin clave no hay forma
  -- de distinguirlas; con clave nueva, alcanza con mirar las recientes.
  IF mode_value = 'partial' AND NOT (confirm_repeat_value AND request_key_value IS NOT NULL) THEN
    SELECT * INTO existing_note
    FROM public.accounting_credit_notes AS note
    WHERE note.invoice_id = invoice_row.id
      AND note.status = 'authorized'
      AND note.mode = 'partial'
      AND note.amount_cents = amount_value
      AND (
        request_key_value IS NULL
        OR note.authorized_at > clock_timestamp() - INTERVAL '15 minutes'
      )
    ORDER BY note.authorized_at DESC
    LIMIT 1;

    IF FOUND THEN
      RETURN private.mcp_error(
        'possible_duplicate_credit_note',
        'Esta factura ya tiene autorizada una nota de crédito por ese mismo importe: '
          || COALESCE(existing_note.voucher_class, 'C') || ' '
          || lpad(existing_note.sales_point::TEXT, 5, '0') || '-'
          || lpad(existing_note.voucher_number::TEXT, 8, '0')
          || ' («' || existing_note.description || '»). No se emitió nada. '
          || 'Si era un reintento, esa es la nota. Si de verdad hace falta otra igual, pedila con una idempotency_key nueva y confirm_repeat en true.',
        jsonb_build_object(
          'credit_note_id', existing_note.id,
          'voucher_number', existing_note.voucher_number,
          'cae', existing_note.cae,
          'amount_cents', existing_note.amount_cents,
          'description', existing_note.description,
          'authorized_at', existing_note.authorized_at
        )
      );
    END IF;
  END IF;

  voucher_date_value := COALESCE(
    voucher_date_value,
    (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE
  );

  BEGIN
    INSERT INTO public.accounting_credit_notes(
      id,
      invoice_id,
      environment,
      status,
      idempotency_key,
      request_key,
      mode,
      amount_cents,
      description,
      voucher_date,
      sales_point,
      created_via,
      mcp_client_id,
      created_by
    )
    VALUES (
      note_id_value,
      invoice_row.id,
      invoice_row.environment,
      'pending',
      'credit-note:' || note_id_value::TEXT,
      request_key_value,
      mode_value,
      amount_value,
      description_value,
      voucher_date_value,
      invoice_row.sales_point,
      context_data ->> 'via',
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      (context_data ->> 'user_id')::UUID
    )
    RETURNING * INTO new_note;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN private.mcp_error(
        'idempotency_conflict',
        'Esa clave se está usando para otra nota de crédito. No se emitió nada; usá una clave nueva para cada nota.'
      );
  END;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'credit_note', to_jsonb(new_note),
      'invoice', to_jsonb(invoice_row),
      'resumed', false,
      'already_authorized', false
    )
  );
END
$accounting_credit_note_begin$;

-- ---------------------------------------------------------------------------
-- 2. Factura: no duplicar un número cargado a mano
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.accounting_invoice_begin(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $accounting_invoice_begin$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  payment_row public.accounting_client_payments%ROWTYPE;
  existing_invoice public.accounting_invoices%ROWTYPE;
  new_invoice public.accounting_invoices%ROWTYPE;
  environment_value TEXT := p_request ->> 'environment';
  receiver JSONB := p_request -> 'receiver';
  receiver_condition_value TEXT;
  doc_type_value TEXT;
  doc_number_value TEXT;
  receiver_name_value TEXT;
  description_value TEXT := NULLIF(btrim(COALESCE(p_request ->> 'description', '')), '');
  invoice_id_value UUID := gen_random_uuid();
  voucher_date_value DATE;
  service_from_value DATE;
  service_to_value DATE;
BEGIN
  authorization_result := private.invoicing_authorize('accounting_invoice_begin', true);
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'payment_id',
        'environment',
        'sales_point',
        'issuer_condition',
        'voucher_date',
        'service_from',
        'service_to',
        'payment_due_date',
        'receiver',
        'description'
      ]
    )
    OR private.mcp_parse_uuid(p_request ->> 'payment_id') IS NULL
    OR environment_value NOT IN ('test', 'production')
    OR jsonb_typeof(receiver) <> 'object'
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'payment_id, environment and receiver are required.'
    );
  END IF;

  IF char_length(description_value) > 500 THEN
    RETURN private.mcp_error('invalid_request', 'description must be at most 500 characters.');
  END IF;

  SELECT * INTO payment_row
  FROM public.accounting_client_payments AS payment
  WHERE payment.id = (p_request ->> 'payment_id')::UUID
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error('payment_not_found', 'The payment does not exist.');
  END IF;
  IF payment_row.status <> 'paid' THEN
    RETURN private.mcp_error('payment_not_paid', 'Only received payments can be invoiced.');
  END IF;
  IF payment_row.currency <> 'ARS' THEN
    RETURN private.mcp_error(
      'unsupported_currency',
      'Only ARS payments can be invoiced for now.'
    );
  END IF;

  SELECT * INTO existing_invoice
  FROM public.accounting_invoices AS invoice
  WHERE invoice.payment_id = payment_row.id
    AND invoice.environment = environment_value
    AND invoice.status NOT IN ('rejected', 'discarded', 'credited')
  ORDER BY invoice.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF existing_invoice.status = 'conflict' THEN
      RETURN private.mcp_error(
        'invoice_conflict',
        'ARCA reported another voucher in the reserved number. A person must review it before retrying.',
        jsonb_build_object('invoice', to_jsonb(existing_invoice))
      );
    END IF;
    RETURN private.mcp_ok(
      jsonb_build_object(
        'invoice', to_jsonb(existing_invoice),
        'resumed', existing_invoice.status IN ('pending', 'indeterminate'),
        'already_authorized', existing_invoice.status = 'authorized'
      )
    );
  END IF;

  -- Un número cargado a mano es una factura que ya existe fuera del sistema:
  -- emitir otra la duplicaría en ARCA y además pisaría ese número.
  IF environment_value = 'production'
    AND NULLIF(btrim(COALESCE(payment_row.invoice_number, '')), '') IS NOT NULL
  THEN
    RETURN private.mcp_error(
      'manual_invoice_exists',
      'Este cobro ya tiene cargado a mano el número de factura '
        || btrim(payment_row.invoice_number)
        || '. No se emitió nada. Si ese número está mal, borralo del cobro en Contabilidad → Ingresos y volvé a pedir la factura.',
      jsonb_build_object('invoice_number', btrim(payment_row.invoice_number))
    );
  END IF;

  receiver_condition_value := receiver ->> 'condition';
  doc_type_value := NULLIF(receiver ->> 'doc_type', '');
  doc_number_value := NULLIF(regexp_replace(COALESCE(receiver ->> 'doc_number', ''), '[^0-9]', '', 'g'), '');
  receiver_name_value := NULLIF(btrim(COALESCE(receiver ->> 'name', '')), '');

  IF receiver_condition_value IS NULL
    OR receiver_condition_value NOT IN (
      'consumidor_final', 'responsable_inscripto', 'monotributo', 'exento', 'no_alcanzado'
    )
  THEN
    RETURN private.mcp_error('invalid_receiver', 'Unknown receiver IVA condition.');
  END IF;
  IF (doc_type_value IS NULL) <> (doc_number_value IS NULL)
    OR (doc_type_value IS NOT NULL AND doc_type_value NOT IN ('cuit', 'dni'))
    OR (doc_type_value = 'cuit' AND doc_number_value !~ '^[0-9]{11}$')
    OR (doc_type_value = 'dni' AND doc_number_value !~ '^[0-9]{7,8}$')
  THEN
    RETURN private.mcp_error(
      'invalid_receiver',
      'The receiver document must be an 11-digit CUIT or a 7-8 digit DNI.'
    );
  END IF;
  IF receiver_condition_value <> 'consumidor_final' AND doc_type_value IS DISTINCT FROM 'cuit' THEN
    RETURN private.mcp_error(
      'invalid_receiver',
      'A receiver other than consumidor final requires a CUIT.'
    );
  END IF;

  BEGIN
    voucher_date_value := COALESCE(
      (p_request ->> 'voucher_date')::DATE,
      (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE
    );
    service_from_value := COALESCE(
      (p_request ->> 'service_from')::DATE,
      make_date(payment_row.year, payment_row.month, 1)
    );
    service_to_value := COALESCE(
      (p_request ->> 'service_to')::DATE,
      (make_date(payment_row.year, payment_row.month, 1) + INTERVAL '1 month - 1 day')::DATE
    );
  EXCEPTION
    WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN private.mcp_error('invalid_request', 'Dates must use YYYY-MM-DD.');
  END;

  BEGIN
    INSERT INTO public.accounting_invoices(
      id,
      payment_id,
      environment,
      status,
      idempotency_key,
      issuer_condition,
      sales_point,
      amount_cents,
      currency,
      voucher_date,
      service_from,
      service_to,
      payment_due_date,
      receiver_condition,
      receiver_doc_type,
      receiver_doc_number,
      receiver_name,
      description,
      created_via,
      mcp_client_id,
      created_by
    )
    VALUES (
      invoice_id_value,
      payment_row.id,
      environment_value,
      'pending',
      'invoice:' || invoice_id_value::TEXT,
      p_request ->> 'issuer_condition',
      (p_request ->> 'sales_point')::INTEGER,
      (round(payment_row.amount * 100))::BIGINT,
      'ARS',
      voucher_date_value,
      service_from_value,
      service_to_value,
      GREATEST(
        COALESCE((p_request ->> 'payment_due_date')::DATE, voucher_date_value),
        voucher_date_value
      ),
      receiver_condition_value,
      doc_type_value,
      doc_number_value,
      left(receiver_name_value, 200),
      description_value,
      context_data ->> 'via',
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      (context_data ->> 'user_id')::UUID
    )
    RETURNING * INTO new_invoice;
  EXCEPTION
    WHEN check_violation OR invalid_datetime_format OR datetime_field_overflow
      OR invalid_text_representation OR not_null_violation THEN
      RETURN private.mcp_error('invalid_request', 'The invoice data is not valid.');
    WHEN unique_violation THEN
      RETURN private.mcp_error(
        'invoice_in_progress',
        'Another invoice for this payment is being issued. Retry in a moment.'
      );
  END;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'invoice', to_jsonb(new_invoice),
      'resumed', false,
      'already_authorized', false
    )
  );
END
$accounting_invoice_begin$;

-- ---------------------------------------------------------------------------
-- 3. Suscripciones: saldo negativo en el plan de compra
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
  -- confirmar) contra el saldo actual de la cuenta. Un saldo negativo se suma:
  -- primero hay que cubrirlo.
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
      CASE WHEN due.account_id IS NULL THEN 0 ELSE COALESCE(balances.current_balance, 0) END AS balance,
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
-- 4. Suscripciones: reintento de un débito sin período
-- ---------------------------------------------------------------------------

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
  original_payload JSONB;
  key_already_used BOOLEAN := false;
  recent_charge RECORD;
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
  WHERE s.id = subscription_id_value
  FOR UPDATE;

  -- La clave se resuelve antes que los valores por defecto: next_due y el
  -- importe cambian apenas se confirma el débito, así que un reintento tiene
  -- que completarse con lo que se registró la primera vez.
  SELECT operation.normalized_payload INTO original_payload
  FROM private.mcp_operations AS operation
  WHERE operation.user_id = (context_data ->> 'user_id')::UUID
    AND operation.client_id = (context_data ->> 'client_id')::UUID
    AND operation.operation_type = 'accounting.create_expense'
    AND operation.idempotency_key = idempotency_uuid::TEXT
    AND operation.status IN ('committed', 'voided');
  key_already_used := FOUND;
  IF original_payload ->> 'source' IS DISTINCT FROM 'subscription_charge'
    OR original_payload ->> 'subscription_id' IS DISTINCT FROM subscription_id_value::TEXT
  THEN
    original_payload := NULL;
  END IF;

  IF subscription_row.id IS NULL AND original_payload IS NULL THEN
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
  ELSIF original_payload IS NOT NULL THEN
    period_value := (original_payload ->> 'period')::DATE;
  ELSE
    period_value := private.accounting_subscription_next_due(subscription_id_value);

    -- Otra clave sin período, pegada a un débito ya confirmado, suele ser el
    -- mismo débito repetido. Indicar el período despeja la duda.
    SELECT expense.id, expense.date, expense.period_start
    INTO recent_charge
    FROM public.accounting_expenses AS expense
    WHERE expense.subscription_id = subscription_id_value
      AND (
        expense.created_at > clock_timestamp() - INTERVAL '24 hours'
        OR expense.date = charge_date
      )
    ORDER BY expense.created_at DESC
    LIMIT 1;
    IF FOUND AND NOT key_already_used THEN
      RETURN private.mcp_error(
        'possible_duplicate_charge',
        'Ya hay un débito de esta suscripción con fecha ' || recent_charge.date
          || ' para el período ' || COALESCE(recent_charge.period_start::TEXT, 'sin indicar')
          || '. No se registró nada. Si es el mismo débito, no hace falta repetirlo. Si es otro, volvé a pedirlo con period '
          || period_value || '.',
        jsonb_build_object(
          'expense_id', recent_charge.id,
          'recorded_date', recent_charge.date,
          'recorded_period', recent_charge.period_start,
          'next_period', period_value
        )
      );
    END IF;
  END IF;

  IF p_request ? 'amount' THEN
    amount_value := private.mcp_money_value(p_request -> 'amount');
    IF amount_value IS NULL OR amount_value <= 0 THEN
      RETURN private.mcp_error(
        'invalid_amount',
        'amount must be a positive decimal string with exactly two decimals.'
      );
    END IF;
  ELSIF original_payload IS NOT NULL THEN
    amount_value := (original_payload ->> 'amount')::NUMERIC(12, 2);
  ELSE
    amount_value := subscription_row.amount;
  END IF;

  IF p_request ? 'account_id' OR p_request ? 'account_query' THEN
    reference_result := private.mcp_resolve_reference(
      'account', p_request, 'account_id', 'account_query',
      COALESCE(original_payload ->> 'currency', subscription_row.currency)
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    account_value := (reference_result -> 'data' ->> 'id')::UUID;
  ELSIF original_payload IS NOT NULL THEN
    account_value := (original_payload ->> 'account_id')::UUID;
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
    'currency', COALESCE(original_payload ->> 'currency', subscription_row.currency),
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
    private.mcp_write_risk(
      amount_value,
      COALESCE(original_payload ->> 'currency', subscription_row.currency),
      charge_date
    )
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

-- ---------------------------------------------------------------------------
-- 5. Anular: ediciones posteriores y comprobantes
-- ---------------------------------------------------------------------------

-- Motivo por el que un movimiento contable no se puede anular, como sobre de
-- error, o NULL si se puede. Bloquea la fila para que no cambie en el medio.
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

REVOKE EXECUTE ON FUNCTION private.mcp_accounting_void_block(private.mcp_operations) FROM PUBLIC;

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

CREATE OR REPLACE FUNCTION public.mcp_accounting_void_operation(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_accounting_void_operation$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  operation_id_value UUID;
  capability_value TEXT;
  reason_result JSONB;
  reason_value TEXT;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['operation_id', 'reason', 'confirm_edited']
    )
    OR NOT (p_request ? 'operation_id')
    OR jsonb_typeof(p_request -> 'operation_id') <> 'string'
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'operation_id is required; only reason and confirm_edited may accompany it.'
    );
  END IF;

  operation_id_value := private.mcp_parse_uuid(p_request ->> 'operation_id');
  IF operation_id_value IS NULL THEN
    RETURN private.mcp_error(
      'invalid_operation_id',
      'operation_id must be a UUID.'
    );
  END IF;

  IF (p_request ? 'confirm_edited')
    AND jsonb_typeof(p_request -> 'confirm_edited') <> 'boolean'
  THEN
    RETURN private.mcp_error('invalid_confirm_edited', 'confirm_edited must be a boolean.');
  END IF;

  reason_result := private.mcp_optional_text(p_request, 'reason', 500);
  IF NOT COALESCE((reason_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reason_result;
  END IF;
  reason_value := reason_result -> 'data' ->> 'value';

  -- Anular una escritura exige la misma capacidad que haberla hecho.
  SELECT operation.capability
  INTO capability_value
  FROM private.mcp_operations AS operation
  WHERE operation.id = operation_id_value
    AND operation.approval_mode = 'direct';

  authorization_result := private.mcp_authorize(
    COALESCE(capability_value, 'accounting.expense.write'),
    'mcp_accounting_void_operation',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  -- mcp_void_direct_operation conserva su firma, que comparten las tareas y la
  -- web: la confirmación viaja en una variable de esta transacción.
  PERFORM pg_catalog.set_config(
    'quepia.void_confirm_edited',
    CASE WHEN COALESCE((p_request ->> 'confirm_edited')::BOOLEAN, false) THEN 'on' ELSE 'off' END,
    true
  );

  RETURN private.mcp_void_direct_operation(
    (context_data ->> 'user_id')::UUID,
    operation_id_value,
    reason_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    'mcp'
  );
END
$mcp_accounting_void_operation$;

NOTIFY pgrst, 'reload schema';
