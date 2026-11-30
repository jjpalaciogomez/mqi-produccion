-- =====================================================================
-- Personal unificado: la lista de Empleados (nómina) es la única fuente.
--  * Cada empleado puede registrar en la tablet de planta (área de planta) y/o participar en Diseño
--    (diseñador o comercial). La persona de producción (tabla personas) se crea y actualiza sola
--    desde el empleado: nombre, área, activo. Ya no se manejan aparte.
--  * Quien no está en nómina (Gerencia, socios) se maneja como "persona sin nómina".
--  * Diseño toma diseñadores y comerciales de aquí (ya no de listas sueltas) y el usuario
--    de la app se enlaza a su persona (ya no se escribe el nombre a mano).
--  * Si cambia el nombre corto, se actualiza en las OT, horas, estado y tarifas de Diseño.
-- =====================================================================

alter table public.empleados add column if not exists nombre_corto text;   -- como aparece en tablets y en Diseño
alter table public.empleados add column if not exists area_planta text references public.areas(codigo);
alter table public.empleados add column if not exists rol_diseno text;
alter table public.empleados drop constraint if exists empleados_rol_diseno_check;
alter table public.empleados add constraint empleados_rol_diseno_check check (rol_diseno in ('disenador','comercial'));

alter table public.personas add column if not exists rol_diseno text;
alter table public.personas drop constraint if exists personas_rol_diseno_check;
alter table public.personas add constraint personas_rol_diseno_check check (rol_diseno in ('disenador','comercial'));

-- ---------- Empleado → persona (automático) ----------
create or replace function public.sincronizar_persona_empleado() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_nom text := upper(trim(coalesce(nullif(trim(new.nombre_corto), ''), new.nombre)));
  v_act boolean := coalesce(new.estado, 'Activo') <> 'Inactivo';
  v_participa boolean := new.area_planta is not null or new.rol_diseno is not null;
begin
  if tg_op = 'UPDATE' and new.nombre is not distinct from old.nombre and new.nombre_corto is not distinct from old.nombre_corto
     and new.area_planta is not distinct from old.area_planta and new.rol_diseno is not distinct from old.rol_diseno
     and new.estado is not distinct from old.estado and new.persona_id is not distinct from old.persona_id then
    return new;
  end if;
  new.nombre_corto := nullif(trim(new.nombre_corto), '');
  if new.persona_id is null then
    if v_participa then
      insert into personas (nombre, area, rol, activo, rol_diseno)
      values (v_nom, new.area_planta, case when new.area_planta is not null then 'operario' else 'consulta' end, v_act, new.rol_diseno)
      returning id into new.persona_id;
    end if;
  else
    update personas set nombre = v_nom, area = new.area_planta, rol_diseno = new.rol_diseno,
      activo = v_act and v_participa,
      rol = case when new.area_planta is not null then 'operario' when rol = 'operario' then 'consulta' else rol end
    where id = new.persona_id;
  end if;
  return new;
end $$;
drop trigger if exists sincronizar_persona on public.empleados;
create trigger sincronizar_persona before insert or update on public.empleados
  for each row execute function public.sincronizar_persona_empleado();

-- ---------- Cambio de nombre de una persona → Diseño ----------
create or replace function public.persona_renombrada() returns trigger
language plpgsql security definer set search_path = public as $$
declare a text := upper(trim(old.nombre)); b text := upper(trim(new.nombre));
begin
  if a = b or a = '' then return new; end if;
  perform set_config('mqi.importando', '1', true);   -- sin reglas de rol ni fecha de último cambio
  update diseno_ot set disenador1 = b where upper(trim(disenador1)) = a;
  update diseno_ot set disenador2 = b where upper(trim(disenador2)) = a;
  update diseno_ot set comercial = b where upper(trim(comercial)) = a;
  update diseno_horas set disenador = b where upper(trim(disenador)) = a;
  if not exists (select 1 from diseno_estado_hoy where disenador = b) then
    update diseno_estado_hoy set disenador = b where upper(disenador) = a;
  end if;
  if not exists (select 1 from diseno_tarifas where upper(disenador) = b) then
    update diseno_tarifas set disenador = b where upper(disenador) = a;
  end if;
  perform set_config('mqi.importando', '', true);
  return new;
