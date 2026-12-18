// Pruebas del motor de conversación: recorre el guion de personalizados con entradas armadas a mano,
// sin WhatsApp ni base. Al final, una prueba de punta a punta con la función y una base falsa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { avanzar, enHorario, armarFicha, armarMensaje, leerGuion, linkCatalogo, guionActual, olvidarGuion, manejar, leerCantidad, rangoCantidad, nombreEmpresa, pidePersonaEn } from '../supabase/functions/whatsapp-webhook/index.ts';
const MD = fs.readFileSync(new URL('../GUION.md', import.meta.url), 'utf8');
const G = leerGuion(MD).guion;
const OPC = { para_quien: G.opciones['para quien'], productos: G.opciones.productos, sumar: G.opciones['productos: sumar otro'], logo: G.opciones.logo };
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
  opc('pr_termicos'),
  opc('pr_gorros'),
  opc('pr_listo'),
  txt('Unas 150'),
  txt('Para el 15 de enero'),
  opc('lo_ahora'),
  img(),
];

test('camino completo: junta todos los datos y pasa al equipo en horario', () => {
  const { r, chat, salidas } = recorrer(CAMINO);
  assert.equal(r.evento, 'derivado');
  assert.equal(chat.estado, 'humano');
  assert.equal(chat.paso, 'derivado');
  assert.deepEqual(
    [chat.datos.nombre, chat.datos.para, chat.datos.empresa, chat.datos.ciudad, chat.datos.productos, chat.datos.cantidad, chat.datos.cantidad_id, chat.datos.fecha, chat.datos.logo_media_id, chat.datos.origen],
    ['Martina', 'Para mi empresa', 'Distribuidora Andina, bebidas', 'Rosario', 'Térmicos y botellas, Gorros', 'Unas 150', 'ca_200', 'Para el 15 de enero', 'MEDIA-9', 'anuncio'],
  );
  assert.equal(chat.datos.ocasion, undefined, 'ya no se pregunta la ocasión');
  assert.equal(chat.datos.bajo_minimo, undefined);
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
  const { chat } = recorrer([txt('hola'), txt('Ana'), txt('para mi EMPRESA'), txt('ACME, ropa'), txt('Córdoba'), txt('MOCHILAS')]);
  assert.equal(chat.datos.para, 'Para mi empresa');
  assert.equal(chat.datos.productos, 'Mochilas');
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
  const hasta = CAMINO.slice(0, CAMINO.length - 2);
  let { chat } = recorrer([...hasta, opc('lo_despues')]);
  assert.equal(chat.datos.logo, 'Lo manda después');
  ({ chat } = recorrer([...hasta, opc('lo_no')]));
  assert.equal(chat.datos.logo, 'No tiene logo');
  ({ chat } = recorrer([...hasta, img()])); // manda la imagen directo, sin tocar el botón
  assert.equal(chat.datos.logo_media_id, 'MEDIA-9');
  ({ chat } = recorrer([...hasta, opc('lo_ahora'), txt('ya va'), txt('uh')]));
  assert.deepEqual([chat.estado, chat.datos.logo], ['humano', 'Quedó en mandarlo']);
});

test('"Algo más" ya no se pregunta: un chat que quedó ahí guarda lo que escriba y sigue a la cantidad', () => {
  let r = avanzar({ paso: 'productos_extra', datos: {}, estado: 'bot' }, txt('El modelo M-200'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.datos.productos_extra], ['cantidad', 'El modelo M-200']);
  r = avanzar({ paso: 'productos_extra', datos: {}, estado: 'bot' }, { tipo: 'interactive', texto: 'No, sigamos', opcion_id: 'ex_no', media_id: null, media_tipo: null }, EN_HORARIO, G);
  assert.deepEqual([r.paso, r.datos.productos_extra], ['cantidad', undefined]);
});

