-- =====================================================================
--  Configuración de la bandeja: dar acceso a cuentas Cindy ANTES de que entren
--
--  Hasta ahora una cuenta aparecía en Equipo recién cuando entraba por primera vez.
--  Ahora un supervisor o admin puede autorizarla de antemano, por su usuario de la
--  cuenta Cindy: queda guardada con el rol elegido y se activa sola la primera vez
--  que entre (o en el momento, si ya había entrado).
--
--    wa_invitaciones              usuarios autorizados que todavía no entraron.
--    wa_invitar(usuario, rol)     autoriza o activa. Devuelve 'invitada' o 'activada'.
--    wa_invitacion_borrar(u)      cancela una autorización.
--    wa_entrar()                  (reemplaza a la anterior) aplica la autorización al entrar.
--
--  Se puede volver a correr. Va después de 20261203100000_panel_vendedores.sql.
-- =====================================================================

create table if not exists public.wa_invitaciones (
  usuario    text primary key,                                   -- usuario de la cuenta Cindy, en minúsculas
  rol        text not null default 'vendedor' check (rol in ('vendedor', 'supervisor', 'admin')),
  creado_por text,                                               -- clerk_id de quien la autorizó
  creado_en  timestamptz not null default now()
);

alter table public.wa_invitaciones enable row level security;
drop policy if exists wa_invitaciones_leer on public.wa_invitaciones;
create policy wa_invitaciones_leer on public.wa_invitaciones for select to authenticated using (wa_es_supervisor());
revoke all on public.wa_invitaciones from anon, authenticated;
grant select on public.wa_invitaciones to authenticated;
grant select, insert, update, delete on public.wa_invitaciones to service_role;

-- Autorizar a una cuenta Cindy por su usuario
create or replace function public.wa_invitar(p_usuario text, p_rol text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_mio     wa_vendedores;
  v_fila    wa_vendedores;
  v_usuario text := lower(trim(coalesce(p_usuario, '')));
begin
  select * into v_mio from wa_vendedores where clerk_id = wa_yo() and activo;
  if v_mio.clerk_id is null or v_mio.rol not in ('supervisor', 'admin') then raise exception 'Solo un supervisor o admin cambia el equipo'; end if;
  if v_usuario = '' then raise exception 'Escribí el usuario de la cuenta Cindy'; end if;
  if length(v_usuario) > 60 or v_usuario ~ '\s' then raise exception 'Ese usuario no es válido (sin espacios, hasta 60 caracteres)'; end if;
  if p_rol not in ('vendedor', 'supervisor', 'admin') then raise exception 'Rol desconocido'; end if;
  if v_mio.rol <> 'admin' and p_rol = 'admin' then raise exception 'Solo un admin da el rol admin'; end if;

  select * into v_fila from wa_vendedores where lower(usuario) = v_usuario order by creado_en limit 1;
  if v_fila.clerk_id is not null then
    -- Ya entró alguna vez: se activa en el momento
    if v_fila.clerk_id = v_mio.clerk_id then raise exception 'Esa es tu propia cuenta'; end if;
    if v_mio.rol <> 'admin' and v_fila.rol = 'admin' then raise exception 'Solo un admin cambia a un admin'; end if;
    update wa_vendedores set rol = p_rol, activo = true where clerk_id = v_fila.clerk_id;
    delete from wa_invitaciones where usuario = v_usuario;
    return 'activada';
  end if;

  insert into wa_invitaciones (usuario, rol, creado_por) values (v_usuario, p_rol, v_mio.clerk_id)
  on conflict (usuario) do update set rol = excluded.rol, creado_por = excluded.creado_por, creado_en = now();
  return 'invitada';
end;
$$;

-- Cancelar una autorización que todavía no se usó
create or replace function public.wa_invitacion_borrar(p_usuario text) returns void
language plpgsql security definer set search_path = public as $$
declare v_mio wa_vendedores; v_inv wa_invitaciones;
begin
  select * into v_mio from wa_vendedores where clerk_id = wa_yo() and activo;
  if v_mio.clerk_id is null or v_mio.rol not in ('supervisor', 'admin') then raise exception 'Solo un supervisor o admin cambia el equipo'; end if;
  select * into v_inv from wa_invitaciones where usuario = lower(trim(coalesce(p_usuario, '')));
  if v_inv.usuario is null then return; end if;
  if v_mio.rol <> 'admin' and v_inv.rol = 'admin' then raise exception 'Solo un admin cancela una autorización de admin'; end if;
  delete from wa_invitaciones where usuario = v_inv.usuario;
end;
$$;

-- Al entrar: registra la cuenta la primera vez, mantiene el nombre al día con Clerk
-- y, si un supervisor la había autorizado, la activa con el rol elegido.
create or replace function public.wa_entrar() returns public.wa_vendedores
language plpgsql security definer set search_path = public as $$
declare
  v_id      text := wa_yo();
  v_usuario text := lower(trim(coalesce(nullif(auth.jwt() ->> 'username', ''), nullif(auth.jwt() ->> 'usuario', ''), '')));
  v_nombre  text := trim(concat_ws(' ', nullif(trim(auth.jwt() ->> 'nombre'), ''), nullif(trim(auth.jwt() ->> 'apellido'), '')));
  v_primero boolean;
  v_fila    wa_vendedores;
  v_inv     wa_invitaciones;
begin
  if v_id is null then raise exception 'Entrá con tu cuenta Cindy'; end if;
  v_primero := not exists (select 1 from wa_vendedores);
  -- Si un supervisor la autorizó antes, la cuenta nace activa y con el rol elegido
  if v_usuario <> '' then select * into v_inv from wa_invitaciones where usuario = v_usuario; end if;
  insert into wa_vendedores (clerk_id, usuario, nombre, rol, activo, ultimo_ingreso)
  values (v_id, v_usuario, coalesce(nullif(v_nombre, ''), v_usuario),
          case when v_primero then 'admin' when v_inv.usuario is not null then v_inv.rol else 'vendedor' end,
          v_primero or v_inv.usuario is not null, now())
  on conflict (clerk_id) do update
    set usuario = coalesce(nullif(excluded.usuario, ''), wa_vendedores.usuario),
        nombre = coalesce(nullif(excluded.nombre, ''), wa_vendedores.nombre),
        ultimo_ingreso = now()
  returning * into v_fila;

  if v_fila.usuario <> '' then
    select * into v_inv from wa_invitaciones where usuario = v_fila.usuario;
    if v_inv.usuario is not null then
      if not v_fila.activo then
        update wa_vendedores set rol = v_inv.rol, activo = true where clerk_id = v_id returning * into v_fila;
      end if;
      delete from wa_invitaciones where usuario = v_inv.usuario;
    end if;
  end if;
  return v_fila;
end;
$$;

revoke all on function public.wa_invitar(text, text), public.wa_invitacion_borrar(text), public.wa_entrar() from public, anon;
grant execute on function public.wa_invitar(text, text), public.wa_invitacion_borrar(text), public.wa_entrar() to authenticated, service_role;
