-- =====================================================================
-- Inventario y Cotización · Etapa 1: base de terceros (clientes y proveedores) con contactos y sedes,
-- materiales, bodegas, unidades, rol Almacenista y configuración de factores por área para cotizar.
-- Solo crea tablas nuevas y agrega una columna a lugares (sedes): no cambia nada de lo existente.
-- =====================================================================

-- ---------- Rol Almacenista ----------
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in
  ('admin','direccion','consulta','tablet','logistica','conductor','rrhh','contabilidad','litografia','disenador','planeador','comercial','almacenista'));

create or replace function public.es_almacen() returns boolean language sql stable as $$
  select coalesce(public.mi_rol() in ('admin','direccion','almacenista'), false) $$;
create or replace function public.edita_terceros() returns boolean language sql stable as $$
  select coalesce(public.mi_rol() in ('admin','direccion','almacenista','comercial'), false) $$;

-- ---------- Terceros ----------
-- La tabla terceros ya existía (vacía): se completa con las columnas nuevas, sin borrar nada
alter table public.terceros
  add column if not exists tipo_doc text not null default 'NIT',
  add column if not exists nombre_comercial text,
  add column if not exists municipio text,
  add column if not exists email_facturacion text,
  add column if not exists codigo_anterior text unique,
  add column if not exists actualizado timestamptz not null default now();
alter table public.terceros alter column nombre set not null;
alter table public.terceros alter column es_cliente set default false;
alter table public.terceros alter column es_proveedor set default false;
alter table public.terceros alter column activo set default true;
create unique index if not exists terceros_documento_uk on public.terceros (documento) where documento is not null and documento <> '';
create index if not exists terceros_nombre_ix on public.terceros (lower(nombre));

create table public.tercero_contactos (
  id uuid primary key default gen_random_uuid(),
  tercero_id uuid not null references public.terceros(id) on delete cascade,
  nombre text not null,
  cargo text,
  telefono text,
  email text,
  principal boolean not null default false,
  creado timestamptz not null default now()
);
create index tercero_contactos_ix on public.tercero_contactos (tercero_id);

-- Sedes = los sitios de Logística (dirección de entrega de una cotización = la misma de la vuelta)
alter table public.lugares add column if not exists tercero_id uuid references public.terceros(id) on delete set null;
create index if not exists lugares_tercero_ix on public.lugares (tercero_id);

-- ---------- Bodegas, unidades y materiales ----------
create table public.inv_bodegas (
  codigo text primary key,
  nombre text not null,
  area text,                           -- área a la que pertenece (null = Almacén / general)
  activo boolean not null default true,
  orden int not null default 0
);
insert into public.inv_bodegas (codigo, nombre, area, orden) values
  ('ALMACEN','Almacén',null,0), ('MADERA','Bodega Madera','MADERA',1), ('METAL','Bodega Metal','METAL',2),
  ('ACRILICO','Bodega Acrílico','ACRILICO',3), ('GRAN FORMATO','Bodega Gran Formato','GRAN FORMATO',4),
  ('PINTURA','Bodega Pintura','PINTURA',5), ('LITOGRAFIA','Bodega Litografía','LITOGRAFIA',6),
  ('ADMINISTRATIVA','Bodega Administrativa',null,7), ('TERCEROS','Servicio de terceros','TERCEROS',8);

create table public.inv_unidades (
  codigo text primary key,
  nombre text not null
);
insert into public.inv_unidades (codigo, nombre) values
  ('UND','Unidad'), ('LAM','Lámina'), ('M','Metro'), ('M2','Metro cuadrado'), ('L','Litro'), ('GAL','Galón'),
  ('KG','Kilo'), ('G','Gramo'), ('ML','Mililitro'), ('CAJA','Caja'), ('ROLLO','Rollo'), ('HOJA','Hoja'),
  ('PAR','Par'), ('JUEGO','Juego'), ('TIRA','Tira'), ('BULTO','Bulto'), ('CANECA','Caneca'), ('TARRO','Tarro'),
  ('PAQ100','Paquete x 100'), ('LOOP','Loop'), ('1/4','Cuarto'), ('1/8','Octavo');

create table public.inv_materiales (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  descripcion text,
  unidad text references public.inv_unidades(codigo) on update cascade,
  categoria text,                      -- área a la que pertenece el material (Acrílico, Madera, …)
  bodega text references public.inv_bodegas(codigo) on update cascade,   -- bodega habitual
  es_servicio boolean not null default false,
  precio_ultimo numeric,               -- último precio de compra, sin IVA (para cotizar)
  fecha_precio date,
  costo_promedio numeric,              -- costo promedio ponderado (lo mantiene el inventario, etapa 3)
  minimo numeric,
  maximo numeric,
  iva numeric not null default 19,
  proveedor_id uuid references public.terceros(id) on delete set null,   -- proveedor habitual
  activo boolean not null default true,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create index inv_materiales_nombre_ix on public.inv_materiales (lower(nombre));
create index inv_materiales_categoria_ix on public.inv_materiales (categoria);

create or replace function public._tg_actualizado() returns trigger language plpgsql as $$
begin new.actualizado := now(); return new; end $$;
create trigger terceros_actualizado before update on public.terceros for each row execute function public._tg_actualizado();
create trigger inv_materiales_actualizado before update on public.inv_materiales for each row execute function public._tg_actualizado();

-- ---------- Seguridad ----------
alter table public.terceros enable row level security;
alter table public.tercero_contactos enable row level security;
alter table public.inv_bodegas enable row level security;
alter table public.inv_unidades enable row level security;
alter table public.inv_materiales enable row level security;
create policy lee on public.terceros for select to authenticated using (true);
create policy escribe on public.terceros for all to authenticated using (public.edita_terceros()) with check (public.edita_terceros());
create policy lee on public.tercero_contactos for select to authenticated using (true);
create policy escribe on public.tercero_contactos for all to authenticated using (public.edita_terceros()) with check (public.edita_terceros());
create policy lee on public.inv_bodegas for select to authenticated using (true);
create policy escribe on public.inv_bodegas for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
create policy lee on public.inv_unidades for select to authenticated using (true);
create policy escribe on public.inv_unidades for all to authenticated using (public.es_almacen()) with check (public.es_almacen());
create policy lee on public.inv_materiales for select to authenticated using (true);
create policy escribe on public.inv_materiales for all to authenticated using (public.es_almacen()) with check (public.es_almacen());

-- El almacenista y el comercial pueden asociar una sede (sitio de Logística) a su tercero
drop policy if exists sede_tercero on public.lugares;
create policy sede_tercero on public.lugares for update to authenticated using (public.edita_terceros()) with check (public.edita_terceros());

-- ---------- Configuración para cotizar (valores vacíos: los ingresa Gerencia) ----------
insert into public.ajustes (clave, valor) values ('cotizacion', jsonb_build_object(
  'areas', (select jsonb_object_agg(codigo, jsonb_build_object('valor_hora', null, 'factor_indirecto', null, 'desperdicio', null, 'rentabilidad', null)) from public.areas),
  'pct_intervencion', 15, 'iva', 19, 'op_desde', 3953))
on conflict (clave) do nothing;

select 'ok' as r;
