-- =====================================================================
-- Inventario · Etapa 3: documentos de inventario (entradas por factura, salidas a OP, devoluciones,
-- traslados, consumo del área y ajustes) con consecutivo propio, costo promedio ponderado y anulación.
-- Los movimientos solo se crean con estas funciones (validan existencias y permisos en un solo paso).
-- =====================================================================

create table public.inv_documentos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('entrada','salida','devolucion','traslado','consumo','ajuste')),
  numero int not null,
  fecha date not null default current_date,
  tercero_id uuid references public.terceros(id) on delete set null,   -- proveedor (entradas)
  factura text,                                                         -- número de factura del proveedor
  orden_id uuid references public.ordenes(id) on delete set null,       -- OP del programa nuevo
  op text,                                                              -- número de OP (también las del programa anterior)
  bodega text references public.inv_bodegas(codigo) on update cascade,  -- bodega de la que sale o a la que entra
  bodega_destino text references public.inv_bodegas(codigo) on update cascade, -- traslados
  recibe text,                                                          -- quién recibe el material (salidas, consumo)
  nota text,
  subtotal numeric, iva numeric, total numeric,                         -- entradas (sin IVA / IVA / total)
  anulado boolean not null default false,
  anulado_por uuid, anulado_en timestamptz, motivo_anulacion text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (tipo, numero)
);
create index inv_documentos_fecha_ix on public.inv_documentos (fecha desc);
create index inv_documentos_orden_ix on public.inv_documentos (orden_id);
create index inv_documentos_op_ix on public.inv_documentos (op);

alter table public.inv_movimientos add column if not exists documento_id uuid references public.inv_documentos(id) on delete restrict;
alter table public.inv_movimientos add column if not exists orden_id uuid references public.ordenes(id) on delete set null;
create index if not exists inv_movimientos_documento_ix on public.inv_movimientos (documento_id);
alter table public.inv_precios add column if not exists documento_id uuid references public.inv_documentos(id) on delete set null;

-- Existencia de un material en una bodega
create or replace function public.inv_saldo(p_material uuid, p_bodega text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(cantidad), 0) from inv_movimientos where material_id = p_material and bodega = p_bodega $$;

