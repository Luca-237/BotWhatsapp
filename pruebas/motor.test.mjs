// Pruebas del motor de conversación: recorre el guion de personalizados con entradas armadas a mano,
// sin WhatsApp ni base. Al final, una prueba de punta a punta con la función y una base falsa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { avanzar, enHorario, armarFicha, armarMensaje, leerGuion, linkCatalogo, guionActual, olvidarGuion, manejar } from '../supabase/functions/whatsapp-webhook/index.ts';
const MD = fs.readFileSync(new URL('../GUION.md', import.meta.url), 'utf8');
const G = leerGuion(MD).guion;
const OPC = { para_quien: G.opciones['para quien'], ocasion: G.opciones.ocasion, productos: G.opciones.productos, extra: G.opciones['algo mas'], cantidad: G.opciones.cantidad, fecha: G.opciones.fecha, logo: G.opciones.logo };
import * as E from './ejemplos.mjs';

// Martes 02/12/2026 12:00 en Buenos Aires = 15:00 UTC; sábado 05/12 12:00; martes 20:00
const EN_HORARIO = new Date('2026-12-02T15:00:00Z');
const SABADO = new Date('2026-12-05T15:00:00Z');
const NOCHE = new Date('2026-12-02T23:00:00Z');

const txt = (texto) => ({ tipo: 'text', texto, opcion_id: null, media_id: null, media_tipo: null });
const opc = (id) => ({ tipo: 'interactive', texto: null, opcion_id: id, media_id: null, media_tipo: null });
const img = () => ({ tipo: 'image', texto: null, opcion_id: null, media_id: 'MEDIA-9', media_tipo: 'image/png' });
const audio = () => ({ tipo: 'audio', texto: null, opcion_id: null, media_id: 'MEDIA-A', media_tipo: 'audio/ogg' });
const nuevo = () => ({ paso: null, datos: {}, estado: 'bot' });

// Recorre una lista de entradas y devuelve el último resultado y todas las salidas
function recorrer(entradas, ahora = EN_HORARIO, chat = nuevo(), catalogo = '') {
  let r; const salidas = [];
  for (const e of entradas) {
    r = avanzar(chat, e, ahora, G, catalogo);
    salidas.push(...r.salidas);
    chat = { paso: r.paso, datos: r.datos, estado: r.estado };
  }
  return { r, chat, salidas };
}

const CAMINO = [
  txt('Hola, quiero info de productos personalizados con el logo de mi empresa'),
  txt('Martina'),
  opc('pq_empresa'),
  txt('Distribuidora Andina, bebidas'),
  txt('Rosario'),
  opc('oc_clientes'),
  opc('pr_termicos'),
  txt('También gorros'),
  opc('ca_200'),
  opc('fe_1_2'),
  opc('lo_ahora'),
  img(),
];

test('camino completo: junta todos los datos y pasa al equipo en horario', () => {
  const { r, chat, salidas } = recorrer(CAMINO);
  assert.equal(r.evento, 'derivado');
  assert.equal(chat.estado, 'humano');
  assert.equal(chat.paso, 'derivado');
  assert.deepEqual(
    [chat.datos.nombre, chat.datos.para, chat.datos.empresa, chat.datos.ciudad, chat.datos.ocasion, chat.datos.productos, chat.datos.productos_extra, chat.datos.cantidad, chat.datos.fecha, chat.datos.logo_media_id, chat.datos.origen],
    ['Martina', 'Para mi empresa', 'Distribuidora Andina, bebidas', 'Rosario', 'Regalo a clientes', 'Térmicos y botellas', 'También gorros', '51 a 200', 'En 1 o 2 meses', 'MEDIA-9', 'anuncio'],
  );
  assert.match(salidas[0].cuerpo, /Soy el asistente de Cindy Mayorista/);
  assert.match(salidas.at(-2).cuerpo, /Así trabajamos los personalizados/);
  assert.match(salidas.at(-1).cuerpo, /¡Listo, Martina! .*En breve te escribe/);
});

