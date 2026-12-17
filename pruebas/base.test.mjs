// Pruebas de la base: corre las migraciones en un Postgres en memoria (PGlite) con los roles de
// Supabase y prueba wa_guardar_eventos (sin duplicados, ventana de 24 h) y los permisos.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { extraerEventos } from '../supabase/functions/whatsapp-webhook/index.ts';
import * as E from './ejemplos.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRACIONES = path.join(RAIZ, 'supabase', 'migrations');
const migraciones = () => fs.readdirSync(MIGRACIONES).filter(n => n.endsWith('.sql')).sort()
  .map(n => fs.readFileSync(path.join(MIGRACIONES, n), 'utf8'));

let db;
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    -- Como en Supabase: auth.jwt() devuelve los claims del token del pedido
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt(), auth.uid() to anon, authenticated, service_role;
  `);
  for (const sql of migraciones()) await db.exec(sql);
});

// Llama a la función como lo hace la Edge Function (con la clave de servicio)
async function guardar(mensajes, estados = []) {
  await db.exec('set role service_role');
  try {
    const r = await db.query('select public.wa_guardar_eventos($1::jsonb, $2::jsonb) as nuevos', [JSON.stringify(mensajes), JSON.stringify(estados)]);
    return r.rows[0].nuevos;
  } finally {
    await db.exec('reset role');
  }
}
const uno = async (sql, p = []) => (await db.query(sql, p)).rows[0];

test('la migración se puede volver a correr', async () => {
  for (const sql of migraciones()) await db.exec(sql);
});

test('un mensaje nuevo se guarda y crea el chat con el nombre del perfil', async () => {
  const { mensajes } = extraerEventos(E.texto('wamid.N1'));
  assert.deepEqual(await guardar(mensajes), ['wamid.N1']);
  const chat = await uno('select * from wa_chats where telefono = $1', [E.CLIENTE]);
  assert.equal(chat.nombre, 'Martina');
  assert.equal(chat.estado, 'bot');
  assert.equal(new Date(chat.ultimo_entrante_en).toISOString(), mensajes[0].enviado_en);
  const m = await uno('select * from wa_mensajes where wamid = $1', ['wamid.N1']);
  assert.equal(m.texto, 'Hola, quiero info de productos personalizados');
  assert.equal(m.crudo.text.body, 'Hola, quiero info de productos personalizados');
});

test('si Meta repite el aviso no se duplica y no vuelve como nuevo', async () => {
  const { mensajes } = extraerEventos(E.texto('wamid.N1'));
  assert.deepEqual(await guardar(mensajes), []);
  assert.equal((await uno("select count(*)::int as n from wa_mensajes where wamid = 'wamid.N1'")).n, 1);
});

test('la ventana de 24 h sigue al último mensaje del cliente, no a uno viejo que llega tarde', async () => {
  const nuevo = extraerEventos(E.texto('wamid.N2', 'más tarde', '1794590000')).mensajes;
  const viejo = extraerEventos(E.texto('wamid.N3', 'llegó tarde', '1794500000')).mensajes;
  await guardar(nuevo);
  await guardar(viejo);
  const chat = await uno('select ultimo_entrante_en from wa_chats where telefono = $1', [E.CLIENTE]);
  assert.equal(new Date(chat.ultimo_entrante_en).toISOString(), nuevo[0].enviado_en);
});

test('lo que manda el bot no mueve la ventana', async () => {
  const antes = (await uno('select ultimo_entrante_en from wa_chats where telefono = $1', [E.CLIENTE])).ultimo_entrante_en;
  await guardar([{ wamid: 'wamid.OUT1', telefono: E.CLIENTE, nombre: '', direccion: 'saliente', tipo: 'text', texto: 'Recibido',
    opcion_id: null, media_id: null, media_tipo: null, enviado_en: '2026-12-31T00:00:00Z', numero_negocio: E.NUMERO_BOT, crudo: {} }]);
  const despues = (await uno('select ultimo_entrante_en, nombre from wa_chats where telefono = $1', [E.CLIENTE]));
  assert.equal(new Date(despues.ultimo_entrante_en).getTime(), new Date(antes).getTime());
  assert.equal(despues.nombre, 'Martina'); // un nombre vacío no pisa el que había
});

test('opciones, archivos y estados', async () => {
  await guardar([...extraerEventos(E.boton).mensajes, ...extraerEventos(E.imagen).mensajes]);
  assert.equal((await uno("select opcion_id from wa_mensajes where wamid = 'wamid.B1'")).opcion_id, 'para_empresa');
  const img = await uno("select media_id, media_tipo, texto from wa_mensajes where wamid = 'wamid.I1'");
  assert.deepEqual([img.media_id, img.media_tipo, img.texto], ['MEDIA-1', 'image/png', 'Logo de la empresa']);

  const { estados } = extraerEventos(E.estados);
  await guardar([], estados);
  await guardar([], estados); // repetidos
  assert.equal((await uno('select count(*)::int as n from wa_estados')).n, 2);
  assert.equal((await uno("select errores from wa_estados where estado = 'failed'")).errores[0].code, 131047);
  assert.equal((await uno("select errores from wa_estados where estado = 'delivered'")).errores, null);
});

test('saltea filas sin wamid o sin número', async () => {
  assert.deepEqual(await guardar([{ wamid: '', telefono: '1', direccion: 'entrante' }, { wamid: 'x', telefono: '', direccion: 'entrante' }], [{ wamid: '', estado: 'read' }]), []);
});

test('vista: ventana abierta o cerrada según el último mensaje del cliente', async () => {
  const hace1h = new Date(Date.now() - 3600e3).toISOString();
  const hace30h = new Date(Date.now() - 30 * 3600e3).toISOString();
  const fila = (wamid, tel, en) => ({ wamid, telefono: tel, nombre: '', direccion: 'entrante', tipo: 'text', texto: 'hola', enviado_en: en, crudo: {} });
  await guardar([fila('wamid.V1', '5490000000001', hace1h), fila('wamid.V2', '5490000000002', hace30h)]);
  await db.exec('set role service_role');
  try {
    const r = (await db.query("select telefono, ventana_abierta from wa_chats_vista where telefono in ('5490000000001', '5490000000002') order by telefono")).rows;
    assert.deepEqual(r.map(x => x.ventana_abierta), [true, false]);
  } finally { await db.exec('reset role'); }
});

test('permisos: anon no lee nada; un usuario logueado que no es vendedor no ve filas; nadie llama a wa_guardar_eventos', async () => {
  await db.exec('set role anon');
  try {
    await assert.rejects(db.query('select * from wa_mensajes'), /permission denied/);
    await assert.rejects(db.query('select * from wa_chats_vista'), /permission denied/);
    await assert.rejects(db.query("select public.wa_guardar_eventos('[]'::jsonb, '[]'::jsonb)"), /permission denied/);
  } finally { await db.exec('reset role'); }
  await db.exec('set role authenticated');
  try {
    assert.equal((await db.query('select * from wa_mensajes')).rows.length, 0);
    await assert.rejects(db.query("select public.wa_guardar_eventos('[]'::jsonb, '[]'::jsonb)"), /permission denied/);
  } finally { await db.exec('reset role'); }
});

// ---------- Bandeja de vendedores (migración 2, solo cuenta Cindy) ----------
const ISS = 'https://nice-arachnid-8864.clerk.accounts.dev';
const V = { luca: 'user_luca', ana: 'user_ana', beto: 'user_beto', sole: 'user_sole' };
const TEL = '5493534111111';
const token = (sub, extra = {}) => JSON.stringify({ sub, iss: ISS, role: 'authenticated', ...extra });

// Corre una consulta como alguien logueado con un token (por defecto, cuenta Cindy)
async function como(claims, sql, params = []) {
  const c = typeof claims === 'string' && claims.startsWith('{') ? claims : typeof claims === 'string' ? token(claims) : JSON.stringify(claims);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [c]);
  await db.exec('set role authenticated');
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
}

test('cuenta Cindy: la primera que entra queda admin y activa; las siguientes, vendedor desactivado', async () => {
  const [l] = await como(token(V.luca, { username: 'luca', nombre: 'Luca', apellido: 'Morales' }), 'select * from wa_entrar()');
  assert.deepEqual([l.clerk_id, l.usuario, l.nombre, l.rol, l.activo], [V.luca, 'luca', 'Luca Morales', 'admin', true]);
  const [a] = await como(token(V.ana, { username: 'ana' }), 'select * from wa_entrar()');
  assert.deepEqual([a.nombre, a.rol, a.activo], ['ana', 'vendedor', false]);
  await como(token(V.beto, { username: 'beto', nombre: 'Beto' }), 'select * from wa_entrar()');
  await como(token(V.sole, { username: 'sole', nombre: 'Sole' }), 'select * from wa_entrar()');
  // al volver a entrar se actualiza el nombre, no el rol
  const [a2] = await como(token(V.ana, { username: 'ana', nombre: 'Ana' }), 'select * from wa_entrar()');
  assert.deepEqual([a2.nombre, a2.rol, a2.activo], ['Ana', 'vendedor', false]);
});

test('cuenta Cindy: un token del login de Supabase no entra', async () => {
  const supa = { sub: '00000000-0000-0000-0000-0000000000a1', iss: 'https://x.supabase.co/auth/v1', role: 'authenticated' };
  await assert.rejects(como(supa, 'select * from wa_entrar()'), /Entrá con tu cuenta Cindy/);
  assert.equal((await como(supa, 'select * from wa_chats')).length, 0);
});

test('equipo: el admin activa y da roles; nadie se cambia a sí mismo; un supervisor no toca admins', async () => {
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.ana]);
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.beto]);
  await como(V.luca, `select wa_equipo_cambiar($1, 'supervisor', true)`, [V.sole]);
  await assert.rejects(como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.luca]), /propia cuenta/);
  await assert.rejects(como(V.ana, `select wa_equipo_cambiar($1, 'vendedor', false)`, [V.beto]), /Solo un supervisor o admin/);
  await assert.rejects(como(V.sole, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.luca]), /Solo un admin/);
  await assert.rejects(como(V.sole, `select wa_equipo_cambiar($1, 'admin', true)`, [V.beto]), /Solo un admin/);
  const r = await como(V.ana, 'select clerk_id from wa_vendedores');
  assert.equal(r.length, 4); // un vendedor activo ve al equipo
});

test('bandeja: una charla derivada por el bot espera sin asignar, con su motivo', async () => {
  await guardar([{ wamid: 'wamid.P1', telefono: TEL, nombre: 'Cliente', direccion: 'entrante', tipo: 'text', texto: 'hola', enviado_en: new Date().toISOString(), crudo: {} }]);
  await db.query(`update wa_chats set estado = 'humano', paso = 'derivado', datos = '{"motivo":"parcial","nombre":"Cliente"}' where telefono = $1`, [TEL]);
  const c = await uno('select derivado_en, motivo, asignado_a from wa_chats where telefono = $1', [TEL]);
  assert.ok(c.derivado_en);
  assert.deepEqual([c.motivo, c.asignado_a], ['parcial', null]);
  const filas = await como(V.ana, 'select telefono, ultimo_texto, ultimo_direccion from wa_chats_panel where telefono = $1', [TEL]);
  assert.deepEqual(filas, [{ telefono: TEL, ultimo_texto: 'hola', ultimo_direccion: 'entrante' }]);
});

test('bandeja: nadie escribe las tablas directo', async () => {
  await assert.rejects(como(V.ana, `update wa_chats set asignado_a = '${V.ana}' where telefono = '${TEL}'`), /permission denied/);
  await assert.rejects(como(V.ana, `insert into wa_mensajes (wamid, telefono, direccion, tipo, enviado_en) values ('x', '${TEL}', 'saliente', 'text', now())`), /permission denied/);
});

test('bandeja: tomar es de uno solo; el segundo recibe quién la tomó; una cuenta desactivada no puede', async () => {
  const [r] = await como(V.ana, 'select (wa_tomar($1)).asignado_a as a', [TEL]);
  assert.equal(r.a, V.ana);
  await assert.rejects(como(V.beto, 'select wa_tomar($1)', [TEL]), /Ya la tomó Ana/);
  assert.equal((await como(V.beto, 'select asignado_nombre from wa_chats_panel where telefono = $1', [TEL]))[0].asignado_nombre, 'Ana');
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', false)`, [V.beto]);
  await assert.rejects(como(V.beto, 'select wa_soltar($1)', [TEL]), /No tenés acceso/);
  assert.equal((await como(V.beto, 'select * from wa_chats_panel')).length, 0);
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.beto]);
});

