-- =====================================================================
--  Bot de WhatsApp: bandeja de los vendedores (fase 6), con ingreso
--  SOLO por la cuenta Cindy (Clerk).
--  Se corre en Supabase -> SQL Editor, después del esquema inicial.
--  Se puede volver a correr. Si ya estaba corrida la versión anterior
--  (vendedores con usuarios de Supabase), la convierte sola.
--  Requiere: Authentication -> Third Party Auth -> Clerk.
--
--  Qué agrega:
--    wa_vendedores    una fila por cuenta Cindy (clerk_id = "user_...").
--                     Roles: vendedor, supervisor (ve y maneja todo), admin.
--    wa_chats         a quién está asignada cada charla y desde cuándo espera.
--    wa_mensajes      autor de los mensajes que manda una persona.
--    wa_yo()          "quién soy": el sub del token de Clerk. Los tokens del login
--                     de Supabase no sirven para la bandeja.
--    wa_entrar()      la página lo llama al entrar: registra la cuenta la primera vez
--                     (desactivada, salvo la PRIMERA cuenta, que queda admin y activa).
--    wa_mi_vendedor() lo usa la función "panel" para saber quién llama.
--    wa_equipo_cambiar()  supervisores y admins activan, desactivan y cambian roles.
--    wa_chats_panel   la lista de la bandeja, con el último mensaje.
--    wa_tomar, wa_soltar, wa_cerrar   las únicas formas de cambiar una charla.
--    Tiempo real (Realtime) para wa_chats, wa_mensajes y wa_vendedores.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Pasar de usuarios de Supabase a cuentas Cindy (solo si la tabla tiene la forma vieja)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'wa_vendedores' and column_name = 'id') then
    drop view if exists public.wa_chats_panel;
    alter table public.wa_chats drop constraint if exists wa_chats_asignado_a_fkey;
    alter table public.wa_mensajes drop constraint if exists wa_mensajes_autor_fkey;
    -- Las asignaciones y autores con usuarios de Supabase no se pueden pasar a Clerk: quedan vacías
    update public.wa_chats set asignado_a = null where asignado_a is not null;
    update public.wa_mensajes set autor = null where autor is not null;
    alter table public.wa_chats alter column asignado_a type text using asignado_a::text;
    alter table public.wa_mensajes alter column autor type text using autor::text;
    drop table public.wa_vendedores cascade;
  end if;
end $$;

create table if not exists public.wa_vendedores (
  clerk_id        text primary key,                     -- "user_..." (sub del token de la cuenta Cindy)
  usuario         text not null default '',             -- usuario de la cuenta Cindy
  nombre          text not null default '',
  rol             text not null default 'vendedor' check (rol in ('vendedor', 'supervisor', 'admin')),
  activo          boolean not null default false,       -- una cuenta nueva espera a que la activen
  creado_en       timestamptz not null default now(),
  ultimo_ingreso  timestamptz
);

-- ---------------------------------------------------------------------
-- 1 bis) Columnas nuevas en charlas y mensajes
-- ---------------------------------------------------------------------
alter table public.wa_chats add column if not exists derivado_en timestamptz;   -- cuándo el bot la pasó a una persona
alter table public.wa_chats add column if not exists asignado_a text;           -- clerk_id de quien la tomó
alter table public.wa_chats add column if not exists tomado_en timestamptz;
alter table public.wa_chats add column if not exists cerrado_en timestamptz;
alter table public.wa_chats add column if not exists motivo text;               -- derivado, parcial (pidió persona o no entendió), mayorista
alter table public.wa_mensajes add column if not exists autor text;             -- clerk_id del vendedor; null = el bot

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'wa_chats_asignado_a_fkey') then
    alter table public.wa_chats add constraint wa_chats_asignado_a_fkey
      foreign key (asignado_a) references public.wa_vendedores(clerk_id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'wa_mensajes_autor_fkey') then
    alter table public.wa_mensajes add constraint wa_mensajes_autor_fkey
      foreign key (autor) references public.wa_vendedores(clerk_id) on delete set null;
  end if;
end $$;

-- Cuando cambia el estado de una charla, se acomodan las fechas y la asignación
create or replace function public.wa_chats_cambio() returns trigger
language plpgsql as $$
begin
  if new.estado = 'humano' and old.estado is distinct from 'humano' then
    new.derivado_en := now();
    new.asignado_a := null;
    new.tomado_en := null;
    new.motivo := coalesce(nullif(new.datos->>'motivo', ''), new.motivo, 'derivado');
  end if;
  if new.estado <> 'humano' and old.estado = 'humano' then
    new.asignado_a := null;
    new.tomado_en := null;
  end if;
  if new.estado = 'cerrado' and old.estado is distinct from 'cerrado' then
    new.cerrado_en := now();
  end if;
  return new;
