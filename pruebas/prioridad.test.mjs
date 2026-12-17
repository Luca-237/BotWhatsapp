// Pruebas de la urgencia de la cola de la bandeja (panel/js/prioridad.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../panel/js/prioridad.js');
const P = globalThis.Prioridad;

const AHORA = Date.parse('2026-12-03T15:00:00Z');
const hace = (min) => new Date(AHORA - min * 60e3).toISOString();
const chat = (x = {}) => ({ estado: 'humano', asignado_a: null, derivado_en: hace(2), ultimo_entrante_en: hace(2), motivo: 'derivado', datos: {}, ...x });

test('la cola tiene solo las que esperan a una persona y sin asignar', () => {
  const lista = [chat({ telefono: 'a' }), chat({ telefono: 'b', asignado_a: 'u1' }), chat({ telefono: 'c', estado: 'bot' }), chat({ telefono: 'd', estado: 'cerrado' })];
  assert.deepEqual(P.ordenarCola(lista, AHORA).map((c) => c.telefono), ['a']);
});

test('ordena por color y, dentro del color, por espera más urgencia (ventana, volumen, fecha, pedido de persona)', () => {
  const lista = [
    chat({ telefono: 'espera5', derivado_en: hace(5) }),
    chat({ telefono: 'espera1-volumen-mes', derivado_en: hace(1), datos: { cantidad_id: 'ca_mas', fecha_id: 'fe_mes' } }), // 1+60
    chat({ telefono: 'espera2-ventana', derivado_en: hace(2), ultimo_entrante_en: hace(23 * 60) }), // 2+120
    chat({ telefono: 'espera3-asesor', derivado_en: hace(3), motivo: 'parcial' }), // 23
  ];
  assert.deepEqual(P.ordenarCola(lista, AHORA).map((c) => c.telefono), ['espera2-ventana', 'espera3-asesor', 'espera5', 'espera1-volumen-mes']);
  assert.equal(P.puntaje(chat({ derivado_en: hace(0), ultimo_entrante_en: hace(23.5 * 60) }), AHORA), 360);
});

test('colores: verde, amarillo desde 3 min, rojo desde 10 min o con la ventana por vencer', () => {
  assert.equal(P.nivel(chat({ derivado_en: hace(1) }), AHORA), 'verde');
  assert.equal(P.nivel(chat({ derivado_en: hace(3) }), AHORA), 'amarillo');
  assert.equal(P.nivel(chat({ derivado_en: hace(10) }), AHORA), 'rojo');
  assert.equal(P.nivel(chat({ derivado_en: hace(1), ultimo_entrante_en: hace(21 * 60) }), AHORA), 'rojo');
});

test('etiquetas y textos', () => {
  assert.deepEqual(P.etiquetas(chat({ motivo: 'parcial', datos: { cantidad_id: 'ca_1000', fecha_id: 'fe_mes' } }), AHORA), ['Pidió una persona', 'Volumen grande', 'Este mes']);
  assert.deepEqual(P.etiquetas(chat({ ultimo_entrante_en: hace(25 * 60) }), AHORA), ['Ventana vencida']);
  assert.equal(P.hace(hace(0.5), AHORA), 'ahora');
  assert.equal(P.hace(hace(45), AHORA), '45 min');
  assert.equal(P.hace(hace(150), AHORA), '2 h');
  assert.equal(P.hace(hace(30 * 60), AHORA), 'ayer');
  assert.equal(P.textoVentana(chat({ ultimo_entrante_en: hace(60) }), AHORA), 'Podés escribirle libremente durante 23 h 0 min');
  assert.match(P.textoVentana(chat({ ultimo_entrante_en: hace(25 * 60) }), AHORA), /plantilla aprobada/);
});

test('cliente que no le contesta al bot hace 5 min: entra a la cola hasta que alguien la deja con el bot', () => {
  const ahora = Date.parse('2026-12-17T15:00:00Z');
  const hace = (m) => new Date(ahora - m * 60e3).toISOString();
  const c = { estado: 'bot', paso: 'cantidad', ultimo_direccion: 'saliente', ultimo_en: hace(6), ultimo_entrante_en: hace(7), datos: {} };
  assert.equal(P.sinRespuesta(c, ahora), true);
  assert.equal(P.enCola(c, ahora), true);
  assert.equal(P.nivel(c, ahora), 'amarillo');
  assert.deepEqual(P.etiquetas(c, ahora), ['No le contesta al bot']);
  assert.equal(P.sinRespuesta({ ...c, ultimo_en: hace(4) }, ahora), false);              // todavía no pasaron 5 min
  assert.equal(P.sinRespuesta({ ...c, ultimo_direccion: 'entrante' }, ahora), false);    // el que espera es el bot
  assert.equal(P.sinRespuesta({ ...c, revisado_en: hace(1) }, ahora), false);            // "Dejar con el bot"
  assert.equal(P.sinRespuesta({ ...c, revisado_en: hace(30) }, ahora), true);            // hubo mensajes después
  assert.equal(P.sinRespuesta({ ...c, ultimo_en: hace(25 * 60) }, ahora), false);        // pasó un día: ya no avisa
  // Las derivadas van antes en la cola aunque sean más nuevas
  const derivada = { estado: 'humano', asignado_a: null, derivado_en: hace(1), datos: {} };
  assert.deepEqual(P.ordenarCola([c, derivada], ahora), [derivada, c]);
});

test('tomar en cualquier momento y soltar de vuelta al bot', () => {
  assert.equal(P.sePuedeTomar({ estado: 'bot', paso: 'productos' }), true);
  assert.equal(P.sePuedeTomar({ estado: 'bot', paso: null }), false);
  assert.equal(P.sePuedeTomar({ estado: 'humano', asignado_a: 'user_x' }), false);
  assert.equal(P.sePuedeTomar({ estado: 'cerrado', paso: 'fin' }), false);
  assert.equal(P.vuelveAlBot({ estado: 'humano', paso: 'productos' }), true);
  assert.equal(P.vuelveAlBot({ estado: 'humano', paso: 'derivado' }), false);
});
