// =====================================================================
//  Notas de voz con formato de WhatsApp: Ogg + Opus, mono.
//
//  WhatsApp muestra un audio como nota de voz (con onda y play) solo si es Ogg/Opus mono
//  y se manda con "voice": true. Los navegadores graban Opus, pero Chrome y Android lo
//  guardan en WebM: aca se pasan esos mismos paquetes a un archivo Ogg, sin recodificar
//  (no se pierde calidad). Tambien arma el Ogg a partir de paquetes sueltos (WebCodecs).
//  Sin dependencias: funciona en el navegador (window.OggOpus) y en Node (pruebas).
// =====================================================================
(function (raiz) {
  // CRC de Ogg: polinomio 0x04C11DB7, sin reflejar, valor inicial 0
  const TABLA = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    TABLA[i] = r >>> 0;
  }
  function crc(bytes, inicial = 0) {
    let c = inicial >>> 0;
    for (let i = 0; i < bytes.length; i++) c = ((c << 8) ^ TABLA[((c >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
    return c;
  }

  // Cuantas muestras (a 48 kHz) trae un paquete Opus, segun su primer byte (RFC 6716, 3.1)
  function muestras(p) {
    if (!p || !p.length) return 0;
    const toc = p[0], cfg = toc >> 3;
    const ms = cfg < 12 ? [10, 20, 40, 60][cfg & 3] : cfg < 16 ? [10, 20][cfg & 1] : [2.5, 5, 10, 20][cfg & 3];
    const c = toc & 3;
    const tramas = c === 0 ? 1 : c === 3 ? (p.length > 1 ? p[1] & 0x3f : 0) : 2;
    return Math.round(ms * 48) * tramas;
  }

  const ascii = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0));
  const texto = (b) => String.fromCharCode.apply(null, Array.from(b));
  function unir(partes) {
    const n = partes.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of partes) { out.set(p, o); o += p.length; }
    return out;
  }

  // Encabezado OpusHead (RFC 7845, 5.1)
  function cabecera(canales = 1, preSkip = 312, tasa = 48000) {
    const b = new Uint8Array(19), v = new DataView(b.buffer);
    b.set(ascii("OpusHead"));
    b[8] = 1; b[9] = canales;
    v.setUint16(10, preSkip, true); v.setUint32(12, tasa, true); v.setInt16(16, 0, true); b[18] = 0;
    return b;
  }
  function etiquetas() {
    const vendor = ascii("Bandeja Cindy");
    const b = new Uint8Array(8 + 4 + vendor.length + 4), v = new DataView(b.buffer);
    b.set(ascii("OpusTags")); v.setUint32(8, vendor.length, true); b.set(vendor, 12); v.setUint32(12 + vendor.length, 0, true);
    return b;
  }

  function pagina(paquetes, granulo, serie, secuencia, tipo) {
    const tabla = [];
    for (const p of paquetes) {
      let n = p.length;
      while (n >= 255) { tabla.push(255); n -= 255; }
      tabla.push(n);
    }
    const cuerpo = unir(paquetes);
    const b = new Uint8Array(27 + tabla.length + cuerpo.length), v = new DataView(b.buffer);
    b.set(ascii("OggS")); b[4] = 0; b[5] = tipo;
    v.setUint32(6, granulo % 0x100000000, true); v.setUint32(10, Math.floor(granulo / 0x100000000), true);
    v.setUint32(14, serie, true); v.setUint32(18, secuencia, true); v.setUint32(22, 0, true);
    b[26] = tabla.length; b.set(tabla, 27); b.set(cuerpo, 27 + tabla.length);
    v.setUint32(22, crc(b), true);
    return b;
  }

  // Arma el archivo Ogg/Opus con un encabezado OpusHead y los paquetes de audio
  function armarOgg(head, paquetes, serie) {
    if (!head || head.length < 19 || texto(head.subarray(0, 8)) !== "OpusHead") throw new Error("Falta el encabezado Opus");
    serie = serie == null ? (Math.random() * 0xffffffff) >>> 0 : serie >>> 0;
    const paginas = [pagina([head], 0, serie, 0, 0x02), pagina([etiquetas()], 0, serie, 1, 0)];
    let seq = 2, granulo = 0, grupo = [], segs = 0, bytes = 0;
    const lista = paquetes.filter((p) => p && p.length);
    lista.forEach((p, i) => {
      const s = Math.floor(p.length / 255) + 1;
      if (grupo.length && (segs + s > 255 || bytes + p.length > 8000)) {
        paginas.push(pagina(grupo, granulo, serie, seq++, 0)); grupo = []; segs = 0; bytes = 0;
      }
      grupo.push(p); segs += s; bytes += p.length; granulo += muestras(p);
      if (i === lista.length - 1) paginas.push(pagina(grupo, granulo, serie, seq++, 0x04));
    });
    if (!lista.length) paginas.push(pagina([], 0, serie, seq++, 0x04));
    return unir(paginas);
  }

  // ---------- Lectura de WebM (Matroska) ----------
  function vint(b, i, conMarca) {
    const x = b[i];
    if (x === undefined) return null;
    let largo = 1, m = 0x80;
    while (largo <= 8 && !(x & m)) { largo++; m >>= 1; }
    if (largo > 8 || i + largo > b.length) return null;
    let v = conMarca ? x : x & (m - 1), todosUnos = (x & (m - 1)) === m - 1;
    for (let k = 1; k < largo; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 0xff) todosUnos = false; }
    return { v, largo, desconocido: !conMarca && todosUnos };
  }
  // Segment, Tracks, TrackEntry, Audio, Cluster, BlockGroup: se entra a leer lo que tienen adentro
  const CONTENEDORES = new Set([0x18538067, 0x1654ae6b, 0xae, 0xe1, 0x1f43b675, 0xa0]);
  function uint(b, i, n) { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[i + k]; return v; }

  // Saca de un WebM con Opus el encabezado y los paquetes de audio
  function leerWebm(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let i = 0, head = null, canales = 0, codec = "", demora = 0;
    const paquetes = [];
    while (i < b.length) {
      const id = vint(b, i, true); if (!id) break;
      const tam = vint(b, i + id.largo, false); if (!tam) break;
      const ini = i + id.largo + tam.largo;
      if (CONTENEDORES.has(id.v)) { i = ini; continue; }
      if (tam.desconocido) break;
      const fin = ini + tam.v;
      if (fin > b.length) break;                                      // ultimo bloque cortado
      if (id.v === 0x86) codec = texto(b.subarray(ini, fin));
      else if (id.v === 0x63a2) head = b.slice(ini, fin);
      else if (id.v === 0x9f) canales = uint(b, ini, tam.v);
      else if (id.v === 0x56aa) demora = uint(b, ini, tam.v);
      else if (id.v === 0xa3 || id.v === 0xa1) {
        const pista = vint(b, ini, false);
        if (pista) {
          const p0 = ini + pista.largo + 3, flags = b[ini + pista.largo + 2];
          if (((flags >> 1) & 3) === 0 && p0 < fin) paquetes.push(b.slice(p0, fin));
        }
      }
      i = fin;
    }
    if (codec && codec !== "A_OPUS") throw new Error("La grabacion no es Opus (" + codec + ")");
    if (!head || texto(head.subarray(0, 8)) !== "OpusHead") {
      head = cabecera(canales || 1, demora ? Math.round(demora / 1e9 * 48000) : 312);
    }
    return { head, paquetes };
  }

  function webmAOgg(bytes) {
    const { head, paquetes } = leerWebm(bytes);
    if (!paquetes.length) throw new Error("La grabacion quedo vacia");
    return armarOgg(head, paquetes);
  }

  // Revisa un Ogg/Opus: duracion (ultimo granulo menos el pre-skip), canales y que todos los CRC esten bien
  function revisarOgg(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let i = 0, ultimo = 0, preSkip = 0, canales = 0, crcOk = true, paginas = 0;
    while (i + 27 <= b.length && texto(b.subarray(i, i + 4)) === "OggS") {
      const v = new DataView(b.buffer, b.byteOffset + i);
      const g = v.getUint32(6, true) + v.getUint32(10, true) * 0x100000000;
      const n = b[i + 26];
      let cuerpo = 0; for (let k = 0; k < n; k++) cuerpo += b[i + 27 + k];
      const largo = 27 + n + cuerpo;
      const copia = b.slice(i, i + largo); copia[22] = copia[23] = copia[24] = copia[25] = 0;
      if (crc(copia) !== v.getUint32(22, true)) crcOk = false;
      if (!paginas) { canales = b[i + 27 + n + 9]; preSkip = new DataView(b.buffer, b.byteOffset + i + 27 + n).getUint16(10, true); }
      if (g) ultimo = g;
      paginas++; i += largo;
    }
    return { segundos: Math.max(0, ultimo - preSkip) / 48000, canales, crcOk, paginas, completo: i === b.length };
  }

  const OggOpus = { crc, muestras, cabecera, armarOgg, leerWebm, webmAOgg, revisarOgg };
  if (typeof module === "object" && module.exports) module.exports = OggOpus;
  raiz.OggOpus = OggOpus;
})(typeof window !== "undefined" ? window : globalThis);
