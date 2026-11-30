-- =====================================================================
-- Diseño: los diseñadores y el planeador SOLO registran tiempo con el cronómetro.
--  * Ya no pueden insertar horas directamente ni escribir su "estado de hoy" (de donde sale la hora de inicio).
--  * Todo pasa por funciones que usan la hora del servidor:
--      diseno_marcar_ot(ot)        → "Estoy trabajando en" / Pausar (sin cronómetro)
--      diseno_iniciar_crono(ot)    → arranca el cronómetro (inicio = ahora del servidor)
--      diseno_detener_crono(obs)   → calcula las horas reales transcurridas y las registra
--      diseno_descartar_crono()    → lo detiene sin registrar
--  * Gerencia/Administrador sigue pudiendo registrar o corregir horas a mano.
--  * El parámetro p_disenador solo lo usa Gerencia (modo "Ver como").
-- =====================================================================

-- Horas: insertar directo solo Gerencia
drop policy if exists registra on public.diseno_horas;
create policy registra on public.diseno_horas for insert to authenticated with check (public.es_gestor());

-- Estado de hoy: escribir directo solo Gerencia (los demás por las funciones)
drop policy if exists escribe on public.diseno_estado_hoy;
create policy escribe on public.diseno_estado_hoy for all to authenticated
  using (public.es_gestor()) with check (public.es_gestor());

create or replace function public.diseno_quien(p_disenador text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  if public.es_gestor() and coalesce(trim(p_disenador), '') <> '' then return upper(trim(p_disenador)); end if;
  if coalesce(public.mi_rol(), '') not in ('disenador', 'planeador') and not public.es_gestor() then
    raise exception 'Tu usuario no registra tiempo de diseño';
  end if;
  v := public.mi_diseno();
  if coalesce(v, '') = '' then raise exception 'Tu usuario no está enlazado a tu persona de Diseño'; end if;
  return v;
end $$;

create or replace function public.diseno_ot_es_mia(p_ot text, p_quien text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from diseno_ot where numero = p_ot and estado <> 'Finalizado'
    and (upper(trim(coalesce(disenador1,''))) = p_quien or upper(trim(coalesce(disenador2,''))) = p_quien))
$$;

create or replace function public.diseno_marcar_ot(p_ot text, p_disenador text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_q text := public.diseno_quien(p_disenador);
begin
  if exists (select 1 from diseno_estado_hoy where disenador = v_q and crono_inicio is not null) then
    raise exception 'Tienes el cronómetro corriendo. Detenlo primero para registrar ese tiempo.';
  end if;
  if coalesce(p_ot, '') <> '' and not public.diseno_ot_es_mia(p_ot, v_q) then raise exception 'La OT % no está asignada a ti o ya está finalizada', p_ot; end if;
  insert into diseno_estado_hoy (disenador, ot_activa, crono_inicio, actualizado) values (v_q, nullif(p_ot, ''), null, now())
  on conflict (disenador) do update set ot_activa = excluded.ot_activa, crono_inicio = null, actualizado = now();
end $$;

create or replace function public.diseno_iniciar_crono(p_ot text, p_disenador text default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v_q text := public.diseno_quien(p_disenador); v_ini timestamptz;
begin
  select crono_inicio into v_ini from diseno_estado_hoy where disenador = v_q;
  if v_ini is not null then raise exception 'El cronómetro ya está corriendo. Detenlo primero para registrar ese tiempo.'; end if;
  if not public.diseno_ot_es_mia(p_ot, v_q) then raise exception 'La OT % no está asignada a ti o ya está finalizada', p_ot; end if;
  insert into diseno_estado_hoy (disenador, ot_activa, crono_inicio, actualizado) values (v_q, p_ot, now(), now())
  on conflict (disenador) do update set ot_activa = excluded.ot_activa, crono_inicio = now(), actualizado = now();
  return now();
end $$;

create or replace function public.diseno_detener_crono(p_observaciones text, p_disenador text default null) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_q text := public.diseno_quien(p_disenador); e record; v_h numeric;
begin
  select * into e from diseno_estado_hoy where disenador = v_q for update;
  if e.crono_inicio is null or coalesce(e.ot_activa, '') = '' then raise exception 'No tienes el cronómetro corriendo'; end if;
  if coalesce(trim(p_observaciones), '') = '' then raise exception 'Escribe qué hiciste'; end if;
  v_h := round((extract(epoch from (now() - e.crono_inicio)) / 3600)::numeric, 2);
  if v_h > 12 then raise exception 'El cronómetro lleva más de 12 horas (¿se quedó corriendo?). Descártalo y pide a Gerencia que registre el tiempo correcto.'; end if;
  if v_h < 0.02 then v_h := 0.02; end if;   -- mínimo ~1 minuto
  insert into diseno_horas (fecha, ot, disenador, horas, observaciones)
  values ((e.crono_inicio at time zone 'America/Bogota')::date, e.ot_activa, v_q, v_h,
          trim(p_observaciones) || ' [cronómetro ' || to_char(e.crono_inicio at time zone 'America/Bogota', 'HH24:MI') || '–' || to_char(now() at time zone 'America/Bogota', 'HH24:MI') || ']');
  update diseno_estado_hoy set ot_activa = null, crono_inicio = null, actualizado = now() where disenador = v_q;
  return v_h;
end $$;

create or replace function public.diseno_descartar_crono(p_disenador text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_q text := public.diseno_quien(p_disenador);
begin
  update diseno_estado_hoy set crono_inicio = null, actualizado = now() where disenador = v_q;
end $$;

revoke execute on function public.diseno_quien(text), public.diseno_ot_es_mia(text, text), public.diseno_marcar_ot(text, text),
  public.diseno_iniciar_crono(text, text), public.diseno_detener_crono(text, text), public.diseno_descartar_crono(text) from public, anon;
grant execute on function public.diseno_marcar_ot(text, text), public.diseno_iniciar_crono(text, text),
  public.diseno_detener_crono(text, text), public.diseno_descartar_crono(text) to authenticated;

select 'ok' as r;
