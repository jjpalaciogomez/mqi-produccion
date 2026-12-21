-- =====================================================================
-- Causaciones (dic 2026): nuevas bases de provisiones y ajustes pedidos por Gerencia.
--  * Cesantías y prima: salario + auxilio de transporte de los días remunerados (no se restan
--    incapacidades ni licencias remuneradas; solo las licencias no remuneradas). 8,33 % c/u.
--  * Vacaciones: salario de los días remunerados, sin auxilio de transporte. 4,17 %.
--  * Se causan también los descuentos de salud y pensión del empleado.
--  * La empleada con área "Auxiliar contable" pasa al área CONTABLE (la que existe en causaciones).
-- =====================================================================
update nomina_config c set valor = jsonb_set(c.valor, '{parametros}', (
  select jsonb_agg(case p->>'Parametro'
    when '% Cesantías' then p || jsonb_build_object('Descripcion', 'Sobre (salario + auxilio de transporte) de los días remunerados de la quincena. No se restan incapacidades ni licencias remuneradas; solo las licencias no remuneradas.')
    when '% Prima de servicios' then p || jsonb_build_object('Descripcion', 'Sobre (salario + auxilio de transporte) de los días remunerados de la quincena. No se restan incapacidades ni licencias remuneradas; solo las licencias no remuneradas.')
    when '% Vacaciones (provisión contable)' then p || jsonb_build_object('Descripcion', 'Sobre el salario de los días remunerados de la quincena, sin auxilio de transporte. Solo se restan las licencias no remuneradas.')
    when '% Aporte a pensión — empleado' then p || jsonb_build_object('Descripcion', 'Retención al empleado (la descontada en la Nómina Quincenal). Se causa: débito al salario por pagar y crédito al fondo de pensión del empleado.')
    when '% Aporte a salud (EPS) — empleado' then p || jsonb_build_object('Descripcion', 'Retención al empleado (la descontada en la Nómina Quincenal). Se causa: débito al salario por pagar y crédito a la EPS del empleado.')
    else p end order by ord)
  from jsonb_array_elements(c.valor->'parametros') with ordinality as t(p, ord)))
where c.clave = 'causaciones';

update empleados set area = 'CONTABLE' where lower(trim(area)) = 'auxiliar contable';
select 'ok' as r;
