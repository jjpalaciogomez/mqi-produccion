-- Si se borra una OP que salió de una cotización, la cotización vuelve a borrador (sin número de OP):
-- así se puede borrar, corregir o volver a pasar a OP.
create or replace function public._tg_op_borrada() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update cotizaciones set estado = 'borrador', op_numero = null, orden_id = null
  where estado = 'en_op' and (orden_id = old.id or id = old.cotizacion_id or (orden_id is null and op_numero = old.numero));
  return old;
end $$;
drop trigger if exists op_borrada_libera_cotizacion on public.ordenes;
create trigger op_borrada_libera_cotizacion after delete on public.ordenes for each row execute function public._tg_op_borrada();

-- Las que ya quedaron "En OP" con su OP borrada
update public.cotizaciones c set estado = 'borrador', op_numero = null, orden_id = null
where c.estado = 'en_op' and not exists (select 1 from public.ordenes o where o.id = c.orden_id);
