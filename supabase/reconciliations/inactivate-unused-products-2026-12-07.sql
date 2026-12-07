BEGIN;

WITH approved_skus(sku) AS (VALUES
  ('LIM-00396'),('LIM-00399'),('DES-01557'),('LIM-00391'),('LIM-00397'),('MAR-00219'),('ART-00352'),
  ('MAR-00218'),('MAR-00230'),('LIM-00393'),('MAR-00227'),('LIM-00386'),('LIM-00389'),('LIM-00384'),
  ('LIM-00385'),('LIM-00390'),('ART-00351'),('MAR-00224'),('ART-00354'),('ART-00356'),('PAP-00401'),
  ('MAR-00220'),('MAR-00225'),('MAR-00226'),('MAR-00221'),('MAR-00228'),('MAR-00222'),('MAR-00231')
), eligible AS (
  SELECT p.id, p.sku, p.name
  FROM public.products p JOIN approved_skus a ON a.sku=p.sku
  WHERE p.empresa_id=1 AND p.active=true
    AND NOT EXISTS (SELECT 1 FROM public.sale_items x WHERE x.empresa_id=p.empresa_id AND x.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.empresa_id=p.empresa_id AND x.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM public.quote_items x WHERE x.empresa_id=p.empresa_id AND x.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM public.stock_movements x WHERE x.empresa_id=p.empresa_id AND x.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM public.delivery_document_items x WHERE x.empresa_id=p.empresa_id AND x.product_id=p.id)
), changed AS (
  UPDATE public.products p SET active=false, updated_at=now()
  FROM eligible e WHERE p.id=e.id
  RETURNING p.id,p.sku,p.name
)
INSERT INTO public.audit_log(action,entity_table,entity_id,new_data,empresa_id)
SELECT 'product.inactivated','products',id,jsonb_build_object('active',false,'reason','Sin historial; aprobado por Augusto el 2026-12-07','sku',sku,'name',name),1
FROM changed;

COMMIT;
