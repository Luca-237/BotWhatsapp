// =====================================================================
//  Edge Function: panel (bandeja de los vendedores del bot de WhatsApp).
//  La llama la página de la bandeja con la sesión del vendedor.
//
//  POST { accion: "enviar", telefono, texto }
//       Manda un mensaje al cliente desde el número del bot. Responde { ok: true, wamid }.
//  POST multipart/form-data: accion=adjunto, telefono, archivo, texto (pie, opcional)
//       Sube el archivo a WhatsApp y se lo manda al cliente: imagen (JPG o PNG, hasta 5 MB), video (MP4,
//       hasta 16 MB), audio (hasta 16 MB) o documento (PDF, Word, Excel, PowerPoint, texto; hasta 16 MB).
//       Responde { ok: true, wamid, media_id, tipo }.
//  Las dos: solo quien tomó la charla (o un supervisor), con la charla a cargo de una persona y dentro
//  de las 24 h desde el último mensaje del cliente.
//  POST { accion: "archivo", media_id }
//       Devuelve un archivo de la charla (logo, foto, PDF) tal cual, para verlo o descargarlo.
//
//  Solo cuenta Cindy (Clerk): la base valida el token y wa_mi_vendedor() dice quién es.
//  Secretos (los mismos del webhook, son de todo el proyecto): WA_TOKEN, WA_GRAPH_VERSION y,
//  opcional, WA_PHONE_NUMBER_ID. "Verify JWT" APAGADO: el token de Clerk no lo valida el gateway.
//  Archivo independiente (no importa nada de otras funciones) para pegarlo tal cual en el editor.
//  Con Cloudinary configurado (ver más abajo), además:
//    { accion: "nube_estado" }                                   -> { activo }
//    { accion: "firma", telefono, recurso: image|video }         -> datos para subir directo a Cloudinary
//    { accion: "adjunto_nube", telefono, public_id, recurso, segundos, texto, nombre }
//        Cloudinary lo comprime (foto JPG 2048 px; video MP4 H.264 que entra en 16 MB) y se manda por WhatsApp.
//    { accion: "guardar_nube", wamid }                           -> guarda en Cloudinary la foto o el video del cliente
// =====================================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const VENTANA_MS = 24 * 3600e3;
const MAX_TEXTO = 4096;
const MAX_PIE = 1024;
const MB = 1024 * 1024;

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
export type Vendedor = { id: string; rol: string; activo: boolean; nombre: string };
export type Chat = { telefono: string; estado: string; asignado_a: string | null; ultimo_entrante_en: string | null };
export type DepsPanel = {
  vendedor: (jwt: string) => Promise<Vendedor | null>;
  chat: (telefono: string) => Promise<Chat | null>;
  numeroNegocio: (telefono: string) => Promise<string | null>;
  guardarSaliente: (fila: Obj) => Promise<void>;
  pedir?: typeof fetch;
  cfg: { token: string; version: string; phoneNumberId: string };
  ahora?: () => number;
  // Cloudinary (opcional): guardar y comprimir fotos y videos
  nube?: Nube | null;
  mensaje?: (wamid: string) => Promise<{ wamid: string; tipo: string; media_id: string | null; media_tipo: string | null; media_url: string | null } | null>;
  guardarMedio?: (wamid: string, campos: Obj) => Promise<void>;
  esperar?: (ms: number) => Promise<unknown>;
};

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Qué acepta WhatsApp y cómo lo manda (tipo de mensaje y tamaño máximo)
const DOCUMENTOS = new Set([
  "application/pdf", "text/plain", "text/csv",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
export function tipoAdjunto(mime: string, nombre = ""): { tipo: "image" | "video" | "audio" | "document"; max: number } | null {
  const m = (mime || "").toLowerCase().split(";")[0].trim();
  if (m === "image/jpeg" || m === "image/png") return { tipo: "image", max: 5 * MB };
  if (m === "video/mp4" || m === "video/3gpp") return { tipo: "video", max: 16 * MB };
  if (["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"].includes(m)) return { tipo: "audio", max: 16 * MB };
  if (DOCUMENTOS.has(m)) return { tipo: "document", max: 16 * MB };
  // Otras imágenes (webp, gif, heic) van como documento para que lleguen igual
  if (m.startsWith("image/") && /\.(webp|gif|heic|heif|bmp)$/i.test(nombre)) return { tipo: "document", max: 16 * MB };
  return null;
}

// Mismo arreglo que el webhook: en el número de prueba, los celulares argentinos están en la lista como 54 + 15
export function variantesAR(tel: string): string[] {
  const m = /^549(\d{10})$/.exec(tel);
  if (!m) return [];
  return [3, 2, 4].map((n) => "54" + m[1].slice(0, n) + "15" + m[1].slice(n));
}

// Manda un mensaje armado por "cuerpo(to)" y reintenta con el formato del 15 si Meta dice #131030
async function enviarMensaje(d: DepsPanel, numero: string, para: string, cuerpo: (to: string) => Obj): Promise<string | null> {
  const pedir = d.pedir ?? fetch;
  const intento = async (to: string) => {
    const r = await pedir(`https://graph.facebook.com/${d.cfg.version}/${numero}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${d.cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...cuerpo(to) }),
    });
    const j: Obj = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Meta respondió ${r.status}: ${j?.error?.message ?? "sin detalle"}`);
    return (j?.messages?.[0]?.id as string) ?? null;
  };
  try { return await intento(para); } catch (e) {
    const msj = e instanceof Error ? e.message : String(e);
    const vs = msj.includes("131030") ? variantesAR(para) : [];
    if (!vs.length) throw e;
    let ultimo: unknown = e;
    for (const v of vs) { try { return await intento(v); } catch (e2) { ultimo = e2; } }
    throw ultimo;
  }
}

// Sube el archivo a WhatsApp y devuelve su id
async function subirArchivo(d: DepsPanel, numero: string, archivo: Blob, nombre: string, mime: string): Promise<string> {
  const pedir = d.pedir ?? fetch;
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp");
  fd.append("type", mime);
  fd.append("file", new Blob([archivo], { type: mime }), nombre);
  const r = await pedir(`https://graph.facebook.com/${d.cfg.version}/${numero}/media`, {
    method: "POST", headers: { Authorization: `Bearer ${d.cfg.token}` }, body: fd,
  });
  const j: Obj = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error(`Meta no aceptó el archivo (${r.status}): ${j?.error?.message ?? "sin detalle"}`);
  return String(j.id);
}

// ---------- Cloudinary: fotos y videos guardados y comprimidos ----------
// La misma cuenta que usa el Panel IT. Las claves viven solo como secretos de la función:
//   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET y CLOUDINARY_CARPETA (opcional, "bandeja-whatsapp").
// Sin esos secretos todo sigue funcionando como antes (directo a WhatsApp, sin guardar copia).
export type Nube = { cloud: string; key: string; secret: string; carpeta: string };
export function leerNube(g: (n: string) => string | undefined | null): Nube | null {
  const v = (n: string) => String(g(n) ?? "").trim();
  const cloud = v("CLOUDINARY_CLOUD_NAME"), key = v("CLOUDINARY_API_KEY"), secret = v("CLOUDINARY_API_SECRET");
  if (!cloud || !key || !secret) return null;
  return { cloud, key, secret, carpeta: v("CLOUDINARY_CARPETA").replace(/^\/+|\/+$/g, "") || "bandeja-whatsapp" };
}
// Firma de Cloudinary: parámetros ordenados "a=1&b=2" + secret, en SHA-1 (hexadecimal)
export async function firmaNube(params: Record<string, string | number>, secret: string): Promise<string> {
  const base = Object.keys(params).filter((k) => params[k] !== "" && params[k] != null).sort().map((k) => `${k}=${params[k]}`).join("&") + secret;
  const h = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(base));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const idNube = () => crypto.randomUUID().replace(/-/g, "");
export const urlNube = (n: { cloud: string }, recurso: string, transf: string, publicId: string, ext: string) =>
  `https://res.cloudinary.com/${n.cloud}/${recurso}/upload/${transf ? transf + "/" : ""}${publicId}.${ext}`;

// Sube un archivo desde la función (firmado) y devuelve su dirección
export async function subirANube(n: Nube, archivo: Blob, recurso: "image" | "video", publicId: string, pedir: typeof fetch = fetch, ahora = Date.now()) {
  const timestamp = Math.floor(ahora / 1000);
  const fd = new FormData();
  fd.append("file", archivo);
  fd.append("api_key", n.key);
  fd.append("public_id", publicId);
  fd.append("timestamp", String(timestamp));
  fd.append("signature", await firmaNube({ public_id: publicId, timestamp }, n.secret));
  const r = await pedir(`https://api.cloudinary.com/v1_1/${n.cloud}/${recurso}/upload`, { method: "POST", body: fd });
  // deno-lint-ignore no-explicit-any
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.secure_url) throw new Error(`Cloudinary no aceptó el archivo (${r.status}): ${j?.error?.message ?? "sin detalle"}`);
  return { url: String(j.secure_url), publicId: String(j.public_id ?? publicId), recurso };
}

// Cómo pedirle a Cloudinary la versión que WhatsApp acepta:
//  foto: JPG de hasta 2048 px (WhatsApp: hasta 5 MB);
//  video: MP4 H.264 + AAC liviano, como la calidad estándar de WhatsApp: hasta 848 px de lado
//  (480p) y 1000 kbps de imagen, así un video de 30 s llega pesando unos 4 MB aunque el iPhone
//  lo haya grabado en 4K. Si es largo, baja el bitrate (y a 640 px) para que entre en 16 MB.
//  Perfil Baseline: Meta rechaza (error 131053, "file scrutiny") los H.264 con B-frames, que
//  es lo que arma Cloudinary con el perfil Main.
export const MAX_VIDEO_SEG = 10 * 60;
export const VIDEO_LADO = 848;
export const VIDEO_KBPS = 1000;
export function planFoto(): { transf: string; ext: string; mime: string } {
  return { transf: "f_jpg,q_auto:good,c_limit,w_2048,h_2048", ext: "jpg", mime: "image/jpeg" };
}
export function planVideo(segundos: number): { transf: string; ext: string; mime: string; kbps: number } | { error: string } {
  if (!(segundos > 0)) return { error: "No se sabe cuánto dura el video" };
  if (segundos > MAX_VIDEO_SEG) return { error: "El video dura más de 10 minutos: WhatsApp solo acepta 16 MB y se vería muy mal. Mandá uno más corto." };
  const presupuesto = 14.5 * 1024 * 1024 * 8 / 1000;            // kilobits que entran con margen en 16 MB
  const total = presupuesto / Math.ceil(segundos);
  const kbps = Math.min(VIDEO_KBPS, Math.floor(total - 160));    // 160 kbps quedan para el audio y el contenedor
  if (kbps < 250) return { error: "El video es muy largo para mandarlo por WhatsApp con buena calidad. Mandá uno más corto." };
  const lado = kbps >= 700 ? VIDEO_LADO : 640;
  return { transf: `vc_h264:baseline:3.1,ac_aac,br_${kbps}k,c_limit,w_${lado},h_${lado}`, ext: "mp4", mime: "video/mp4", kbps };
}
// ¿Es un MP4 terminado? La primera vez que se pide un video, Cloudinary lo entrega "en vivo"
// mientras lo comprime: un MP4 en pedazos (moof) que Meta rechaza. WhatsApp además pide el
// índice (moov) antes de los datos (mdat). Se recorren solo las cajas de primer nivel.
export function mp4Completo(b: Uint8Array): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 0, moov = false;
  while (pos + 8 <= b.length) {
    let largo = v.getUint32(pos);
    const tipo = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
    if (largo === 1) { if (pos + 16 > b.length) return false; largo = Number(v.getBigUint64(pos + 8)); }
    else if (largo === 0) largo = b.length - pos;
    if (largo < 8) return false;
    if (tipo === "moof") return false;
    if (tipo === "moov") moov = true;
    if (tipo === "mdat") return moov;
    pos += largo;
  }
  return moov;
}
export class NubePendiente extends Error {}
// Baja la versión preparada; si Cloudinary todavía la está procesando (423) o la manda a medio
// hacer (revisar = false), espera y reintenta. Si no llega a tiempo, NubePendiente.
export async function bajarDeNube(url: string, pedir: typeof fetch = fetch, esperar = (ms: number) => new Promise((r) => setTimeout(r, ms)), intentos = 18, revisar?: (b: Uint8Array) => boolean): Promise<Blob> {
  for (let i = 0; i < intentos; i++) {
    const r = await pedir(url);
    if (r.status === 423) { await esperar(5000); continue; }
    if (!r.ok) throw new Error(`Cloudinary no pudo preparar el archivo (${r.status}${r.headers.get("x-cld-error") ? ": " + r.headers.get("x-cld-error") : ""})`);
    const b = await r.blob();
    if (revisar && !revisar(new Uint8Array(await b.arrayBuffer()))) { await esperar(5000); continue; }
    return b;
  }
  throw new NubePendiente("Cloudinary todavía está comprimiendo el video");
}

