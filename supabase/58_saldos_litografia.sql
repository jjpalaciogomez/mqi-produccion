-- =====================================================================
-- Litografía ve el saldo de horas pendientes (llegadas tarde / descansos) de su gente.
-- El usuario de Litografía no lee la tabla de horas extra (tiene valores en pesos): esta función
-- le entrega solo las HORAS guardadas de las personas de Litografía, sin ningún valor en dinero.
-- =====================================================================
create or replace function public.horas_extra_litografia()
returns table (semana text, semana_inicio date, empleado_id text, nombre text, area text,
               hed numeric, hen numeric, rn numeric, hdf numeric, hndf numeric, hedf numeric, henf numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.puede_pagos('jornadalito') then raise exception 'Sin permiso'; end if;
  return query
    select h.semana, h.semana_inicio, h.empleado_id, h.nombre, h.area, h.hed, h.hen, h.rn, h.hdf, h.hndf, h.hedf, h.henf
    from nomina_horas_extra h
    where translate(lower(trim(coalesce(h.area, ''))), 'áéíóú', 'aeiou') = 'litografia'
       or h.empleado_id in (select j.empleado_id from jornadas j where j.grupo = 'litografia' and j.empleado_id is not null)
    order by h.semana_inicio, h.empleado_id;
end $$;
revoke execute on function public.horas_extra_litografia() from public, anon;
grant execute on function public.horas_extra_litografia() to authenticated;
select 'ok' as r;
