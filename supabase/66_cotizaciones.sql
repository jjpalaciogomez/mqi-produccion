-- =====================================================================
-- Cotización · Etapa 4: cotizaciones con versiones, estados e historial de cambios.
-- El detalle (ítems → áreas → materiales / terceros, instalación) y la foto de los factores van en JSON;
-- el cálculo lo hace la app y aquí quedan guardados los totales.
-- =====================================================================

create or replace function public.ve_cotizaciones() returns boolean language sql stable as $$
  select coalesce(public.mi_rol() in ('admin','direccion','comercial'), false) $$;

create table public.cotizaciones (
  id uuid primary key default gen_random_uuid(),
  numero int not null,
  version int not null default 1,
  estado text not null default 'borrador' check (estado in ('borrador','enviada','aprobada','rechazada','en_op','anulada')),
  fecha date not null default current_date,
  vigencia_dias int not null default 15,
  tercero_id uuid references public.terceros(id) on delete set null,
  lugar_id uuid references public.lugares(id) on delete set null,   -- sede del cliente
  contacto text,
  nombre text not null,                 -- nombre del proyecto
  descripcion text,
  condiciones text,                     -- forma de pago, tiempo de entrega… (va al informe del cliente)
  ot_numero text,                       -- OT de Diseño enlazada (opcional)
  factores jsonb not null default '{}', -- foto de los factores al cotizar (áreas, recargos, IVA, % intervención)
  items jsonb not null default '[]',
  instalacion jsonb,
  transporte numeric not null default 0,
  diseno numeric not null default 0,
  subtotal numeric, iva numeric, total numeric,
  op_numero text,                       -- etapa 5: OP que salió de esta versión
  orden_id uuid references public.ordenes(id) on delete set null,
  aprobada_por uuid, aprobada_en timestamptz,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  actualizado_por uuid default auth.uid(),
  actualizado timestamptz not null default now(),
  unique (numero, version)
);
create index cotizaciones_tercero_ix on public.cotizaciones (tercero_id);
create index cotizaciones_estado_ix on public.cotizaciones (estado);

create table public.cot_historial (
  id uuid primary key default gen_random_uuid(),
  cotizacion_id uuid not null references public.cotizaciones(id) on delete cascade,
  datos jsonb not null,                 -- cómo estaba la cotización antes del cambio
  usuario uuid default auth.uid(),
  fecha timestamptz not null default now()
);
create index cot_historial_ix on public.cot_historial (cotizacion_id, fecha desc);

-- Consecutivo: sigue al del programa anterior (o al número de inicio de Configuración si es mayor)
create or replace function public._tg_cot_antes() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.numero is null then
    perform pg_advisory_xact_lock(hashtext('cot_numero'));
    select greatest(
      coalesce((select max(numero) from cotizaciones), 0),
      coalesce((select max(numero) from cot_anteriores), 0),
      coalesce((select (valor->>'cot_desde')::int - 1 from ajustes where clave = 'cotizacion'), 0)) + 1
    into new.numero;
    new.version := 1;
  end if;
  if tg_op = 'UPDATE' then
    new.actualizado := now(); new.actualizado_por := auth.uid();
    if new.estado = 'aprobada' and old.estado <> 'aprobada' then new.aprobada_por := auth.uid(); new.aprobada_en := now(); end if;
    insert into cot_historial (cotizacion_id, datos) values (old.id, to_jsonb(old) - 'id');
  end if;
  return new;
end $$;
create trigger cot_antes before insert or update on public.cotizaciones for each row execute function public._tg_cot_antes();

-- Recargos de ley para la instalación: los factores de horas extra de Parámetros de nómina
create or replace function public.cot_recargos() returns jsonb language sql stable security definer set search_path = public as $$
  select case when ve_cotizaciones() then (select valor from nomina_config where clave = 'factores') end $$;
revoke all on function public.cot_recargos() from public, anon;
grant execute on function public.cot_recargos() to authenticated;

-- ---------- Seguridad ----------
-- Administrador ve y cambia todas. El comercial ve y edita las suyas mientras no estén aprobadas ni en OP.
alter table public.cotizaciones enable row level security;
alter table public.cot_historial enable row level security;
create policy lee on public.cotizaciones for select to authenticated
  using (public.es_gestor() or (public.mi_rol() = 'comercial' and creado_por = auth.uid()));
create policy gestor on public.cotizaciones for all to authenticated using (public.es_gestor()) with check (public.es_gestor());
create policy comercial_crea on public.cotizaciones for insert to authenticated
  with check (public.mi_rol() = 'comercial' and creado_por = auth.uid() and estado in ('borrador','enviada'));
create policy comercial_edita on public.cotizaciones for update to authenticated
  using (public.mi_rol() = 'comercial' and creado_por = auth.uid() and estado in ('borrador','enviada','rechazada'))
  with check (public.mi_rol() = 'comercial' and creado_por = auth.uid() and estado in ('borrador','enviada','rechazada','anulada'));
create policy lee on public.cot_historial for select to authenticated
  using (exists (select 1 from public.cotizaciones c where c.id = cotizacion_id));

update public.ajustes set valor = valor || jsonb_build_object('cot_desde', 852) where clave = 'cotizacion' and not (valor ? 'cot_desde');

notify pgrst, 'reload schema';
select 'ok' as r;

-- Nombre del comercial que cotiza (va en el informe al cliente)
alter table public.cotizaciones add column if not exists comercial text;

-- Vigencia predeterminada: 30 días
alter table public.cotizaciones alter column vigencia_dias set default 30;
