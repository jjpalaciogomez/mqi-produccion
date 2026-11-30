-- =====================================================================
-- DISEÑO (Tablero de Diseño MQI): órdenes de trabajo de diseño (OT), horas por diseñador,
-- estado del equipo y configuración. Migrado desde TABLERO_DISEÑO_MQI (Google Sheets + Apps Script).
-- Mismas reglas del programa anterior:
--  * Gerencia/Administrador ve y edita todo, elimina OT y fija las tarifas por hora.
--  * Diseñador: ve solo sus OT (Diseñador 1 o 2); cambia estado, fechas de diseño y observaciones;
--    registra y borra sus horas; no crea OT.
--  * Planeador: como el diseñador, pero también crea OT y asigna diseñadores.
--  * Comercial: crea OT y ve/edita solo las suyas (sin estado ni fechas de diseño).
-- =====================================================================

alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check
  check (rol in ('admin','direccion','consulta','tablet','logistica','conductor','rrhh','contabilidad','litografia','disenador','planeador','comercial'));
-- Nombre con el que la persona aparece en las OT (p. ej. "JULIAN VILLA")
alter table public.perfiles add column if not exists diseno_nombre text;

create or replace function public.mi_diseno() returns text
language sql stable security definer set search_path = public as $$
  select upper(trim(coalesce(diseno_nombre, ''))) from public.perfiles where user_id = auth.uid()
$$;
create or replace function public.ve_diseno() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('admin','direccion','disenador','planeador','comercial'), false)
$$;
revoke execute on function public.mi_diseno() from public, anon;
revoke execute on function public.ve_diseno() from public, anon;
grant execute on function public.mi_diseno() to authenticated;
grant execute on function public.ve_diseno() to authenticated;

-- ---------- Tablas ----------
create table if not exists public.diseno_ot (
  numero text primary key,                 -- OT-0001 (mismo consecutivo de la hoja)
  fecha_ingreso date not null default ((now() at time zone 'America/Bogota')::date),
  cliente text not null,
  proyecto text not null,
  linea text,
  prioridad text default 'Media',
  f_entrega_cliente date,
  comercial text,
  disenador1 text,
  disenador2 text,
  f_inicio date,
  f_entrega_prometida date,
  estado text not null default 'Pendiente de asignar',
  f_ultimo_cambio date,
  observaciones text,
  fecha_cierre date,
  creado_por uuid default auth.uid(),
  actualizado timestamptz not null default now()
);
create index if not exists diseno_ot_dis1 on public.diseno_ot (upper(disenador1));
create index if not exists diseno_ot_dis2 on public.diseno_ot (upper(disenador2));

