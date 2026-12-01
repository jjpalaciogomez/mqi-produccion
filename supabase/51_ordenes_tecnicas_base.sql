-- =====================================================================
-- Órdenes de producción desde Diseño · ETAPA 1 (bases y Configuración)
--  * OP en estado nuevo "en_diseno": existe desde Diseño pero NO sale en tablets, programación,
--    tablero de activas ni indicadores (todos filtran borrador/en_planta) hasta liberarla.
--  * Enlace OT de Diseño → OP (una OP por OT). El diseñador crea la OP y digita su número (decisión 1).
--  * Catálogo técnico (materiales, referencias, colores, espesores, herrajes, acabados, unidades).
--  * Plantillas por familia de producto × área: campos técnicos (obligatorio / opcional / no aplica),
--    checklist de validación y páginas predeterminadas.
--  * Almacenamiento de imágenes (privado) + medidor de espacio usado.
-- =====================================================================

-- ---------- OP: estado en diseño + enlace a la OT ----------
alter table public.ordenes drop constraint if exists ordenes_estado_check;
alter table public.ordenes add constraint ordenes_estado_check
  check (estado in ('en_diseno','borrador','en_planta','terminada','entregada','anulada'));
alter table public.ordenes add column if not exists diseno_ot text
  references public.diseno_ot(numero) on update cascade on delete set null;
create unique index if not exists ordenes_diseno_ot_unica on public.ordenes (diseno_ot) where diseno_ot is not null;

