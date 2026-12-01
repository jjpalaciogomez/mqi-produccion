-- =====================================================================
-- Órdenes de producción desde Diseño · ETAPA 2 (orden por área con datos estructurados)
--  * Un documento técnico por ítem × área (op_documentos), propuesto por el sistema desde las
--    tareas que ya genera la ruta de cada producto. Sin duplicados (único ítem + área).
--  * Datos técnicos de la plantilla (op_datos), materiales / herrajes / acabados (op_materiales),
--    checklist y bitácora (op_bitacora).
--  * Flujo: borrador → en elaboración → pendiente de revisión → devuelta / aprobada → liberada.
--    Envía el diseñador (o Gerencia); aprueba, devuelve y libera solo el Administrador (decisión 5).
--  * Liberación por área (decisión 3): en una OP que nace en Diseño, las tareas de un ítem × área
--    no salen en tablets, programación ni indicadores hasta que su documento se libera.
--  * El diseñador asignado a la OT crea ítems y productos de su OP (decisión 4) mientras el ítem
--    no tenga documentos enviados a revisión ni pasos iniciados; el Administrador los revisa.
-- =====================================================================

-- ---------- OP que nace en Diseño ----------
alter table public.ordenes add column if not exists requiere_documentacion boolean not null default false;
update public.ordenes set requiere_documentacion = true where estado = 'en_diseno' and diseno_ot is not null;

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
  insert into ordenes (numero, cliente, proyecto, comercial, fecha_compromiso, prioridad, estado, notas, diseno_ot, requiere_documentacion)
  values (v_num, o.cliente, o.proyecto, o.comercial, coalesce(p_fecha_compromiso, o.f_entrega_cliente),
          case o.prioridad when 'Alta' then 1 when 'Baja' then 5 else 3 end, 'en_diseno',
          'Creada desde ' || p_ot || ' (Diseño)', p_ot, true)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- Tablas ----------
create table if not exists public.op_documentos (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  area text not null references public.areas(codigo) on update cascade,
  familia text,                                   -- familia con la que se escogió la plantilla
  familias text[] not null default '{}',          -- familias de los productos de esa área en el ítem
  plantilla_id uuid references public.plantillas_op(id) on delete set null,
  formato text not null default 'A4H' check (formato in ('A4H','A4V','A3H','A3V')),
  estado text not null default 'borrador'
    check (estado in ('borrador','en_elaboracion','pendiente_revision','devuelta','aprobada','liberada')),
  version int not null default 1,
  version_liberada int,                           -- versión vigente en planta (null = nunca liberada)
  checklist jsonb not null default '{}',          -- {"texto del punto": true}
  notas text,                                     -- notas del diseñador para Producción
  observacion_revision text,                      -- última observación del Administrador
  plantilla_liberada jsonb,                       -- copia de campos y checklist al liberar
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  enviado_en timestamptz, enviado_por uuid,
  aprobado_en timestamptz, aprobado_por uuid,
  liberado_en timestamptz, liberado_por uuid,
  unique (item_id, area)
);
create index if not exists op_documentos_orden on public.op_documentos (orden_id);
create index if not exists op_documentos_estado on public.op_documentos (estado);

create table if not exists public.op_datos (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.op_documentos(id) on delete cascade,
  clave text not null,                            -- clave del campo en la plantilla
  etiqueta text,
  valor text,                                     -- texto (o el nombre del ítem de catálogo)
  num numeric,                                    -- campos numéricos
  medidas jsonb,                                  -- {"ancho":..,"alto":..,"fondo":..}
  catalogo_id uuid references public.catalogo_tecnico(id) on delete set null,
  unidad text,
  no_aplica boolean not null default false,
  actualizado timestamptz not null default now(),
  unique (documento_id, clave)
);