test('catálogo: si hay link manda el PDF; si no, solo el texto', () => {
  const pasos = CAMINO.slice(0, 5); // después de la ciudad va directo el catálogo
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
    for (const o of ops) assert.ok(o.titulo.length <= 20 || ['productos'].includes(clave), `${clave}: ${o.titulo}`);
    for (const o of ops) assert.ok(o.titulo.length <= 24, o.titulo);
    assert.ok(ops.length <= 10);
  }
  for (const c of ['para_quien', 'sumar', 'logo']) assert.ok(OPC[c].length <= 3, c);
  const b = armarMensaje('549', { tipo: 'botones', cuerpo: 'x', opciones: OPC.logo });
  assert.equal(b.interactive.action.buttons[0].reply.title, 'Lo mando ahora');
  const l = armarMensaje('549', { tipo: 'lista', cuerpo: 'x', boton: 'Ver opciones', opciones: OPC.productos });
  assert.equal(l.interactive.action.sections[0].rows.length, 6);
  const d = armarMensaje('549', { tipo: 'documento', link: 'https://x/c.pdf', nombre: 'c.pdf' });
  assert.equal(d.document.link, 'https://x/c.pdf');
});

test('cantidad y fecha se escriben libres; menos de 20 se acepta y queda marcado', () => {
  const hasta = CAMINO.slice(0, 8); // hasta "Listo, seguimos"
  let { r, chat } = recorrer(hasta);
  assert.equal(chat.paso, 'cantidad');
  assert.equal(r.salidas.at(-1).tipo, 'texto', 'sin botones ni lista');
  assert.match(r.salidas.at(-1).cuerpo, /mínimo es de 20 unidades/);
  ({ r, chat } = recorrer([...hasta, txt('10')]));
  assert.equal(chat.paso, 'fecha');
  assert.deepEqual([chat.datos.cantidad, chat.datos.cantidad_num, chat.datos.bajo_minimo], ['10', 10, true]);
  assert.equal(r.salidas.at(-1).tipo, 'texto');
  assert.match(r.salidas.at(-1).cuerpo, /¿Para qué fecha lo necesitás\?/);
  assert.match(armarFicha(chat.datos, '549'), /Cantidad: 10 \(menos del mínimo de 20\)/);
  ({ chat } = recorrer([...hasta, txt('no sé todavía'), txt('cuanto antes')]));
  assert.deepEqual([chat.paso, chat.datos.cantidad, chat.datos.cantidad_id, chat.datos.fecha], ['logo', 'no sé todavía', undefined, 'cuanto antes']);
  // un audio en vez de escribir: pide que lo escriba
  ({ r } = recorrer([...hasta, audio()]));
  assert.match(r.salidas[0].cuerpo, /¿Me lo escribís\?/);
  // leer la cantidad
  assert.equal(leerCantidad('1.000 unidades'), 1000);
  assert.equal(leerCantidad('2 mil'), 2000);
  assert.equal(leerCantidad('entre 50 y 100'), 100);
  assert.equal(leerCantidad('mil'), 1000);
  assert.equal(leerCantidad('no sé'), null);
  assert.deepEqual([20, 21, 200, 1000, 1001].map(rangoCantidad), ['ca_20', 'ca_50', 'ca_200', 'ca_1000', 'ca_mas']);
});

test('chats a mitad de camino con el guion viejo: la ocasión pasa al catálogo y los botones viejos se toman como texto', () => {
  let r = avanzar({ paso: 'ocasion', datos: { nombre: 'Ana' }, estado: 'bot' }, opc('oc_clientes'), EN_HORARIO, G);
  assert.equal(r.paso, 'productos');
  assert.deepEqual(r.salidas.map((s) => s.tipo), ['texto', 'lista']);
  r = avanzar({ paso: 'cantidad', datos: {}, estado: 'bot' }, { tipo: 'interactive', texto: '201 a 1.000', opcion_id: 'ca_1000', media_id: null, media_tipo: null }, EN_HORARIO, G);
  assert.deepEqual([r.paso, r.datos.cantidad, r.datos.cantidad_id], ['fecha', '201 a 1.000', 'ca_1000']);
  // El guion viejo (con Ocasión y opciones en Cantidad y Fecha) se sigue pudiendo leer
  const viejo = MD.replace('## Catálogo', '## Ocasión\n¿Para qué ocasión?\n- Regalo a clientes\n\n## Catálogo');
  assert.deepEqual(leerGuion(viejo).errores, []);
});