test('fuera de horario (noche y fin de semana) avisa el próximo día hábil', () => {
  for (const cuando of [NOCHE, SABADO]) {
    const { salidas } = recorrer(CAMINO, cuando);
    assert.match(salidas.at(-1).cuerpo, /fuera de horario.*próximo día hábil/);
  }
  assert.equal(enHorario(EN_HORARIO), true);
  assert.equal(enHorario(new Date('2026-12-02T11:59:00Z')), false); // 8:59
  assert.equal(enHorario(new Date('2026-12-02T12:00:00Z')), true);  // 9:00
  assert.equal(enHorario(new Date('2026-12-02T19:50:00Z')), true);  // 16:50
  assert.equal(enHorario(new Date('2026-12-02T19:51:00Z')), false); // 16:51
});

test('"Para revender" pasa a atención mayorista; "Para mí" cierra con la etiqueta particular', () => {
  let { r } = recorrer([txt('hola'), txt('Juan'), opc('pq_revender')]);
  assert.deepEqual([r.evento, r.estado], ['mayorista', 'humano']);
  ({ r } = recorrer([txt('hola'), txt('Juan'), opc('pq_mi')]));
  assert.deepEqual([r.evento, r.estado, r.datos.etiqueta], ['particular', 'cerrado', 'particular']);
  assert.match(r.salidas[0].cuerpo, /solo para empresas/);
});

test('acepta que el cliente escriba la opción en vez de tocarla (sin importar tildes ni mayúsculas)', () => {
  const { chat } = recorrer([txt('hola'), txt('Ana'), txt('para mi EMPRESA'), txt('ACME, ropa'), txt('Córdoba'), txt('fin de ano')]);
  assert.equal(chat.datos.para, 'Para mi empresa');
  assert.equal(chat.datos.ocasion, 'Fin de año');
});

test('"asesor" en cualquier paso pasa a una persona con lo que había', () => {
  const { r } = recorrer([txt('hola'), txt('Ana'), opc('pq_empresa'), txt('Quiero hablar con un asesor')]);
  assert.deepEqual([r.evento, r.estado], ['parcial', 'humano']);
  assert.match(r.salidas[0].cuerpo, /Te paso con una persona/);
});

test('no entiende dos veces seguidas: la primera repregunta, la segunda pasa a una persona', () => {
  let { r, chat } = recorrer([txt('hola'), txt('Ana'), audio()]);
  assert.equal(r.paso, 'para_quien');
  assert.equal(r.salidas[1].tipo, 'botones'); // vuelve a mostrar los botones
  r = avanzar(chat, txt('qué?'), EN_HORARIO, G);
  assert.deepEqual([r.evento, r.estado], ['parcial', 'humano']);
  // un audio en un paso de texto pide que lo escriba
  ({ r } = recorrer([txt('hola'), audio()]));
  assert.match(r.salidas[0].cuerpo, /¿Me lo escribís\?/);
});

test('un error y después una respuesta válida reinicia el contador', () => {
  const { chat } = recorrer([txt('hola'), txt('Ana'), audio(), opc('pq_empresa'), audio(), txt('ACME')]);
  assert.equal(chat.paso, 'ciudad');
  assert.equal(chat.estado, 'bot');
});

test('logo: después, no tengo, mandarlo sin avisar, o no mandarlo nunca', () => {
  const hasta = CAMINO.slice(0, 10);
  let { chat } = recorrer([...hasta, opc('lo_despues')]);
  assert.equal(chat.datos.logo, 'Lo manda después');
  ({ chat } = recorrer([...hasta, opc('lo_no')]));
  assert.equal(chat.datos.logo, 'No tiene logo');
  ({ chat } = recorrer([...hasta, img()])); // manda la imagen directo, sin tocar el botón
  assert.equal(chat.datos.logo_media_id, 'MEDIA-9');
  ({ chat } = recorrer([...hasta, opc('lo_ahora'), txt('ya va'), txt('uh')]));
  assert.deepEqual([chat.estado, chat.datos.logo], ['humano', 'Quedó en mandarlo']);
});

test('"No, sigamos" en productos extra no guarda nada extra', () => {
  const { chat } = recorrer([...CAMINO.slice(0, 7), opc('ex_no')]);
  assert.equal(chat.paso, 'cantidad');
  assert.equal(chat.datos.productos_extra, undefined);
});

