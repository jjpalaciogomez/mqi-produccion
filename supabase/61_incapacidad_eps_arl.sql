-- La parte de la incapacidad que reconoce la EPS (o la ARL en accidente de trabajo) se causa contra la
-- cuenta de la EPS (23700501) / ARL con el NIT de la entidad, como indicó el contador (dic 2026).
-- El parámetro "Cuenta por cobrar a EPS/ARL" ya no se usa.
update nomina_config c set valor = jsonb_set(c.valor, '{parametros}', (
  select jsonb_agg(case when p->>'Parametro' like 'Cuenta por cobrar a EPS/ARL%'
    then p || jsonb_build_object('Descripcion', 'Ya no se usa: la parte que reconoce la EPS se lleva a la Cuenta EPS (con el NIT de la EPS del empleado) y la de accidente de trabajo a la Cuenta ARL (con el NIT de la ARL).')
    else p end order by ord)
  from jsonb_array_elements(c.valor->'parametros') with ordinality as t(p, ord)))
where c.clave = 'causaciones';
select 'ok' as r;