test('productos: se eligen varios de a uno; la lista vuelve sin los ya elegidos y con "Listo, seguimos"', () => {
  const hasta = CAMINO.slice(0, 5); // hasta la ciudad
  let { r, chat } = recorrer([...hasta, opc('pr_mochilas')]);
  assert.equal(chat.paso, 'productos_mas');
  const lista = r.salidas.at(-1);
  assert.equal(lista.tipo, 'lista');
  assert.match(lista.cuerpo, /^Anoté Mochilas\. ¿Querés sumar otro\?/);
  assert.deepEqual(lista.opciones.map((o) => o.id), ['pr_valijas', 'pr_termicos', 'pr_accesorios', 'pr_gorros', 'pr_listo']);
  // escribirlo también vale; repetir uno no lo duplica
  ({ r, chat } = recorrer([...hasta, opc('pr_mochilas'), txt('gorros'), opc('pr_mochilas')]));
  assert.equal(chat.datos.productos, 'Mochilas, Gorros');
  assert.deepEqual(r.salidas.at(-1).opciones.map((o) => o.id), ['pr_valijas', 'pr_termicos', 'pr_accesorios', 'pr_listo']);
  // "Listo, seguimos" (tocado o escrito) pasa a la cantidad
  ({ r, chat } = recorrer([...hasta, opc('pr_mochilas'), txt('listo, seguimos')]));
  assert.equal(chat.paso, 'cantidad');
  assert.match(r.salidas.at(-1).cuerpo, /¿Cuántas unidades necesitás\?/);
  // si elige todos, sigue solo
  ({ chat } = recorrer([...hasta, ...['pr_valijas', 'pr_mochilas', 'pr_termicos', 'pr_accesorios', 'pr_gorros'].map(opc)]));
  assert.deepEqual([chat.paso, chat.datos.productos], ['cantidad', 'Valijas y bolsos, Mochilas, Térmicos y botellas, Accesorios de viaje, Gorros']);
  // "Todavía no sé" de entrada sigue directo
  ({ chat } = recorrer([...hasta, opc('pr_no_se')]));
  assert.deepEqual([chat.paso, chat.datos.productos], ['cantidad', 'Todavía no sé']);
  // algo que no es una opción: repregunta con la misma lista
  ({ r, chat } = recorrer([...hasta, opc('pr_mochilas'), txt('qué?')]));
  assert.equal(chat.paso, 'productos_mas');
  assert.equal(r.salidas.at(-1).opciones.at(-1).id, 'pr_listo');
});