test('catálogo: si hay link manda el PDF; si no, solo el texto', () => {
  const pasos = CAMINO.slice(0, 6);
  let { r } = recorrer(pasos, EN_HORARIO, nuevo(), 'https://ejemplo.com/catalogo.pdf');
  assert.deepEqual(r.salidas.map((s) => s.tipo), ['texto', 'documento', 'lista']);
  ({ r } = recorrer(pasos));
  assert.deepEqual(r.salidas.map((s) => s.tipo), ['texto', 'lista']);
});

test('con una persona a cargo el bot no contesta; un chat cerrado que vuelve arranca de cero', () => {
  let r = avanzar({ paso: 'derivado', datos: { nombre: 'Ana' }, estado: 'humano' }, txt('hola?'), EN_HORARIO, G);
  assert.equal(r.salidas.length, 0);
  r = avanzar({ paso: 'fin', datos: { nombre: 'Ana', etiqueta: 'particular' }, estado: 'cerrado' }, txt('hola de nuevo'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.estado, r.datos.nombre], ['nombre', 'bot', undefined]);
});

test('límites de WhatsApp: hasta 3 botones de 20 caracteres y listas de hasta 10 filas de 24', () => {
  for (const [clave, ops] of Object.entries(OPC)) {
    for (const o of ops) assert.ok(o.titulo.length <= 20 || ['ocasion', 'productos', 'cantidad'].includes(clave), `${clave}: ${o.titulo}`);
    for (const o of ops) assert.ok(o.titulo.length <= 24, o.titulo);
    assert.ok(ops.length <= 10);
  }
  for (const c of ['para_quien', 'extra', 'fecha', 'logo']) assert.ok(OPC[c].length <= 3, c);
  const b = armarMensaje('549', { tipo: 'botones', cuerpo: 'x', opciones: OPC.logo });
  assert.equal(b.interactive.action.buttons[0].reply.title, 'Lo mando ahora');
  const l = armarMensaje('549', { tipo: 'lista', cuerpo: 'x', boton: 'Ver opciones', opciones: OPC.cantidad });
  assert.equal(l.interactive.action.sections[0].rows.length, 5);
  const d = armarMensaje('549', { tipo: 'documento', link: 'https://x/c.pdf', nombre: 'c.pdf' });
  assert.equal(d.document.link, 'https://x/c.pdf');
});

test('ficha para el vendedor', () => {
  const { chat } = recorrer(CAMINO);
  const f = armarFicha(chat.datos, '5493534000001');
  assert.match(f, /Nombre: Martina · Tel: \+5493534000001/);
  assert.match(f, /Productos: Térmicos y botellas \+ También gorros/);
  assert.match(f, /Origen: Anuncio personalizados/);
});

// ---------- De punta a punta con la función ----------
const SECRETO = 's3';
const firmar = (c) => 'sha256=' + crypto.createHmac('sha256', SECRETO).update(c, 'utf8').digest('hex');
const post = (obj) => { const c = JSON.stringify(obj); return new Request('https://x/fn', { method: 'POST', headers: { 'x-hub-signature-256': firmar(c) }, body: c }); };

