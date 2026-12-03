-- =====================================================================
--  Bot de WhatsApp de personalizados (Cindy Mayorista).
--  Esquema inicial (fase 3: recibir y guardar). Se corre en Supabase ->
--  SQL Editor. Se puede volver a correr sin romper nada.
--
--  Qué guarda:
--    wa_chats     una fila por cliente (su número de WhatsApp), con el
--                 estado de la charla y la hora de su último mensaje, que
--                 abre la ventana de 24 h de Meta.
--    wa_mensajes  cada mensaje que entra o sale, una sola vez: Meta puede
--                 mandar el mismo aviso más de una vez y el id del mensaje
--                 (wamid) evita duplicados.
--    wa_estados   los avisos de enviado, entregado, leído o fallido de los
--                 mensajes que manda el bot.
--
--  Quién escribe: solo la función whatsapp-webhook, con la clave de
--  servicio, y solo a través de wa_guardar_eventos. Nadie más lee ni
--  escribe por ahora (la bandeja del equipo, fase 6, suma sus permisos).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Chats: uno por cliente
-- ---------------------------------------------------------------------
create table if not exists public.wa_chats (
  telefono            text primary key,                 -- número del cliente como lo manda WhatsApp (549...)
  nombre              text not null default '',         -- nombre de su perfil de WhatsApp
  estado              text not null default 'bot'
                        check (estado in ('bot', 'humano', 'cerrado')),
  paso                text,                             -- paso del guion (lo usa el motor, fase 4)
  datos               jsonb not null default '{}'::jsonb, -- respuestas para la ficha (fases 4 y 5)
  ultimo_entrante_en  timestamptz,                      -- último mensaje del cliente: abre la ventana de 24 h
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2) Mensajes que entran y salen
-- ---------------------------------------------------------------------
create table if not exists public.wa_mensajes (
  wamid           text primary key,                     -- id del mensaje en WhatsApp
  telefono        text not null references public.wa_chats(telefono) on delete cascade,
  direccion       text not null check (direccion in ('entrante', 'saliente')),
  tipo            text not null,                        -- text, interactive, button, image, document, audio...
  texto           text,                                 -- el texto, el título de la opción elegida o el pie de un archivo
  opcion_id       text,                                 -- id del botón o de la fila de lista que tocó el cliente
  media_id        text,                                 -- id del archivo en Meta (se descarga en la fase 5)
  media_tipo      text,                                 -- tipo del archivo (image/png, application/pdf...)
  enviado_en      timestamptz not null,                 -- hora del mensaje según WhatsApp
  numero_negocio  text,                                 -- phone_number_id del número del bot
  crudo           jsonb not null default '{}'::jsonb,   -- el mensaje tal como llegó, por si hace falta revisarlo
  creado_en       timestamptz not null default now()
);
create index if not exists wa_mensajes_por_chat on public.wa_mensajes (telefono, enviado_en);

-- ---------------------------------------------------------------------
-- 3) Estados de los mensajes que manda el bot
-- ---------------------------------------------------------------------
create table if not exists public.wa_estados (
  wamid      text not null,
  estado     text not null,                             -- sent, delivered, read, failed
  en         timestamptz not null,
  telefono   text,
  errores    jsonb,                                     -- detalle que manda Meta cuando falla
  creado_en  timestamptz not null default now(),
  primary key (wamid, estado)
);

-- ---------------------------------------------------------------------
-- 4) Vista de chats con la ventana de 24 h calculada
-- ---------------------------------------------------------------------
create or replace view public.wa_chats_vista with (security_invoker = true) as
select c.telefono, c.nombre, c.estado, c.paso, c.datos, c.ultimo_entrante_en, c.creado_en, c.actualizado_en,
       c.ultimo_entrante_en + interval '24 hours' as ventana_hasta,
       coalesce(c.ultimo_entrante_en > now() - interval '24 hours', false) as ventana_abierta
from public.wa_chats c;

-- ---------------------------------------------------------------------
-- 5) Guardar lo que llega del webhook (y lo que manda el bot)
--    Devuelve los wamid que eran nuevos: si Meta repite un aviso, ese
--    mensaje no vuelve en la lista y el bot no contesta dos veces.
-- ---------------------------------------------------------------------
create or replace function public.wa_guardar_eventos(
  p_mensajes jsonb default '[]'::jsonb,
  p_estados  jsonb default '[]'::jsonb
) returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  m       jsonb;
  e       jsonb;
  v_id    text;
  v_en    timestamptz;
  v_nuevo text[] := '{}';
begin
  for m in select * from jsonb_array_elements(coalesce(p_mensajes, '[]'::jsonb)) loop
    if coalesce(m->>'wamid', '') = '' or coalesce(m->>'telefono', '') = '' then
      continue;
    end if;
    v_en := coalesce(nullif(m->>'enviado_en', '')::timestamptz, now());

    insert into wa_chats (telefono, nombre)
    values (m->>'telefono', coalesce(m->>'nombre', ''))
    on conflict (telefono) do nothing;

    v_id := null;
    insert into wa_mensajes (wamid, telefono, direccion, tipo, texto, opcion_id, media_id, media_tipo,
                             enviado_en, numero_negocio, crudo)
    values (m->>'wamid', m->>'telefono', m->>'direccion', coalesce(nullif(m->>'tipo', ''), 'desconocido'),
            m->>'texto', m->>'opcion_id', m->>'media_id', m->>'media_tipo',
            v_en, m->>'numero_negocio', coalesce(m->'crudo', '{}'::jsonb))
    on conflict (wamid) do nothing
    returning wamid into v_id;

    if v_id is not null then
      v_nuevo := v_nuevo || v_id;
      update wa_chats set
        nombre = case when coalesce(m->>'nombre', '') <> '' then m->>'nombre' else nombre end,
        ultimo_entrante_en = case
          when m->>'direccion' = 'entrante' then greatest(coalesce(ultimo_entrante_en, v_en), v_en)
          else ultimo_entrante_en end,
        actualizado_en = now()
      where telefono = m->>'telefono';
    end if;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_estados, '[]'::jsonb)) loop
    if coalesce(e->>'wamid', '') = '' or coalesce(e->>'estado', '') = '' then
      continue;
    end if;
    insert into wa_estados (wamid, estado, en, telefono, errores)
    values (e->>'wamid', e->>'estado', coalesce(nullif(e->>'en', '')::timestamptz, now()),
            e->>'telefono', case when jsonb_typeof(e->'errores') = 'null' then null else e->'errores' end)
    on conflict (wamid, estado) do nothing;
  end loop;

  return v_nuevo;
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Permisos: nadie de afuera lee ni escribe; solo la clave de servicio
-- ---------------------------------------------------------------------
alter table public.wa_chats    enable row level security;
alter table public.wa_mensajes enable row level security;
alter table public.wa_estados  enable row level security;

revoke all on public.wa_chats, public.wa_mensajes, public.wa_estados, public.wa_chats_vista from anon, authenticated;
grant select, insert, update, delete on public.wa_chats, public.wa_mensajes, public.wa_estados to service_role;
grant select on public.wa_chats_vista to service_role;

revoke all on function public.wa_guardar_eventos(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.wa_guardar_eventos(jsonb, jsonb) to service_role;