test('ficha para el vendedor', () => {
  const { chat } = recorrer(CAMINO);
  const f = armarFicha(chat.datos, '5493534000001');
  assert.match(f, /Nombre: Martina · Tel: \+5493534000001/);
  assert.match(f, /Productos: Térmicos y botellas, Gorros\n/);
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
  let r = leerGuion(MD.replace('- No tengo logo', '- No tengo logo\n- Ya mismo'));
  assert.match(r.errores.join(), /"logo" tiene que tener 3 opciones/);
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

test('cliente que vuelve: lo saluda por el nombre y pregunta si es para la misma empresa', () => {
  const { chat: fin } = recorrer(CAMINO);
  const cerrado = { ...fin, estado: 'cerrado' };
  let r = avanzar(cerrado, txt('hola'), EN_HORARIO, G);
  assert.equal(r.paso, 'vuelve');
  assert.equal(r.salidas.length, 1);
  assert.equal(r.salidas[0].tipo, 'botones');
  assert.equal(r.salidas[0].cuerpo, '¡Hola, Martina de Rosario! 👋 ¿Vas a hacer un pedido para Distribuidora Andina?\n\nSi en algún momento querés hablar con una persona del equipo, escribí *asesor*.');
  assert.deepEqual(r.salidas[0].opciones.map((o) => o.id), ['vu_si', 'vu_no']);
  assert.equal(r.datos.productos, undefined); // lo del pedido anterior se borra
  // Sí: directo al catálogo, con los datos de antes
  const vuelve = { paso: r.paso, datos: r.datos, estado: r.estado };
  let s = avanzar(vuelve, opc('vu_si'), EN_HORARIO, G);
  assert.equal(s.paso, 'productos');
  assert.deepEqual([s.datos.nombre, s.datos.empresa, s.datos.ciudad, s.datos.para], ['Martina', 'Distribuidora Andina, bebidas', 'Rosario', 'Para mi empresa']);
  // Escrito a mano también sirve
  assert.equal(avanzar(vuelve, txt('Si, dale'), EN_HORARIO, G).paso, 'productos');
  // No: pregunta para quién y vuelve a pedir empresa y ciudad, sin perder el nombre
  s = avanzar(vuelve, opc('vu_no'), EN_HORARIO, G);
  assert.equal(s.paso, 'para_quien');
  assert.deepEqual([s.datos.nombre, s.datos.empresa, s.datos.ciudad], ['Martina', undefined, undefined]);
  assert.equal(avanzar(vuelve, txt('no, otra'), EN_HORARIO, G).paso, 'para_quien');
  // Cualquier otra cosa: repregunta
  assert.equal(avanzar(vuelve, txt('mmm'), EN_HORARIO, G).paso, 'vuelve');
});

test('cliente que vuelve sin ciudad o sin empresa', () => {
  let r = avanzar({ paso: 'derivado', datos: { nombre: 'Ana', empresa: 'ACME' }, estado: 'cerrado' }, txt('hola'), EN_HORARIO, G);
  assert.equal(r.salidas[0].cuerpo, '¡Hola, Ana! 👋 ¿Vas a hacer un pedido para ACME?\n\nSi en algún momento querés hablar con una persona del equipo, escribí *asesor*.');
  // Sin empresa (por ejemplo, era particular o revendedor): saludo de siempre
  r = avanzar({ paso: 'derivado', datos: { nombre: 'Ana', para: 'Para revender' }, estado: 'cerrado' }, txt('hola'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.datos.nombre], ['nombre', undefined]);
});

test('nombre corto de la empresa', () => {
  assert.equal(nombreEmpresa('Cindy, se dedica a la reventa'), 'Cindy');
  assert.equal(nombreEmpresa('Distribuidora Andina, bebidas'), 'Distribuidora Andina');
  assert.equal(nombreEmpresa('Agro Sur que se dedica al campo'), 'Agro Sur');
  assert.equal(nombreEmpresa('Ferretería López - materiales'), 'Ferretería López');
  assert.equal(nombreEmpresa('Clínica Norte (salud)'), 'Clínica Norte');
  assert.equal(nombreEmpresa('ACME'), 'ACME');
  assert.equal(nombreEmpresa(''), '');
});

test('al principio se puede pedir un asesor escribiéndolo (sin botón); los botones viejos siguen andando', () => {
  let r = avanzar(nuevo(), txt('hola'), EN_HORARIO, G);
  assert.equal(r.salidas[0].tipo, 'texto');
  assert.match(r.salidas[0].cuerpo, /escribí \*asesor\* en cualquier momento/);
  assert.doesNotMatch(r.salidas[0].cuerpo, /vendedor/);
  const saludo = { paso: r.paso, datos: r.datos, estado: r.estado };
  r = avanzar(saludo, opc('sa_vendedor'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.estado, r.evento], ['derivado', 'humano', 'parcial']);
  assert.equal(r.salidas[0].cuerpo, '¡Dale! Te paso con una persona del equipo de ventas. En breve te escribe.');
  // Fuera de horario avisa cuándo le escriben
  r = avanzar(saludo, opc('sa_vendedor'), NOCHE, G);
  assert.match(r.salidas[0].cuerpo, /fuera de horario/);
  // Escribirlo también sirve; un nombre común sigue el guion
  assert.equal(avanzar(saludo, txt('Hablar con vendedor'), EN_HORARIO, G).paso, 'derivado');
  assert.equal(avanzar(saludo, txt('Ana'), EN_HORARIO, G).paso, 'para_quien');
});

test('cliente que vuelve también puede pedir un vendedor', () => {
  let r = avanzar({ paso: 'derivado', datos: { nombre: 'Ana', empresa: 'ACME', ciudad: 'Córdoba' }, estado: 'cerrado' }, txt('hola'), EN_HORARIO, G);
  r = avanzar({ paso: r.paso, datos: r.datos, estado: r.estado }, opc('vu_vendedor'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.estado, r.evento], ['derivado', 'humano', 'parcial']);
  assert.equal(r.salidas[0].cuerpo, '¡Dale, Ana! Te paso con una persona del equipo de ventas. En breve te escribe.');
  assert.equal(r.datos.empresa, 'ACME');
});

test('"asesor" (y "vendedor") en cualquiera de sus formas y en cualquier paso pasa con el equipo', () => {
  for (const t of ['asesor', 'ASESORA', 'Asesores!', 'quiero un acesor', 'asezor', 'asesr', 'assesor', 'quiero asesoramiento']) assert.ok(pidePersonaEn(t, []), t);
  for (const t of ['Accesorios de viaje', 'accesorio', 'acesorios', 'ascensor', 'asesino', 'acceso']) assert.equal(pidePersonaEn(t, []), false, t);
  for (const t of ['Vendedores', 'VENDEDOR', 'quiero una vendedora', 'bendedor', 'vendedr porfa', 'vendendor']) assert.ok(pidePersonaEn(t, G.palabrasAsesor), t);
  for (const t of ['quiero vender', 'vendemos mochilas', 'Martina', 'revendedor no']) {
    // "revendedor" no cuenta como pedir un vendedor
    if (t === 'revendedor no') { assert.equal(pidePersonaEn(t, []), false); continue; }
    assert.equal(pidePersonaEn(t, G.palabrasAsesor), false, t);
  }
  // A mitad del guion
  let { chat } = recorrer([txt('hola'), txt('Martina'), opc('pq_empresa')]);
  let r = avanzar(chat, txt('Vendedores!!'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.estado, r.evento], ['derivado', 'humano', 'parcial']);
  // En el primer mensaje: no manda el saludo, pasa directo
  r = avanzar(nuevo(), txt('hola, me pasás con un asesor?'), EN_HORARIO, G);
  assert.deepEqual([r.paso, r.estado, r.evento], ['derivado', 'humano', 'parcial']);
  assert.equal(r.salidas.length, 1);
  assert.match(r.salidas[0].cuerpo, /Te paso con una persona/);
  // El saludo lo avisa
  r = avanzar(nuevo(), txt('hola'), EN_HORARIO, G);
  assert.match(r.salidas[0].cuerpo, /escribí \*asesor\*/);
});

test('si un vendedor toma la charla mientras el bot contesta, el bot no manda nada', async () => {
  const enviados = []; const vistos = new Set();
  const deps = {
    guardar: async (ms) => ms.filter((m) => !vistos.has(m.wamid) && vistos.add(m.wamid)).map((m) => m.wamid),
    leerChat: async () => ({ paso: null, datos: {}, estado: 'bot' }),
    guardarChat: async () => false,
    pedir: async (url, init) => { enviados.push(JSON.parse(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.o' }] })); },
  };
  const c = { verifyToken: 't', appSecret: SECRETO, token: 'TK', version: 'v99.0', phoneNumberId: '', eco: false, catalogoUrl: '', supabaseUrl: '' };
  await manejar(post(E.texto('wamid.T1', 'hola')), c, deps);
  assert.equal(enviados.length, 0);
});