-- Registra un documento con sus líneas. doc: {tipo, fecha, tercero_id, factura, orden_id, op, bodega, bodega_destino, recibe, nota}
-- lineas: [{material_id, cantidad, precio, iva}]   (precio e IVA solo en entradas; en ajustes la cantidad lleva signo)
create or replace function public.inv_registrar(doc jsonb, lineas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tipo text := doc->>'tipo';
  v_rol text := mi_rol();
  v_fecha date := coalesce(nullif(doc->>'fecha', '')::date, current_date);
  v_bod text := nullif(doc->>'bodega', '');
  v_dest text := nullif(doc->>'bodega_destino', '');
  v_ter uuid := nullif(doc->>'tercero_id', '')::uuid;
  v_orden uuid := nullif(doc->>'orden_id', '')::uuid;
  v_op text := nullif(trim(doc->>'op'), '');
  v_doc uuid; v_num int;
  l jsonb; m record;
  v_q numeric; v_p numeric; v_iva numeric; v_tot numeric; v_saldo numeric;
  v_sub numeric := 0; v_ivat numeric := 0; v_n int := 0;
begin
  if v_rol is null or v_rol not in ('admin','direccion','almacenista') then raise exception 'No tienes permiso para registrar movimientos de inventario.'; end if;
  if v_tipo not in ('entrada','salida','devolucion','traslado','consumo','ajuste') then raise exception 'Tipo de documento no válido.'; end if;
  if v_tipo = 'ajuste' and v_rol not in ('admin','direccion') then raise exception 'Solo el Administrador puede hacer ajustes de inventario.'; end if;
  if v_bod is null then raise exception 'Falta la bodega.'; end if;
  if not exists (select 1 from inv_bodegas where codigo = v_bod and activo) then raise exception 'La bodega % no existe o está inactiva.', v_bod; end if;
  if v_tipo = 'entrada' and (v_ter is null or nullif(trim(doc->>'factura'), '') is null) then raise exception 'La entrada necesita el proveedor y el número de factura.'; end if;
  if v_tipo in ('salida','devolucion') and v_orden is null and v_op is null then raise exception 'Indica la OP.'; end if;
  if v_tipo = 'traslado' and (v_dest is null or v_dest = v_bod) then raise exception 'Elige una bodega destino diferente a la de origen.'; end if;
  if v_tipo = 'traslado' and not exists (select 1 from inv_bodegas where codigo = v_dest and activo) then raise exception 'La bodega destino no existe o está inactiva.'; end if;
  if v_tipo in ('consumo','ajuste') and nullif(trim(doc->>'nota'), '') is null then raise exception 'Escribe para qué se usa o el motivo.'; end if;
  if jsonb_typeof(lineas) <> 'array' or jsonb_array_length(lineas) = 0 then raise exception 'Agrega al menos un material.'; end if;
  if v_orden is not null and v_op is null then select numero into v_op from ordenes where id = v_orden; end if;

  perform pg_advisory_xact_lock(hashtext('inv_doc_' || v_tipo));
  select coalesce(max(numero), 0) + 1 into v_num from inv_documentos where tipo = v_tipo;
  insert into inv_documentos (tipo, numero, fecha, tercero_id, factura, orden_id, op, bodega, bodega_destino, recibe, nota)
  values (v_tipo, v_num, v_fecha, v_ter, nullif(trim(doc->>'factura'), ''), v_orden, v_op, v_bod, v_dest,
          nullif(trim(doc->>'recibe'), ''), nullif(trim(doc->>'nota'), ''))
  returning id into v_doc;

  for l in select * from jsonb_array_elements(lineas) loop
    select * into m from inv_materiales where id = (l->>'material_id')::uuid for update;
    if not found then raise exception 'Material no encontrado.'; end if;
    v_q := (l->>'cantidad')::numeric;
    if v_q is null or v_q = 0 or (v_tipo <> 'ajuste' and v_q < 0) then raise exception 'Cantidad no válida para %.', m.nombre; end if;
    if m.es_servicio and v_tipo <> 'entrada' then raise exception '% es un servicio: no se maneja en bodega.', m.nombre; end if;
    v_n := v_n + 1;

    if v_tipo = 'entrada' then
      v_p := (l->>'precio')::numeric; v_iva := coalesce((l->>'iva')::numeric, m.iva, 19);
      if v_p is null or v_p < 0 then raise exception 'Falta el precio de %.', m.nombre; end if;
      select coalesce(sum(cantidad), 0) into v_tot from inv_movimientos where material_id = m.id;
      if not m.es_servicio then
        insert into inv_movimientos (fecha, tipo, material_id, bodega, cantidad, costo_unitario, documento, tercero_id, documento_id, origen)
        values (v_fecha, 'entrada', m.id, v_bod, v_q, v_p, 'Factura ' || (doc->>'factura'), v_ter, v_doc, 'app');
      end if;
      update inv_materiales set
        costo_promedio = case when m.es_servicio then v_p
                              when greatest(v_tot, 0) + v_q > 0 then (greatest(v_tot, 0) * coalesce(m.costo_promedio, v_p) + v_q * v_p) / (greatest(v_tot, 0) + v_q)
                              else v_p end,
        precio_ultimo = v_p, fecha_precio = v_fecha, proveedor_id = v_ter
      where id = m.id;
      insert into inv_precios (material_id, tercero_id, fecha, precio, cantidad, documento, documento_id)
      values (m.id, v_ter, v_fecha, v_p, v_q, 'Factura ' || (doc->>'factura'), v_doc);
      v_sub := v_sub + v_q * v_p; v_ivat := v_ivat + v_q * v_p * v_iva / 100;

    elsif v_tipo in ('salida','consumo','traslado') or (v_tipo = 'ajuste' and v_q < 0) then
      v_saldo := inv_saldo(m.id, v_bod);
      if v_saldo < abs(v_q) then
        raise exception 'No hay suficiente % en %: hay %, se piden %.', m.nombre, (select nombre from inv_bodegas where codigo = v_bod), round(v_saldo, 3), abs(v_q);
      end if;
      insert into inv_movimientos (fecha, tipo, material_id, bodega, cantidad, costo_unitario, documento, op, orden_id, documento_id, nota, origen)
      values (v_fecha, v_tipo, m.id, v_bod, -abs(v_q), m.costo_promedio, initcap(v_tipo) || ' ' || v_num, v_op, v_orden, v_doc, nullif(trim(doc->>'nota'), ''), 'app');
      if v_tipo = 'traslado' then
        insert into inv_movimientos (fecha, tipo, material_id, bodega, cantidad, costo_unitario, documento, documento_id, origen)
        values (v_fecha, 'traslado', m.id, v_dest, abs(v_q), m.costo_promedio, 'Traslado ' || v_num, v_doc, 'app');
      end if;

    else -- devolución o ajuste positivo: entra a la bodega al costo promedio
      insert into inv_movimientos (fecha, tipo, material_id, bodega, cantidad, costo_unitario, documento, op, orden_id, documento_id, nota, origen)
      values (v_fecha, v_tipo, m.id, v_bod, abs(v_q), m.costo_promedio, initcap(v_tipo) || ' ' || v_num, v_op, v_orden, v_doc, nullif(trim(doc->>'nota'), ''), 'app');
    end if;
  end loop;

  if v_tipo = 'entrada' then
    update inv_documentos set subtotal = round(v_sub, 2), iva = round(v_ivat, 2), total = round(v_sub + v_ivat, 2) where id = v_doc;
  end if;
  return jsonb_build_object('id', v_doc, 'numero', v_num, 'lineas', v_n);
end $$;

-- Anula un documento: deja el registro y crea los movimientos contrarios. Solo Administrador.
create or replace function public.inv_anular(p_doc uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare d record; mv record; mat record; v_tot numeric; v_saldo numeric;
begin
  if coalesce(mi_rol() not in ('admin','direccion'), true) then raise exception 'Solo el Administrador puede anular documentos de inventario.'; end if;
  if nullif(trim(p_motivo), '') is null then raise exception 'Escribe el motivo de la anulación.'; end if;
  select * into d from inv_documentos where id = p_doc for update;
  if not found then raise exception 'Documento no encontrado.'; end if;
  if d.anulado then raise exception 'El documento ya está anulado.'; end if;
  for mv in select * from inv_movimientos where documento_id = p_doc and coalesce(origen, '') <> 'anulacion' loop
    select * into mat from inv_materiales where id = mv.material_id for update;
    if mv.cantidad > 0 then
      v_saldo := inv_saldo(mv.material_id, mv.bodega);
      if v_saldo < mv.cantidad then
        raise exception 'No se puede anular: de % ya se usó parte en esa bodega (hay %, el documento entró %).', mat.nombre, round(v_saldo, 3), mv.cantidad;
      end if;
    end if;
    -- Una entrada anulada sale del costo promedio
    if d.tipo = 'entrada' then
      select coalesce(sum(cantidad), 0) into v_tot from inv_movimientos where material_id = mv.material_id;
      if v_tot - mv.cantidad > 0 and mat.costo_promedio is not null then
        update inv_materiales set costo_promedio = greatest((v_tot * mat.costo_promedio - mv.cantidad * mv.costo_unitario) / (v_tot - mv.cantidad), 0)
        where id = mv.material_id;
      end if;
    end if;
    insert into inv_movimientos (fecha, tipo, material_id, bodega, cantidad, costo_unitario, documento, op, orden_id, documento_id, nota, origen)
    values (current_date, mv.tipo, mv.material_id, mv.bodega, -mv.cantidad, mv.costo_unitario, 'Anulación ' || mv.documento, mv.op, mv.orden_id, p_doc, p_motivo, 'anulacion');
  end loop;
  delete from inv_precios where documento_id = p_doc;
  update inv_documentos set anulado = true, anulado_por = auth.uid(), anulado_en = now(), motivo_anulacion = trim(p_motivo) where id = p_doc;
end $$;

-- ---------- Seguridad: lectura para quien ve inventario; los cambios solo por las funciones ----------
alter table public.inv_documentos enable row level security;
create policy lee on public.inv_documentos for select to authenticated using (public.ve_inventario());
create policy escribe on public.inv_documentos for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
drop policy if exists escribe on public.inv_movimientos;
create policy escribe on public.inv_movimientos for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
drop policy if exists escribe on public.inv_precios;
create policy escribe on public.inv_precios for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
revoke all on function public.inv_registrar(jsonb, jsonb) from public, anon;
revoke all on function public.inv_anular(uuid, text) from public, anon;
revoke all on function public.inv_saldo(uuid, text) from public, anon;
grant execute on function public.inv_registrar(jsonb, jsonb) to authenticated;
grant execute on function public.inv_anular(uuid, text) to authenticated;
grant execute on function public.inv_saldo(uuid, text) to authenticated;

notify pgrst, 'reload schema';
select 'ok' as r;
