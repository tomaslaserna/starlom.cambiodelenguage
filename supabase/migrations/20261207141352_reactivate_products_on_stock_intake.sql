CREATE OR REPLACE FUNCTION public.reactivate_product_on_stock_intake()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  changed boolean := false;
BEGIN
  IF NEW.movement_type IN ('entrada_compra', 'ajuste_positivo') AND NEW.quantity > 0 THEN
    UPDATE public.products
       SET active = true, updated_at = now()
     WHERE id = NEW.product_id
       AND empresa_id = NEW.empresa_id
       AND active = false;
    changed := FOUND;
    IF changed THEN
      INSERT INTO public.audit_log(actor_id, action, entity_table, entity_id, new_data, empresa_id)
      VALUES (NEW.created_by, 'product.reactivated', 'products', NEW.product_id,
              jsonb_build_object('active', true, 'reason', 'Entrada positiva de stock', 'stock_movement_id', NEW.id),
              NEW.empresa_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reactivate_product_on_stock_intake ON public.stock_movements;
CREATE TRIGGER reactivate_product_on_stock_intake
AFTER INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.reactivate_product_on_stock_intake();
