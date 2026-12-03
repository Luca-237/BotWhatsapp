// Pruebas de la función whatsapp-webhook, sin internet y sin Deno: se importan las funciones
// exportadas y se arman pedidos con la misma forma que los de Meta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  TEXTO_ECO, variantesAR, horaWA, leerConfig, verificarSuscripcion, firmaValida, extraerEventos, armarTexto, enviarTexto, manejar,
} from '../supabase/functions/whatsapp-webhook/index.ts';
import * as E from './ejemplos.mjs';

const SECRETO = 'secreto-de-prueba';
const URL_FN = 'https://ejemplo.supabase.co/functions/v1/whatsapp-webhook';
const firmar = (cuerpo, secreto = SECRETO) => 'sha256=' + crypto.createHmac('sha256', secreto).update(cuerpo, 'utf8').digest('hex');
const cfg = (extra = {}) => ({ verifyToken: 'tok-123', appSecret: SECRETO, token: '', version: '', phoneNumberId: '', eco: false, catalogoUrl: '', supabaseUrl: '', ...extra });
const post = (obj, firma) => {
  const cuerpo = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return new Request(URL_FN, { method: 'POST', headers: { 'x-hub-signature-256': firma ?? firmar(cuerpo), 'content-type': 'application/json' }, body: cuerpo });
};

// Base falsa: recuerda los wamid como la función de la base (sin duplicados)
function baseFalsa() {
  const vistos = new Set();
  const llamadas = [];
  return {
    llamadas,
    guardar: async (mensajes, estados) => {
      llamadas.push({ mensajes, estados });
      const nuevos = [];
      for (const m of mensajes) if (!vistos.has(m.wamid)) { vistos.add(m.wamid); nuevos.push(m.wamid); }
      return nuevos;
    },
  };
}

// ---------- GET ----------
test('verificación: con el token correcto devuelve el challenge', async () => {
  const r = verificarSuscripcion(new URL(`${URL_FN}?hub.mode=subscribe&hub.verify_token=tok-123&hub.challenge=987654`), 'tok-123');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '987654');
});

test('verificación: token incorrecto, modo distinto o sin token configurado da 403', () => {
  assert.equal(verificarSuscripcion(new URL(`${URL_FN}?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1`), 'tok-123').status, 403);
  assert.equal(verificarSuscripcion(new URL(`${URL_FN}?hub.mode=unsubscribe&hub.verify_token=tok-123&hub.challenge=1`), 'tok-123').status, 403);
  assert.equal(verificarSuscripcion(new URL(`${URL_FN}?hub.mode=subscribe&hub.verify_token=&hub.challenge=1`), '').status, 403);
});

// ---------- Firma ----------
test('firma: acepta la de Meta y rechaza cualquier cambio', async () => {
  const cuerpo = JSON.stringify(E.texto());
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo), SECRETO), true);
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo).toUpperCase().replace('SHA256=', 'sha256='), SECRETO), true);
  assert.equal(await firmaValida(cuerpo + ' ', firmar(cuerpo), SECRETO), false);      // cuerpo tocado
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo, 'otro'), SECRETO), false);    // otra clave
  assert.equal(await firmaValida(cuerpo, null, SECRETO), false);                      // sin cabecera
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo).slice(7), SECRETO), false);   // sin "sha256="
  assert.equal(await firmaValida(cuerpo, 'sha256=abc', SECRETO), false);              // largo distinto
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo, ''), ''), false);             // sin secreto configurado
});

test('firma: se calcula sobre el texto tal cual llegó (tildes y emojis incluidos)', async () => {
  const cuerpo = JSON.stringify(E.texto('wamid.T9', '¿Hacen gorros? 🧢'));
  assert.equal(await firmaValida(cuerpo, firmar(cuerpo), SECRETO), true);
});

