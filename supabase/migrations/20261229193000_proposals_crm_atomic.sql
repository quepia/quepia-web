-- Propuestas y CRM: cada operación de varios pasos se guarda entera o no se
-- guarda, y repetirla no duplica cobros, propuestas ni proyectos.
-- Todas corren con los permisos de quien llama (security invoker): RLS sigue
-- decidiendo quién puede hacer qué.

-- Reemplaza el contenido de una propuesta. No toca el estado: solo lo cambian
-- el envío y la decisión del cliente.
CREATE FUNCTION public.sistema_save_proposal(p_proposal JSONB, p_sections JSONB, p_items JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_id UUID := NULLIF(p_proposal->>'id', '')::UUID;
  v_title TEXT := NULLIF(btrim(p_proposal->>'title'), '');
  v_total NUMERIC;
  v_sections JSONB := '{}'::JSONB;
  v_section JSONB;
  v_section_id UUID;
BEGIN
  IF v_title IS NULL THEN RAISE EXCEPTION 'La propuesta necesita un título.'; END IF;

  -- El total sale de los ítems; sin ítems se respeta el importe cargado.
  SELECT sum(round((i->>'quantity')::NUMERIC * (i->>'unit_price')::NUMERIC, 2)) INTO v_total
    FROM jsonb_array_elements(p_items) i;
  v_total := COALESCE(v_total, (p_proposal->>'total_amount')::NUMERIC, 0);

  IF v_id IS NULL THEN
    v_id := gen_random_uuid();
    INSERT INTO public.sistema_proposals
      (id, project_id, client_access_id, client_name, client_email, title, summary,
       currency, status, total_amount, auto_create_payment, created_by)
    VALUES
      (v_id, (p_proposal->>'project_id')::UUID, (p_proposal->>'client_access_id')::UUID,
       p_proposal->>'client_name', p_proposal->>'client_email', v_title, p_proposal->>'summary',
       COALESCE(p_proposal->>'currency', 'ARS'), 'draft', v_total,
       COALESCE((p_proposal->>'auto_create_payment')::BOOLEAN, false), auth.uid());
  ELSE
    UPDATE public.sistema_proposals SET
      project_id = (p_proposal->>'project_id')::UUID,
      client_access_id = (p_proposal->>'client_access_id')::UUID,
      client_name = p_proposal->>'client_name',
      client_email = p_proposal->>'client_email',
      title = v_title,
      summary = p_proposal->>'summary',
      currency = COALESCE(p_proposal->>'currency', 'ARS'),
      total_amount = v_total,
      auto_create_payment = COALESCE((p_proposal->>'auto_create_payment')::BOOLEAN, false)
    WHERE id = v_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La propuesta ya no existe o no tenés permiso para editarla.';
    END IF;
    DELETE FROM public.sistema_proposal_items WHERE proposal_id = v_id;
    DELETE FROM public.sistema_proposal_sections WHERE proposal_id = v_id;
  END IF;

  FOR v_section IN SELECT value FROM jsonb_array_elements(p_sections) LOOP
    v_section_id := gen_random_uuid();
    v_sections := v_sections || jsonb_build_object(v_section->>'temp_id', v_section_id);
    INSERT INTO public.sistema_proposal_sections (id, proposal_id, title, description, moodboard_links, position)
    VALUES (v_section_id, v_id, v_section->>'title', v_section->>'description',
            COALESCE(v_section->'moodboard_links', '[]'::JSONB), (v_section->>'position')::INTEGER);
  END LOOP;

  INSERT INTO public.sistema_proposal_items
    (proposal_id, section_id, title, description, quantity, unit_price, total_price, position)
  SELECT v_id, (v_sections->>(i->>'section_temp_id'))::UUID, i->>'title', i->>'description',
         (i->>'quantity')::NUMERIC, (i->>'unit_price')::NUMERIC,
         round((i->>'quantity')::NUMERIC * (i->>'unit_price')::NUMERIC, 2), (i->>'position')::INTEGER
    FROM jsonb_array_elements(p_items) i;

  RETURN v_id;
END $$;

CREATE FUNCTION public.sistema_save_proposal_template(p_template JSONB, p_sections JSONB, p_items JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_id UUID := gen_random_uuid();
  v_sections JSONB := '{}'::JSONB;
  v_section JSONB;
  v_section_id UUID;
BEGIN
  IF NULLIF(btrim(p_template->>'name'), '') IS NULL THEN RAISE EXCEPTION 'La plantilla necesita un nombre.'; END IF;

  INSERT INTO public.sistema_proposal_templates (id, name, description, currency, created_by)
  VALUES (v_id, btrim(p_template->>'name'), p_template->>'description',
          COALESCE(p_template->>'currency', 'ARS'), auth.uid());

  FOR v_section IN SELECT value FROM jsonb_array_elements(p_sections) LOOP
    v_section_id := gen_random_uuid();
    v_sections := v_sections || jsonb_build_object(v_section->>'temp_id', v_section_id);
    INSERT INTO public.sistema_proposal_template_sections (id, template_id, title, description, moodboard_links, position)
    VALUES (v_section_id, v_id, v_section->>'title', v_section->>'description',
            COALESCE(v_section->'moodboard_links', '[]'::JSONB), (v_section->>'position')::INTEGER);
  END LOOP;

  INSERT INTO public.sistema_proposal_template_items
    (template_id, section_id, title, description, quantity, unit_price, total_price, position)
  SELECT v_id, (v_sections->>(i->>'section_temp_id'))::UUID, i->>'title', i->>'description',
         (i->>'quantity')::NUMERIC, (i->>'unit_price')::NUMERIC,
         round((i->>'quantity')::NUMERIC * (i->>'unit_price')::NUMERIC, 2), (i->>'position')::INTEGER
    FROM jsonb_array_elements(p_items) i;

  RETURN v_id;
END $$;

-- Crea el cobro pendiente de una propuesta aceptada, una sola vez.
CREATE FUNCTION public.sistema_create_proposal_payment(p_proposal_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_proposal public.sistema_proposals%ROWTYPE;
  v_payment_id UUID := gen_random_uuid();
  v_today DATE := (now() AT TIME ZONE 'America/Argentina/Cordoba')::DATE;
BEGIN
  SELECT * INTO v_proposal FROM public.sistema_proposals WHERE id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La propuesta ya no existe o no tenés permiso para usarla.'; END IF;
  IF v_proposal.accounting_payment_id IS NOT NULL THEN
    RETURN jsonb_build_object('payment_id', v_proposal.accounting_payment_id, 'created', false);
  END IF;
  IF v_proposal.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'La propuesta todavía no fue aceptada.'; END IF;
  IF v_proposal.project_id IS NULL THEN RAISE EXCEPTION 'Elegí un proyecto en la propuesta para poder crear el cobro.'; END IF;
  IF v_proposal.currency NOT IN ('ARS', 'USD') THEN RAISE EXCEPTION 'La contabilidad no admite cobros en %.', v_proposal.currency; END IF;
  IF COALESCE(v_proposal.total_amount, 0) <= 0 THEN RAISE EXCEPTION 'La propuesta no tiene un importe para cobrar.'; END IF;

  INSERT INTO public.accounting_client_payments (id, project_id, month, year, amount, currency, status, notes)
  VALUES (v_payment_id, v_proposal.project_id, extract(month FROM v_today)::INTEGER, extract(year FROM v_today)::INTEGER,
          v_proposal.total_amount, v_proposal.currency, 'pending',
          'Propuesta aceptada #' || v_proposal.proposal_number);
  UPDATE public.sistema_proposals SET accounting_payment_id = v_payment_id WHERE id = v_proposal.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo vincular el cobro con la propuesta.'; END IF;
  RETURN jsonb_build_object('payment_id', v_payment_id, 'created', true);
END $$;

-- Decisión desde el enlace público. Una propuesta aceptada ya no cambia.
CREATE FUNCTION public.sistema_submit_proposal_decision(p_token UUID, p_decision TEXT, p_comment TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_proposal public.sistema_proposals%ROWTYPE;
  v_comment TEXT := NULLIF(btrim(p_comment), '');
  v_payment_failed BOOLEAN := false;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('accepted', 'rejected', 'changes_requested') THEN
    RAISE EXCEPTION 'Esa respuesta no es válida.';
  END IF;
  IF p_decision = 'changes_requested' AND v_comment IS NULL THEN
    RAISE EXCEPTION 'Contanos qué cambios necesitás.';
  END IF;
  IF length(v_comment) > 5000 THEN RAISE EXCEPTION 'El mensaje es demasiado largo.'; END IF;

  SELECT * INTO v_proposal FROM public.sistema_proposals WHERE public_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No encontramos esta propuesta.'; END IF;

  IF v_proposal.status = 'accepted' AND p_decision <> 'accepted' THEN
    RAISE EXCEPTION 'Esta propuesta ya fue aceptada. Para cambiar algo, escribinos.';
  END IF;

  IF p_decision = 'changes_requested' THEN
    INSERT INTO public.sistema_proposal_comments (proposal_id, author_name, content, is_client)
    VALUES (v_proposal.id, COALESCE(NULLIF(btrim(v_proposal.client_name), ''), 'Cliente'), v_comment, true);
  END IF;

  IF v_proposal.status IS DISTINCT FROM p_decision THEN
    UPDATE public.sistema_proposals SET
      status = p_decision,
      accepted_at = CASE WHEN p_decision = 'accepted' THEN now() ELSE accepted_at END,
      rejected_at = CASE WHEN p_decision = 'rejected' THEN now() ELSE rejected_at END,
      changes_requested_at = CASE WHEN p_decision = 'changes_requested' THEN now() ELSE changes_requested_at END
    WHERE id = v_proposal.id;

    -- Si el cobro no se puede crear, la aceptación vale igual y queda para
    -- crearlo a mano desde el sistema.
    IF p_decision = 'accepted' AND v_proposal.auto_create_payment THEN
      BEGIN
        PERFORM public.sistema_create_proposal_payment(v_proposal.id);
      EXCEPTION WHEN OTHERS THEN
        v_payment_failed := true;
      END;
    END IF;
  END IF;

  RETURN jsonb_build_object('status', p_decision, 'payment_failed', v_payment_failed);
END $$;

CREATE FUNCTION public.sistema_create_proposal_from_lead(p_lead_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_lead public.sistema_crm_leads%ROWTYPE;
  v_id UUID := gen_random_uuid();
  v_section_id UUID := gen_random_uuid();
  v_budget NUMERIC;
BEGIN
  SELECT * INTO v_lead FROM public.sistema_crm_leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El contacto ya no existe o no tenés permiso para usarlo.'; END IF;
  IF v_lead.proposal_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_lead.proposal_id, 'created', false);
  END IF;
  v_budget := COALESCE(v_lead.estimated_budget, 0);

  INSERT INTO public.sistema_proposals
    (id, project_id, title, summary, currency, status, total_amount, client_name, client_email, created_by)
  VALUES (v_id, v_lead.project_id, 'Propuesta - ' || v_lead.company_name, v_lead.notes, 'ARS', 'draft', v_budget,
          COALESCE(NULLIF(btrim(v_lead.contact_name), ''), v_lead.company_name), NULLIF(btrim(v_lead.email), ''), auth.uid());

  -- El presupuesto va como ítem para que siga en el total al editar.
  IF v_budget > 0 THEN
    INSERT INTO public.sistema_proposal_sections (id, proposal_id, title, position) VALUES (v_section_id, v_id, 'Servicios', 0);
    INSERT INTO public.sistema_proposal_items (proposal_id, section_id, title, quantity, unit_price, total_price, position)
    VALUES (v_id, v_section_id, COALESCE(NULLIF(btrim(v_lead.service_interest), ''), 'Servicio'), 1, v_budget, v_budget, 0);
  END IF;

  UPDATE public.sistema_crm_leads SET proposal_id = v_id WHERE id = v_lead.id;
  RETURN jsonb_build_object('id', v_id, 'created', true);
END $$;

CREATE FUNCTION public.sistema_create_project_from_lead(p_lead_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_lead public.sistema_crm_leads%ROWTYPE;
  v_id UUID := gen_random_uuid();
BEGIN
  SELECT * INTO v_lead FROM public.sistema_crm_leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El contacto ya no existe o no tenés permiso para usarlo.'; END IF;
  IF v_lead.project_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_lead.project_id, 'name', v_lead.company_name, 'created', false);
  END IF;

  INSERT INTO public.sistema_projects (id, nombre, color, icon, owner_id)
  VALUES (v_id, v_lead.company_name, '#2AE7E4', 'hash', auth.uid());
  UPDATE public.sistema_crm_leads SET project_id = v_id WHERE id = v_lead.id;
  -- La propuesta del mismo contacto queda en su proyecto, si no tenía otro.
  UPDATE public.sistema_proposals SET project_id = v_id WHERE id = v_lead.proposal_id AND project_id IS NULL;
  RETURN jsonb_build_object('id', v_id, 'name', v_lead.company_name, 'created', true);
END $$;

REVOKE ALL ON FUNCTION public.sistema_save_proposal(JSONB, JSONB, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sistema_save_proposal_template(JSONB, JSONB, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sistema_create_proposal_payment(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sistema_create_proposal_from_lead(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sistema_create_project_from_lead(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sistema_submit_proposal_decision(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sistema_save_proposal(JSONB, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sistema_save_proposal_template(JSONB, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sistema_create_proposal_payment(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sistema_create_proposal_from_lead(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sistema_create_project_from_lead(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sistema_submit_proposal_decision(UUID, TEXT, TEXT) TO service_role;
