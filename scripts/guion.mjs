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
const nuevo = fn.replace(/\/\/ GUION_BASE_INICIO\n[\s\S]*?\n\/\/ GUION_BASE_FIN/,
  '// GUION_BASE_INICIO\nconst GUION_BASE = ' + JSON.stringify(md.replace(/\r/g, '')) + ';\n// GUION_BASE_FIN');
if (nuevo === fn && !fn.includes('GUION_BASE_INICIO')) { console.error('No encontré las marcas GUION_BASE en la función'); process.exit(1); }
fs.writeFileSync(FN, nuevo);
console.log('GUION.md está bien. Copia interna actualizada en la función.');
console.log('Para que el bot use el guion nuevo: subí GUION.md a Supabase Storage (bucket "bot") con el nombre guion.md.');
console.log('Si también cambió el código, volvé a desplegar la función.');
