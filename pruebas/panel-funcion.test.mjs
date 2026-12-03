// Pruebas de la función "panel" (responder desde la bandeja y traer archivos), sin Meta ni base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manejarPanel, tipoAdjunto } from '../supabase/functions/panel/index.ts';

const AHORA = Date.parse('2026-12-03T15:00:00Z');
const ANA = { id: 'u-ana', rol: 'vendedor', activo: true, nombre: 'Ana' };
const SUP = { id: 'u-sup', rol: 'supervisor', activo: true, nombre: 'Sole' };
const TEL = '5493534111111';

function deps({ yo = ANA, chat = {}, respuestaMeta } = {}) {
  const guardados = []; const pedidos = [];
  const c = { telefono: TEL, estado: 'humano', asignado_a: 'u-ana', ultimo_entrante_en: new Date(AHORA - 3600e3).toISOString(), ...chat };
  return {
    guardados, pedidos,
    d: {
      cfg: { token: 'TK', version: 'v99.0', phoneNumberId: '111' },
      vendedor: async (jwt) => (jwt === 'ok' ? yo : null),
      chat: async (t) => (t === TEL ? c : null),
      numeroNegocio: async () => '222',
      guardarSaliente: async (f) => { guardados.push(f); },
      ahora: () => AHORA,
      pedir: async (url, init) => {
        pedidos.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null) });
        if (respuestaMeta) return respuestaMeta(url, init);
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.V1' }] }));
      },
    },
  };
}
const req = (body, jwt = 'ok') => new Request('https://x/panel', { method: 'POST', headers: jwt ? { Authorization: 'Bearer ' + jwt } : {}, body: JSON.stringify(body) });

test('enviar: quien tomó la charla responde, se manda desde el número del bot y queda guardado con el autor', async () => {
  const { d, guardados, pedidos } = deps();
  const r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: '  Hola, te paso la propuesta  ' }), d);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, wamid: 'wamid.V1' });
  assert.equal(pedidos[0].url, 'https://graph.facebook.com/v99.0/222/messages');
  assert.equal(pedidos[0].body.text.body, 'Hola, te paso la propuesta');
  assert.equal(guardados[0].autor, 'u-ana');
  assert.equal(guardados[0].direccion, 'saliente');
});

test('enviar: sin sesión, sesión inválida, vendedor de baja', async () => {
  assert.equal((await manejarPanel(req({ accion: 'enviar' }, ''), deps().d)).status, 401);
  assert.equal((await manejarPanel(req({ accion: 'enviar' }, 'mal'), deps().d)).status, 401);
  assert.equal((await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'x' }), deps({ yo: { ...ANA, activo: false } }).d)).status, 403);
});

test('enviar: hay que tomarla primero (un supervisor puede igual)', async () => {
  let r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'x' }), deps({ chat: { asignado_a: 'u-otro' } }).d);
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /tomá la charla/);
  r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'x' }), deps({ yo: SUP, chat: { asignado_a: 'u-otro' } }).d);
  assert.equal(r.status, 200);
});

test('enviar: no con el bot a cargo, no pasadas las 24 h, no vacío', async () => {
  let r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'x' }), deps({ chat: { estado: 'bot' } }).d);
  assert.equal(r.status, 409);
  r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'x' }), deps({ chat: { ultimo_entrante_en: new Date(AHORA - 25 * 3600e3).toISOString() } }).d);
  assert.match((await r.json()).error, /24 h/);
  r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: '   ' }), deps().d);
  assert.equal(r.status, 400);
});

test('enviar: si Meta rechaza el formato 549 en el número de prueba, reintenta con el 15', async () => {
  const { d, pedidos } = deps({ respuestaMeta: (url, init) => {
    const to = JSON.parse(init.body).to;
    return to === '54353154111111' ? new Response(JSON.stringify({ messages: [{ id: 'wamid.OK' }] }))
      : new Response(JSON.stringify({ error: { message: '(#131030) Recipient phone number not in allowed list' } }), { status: 400 });
  } });
  const r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'hola' }), d);
  assert.equal((await r.json()).wamid, 'wamid.OK');
  assert.deepEqual(pedidos.map((p) => p.body.to), [TEL, '54353154111111']);
});