create table if not exists public.op_materiales (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.op_documentos(id) on delete cascade,
  orden int not null default 0,
  tipo text not null default 'material' check (tipo in ('material','herraje','acabado','otro')),
  catalogo_id uuid references public.catalogo_tecnico(id) on delete set null,   -- material / herraje / acabado
  referencia_id uuid references public.catalogo_tecnico(id) on delete set null,
  color_id uuid references public.catalogo_tecnico(id) on delete set null,
  espesor_id uuid references public.catalogo_tecnico(id) on delete set null,
  descripcion text,
  cantidad numeric,
  unidad text,
  medidas text,
  nota text,
  actualizado timestamptz not null default now()
);
create index if not exists op_materiales_doc on public.op_materiales (documento_id);

create table if not exists public.op_bitacora (
  id bigint generated always as identity primary key,
  documento_id uuid not null references public.op_documentos(id) on delete cascade,
  orden_id uuid,
  version int,
  evento text not null,
  usuario uuid default auth.uid(),
  nombre text,
  observacion text,
  creado timestamptz not null default now()
);
create index if not exists op_bitacora_doc on public.op_bitacora (documento_id);

-- ---------- Permisos (funciones) ----------
create or replace function public._mi_nombre() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(pe.nombre, p.nombre, p.diseno_nombre, '') from perfiles p left join personas pe on pe.id = p.persona_id
  where p.user_id = auth.uid()
$$;

create or replace function public.es_administrador() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.mi_rol() = 'admin', false) $$;