end;
$$;
drop trigger if exists wa_chats_cambio on public.wa_chats;
create trigger wa_chats_cambio before update on public.wa_chats
  for each row execute function public.wa_chats_cambio();

-- ---------------------------------------------------------------------
-- 2) Quién soy (solo cuenta Cindy)
-- ---------------------------------------------------------------------
create or replace function public.wa_yo() returns text
language sql stable as $$
  select case
    when coalesce(auth.jwt() ->> 'sub', '') like 'user\_%' and coalesce(auth.jwt() ->> 'iss', '') !~ '/auth/v1$'
    then auth.jwt() ->> 'sub' end;
$$;

create or replace function public.wa_es_vendedor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from wa_vendedores where clerk_id = wa_yo() and activo);
$$;

create or replace function public.wa_es_supervisor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from wa_vendedores where clerk_id = wa_yo() and activo and rol in ('supervisor', 'admin'));
$$;

-- Al entrar: registra la cuenta la primera vez y mantiene el nombre al día con Clerk
create or replace function public.wa_entrar() returns public.wa_vendedores
language plpgsql security definer set search_path = public as $$
declare
  v_id      text := wa_yo();
  v_usuario text := lower(trim(coalesce(nullif(auth.jwt() ->> 'username', ''), nullif(auth.jwt() ->> 'usuario', ''), '')));
  v_nombre  text := trim(concat_ws(' ', nullif(trim(auth.jwt() ->> 'nombre'), ''), nullif(trim(auth.jwt() ->> 'apellido'), '')));
  v_primero boolean;
  v_fila    wa_vendedores;
begin
  if v_id is null then raise exception 'Entrá con tu cuenta Cindy'; end if;
  v_primero := not exists (select 1 from wa_vendedores);
  insert into wa_vendedores (clerk_id, usuario, nombre, rol, activo, ultimo_ingreso)
  values (v_id, v_usuario, coalesce(nullif(v_nombre, ''), v_usuario),
          case when v_primero then 'admin' else 'vendedor' end, v_primero, now())
  on conflict (clerk_id) do update
    set usuario = coalesce(nullif(excluded.usuario, ''), wa_vendedores.usuario),
        nombre = coalesce(nullif(excluded.nombre, ''), wa_vendedores.nombre),
        ultimo_ingreso = now()
  returning * into v_fila;
  return v_fila;
end;
$$;

create or replace function public.wa_mi_vendedor() returns public.wa_vendedores
language sql stable security definer set search_path = public as $$
  select * from wa_vendedores where clerk_id = wa_yo();
$$;

-- Supervisores y admins: activar, desactivar y cambiar el rol de otra persona.
-- Solo un admin da o quita el rol admin. Nadie se cambia a sí mismo.
create or replace function public.wa_equipo_cambiar(p_clerk_id text, p_rol text, p_activo boolean) returns public.wa_vendedores
language plpgsql security definer set search_path = public as $$
declare v_mio wa_vendedores; v_fila wa_vendedores;
begin
  select * into v_mio from wa_vendedores where clerk_id = wa_yo() and activo;
  if v_mio.clerk_id is null or v_mio.rol not in ('supervisor', 'admin') then raise exception 'Solo un supervisor o admin cambia el equipo'; end if;
  if p_clerk_id = v_mio.clerk_id then raise exception 'No podés cambiar tu propia cuenta'; end if;
  if p_rol not in ('vendedor', 'supervisor', 'admin') then raise exception 'Rol desconocido'; end if;
  select * into v_fila from wa_vendedores where clerk_id = p_clerk_id;
  if v_fila.clerk_id is null then raise exception 'No existe esa cuenta'; end if;
  if v_mio.rol <> 'admin' and (p_rol = 'admin' or v_fila.rol = 'admin') then raise exception 'Solo un admin da o quita el rol admin'; end if;
  update wa_vendedores set rol = p_rol, activo = p_activo where clerk_id = p_clerk_id returning * into v_fila;
  -- Si se desactiva a alguien, sus charlas vuelven a la cola
  if not p_activo then
    update wa_chats set asignado_a = null, tomado_en = null where asignado_a = p_clerk_id and estado = 'humano';
  end if;
  return v_fila;
end;
$$;

