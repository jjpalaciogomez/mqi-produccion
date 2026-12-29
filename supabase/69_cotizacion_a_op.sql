-- =====================================================================
-- Etapa 5: paso de cotización a OP (pasar a OP es la aprobación).
--  * Toda OP nueva sale de una cotización aprobada, con número consecutivo (desde ajustes.cotizacion.op_desde = 3953).
--    El diseñador ya no crea OP desde la OT, y nadie escribe el número a mano.
--  * Al pasar se pide la fecha de compromiso y, si hay, la OT de Diseño: la OP queda unida a ella y el diseñador
--    hace la documentación técnica (si esa OT ya tenía una OP sin número, se usa esa misma).
--  * Los ítems de la cotización pasan como ítems de la OP (descripción y cantidad).
--  * Presupuesto de la OP: horas por área (horas por unidad × cantidad) y materiales autorizados.
-- =====================================================================

alter table public.ordenes add column if not exists cotizacion_id uuid references public.cotizaciones(id) on delete set null;

-- Horas presupuestadas por área (se compararán con lo real en Indicadores)
create table if not exists public.op_presupuesto_horas (
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  area text not null,
  horas numeric not null default 0,
  primary key (orden_id, area)
);
-- Materiales autorizados por ítem y área (la tablet pedirá contra esto; los adicionales tendrán origen 'adicional')
create table if not exists public.op_materiales_autorizados (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  item_numero integer,            -- null = instalación
  item_descripcion text,
  area text not null,
  material_id uuid references public.inv_materiales(id) on delete set null,
  codigo text, nombre text, unidad text,
  cantidad numeric not null default 0,     -- autorizada (por unidad × cantidad del ítem)
  costo_unitario numeric,                  -- precio con que se cotizó
  origen text not null default 'cotizacion' check (origen in ('cotizacion', 'adicional')),
  creado timestamptz not null default now()
);
create index if not exists op_mat_aut_orden_ix on public.op_materiales_autorizados (orden_id, area);

alter table public.op_presupuesto_horas enable row level security;
alter table public.op_materiales_autorizados enable row level security;
drop policy if exists lee on public.op_presupuesto_horas;
drop policy if exists escribe on public.op_presupuesto_horas;
drop policy if exists lee on public.op_materiales_autorizados;
drop policy if exists escribe on public.op_materiales_autorizados;
create policy lee on public.op_presupuesto_horas for select to authenticated using (true);
create policy escribe on public.op_presupuesto_horas for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
create policy lee on public.op_materiales_autorizados for select to authenticated using (true);
create policy escribe on public.op_materiales_autorizados for all to authenticated using (public.es_gestor()) with check (public.es_gestor());

-- Número de texto de la cotización ("0,5", "1.25", 3) → numeric
create or replace function public._cot_num(v jsonb) returns numeric language sql immutable as $$
  select coalesce(nullif(replace(trim(both '"' from coalesce(v::text, '')), ',', '.'), '')::numeric, 0)
$$;

-- El número que tendrá la próxima OP: desde op_desde (3953) o el siguiente a la última OP del sistema, saltando los
-- números ya usados (en el programa anterior hay números sueltos como 3988 o 21170 que no deben correr el consecutivo)
create or replace function public.siguiente_numero_op() returns integer language plpgsql stable security definer set search_path = public as $$
declare n int;
begin
  n := greatest(
    coalesce((select (valor->>'op_desde')::int from ajustes where clave = 'cotizacion'), 1),
    coalesce((select max(regexp_replace(numero, '\D', '', 'g')::bigint) from ordenes where not numero_provisional and numero ~* '^\s*(op)?\s*\d{1,7}\s*$'), 0) + 1);
  while exists (select 1 from op_anteriores where trim(numero::text) = n::text)
     or exists (select 1 from ordenes where regexp_replace(lower(numero), '^\s*op\s*', '') = n::text) loop
    n := n + 1;
  end loop;
  return n;