// ---------- Qué trajo el aviso ----------
test('texto: número, nombre del perfil, hora y número del bot', () => {
  const { mensajes, estados } = extraerEventos(E.texto());
  assert.equal(estados.length, 0);
  assert.equal(mensajes.length, 1);
  const m = mensajes[0];
  assert.equal(m.wamid, 'wamid.T1');
  assert.equal(m.telefono, E.CLIENTE);
  assert.equal(m.nombre, 'Martina');
  assert.equal(m.direccion, 'entrante');
  assert.equal(m.tipo, 'text');
  assert.equal(m.texto, 'Hola, quiero info de productos personalizados');
  assert.equal(m.numero_negocio, E.NUMERO_BOT);
  assert.equal(m.enviado_en, new Date(1794580000 * 1000).toISOString());
  assert.equal(m.crudo.id, 'wamid.T1');
});

test('botones y listas: guarda el título y el id de la opción', () => {
  const b = extraerEventos(E.boton).mensajes[0];
  assert.deepEqual([b.tipo, b.texto, b.opcion_id], ['interactive', 'Para mi empresa', 'para_empresa']);
  const l = extraerEventos(E.lista).mensajes[0];
  assert.deepEqual([l.texto, l.opcion_id], ['Regalo a empleados', 'regalo_empleados']);
});

test('archivos: id y tipo del archivo, y el pie o el nombre como texto', () => {
  const i = extraerEventos(E.imagen).mensajes[0];
  assert.deepEqual([i.tipo, i.media_id, i.media_tipo, i.texto], ['image', 'MEDIA-1', 'image/png', 'Logo de la empresa']);
  const d = extraerEventos(E.documento).mensajes[0];
  assert.deepEqual([d.media_id, d.media_tipo, d.texto], ['MEDIA-2', 'application/pdf', 'logo.pdf']);
  const a = extraerEventos(E.audio).mensajes[0];
  assert.deepEqual([a.tipo, a.media_id, a.texto], ['audio', 'MEDIA-3', null]);
});

test('estados: entregado y fallido con su error', () => {
  const { mensajes, estados } = extraerEventos(E.estados);
  assert.equal(mensajes.length, 0);
  assert.deepEqual(estados.map(s => [s.wamid, s.estado, s.telefono]), [['wamid.S1', 'delivered', E.CLIENTE], ['wamid.S2', 'failed', E.CLIENTE]]);
  assert.equal(estados[0].errores, null);
  assert.equal(estados[1].errores[0].code, 131047);
});

test('ignora otros campos, otros números y avisos que no son de WhatsApp', () => {
  assert.equal(extraerEventos(E.otroCampo).mensajes.length, 0);
  assert.equal(extraerEventos(E.otroNumero, E.NUMERO_BOT).mensajes.length, 0);
  assert.equal(extraerEventos(E.otroNumero).mensajes.length, 1); // sin filtro sí entra
  for (const basura of [null, 'hola', [], {}, { object: 'page' }, { object: 'whatsapp_business_account', entry: 'x' },
    { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'sin-from' }] } }] }] }]) {
    assert.deepEqual(extraerEventos(basura), { mensajes: [], estados: [] });
  }
});

test('hora: segundos de WhatsApp a fecha; si viene mal, la hora actual', () => {
  assert.equal(horaWA('1794580000'), new Date(1794580000 * 1000).toISOString());
  const ahora = Date.now();
  assert.ok(Math.abs(new Date(horaWA('x')).getTime() - ahora) < 5000);
});

test('config: lee los secretos y WA_ECO solo con "1"', () => {
  const c = leerConfig(n => ({ WA_VERIFY_TOKEN: ' tok ', WA_APP_SECRET: 's', WA_ECO: '1', WA_GRAPH_VERSION: 'v1.0' })[n]);
  assert.deepEqual(c, { verifyToken: 'tok', appSecret: 's', token: '', version: 'v1.0', phoneNumberId: '', eco: true, catalogoUrl: '', supabaseUrl: '' });
  assert.equal(leerConfig(n => (n === 'WA_ECO' ? 'si' : undefined)).eco, false);
});

