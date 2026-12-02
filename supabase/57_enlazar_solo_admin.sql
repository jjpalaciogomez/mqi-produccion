-- Solo el Administrador puede enlazar una OP ya existente a una OT.
-- El diseñador (y Dirección) siempre crean la OP nueva desde la OT.
create or replace function public.enlazar_op_ot(p_ot text, p_orden uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador puede enlazar una OP existente'; end if;
  if exists (select 1 from ordenes where diseno_ot = p_ot and id <> p_orden) then raise exception 'La OT % ya tiene otra OP', p_ot; end if;
  if exists (select 1 from ordenes where id = p_orden and diseno_ot is not null and diseno_ot <> p_ot) then raise exception 'Esa OP ya está enlazada a otra OT'; end if;
  update ordenes set diseno_ot = p_ot where id = p_orden;
  if not found then raise exception 'No existe la OP'; end if;
end $$;
select 'ok' as r;
