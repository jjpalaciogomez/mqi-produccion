-- Borrar cotizaciones: Administrador y Dirección cualquiera que no esté en OP (ya podían por la política "gestor");
-- el comercial solo sus propios borradores. El historial de cambios se borra con ella (on delete cascade).
drop policy if exists comercial_borra on public.cotizaciones;
create policy comercial_borra on public.cotizaciones for delete to authenticated
  using (public.mi_rol() = 'comercial' and creado_por = auth.uid() and estado = 'borrador');
