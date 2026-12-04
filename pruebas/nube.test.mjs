// Pruebas de Cloudinary (fotos y videos guardados y comprimidos), sin Cloudinary, Meta ni base reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { manejarPanel, firmaNube, planVideo, planFoto, leerNube, bajarDeNube, mp4Completo } from '../supabase/functions/panel/index.ts';
import { manejar } from '../supabase/functions/whatsapp-webhook/index.ts';
import * as E from './ejemplos.mjs';

const AHORA = Date.parse('2026-12-04T15:00:00Z');
const TEL = '5493534111111';
const ANA = { id: 'u-ana', rol: 'vendedor', activo: true, nombre: 'Ana' };
const NUBE = { cloud: 'cindy-demo', key: '123456', secret: 'abcd', carpeta: 'bandeja-whatsapp' };
const ID = 'bandeja-whatsapp/salientes/' + 'a'.repeat(32);

function deps({ nube = NUBE, chat = {}, cloudinary, mensaje = null } = {}) {
  const guardados = [], pedidos = [], medios = [];
  const c = { telefono: TEL, estado: 'humano', asignado_a: 'u-ana', ultimo_entrante_en: new Date(AHORA - 3600e3).toISOString(), ...chat };
  return {
    guardados, pedidos, medios,
    d: {
      cfg: { token: 'TK', version: 'v99.0', phoneNumberId: '111' }, nube,
      vendedor: async (jwt) => (jwt === 'ok' ? ANA : null),
      chat: async (t) => (t === TEL ? c : null),
      numeroNegocio: async () => '222',
      guardarSaliente: async (f) => { guardados.push(f); },
      mensaje: async (w) => (mensaje && mensaje.wamid === w ? mensaje : null),
      guardarMedio: async (w, campos) => { medios.push({ w, ...campos }); },
      ahora: () => AHORA,
      esperar: async () => {},
      pedir: async (url, init) => {
        pedidos.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null) });
        if (url.startsWith('https://res.cloudinary.com/')) return cloudinary ? cloudinary(url) : new Response(mp4(), { status: 200 });
        if (url.startsWith('https://api.cloudinary.com/')) return new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/cindy-demo/image/upload/v1/' + init.body.get('public_id') + '.jpg', public_id: init.body.get('public_id') }));
        if (url.endsWith('/media')) return new Response(JSON.stringify({ id: '987654' }));
        if (url.includes('/v99.0/55')) return new Response(JSON.stringify({ url: 'https://lookaside.meta/archivo', mime_type: 'image/jpeg' }));
        if (url === 'https://lookaside.meta/archivo') return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } });
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.N1' }] }));
      },
    },
  };
}
// MP4 mínimo: cajas de primer nivel (ftyp, moov, mdat) o en pedazos (moof) como lo manda Cloudinary mientras comprime
function caja(tipo, n = 0) { const b = new Uint8Array(8 + n); new DataView(b.buffer).setUint32(0, 8 + n); b.set([...tipo].map((c) => c.charCodeAt(0)), 4); return b; }
function mp4(datos = 2000, enPedazos = false) {
  const partes = enPedazos ? [caja('ftyp', 8), caja('moov', 20), caja('moof', 10), caja('mdat', datos)] : [caja('ftyp', 8), caja('moov', 20), caja('mdat', datos)];
  const t = new Uint8Array(partes.reduce((a, p) => a + p.length, 0)); let i = 0; for (const p of partes) { t.set(p, i); i += p.length; } return t;
}
const req = (body) => new Request('https://x/panel', { method: 'POST', headers: { Authorization: 'Bearer ok' }, body: JSON.stringify(body) });

test('firma de Cloudinary: coincide con el ejemplo de su documentación', async () => {
  // https://cloudinary.com/documentation/authentication_signatures: timestamp=1315060510 + secret abcd
  assert.equal(await firmaNube({ timestamp: 1315060510 }, 'abcd'), 'a21ad0f63beb4de2e5575204b79ab90bffb02c10');
  // Los parámetros van ordenados y los vacíos no cuentan
  const a = await firmaNube({ timestamp: 5, public_id: 'x', vacio: '' }, 's');
  assert.equal(a, crypto.createHash('sha1').update('public_id=x&timestamp=5s').digest('hex'));
});