-- ¿Puede armar esta OP? Gerencia, o el diseñador/planeador asignado a su OT mientras la OP está en Diseño
create or replace function public.puede_editar_op(p_orden uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_gestor() or exists (
    select 1 from ordenes o join diseno_ot t on t.numero = o.diseno_ot
    where o.id = p_orden and o.requiere_documentacion and o.estado in ('en_diseno','borrador')
      and coalesce(public.mi_rol(), '') in ('disenador','planeador')
      and public.mi_diseno() <> ''
      and (upper(trim(coalesce(t.disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(t.disenador2,''))) = public.mi_diseno()))
$$;

-- ¿Puede cambiar este ítem y sus productos? (el diseñador, solo si nada del ítem está en revisión, aprobado o liberado ni iniciado en planta)
create or replace function public.puede_editar_item(p_item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_gestor() or exists (
    select 1 from items i where i.id = p_item and public.puede_editar_op(i.orden_id)
      and not exists (select 1 from op_documentos d where d.item_id = i.id
                      and (d.estado in ('pendiente_revision','aprobada','liberada') or d.version_liberada is not null))
      and not exists (select 1 from tareas t where t.item_id = i.id and t.estado in ('en_curso','pausada','terminada')))
$$;

-- ¿Puede escribir los datos de este documento?
create or replace function public.puede_editar_doc(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from op_documentos d where d.id = p_doc and (
    (public.es_gestor() and d.estado <> 'liberada')
    or (d.estado in ('borrador','en_elaboracion','devuelta') and public.puede_editar_op(d.orden_id))))
$$;

revoke execute on function public._mi_nombre(), public.es_administrador(), public.puede_editar_op(uuid),
  public.puede_editar_item(uuid), public.puede_editar_doc(uuid) from public, anon;
grant execute on function public._mi_nombre(), public.es_administrador(), public.puede_editar_op(uuid),
  public.puede_editar_item(uuid), public.puede_editar_doc(uuid) to authenticated;

-- ---------- El diseñador arma ítems y productos de su OP ----------
drop policy if exists "diseno escribe" on public.items;
drop policy if exists "diseno escribe" on public.componentes;
drop policy if exists "diseno escribe" on public.ensambles;
create policy "diseno escribe" on public.items for all to authenticated
  using (public.puede_editar_item(id)) with check (public.puede_editar_op(orden_id));
create policy "diseno escribe" on public.componentes for all to authenticated
  using (public.puede_editar_item(item_id)) with check (public.puede_editar_item(item_id));
create policy "diseno escribe" on public.ensambles for all to authenticated
  using (public.puede_editar_item(item_id)) with check (public.puede_editar_item(item_id));

create or replace function public.sincronizar_item(p_item uuid)
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare c record; n int := 0;
begin
  if not (public.es_gestor() or public.puede_editar_item(p_item)) then raise exception 'Sin permiso'; end if;
  for c in select id from componentes where item_id = p_item loop
    n := n + public._sync_componente(c.id);
  end loop;
  perform public._sync_ensamble(p_item);
  return n;
end $function$;

-- ---------- RLS de las tablas nuevas ----------
alter table public.op_documentos enable row level security;
alter table public.op_datos enable row level security;
alter table public.op_materiales enable row level security;
alter table public.op_bitacora enable row level security;

revoke all on public.op_documentos, public.op_datos, public.op_materiales, public.op_bitacora from anon;
revoke insert, update, delete, truncate on public.op_documentos, public.op_bitacora from authenticated;
grant select on public.op_documentos, public.op_bitacora to authenticated;
grant update (checklist, notas, formato) on public.op_documentos to authenticated;   -- el estado solo cambia con las funciones del flujo

drop policy if exists lee on public.op_documentos;   drop policy if exists edita on public.op_documentos;
drop policy if exists lee on public.op_datos;        drop policy if exists escribe on public.op_datos;
drop policy if exists lee on public.op_materiales;   drop policy if exists escribe on public.op_materiales;
drop policy if exists lee on public.op_bitacora;
create policy lee on public.op_documentos for select to authenticated using (true);
create policy edita on public.op_documentos for update to authenticated using (public.puede_editar_doc(id)) with check (public.puede_editar_doc(id));
create policy lee on public.op_datos for select to authenticated using (true);
create policy escribe on public.op_datos for all to authenticated using (public.puede_editar_doc(documento_id)) with check (public.puede_editar_doc(documento_id));
create policy lee on public.op_materiales for select to authenticated using (true);
create policy escribe on public.op_materiales for all to authenticated using (public.puede_editar_doc(documento_id)) with check (public.puede_editar_doc(documento_id));
create policy lee on public.op_bitacora for select to authenticated using (true);

-- Guardar datos pasa el documento de borrador a "en elaboración"
create or replace function public._tg_op_dato_cambia() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_doc uuid := coalesce(new.documento_id, old.documento_id);
begin
  update op_documentos set actualizado = now(), estado = case when estado = 'borrador' then 'en_elaboracion' else estado end where id = v_doc;
  return null;
end $$;
drop trigger if exists op_datos_cambia on public.op_datos;
drop trigger if exists op_materiales_cambia on public.op_materiales;
create trigger op_datos_cambia after insert or update or delete on public.op_datos for each row execute function public._tg_op_dato_cambia();
create trigger op_materiales_cambia after insert or update or delete on public.op_materiales for each row execute function public._tg_op_dato_cambia();

create or replace function public._tg_op_doc_edita() returns trigger
language plpgsql as $$
begin
  if new.estado = 'borrador' and (new.checklist is distinct from old.checklist or new.notas is distinct from old.notas) then
    new.estado := 'en_elaboracion';
  end if;
  new.actualizado := now();
  return new;
end $$;
drop trigger if exists op_documentos_edita on public.op_documentos;
create trigger op_documentos_edita before update on public.op_documentos for each row execute function public._tg_op_doc_edita();

do $$ declare t text; begin
  foreach t in array array['op_documentos','op_datos','op_materiales','op_bitacora'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;

-- ---------- Proponer los documentos de una OP (uno por ítem × área con pasos) ----------
create or replace function public.proponer_documentos(p_orden uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; fams text[]; fam text; pl uuid; n int := 0;
begin
  if not public.puede_editar_op(p_orden) then raise exception 'Sin permiso'; end if;
  for r in select t.item_id, t.area from tareas t where t.orden_id = p_orden and t.estado <> 'omitida' group by 1, 2 loop
    select array_agg(distinct p.familia order by p.familia) into fams
      from tareas t join componentes c on c.id = t.componente_id join productos p on p.codigo = c.producto
      where t.item_id = r.item_id and t.area = r.area and t.estado <> 'omitida';
    if fams is null then   -- solo ensamble final: familias de todos los productos del ítem
      select array_agg(distinct p.familia order by p.familia) into fams
        from componentes c join productos p on p.codigo = c.producto where c.item_id = r.item_id;
    end if;
    fams := coalesce(fams, '{}');
    fam := case when r.area = any(fams) then r.area else fams[1] end;
    select id into pl from plantillas_op where area = r.area and activo and familia = any(fams)
      order by (familia = r.area) desc, familia limit 1;
    insert into op_documentos (orden_id, item_id, area, familia, familias, plantilla_id)
    values (p_orden, r.item_id, r.area, fam, fams, pl)
    on conflict (item_id, area) do update set familia = excluded.familia, familias = excluded.familias,
      plantilla_id = coalesce(excluded.plantilla_id, op_documentos.plantilla_id)
      where op_documentos.estado in ('borrador','en_elaboracion','devuelta');
    if found then n := n + 1; end if;
  end loop;
  -- Borradores vacíos de un ítem × área que ya no tiene pasos (se quitó el producto)
  delete from op_documentos d where d.orden_id = p_orden and d.estado = 'borrador'
    and not exists (select 1 from tareas t where t.item_id = d.item_id and t.area = d.area and t.estado <> 'omitida')
    and not exists (select 1 from op_datos x where x.documento_id = d.id)
    and not exists (select 1 from op_materiales x where x.documento_id = d.id);
  return n;
end $$;

-- ---------- Qué falta para enviar / liberar ----------
create or replace function public.doc_faltantes(p_doc uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare d record; pl record; c jsonb; x record; f text[] := '{}';
begin
  select * into d from op_documentos where id = p_doc;
  if not found then return array['No existe el documento']; end if;
  select * into pl from plantillas_op where id = d.plantilla_id;
  if not found then return f; end if;   -- sin plantilla no hay campos obligatorios
  for c in select * from jsonb_array_elements(pl.campos) loop
    if coalesce(c->>'regla', 'opcional') <> 'obligatorio' then continue; end if;
    select * into x from op_datos where documento_id = p_doc and clave = c->>'clave';
    if not found or not (x.no_aplica or coalesce(trim(x.valor), '') <> '' or x.num is not null or x.catalogo_id is not null
        or (x.medidas is not null and exists (select 1 from jsonb_each_text(x.medidas) m where coalesce(m.value, '') <> ''))) then
      f := f || (c->>'etiqueta');
    end if;
  end loop;
  for c in select * from jsonb_array_elements(pl.checklist) loop
    if coalesce(c->>'regla', 'opcional') = 'obligatorio' and coalesce((d.checklist->>(c->>'texto'))::boolean, false) = false then
      f := f || ('Checklist: ' || (c->>'texto'));
    end if;
  end loop;
  return f;
end $$;

create or replace function public._op_bitacora(p_doc uuid, p_evento text, p_obs text) returns void
language sql security definer set search_path = public as $$
  insert into op_bitacora (documento_id, orden_id, version, evento, nombre, observacion)
  select id, orden_id, version, p_evento, public._mi_nombre(), nullif(trim(coalesce(p_obs, '')), '') from op_documentos where id = p_doc
$$;

-- ---------- Flujo ----------
create or replace function public.enviar_documento(p_doc uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare d record; f text[];
begin
  select * into d from op_documentos where id = p_doc for update;
  if not found then raise exception 'No existe el documento'; end if;
  if not public.puede_editar_op(d.orden_id) then raise exception 'Sin permiso para enviar esta orden'; end if;
  if d.estado not in ('borrador','en_elaboracion','devuelta') then raise exception 'La orden ya fue enviada (estado: %)', d.estado; end if;
  f := public.doc_faltantes(p_doc);
  if cardinality(f) > 0 then raise exception 'Falta: %', array_to_string(f, ', '); end if;
  update op_documentos set estado = 'pendiente_revision', enviado_en = now(), enviado_por = auth.uid() where id = p_doc;
  perform public._op_bitacora(p_doc, 'enviada', p_obs);
end $$;

create or replace function public.aprobar_documento(p_doc uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare d record; f text[];
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador aprueba órdenes'; end if;
  select * into d from op_documentos where id = p_doc for update;
  if not found then raise exception 'No existe el documento'; end if;
  if d.estado <> 'pendiente_revision' then raise exception 'Solo se aprueba una orden pendiente de revisión (estado: %)', d.estado; end if;
  f := public.doc_faltantes(p_doc);
  if cardinality(f) > 0 then raise exception 'Falta: %', array_to_string(f, ', '); end if;
  update op_documentos set estado = 'aprobada', aprobado_en = now(), aprobado_por = auth.uid(),
    observacion_revision = coalesce(nullif(trim(coalesce(p_obs,'')), ''), observacion_revision) where id = p_doc;
  perform public._op_bitacora(p_doc, 'aprobada', p_obs);
end $$;

create or replace function public.devolver_documento(p_doc uuid, p_obs text) returns void
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador devuelve órdenes'; end if;
  if coalesce(trim(p_obs), '') = '' then raise exception 'Escribe qué hay que corregir'; end if;
  select * into d from op_documentos where id = p_doc for update;
  if not found then raise exception 'No existe el documento'; end if;
  if d.estado not in ('pendiente_revision','aprobada') then raise exception 'Solo se devuelve una orden en revisión o aprobada (estado: %)', d.estado; end if;
  update op_documentos set estado = 'devuelta', observacion_revision = trim(p_obs) where id = p_doc;
  perform public._op_bitacora(p_doc, 'devuelta', p_obs);
end $$;

create or replace function public.liberar_documentos(p_docs uuid[], p_obs text default null) returns int
language plpgsql security definer set search_path = public as $$
declare d record; f text[]; n int := 0; pl record;
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador libera órdenes a producción'; end if;
  for d in select * from op_documentos where id = any(p_docs) order by orden_id for update loop
    if d.estado <> 'aprobada' then raise exception 'La orden de % debe estar aprobada para liberarla (estado: %)', d.area, d.estado; end if;
    f := public.doc_faltantes(d.id);
    if cardinality(f) > 0 then raise exception 'Falta: %', array_to_string(f, ', '); end if;
    select * into pl from plantillas_op where id = d.plantilla_id;
    update op_documentos set estado = 'liberada', version_liberada = version, liberado_en = now(), liberado_por = auth.uid(),
      plantilla_liberada = case when pl.id is null then null else jsonb_build_object('nombre', pl.nombre, 'campos', pl.campos, 'checklist', pl.checklist) end
      where id = d.id;
    -- La OP sale de Diseño con su primera área liberada (las demás siguen ocultas en planta)
    update ordenes set estado = 'borrador' where id = d.orden_id and estado = 'en_diseno';
    perform public._op_bitacora(d.id, 'liberada', p_obs);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.proponer_documentos(uuid), public.doc_faltantes(uuid), public._op_bitacora(uuid, text, text),
  public.enviar_documento(uuid, text), public.aprobar_documento(uuid, text), public.devolver_documento(uuid, text),
  public.liberar_documentos(uuid[], text) from public, anon;
grant execute on function public.proponer_documentos(uuid), public.doc_faltantes(uuid),
  public.enviar_documento(uuid, text), public.aprobar_documento(uuid, text), public.devolver_documento(uuid, text),
  public.liberar_documentos(uuid[], text) to authenticated;

-- ---------- Planta solo ve las áreas liberadas ----------
-- En una OP que nace en Diseño, el paso de un ítem × área figura como 'en_diseno' (y por eso no sale
-- en tablets, programación ni indicadores, que filtran borrador / en_planta) hasta que se libera su documento.
create or replace view public.v_tareas as
 SELECT t.id, t.orden_id, t.item_id, t.componente_id, t.paso, t.proceso, t.area, t.unidad, t.cantidad, t.tiempo_std_unit,
    t.opcional, t.alternativa, t.estado, t.cantidad_hecha, t.creado, t.cant_proceso, t.ciclos, t.min_maquina, t.ensamble_id,
    o.numero AS op_numero, o.cliente, o.proyecto, o.fecha_compromiso, o.prioridad,
    CASE WHEN o.requiere_documentacion AND o.estado IN ('borrador','en_planta')
              AND NOT EXISTS (SELECT 1 FROM op_documentos d WHERE d.item_id = t.item_id AND d.area = t.area AND d.version_liberada IS NOT NULL)
         THEN 'en_diseno'::text ELSE o.estado END AS op_estado,
    i.descripcion AS item_descripcion, i.numero AS item_numero, c.producto,
    COALESCE(pr.nombre, pd.nombre) AS proceso_nombre,
    (COALESCE(t.cantidad, (0)::numeric) * COALESCE(t.tiempo_std_unit, (0)::numeric)) AS min_std,
    ( SELECT COALESCE(sum(COALESCE(r.minutos, (EXTRACT(epoch FROM (COALESCE(r.fin, now()) - r.inicio)) / (60)::numeric))), (0)::numeric)
           FROM registros r WHERE ((r.tarea_id = t.id) AND (r.motivo_pausa IS NULL))) AS min_reales,
        CASE
            WHEN (t.estado = ANY (ARRAY['terminada'::text, 'omitida'::text, 'en_curso'::text, 'pausada'::text])) THEN false
            WHEN (t.componente_id IS NOT NULL) THEN (EXISTS ( SELECT 1 FROM tareas p
              WHERE ((p.componente_id = t.componente_id) AND (p.paso < t.paso) AND (p.estado <> ALL (ARRAY['terminada'::text, 'omitida'::text])))))
            ELSE (EXISTS ( SELECT 1 FROM tareas p
              WHERE ((p.item_id = t.item_id) AND (p.componente_id IS NOT NULL) AND (p.estado <> ALL (ARRAY['terminada'::text, 'omitida'::text])))))
        END AS bloqueada,
    ( SELECT COALESCE(sum(r.cantidad), (0)::numeric) FROM registros r WHERE ((r.tarea_id = t.id) AND (r.motivo_pausa IS NULL))) AS cantidad_registrada,
    c.ancho, c.profundidad, c.alto, c.dificultad, pd.medida,
    COALESCE(c.descripcion, en.descripcion) AS componente_detalle,
    pd.nombre AS producto_nombre, pd.familia,
        CASE WHEN (t.componente_id IS NULL) THEN COALESCE(en.dificultad, i.dificultad_ensamble) ELSE NULL::text END AS dificultad_ensamble,
    ( SELECT string_agg(DISTINCT split_part(pe.nombre, ' '::text, 1), ', '::text)
           FROM (registros r JOIN personas pe ON ((pe.id = r.persona_id)))
          WHERE ((r.tarea_id = t.id) AND (r.motivo_pausa IS NULL))) AS personas,
    COALESCE(pr.es_maquina, false) AS es_maquina,
    pr.unidad AS unidad_proceso,
    ( SELECT COALESCE(sum(r.min_maquina), (0)::numeric) FROM registros r WHERE (r.tarea_id = t.id)) AS min_maquina_real
   FROM ((((((tareas t
     JOIN ordenes o ON ((o.id = t.orden_id)))
     JOIN items i ON ((i.id = t.item_id)))
     LEFT JOIN componentes c ON ((c.id = t.componente_id)))
     LEFT JOIN ensambles en ON ((en.id = t.ensamble_id)))
     LEFT JOIN productos pd ON ((pd.codigo = c.producto)))
     LEFT JOIN procesos pr ON ((pr.codigo = t.proceso)));

select 'ok' as r;