// Baja un archivo de Meta y lo guarda en Cloudinary
export async function copiarDeMetaANube(cfg: { token: string; version: string }, nube: Nube, mediaId: string, recurso: "image" | "video", pedir: typeof fetch = fetch) {
  const auth = { Authorization: `Bearer ${cfg.token}` };
  const info = await pedir(`https://graph.facebook.com/${cfg.version}/${mediaId}`, { headers: auth });
  // deno-lint-ignore no-explicit-any
  const j: any = await info.json().catch(() => ({}));
  if (!info.ok || !j.url) throw new Error("Meta ya no tiene ese archivo");
  const arch = await pedir(j.url, { headers: auth });
  if (!arch.ok) throw new Error("No se pudo bajar el archivo de Meta");
  const datos = await arch.blob();
  return await subirANube(nube, new Blob([datos], { type: j.mime_type ?? datos.type }), recurso, `${nube.carpeta}/entrantes/${idNube()}`, pedir);
}

export async function manejarPanel(req: Request, d: DepsPanel): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "Falta iniciar sesión" }, 401);
  const yo = await d.vendedor(jwt);
  if (!yo) return json({ error: "Sesión inválida o vencida. Volvé a ingresar." }, 401);
  if (!yo.activo) return json({ error: "No tenés acceso a la bandeja" }, 403);
  if (!/^v\d+\.\d+$/.test(d.cfg.version) || !d.cfg.token) return json({ error: "Faltan los secretos WA_TOKEN o WA_GRAPH_VERSION" }, 500);

  // JSON para texto y archivos; multipart/form-data para mandar un adjunto
  let body: Obj = {};
  let archivo: File | null = null;
  if ((req.headers.get("Content-Type") ?? "").includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    if (!fd) return json({ error: "No se pudo leer el archivo" }, 400);
    body = { accion: fd.get("accion"), telefono: fd.get("telefono"), texto: fd.get("texto") ?? "", voz: fd.get("voz") === "1" };
    const a = fd.get("archivo");
    archivo = a && typeof a !== "string" ? (a as File) : null;
  } else body = await req.json().catch(() => ({}));
  const pedir = d.pedir ?? fetch;

  // Controles comunes para escribirle al cliente
  async function puedeEscribir(telefono: string): Promise<{ error: Response } | { numero: string; ahora: number }> {
    const chat = await d.chat(telefono);
    if (!chat) return { error: json({ error: "No existe esa charla" }, 404) };
    const supervisor = yo!.rol === "supervisor" || yo!.rol === "admin";
    if (chat.estado !== "humano") return { error: json({ error: "La charla no está a cargo de una persona" }, 409) };
    if (chat.asignado_a !== yo!.id && !supervisor) return { error: json({ error: "Primero tomá la charla" }, 403) };
    const ahora = d.ahora ? d.ahora() : Date.now();
    if (!chat.ultimo_entrante_en || ahora - new Date(chat.ultimo_entrante_en).getTime() > VENTANA_MS)
      return { error: json({ error: "Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp solo deja escribirle con una plantilla aprobada" }, 409) };
    const numero = (await d.numeroNegocio(telefono)) || d.cfg.phoneNumberId;
    if (!numero) return { error: json({ error: "No sé desde qué número contestar (falta WA_PHONE_NUMBER_ID)" }, 500) };
    return { numero, ahora };
  }

  if (body.accion === "enviar") {
    const telefono = String(body.telefono ?? "");
    const texto = String(body.texto ?? "").trim();
    if (!texto) return json({ error: "El mensaje está vacío" }, 400);
    if (texto.length > MAX_TEXTO) return json({ error: "El mensaje es demasiado largo (máximo 4.096 caracteres)" }, 400);
    const ok = await puedeEscribir(telefono);
    if ("error" in ok) return ok.error;
    let wamid: string | null;
    try { wamid = await enviarMensaje(d, ok.numero, telefono, () => ({ type: "text", text: { body: texto, preview_url: false } })); }
    catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 502); }
    if (wamid) {
      await d.guardarSaliente({
        wamid, telefono, direccion: "saliente", tipo: "text", texto, enviado_en: new Date(ok.ahora).toISOString(),
        numero_negocio: ok.numero, autor: yo.id, crudo: {},
      });
    }
    return json({ ok: true, wamid });
  }

  if (body.accion === "adjunto") {
    const telefono = String(body.telefono ?? "");
    const pie = String(body.texto ?? "").trim();
    if (!archivo || !archivo.size) return json({ error: "Falta el archivo" }, 400);
    const nombre = (archivo.name || "archivo").replace(/[\\/\r\n]/g, "_").slice(0, 120);
    const t = tipoAdjunto(archivo.type, nombre);
    if (!t) return json({ error: "WhatsApp no acepta ese tipo de archivo. Probá con JPG, PNG, PDF, Word, Excel, PowerPoint, MP4 o audio." }, 415);
    if (archivo.size > t.max) return json({ error: `El archivo es muy grande: el máximo para este tipo es ${t.max / MB} MB` }, 413);
    if (pie.length > MAX_PIE) return json({ error: "El texto que acompaña al archivo es demasiado largo (máximo 1.024 caracteres)" }, 400);
    const ok = await puedeEscribir(telefono);
    if ("error" in ok) return ok.error;
    const mime = archivo.type.split(";")[0].trim().toLowerCase();
    // Nota de voz: WhatsApp la muestra como grabada en el momento solo si es Ogg/Opus y va con "voice": true
    const voz = body.voz === true;
    if (voz && mime !== "audio/ogg") return json({ error: "La nota de voz tiene que ser Ogg/Opus" }, 400);
    let mediaId: string, wamid: string | null;
    try {
      mediaId = await subirArchivo(d, ok.numero, archivo, nombre, mime);
      wamid = await enviarMensaje(d, ok.numero, telefono, () => {
        const m: Obj = { id: mediaId };
        if (pie && t.tipo !== "audio") m.caption = pie;
        if (voz) m.voice = true;
        if (t.tipo === "document") m.filename = nombre;
        return { type: t.tipo, [t.tipo]: m };
      });
    } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 502); }
    if (wamid) {
      await d.guardarSaliente({
        wamid, telefono, direccion: "saliente", tipo: t.tipo, texto: voz ? "Nota de voz" : pie || nombre, media_id: mediaId,
        media_tipo: voz ? "audio/ogg; codecs=opus" : mime,
        enviado_en: new Date(ok.ahora).toISOString(), numero_negocio: ok.numero, autor: yo.id, crudo: voz ? { archivo: nombre, voz: true } : { archivo: nombre, pie },
      });
    }
    return json({ ok: true, wamid, media_id: mediaId, tipo: t.tipo, voz });
  }

  // ---------- Cloudinary ----------
  const nube = d.nube ?? null;
  if (body.accion === "nube_estado") return json({ activo: !!nube });

  // Firma para que el navegador suba la foto o el video directo a Cloudinary (sin pasar por acá)
  if (body.accion === "firma") {
    if (!nube) return json({ error: "Cloudinary no está configurado" }, 503);
    const recurso = body.recurso === "video" ? "video" : body.recurso === "image" ? "image" : "";
    if (!recurso) return json({ error: "Tipo de archivo inválido" }, 400);
    const ok = await puedeEscribir(String(body.telefono ?? ""));
    if ("error" in ok) return ok.error;
    const public_id = `${nube.carpeta}/salientes/${idNube()}`;
    const timestamp = Math.floor(ok.ahora / 1000);
    return json({
      url: `https://api.cloudinary.com/v1_1/${nube.cloud}/${recurso}/upload`, api_key: nube.key, public_id, timestamp,
      signature: await firmaNube({ public_id, timestamp }, nube.secret),
    });
  }

  // Manda al cliente una foto o un video que ya está en Cloudinary, en la versión que acepta WhatsApp
  if (body.accion === "adjunto_nube") {
    if (!nube) return json({ error: "Cloudinary no está configurado" }, 503);
    const telefono = String(body.telefono ?? "");
    const pie = String(body.texto ?? "").trim();
    const publicId = String(body.public_id ?? "");
    const recurso = body.recurso === "video" ? "video" : body.recurso === "image" ? "image" : "";
    const nombre = String(body.nombre ?? "archivo").replace(/[\\/\r\n]/g, "_").slice(0, 120);
    const propio = new RegExp("^" + nube.carpeta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/salientes/[a-f0-9]{32}$");
    if (!recurso || !propio.test(publicId)) return json({ error: "Archivo inválido" }, 400);
    if (pie.length > MAX_PIE) return json({ error: "El texto que acompaña al archivo es demasiado largo (máximo 1.024 caracteres)" }, 400);
    const plan = recurso === "image" ? planFoto() : planVideo(Number(body.segundos));
    if ("error" in plan) return json({ error: plan.error }, 400);
    const ok = await puedeEscribir(telefono);
    if ("error" in ok) return ok.error;
    const url = urlNube(nube, recurso, plan.transf, publicId, plan.ext);
    let mediaId: string, wamid: string | null;
    try {
      const listo = await bajarDeNube(url, pedir, d.esperar as never, recurso === "video" ? 16 : 18, recurso === "video" ? mp4Completo : undefined);
      if (listo.size > (recurso === "image" ? 5 : 16) * MB) return json({ error: `Quedó en ${(listo.size / MB).toFixed(1)} MB y WhatsApp no lo acepta. Probá con uno más corto.` }, 413);
      const nombreFinal = nombre.replace(/\.[^.]*$/, "") + "." + plan.ext;
      mediaId = await subirArchivo(d, ok.numero, listo, nombreFinal, plan.mime);
      const tipo = recurso === "image" ? "image" : "video";
      wamid = await enviarMensaje(d, ok.numero, telefono, () => ({ type: tipo, [tipo]: pie ? { id: mediaId, caption: pie } : { id: mediaId } }));
    } catch (e) {
      // Video largo: todavía se está comprimiendo; la bandeja vuelve a pedirlo en unos segundos
      if (e instanceof NubePendiente) return json({ pendiente: true });
      return json({ error: e instanceof Error ? e.message : String(e) }, 502);
    }
    if (wamid) {
      await d.guardarSaliente({
        wamid, telefono, direccion: "saliente", tipo: recurso, texto: pie || nombre, media_id: mediaId, media_tipo: plan.mime,
        media_url: url, media_nube: publicId, media_recurso: recurso,
        enviado_en: new Date(ok.ahora).toISOString(), numero_negocio: ok.numero, autor: yo.id, crudo: { archivo: nombre, pie, nube: true },
      });
    }
    return json({ ok: true, wamid, media_id: mediaId, tipo: recurso, media_url: url, media_nube: publicId });
  }

  // Guarda en Cloudinary una foto o un video que mandó el cliente (Meta los borra a los pocos días)
  if (body.accion === "guardar_nube") {
    if (!nube || !d.mensaje || !d.guardarMedio) return json({ error: "Cloudinary no está configurado" }, 503);
    const m = await d.mensaje(String(body.wamid ?? ""));
    if (!m) return json({ error: "No existe ese mensaje" }, 404);
    if (m.media_url) return json({ media_url: m.media_url });
    const recurso = m.tipo === "video" ? "video" : m.tipo === "image" || m.tipo === "sticker" ? "image" : "";
    if (!recurso || !m.media_id) return json({ error: "Ese mensaje no tiene foto ni video" }, 400);
    try {
      const copia = await copiarDeMetaANube(d.cfg, nube, m.media_id, recurso, pedir);
      await d.guardarMedio(m.wamid, { media_url: copia.url, media_nube: copia.publicId, media_recurso: recurso });
      return json({ media_url: copia.url, media_nube: copia.publicId });
    } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 502); }
  }

  if (body.accion === "archivo") {
    const id = String(body.media_id ?? "");
    if (!/^\d+$/.test(id)) return json({ error: "Archivo inválido" }, 400);
    const auth = { Authorization: `Bearer ${d.cfg.token}` };
    const info = await pedir(`https://graph.facebook.com/${d.cfg.version}/${id}`, { headers: auth });
    const j: Obj = await info.json().catch(() => ({}));
    if (!info.ok || !j.url) return json({ error: "Meta ya no tiene ese archivo (se guardan unos 30 días)" }, 404);
    const arch = await pedir(j.url, { headers: auth });
    if (!arch.ok) return json({ error: "No se pudo bajar el archivo de Meta" }, 502);
    return new Response(arch.body, { headers: { ...CORS, "Content-Type": j.mime_type ?? arch.headers.get("Content-Type") ?? "application/octet-stream" } });
  }

  return json({ error: "Acción desconocida" }, 400);
}