test('enviar: un error de Meta llega al vendedor', async () => {
  const { d, guardados } = deps({ respuestaMeta: () => new Response(JSON.stringify({ error: { message: 'Re-engagement message' } }), { status: 400 }) });
  const r = await manejarPanel(req({ accion: 'enviar', telefono: TEL, texto: 'hola' }), d);
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /Re-engagement/);
  assert.equal(guardados.length, 0);
});

test('archivo: pide la dirección a Meta y devuelve el archivo con su tipo', async () => {
  const { d, pedidos } = deps({ respuestaMeta: (url) => url.includes('/v99.0/123456')
    ? new Response(JSON.stringify({ url: 'https://lookaside.fb/abc', mime_type: 'image/png' }))
    : new Response('PNGDATA') });
  const r = await manejarPanel(req({ accion: 'archivo', media_id: '123456' }), d);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'image/png');
  assert.equal(await r.text(), 'PNGDATA');
  assert.equal(pedidos[1].url, 'https://lookaside.fb/abc');
  assert.equal((await manejarPanel(req({ accion: 'archivo', media_id: '../x' }), deps().d)).status, 400);
});

test('CORS y método', async () => {
  const r = await manejarPanel(new Request('https://x/panel', { method: 'OPTIONS' }), deps().d);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await manejarPanel(new Request('https://x/panel'), deps().d)).status, 405);
});

// ---------- Adjuntos ----------
const reqArchivo = (campos, archivo, jwt = 'ok') => {
  const fd = new FormData();
  fd.append('accion', 'adjunto');
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  if (archivo) fd.append('archivo', archivo);
  return new Request('https://x/panel', { method: 'POST', headers: { Authorization: 'Bearer ' + jwt }, body: fd });
};
const metaMedia = (url) => url.endsWith('/media')
  ? new Response(JSON.stringify({ id: '987654' }))
  : new Response(JSON.stringify({ messages: [{ id: 'wamid.A1' }] }));

test('tipoAdjunto: qué acepta WhatsApp y cómo lo manda', () => {
  assert.deepEqual(tipoAdjunto('image/jpeg'), { tipo: 'image', max: 5 * 1024 * 1024 });
  assert.equal(tipoAdjunto('application/pdf').tipo, 'document');
  assert.equal(tipoAdjunto('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').tipo, 'document');
  assert.equal(tipoAdjunto('video/mp4').tipo, 'video');
  assert.equal(tipoAdjunto('audio/ogg; codecs=opus').tipo, 'audio');
  assert.equal(tipoAdjunto('image/webp', 'logo.webp').tipo, 'document');
  assert.equal(tipoAdjunto('application/x-msdownload', 'virus.exe'), null);
});

test('adjunto: una imagen se sube a Meta, se manda con su pie y queda guardada', async () => {
  const { d, guardados, pedidos } = deps({ respuestaMeta: metaMedia });
  const img = new File([new Uint8Array([1, 2, 3])], 'propuesta.png', { type: 'image/png' });
  const r = await manejarPanel(reqArchivo({ telefono: TEL, texto: 'Así quedaría' }, img), d);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, wamid: 'wamid.A1', media_id: '987654', tipo: 'image', voz: false });
  assert.equal(pedidos[0].url, 'https://graph.facebook.com/v99.0/222/media');
  assert.ok(pedidos[0].body instanceof FormData);
  assert.equal(pedidos[0].body.get('type'), 'image/png');
  assert.equal(pedidos[1].body.type, 'image');
  assert.deepEqual(pedidos[1].body.image, { id: '987654', caption: 'Así quedaría' });
  assert.equal(guardados[0].tipo, 'image');
  assert.equal(guardados[0].media_id, '987654');
  assert.equal(guardados[0].autor, 'u-ana');
  assert.equal(guardados[0].texto, 'Así quedaría');
});