create table if not exists public.diseno_horas (
  id text primary key default ('rh_' || (extract(epoch from clock_timestamp()) * 1000)::bigint || '_' || substr(md5(random()::text), 1, 4)),
  fecha date not null,
  ot text not null,
  disenador text not null,
  horas numeric(8,2) not null check (horas > 0),
  observaciones text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists diseno_horas_ot on public.diseno_horas (ot);

create table if not exists public.diseno_estado_hoy (
  disenador text primary key,              -- en MAYÚSCULAS
  ot_activa text,
  actualizado timestamptz,
  nota text
);

create table if not exists public.diseno_config (
  clave text primary key,                  -- listas: estados, lineas, prioridades, disenadores, comerciales
  valor jsonb not null
);

-- Tarifas por hora: solo Gerencia/Administrador (los diseñadores no ven costos)
create table if not exists public.diseno_tarifas (
  disenador text primary key,
  valor_hora numeric(12,2) not null default 0
);

-- ---------- Reglas automáticas de la hoja + permisos por campo ----------
create or replace function public.diseno_ot_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rol text := coalesce(public.mi_rol(), ''); v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and v_rol not in ('admin','direccion') then
    new.numero := old.numero; new.fecha_ingreso := old.fecha_ingreso;
    if v_rol = 'disenador' then
      new.cliente := old.cliente; new.proyecto := old.proyecto; new.linea := old.linea; new.prioridad := old.prioridad;
      new.f_entrega_cliente := old.f_entrega_cliente; new.comercial := old.comercial;
      new.disenador1 := old.disenador1; new.disenador2 := old.disenador2; new.fecha_cierre := old.fecha_cierre;
    elsif v_rol = 'planeador' then
      new.cliente := old.cliente; new.proyecto := old.proyecto; new.linea := old.linea; new.comercial := old.comercial;
    elsif v_rol = 'comercial' then
      new.f_inicio := old.f_inicio; new.f_entrega_prometida := old.f_entrega_prometida; new.estado := old.estado;
      new.fecha_cierre := old.fecha_cierre; new.comercial := old.comercial;
    end if;
  end if;
  -- Igual que la hoja: al asignar diseñador arranca el diseño
  if coalesce(new.disenador1, '') <> '' and new.f_inicio is null then new.f_inicio := v_hoy; end if;
  if coalesce(new.disenador1, '') <> '' and coalesce(new.estado, 'Pendiente de asignar') = 'Pendiente de asignar' then new.estado := 'En diseño'; end if;
  if tg_op = 'INSERT' then
    new.f_ultimo_cambio := coalesce(new.f_ultimo_cambio, v_hoy);
  elsif new.estado is distinct from old.estado then
    new.f_ultimo_cambio := v_hoy;
  end if;
  new.actualizado := now();
  return new;
end $$;
drop trigger if exists diseno_ot_reglas on public.diseno_ot;
create trigger diseno_ot_reglas before insert or update on public.diseno_ot for each row execute function public.diseno_ot_reglas();

-- ---------- Seguridad (RLS) ----------
alter table public.diseno_ot enable row level security;
alter table public.diseno_horas enable row level security;
alter table public.diseno_estado_hoy enable row level security;
alter table public.diseno_config enable row level security;
alter table public.diseno_tarifas enable row level security;

do $$ declare t text; begin
  foreach t in array array['diseno_ot','diseno_horas','diseno_estado_hoy','diseno_config','diseno_tarifas'] loop
    execute format('drop policy if exists lee on public.%I', t);
    execute format('drop policy if exists escribe on public.%I', t);
    execute format('drop policy if exists registra on public.%I', t);
    execute format('drop policy if exists corrige on public.%I', t);
    execute format('drop policy if exists elimina on public.%I', t);
  end loop;
end $$;

-- OT: cada quien ve las suyas; Gerencia todas
create policy lee on public.diseno_ot for select to authenticated using (
  public.es_gestor()
  or (public.mi_rol() in ('disenador','planeador') and (upper(trim(coalesce(disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(disenador2,''))) = public.mi_diseno()))
  or (public.mi_rol() = 'comercial' and upper(trim(coalesce(comercial,''))) = public.mi_diseno()));
create policy corrige on public.diseno_ot for update to authenticated using (
  public.es_gestor()
  or (public.mi_rol() in ('disenador','planeador') and (upper(trim(coalesce(disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(disenador2,''))) = public.mi_diseno()))
  or (public.mi_rol() = 'comercial' and upper(trim(coalesce(comercial,''))) = public.mi_diseno()))
  with check (true);
create policy elimina on public.diseno_ot for delete to authenticated using (public.es_gestor());
-- Las OT nuevas se crean con crear_ot() (asigna el consecutivo sin repetir)

-- Horas: cada diseñador las suyas; Gerencia todas
create policy lee on public.diseno_horas for select to authenticated using (public.es_gestor() or upper(trim(disenador)) = public.mi_diseno());
create policy registra on public.diseno_horas for insert to authenticated with check (
  public.es_gestor() or (public.mi_rol() in ('disenador','planeador') and upper(trim(disenador)) = public.mi_diseno()));
create policy elimina on public.diseno_horas for delete to authenticated using (public.es_gestor() or upper(trim(disenador)) = public.mi_diseno());

-- Estado del equipo: lo ve todo Diseño; cada quien actualiza su fila
create policy lee on public.diseno_estado_hoy for select to authenticated using (public.ve_diseno());
create policy escribe on public.diseno_estado_hoy for all to authenticated
  using (public.es_gestor() or upper(disenador) = public.mi_diseno())
  with check (public.es_gestor() or upper(disenador) = public.mi_diseno());

create policy lee on public.diseno_config for select to authenticated using (public.ve_diseno());
create policy escribe on public.diseno_config for all to authenticated using (public.es_gestor()) with check (public.es_gestor());

create policy lee on public.diseno_tarifas for select to authenticated using (public.es_gestor());
create policy escribe on public.diseno_tarifas for all to authenticated using (public.es_gestor()) with check (public.es_gestor());

-- ---------- Crear OT con consecutivo sin duplicados (reemplaza getNextOT + LockService) ----------
create or replace function public.crear_ot(p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare v_rol text := coalesce(public.mi_rol(), ''); v_num int; v_ot text; v_yo text := public.mi_diseno();
begin
  if v_rol not in ('admin','direccion','planeador','comercial') then raise exception 'Tu usuario no puede crear órdenes de trabajo'; end if;
  if coalesce(trim(p->>'cliente'), '') = '' or coalesce(trim(p->>'proyecto'), '') = '' then raise exception 'Cliente y Proyecto son obligatorios'; end if;
  perform pg_advisory_xact_lock(hashtext('diseno_ot_consecutivo'));
  select coalesce(max((substring(numero from '([0-9]+)\s*$'))::int), 0) + 1 into v_num from diseno_ot;
  v_ot := 'OT-' || lpad(v_num::text, 4, '0');
  insert into diseno_ot (numero, fecha_ingreso, cliente, proyecto, linea, prioridad, f_entrega_cliente, comercial,
    disenador1, disenador2, f_inicio, f_entrega_prometida, estado, observaciones, fecha_cierre)
  values (v_ot, coalesce(nullif(p->>'fecha_ingreso','')::date, (now() at time zone 'America/Bogota')::date),
    trim(p->>'cliente'), trim(p->>'proyecto'), nullif(p->>'linea',''), coalesce(nullif(p->>'prioridad',''), 'Media'),
    nullif(p->>'f_entrega_cliente','')::date,
    case when v_rol = 'comercial' then coalesce(nullif(v_yo,''), p->>'comercial') else nullif(p->>'comercial','') end,
    case when v_rol = 'planeador' and coalesce(p->>'disenador1','') = '' then v_yo else nullif(p->>'disenador1','') end,
    nullif(p->>'disenador2',''),
    case when v_rol = 'comercial' then null else nullif(p->>'f_inicio','')::date end,
    case when v_rol = 'comercial' then null else nullif(p->>'f_entrega_prometida','')::date end,
    case when v_rol = 'comercial' then 'Pendiente de asignar' else coalesce(nullif(p->>'estado',''), 'Pendiente de asignar') end,
    nullif(p->>'observaciones',''),
    case when v_rol in ('admin','direccion') then nullif(p->>'fecha_cierre','')::date end);
  return v_ot;
end $$;
revoke execute on function public.crear_ot(jsonb) from public, anon;
grant execute on function public.crear_ot(jsonb) to authenticated;

-- Horas totales por OT (incluye las de otros diseñadores de la misma OT) para quien puede ver esa OT
create or replace function public.diseno_horas_ot() returns table (ot text, horas numeric)
language sql stable security definer set search_path = public as $$
  select h.ot, sum(h.horas) from diseno_horas h
  where public.es_gestor() or exists (select 1 from diseno_ot o where o.numero = h.ot and (
    upper(trim(coalesce(o.disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(o.disenador2,''))) = public.mi_diseno()
    or (public.mi_rol() = 'comercial' and upper(trim(coalesce(o.comercial,''))) = public.mi_diseno())))
  group by h.ot
$$;
revoke execute on function public.diseno_horas_ot() from public, anon;
grant execute on function public.diseno_horas_ot() to authenticated;

-- Tiempo real
do $$ declare t text; begin
  foreach t in array array['diseno_ot','diseno_horas','diseno_estado_hoy','diseno_config','diseno_tarifas'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;

select 'ok' as r;
