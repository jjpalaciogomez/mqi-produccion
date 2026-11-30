-- =====================================================================
-- Diseño: permisos iguales al programa anterior (PROGRAMA DE DISEÑO MQI) + cronómetro.
--  * Horas: el Planeador ve las horas de todos (como en la hoja); el Diseñador ve las suyas en "Horas",
--    y en el detalle de una OT suya ve el historial completo de esa OT (también el Comercial en las suyas).
--  * El Comercial puede corregir la fecha de ingreso de sus OT (en la hoja podía).
--  * Cronómetro: cada diseñador guarda en su "estado de hoy" la hora en que inició; al detenerlo
--    registra las horas. Queda guardado en la base, así no se pierde si cierra la app o cambia de equipo.
-- =====================================================================
alter table public.diseno_estado_hoy add column if not exists crono_inicio timestamptz;

drop policy if exists lee on public.diseno_horas;
create policy lee on public.diseno_horas for select to authenticated using (
  public.es_gestor() or public.mi_rol() = 'planeador' or upper(trim(disenador)) = public.mi_diseno()
  or exists (select 1 from public.diseno_ot o where o.numero = diseno_horas.ot and (
       upper(trim(coalesce(o.disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(o.disenador2,''))) = public.mi_diseno()
       or (public.mi_rol() = 'comercial' and upper(trim(coalesce(o.comercial,''))) = public.mi_diseno()))));

create or replace function public.diseno_ot_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rol text := coalesce(public.mi_rol(), ''); v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if coalesce(current_setting('mqi.importando', true), '') = '1' then new.actualizado := now(); return new; end if;
  if tg_op = 'UPDATE' and auth.uid() is not null and v_rol not in ('admin','direccion') then
    new.numero := old.numero;
    if v_rol <> 'comercial' then new.fecha_ingreso := old.fecha_ingreso; end if;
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

select 'ok' as r;