test('adjunto: un PDF va como documento con su nombre', async () => {
  const { d, guardados, pedidos } = deps({ respuestaMeta: metaMedia });
  const pdf = new File(['%PDF-1.4'], 'presupuesto.pdf', { type: 'application/pdf' });
  const r = await manejarPanel(reqArchivo({ telefono: TEL }, pdf), d);
  assert.equal(r.status, 200);
  assert.deepEqual(pedidos[1].body.document, { id: '987654', filename: 'presupuesto.pdf' });
  assert.equal(guardados[0].texto, 'presupuesto.pdf');
});

test('adjunto: tipo no aceptado, muy grande, sin archivo o sin tomar la charla', async () => {
  let r = await manejarPanel(reqArchivo({ telefono: TEL }, new File(['x'], 'a.exe', { type: 'application/x-msdownload' })), deps().d);
  assert.equal(r.status, 415);
  r = await manejarPanel(reqArchivo({ telefono: TEL }, new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'g.jpg', { type: 'image/jpeg' })), deps().d);
  assert.equal(r.status, 413);
  r = await manejarPanel(reqArchivo({ telefono: TEL }, null), deps().d);
  assert.equal(r.status, 400);
  const { d, pedidos } = deps({ chat: { asignado_a: 'u-otro' } });
  r = await manejarPanel(reqArchivo({ telefono: TEL }, new File(['x'], 'a.png', { type: 'image/png' })), d);
  assert.equal(r.status, 403);
  assert.equal(pedidos.length, 0);
});

test('adjunto: si Meta no acepta el archivo no se manda nada', async () => {
  const { d, guardados, pedidos } = deps({ respuestaMeta: () => new Response(JSON.stringify({ error: { message: 'Param file must be a file' } }), { status: 400 }) });
  const r = await manejarPanel(reqArchivo({ telefono: TEL }, new File(['x'], 'a.png', { type: 'image/png' })), d);
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /no aceptó el archivo/);
  assert.equal(pedidos.length, 1);
  assert.equal(guardados.length, 0);
});

test('nota de voz: se manda como audio con "voice": true, sin pie, y queda guardada como nota de voz', async () => {
  const { d, guardados, pedidos } = deps({ respuestaMeta: metaMedia });
  const ogg = new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53])], 'nota-de-voz.ogg', { type: 'audio/ogg; codecs=opus' });
  const r = await manejarPanel(reqArchivo({ telefono: TEL, texto: 'esto no va', voz: '1' }, ogg), d);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).voz, true);
  assert.equal(pedidos[0].body.get('type'), 'audio/ogg');
  assert.equal(pedidos[1].body.type, 'audio');
  assert.deepEqual(pedidos[1].body.audio, { id: '987654', voice: true });
  assert.equal(guardados[0].tipo, 'audio');
  assert.equal(guardados[0].texto, 'Nota de voz');
  assert.equal(guardados[0].media_tipo, 'audio/ogg; codecs=opus');
});

test('nota de voz: si no es Ogg/Opus se rechaza; un audio común va sin "voice"', async () => {
  const { d, pedidos } = deps({ respuestaMeta: metaMedia });
  const m4a = new File([new Uint8Array([1, 2])], 'audio.m4a', { type: 'audio/mp4' });
  let r = await manejarPanel(reqArchivo({ telefono: TEL, voz: '1' }, m4a), d);
  assert.equal(r.status, 400);
  assert.equal(pedidos.length, 0);
  r = await manejarPanel(reqArchivo({ telefono: TEL }, m4a), d);
  assert.equal(r.status, 200);
  assert.deepEqual(pedidos[1].body.audio, { id: '987654' });
});
