-- Las OP del programa anterior se consultan en el Tablero de planta: las puede leer cualquier usuario del programa
drop policy if exists lee on public.op_anteriores;
create policy lee on public.op_anteriores for select to authenticated using (true);
-- Las cotizaciones anteriores (módulo Cotizaciones) las leen Administrador y Comercial
drop policy if exists lee on public.cot_anteriores;
create policy lee on public.cot_anteriores for select to authenticated using (coalesce(public.mi_rol() in ('admin','direccion','comercial'), false));