test('secretos: sin los tres datos de Cloudinary queda apagado; la carpeta tiene valor por defecto', () => {
  assert.equal(leerNube(() => ''), null);
  const env = { CLOUDINARY_CLOUD_NAME: ' c ', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' };
  assert.deepEqual(leerNube((n) => env[n]), { cloud: 'c', key: 'k', secret: 's', carpeta: 'bandeja-whatsapp' });
});

test('plan de video: el bitrate se ajusta para entrar en 16 MB y la resolución baja si hace falta', () => {
  const corto = planVideo(30);
  // Liviano como WhatsApp: 480p y 1000 kbps, un video de 30 s queda en unos 4 MB
  assert.equal(corto.kbps, 1000);
  assert.match(corto.transf, /^vc_h264:baseline:3.1,ac_aac,br_1000k,c_limit,w_848,h_848$/);
  assert.ok((corto.kbps + 160) * 1000 / 8 * 30 < 4.5 * 1024 * 1024);
  const largo = planVideo(240);
  assert.ok(largo.kbps < 900 && largo.kbps >= 250);
  assert.match(largo.transf, /w_640/);
  // Lo que entra: (video + audio) * duración < 16 MB
  for (const seg of [10, 60, 120, 300, 480]) {
    const p = planVideo(seg);
    if ('error' in p) continue;
    assert.ok((p.kbps + 160) * 1000 / 8 * seg < 16 * 1024 * 1024, 'se pasa de 16 MB con ' + seg + ' s');
  }
  assert.ok('error' in planVideo(0));
  assert.ok('error' in planVideo(11 * 60));
  assert.equal(planFoto().mime, 'image/jpeg');
});

test('bajar de Cloudinary: si todavía procesa (423) espera y reintenta', async () => {
  let n = 0;
  const b = await bajarDeNube('https://res.cloudinary.com/x', async () => (++n < 3 ? new Response('', { status: 423 }) : new Response(new Uint8Array(5))), async () => {});
  assert.equal(n, 3);
  assert.equal(b.size, 5);
  await assert.rejects(bajarDeNube('u', async () => new Response('', { status: 400, headers: { 'x-cld-error': 'formato raro' } }), async () => {}), /formato raro/);
});

test('MP4: solo se manda terminado (sin pedazos y con el índice antes de los datos)', async () => {
  assert.equal(mp4Completo(mp4()), true);
  assert.equal(mp4Completo(mp4(2000, true)), false, 'en pedazos (moof) mientras Cloudinary comprime');
  const alReves = new Uint8Array([...caja('ftyp', 8), ...caja('mdat', 50), ...caja('moov', 20)]);
  assert.equal(mp4Completo(alReves), false, 'moov después de mdat');
  assert.equal(mp4Completo(new Uint8Array(100)), false);
  // bajarDeNube: reintenta hasta que llega terminado
  let n = 0;
  const b = await bajarDeNube('u', async () => new Response(++n < 3 ? mp4(10, true) : mp4(10)), async () => {}, 5, mp4Completo);
  assert.equal(n, 3);
  assert.equal(mp4Completo(new Uint8Array(await b.arrayBuffer())), true);
});

test('adjunto_nube: si el video sigue comprimiéndose responde pendiente y no manda nada a Meta', async () => {
  const { d, pedidos, guardados } = deps({ cloudinary: () => new Response(mp4(100, true)) });
  const r = await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: ID, recurso: 'video', segundos: 60 }), d);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { pendiente: true });
  assert.equal(pedidos.some((p) => p.url.endsWith('/media')), false);
  assert.equal(guardados.length, 0);
});

test('estado y firma: solo con Cloudinary configurado y si la charla es de quien pide', async () => {
  assert.deepEqual(await (await manejarPanel(req({ accion: 'nube_estado' }), deps().d)).json(), { activo: true });
  assert.deepEqual(await (await manejarPanel(req({ accion: 'nube_estado' }), deps({ nube: null }).d)).json(), { activo: false });
  const r = await manejarPanel(req({ accion: 'firma', telefono: TEL, recurso: 'video' }), deps().d);
  const j = await r.json();
  assert.equal(j.url, 'https://api.cloudinary.com/v1_1/cindy-demo/video/upload');
  assert.match(j.public_id, /^bandeja-whatsapp\/salientes\/[a-f0-9]{32}$/);
  assert.equal(j.signature, await firmaNube({ public_id: j.public_id, timestamp: j.timestamp }, 'abcd'));
  assert.equal(j.api_key, '123456');
  assert.equal(JSON.stringify(j).includes('abcd'), false, 'el secreto nunca sale de la función');
  assert.equal((await manejarPanel(req({ accion: 'firma', telefono: TEL, recurso: 'video' }), deps({ chat: { asignado_a: 'u-otro' } }).d)).status, 403);
  assert.equal((await manejarPanel(req({ accion: 'firma', telefono: TEL, recurso: 'raw' }), deps().d)).status, 400);
  assert.equal((await manejarPanel(req({ accion: 'firma', telefono: TEL, recurso: 'image' }), deps({ nube: null }).d)).status, 503);
});

