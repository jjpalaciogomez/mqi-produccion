-- =====================================================================
-- Colillas de pago: módulo nuevo de Nómina y HE (Gerencia, Recursos Humanos y Contabilidad).
-- Solo lee: la nómina quincenal, las horas extra guardadas y la jornada (para el saldo de horas a devolver).
-- La colilla se arma y se descarga en el navegador; no se guarda nada.
-- =====================================================================
create or replace function public.mis_modulos_pagos() returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when p.rol in ('admin','direccion') then array['jornadalito','jornadaindustrial','horasextra','nomina','programados','ausentismos','vacaciones','prima','informes','causaciones','colillas','empleados']
    when p.rol = 'rrhh' then array['empleados','nomina','programados','ausentismos','vacaciones','prima','colillas']
    when p.rol = 'contabilidad' then array['horasextra','nomina','empleados','programados','ausentismos','vacaciones','prima','informes','causaciones','colillas']
    when p.rol = 'litografia' then array['jornadalito']
    else array[]::text[] end || coalesce(p.modulos_pagos, '{}')
  from public.perfiles p where p.user_id = auth.uid()
$$;

drop policy if exists lee on public.nomina_quincenal;
create policy lee on public.nomina_quincenal for select to authenticated using (public.puede_pagos('nomina','informes','causaciones','colillas'));
drop policy if exists lee on public.nomina_horas_extra;
create policy lee on public.nomina_horas_extra for select to authenticated using (public.puede_pagos('horasextra','informes','jornadaindustrial','colillas'));
drop policy if exists lee on public.jornadas;
create policy lee on public.jornadas for select to authenticated using (
  (grupo = 'litografia' and public.puede_pagos('jornadalito')) or (grupo = 'industrial' and public.puede_pagos('jornadaindustrial'))
  or public.puede_pagos('horasextra','informes','colillas'));
select 'ok' as r;
