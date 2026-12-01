-- =====================================================================
-- Órdenes de producción desde Diseño · ETAPA 3 (mesa de trabajo visual)
--  * op_paginas: páginas de cada orden por área; el dibujo se guarda como elementos editables (JSON),
--    no como imagen (texto, flechas, cotas, formas, imágenes, tablas vinculadas).
--  * op_archivos: imágenes subidas (comprimidas en el navegador) en el almacenamiento privado op-archivos.
--  * Un solo editor a la vez por orden: se toma la edición al abrir la mesa y se renueva cada 30 s;
--    si quien la tenía cierra o pierde la conexión, se libera sola a los 2 minutos.
--  * Escribe quien puede editar la orden (mismas reglas de la etapa 2).
-- =====================================================================

create table if not exists public.op_paginas (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.op_documentos(id) on delete cascade,
  orden int not null default 0,
  nombre text,
  formato text check (formato in ('A4H','A4V','A3H','A3V')),   -- null = el del documento
  elementos jsonb not null default '[]',
  miniatura text,                                               -- vista previa pequeña (webp, data URL)
  actualizado timestamptz not null default now(),
  actualizado_por uuid default auth.uid()
);
create index if not exists op_paginas_doc on public.op_paginas (documento_id, orden);

create table if not exists public.op_archivos (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.op_documentos(id) on delete cascade,
  ruta text not null unique,          -- ruta dentro del bucket op-archivos
  nombre text,
  tipo text,
  bytes bigint,
  ancho int,
  alto int,
  subido_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists op_archivos_doc on public.op_archivos (documento_id);

alter table public.op_paginas enable row level security;
alter table public.op_archivos enable row level security;
revoke all on public.op_paginas, public.op_archivos from anon;
drop policy if exists lee on public.op_paginas;    drop policy if exists escribe on public.op_paginas;
drop policy if exists lee on public.op_archivos;   drop policy if exists escribe on public.op_archivos;
create policy lee on public.op_paginas for select to authenticated using (true);
create policy escribe on public.op_paginas for all to authenticated using (public.puede_editar_doc(documento_id)) with check (public.puede_editar_doc(documento_id));
create policy lee on public.op_archivos for select to authenticated using (true);
create policy escribe on public.op_archivos for all to authenticated using (public.puede_editar_doc(documento_id)) with check (public.puede_editar_doc(documento_id));

-- Dibujar también pasa la orden de borrador a "en elaboración"
drop trigger if exists op_paginas_cambia on public.op_paginas;
create trigger op_paginas_cambia after insert or update or delete on public.op_paginas for each row execute function public._tg_op_dato_cambia();

do $$ declare t text; begin
  foreach t in array array['op_paginas','op_archivos'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;

-- ---------- Un editor a la vez ----------
alter table public.op_documentos add column if not exists editor_uid uuid;
alter table public.op_documentos add column if not exists editor_nombre text;
alter table public.op_documentos add column if not exists editor_hasta timestamptz;

-- Renovar la edición no cuenta como cambio de la orden (no mueve "actualizado" ni el estado)
create or replace function public._tg_op_doc_edita() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - array['editor_uid','editor_nombre','editor_hasta','actualizado']) = (to_jsonb(old) - array['editor_uid','editor_nombre','editor_hasta','actualizado']) then
    return new;
  end if;
  if new.estado = 'borrador' and (new.checklist is distinct from old.checklist or new.notas is distinct from old.notas) then
    new.estado := 'en_elaboracion';
  end if;
  new.actualizado := now();
  return new;
end $$;

-- Toma (o renueva) la edición de la orden. Devuelve {ok, nombre}: ok=false si otra persona la tiene abierta.
create or replace function public.tomar_edicion(p_doc uuid) returns json
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  if not public.puede_editar_doc(p_doc) then return json_build_object('ok', false, 'nombre', null, 'motivo', 'sin_permiso'); end if;
  select * into d from op_documentos where id = p_doc for update;
  if d.editor_uid is not null and d.editor_uid <> auth.uid() and d.editor_hasta > now() then
    return json_build_object('ok', false, 'nombre', d.editor_nombre, 'motivo', 'ocupada');
  end if;
  update op_documentos set editor_uid = auth.uid(), editor_nombre = public._mi_nombre(), editor_hasta = now() + interval '2 minutes' where id = p_doc;
  return json_build_object('ok', true, 'nombre', public._mi_nombre());
end $$;

create or replace function public.soltar_edicion(p_doc uuid) returns void
language sql security definer set search_path = public as $$
  update op_documentos set editor_uid = null, editor_nombre = null, editor_hasta = null where id = p_doc and editor_uid = auth.uid()
$$;

revoke execute on function public.tomar_edicion(uuid), public.soltar_edicion(uuid) from public, anon;
grant execute on function public.tomar_edicion(uuid), public.soltar_edicion(uuid) to authenticated;

select 'ok' as r;