// ---------- Servidor (solo en Supabase) ----------
// deno-lint-ignore no-explicit-any
const D = (globalThis as any).Deno;
if (D && D.serve) {
  // deno-lint-ignore no-explicit-any
  let admin: any = null;
  const base = async () => {
    if (admin) return admin;
    const { createClient } = await import("jsr:@supabase/supabase-js@2");
    const service = D.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(D.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (!service) throw new Error("La función no tiene la clave de servicio configurada");
    admin = createClient(D.env.get("SUPABASE_URL"), service, { auth: { persistSession: false } });
    return admin;
  };
  const g = (n: string) => (D.env.get(n) ?? "").trim();
  D.serve(async (req: Request) => {
    try {
      const sb = await base();
      return await manejarPanel(req, {
        cfg: { token: g("WA_TOKEN"), version: g("WA_GRAPH_VERSION"), phoneNumberId: g("WA_PHONE_NUMBER_ID") },
        nube: leerNube(g),
        mensaje: async (wamid) => {
          const { data } = await sb.from("wa_mensajes").select("wamid, tipo, media_id, media_tipo, media_url").eq("wamid", wamid).maybeSingle();
          return data ?? null;
        },
        guardarMedio: async (wamid, campos) => {
          const { error } = await sb.from("wa_mensajes").update(campos).eq("wamid", wamid);
          if (error) throw new Error(error.message);
        },
        // Quién llama: la base valida el token de la cuenta Cindy (Third Party Auth -> Clerk)
        vendedor: async (jwt) => {
          const { createClient } = await import("jsr:@supabase/supabase-js@2");
          const publica = D.env.get("SUPABASE_ANON_KEY") || JSON.parse(D.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}").default;
          const comoUsuario = createClient(D.env.get("SUPABASE_URL"), publica, {
            global: { headers: { Authorization: "Bearer " + jwt } }, auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data, error } = await comoUsuario.rpc("wa_mi_vendedor");
          if (error || !data || !data.clerk_id) return null;
          return { id: data.clerk_id, rol: data.rol, activo: data.activo, nombre: data.nombre };
        },
        chat: async (telefono) => {
          const { data } = await sb.from("wa_chats").select("telefono, estado, asignado_a, ultimo_entrante_en").eq("telefono", telefono).maybeSingle();
          return data ?? null;
        },
        numeroNegocio: async (telefono) => {
          const { data } = await sb.from("wa_mensajes").select("numero_negocio").eq("telefono", telefono).eq("direccion", "entrante")
            .not("numero_negocio", "is", null).order("enviado_en", { ascending: false }).limit(1).maybeSingle();
          return data?.numero_negocio ?? null;
        },
        guardarSaliente: async (fila) => {
          const { error } = await sb.from("wa_mensajes").insert(fila);
          if (error) throw new Error(error.message);
          await sb.from("wa_chats").update({ actualizado_en: new Date().toISOString() }).eq("telefono", fila.telefono);
        },
      });
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  });
}