test('función + motor: guarda el estado del chat y manda botones de verdad', async () => {
  const chats = new Map(); const vistos = new Set(); const enviados = [];
  const deps = {
    guardar: async (ms) => ms.filter((m) => !vistos.has(m.wamid) && vistos.add(m.wamid)).map((m) => m.wamid),
    leerChat: async (t) => chats.get(t) ?? { paso: null, datos: {}, estado: 'bot' },
    guardarChat: async (t, c) => { chats.set(t, c); },
    pedir: async (url, init) => { enviados.push(JSON.parse(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.o' + enviados.length }] })); },
  };
  const c = { verifyToken: 't', appSecret: SECRETO, token: 'TK', version: 'v99.0', phoneNumberId: '', eco: false, catalogoUrl: '', supabaseUrl: '' };
  await manejar(post(E.texto('wamid.M1', 'hola')), c, deps);
  await manejar(post(E.texto('wamid.M2', 'Martina')), c, deps);
  await manejar(post(E.texto('wamid.M2', 'Martina')), c, deps); // Meta repite: no avanza dos veces
  assert.equal(chats.get(E.CLIENTE).paso, 'para_quien');
  assert.equal(chats.get(E.CLIENTE).datos.nombre, 'Martina');
  assert.equal(enviados.length, 2);
  assert.equal(enviados[1].type, 'interactive');
  assert.equal(enviados[1].interactive.action.buttons.length, 3);
});

// ---------- Guion en GUION.md ----------
test('GUION.md del proyecto está completo y sin errores', () => {
  const r = leerGuion(MD);
  assert.deepEqual(r.errores, []);
  assert.equal(G.horario.texto, '9:00 a 16:50');
  assert.ok(G.palabrasAsesor.includes('asesor'));
});

test('detecta errores al editar: opciones de más, títulos largos, secciones borradas', () => {
  let r = leerGuion(MD.replace('- Sin fecha fija', '- Sin fecha fija\n- Ya mismo'));
  assert.match(r.errores.join(), /"fecha" tiene que tener 3 opciones/);
  r = leerGuion(MD.replace('- Lo mando ahora', '- Lo mando ahora mismo por acá'));
  assert.match(r.errores.join(), /más de 20 caracteres/);
  r = leerGuion(MD.replace('## Ciudad', '## Localidad'));
  assert.match(r.errores.join(), /Falta la sección "## ciudad"/);
  r = leerGuion(MD.replace('Horario de atención: 09:00 a 16:50', 'Horario de atención: a la mañana'));
  assert.match(r.errores.join(), /Horario de atención/);
  assert.equal(r.guion, null);
});

test('un cambio de texto en el guion cambia lo que dice el bot (y {nombre} vacío no deja la coma)', () => {
  const g = leerGuion(MD.replace('¿Cómo se llama la empresa y a qué se dedica?', '¿Cuál es tu empresa, {nombre}?').replace('- Para mi empresa', '- Es para mi empresa')).guion;
  let r = avanzar(nuevo(), txt('hola'), EN_HORARIO, g);
  r = avanzar(r, txt('Ana'), EN_HORARIO, g);
  assert.equal(r.salidas[0].opciones[0].titulo, 'Es para mi empresa');
  r = avanzar(r, txt('es para mi empresa'), EN_HORARIO, g);
  assert.equal(r.salidas[0].cuerpo, '¿Cuál es tu empresa, Ana?');
  // asesor antes de decir el nombre: "¡Dale, {nombre}!" queda "¡Dale!"
  r = avanzar(avanzar(nuevo(), txt('hola'), EN_HORARIO, G), txt('quiero un asesor'), EN_HORARIO, G);
  assert.match(r.salidas[0].cuerpo, /^¡Dale! Te paso/);
});

test('catálogo: nombre de archivo → Storage público; link completo; vacío; y el secreto lo pisa', () => {
  assert.equal(linkCatalogo(G, 'https://abc.supabase.co'), 'https://abc.supabase.co/storage/v1/object/public/bot/catalogo.pdf');
  assert.equal(linkCatalogo({ ...G, catalogo: 'https://x.com/c.pdf' }, 'https://abc.supabase.co'), 'https://x.com/c.pdf');
  assert.equal(linkCatalogo({ ...G, catalogo: '' }, 'https://abc.supabase.co'), '');
  assert.equal(linkCatalogo(G, 'https://abc.supabase.co', 'https://otro/c.pdf'), 'https://otro/c.pdf');
});

test('guion en uso: el publicado si está bien; la copia interna si falta o tiene errores', async () => {
  const logs = [];
  olvidarGuion();
  let g = await guionActual(async () => MD.replace('¿De qué ciudad nos escribís?', '¿Desde qué ciudad?'), (...a) => logs.push(a.join(' ')), 1);
  assert.equal(g.textos.ciudad, '¿Desde qué ciudad?');
  olvidarGuion();
  g = await guionActual(async () => '# roto', (...a) => logs.push(a.join(' ')), 2);
  assert.equal(g.textos.ciudad, '¿De qué ciudad nos escribís?');
  assert.ok(logs.some((l) => l.includes('tiene errores')));
  olvidarGuion();
  g = await guionActual(async () => { throw new Error('sin red'); }, (...a) => logs.push(a.join(' ')), 3);
  assert.equal(g.textos.ciudad, '¿De qué ciudad nos escribís?');
  olvidarGuion();
});
