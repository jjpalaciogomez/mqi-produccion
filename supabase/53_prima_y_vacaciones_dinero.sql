-- =====================================================================
-- PAGOS: Prima de servicios y Vacaciones compensadas en dinero
--  * Cada liquidación queda guardada aparte (no cambia la nómina quincenal), con su detalle
--    por persona y su propio archivo Bancolombia.
--  * Vacaciones en dinero: al guardar, los días compensados se descuentan del saldo de vacaciones
--    (registro tipo "Compensadas" en vacaciones); al anular la liquidación se devuelven.
--  * Prima: un módulo nuevo de Pagos ("prima"). Una sola liquidación vigente por semestre.
--  * Escriben quienes editan el módulo (Contabilidad solo consulta, igual que en Nómina).
-- =====================================================================

-- Módulo nuevo "prima" para los mismos roles que ven Nómina
create or replace function public.mis_modulos_pagos() returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when p.rol in ('admin','direccion') then array['jornadalito','jornadaindustrial','horasextra','nomina','programados','ausentismos','vacaciones','prima','informes','causaciones','empleados']
    when p.rol = 'rrhh' then array['empleados','nomina','programados','ausentismos','vacaciones','prima']
    when p.rol = 'contabilidad' then array['horasextra','nomina','empleados','programados','ausentismos','vacaciones','prima','informes','causaciones']
    when p.rol = 'litografia' then array['jornadalito']
    else array[]::text[] end || coalesce(p.modulos_pagos, '{}')
  from public.perfiles p where p.user_id = auth.uid()
$$;

create sequence if not exists public.liquidaciones_seq;

create table if not exists public.liquidaciones (
  id text primary key default 'LQ' || lpad(nextval('public.liquidaciones_seq')::text, 4, '0'),
  tipo text not null check (tipo in ('Prima','Vacaciones en dinero')),
  periodo text not null,                    -- Prima: '2026-2' (2.º semestre); Vacaciones: fecha de pago
  fecha_pago date not null,
  estado text not null default 'Liquidada' check (estado in ('Liquidada','Pagada','Anulada')),
  total numeric not null default 0,
  nota text,
  motivo_anulacion text,
  creado timestamptz not null default now(),
  creado_por uuid default auth.uid(),
  pagado_en timestamptz
);
-- Una sola prima vigente por semestre
create unique index if not exists liquidaciones_prima_unica on public.liquidaciones (periodo) where tipo = 'Prima' and estado <> 'Anulada';

create table if not exists public.liquidaciones_detalle (
  id bigint generated always as identity primary key,
  liquidacion_id text not null references public.liquidaciones(id) on delete cascade,
  empleado_id text not null references public.empleados(id),
  nombre text,
  desde date,
  hasta date,
  dias numeric not null default 0,          -- Prima: días del semestre; Vacaciones: días hábiles compensados
  dias_descontados numeric not null default 0, -- Prima: licencias / ausencias no remuneradas
  salario numeric not null default 0,
  aux_transporte numeric not null default 0,
  base numeric not null default 0,
  valor numeric not null default 0,
  observacion text
);
create index if not exists liquidaciones_detalle_liq on public.liquidaciones_detalle (liquidacion_id);
create index if not exists liquidaciones_detalle_emp on public.liquidaciones_detalle (empleado_id);

alter table public.vacaciones add column if not exists liquidacion_id text references public.liquidaciones(id);
alter table public.vacaciones drop constraint if exists vacaciones_tipo_check;
alter table public.vacaciones add constraint vacaciones_tipo_check check (tipo = any (array['Periodo','Saldo inicial','Compensadas']));

alter table public.liquidaciones enable row level security;
alter table public.liquidaciones_detalle enable row level security;
revoke all on public.liquidaciones, public.liquidaciones_detalle from anon;
revoke insert, update, delete, truncate on public.liquidaciones, public.liquidaciones_detalle from authenticated;
grant select on public.liquidaciones, public.liquidaciones_detalle to authenticated;
drop policy if exists lee on public.liquidaciones;
drop policy if exists lee on public.liquidaciones_detalle;
create policy lee on public.liquidaciones for select to authenticated
  using (public.puede_pagos(case when tipo = 'Prima' then 'prima' else 'vacaciones' end, 'informes'));
create policy lee on public.liquidaciones_detalle for select to authenticated
  using (exists (select 1 from public.liquidaciones l where l.id = liquidacion_id
                 and public.puede_pagos(case when l.tipo = 'Prima' then 'prima' else 'vacaciones' end, 'informes')));

