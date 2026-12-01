-- =====================================================================
-- Cambio de la decisión 1: el número de OP y la fecha de compromiso los pone el Administrador
-- al aprobar el trabajo del diseñador (antes los digitaba el diseñador al crear la OP).
--  * La OP nace desde la OT con un número provisional ("OT-0013") y sin fecha de compromiso.
--  * No se puede aprobar ninguna orden por área mientras la OP tenga número provisional.
--  * asignar_numero_op: solo el Administrador; controla que el número no se repita.
-- =====================================================================

alter table public.ordenes add column if not exists numero_provisional boolean not null default false;

create or replace function public.crear_op_desde_ot(p_ot text, p_numero text default null, p_fecha_compromiso date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare o record; v_id uuid; v_rol text := coalesce(public.mi_rol(), '');
begin
  select * into o from diseno_ot where numero = p_ot;
  if not found then raise exception 'No existe la OT %', p_ot; end if;
  if not (public.es_gestor() or (v_rol in ('disenador','planeador') and
          (upper(trim(coalesce(o.disenador1,''))) = public.mi_diseno() or upper(trim(coalesce(o.disenador2,''))) = public.mi_diseno()))) then
    raise exception 'Solo Gerencia o el diseñador asignado a la OT pueden crear su OP';
  end if;
  if exists (select 1 from ordenes where diseno_ot = p_ot) then raise exception 'La OT % ya tiene una OP', p_ot; end if;
  -- Número provisional = la OT; el número real y la fecha los asigna el Administrador al aprobar
  insert into ordenes (numero, numero_provisional, cliente, proyecto, comercial, fecha_compromiso, prioridad, estado, notas, diseno_ot, requiere_documentacion)
  values (p_ot, true, o.cliente, o.proyecto, o.comercial, null,
          case o.prioridad when 'Alta' then 1 when 'Baja' then 5 else 3 end, 'en_diseno',
          'Creada desde ' || p_ot || ' (Diseño)', p_ot, true)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.asignar_numero_op(p_orden uuid, p_numero text, p_fecha_compromiso date)
returns void language plpgsql security definer set search_path = public as $$
declare v_num text := trim(coalesce(p_numero, ''));
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador asigna el número de OP'; end if;
  if v_num = '' then raise exception 'Escribe el número de la OP'; end if;
  if p_fecha_compromiso is null then raise exception 'Escribe la fecha de compromiso'; end if;
  if exists (select 1 from ordenes where id <> p_orden and regexp_replace(regexp_replace(lower(numero), '^\s*op', ''), '[^0-9a-z]', '', 'g')
                                     = regexp_replace(regexp_replace(lower(v_num), '^\s*op', ''), '[^0-9a-z]', '', 'g')) then
    raise exception 'Ya existe una OP con el número %', v_num;
  end if;
  update ordenes set numero = v_num, fecha_compromiso = p_fecha_compromiso, numero_provisional = false where id = p_orden;
  if not found then raise exception 'No existe la OP'; end if;
end $$;
revoke execute on function public.asignar_numero_op(uuid, text, date) from public, anon;
grant execute on function public.asignar_numero_op(uuid, text, date) to authenticated;

-- Aprobar exige que la OP ya tenga número y fecha de compromiso
create or replace function public.aprobar_documento(p_doc uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare d record; f text[];
begin
  if not public.es_administrador() then raise exception 'Solo el Administrador aprueba órdenes'; end if;
  select * into d from op_documentos where id = p_doc for update;
  if not found then raise exception 'No existe el documento'; end if;
  if d.estado <> 'pendiente_revision' then raise exception 'Solo se aprueba una orden pendiente de revisión (estado: %)', d.estado; end if;
  if exists (select 1 from ordenes where id = d.orden_id and (numero_provisional or fecha_compromiso is null)) then
    raise exception 'Asigna el número de OP y la fecha de compromiso antes de aprobar';
  end if;
  f := public.doc_faltantes(p_doc);
  if cardinality(f) > 0 then raise exception 'Falta: %', array_to_string(f, ', '); end if;
  update op_documentos set estado = 'aprobada', aprobado_en = now(), aprobado_por = auth.uid(),
    observacion_revision = coalesce(nullif(trim(coalesce(p_obs,'')), ''), observacion_revision) where id = p_doc;
  perform public._op_bitacora(p_doc, 'aprobada', p_obs);
end $$;

select 'ok' as r;
