// Pruebas del armado de notas de voz (panel/js/ogg-opus.js): WebM de Chrome -> Ogg/Opus de WhatsApp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../panel/js/ogg-opus.js';

const O = globalThis.OggOpus;

// Arma un WebM mínimo como el de Chrome: encabezado EBML, Segment y Cluster de tamaño desconocido, pista Opus y bloques
function webm({ paquetes, conHead = true, canales = 1, cortado = false }) {
  const tam = (n) => n < 127 ? [0x80 | n] : [0x40 | (n >> 8), n & 0xff];
  const el = (id, datos) => [...id, ...tam(datos.length), ...datos];
  const desconocido = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  const head = Array.from(O.cabecera(canales, 312));
  const entrada = [...el([0xd7], [1]), ...el([0x86], [...'A_OPUS'].map((c) => c.charCodeAt(0))),
    ...(conHead ? el([0x63, 0xa2], head) : []), ...el([0xe1], el([0x9f], [canales]))];
  const pistas = el([0x16, 0x54, 0xae, 0x6b], el([0xae], entrada));
  const bloques = paquetes.flatMap((p, i) => el([0xa3], [0x81, 0, i * 20, 0x80, ...p]));
  const cluster = [0x1f, 0x43, 0xb6, 0x75, ...desconocido, ...el([0xe7], [0]), ...bloques];
  let b = [...el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x86], [1])), 0x18, 0x53, 0x80, 0x67, ...desconocido, ...pistas, ...cluster];
  if (cortado) b = b.concat([0xa3, 0x8a, 0x81, 0, 0]);       // último bloque a medio escribir
  return Uint8Array.from(b);
}
// Paquete Opus de 20 ms (configuración 31, CELT 20 ms, una trama)
const p20 = (n) => Uint8Array.from([0xf8, ...Array.from({ length: n }, (_, i) => (i * 7) & 0xff)]);

test('CRC: es el CRC-32 de Ogg (mismo polinomio que MPEG-2; con valor inicial FFFFFFFF da el valor de control 0376E6E7)', () => {
  assert.equal(O.crc(new TextEncoder().encode('123456789'), 0xffffffff), 0x0376e6e7);
});

test('duración de cada paquete Opus según su primer byte', () => {
  assert.equal(O.muestras(Uint8Array.of(0xf8)), 960);        // 20 ms
  assert.equal(O.muestras(Uint8Array.of(0x78)), 960);        // híbrido 20 ms
  assert.equal(O.muestras(Uint8Array.of(0x18)), 2880);       // SILK 60 ms
  assert.equal(O.muestras(Uint8Array.of(0xf9)), 1920);       // dos tramas de 20 ms
  assert.equal(O.muestras(Uint8Array.of(0xfb, 3)), 2880);    // código 3 con 3 tramas
});

test('WebM de Chrome a Ogg: mismos paquetes, mono, CRC correcto y duración exacta', () => {
  const paquetes = Array.from({ length: 150 }, (_, i) => p20(40 + (i % 30)));   // 3 segundos
  const ogg = O.webmAOgg(webm({ paquetes, cortado: true }));
  const r = O.revisarOgg(ogg);
  assert.equal(r.crcOk, true);
  assert.equal(r.completo, true);
  assert.equal(r.canales, 1);
  assert.equal(r.segundos, (150 * 960 - 312) / 48000);
  assert.equal(String.fromCharCode(...ogg.subarray(0, 4)), 'OggS');
  assert.equal(ogg[5], 0x02);                                 // primera página: inicio del flujo
  const { paquetes: leidos } = O.leerWebm(webm({ paquetes }));
  assert.deepEqual(leidos.map((p) => Array.from(p)), paquetes.map((p) => Array.from(p)));
});

test('WebM sin encabezado Opus: se arma uno con los canales de la pista', () => {
  const ogg = O.webmAOgg(webm({ paquetes: [p20(50), p20(50)], conHead: false }));
  const r = O.revisarOgg(ogg);
  assert.equal(r.canales, 1);
  assert.equal(r.crcOk, true);
});

test('muchos paquetes se reparten en varias páginas y la última marca el fin', () => {
  const paquetes = Array.from({ length: 3000 }, () => p20(60));                  // 60 segundos
  const ogg = O.armarOgg(O.cabecera(1, 312), paquetes, 7);
  const r = O.revisarOgg(ogg);
  assert.ok(r.paginas > 10);
  assert.equal(r.crcOk, true);
  assert.equal(r.segundos, (3000 * 960 - 312) / 48000);
  // La última página tiene la marca de fin (0x04)
  let i = 0, ultimo = 0;
  while (i < ogg.length) { ultimo = i; const n = ogg[i + 26]; let c = 0; for (let k = 0; k < n; k++) c += ogg[i + 27 + k]; i += 27 + n + c; }
  assert.equal(ogg[ultimo + 5], 0x04);
});

test('una grabación vacía o que no es Opus da un error claro', () => {
  assert.throws(() => O.webmAOgg(webm({ paquetes: [] })), /vac/);
  assert.throws(() => O.armarOgg(new Uint8Array(19), []), /encabezado/);
});
