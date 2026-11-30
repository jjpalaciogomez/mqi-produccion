-- =====================================================================
-- Importación (temporal) del Tablero de Diseño desde Google Sheets.
-- Se usa al hacer el cambio definitivo: reemplaza OT, horas y estado del equipo con lo de la hoja.
-- Pasos: 1) crear un token: insert into integraciones (clave, token) values ('import_diseno', '<token aleatorio>');
--        2) correr este archivo; 3) enviar los datos a rpc/importar_diseno;
--        4) borrar: drop function public.importar_diseno(text, jsonb); delete from integraciones where clave = 'import_diseno';
-- Las listas (diseñadores, comerciales…) y las tarifas que ya estén en la app NO se sobrescriben.
-- =====================================================================
create or replace function public.importar_diseno(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $function$
begin
  if not exists (select 1 from integraciones where clave = 'import_diseno' and token = p_token) then raise exception 'token'; end if;
  perform set_config('mqi.importando', '1', true);
  delete from diseno_horas where true; delete from diseno_ot where true; delete from diseno_estado_hoy where true;
  insert into diseno_ot (numero, fecha_ingreso, cliente, proyecto, linea, prioridad, f_entrega_cliente, comercial, disenador1, disenador2,
    f_inicio, f_entrega_prometida, estado, f_ultimo_cambio, observaciones, fecha_cierre)
  select x.numero, coalesce(x.fecha_ingreso, x.f_ultimo_cambio, current_date), coalesce(x.cliente,''), coalesce(x.proyecto,''), x.linea, x.prioridad, x.f_entrega_cliente, x.comercial,
    x.disenador1, x.disenador2, x.f_inicio, x.f_entrega_prometida, coalesce(x.estado,'Pendiente de asignar'), x.f_ultimo_cambio, x.observaciones, x.fecha_cierre
  from jsonb_populate_recordset(null::diseno_ot, p->'ot') x;
  insert into diseno_horas (id, fecha, ot, disenador, horas, observaciones)
  select x.id, x.fecha, x.ot, x.disenador, x.horas, x.observaciones from jsonb_populate_recordset(null::diseno_horas, p->'horas') x;
  insert into diseno_estado_hoy select * from jsonb_populate_recordset(null::diseno_estado_hoy, p->'estado');
  insert into diseno_config (clave, valor) select k, v from jsonb_each(coalesce(p->'config', '{}'::jsonb)) as e(k, v)
    on conflict (clave) do nothing;
  insert into diseno_tarifas select * from jsonb_populate_recordset(null::diseno_tarifas, coalesce(p->'tarifas', '[]'::jsonb))
    on conflict (disenador) do nothing;
  return jsonb_build_object('ot', (select count(*) from diseno_ot), 'horas', (select count(*) from diseno_horas), 'suma_horas', (select sum(horas) from diseno_horas),
    'estado', (select count(*) from diseno_estado_hoy), 'tarifas', (select count(*) from diseno_tarifas));
end $function$;
revoke execute on function public.importar_diseno(text, jsonb) from public;
grant execute on function public.importar_diseno(text, jsonb) to anon, authenticated;