-- Crea la OP de una OT de Diseño (Gerencia, o el diseñador/planeador asignado a la OT)
create or replace function public.crear_op_desde_ot(p_ot text, p_numero text, p_fecha_compromiso date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare o record; v_id uuid; v_num text := trim(coalesce(p_numero, '')); v_rol text := coalesce(public.mi_rol(), '');
begin
  select * into o from diseno_ot where numero = p_ot;
  if not found then raise exception 'No existe la OT %', p_ot; end if;
  if not (public.es_gestor() or (v_rol in ('disenador','planeador') and
          (upper(trim(coalesce(o.disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(o.disenador2,''))) = public.mi_diseno()))) then
    raise exception 'Solo Gerencia o el diseñador asignado a la OT pueden crear su OP';
  end if;
  if v_num = '' then raise exception 'Escribe el número de la OP'; end if;
  if exists (select 1 from ordenes where diseno_ot = p_ot) then raise exception 'La OT % ya tiene una OP', p_ot; end if;
  if exists (select 1 from ordenes where regexp_replace(regexp_replace(lower(numero), '^\s*op', ''), '[^0-9a-z]', '', 'g')
                                     = regexp_replace(regexp_replace(lower(v_num), '^\s*op', ''), '[^0-9a-z]', '', 'g')) then
    raise exception 'Ya existe una OP con el número %', v_num;
  end if;
  insert into ordenes (numero, cliente, proyecto, comercial, fecha_compromiso, prioridad, estado, notas, diseno_ot)
  values (v_num, o.cliente, o.proyecto, o.comercial, coalesce(p_fecha_compromiso, o.f_entrega_cliente),
          case o.prioridad when 'Alta' then 1 when 'Baja' then 5 else 3 end, 'en_diseno',
          'Creada desde ' || p_ot || ' (Diseño)', p_ot)
  returning id into v_id;
  return v_id;
end $$;

-- Enlaza una OP ya existente a una OT (solo Gerencia)
create or replace function public.enlazar_op_ot(p_ot text, p_orden uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_gestor() then raise exception 'Solo Gerencia puede enlazar OP'; end if;
  if exists (select 1 from ordenes where diseno_ot = p_ot and id <> p_orden) then raise exception 'La OT % ya tiene otra OP', p_ot; end if;
  update ordenes set diseno_ot = p_ot where id = p_orden;
end $$;

revoke execute on function public.crear_op_desde_ot(text, text, date), public.enlazar_op_ot(text, uuid) from public, anon;
grant execute on function public.crear_op_desde_ot(text, text, date), public.enlazar_op_ot(text, uuid) to authenticated;

-- ---------- Catálogo técnico ----------
create table if not exists public.catalogo_tecnico (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('material','referencia','color','espesor','herraje','acabado','unidad')),
  codigo text,
  nombre text not null,
  detalle text,                         -- descripción, proveedor, norma…
  atributos jsonb not null default '{}',-- p. ej. una referencia: {"material":"<id>"}
  orden int not null default 0,
  activo boolean not null default true,
  actualizado timestamptz not null default now(),
  unique (tipo, nombre)
);

-- ---------- Plantillas por familia × área ----------
-- campos:    [{clave, etiqueta, tipo: texto|numero|medidas|catalogo, catalogo?: tipo, unidad?, regla: obligatorio|opcional|no_aplica}]
-- checklist: [{texto, regla: obligatorio|opcional}]
-- paginas:   [{nombre}]  (páginas que el sistema propone al crear la orden)
create table if not exists public.plantillas_op (
  id uuid primary key default gen_random_uuid(),
  familia text not null,
  area text not null references public.areas(codigo) on update cascade,
  nombre text,
  campos jsonb not null default '[]',
  checklist jsonb not null default '[]',
  paginas jsonb not null default '[]',
  activo boolean not null default true,
  actualizado timestamptz not null default now(),
  unique (familia, area)
);

alter table public.catalogo_tecnico enable row level security;
alter table public.plantillas_op enable row level security;
drop policy if exists lee on public.catalogo_tecnico;
drop policy if exists escribe on public.catalogo_tecnico;
drop policy if exists lee on public.plantillas_op;
drop policy if exists escribe on public.plantillas_op;
create policy lee on public.catalogo_tecnico for select to authenticated using (true);
create policy escribe on public.catalogo_tecnico for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
create policy lee on public.plantillas_op for select to authenticated using (true);
create policy escribe on public.plantillas_op for all to authenticated using (public.es_gestor()) with check (public.es_gestor());

do $$ declare t text; begin
  foreach t in array array['catalogo_tecnico','plantillas_op'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;

-- Unidades de medida de partida (se pueden editar, ordenar o desactivar en Configuración)
insert into public.catalogo_tecnico (tipo, codigo, nombre, orden) values
  ('unidad','mm','Milímetros',1), ('unidad','cm','Centímetros',2), ('unidad','m','Metros',3),
  ('unidad','m2','Metros cuadrados',4), ('unidad','und','Unidades',5), ('unidad','ml','Metros lineales',6)
on conflict (tipo, nombre) do nothing;

-- Plantilla de ejemplo con el caso del requerimiento: una orden de Madera no se libera sin
-- referencia del tablero, espesor y dimensiones (editable en Configuración)
insert into public.plantillas_op (familia, area, nombre, campos, checklist, paginas) values
  ('MADERA', 'MADERA', 'Madera · ejemplo',
   '[{"clave":"tablero","etiqueta":"Referencia del tablero","tipo":"catalogo","catalogo":"referencia","regla":"obligatorio"},
     {"clave":"espesor","etiqueta":"Espesor","tipo":"catalogo","catalogo":"espesor","regla":"obligatorio"},
     {"clave":"medidas","etiqueta":"Dimensiones (ancho × alto × fondo)","tipo":"medidas","unidad":"mm","regla":"obligatorio"},
     {"clave":"canto","etiqueta":"Canto","tipo":"catalogo","catalogo":"material","regla":"opcional"},
     {"clave":"acabado","etiqueta":"Acabado","tipo":"catalogo","catalogo":"acabado","regla":"opcional"}]',
   '[{"texto":"Render o imagen de referencia","regla":"obligatorio"},{"texto":"Plano con medidas","regla":"obligatorio"},{"texto":"Tabla de materiales","regla":"obligatorio"}]',
   '[{"nombre":"Render y referencia"},{"nombre":"Planos y despiece"},{"nombre":"Materiales y herrajes"}]')
on conflict (familia, area) do nothing;

-- ---------- Almacenamiento de imágenes ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('op-archivos', 'op-archivos', false, 10485760, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

drop policy if exists "op-archivos lee" on storage.objects;
drop policy if exists "op-archivos sube" on storage.objects;
drop policy if exists "op-archivos cambia" on storage.objects;
drop policy if exists "op-archivos borra" on storage.objects;
create policy "op-archivos lee" on storage.objects for select to authenticated using (bucket_id = 'op-archivos');
create policy "op-archivos sube" on storage.objects for insert to authenticated
  with check (bucket_id = 'op-archivos' and (public.es_gestor() or public.mi_rol() in ('disenador','planeador')));
create policy "op-archivos cambia" on storage.objects for update to authenticated
  using (bucket_id = 'op-archivos' and (public.es_gestor() or public.mi_rol() in ('disenador','planeador')));
create policy "op-archivos borra" on storage.objects for delete to authenticated
  using (bucket_id = 'op-archivos' and (public.es_gestor() or owner = auth.uid()));

-- Medidor: espacio usado en archivos (todos los buckets) y en la base de datos
create or replace function public.uso_almacenamiento() returns json
language sql stable security definer set search_path = public, storage as $$
  select json_build_object(
    'archivos_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0),
    'archivos_n', (select count(*) from storage.objects),
    'base_bytes', pg_database_size(current_database()))
$$;
revoke execute on function public.uso_almacenamiento() from public, anon;
grant execute on function public.uso_almacenamiento() to authenticated;

select 'ok' as r;