test('adjunto_nube: el video se pide comprimido a Cloudinary, se sube a Meta, se manda y queda guardado con su dirección', async () => {
  const { d, pedidos, guardados } = deps();
  const r = await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: ID, recurso: 'video', segundos: 42.3, texto: 'Así queda', nombre: 'IMG_1234.MOV' }), d);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(pedidos[0].url, 'https://res.cloudinary.com/cindy-demo/video/upload/vc_h264:baseline:3.1,ac_aac,br_1000k,c_limit,w_848,h_848/' + ID + '.mp4');
  assert.equal(pedidos[1].url, 'https://graph.facebook.com/v99.0/222/media');
  assert.equal(pedidos[1].body.get('type'), 'video/mp4');
  assert.equal(pedidos[1].body.get('file').name, 'IMG_1234.mp4');
  assert.deepEqual(pedidos[2].body.video, { id: '987654', caption: 'Así queda' });
  assert.equal(j.media_url, pedidos[0].url);
  assert.equal(guardados[0].media_url, pedidos[0].url);
  assert.equal(guardados[0].media_nube, ID);
  assert.equal(guardados[0].media_recurso, 'video');
  assert.equal(guardados[0].tipo, 'video');
});

test('adjunto_nube: la foto va como JPG de hasta 2048 px; ids ajenos, videos sin duración o muy pesados se rechazan', async () => {
  const { d, pedidos } = deps();
  const r = await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: ID, recurso: 'image', nombre: 'foto.heic' }), d);
  assert.equal(r.status, 200);
  assert.equal(pedidos[0].url, 'https://res.cloudinary.com/cindy-demo/image/upload/f_jpg,q_auto:good,c_limit,w_2048,h_2048/' + ID + '.jpg');
  assert.deepEqual(pedidos[2].body.image, { id: '987654' });
  assert.equal((await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: 'otra-carpeta/x', recurso: 'image' }), deps().d)).status, 400);
  assert.equal((await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: ID, recurso: 'video' }), deps().d)).status, 400);
  const pesado = deps({ cloudinary: () => new Response(mp4(17 * 1024 * 1024)) });
  assert.equal((await manejarPanel(req({ accion: 'adjunto_nube', telefono: TEL, public_id: ID, recurso: 'video', segundos: 20 }), pesado.d)).status, 413);
  assert.equal(pesado.pedidos.some((p) => p.url.endsWith('/media')), false, 'no se sube a Meta');
});

test('guardar_nube: la foto del cliente se baja de Meta, se guarda en Cloudinary y se anota en el mensaje', async () => {
  const msj = { wamid: 'wamid.I1', tipo: 'image', media_id: '55', media_tipo: 'image/jpeg', media_url: null };
  const { d, pedidos, medios } = deps({ mensaje: msj });
  const r = await manejarPanel(req({ accion: 'guardar_nube', wamid: 'wamid.I1' }), d);
  assert.equal(r.status, 200);
  const j = await r.json();
  const subida = pedidos.find((p) => p.url === 'https://api.cloudinary.com/v1_1/cindy-demo/image/upload');
  assert.ok(subida);
  assert.match(subida.body.get('public_id'), /^bandeja-whatsapp\/entrantes\/[a-f0-9]{32}$/);
  assert.equal(subida.body.get('signature'), await firmaNube({ public_id: subida.body.get('public_id'), timestamp: subida.body.get('timestamp') }, 'abcd'));
  assert.equal(medios[0].w, 'wamid.I1');
  assert.equal(medios[0].media_url, j.media_url);
  assert.equal(medios[0].media_recurso, 'image');
  // Si ya estaba guardada, no se vuelve a subir
  const ya = deps({ mensaje: { ...msj, media_url: 'https://res.cloudinary.com/x/y.jpg' } });
  assert.deepEqual(await (await manejarPanel(req({ accion: 'guardar_nube', wamid: 'wamid.I1' }), ya.d)).json(), { media_url: 'https://res.cloudinary.com/x/y.jpg' });
  assert.equal(ya.pedidos.length, 0);
  assert.equal((await manejarPanel(req({ accion: 'guardar_nube', wamid: 'wamid.I1' }), deps({ mensaje: { ...msj, tipo: 'document' } }).d)).status, 400);
});

test('webhook: las fotos nuevas de los clientes se mandan a guardar en Cloudinary; los textos y los repetidos no', async () => {
  const SECRETO = 'secreto-de-prueba';
  const post = (obj) => { const c = JSON.stringify(obj); return new Request('https://x/whatsapp-webhook', { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', SECRETO).update(c, 'utf8').digest('hex') }, body: c }); };
  const cfg = { verifyToken: 't', appSecret: SECRETO, token: '', version: '', phoneNumberId: '', eco: false, catalogoUrl: '', supabaseUrl: '' };
  const vistos = new Set(), copiados = [];
  const deps = {
    guardar: async (ms) => ms.filter((m) => !vistos.has(m.wamid) && vistos.add(m.wamid)).map((m) => m.wamid),
    copiarMedio: (m) => copiados.push(m.wamid),
  };
  await manejar(post(E.imagen), cfg, deps);
  await manejar(post(E.imagen), cfg, deps);          // Meta repite el aviso
  await manejar(post(E.texto()), cfg, deps);
  assert.equal(copiados.length, 1);
});
