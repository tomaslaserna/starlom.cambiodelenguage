-- A correction is a single-installment revision. Ordinary revisions remain prospective.
ALTER TABLE public.admin_contract_revisions
  ADD COLUMN correction_installment_id uuid REFERENCES public.admin_contract_installments(id);
CREATE INDEX admin_contract_revisions_correction_idx
  ON public.admin_contract_revisions (correction_installment_id);

-- Keep broad UPDATE privileges off both ledgers. This trigger can only be reached by
-- inserting an immutable, company-scoped revision with a reason and an actor.
CREATE FUNCTION public.admin_apply_installment_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  item public.admin_contract_installments%ROWTYPE;
  paid bigint;
BEGIN
  SELECT i.* INTO item FROM public.admin_contract_installments i
    JOIN public.admin_contracts c ON c.empresa_id=i.empresa_id AND c.id=i.contract_id
    JOIN public.admin_cost_obligations o ON o.empresa_id=i.empresa_id AND o.id=i.obligation_id
    WHERE i.empresa_id=NEW.empresa_id AND i.contract_id=NEW.contract_id
      AND i.id=NEW.correction_installment_id AND i.installment_number=NEW.effective_installment_number
      AND o.cost_id='contract:'||i.contract_id::text||':'||i.installment_number::text
      AND o.month=i.period AND o.due_date=i.due_date AND i.period=to_char(i.due_date,'YYYY-MM')
      AND c.status='active' AND o.cancelled_at IS NULL AND o.amount_cents=i.amount_cents
    FOR UPDATE OF c, i, o;
  IF NOT FOUND OR item.status NOT IN ('pending','partially_paid') OR btrim(NEW.reason)='' THEN
    RAISE EXCEPTION 'Solo se corrige una cuota abierta con motivo';
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_finance_monthly_closures
             WHERE empresa_id=NEW.empresa_id AND month=(item.period||'-01')::date AND status='closed') THEN
    RAISE EXCEPTION 'El mes está cerrado';
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_outgoing_echeqs
             WHERE empresa_id=NEW.empresa_id AND obligation_source_id=item.obligation_id
               AND status IN ('issued','accepted','cleared')) THEN
    RAISE EXCEPTION 'La cuota está instrumentada con un E-cheq';
  END IF;
  SELECT coalesce(sum(p.amount_cents),0) INTO paid
    FROM public.admin_cost_obligation_payments p
    WHERE p.empresa_id=NEW.empresa_id AND p.obligation_id=item.obligation_id
      AND NOT EXISTS (SELECT 1 FROM public.admin_cost_payment_reversals r
                      WHERE r.empresa_id=p.empresa_id AND r.payment_id=p.id);
  IF paid >= item.amount_cents THEN
    RAISE EXCEPTION 'No se puede corregir una cuota pagada';
  END IF;
  IF paid > NEW.amount_cents THEN
    RAISE EXCEPTION 'El importe no puede ser menor que lo ya pagado';
  END IF;
  UPDATE public.admin_cost_obligations
    SET amount_cents=NEW.amount_cents, source_total_cents=NEW.amount_cents
    WHERE empresa_id=NEW.empresa_id AND id=item.obligation_id;
  UPDATE public.admin_contract_installments
    SET amount_cents=NEW.amount_cents, principal_cents=NEW.principal_cents,
        interest_cents=NEW.interest_cents, revision_id=NEW.id, updated_by=NEW.created_by, updated_at=now(),
        status=CASE WHEN paid=NEW.amount_cents THEN 'paid' WHEN paid>0 THEN 'partially_paid' ELSE 'pending' END
    WHERE empresa_id=NEW.empresa_id AND id=item.id;
  INSERT INTO public.audit_log(empresa_id,actor_id,action,entity_table,entity_id,new_data)
    VALUES (NEW.empresa_id,NEW.created_by,'administration.contract.installment-correction',
            'admin_contract_installments',item.id::text,
            jsonb_build_object('revisionId',NEW.id,'reason',NEW.reason,'obligationId',item.obligation_id,
              'before',jsonb_build_object('amountCents',item.amount_cents,'principalCents',item.principal_cents,
                                         'interestCents',item.interest_cents),
              'after',jsonb_build_object('amountCents',NEW.amount_cents,'principalCents',NEW.principal_cents,
                                        'interestCents',NEW.interest_cents)));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_apply_installment_correction()
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;
CREATE TRIGGER admin_apply_installment_correction
  AFTER INSERT ON public.admin_contract_revisions
  FOR EACH ROW WHEN (NEW.correction_installment_id IS NOT NULL)
  EXECUTE FUNCTION public.admin_apply_installment_correction();
