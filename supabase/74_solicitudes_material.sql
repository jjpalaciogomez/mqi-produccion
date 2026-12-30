-- =====================================================================
-- Etapa 6 · Solicitudes de material desde la tablet
-- El operario pide al Almacén los materiales autorizados de la OP (los que salieron de la cotización).
-- Lo que cabe en lo autorizado va directo al almacenista; el exceso o un material que no estaba es ADICIONAL:
-- espera la aprobación del Administrador y queda medido como costo de error de cotización.
-- El almacenista confirma lo que entrega (sale del Almacén como salida a la OP) y solo entonces baja el inventario.
-- Solo piden por la tablet las OP que vienen de una cotización. Las devoluciones las registra el almacenista
-- con el documento de Devolución de Movimientos.
-- =====================================================================

create table if not exists public.inv_solicitudes (
  id uuid primary key default gen_random_uuid(),
  numero int not null unique,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  area text not null,
  persona_id uuid references public.personas(id) on delete set null,
  persona_nombre text,
  nota text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists inv_solicitudes_orden_ix on public.inv_solicitudes (orden_id);

create table if not exists public.inv_solicitud_lineas (
  id uuid primary key default gen_random_uuid(),
  solicitud_id uuid not null references public.inv_solicitudes(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  area text not null,
  item_numero int,                         -- null = instalación
  material_id uuid not null references public.inv_materiales(id),
  codigo text, nombre text, unidad text,
  cantidad numeric not null check (cantidad > 0),
  adicional boolean not null default false,
  motivo text,                             -- por qué se necesita el adicional
  aprobacion text not null default 'no_requiere' check (aprobacion in ('no_requiere','pendiente','aprobada','rechazada')),
  aprobado_por uuid, aprobado_en timestamptz, nota_aprobacion text,
  costo_unitario numeric,                  -- adicionales: costo con que se midió el error de cotización
  entregada numeric not null default 0,
  estado text not null default 'pendiente' check (estado in ('pendiente','entregada','cerrada','rechazada','cancelada')),
  creado timestamptz not null default now()
);
create index if not exists inv_sol_lineas_orden_ix on public.inv_solicitud_lineas (orden_id, area, item_numero, material_id);
create index if not exists inv_sol_lineas_estado_ix on public.inv_solicitud_lineas (estado, aprobacion);

create table if not exists public.inv_solicitud_entregas (
  id uuid primary key default gen_random_uuid(),
  linea_id uuid not null references public.inv_solicitud_lineas(id) on delete cascade,
  documento_id uuid not null references public.inv_documentos(id) on delete cascade,
  cantidad numeric not null,
  revertida boolean not null default false,
  creado timestamptz not null default now()
);
create index if not exists inv_sol_entregas_doc_ix on public.inv_solicitud_entregas (documento_id);

alter table public.inv_solicitudes enable row level security;
alter table public.inv_solicitud_lineas enable row level security;
alter table public.inv_solicitud_entregas enable row level security;
drop policy if exists lee on public.inv_solicitudes;
drop policy if exists lee on public.inv_solicitud_lineas;
drop policy if exists lee on public.inv_solicitud_entregas;
create policy lee on public.inv_solicitudes for select to authenticated using (true);
create policy lee on public.inv_solicitud_lineas for select to authenticated using (true);
create policy lee on public.inv_solicitud_entregas for select to authenticated using (true);
-- Se escriben solo con las funciones de abajo (security definer)

do $$ begin
  begin alter publication supabase_realtime add table public.inv_solicitudes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.inv_solicitud_lineas; exception when others then null; end;
end $$;

-- Lo que todavía se puede pedir sin aprobación: autorizado (cotización + adicionales aprobados) − lo ya pedido
-- (una línea cerrada sin entregar completa cuenta solo lo entregado; rechazadas, canceladas y adicionales pendientes no cuentan)
create or replace function public.inv_disponible_pedir(p_orden uuid, p_area text, p_item int, p_material uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(cantidad) from op_materiales_autorizados
                    where orden_id = p_orden and area = p_area and item_numero is not distinct from p_item and material_id = p_material), 0)
       - coalesce((select sum(case when estado = 'cerrada' then entregada else cantidad end) from inv_solicitud_lineas
                    where orden_id = p_orden and area = p_area and item_numero is not distinct from p_item and material_id = p_material
                      and aprobacion in ('no_requiere','aprobada') and estado not in ('rechazada','cancelada')), 0)
$$;

-- Tablet: nueva solicitud. lineas: [{material_id, item_numero, cantidad, motivo}]
create or replace function public.inv_solicitar(p_orden uuid, p_area text, p_persona uuid, p_lineas jsonb, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rol text := mi_rol(); v_area_tab text := mi_area();
  o record; per record; m record; l jsonb;
  v_sol uuid; v_num int; v_q numeric; v_disp numeric; v_norm numeric; v_extra numeric; v_item int;
  n_norm int := 0; n_adic int := 0;
begin
  if coalesce(v_rol, '') not in ('tablet','admin','direccion','almacenista') then raise exception 'No tienes permiso para pedir materiales.'; end if;
  select * into o from ordenes where id = p_orden;
  if not found then raise exception 'OP no encontrada.'; end if;
  if o.cotizacion_id is null then raise exception 'La OP % no viene de una cotización: pide el material directamente al almacén.', o.numero; end if;
  if nullif(trim(p_area), '') is null then raise exception 'Falta el área.'; end if;
  if v_rol = 'tablet' and v_area_tab is not null and p_area not in (v_area_tab, 'PINTURA', 'INSTALACION') then
    raise exception 'Esta tablet no puede pedir material para %.', p_area; end if;
  select id, nombre into per from personas where id = p_persona;
  if not found then raise exception 'Toca tu nombre antes de pedir.'; end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then raise exception 'Escribe la cantidad de al menos un material.'; end if;

  perform pg_advisory_xact_lock(hashtext('inv_sol_' || p_orden::text));
  select coalesce(max(numero), 0) + 1 into v_num from inv_solicitudes;
  insert into inv_solicitudes (numero, orden_id, area, persona_id, persona_nombre, nota)
  values (v_num, p_orden, p_area, per.id, per.nombre, nullif(trim(p_nota), '')) returning id into v_sol;

  for l in select * from jsonb_array_elements(p_lineas) loop
    v_q := (l->>'cantidad')::numeric;
    if v_q is null or v_q <= 0 then continue; end if;
    select * into m from inv_materiales where id = (l->>'material_id')::uuid;
    if not found then raise exception 'Material no encontrado.'; end if;
    if m.es_servicio then raise exception '% es un servicio: no se pide al almacén.', m.nombre; end if;
    v_item := nullif(l->>'item_numero', '')::int;
    v_disp := greatest(inv_disponible_pedir(p_orden, p_area, v_item, m.id), 0);
    v_norm := least(v_q, v_disp); v_extra := v_q - v_norm;
    if v_norm > 0 then
      insert into inv_solicitud_lineas (solicitud_id, orden_id, area, item_numero, material_id, codigo, nombre, unidad, cantidad)
      values (v_sol, p_orden, p_area, v_item, m.id, m.codigo, m.nombre, m.unidad, v_norm);
      n_norm := n_norm + 1;
    end if;
    if v_extra > 0 then
      if nullif(trim(l->>'motivo'), '') is null then
        raise exception 'De % se piden % % más de lo autorizado: escribe por qué se necesita el adicional.', m.nombre, round(v_extra, 3), coalesce(m.unidad, ''); end if;
      insert into inv_solicitud_lineas (solicitud_id, orden_id, area, item_numero, material_id, codigo, nombre, unidad, cantidad, adicional, motivo, aprobacion, costo_unitario)
      values (v_sol, p_orden, p_area, v_item, m.id, m.codigo, m.nombre, m.unidad, v_extra, true, trim(l->>'motivo'), 'pendiente', coalesce(m.precio_ultimo, m.costo_promedio));
      n_adic := n_adic + 1;
    end if;
  end loop;
  if n_norm + n_adic = 0 then raise exception 'Escribe la cantidad de al menos un material.'; end if;
  return jsonb_build_object('id', v_sol, 'numero', v_num, 'normales', n_norm, 'adicionales', n_adic);
end $$;

-- Administrador: aprueba o rechaza un adicional. Aprobado, se suma a lo autorizado de la OP (origen 'adicional')
create or replace function public.inv_resolver_adicional(p_linea uuid, p_aprobar boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare l record; m record; v_desc text;
begin
  if not es_gestor() then raise exception 'Solo el Administrador aprueba adicionales.'; end if;
  select * into l from inv_solicitud_lineas where id = p_linea for update;
  if not found then raise exception 'Solicitud no encontrada.'; end if;
  if l.aprobacion <> 'pendiente' then raise exception 'Este adicional ya fue resuelto.'; end if;
  if not p_aprobar then
    if nullif(trim(p_nota), '') is null then raise exception 'Escribe por qué se rechaza.'; end if;
    update inv_solicitud_lineas set aprobacion = 'rechazada', estado = 'rechazada', aprobado_por = auth.uid(), aprobado_en = now(), nota_aprobacion = trim(p_nota) where id = p_linea;
    return;
  end if;
  select * into m from inv_materiales where id = l.material_id;
  select descripcion into v_desc from items where orden_id = l.orden_id and numero = l.item_numero;
  insert into op_materiales_autorizados (orden_id, item_numero, item_descripcion, area, material_id, codigo, nombre, unidad, cantidad, costo_unitario, origen)
  values (l.orden_id, l.item_numero, coalesce(v_desc, case when l.item_numero is null then 'Instalación' end), l.area, l.material_id, l.codigo, l.nombre, l.unidad,
          l.cantidad, coalesce(l.costo_unitario, m.precio_ultimo, m.costo_promedio), 'adicional');
  update inv_solicitud_lineas set aprobacion = 'aprobada', aprobado_por = auth.uid(), aprobado_en = now(), nota_aprobacion = nullif(trim(p_nota), ''),
         costo_unitario = coalesce(costo_unitario, m.precio_ultimo, m.costo_promedio) where id = p_linea;
end $$;

-- Almacenista: entrega desde el Almacén. lineas: [{linea_id, cantidad, cerrar}] — cerrar = no se entregará lo que falta
-- Crea una Salida a OP por cada OP (con inv_registrar: valida existencias y costo promedio)
create or replace function public.inv_entregar(p_lineas jsonb, p_recibe text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rol text := mi_rol(); x jsonb; l record; s record; v_q numeric; v_ord uuid; v_doc jsonb; v_docs jsonb := '[]'::jsonb;
  v_lin jsonb; v_sols text;
begin
  if coalesce(v_rol, '') not in ('admin','direccion','almacenista') then raise exception 'Solo el almacenista entrega materiales.'; end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then raise exception 'No hay nada para entregar.'; end if;
  -- Validar todo antes de mover inventario
  for x in select * from jsonb_array_elements(p_lineas) loop
    select * into l from inv_solicitud_lineas where id = (x->>'linea_id')::uuid for update;
    if not found then raise exception 'Línea de solicitud no encontrada.'; end if;
    if l.estado <> 'pendiente' then raise exception '% ya no está pendiente.', l.nombre; end if;
    if l.aprobacion not in ('no_requiere','aprobada') then raise exception '% es un adicional sin aprobar.', l.nombre; end if;
    v_q := coalesce((x->>'cantidad')::numeric, 0);
    if v_q < 0 then raise exception 'Cantidad no válida para %.', l.nombre; end if;
    if v_q > l.cantidad - l.entregada + 0.0005 then raise exception 'De % se pidieron % y faltan por entregar %: no se puede entregar más.', l.nombre, l.cantidad, l.cantidad - l.entregada; end if;
    if v_q = 0 and not coalesce((x->>'cerrar')::boolean, false) then raise exception 'Escribe cuánto se entrega de % o márcalo para cerrar.', l.nombre; end if;
  end loop;
  -- Una salida por OP
  for v_ord in select distinct sl.orden_id from inv_solicitud_lineas sl join jsonb_array_elements(p_lineas) e on sl.id = (e->>'linea_id')::uuid
               where coalesce((e->>'cantidad')::numeric, 0) > 0 loop
    select jsonb_agg(jsonb_build_object('material_id', sl.material_id, 'cantidad', (e->>'cantidad')::numeric)),
           string_agg(distinct s2.numero::text, ', ')
      into v_lin, v_sols
      from inv_solicitud_lineas sl join jsonb_array_elements(p_lineas) e on sl.id = (e->>'linea_id')::uuid
      join inv_solicitudes s2 on s2.id = sl.solicitud_id
     where sl.orden_id = v_ord and coalesce((e->>'cantidad')::numeric, 0) > 0;
    v_doc := inv_registrar(jsonb_build_object('tipo', 'salida', 'orden_id', v_ord, 'bodega', 'ALMACEN', 'recibe', nullif(trim(p_recibe), ''),
                                              'nota', 'Solicitud de material N.º ' || v_sols), v_lin);
    insert into inv_solicitud_entregas (linea_id, documento_id, cantidad)
    select sl.id, (v_doc->>'id')::uuid, (e->>'cantidad')::numeric
      from inv_solicitud_lineas sl join jsonb_array_elements(p_lineas) e on sl.id = (e->>'linea_id')::uuid
     where sl.orden_id = v_ord and coalesce((e->>'cantidad')::numeric, 0) > 0;
    v_docs := v_docs || jsonb_build_array(v_doc->>'numero');
  end loop;
  -- Actualizar lo entregado y el estado de cada línea
  for x in select * from jsonb_array_elements(p_lineas) loop
    update inv_solicitud_lineas set entregada = entregada + coalesce((x->>'cantidad')::numeric, 0) where id = (x->>'linea_id')::uuid;
    update inv_solicitud_lineas set estado = case when entregada >= cantidad - 0.0005 then 'entregada'
                                                 when coalesce((x->>'cerrar')::boolean, false) then 'cerrada' else 'pendiente' end
     where id = (x->>'linea_id')::uuid;
  end loop;
  return jsonb_build_object('salidas', v_docs);
end $$;

-- Cancelar lo que aún no se ha entregado (la tablet de esa área, el almacenista o el Administrador)
create or replace function public.inv_cancelar_solicitud_linea(p_linea uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record; v_rol text := mi_rol(); v_area text := mi_area();
begin
  select * into l from inv_solicitud_lineas where id = p_linea for update;
  if not found then raise exception 'Línea no encontrada.'; end if;
  if coalesce(v_rol, '') not in ('tablet','admin','direccion','almacenista') then raise exception 'Sin permiso.'; end if;
  if v_rol = 'tablet' and v_area is not null and l.area not in (v_area, 'PINTURA', 'INSTALACION') then raise exception 'Es de otra área.'; end if;
  if l.estado <> 'pendiente' then raise exception 'Ya no está pendiente.'; end if;
  if l.entregada > 0 then
    update inv_solicitud_lineas set estado = 'cerrada' where id = p_linea;  -- lo entregado queda; lo que falta ya no se entrega
  else
    update inv_solicitud_lineas set estado = 'cancelada' where id = p_linea;
  end if;
end $$;

-- Si se anula una salida que venía de una solicitud, lo entregado vuelve a quedar pendiente
create or replace function public.inv_sol_revertir_anulacion() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  if new.anulado and not old.anulado then
    for e in select * from inv_solicitud_entregas where documento_id = new.id and not revertida loop
      update inv_solicitud_lineas set entregada = greatest(entregada - e.cantidad, 0), estado = 'pendiente' where id = e.linea_id;
      update inv_solicitud_entregas set revertida = true where id = e.id;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists inv_sol_revertir on public.inv_documentos;
create trigger inv_sol_revertir after update of anulado on public.inv_documentos for each row execute function public.inv_sol_revertir_anulacion();

revoke execute on function public.inv_disponible_pedir(uuid, text, int, uuid) from public, anon;
revoke execute on function public.inv_solicitar(uuid, text, uuid, jsonb, text) from public, anon;
revoke execute on function public.inv_resolver_adicional(uuid, boolean, text) from public, anon;
revoke execute on function public.inv_entregar(jsonb, text) from public, anon;
revoke execute on function public.inv_cancelar_solicitud_linea(uuid) from public, anon;
grant execute on function public.inv_disponible_pedir(uuid, text, int, uuid) to authenticated;
grant execute on function public.inv_solicitar(uuid, text, uuid, jsonb, text) to authenticated;
grant execute on function public.inv_resolver_adicional(uuid, boolean, text) to authenticated;
grant execute on function public.inv_entregar(jsonb, text) to authenticated;
grant execute on function public.inv_cancelar_solicitud_linea(uuid) to authenticated;
