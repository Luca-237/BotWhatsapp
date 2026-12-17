-- =====================================================================
-- Bandeja: tomar una charla en cualquier momento y devolverla al bot
--
--   wa_tomar          ahora también toma charlas que está atendiendo el bot: el bot deja de contestar
--                     (estado "humano") y la charla queda asignada a quien la tomó (motivo "tomado").
--   wa_devolver_bot   la devuelve al bot en el mismo paso del guion en que estaba (solo si el bot no
--                     había terminado). Si el cliente escribe, el bot sigue desde ahí.
--   wa_dejar_con_bot  "Dejar con el bot": un vendedor vio el aviso de cliente sin responder y decide no
--                     tomarla. Se guarda en revisado_en y el aviso no vuelve hasta que haya mensajes nuevos.
--   wa_chats_panel    suma revisado_en.
-- =====================================================================

alter table public.wa_chats add column if not exists revisado_en timestamptz;  -- último "Dejar con el bot"

-- El disparador ya no borra la asignación cuando la charla pasa a "humano" porque la tomó alguien
create or replace function public.wa_chats_cambio() returns trigger
language plpgsql as $$
begin
  if new.estado = 'humano' and old.estado is distinct from 'humano' then
    new.derivado_en := now();
    if new.asignado_a is not distinct from old.asignado_a then
      -- La derivó el bot: va a la cola sin dueño
      new.asignado_a := null;
      new.tomado_en := null;
    end if;
    new.motivo := case when new.motivo is distinct from old.motivo then new.motivo
                       else coalesce(nullif(new.datos->>'motivo', ''), new.motivo, 'derivado') end;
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

create or replace function public.wa_tomar(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats; v_quien text;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set
    asignado_a = wa_yo(), tomado_en = now(), actualizado_en = now(),
    motivo = case when estado = 'bot' then 'tomado' else motivo end,
    estado = 'humano'
  where telefono = p_telefono and asignado_a is null
    and (estado = 'humano' or (estado = 'bot' and paso is not null))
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

create or replace function public.wa_devolver_bot(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set estado = 'bot', actualizado_en = now(), revisado_en = now()
  where telefono = p_telefono and estado = 'humano'
    and (asignado_a = wa_yo() or wa_es_supervisor())
    and paso is not null and paso not in ('derivado', 'fin')
  returning * into v_chat;
  if v_chat.telefono is null then
    raise exception 'Solo se puede devolver al bot una charla que tengas vos y en la que el bot no haya terminado el guion';
  end if;
  return v_chat;
end;
$$;

create or replace function public.wa_dejar_con_bot(p_telefono text) returns public.wa_chats
language plpgsql security definer set search_path = public as $$
declare v_chat wa_chats;
begin
  if not wa_es_vendedor() then raise exception 'No tenés acceso a la bandeja'; end if;
  update wa_chats set revisado_en = now()
  where telefono = p_telefono and estado = 'bot'
  returning * into v_chat;
  if v_chat.telefono is null then raise exception 'Esta charla ya no la está atendiendo el bot'; end if;
  return v_chat;
end;
$$;

-- Agrega revisado_en al final (sin borrar la vista)
create or replace view public.wa_chats_panel with (security_invoker = true) as
select c.telefono, c.nombre, c.estado, c.paso, c.datos, c.ultimo_entrante_en, c.creado_en, c.actualizado_en,
       c.derivado_en, c.asignado_a, c.tomado_en, c.cerrado_en, c.motivo,
       coalesce(nullif(v.nombre, ''), v.usuario) as asignado_nombre,
       u.texto as ultimo_texto, u.direccion as ultimo_direccion, u.enviado_en as ultimo_en, u.autor as ultimo_autor,
       c.revisado_en
from public.wa_chats c
left join public.wa_vendedores v on v.clerk_id = c.asignado_a
left join lateral (
  select m.texto, m.direccion, m.enviado_en, m.autor from public.wa_mensajes m
  where m.telefono = c.telefono order by m.enviado_en desc limit 1
) u on true;

grant select on public.wa_chats_panel to authenticated, service_role;
revoke all on function public.wa_tomar(text), public.wa_devolver_bot(text), public.wa_dejar_con_bot(text) from public, anon;
grant execute on function public.wa_tomar(text), public.wa_devolver_bot(text), public.wa_dejar_con_bot(text) to authenticated, service_role;
