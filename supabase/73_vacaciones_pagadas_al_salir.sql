-- Vacaciones registradas en Ausentismos (o Vacaciones) que ya se pagaron al salir por fuera de la liquidación del programa:
-- la nómina descuenta esos días (no paga básico, auxilio ni aportes) igual que una liquidación «Vacaciones disfrutadas».
alter table public.ausentismos add column if not exists pagadas_al_salir boolean not null default false;
alter table public.vacaciones add column if not exists pagadas_al_salir boolean not null default false;
-- Las 7 vacaciones de diciembre 2026 que ya se pagaron al salir
update public.ausentismos set pagadas_al_salir = true
 where tipo = 'Vacaciones' and estado = 'Activo' and id in ('AU41','AU42','AU43','AU44','AU46','AU47','AU48');