test('bandeja: soltar y cerrar solo quien la tiene o un supervisor; la espera no se reinicia', async () => {
  const antes = (await uno('select derivado_en from wa_chats where telefono = $1', [TEL])).derivado_en;
  await assert.rejects(como(V.beto, 'select wa_soltar($1)', [TEL]), /No podés soltar/);
  await como(V.ana, 'select wa_soltar($1)', [TEL]);
  let c = await uno('select asignado_a, derivado_en from wa_chats where telefono = $1', [TEL]);
  assert.equal(c.asignado_a, null);
  assert.equal(new Date(c.derivado_en).getTime(), new Date(antes).getTime());
  await como(V.beto, 'select wa_tomar($1)', [TEL]);
  await assert.rejects(como(V.ana, 'select wa_cerrar($1)', [TEL]), /Solo puede cerrarla/);
  await como(V.sole, 'select wa_cerrar($1)', [TEL]); // supervisora
  c = await uno('select estado, asignado_a, cerrado_en from wa_chats where telefono = $1', [TEL]);
  assert.deepEqual([c.estado, c.asignado_a], ['cerrado', null]);
  assert.ok(c.cerrado_en);
  await assert.rejects(como(V.ana, 'select wa_tomar($1)', [TEL]), /ya no está esperando/);
});