-- ---------------------------------------------------------------------
-- 3) Acciones de la bandeja con el id de Clerk
-- ---------------------------------------------------------------------
create or replace function public.wa_tomar(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats; v_quien text;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set asignado_a = wa_yo(), tomado_en = now(), actualizado_en = now()
  where telefono = p_telefono and estado = 'humano' and asignado_a is null
  returning * into v_chat;
  if v_chat.telefono is null then
    select coalesce(nullif(v.nombre, ''), v.usuario) into v_quien
    from wa_chats c join wa_vendedores v on v.clerk_id = c.asignado_a where c.telefono = p_telefono;
    if v_quien is not null then raise exception 'Ya la tomó %', v_quien; end if;
    raise exception 'Esta charla ya no está esperando a una persona';
  end if;
  return v_chat;
end;
$$;

create or replace function public.wa_soltar(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set asignado_a = null, tomado_en = null, actualizado_en = now()
  where telefono = p_telefono and estado = 'humano' and (asignado_a = wa_yo() or wa_es_supervisor())
  returning * into v_chat;
  if v_chat.telefono is null then raise exception 'No podés soltar esta charla'; end if;
  return v_chat;
end;
$$;

create or replace function public.wa_cerrar(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set estado = 'cerrado', actualizado_en = now()
  where telefono = p_telefono and estado = 'humano' and (asignado_a = wa_yo() or wa_es_supervisor())
  returning * into v_chat;
  if v_chat.telefono is null then raise exception 'Solo puede cerrarla quien la tomó (o un supervisor)'; end if;
  return v_chat;
end;
$$;

-- ---------------------------------------------------------------------
-- 4) Lista de la bandeja
-- ---------------------------------------------------------------------
drop view if exists public.wa_chats_panel;
create view public.wa_chats_panel with (security_invoker = true) as
select c.telefono, c.nombre, c.estado, c.paso, c.datos, c.ultimo_entrante_en, c.creado_en, c.actualizado_en,
       c.derivado_en, c.asignado_a, c.tomado_en, c.cerrado_en, c.motivo,
       coalesce(nullif(v.nombre, ''), v.usuario) as asignado_nombre,
       u.texto as ultimo_texto, u.direccion as ultimo_direccion, u.enviado_en as ultimo_en, u.autor as ultimo_autor
from public.wa_chats c
left join public.wa_vendedores v on v.clerk_id = c.asignado_a
left join lateral (
  select m.texto, m.direccion, m.enviado_en, m.autor from public.wa_mensajes m
  where m.telefono = c.telefono order by m.enviado_en desc limit 1
) u on true;

-- ---------------------------------------------------------------------
-- 5) Permisos
-- ---------------------------------------------------------------------
alter table public.wa_vendedores enable row level security;
drop policy if exists wa_vendedores_leer on public.wa_vendedores;
create policy wa_vendedores_leer on public.wa_vendedores for select to authenticated using (wa_es_vendedor() or clerk_id = wa_yo());
drop policy if exists wa_chats_leer on public.wa_chats;
create policy wa_chats_leer on public.wa_chats for select to authenticated using (wa_es_vendedor());
drop policy if exists wa_mensajes_leer on public.wa_mensajes;
create policy wa_mensajes_leer on public.wa_mensajes for select to authenticated using (wa_es_vendedor());
drop policy if exists wa_estados_leer on public.wa_estados;
create policy wa_estados_leer on public.wa_estados for select to authenticated using (wa_es_vendedor());

revoke all on public.wa_vendedores from anon, authenticated;
grant select on public.wa_vendedores, public.wa_chats, public.wa_mensajes, public.wa_estados, public.wa_chats_panel to authenticated;
grant select, insert, update, delete on public.wa_vendedores to service_role;
grant select on public.wa_chats_panel to service_role;

revoke all on function public.wa_yo(), public.wa_es_vendedor(), public.wa_es_supervisor(), public.wa_entrar(),
  public.wa_mi_vendedor(), public.wa_equipo_cambiar(text, text, boolean),
  public.wa_tomar(text), public.wa_soltar(text), public.wa_cerrar(text) from public, anon;
grant execute on function public.wa_yo(), public.wa_es_vendedor(), public.wa_es_supervisor(), public.wa_entrar(),
  public.wa_mi_vendedor(), public.wa_equipo_cambiar(text, text, boolean),
  public.wa_tomar(text), public.wa_soltar(text), public.wa_cerrar(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6) Tiempo real: la bandeja se entera al instante de mensajes, charlas y cambios del equipo
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['wa_chats', 'wa_mensajes', 'wa_vendedores', 'wa_estados'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
