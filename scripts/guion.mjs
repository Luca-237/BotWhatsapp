// npm run guion
// 1. Revisa que GUION.md esté bien (secciones, cantidad de opciones, largos).
// 2. Copia el texto dentro de la función (GUION_BASE), para que el bot tenga una versión de respaldo
//    si el guion publicado en Storage no está o tiene errores.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerGuion } from '../supabase/functions/whatsapp-webhook/index.ts';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MD = path.join(RAIZ, 'GUION.md');
const FN = path.join(RAIZ, 'supabase', 'functions', 'whatsapp-webhook', 'index.ts');

const md = fs.readFileSync(MD, 'utf8');
const { errores } = leerGuion(md);
if (errores.length) {
  console.error('GUION.md tiene errores (no se publicó nada):');
  for (const e of errores) console.error('  - ' + e);
  process.exit(1);
}

const fn = fs.readFileSync(FN, 'utf8');
// El archivo puede tener fin de línea de Windows (CRLF, por git autocrlf) o LF: se respeta el que tenga
const nl = fn.includes('\r\n') ? '\r\n' : '\n';
const marcas = /\/\/ GUION_BASE_INICIO\r?\n[\s\S]*?\r?\n\/\/ GUION_BASE_FIN/;
if (!marcas.test(fn)) { console.error('No encontré las marcas GUION_BASE en la función'); process.exit(1); }
const bloque = '// GUION_BASE_INICIO' + nl + 'const GUION_BASE = ' + JSON.stringify(md.replace(/\r/g, '')) + ';' + nl + '// GUION_BASE_FIN';
const nuevo = fn.replace(marcas, () => bloque);
// Comprobación: la copia que quedó en la función es exactamente el GUION.md revisado
const quedo = /const GUION_BASE = (".*");\r?\n\/\/ GUION_BASE_FIN/.exec(nuevo);
if (!quedo || JSON.parse(quedo[1]) !== md.replace(/\r/g, '')) { console.error('No se pudo actualizar la copia interna del guion'); process.exit(1); }
fs.writeFileSync(FN, nuevo);
console.log('GUION.md está bien. Copia interna actualizada en la función.');
console.log('Para que el bot use el guion nuevo: subí GUION.md a Supabase Storage (bucket "bot") con el nombre guion.md.');
console.log('Si también cambió el código, volvé a desplegar la función.');
