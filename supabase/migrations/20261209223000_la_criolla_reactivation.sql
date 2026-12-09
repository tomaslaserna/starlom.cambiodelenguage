BEGIN;

DO $correction$
DECLARE
  target_client_id uuid := '8078ca1b-bc5f-4cfd-bc94-937e126e8fa8';
  francisco_id uuid := '75217fea-8995-49ad-baeb-7e9a75cf8e07';
  augusto_id uuid := 'a486fbfe-243c-4954-8ae9-6dcd9df89278';
  target_company_id bigint;
  previous_sale_id uuid;
  reactivation_sale_id uuid;
  previous_at timestamptz;
  reactivation_at timestamptz;
  gap_days integer;
BEGIN
  SELECT c.empresa_id INTO STRICT target_company_id
    FROM public.clients c
   WHERE c.id = target_client_id AND UPPER(BTRIM(COALESCE(c.display_name, c.legal_name, ''))) = 'LA CRIOLLA'
     AND UPPER(BTRIM(COALESCE(c.display_name, c.legal_name, ''))) <> 'CASA CRIOLLA URCA'
   FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = francisco_id AND UPPER(BTRIM(COALESCE(full_name, username, ''))) = 'FRANCISCO VALDES') THEN
    RAISE EXCEPTION 'Francisco Valdes no coincide con la identidad auditada';
  END IF;

  SELECT s.id, COALESCE(s.sale_date::timestamptz, s.created_at) INTO STRICT previous_sale_id, previous_at
    FROM public.sales s WHERE s.empresa_id = target_company_id AND s.client_id = target_client_id AND s.sale_number = 'P-0158';
  SELECT s.id, COALESCE(s.sale_date::timestamptz, s.created_at) INTO STRICT reactivation_sale_id, reactivation_at
    FROM public.sales s WHERE s.empresa_id = target_company_id AND s.client_id = target_client_id AND s.sale_number = 'P-0382';

  gap_days := (reactivation_at::date - previous_at::date);
  IF gap_days <> 76 THEN RAISE EXCEPTION 'La pausa auditada de La Criolla cambió: % días', gap_days; END IF;

  INSERT INTO public.vendor_portfolio_events (
    empresa_id, seller_id, client_id, event_type, occurred_at, evidence_sale_id,
    inactivity_days, score_units, commission_eligible, metadata
  ) VALUES (
    target_company_id, francisco_id, target_client_id, 'reactivation_score', reactivation_at,
    reactivation_sale_id, 76, 0.5, FALSE,
    jsonb_build_object('previousSaleId', previous_sale_id, 'reason', 'Reactivación de 60 a 89 días: suma score, no comisión')
  ) ON CONFLICT (empresa_id, seller_id, client_id, event_type, evidence_sale_id) DO NOTHING;

  UPDATE public.clients
     SET origin_seller_id = francisco_id,
         assigned_seller_id = francisco_id,
         seller_name = 'Francisco Valdes',
         assigned_seller = 'Francisco Valdes',
         origin_seller_assigned_at = now()
   WHERE id = target_client_id AND empresa_id = target_company_id AND origin_seller_id = augusto_id;

  INSERT INTO public.vendor_portfolio_events (
    empresa_id, seller_id, client_id, event_type, occurred_at, evidence_sale_id,
    inactivity_days, score_units, commission_eligible, metadata
  ) VALUES (
    target_company_id, francisco_id, target_client_id, 'ownership_transfer', now(),
    reactivation_sale_id, 76, 0, FALSE,
    jsonb_build_object('effective', 'forward', 'previousOwner', 'Augusto Finocchietti')
  ) ON CONFLICT (empresa_id, seller_id, client_id, event_type, evidence_sale_id) DO NOTHING;
END $correction$;

COMMIT;
