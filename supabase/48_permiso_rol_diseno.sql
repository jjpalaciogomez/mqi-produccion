-- La columna nueva personas.rol_diseno no quedó con permiso de lectura para los usuarios de la app
-- (la tabla personas da permisos por columna para que nunca se lea el PIN cifrado).
grant select (rol_diseno) on public.personas to authenticated;
create or replace view public.v_personas as
  select id, nombre, area, rol, intentos_fallidos, activo, creado, (pin_hash is not null) as tiene_pin, rol_diseno
  from public.personas;
