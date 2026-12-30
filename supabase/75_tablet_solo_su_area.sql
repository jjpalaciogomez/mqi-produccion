-- Cada tablet ve y registra solo su propia área: Pintura e Instalación ya no aparecen en las tablets de
-- Metal, Madera, Acrílico y Gran formato (ni procesos de producción ni materiales). Si más adelante se necesita,
-- se crea una tablet con área Pintura o Instalación.
do $$
declare f record; def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%, ''PINTURA'', ''INSTALACION'')%' loop
    def := replace(pg_get_functiondef(f.oid), ', ''PINTURA'', ''INSTALACION'')', ')');
    execute def;
  end loop;
end $$;
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%''PINTURA'', ''INSTALACION''%';
