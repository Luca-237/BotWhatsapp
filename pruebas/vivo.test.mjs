// Pruebas del tiempo real de la bandeja (panel/js/api.js -> API.escuchar) con un Supabase falso.
// Lo que importa: el token de la cuenta Cindy se carga ANTES de unirse al canal (si no, la base no manda eventos),
// y si el canal se cae o el token vence, se vuelve a unir solo con un token nuevo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CODIGO = fs.readFileSync(path.join(RAIZ, 'panel', 'js', 'api.js'), 'utf8');

// Supabase falso: registra en qué orden pasan las cosas
function cargar() {
  const log = [];
  const canales = [];
  let tokenN = 0;
  const sb = {
    realtime: { async setAuth() { log.push('setAuth'); } },
    channel(nombre) {
      const c = {
        nombre, enlaces: [], estadoCb: null,
        on(tipo, filtro, cb) { c.enlaces.push({ filtro, cb }); return c; },
        subscribe(cb) { log.push('subscribe ' + nombre); c.estadoCb = cb; return c; },
      };
      canales.push(c);
      return c;
    },
    async removeChannel(c) { log.push('remove ' + c.nombre); c.quitado = true; if (c.estadoCb) c.estadoCb('CLOSED'); },
  };
  const ventana = {
    BW_CONFIG: { supabaseUrl: 'https://x.supabase.co', supabaseKey: 'k'.repeat(30) },
    supabase: { createClient: () => sb },
    CuentaCindy: { token: async () => 'tok' + (++tokenN) },
  };
  const ctx = vm.createContext({ window: ventana, console, setTimeout, clearTimeout, Date, Math, URL, fetch: async () => ({}) });
  vm.runInContext(CODIGO, ctx);
  ventana.API.iniciar();
  return { API: ventana.API, log, canales };
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

test('tiempo real: el token se carga antes de unirse al canal y se escuchan las 4 tablas', async () => {
  const { API, log, canales } = cargar();
  const estados = [];
  const parar = API.escuchar({ estado: (s) => estados.push(s) });
  await esperar(20);
  assert.deepEqual(log, ['setAuth', 'subscribe ' + canales[0].nombre]);
  assert.deepEqual([...new Set(canales[0].enlaces.map((e) => e.filtro.table))].sort(), ['wa_chats', 'wa_estados', 'wa_mensajes', 'wa_vendedores']);
  // Mensajes: los nuevos y los cambios (cuando su foto o video queda guardado en Cloudinary)
  assert.deepEqual(canales[0].enlaces.filter((e) => e.filtro.table === 'wa_mensajes').map((e) => e.filtro.event).sort(), ['INSERT', 'UPDATE']);
  canales[0].estadoCb('SUBSCRIBED');
  assert.deepEqual(estados, ['SUBSCRIBED']);
  parar();
});

test('tiempo real: los eventos llegan a cada manejador', async () => {
  const { API, canales } = cargar();
  const visto = {};
  API.escuchar({
    mensaje: (m) => (visto.mensaje = m), chat: (c) => (visto.chat = c), entrega: (e) => (visto.entrega = e), vendedor: (v, t) => (visto.vendedor = [v, t]),
  });
  await esperar(20);
  const por = (tabla, ev) => canales[0].enlaces.find((e) => e.filtro.table === tabla && (!ev || e.filtro.event === ev)).cb;
  por('wa_mensajes', 'INSERT')({ new: { wamid: 'w1', telefono: '549' } });
  por('wa_chats')({ new: { telefono: '549', estado: 'humano' } });
  por('wa_estados')({ new: { wamid: 'w1', estado: 'read' } });
  por('wa_vendedores')({ eventType: 'INSERT', new: { clerk_id: 'user_x', nombre: 'Ana', usuario: 'ana', rol: 'vendedor', activo: false } });
  assert.equal(visto.mensaje.wamid, 'w1');
  assert.equal(visto.chat.estado, 'humano');
  assert.equal(visto.entrega.estado, 'read');
  assert.deepEqual([visto.vendedor[0].id, visto.vendedor[0].activo, visto.vendedor[1]], ['user_x', false, 'INSERT']);
});

test('tiempo real: si el canal falla, se une de nuevo con un token nuevo (sin crear bucles con el canal viejo)', async () => {
  const { API, log, canales } = cargar();
  const estados = [];
  const parar = API.escuchar({ estado: (s) => estados.push(s) });
  await esperar(20);
  canales[0].estadoCb('SUBSCRIBED');
  canales[0].estadoCb('CHANNEL_ERROR');     // se cayó (por ejemplo, venció el token)
  assert.deepEqual(estados, ['SUBSCRIBED', 'CHANNEL_ERROR']);
  await esperar(1300);                      // primer reintento a ~1 s
  assert.equal(canales.length, 2);
  assert.ok(canales[0].quitado);
  // Antes de unir el canal nuevo se pidió el token de nuevo
  const i = log.lastIndexOf('subscribe ' + canales[1].nombre);
  assert.equal(log[i - 1] === 'remove ' + canales[0].nombre || log[i - 1] === 'setAuth', true);
  assert.ok(log.slice(0, i).filter((x) => x === 'setAuth').length >= 2);
  canales[1].estadoCb('SUBSCRIBED');
  assert.equal(estados.at(-1), 'SUBSCRIBED');
  // El CLOSED del canal viejo (al quitarlo) no cuenta ni dispara otro reintento
  await esperar(1300);
  assert.equal(canales.length, 2);
  parar();
});

test('tiempo real: al dejar de escuchar no se reconecta', async () => {
  const { API, canales } = cargar();
  const parar = API.escuchar({});
  await esperar(20);
  canales[0].estadoCb('SUBSCRIBED');
  parar();
  canales[0].estadoCb('CLOSED');
  await esperar(1300);
  assert.equal(canales.length, 1);
});