do $$ declare t text; begin
  foreach t in array array['liquidaciones','liquidaciones_detalle'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;

-- Guarda una liquidación completa (encabezado + detalle) en una sola operación
-- p_filas: [{empleado_id, nombre, desde, hasta, dias, dias_descontados, salario, aux_transporte, base, valor, observacion}]
create or replace function public.guardar_liquidacion(p_tipo text, p_periodo text, p_fecha date, p_nota text, p_filas jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_id text; f jsonb; v_mod text := case when p_tipo = 'Prima' then 'prima' else 'vacaciones' end; v_total numeric := 0;
begin
  if not public.edita_pagos(v_mod) then raise exception 'Sin permiso para liquidar (%).', p_tipo; end if;
  if p_tipo not in ('Prima','Vacaciones en dinero') then raise exception 'Tipo de liquidación no válido'; end if;
  if jsonb_array_length(coalesce(p_filas, '[]')) = 0 then raise exception 'No hay personas para liquidar'; end if;
  if p_tipo = 'Prima' and exists (select 1 from liquidaciones where tipo = 'Prima' and periodo = p_periodo and estado <> 'Anulada') then
    raise exception 'Ya hay una prima liquidada para ese semestre. Anúlala primero si necesitas rehacerla.';
  end if;
  select coalesce(sum((x->>'valor')::numeric), 0) into v_total from jsonb_array_elements(p_filas) x;
  insert into liquidaciones (tipo, periodo, fecha_pago, nota, total) values (p_tipo, p_periodo, p_fecha, nullif(trim(coalesce(p_nota, '')), ''), v_total)
  returning id into v_id;
  for f in select * from jsonb_array_elements(p_filas) loop
    if coalesce((f->>'valor')::numeric, 0) < 0 then raise exception 'Valor negativo para %', f->>'nombre'; end if;
    insert into liquidaciones_detalle (liquidacion_id, empleado_id, nombre, desde, hasta, dias, dias_descontados, salario, aux_transporte, base, valor, observacion)
    values (v_id, f->>'empleado_id', f->>'nombre', nullif(f->>'desde', '')::date, nullif(f->>'hasta', '')::date,
            coalesce((f->>'dias')::numeric, 0), coalesce((f->>'dias_descontados')::numeric, 0), coalesce((f->>'salario')::numeric, 0),
            coalesce((f->>'aux_transporte')::numeric, 0), coalesce((f->>'base')::numeric, 0), round(coalesce((f->>'valor')::numeric, 0)),
            nullif(trim(coalesce(f->>'observacion', '')), ''));
    -- Vacaciones en dinero: los días compensados salen del saldo de vacaciones
    if p_tipo = 'Vacaciones en dinero' then
      insert into vacaciones (id, empleado_id, nombre, fecha_inicio, fecha_fin, dias_habiles, observacion, estado, fecha_registro, tipo, liquidacion_id)
      values ('VC' || v_id || '-' || (f->>'empleado_id'), f->>'empleado_id', f->>'nombre', p_fecha, p_fecha, coalesce((f->>'dias')::numeric, 0),
              'Compensadas en dinero (' || v_id || ')' || coalesce(' · ' || nullif(trim(coalesce(f->>'observacion', '')), ''), ''),
              'Activo', to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI'), 'Compensadas', v_id);
    end if;
  end loop;
  return v_id;
end $$;

create or replace function public.marcar_liquidacion_pagada(p_id text, p_pagada boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from liquidaciones where id = p_id for update;
  if not found then raise exception 'No existe la liquidación %', p_id; end if;
  if not public.edita_pagos(case when l.tipo = 'Prima' then 'prima' else 'vacaciones' end) then raise exception 'Sin permiso'; end if;
  if l.estado = 'Anulada' then raise exception 'La liquidación está anulada'; end if;
  update liquidaciones set estado = case when p_pagada then 'Pagada' else 'Liquidada' end, pagado_en = case when p_pagada then now() end where id = p_id;
end $$;

create or replace function public.anular_liquidacion(p_id text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from liquidaciones where id = p_id for update;
  if not found then raise exception 'No existe la liquidación %', p_id; end if;
  if not public.edita_pagos(case when l.tipo = 'Prima' then 'prima' else 'vacaciones' end) then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo de la anulación'; end if;
  if l.estado = 'Anulada' then return; end if;
  update liquidaciones set estado = 'Anulada', motivo_anulacion = trim(p_motivo) where id = p_id;
  -- Los días de vacaciones compensados vuelven al saldo
  update vacaciones set estado = 'Anulado' where liquidacion_id = p_id;
end $$;

revoke execute on function public.guardar_liquidacion(text, text, date, text, jsonb), public.marcar_liquidacion_pagada(text, boolean),
  public.anular_liquidacion(text, text) from public, anon;
grant execute on function public.guardar_liquidacion(text, text, date, text, jsonb), public.marcar_liquidacion_pagada(text, boolean),
  public.anular_liquidacion(text, text) to authenticated;

select 'ok' as r;
