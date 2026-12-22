-- NULL keeps the full catalog. An empty array intentionally represents an empty list.
ALTER TABLE public.listas_precio ADD COLUMN IF NOT EXISTS assortment_product_ids uuid[];
COMMENT ON COLUMN public.listas_precio.assortment_product_ids IS
  'Optional selection for this price list and its PDF only. NULL = full catalog; empty array = none.';

-- Initial StarLim household assortment, resolved by business keys rather than generated IDs.
UPDATE public.listas_precio lp
SET assortment_product_ids = COALESCE((
  SELECT array_agg(p.id ORDER BY p.id)
  FROM public.products p
  WHERE p.empresa_id = lp.empresa_id AND p.active = true
    AND (p.sku = ANY(ARRAY[
      'LIM-00357',
      'LIM-00002',
      'LIM-00163',
      'LIM-00413',
      'LIM-00322',
      'LIM-00296',
      'LIM-00148',
      'LIM-00272',
      'LIM-00410',
      'LIM-00216',
      'LIM-00174',
      'LIM-00109',
      'LIM-00170',
      'LIM-00077',
      'LIM-00411',
      'LIM-00094',
      'TEX-00113',
      'LIM-00253',
      'LIM-00167',
      'LIM-00320',
      'STAR-00003',
      'STAR-00001',
      'STAR-00002',
      'LIM-00409',
      'LIM-00336',
      'LIM-00405',
      'MAR-00233',
      'LIM-00387',
      'LIM-00412',
      'TEX-00102',
      'TEX-00126',
      'TEX-00130',
      'TEX-00112',
      'TEX-00045',
      'ART-00101',
      'ART-00232',
      'ART-00068',
      'ART-00131',
      'ART-00122',
      'ART-00276',
      'ART-00086'
    ]::text[]) OR (p.sku IS NULL AND p.name = ANY(ARRAY[
      'CLORO P/PILETAS X 10 LTS',
      'JABON LIQUIDO SOL AZUL x 5lts',
      'JABON EN PAN  BRILLAMIX 150gr',
      'HEROE LAVANDINA CLASICA X 1 LT'
    ]::text[])))
), ARRAY[]::uuid[])
WHERE lp.empresa_id = 1 AND UPPER(BTRIM(lp.nombre)) = 'MINORISTA'
  AND lp.assortment_product_ids IS NULL;