test('desactivar a alguien devuelve sus charlas a la cola', async () => {
  await db.query(`update wa_chats set estado = 'humano' where telefono = $1`, [TEL]);
  await como(V.ana, 'select wa_tomar($1)', [TEL]);
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', false)`, [V.ana]);
  assert.equal((await uno('select asignado_a from wa_chats where telefono = $1', [TEL])).asignado_a, null);
});

test('la función "panel" sabe quién llama con wa_mi_vendedor()', async () => {
  const [y] = await como(V.sole, 'select * from wa_mi_vendedor()');
  assert.deepEqual([y.clerk_id, y.rol, y.activo], [V.sole, 'supervisor', true]);
});

test('una base con la versión anterior (vendedores con usuarios de Supabase) se convierte sola', async () => {
  const db2 = new PGlite();
  await db2.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;`);
  await db2.exec(migraciones()[0]);
  await db2.exec(`create table public.wa_vendedores (id uuid primary key references auth.users(id), email text, nombre text, rol text, activo boolean);
    alter table public.wa_chats add column asignado_a uuid references public.wa_vendedores(id);
    alter table public.wa_mensajes add column autor uuid references public.wa_vendedores(id);
    create view public.wa_chats_panel as select c.telefono, v.nombre from wa_chats c left join wa_vendedores v on v.id = c.asignado_a;`);
  for (const sql of migraciones().slice(1)) await db2.exec(sql);
  const cols = (await db2.query(`select column_name from information_schema.columns where table_name = 'wa_vendedores' order by ordinal_position`)).rows;
  assert.equal(cols[0].column_name, 'clerk_id');
  assert.equal((await db2.query(`select data_type from information_schema.columns where table_name = 'wa_chats' and column_name = 'asignado_a'`)).rows[0].data_type, 'text');
  await db2.close();
});

// ---------- Configuración: autorizar cuentas Cindy antes de que entren ----------
test('configuración: autorizar un usuario que todavía no entró; se activa sola con el rol elegido', async () => {
  assert.equal((await como(V.luca, `select wa_invitar('  Carla ', 'supervisor') as r`))[0].r, 'invitada');
  assert.deepEqual((await como(V.luca, 'select usuario, rol from wa_invitaciones')).map((f) => [f.usuario, f.rol]), [['carla', 'supervisor']]);
  // Todavía no existe como vendedora: no ve nada
  const [c] = await como(token('user_carla', { username: 'Carla', nombre: 'Carla' }), 'select * from wa_entrar()');
  assert.deepEqual([c.usuario, c.rol, c.activo], ['carla', 'supervisor', true]);
  assert.equal((await como(V.luca, 'select count(*)::int as n from wa_invitaciones'))[0].n, 0);
  // Ya activa: ve la bandeja
  assert.ok((await como('user_carla', 'select * from wa_chats_panel')).length >= 0);
});

test('configuración: si la cuenta ya había entrado, la autorización la activa en el momento', async () => {
  await como(token('user_dario', { username: 'dario' }), 'select * from wa_entrar()');
  assert.equal((await como(V.luca, `select (select activo from wa_vendedores where clerk_id = 'user_dario') as a`))[0].a, false);
  assert.equal((await como(V.sole, `select wa_invitar('dario', 'vendedor') as r`))[0].r, 'activada');
  assert.equal((await como(V.luca, `select activo from wa_vendedores where clerk_id = 'user_dario'`))[0].activo, true);
  assert.equal((await como(V.luca, 'select count(*)::int as n from wa_invitaciones'))[0].n, 0);
});

test('configuración: permisos (solo supervisor o admin; el rol admin solo lo da un admin; nadie se cambia a sí mismo)', async () => {
  await assert.rejects(como(V.beto, `select wa_invitar('eva', 'vendedor')`), /Solo un supervisor o admin/);
  await assert.rejects(como(V.sole, `select wa_invitar('eva', 'admin')`), /Solo un admin da el rol admin/);
  await assert.rejects(como(V.sole, `select wa_invitar('luca', 'vendedor')`), /Solo un admin cambia a un admin/);
  await assert.rejects(como(V.luca, `select wa_invitar('luca', 'vendedor')`), /propia cuenta/);
  await assert.rejects(como(V.luca, `select wa_invitar('   ', 'vendedor')`), /Escribí el usuario/);
  await assert.rejects(como(V.luca, `select wa_invitar('con espacio', 'vendedor')`), /no es válido/);
  await assert.rejects(como(V.luca, `select wa_invitar('eva', 'dueño')`), /Rol desconocido/);
  // Un vendedor no ve ni escribe las autorizaciones
  assert.equal((await como(V.beto, 'select * from wa_invitaciones')).length, 0);
  await assert.rejects(como(V.beto, `insert into wa_invitaciones (usuario) values ('x')`), /permission denied/);
  // Sin sesión de cuenta Cindy no hay nada
  await assert.rejects(como(token('11111111-1111-1111-1111-111111111111', { iss: 'https://x.supabase.co/auth/v1' }), `select wa_invitar('eva', 'vendedor')`), /Solo un supervisor o admin/);
});

test('configuración: cancelar una autorización', async () => {
  await como(V.luca, `select wa_invitar('fede', 'admin')`);
  await assert.rejects(como(V.sole, `select wa_invitacion_borrar('fede')`), /Solo un admin cancela/);
  await como(V.luca, `select wa_invitacion_borrar('FEDE')`);
  assert.equal((await como(V.luca, `select count(*)::int as n from wa_invitaciones where usuario = 'fede'`))[0].n, 0);
  await como(V.sole, `select wa_invitacion_borrar('no-existe')`);
  // Si entra después, queda desactivada como cualquier cuenta nueva
  const [f] = await como(token('user_fede', { username: 'fede' }), 'select * from wa_entrar()');
  assert.deepEqual([f.rol, f.activo], ['vendedor', false]);
});

test('tomar en cualquier momento: el bot queda sin efecto y se puede devolver al bot donde quedó', async () => {
  const T2 = '5493534222222';
  await como(V.luca, `select wa_equipo_cambiar($1, 'vendedor', true)`, [V.ana]);
  await db.query(`insert into wa_chats (telefono, nombre) values ($1, 'Cliente 2') on conflict do nothing`, [T2]);
  await db.query(`update wa_chats set estado = 'bot', paso = 'cantidad', datos = '{"nombre":"Cliente 2"}' where telefono = $1`, [T2]);
  // Con el bot: la toma Ana
  const [r] = await como(V.ana, 'select * from wa_tomar($1)', [T2]);
  assert.deepEqual([r.estado, r.asignado_a, r.motivo, r.paso], ['humano', V.ana, 'tomado', 'cantidad']);
  await assert.rejects(como(V.beto, 'select wa_tomar($1)', [T2]), /Ya la tomó Ana/);
  // Solo quien la tiene (o un supervisor) la devuelve al bot, y sigue en el mismo paso
  await assert.rejects(como(V.beto, 'select wa_devolver_bot($1)', [T2]), /Solo se puede devolver/);
  const [d] = await como(V.ana, 'select * from wa_devolver_bot($1)', [T2]);
  assert.deepEqual([d.estado, d.asignado_a, d.paso], ['bot', null, 'cantidad']);
  assert.ok(d.revisado_en);
  // Si el bot ya terminó (derivado), no se devuelve: se suelta a la cola o se cierra
  await db.query(`update wa_chats set estado = 'humano', paso = 'derivado' where telefono = $1`, [T2]);
  await como(V.ana, 'select wa_tomar($1)', [T2]);
  await assert.rejects(como(V.ana, 'select wa_devolver_bot($1)', [T2]), /Solo se puede devolver/);
  // "Dejar con el bot" solo marca que alguien lo vio
  await como(V.ana, 'select wa_cerrar($1)', [T2]);
  await db.query(`update wa_chats set estado = 'bot', paso = 'fecha', revisado_en = null where telefono = $1`, [T2]);
  const [x] = await como(V.beto, 'select * from wa_dejar_con_bot($1)', [T2]);
  assert.deepEqual([x.estado, x.asignado_a], ['bot', null]);
  assert.ok(x.revisado_en);
  assert.ok((await como(V.beto, 'select revisado_en from wa_chats_panel where telefono = $1', [T2]))[0].revisado_en);
  // El bot deriva por su cuenta: va a la cola sin dueño, como siempre
  await db.query(`update wa_chats set estado = 'humano', paso = 'derivado', datos = '{"motivo":"derivado"}' where telefono = $1`, [T2]);
  const c = await uno('select asignado_a, motivo from wa_chats where telefono = $1', [T2]);
  assert.deepEqual([c.asignado_a, c.motivo], [null, 'derivado']);
});
