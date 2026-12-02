-- =====================================================================
-- Órdenes de producción desde Diseño · ETAPA 4 (encabezado, formatos de página y PDF)
--  * Ajustes "ordenes_op" (Configuración → Órdenes técnicas → Formatos y encabezado):
--    formatos habilitados, formato por defecto y texto del pie de página.
--  * Las órdenes nuevas toman el formato por defecto. Cada página de una plantilla puede
--    tener su propio formato (p. ej. planos en A3 horizontal, decisión 7).
--  * El encabezado y el PDF se generan en el navegador desde el mismo lienzo (sin servidor).
-- =====================================================================

insert into public.ajustes (clave, valor) values ('ordenes_op',
  '{"formatos": ["A4H","A3H","A4V","A3V"], "formato_defecto": "A4H", "pie": "Más Que Impresos S.A.S. · Documento controlado de producción"}')
on conflict (clave) do nothing;

create or replace function public.proponer_documentos(p_orden uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; fams text[]; fam text; pl uuid; n int := 0;
  v_fmt text := coalesce((select valor->>'formato_defecto' from ajustes where clave = 'ordenes_op'), 'A4H');
begin
  if not public.puede_editar_op(p_orden) then raise exception 'Sin permiso'; end if;
  for r in select t.item_id, t.area from tareas t where t.orden_id = p_orden and t.estado <> 'omitida' group by 1, 2 loop
    select array_agg(distinct p.familia order by p.familia) into fams
      from tareas t join componentes c on c.id = t.componente_id join productos p on p.codigo = c.producto
      where t.item_id = r.item_id and t.area = r.area and t.estado <> 'omitida';
    if fams is null then   -- solo ensamble final: familias de todos los productos del ítem
      select array_agg(distinct p.familia order by p.familia) into fams
        from componentes c join productos p on p.codigo = c.producto where c.item_id = r.item_id;
    end if;
    fams := coalesce(fams, '{}');
    fam := case when r.area = any(fams) then r.area else fams[1] end;
    select id into pl from plantillas_op where area = r.area and activo and familia = any(fams)
      order by (familia = r.area) desc, familia limit 1;
    insert into op_documentos (orden_id, item_id, area, familia, familias, plantilla_id, formato)
    values (p_orden, r.item_id, r.area, fam, fams, pl, v_fmt)
    on conflict (item_id, area) do update set familia = excluded.familia, familias = excluded.familias,
      plantilla_id = coalesce(excluded.plantilla_id, op_documentos.plantilla_id)
      where op_documentos.estado in ('borrador','en_elaboracion','devuelta');
    if found then n := n + 1; end if;
  end loop;
  -- Borradores vacíos de un ítem × área que ya no tiene pasos (se quitó el producto)
  delete from op_documentos d where d.orden_id = p_orden and d.estado = 'borrador'
    and not exists (select 1 from tareas t where t.item_id = d.item_id and t.area = d.area and t.estado <> 'omitida')
    and not exists (select 1 from op_datos x where x.documento_id = d.id)
    and not exists (select 1 from op_materiales x where x.documento_id = d.id);
  return n;
end $$;

-- Ejemplo de la decisión 7 en la plantilla de Madera: las páginas de planos en A3 horizontal
update public.plantillas_op set paginas = (
  select coalesce(jsonb_agg(case when p->>'nombre' ilike '%plano%' and not (p ? 'formato') then p || '{"formato":"A3H"}' else p end), '[]')
  from jsonb_array_elements(paginas) p)
where exists (select 1 from jsonb_array_elements(paginas) p where p->>'nombre' ilike '%plano%' and not (p ? 'formato'));

select 'ok' as r;
