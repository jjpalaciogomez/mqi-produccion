-- La jornada reconoce a quien tiene un ausentismo o vacaciones registrados ese día.
-- Quien registra jornada no tiene acceso a Ausentismos/Vacaciones: solo recibe empleado y tipo (nunca observaciones).
create or replace function public.ausencias_jornada(p_grupo text, p_fecha date)
returns table (empleado_id text, tipo text)
language sql stable security definer set search_path = public as $$
  with emp as (select id from public.empleados_jornada(p_grupo))
  select a.empleado_id, min(a.tipo) from public.ausentismos a join emp on emp.id = a.empleado_id
   where a.estado = 'Activo' and p_fecha between a.fecha_inicio and a.fecha_fin
   group by a.empleado_id
  union
  select v.empleado_id, 'Vacaciones' from public.vacaciones v join emp on emp.id = v.empleado_id
   where v.estado = 'Activo' and coalesce(v.tipo, 'Periodo') = 'Periodo' and p_fecha between v.fecha_inicio and v.fecha_fin
$$;
revoke execute on function public.ausencias_jornada(text, date) from public, anon;
grant execute on function public.ausencias_jornada(text, date) to authenticated;