end $$;
drop trigger if exists persona_renombrada on public.personas;
create trigger persona_renombrada after update of nombre on public.personas
  for each row execute function public.persona_renombrada();

-- El disparador de las OT respeta mqi.importando (ya lo hacía la importación)
create or replace function public.diseno_ot_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rol text := coalesce(public.mi_rol(), ''); v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if coalesce(current_setting('mqi.importando', true), '') = '1' then new.actualizado := now(); return new; end if;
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

-- ---------- Usuario de Diseño = su persona ----------
create or replace function public.mi_diseno() returns text
language sql stable security definer set search_path = public as $$
  select upper(trim(coalesce(pe.nombre, p.diseno_nombre, '')))
  from public.perfiles p left join public.personas pe on pe.id = p.persona_id
  where p.user_id = auth.uid()
$$;

-- ---------- Datos actuales ----------
-- Operarios ya enlazados: conservan el nombre y el área que usan en las tablets
update public.empleados e set nombre_corto = p.nombre, area_planta = p.area
from public.personas p where p.id = e.persona_id and e.area_planta is null;
-- Diseño (mismos nombres de las OT)
update public.empleados set nombre_corto = 'JULIAN VILLA', rol_diseno = 'disenador' where id = 'E018';
update public.empleados set nombre_corto = 'PAOLA LONDOÑO', rol_diseno = 'disenador' where id = 'E020';
update public.empleados set nombre_corto = 'BAYRON ORTIZ', rol_diseno = 'disenador' where id = 'E014';
update public.empleados set nombre_corto = 'JUAN DIEGO LASSO', rol_diseno = 'disenador' where id = 'E016';
update public.empleados set nombre_corto = 'NATALI RIOS', rol_diseno = 'disenador' where id = 'E019';
update public.empleados set nombre_corto = 'JUAN JOSE PALACIO', rol_diseno = 'comercial' where id = 'E017';
update public.empleados set nombre_corto = 'SIMON PALACIO', rol_diseno = 'comercial' where id = 'E026';
update public.empleados set nombre_corto = 'SANDRA MAYA', rol_diseno = 'comercial' where id = 'E024';
update public.empleados set nombre_corto = 'DORA JARAMILLO', rol_diseno = 'comercial' where id = 'E052';
-- Sin nómina
update public.personas set nombre = 'ELIANA GOMEZ', rol_diseno = 'comercial' where nombre = 'ELIANA' and rol = 'admin';
insert into public.personas (nombre, area, rol, activo, rol_diseno)
select 'GABRIEL J PALACIO', null, 'consulta', true, 'comercial'
where not exists (select 1 from public.personas where upper(nombre) = 'GABRIEL J PALACIO');
insert into public.personas (nombre, area, rol, activo, rol_diseno)
select 'ERWIN ALEJANDRO', null, 'consulta', false, 'disenador'
where not exists (select 1 from public.personas where upper(nombre) = 'ERWIN ALEJANDRO');

-- Usuarios de Diseño ya creados: se enlazan a su persona por el nombre que tenían escrito
update public.perfiles pf set persona_id = pe.id
from public.personas pe
where pf.persona_id is null and coalesce(pf.diseno_nombre, '') <> '' and upper(trim(pe.nombre)) = upper(trim(pf.diseno_nombre));

-- Las listas de personas de Diseño ya no se usan (quedan las líneas, estados y prioridades)
delete from public.diseno_config where clave in ('disenadores', 'comerciales');

-- Tiempo real para personas (Diseño y Empleados se actualizan solos)
do $$ begin alter publication supabase_realtime add table public.personas; exception when duplicate_object then null; end $$;

select 'ok' as r;
