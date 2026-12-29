-- Horas extra: semanas confirmadas (listas para pagar).
-- El cuadro semanal se calcula y se guarda solo desde la jornada; "Confirmar semana" lo deja fijo para pagar.
-- Solo se puede confirmar cuando todas las jornadas de la semana están ingresadas (lo valida la app).
create table if not exists public.nomina_semanas (
  semana_inicio date not null,
  grupo text not null check (grupo in ('industrial', 'litografia')),
  confirmada_en timestamptz not null default now(),
  confirmada_por text,
  primary key (semana_inicio, grupo)
);
alter table public.nomina_semanas enable row level security;
drop policy if exists lee on public.nomina_semanas;
drop policy if exists escribe on public.nomina_semanas;
create policy lee on public.nomina_semanas for select to authenticated using (public.puede_pagos('horasextra', 'informes', 'jornadaindustrial'));
create policy escribe on public.nomina_semanas for all to authenticated using (public.puede_pagos('horasextra')) with check (public.puede_pagos('horasextra'));

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nomina_semanas') then
    alter publication supabase_realtime add table public.nomina_semanas;
  end if;
end $$;

-- Las semanas ya pagadas antes de este cambio (hasta la del 18 al 24 de diciembre de 2026) quedan confirmadas
insert into public.nomina_semanas (semana_inicio, grupo, confirmada_en, confirmada_por)
select distinct h.semana_inicio, g.grupo, now(), 'Pagada antes de la confirmación'
from public.nomina_horas_extra h cross join (values ('industrial'), ('litografia')) g(grupo)
where h.semana_inicio <= date '2026-12-18'
on conflict do nothing;