// ---------- Envío ----------
test('envío: arma el pedido a Meta y devuelve el id del mensaje', async () => {
  let visto;
  const pedir = async (url, init) => { visto = { url, init }; return new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT1' }] }), { status: 200 }); };
  const id = await enviarTexto({ token: 'TK', version: 'v99.0', phoneNumberId: E.NUMERO_BOT }, E.CLIENTE, 'Hola', pedir);
  assert.equal(id, 'wamid.OUT1');
  assert.equal(visto.url, `https://graph.facebook.com/v99.0/${E.NUMERO_BOT}/messages`);
  assert.equal(visto.init.headers.Authorization, 'Bearer TK');
  assert.deepEqual(JSON.parse(visto.init.body), armarTexto(E.CLIENTE, 'Hola'));
});

test('envío: avisa si falta configuración o si Meta rechaza', async () => {
  const ok = async () => new Response('{}');
  await assert.rejects(enviarTexto({ token: 'TK', version: '24', phoneNumberId: '1' }, 'x', 'y', ok), /vNN\.0/);
  await assert.rejects(enviarTexto({ token: '', version: 'v1.0', phoneNumberId: '1' }, 'x', 'y', ok), /WA_TOKEN/);
  await assert.rejects(enviarTexto({ token: 'TK', version: 'v1.0', phoneNumberId: '' }, 'x', 'y', ok), /phone_number_id/);
  const mal = async () => new Response(JSON.stringify({ error: { message: 'Recipient phone number not in allowed list' } }), { status: 400 });
  await assert.rejects(enviarTexto({ token: 'TK', version: 'v1.0', phoneNumberId: '1' }, 'x', 'y', mal), /400: Recipient phone number not in allowed list/);
});

// ---------- Pedido completo ----------
test('POST firmado: guarda y responde 200', async () => {
  const b = baseFalsa();
  const r = await manejar(post(E.texto()), cfg(), b);
  assert.equal(r.status, 200);
  assert.equal(b.llamadas.length, 1);
  assert.equal(b.llamadas[0].mensajes[0].wamid, 'wamid.T1');
});

test('POST con firma inválida: 401 y no guarda nada', async () => {
  const b = baseFalsa();
  const r = await manejar(post(E.texto(), firmar('otro cuerpo')), cfg(), b);
  assert.equal(r.status, 401);
  assert.equal(b.llamadas.length, 0);
});

test('POST sin secreto configurado: 500 (para notar el error de configuración)', async () => {
  const r = await manejar(post(E.texto()), cfg({ appSecret: '' }), baseFalsa());
  assert.equal(r.status, 500);
});

test('POST que no trae nada útil: 200 sin tocar la base', async () => {
  const b = baseFalsa();
  assert.equal((await manejar(post(E.otroCampo), cfg(), b)).status, 200);
  assert.equal(b.llamadas.length, 0);
  assert.equal((await manejar(post('no es json', firmar('no es json')), cfg(), b)).status, 400);
});

test('si la base falla: 500 para que Meta reintente', async () => {
  const r = await manejar(post(E.texto()), cfg(), { guardar: async () => { throw new Error('caída'); } });
  assert.equal(r.status, 500);
});

test('GET y otros métodos', async () => {
  const r = await manejar(new Request(`${URL_FN}?hub.mode=subscribe&hub.verify_token=tok-123&hub.challenge=42`), cfg(), baseFalsa());
  assert.equal(await r.text(), '42');
  assert.equal((await manejar(new Request(URL_FN, { method: 'PUT', body: 'x' }), cfg(), baseFalsa())).status, 405);
});

test('eco: contesta una sola vez aunque Meta repita el aviso, y guarda la respuesta', async () => {
  const b = baseFalsa();
  const enviados = [];
  const pedir = async (url, init) => { enviados.push(JSON.parse(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT' + enviados.length }] })); };
  const c = cfg({ eco: true, token: 'TK', version: 'v99.0' });
  await manejar(post(E.texto()), c, { ...b, pedir });
  await manejar(post(E.texto()), c, { ...b, pedir }); // el mismo aviso otra vez
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, E.CLIENTE);
  assert.equal(enviados[0].text.body, TEXTO_ECO);
  const salientes = b.llamadas.flatMap(l => l.mensajes).filter(m => m.direccion === 'saliente');
  assert.equal(salientes.length, 1);
  assert.equal(salientes[0].wamid, 'wamid.OUT1');
  assert.equal(salientes[0].numero_negocio, E.NUMERO_BOT);
});

test('eco: si Meta rechaza el envío, igual responde 200 (el mensaje ya quedó guardado)', async () => {
  const logs = [];
  const r = await manejar(post(E.texto()), cfg({ eco: true, token: 'TK', version: 'v99.0' }),
    { ...baseFalsa(), pedir: async () => new Response('{"error":{"message":"x"}}', { status: 400 }), log: (...a) => logs.push(a.join(' ')) });
  assert.equal(r.status, 200);
  assert.ok(logs.some(l => l.includes('no se pudo contestar')));
});

test('eco: no contesta estados ni con el eco apagado', async () => {
  let enviados = 0;
  const pedir = async () => { enviados++; return new Response('{"messages":[{"id":"x"}]}'); };
  await manejar(post(E.estados), cfg({ eco: true, token: 'TK', version: 'v99.0' }), { ...baseFalsa(), pedir });
  await manejar(post(E.texto('wamid.T2')), cfg({ token: 'TK', version: 'v99.0' }), { ...baseFalsa(), pedir });
  assert.equal(enviados, 0);
});

// ---------- Formato argentino (lista de destinatarios del número de prueba) ----------
test('variantes AR: 549 + 10 dígitos pasa a 54 + característica + 15 + número', () => {
  assert.deepEqual(variantesAR('5493534000000'), ['54353154000000', '54351534000000', '54353415000000']);
  assert.deepEqual(variantesAR('5491112345678'), ['54111152345678', '54111512345678', '54111215345678']);
  assert.deepEqual(variantesAR('16315551181'), []);
  assert.deepEqual(variantesAR('541112345678'), []);
});

test('eco: si Meta rechaza con 131030 reintenta con el formato del 15 y guarda la respuesta', async () => {
  const b = baseFalsa();
  const destinos = [];
  const pedir = async (url, init) => {
    const to = JSON.parse(init.body).to;
    destinos.push(to);
    if (to === '54353154000000') return new Response(JSON.stringify({ messages: [{ id: 'wamid.OK' }] }));
    return new Response(JSON.stringify({ error: { message: '(#131030) Recipient phone number not in allowed list' } }), { status: 400 });
  };
  const aviso = E.texto('wamid.AR1');
  aviso.entry[0].changes[0].value.messages[0].from = '5493534000000';
  const r = await manejar(post(aviso), cfg({ eco: true, token: 'TK', version: 'v99.0' }), { ...b, pedir });
  assert.equal(r.status, 200);
  assert.deepEqual(destinos, ['5493534000000', '54353154000000']);
  assert.ok(b.llamadas.flatMap(l => l.mensajes).some(m => m.direccion === 'saliente' && m.wamid === 'wamid.OK'));
});

test('eco: otros errores no reintentan', async () => {
  let n = 0;
  const pedir = async () => { n++; return new Response('{"error":{"message":"(#100) otro"}}', { status: 400 }); };
  const aviso = E.texto('wamid.AR2');
  aviso.entry[0].changes[0].value.messages[0].from = '5493534000000';
  await manejar(post(aviso), cfg({ eco: true, token: 'TK', version: 'v99.0' }), { ...baseFalsa(), pedir });
  assert.equal(n, 1);
});