end $$;
grant execute on function public.siguiente_numero_op() to authenticated;

create or replace function public.pasar_cotizacion_a_op(p_cot uuid, p_fecha_compromiso date, p_ot text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c record; t record; v_prev uuid; v_prev_prov boolean; v_prev_num text; v_id uuid; v_num int; v_ot text := nullif(trim(coalesce(p_ot, '')), '');
  it jsonb; ar jsonb; m jsonb; li jsonb; i int := 0; v_cant numeric; v_desc text; v_items_previos int;
begin
  if not public.es_gestor() then raise exception 'Solo el Administrador o Dirección pasan cotizaciones a OP'; end if;
  if p_fecha_compromiso is null then raise exception 'Escribe la fecha de compromiso'; end if;
  perform pg_advisory_xact_lock(hashtext('numero_op'));
  select * into c from cotizaciones where id = p_cot for update;
  if not found then raise exception 'No existe la cotización'; end if;
  -- Pasar a OP es la aprobación: sale de borrador (o de enviada/aprobada en las que ya estaban así)
  if c.estado not in ('borrador', 'enviada', 'aprobada') then raise exception 'Esta cotización no se puede pasar a OP (estado: %)', c.estado; end if;
  if c.tercero_id is null then raise exception 'La cotización necesita cliente para pasar a OP'; end if;
  if jsonb_array_length(coalesce(c.items, '[]'::jsonb)) = 0 then raise exception 'La cotización necesita al menos un ítem para pasar a OP'; end if;
  if exists (select 1 from cotizaciones where numero = c.numero and id <> c.id and estado = 'en_op') then
    raise exception 'Otra versión de la cotización % ya pasó a OP', c.numero;
  end if;
  select nombre into t from terceros where id = c.tercero_id;
  v_num := public.siguiente_numero_op();

  if v_ot is not null then
    if not exists (select 1 from diseno_ot where numero = v_ot) then raise exception 'No existe la OT %', v_ot; end if;
    select id, numero_provisional, numero into v_prev, v_prev_prov, v_prev_num from ordenes where diseno_ot = v_ot limit 1;
    if v_prev is not null and not v_prev_prov then raise exception 'La OT % ya está unida a la OP %', v_ot, v_prev_num; end if;
  end if;

  if v_prev is not null then
    -- La OT ya tenía una OP sin número (creada por el diseñador antes de este cambio): se usa esa
    update ordenes set numero = v_num::text, numero_provisional = false, fecha_compromiso = p_fecha_compromiso,
      cliente = coalesce(t.nombre, cliente), proyecto = coalesce(nullif(c.nombre, ''), proyecto), comercial = coalesce(c.comercial, comercial),
      cotizacion_id = c.id
    where id = v_prev;
    v_id := v_prev;
  else
    insert into ordenes (numero, numero_provisional, cliente, proyecto, comercial, fecha_ingreso, fecha_compromiso, prioridad, estado, notas,
                         diseno_ot, requiere_documentacion, cotizacion_id)
    values (v_num::text, false, coalesce(t.nombre, 'Sin cliente'), coalesce(nullif(c.nombre, ''), 'Cotización ' || c.numero), c.comercial,
            (now() at time zone 'America/Bogota')::date, p_fecha_compromiso, 3,
            case when v_ot is null then 'borrador' else 'en_diseno' end,
            'Creada desde la cotización ' || c.numero || case when c.version > 1 then ' v' || c.version else '' end,
            v_ot, v_ot is not null, c.id)
    returning id into v_id;
  end if;

  -- Ítems (solo si la OP aún no tiene)
  select count(*) into v_items_previos from items where orden_id = v_id;
  for it in select * from jsonb_array_elements(coalesce(c.items, '[]'::jsonb)) loop
    i := i + 1;
    v_cant := public._cot_num(it->'cantidad');
    v_desc := coalesce(nullif(trim(it->>'descripcion'), ''), nullif(trim(it->>'nombre'), ''), 'Ítem ' || i);
    if v_items_previos = 0 then
      insert into items (orden_id, numero, descripcion, cantidad) values (v_id, i, v_desc, v_cant);
    end if;
    for ar in select * from jsonb_array_elements(coalesce(it->'areas', '[]'::jsonb)) loop
      if public._cot_num(ar->'horas') > 0 then
        insert into op_presupuesto_horas (orden_id, area, horas) values (v_id, ar->>'area', public._cot_num(ar->'horas') * v_cant)
        on conflict (orden_id, area) do update set horas = op_presupuesto_horas.horas + excluded.horas;
      end if;
      for m in select * from jsonb_array_elements(coalesce(ar->'materiales', '[]'::jsonb)) loop
        if public._cot_num(m->'cantidad') > 0 then
          insert into op_materiales_autorizados (orden_id, item_numero, item_descripcion, area, material_id, codigo, nombre, unidad, cantidad, costo_unitario)
          values (v_id, i, v_desc, ar->>'area', nullif(m->>'material_id', '')::uuid, m->>'codigo', m->>'nombre', m->>'unidad',
                  public._cot_num(m->'cantidad') * v_cant, public._cot_num(m->'precio'));
        end if;
      end loop;
    end loop;
  end loop;

  -- Instalación: horas (instaladores × horas de cada horario) y sus materiales
  if coalesce((c.instalacion->>'incluir')::boolean, false) then
    for li in select * from jsonb_array_elements(coalesce(c.instalacion->'lineas', '[]'::jsonb)) loop
      if public._cot_num(li->'instaladores') * public._cot_num(li->'horas') > 0 then
        insert into op_presupuesto_horas (orden_id, area, horas) values (v_id, 'INSTALACION', public._cot_num(li->'instaladores') * public._cot_num(li->'horas'))
        on conflict (orden_id, area) do update set horas = op_presupuesto_horas.horas + excluded.horas;
      end if;
    end loop;
    for m in select * from jsonb_array_elements(coalesce(c.instalacion->'materiales', '[]'::jsonb)) loop
      if public._cot_num(m->'cantidad') > 0 then
        insert into op_materiales_autorizados (orden_id, item_numero, item_descripcion, area, material_id, codigo, nombre, unidad, cantidad, costo_unitario)
        values (v_id, null, 'Instalación', 'INSTALACION', nullif(m->>'material_id', '')::uuid, m->>'codigo', m->>'nombre', m->>'unidad',
                public._cot_num(m->'cantidad'), public._cot_num(m->'precio'));
      end if;
    end loop;
  end if;

  update cotizaciones set estado = 'en_op', op_numero = v_num::text, orden_id = v_id, ot_numero = coalesce(v_ot, ot_numero),
    aprobada_por = coalesce(aprobada_por, auth.uid()), aprobada_en = coalesce(aprobada_en, now()) where id = c.id;
  return v_id;
end $$;
revoke execute on function public.pasar_cotizacion_a_op(uuid, date, text) from public, anon;
grant execute on function public.pasar_cotizacion_a_op(uuid, date, text) to authenticated;

-- El diseñador ya no crea OP desde la OT: toda OP sale de una cotización aprobada
create or replace function public.crear_op_desde_ot(p_ot text, p_numero text default null, p_fecha_compromiso date default null)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Las OP ya no se crean desde la OT: salen de la cotización aprobada (Cotizaciones → Pasar a OP), donde se une la OT %', p_ot;
end $$;

-- Ni se escribe el número a mano
create or replace function public.asignar_numero_op(p_orden uuid, p_numero text, p_fecha_compromiso date)
returns void language plpgsql security definer set search_path = public as $$
begin
  raise exception 'El número de OP lo asigna el sistema al pasar la cotización aprobada a OP';
end $$;
