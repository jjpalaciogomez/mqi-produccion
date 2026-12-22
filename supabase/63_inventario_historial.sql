-- =====================================================================
-- Inventario y Cotización · Etapa 2: migración del programa anterior.
-- Movimientos de inventario (aquí llega el saldo inicial; la etapa 3 agrega entradas, salidas y traslados),
-- existencias, historial de precios de compra y cotizaciones / OP anteriores (solo consulta).
-- Solo crea objetos nuevos.
-- =====================================================================

-- La columna de teléfono de terceros (corrección aplicada el 22-dic)
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'terceros' and column_name = 'telefono_1') then
    alter table public.terceros rename column telefono_1 to telefono;
  end if;
end $$;

create or replace function public.ve_inventario() returns boolean language sql stable as $$
  select coalesce(public.mi_rol() in ('admin','direccion','almacenista','comercial'), false) $$;

-- ---------- Movimientos ----------
create table public.inv_movimientos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null default current_date,
  tipo text not null check (tipo in ('saldo_inicial','entrada','salida','devolucion','traslado','ajuste','consumo')),
  material_id uuid not null references public.inv_materiales(id) on delete restrict,
  bodega text not null references public.inv_bodegas(codigo) on update cascade,
  cantidad numeric not null,           -- con signo: + entra a la bodega, − sale
  costo_unitario numeric,              -- sin IVA
  documento text,                      -- factura del proveedor, número de salida…
  tercero_id uuid references public.terceros(id) on delete set null,
  op text,
  nota text,
  origen text,                         -- 'migracion' para lo que viene del programa anterior
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index inv_movimientos_material_ix on public.inv_movimientos (material_id);
create index inv_movimientos_bodega_ix on public.inv_movimientos (bodega);
create index inv_movimientos_fecha_ix on public.inv_movimientos (fecha);
create index inv_movimientos_tipo_ix on public.inv_movimientos (tipo);

create or replace view public.inv_existencias with (security_invoker = true) as
  select material_id, bodega, sum(cantidad) as cantidad
  from public.inv_movimientos group by material_id, bodega having sum(cantidad) <> 0;

-- ---------- Historial de precios de compra ----------
create table public.inv_precios (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.inv_materiales(id) on delete cascade,
  tercero_id uuid references public.terceros(id) on delete set null,
  fecha date not null,
  precio numeric not null,             -- sin IVA
  cantidad numeric,
  documento text,
  clave text unique,                   -- evita duplicar al repetir la migración
  creado timestamptz not null default now()
);
create index inv_precios_material_ix on public.inv_precios (material_id, fecha desc);

-- ---------- Cotizaciones y OP del programa anterior (solo consulta) ----------
create table public.cot_anteriores (
  id uuid primary key default gen_random_uuid(),
  numero int not null,
  version int not null default 1,
  fecha date,
  vigencia date,
  tercero_id uuid references public.terceros(id) on delete set null,
  cliente text,                        -- nombre o código del cliente tal como venía
  nombre text,
  descripcion text,
  diseno numeric, transporte numeric, instalacion numeric,
  op text,                             -- número de OP que salió de esta cotización
  activo boolean not null default true,
  detalle jsonb not null default '[]', -- ítems → áreas (horas, factores) → materiales
  unique (numero, version)
);
create index cot_anteriores_op_ix on public.cot_anteriores (op);

create table public.op_anteriores (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,         -- número visible de la OP
  nombre text,
  tercero_id uuid references public.terceros(id) on delete set null,
  cliente text,
  fecha_inicial date,
  fecha_final date,
  cotizacion_numero int,
  cotizacion_version int,
  areas jsonb not null default '[]'
);

-- Fija el costo promedio de muchos materiales en una sola llamada (respeta los permisos de quien la usa)
create or replace function public.inv_fijar_costos(datos jsonb) returns int language sql security invoker as $$
  with u as (
    update public.inv_materiales m set costo_promedio = (x->>'c')::numeric
    from jsonb_array_elements(datos) x where m.codigo = x->>'codigo' returning 1)
  select count(*)::int from u $$;

-- ---------- Seguridad ----------
alter table public.inv_movimientos enable row level security;
alter table public.inv_precios enable row level security;
alter table public.cot_anteriores enable row level security;
alter table public.op_anteriores enable row level security;
create policy lee on public.inv_movimientos for select to authenticated using (public.ve_inventario());
create policy escribe on public.inv_movimientos for all to authenticated using (public.es_almacen()) with check (public.es_almacen());
create policy lee on public.inv_precios for select to authenticated using (public.ve_inventario());
create policy escribe on public.inv_precios for all to authenticated using (public.es_almacen()) with check (public.es_almacen());
create policy lee on public.cot_anteriores for select to authenticated using (public.ve_inventario());
create policy escribe on public.cot_anteriores for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
create policy lee on public.op_anteriores for select to authenticated using (public.ve_inventario());
create policy escribe on public.op_anteriores for all to authenticated using (public.es_gestor()) with check (public.es_gestor());

notify pgrst, 'reload schema';
select 'ok' as r;
