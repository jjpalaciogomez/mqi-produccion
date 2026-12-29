-- =====================================================================
-- Vacaciones disfrutadas pagadas por anticipado (al salir a vacaciones).
--  * La liquidación paga salario ÷ 30 × días calendario del período (incluye sábados, domingos y festivos)
--    y descuenta ahí mismo salud y pensión (4 % + 4 %): el archivo del banco lleva el neto.
--  * El período queda en Vacaciones (tipo 'Periodo', con liquidacion_id): descuenta los días hábiles del saldo
--    y la nómina quincenal descuenta esos días calendario (sin básico ni auxilio), para no pagarlos dos veces.
--  * Si se anula la liquidación, el período se anula y la nómina vuelve a pagar esos días.
-- =====================================================================
alter table public.liquidaciones drop constraint if exists liquidaciones_tipo_check;
alter table public.liquidaciones add constraint liquidaciones_tipo_check check (tipo in ('Prima', 'Vacaciones en dinero', 'Vacaciones disfrutadas'));
alter table public.liquidaciones_detalle add column if not exists salud numeric not null default 0;
alter table public.liquidaciones_detalle add column if not exists pension numeric not null default 0;
alter table public.nomina_quincenal add column if not exists dias_vac_anticipadas numeric not null default 0;

-- p_filas: [{empleado_id, nombre, desde, hasta, dias, dias_descontados, salario, aux_transporte, base, valor, salud, pension, observacion}]
--   Vacaciones disfrutadas: dias = días hábiles (salen del saldo), dias_descontados = días calendario pagados,
--   base = valor bruto, valor = neto a pagar (bruto − salud − pensión)
create or replace function public.guardar_liquidacion(p_tipo text, p_periodo text, p_fecha date, p_nota text, p_filas jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_id text; f jsonb; v_mod text := case when p_tipo = 'Prima' then 'prima' else 'vacaciones' end; v_total numeric := 0;
begin
  if not public.edita_pagos(v_mod) then raise exception 'Sin permiso para liquidar (%).', p_tipo; end if;
  if p_tipo not in ('Prima', 'Vacaciones en dinero', 'Vacaciones disfrutadas') then raise exception 'Tipo de liquidación no válido'; end if;
  if jsonb_array_length(coalesce(p_filas, '[]')) = 0 then raise exception 'No hay personas para liquidar'; end if;
  if p_tipo = 'Prima' and exists (select 1 from liquidaciones where tipo = 'Prima' and periodo = p_periodo and estado <> 'Anulada') then
    raise exception 'Ya hay una prima liquidada para ese semestre. Anúlala primero si necesitas rehacerla.';
  end if;
  if p_tipo = 'Vacaciones disfrutadas' then
    for f in select * from jsonb_array_elements(p_filas) loop
      if nullif(f->>'desde', '') is null or nullif(f->>'hasta', '') is null or (f->>'hasta')::date < (f->>'desde')::date then
        raise exception 'Revisa las fechas de las vacaciones de %', f->>'nombre';
      end if;
      if exists (select 1 from vacaciones v where v.empleado_id = f->>'empleado_id' and v.estado = 'Activo' and coalesce(v.tipo, 'Periodo') = 'Periodo'
                 and v.fecha_inicio <= (f->>'hasta')::date and v.fecha_fin >= (f->>'desde')::date)
         or exists (select 1 from ausentismos a where a.empleado_id = f->>'empleado_id' and a.estado = 'Activo' and a.tipo = 'Vacaciones'
                 and a.fecha_inicio <= (f->>'hasta')::date and a.fecha_fin >= (f->>'desde')::date) then
        raise exception '% ya tiene vacaciones registradas en esas fechas', f->>'nombre';
      end if;
    end loop;
  end if;
  select coalesce(sum((x->>'valor')::numeric), 0) into v_total from jsonb_array_elements(p_filas) x;
  insert into liquidaciones (tipo, periodo, fecha_pago, nota, total) values (p_tipo, p_periodo, p_fecha, nullif(trim(coalesce(p_nota, '')), ''), v_total)
  returning id into v_id;
  for f in select * from jsonb_array_elements(p_filas) loop
    if coalesce((f->>'valor')::numeric, 0) < 0 then raise exception 'Valor negativo para %', f->>'nombre'; end if;
    insert into liquidaciones_detalle (liquidacion_id, empleado_id, nombre, desde, hasta, dias, dias_descontados, salario, aux_transporte, base, valor, salud, pension, observacion)
    values (v_id, f->>'empleado_id', f->>'nombre', nullif(f->>'desde', '')::date, nullif(f->>'hasta', '')::date,
            coalesce((f->>'dias')::numeric, 0), coalesce((f->>'dias_descontados')::numeric, 0), coalesce((f->>'salario')::numeric, 0),
            coalesce((f->>'aux_transporte')::numeric, 0), coalesce((f->>'base')::numeric, 0), round(coalesce((f->>'valor')::numeric, 0)),
            round(coalesce((f->>'salud')::numeric, 0)), round(coalesce((f->>'pension')::numeric, 0)),
            nullif(trim(coalesce(f->>'observacion', '')), ''));
    if p_tipo = 'Vacaciones en dinero' then
      -- Los días compensados salen del saldo de vacaciones
      insert into vacaciones (id, empleado_id, nombre, fecha_inicio, fecha_fin, dias_habiles, observacion, estado, fecha_registro, tipo, liquidacion_id)
      values ('VC' || v_id || '-' || (f->>'empleado_id'), f->>'empleado_id', f->>'nombre', p_fecha, p_fecha, coalesce((f->>'dias')::numeric, 0),
              'Compensadas en dinero (' || v_id || ')' || coalesce(' · ' || nullif(trim(coalesce(f->>'observacion', '')), ''), ''),
              'Activo', to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI'), 'Compensadas', v_id);
    elsif p_tipo = 'Vacaciones disfrutadas' then
      -- El período disfrutado: sale del saldo (días hábiles) y la nómina descuenta sus días calendario
      insert into vacaciones (id, empleado_id, nombre, fecha_inicio, fecha_fin, dias_habiles, observacion, estado, fecha_registro, tipo, liquidacion_id)
      values ('VD' || v_id || '-' || (f->>'empleado_id'), f->>'empleado_id', f->>'nombre', (f->>'desde')::date, (f->>'hasta')::date, coalesce((f->>'dias')::numeric, 0),
              'Pagadas por anticipado (' || v_id || ')' || coalesce(' · ' || nullif(trim(coalesce(f->>'observacion', '')), ''), ''),
              'Activo', to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI'), 'Periodo', v_id);
    end if;
  end loop;
  return v_id;
end $$;
revoke execute on function public.guardar_liquidacion(text, text, date, text, jsonb) from public, anon;
grant execute on function public.guardar_liquidacion(text, text, date, text, jsonb) to authenticated;

-- La nómina guarda también los días de vacaciones pagadas por anticipado (no se pagan en la quincena)
create or replace function public.guardar_nomina(p_quincena text, p_q_inicio date, p_filas jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare f jsonb; v_ya boolean; v_id text;
begin
  if not public.edita_pagos('nomina') then return 'Sin permiso para guardar la nómina (solo consulta)'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    select exists (select 1 from nomina_quincenal where quincena = p_quincena and empleado_id = f->>'empleado_id') into v_ya;
    delete from nomina_quincenal where quincena = p_quincena and empleado_id = f->>'empleado_id';
    insert into nomina_quincenal (quincena, q_inicio, empleado_id, nombre, salario, dias, incapacidad, otros, nota, basico,
      aux_transporte, devengado, ibc, salud, pension, descuentos, neto, subsidio_incapacidad, programado, programado_concepto,
      dias_vacaciones, dias_licencia, dias_vac_anticipadas)
    select p_quincena, p_q_inicio, x.empleado_id, x.nombre, x.salario, x.dias, x.incapacidad, x.otros, x.nota, x.basico,
      x.aux_transporte, x.devengado, x.ibc, x.salud, x.pension, x.descuentos, x.neto, x.subsidio_incapacidad, x.programado,
      x.programado_concepto, x.dias_vacaciones, x.dias_licencia, coalesce(x.dias_vac_anticipadas, 0)
    from jsonb_populate_record(null::nomina_quincenal, f) x;
    if not v_ya then
      for v_id in select jsonb_array_elements_text(coalesce(f->'programados_ids', '[]')) loop
        update programados set quincenas_aplicadas = quincenas_aplicadas + 1,
          estado = case when quincenas_totales > 0 and quincenas_aplicadas + 1 >= quincenas_totales then 'Finalizado' else estado end,
          quincena_inicio = case when quincenas_aplicadas = 0 and coalesce(quincena_inicio, '') = '' then p_quincena else quincena_inicio end
        where id = v_id;
      end loop;
    end if;
  end loop;
  return 'ok';
end $$;

-- Festivos de Colombia 2027 (19, incluye Virgen de Chiquinquirá trasladado al lunes 12 de julio, Ley 2578 de 2026)
update public.nomina_config set valor = (
  select to_jsonb(array(select distinct x from jsonb_array_elements_text(valor || '["2027-01-01","2027-01-11","2027-03-22","2027-03-25","2027-03-26","2027-05-01","2027-05-10","2027-05-31","2027-06-07","2027-07-05","2027-07-12","2027-07-20","2027-08-07","2027-08-16","2027-10-18","2027-11-01","2027-11-15","2027-12-08","2027-12-25"]'::jsonb) x order by x)))
where clave = 'festivos';
