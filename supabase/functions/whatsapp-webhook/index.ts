// =====================================================================
//  Edge Function: whatsapp-webhook (bot de personalizados de Cindy Mayorista).
//  Recibe los avisos de la API oficial de WhatsApp (Cloud API de Meta).
//
//  GET   Meta verifica la URL una vez, al configurar el webhook: si el token
//        coincide con WA_VERIFY_TOKEN se devuelve hub.challenge.
//  POST  Meta manda mensajes y estados. Se valida la firma X-Hub-Signature-256
//        con la clave secreta de la app (WA_APP_SECRET) sobre el cuerpo tal
//        cual llegó, se guarda todo con wa_guardar_eventos (sin duplicados) y
//        se responde 200. Si la base falla se responde 500 y Meta reintenta.
//
//  Fase 4: el motor de conversación sigue el guion de personalizados (11 pasos)
//  y guarda en wa_chats el paso, las respuestas y el estado (bot, humano o
//  cerrado). Con WA_ECO=1 contesta solo "Recibido" (modo de prueba de la fase 3).
//
//  Secretos de la función (Supabase -> Edge Functions -> Secrets):
//    WA_VERIFY_TOKEN     texto inventado por nosotros, el mismo que se carga en Meta
//    WA_APP_SECRET       clave secreta de la app (Meta -> Configuración de la app -> Básica)
//    WA_TOKEN            token de acceso (temporal de 24 h para probar; después, el del usuario del sistema)
//    WA_GRAPH_VERSION    versión de la API que muestra el ejemplo de Meta (por ejemplo "vNN.0")
//    WA_PHONE_NUMBER_ID  opcional: si está, se ignoran los avisos de otros números
//    WA_ECO              opcional: "1" para contestar solo "Recibido" en vez del guion
//    WA_CATALOGO_URL     opcional: link al PDF del catálogo; si no está, se usa el de GUION.md (Storage, bucket "bot")
//  Textos del guion: GUION.md, publicado en Storage (bucket público "bot", archivo guion.md).
//  "Verify JWT" va APAGADO: Meta no manda un JWT de Supabase; la firma lo reemplaza.
//
//  La lógica está exportada para probarla en la PC con `npm test` (sin Deno).
// =====================================================================

export const TEXTO_ECO = "Recibido. Esto es una prueba del bot de Cindy Mayorista.";

export type MensajeWA = {
  wamid: string;
  telefono: string;
  nombre: string;
  direccion: "entrante" | "saliente";
  tipo: string;
  texto: string | null;
  opcion_id: string | null;
  media_id: string | null;
  media_tipo: string | null;
  enviado_en: string;
  numero_negocio: string | null;
  crudo: unknown;
};
export type EstadoWA = { wamid: string; estado: string; en: string; telefono: string | null; errores: unknown };
export type Config = {
  verifyToken: string;
  appSecret: string;
  token: string;
  version: string;
  phoneNumberId: string;
  eco: boolean;
  catalogoUrl: string;
  supabaseUrl: string;
};
export type Deps = {
  guardar: (mensajes: MensajeWA[], estados: EstadoWA[]) => Promise<string[]>;
  pedir?: typeof fetch;
  leerChat?: (telefono: string) => Promise<EstadoChat>;
  // previo: el estado que tenía al leerla. Devuelve false si mientras tanto cambió (por ejemplo, la tomó un vendedor).
  guardarChat?: (telefono: string, chat: EstadoChat, previo?: EstadoChat["estado"]) => Promise<boolean | void>;
  leerGuion?: () => Promise<string | null>;
  log?: (...datos: unknown[]) => void;
  // Guarda en Cloudinary (en segundo plano) las fotos y videos nuevos de los clientes
  copiarMedio?: (m: MensajeWA) => void;
};

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
const esObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(esObj) : []);
const txt = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

// WhatsApp manda la hora como segundos desde 1970, en texto
export function horaWA(v: unknown): string {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString();
}

export function leerConfig(get: (nombre: string) => string | undefined): Config {
  const g = (n: string) => (get(n) ?? "").trim();
  return {
    verifyToken: g("WA_VERIFY_TOKEN"),
    appSecret: g("WA_APP_SECRET"),
    token: g("WA_TOKEN"),
    version: g("WA_GRAPH_VERSION"),
    phoneNumberId: g("WA_PHONE_NUMBER_ID"),
    eco: g("WA_ECO") === "1",
    catalogoUrl: g("WA_CATALOGO_URL"),
    supabaseUrl: g("SUPABASE_URL"),
  };
}

const respuesta = (cuerpo: string, status = 200) =>
  new Response(cuerpo, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// ---------- GET: verificación de la URL ----------
export function verificarSuscripcion(url: URL, verifyToken: string): Response {
  const modo = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const desafio = url.searchParams.get("hub.challenge") ?? "";
  if (verifyToken && modo === "subscribe" && token === verifyToken) return respuesta(desafio);
  return respuesta("Token de verificación incorrecto", 403);
}

// ---------- POST: firma ----------
const aHex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

export async function firmaValida(cuerpo: string, cabecera: string | null, secreto: string): Promise<boolean> {
  if (!secreto || !cabecera || !cabecera.startsWith("sha256=")) return false;
  const recibida = cabecera.slice(7).trim().toLowerCase();
  const enc = new TextEncoder();
  const clave = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esperada = aHex(await crypto.subtle.sign("HMAC", clave, enc.encode(cuerpo)));
  if (recibida.length !== esperada.length) return false;
  let dif = 0;
  for (let i = 0; i < esperada.length; i++) dif |= esperada.charCodeAt(i) ^ recibida.charCodeAt(i);
  return dif === 0;
}

// ---------- POST: qué trajo el aviso ----------
const ARCHIVOS = ["image", "document", "audio", "video", "sticker"];

function leerMensaje(msg: Obj, nombres: Map<string, string>, numero: string | null): MensajeWA | null {
  const wamid = txt(msg.id), telefono = txt(msg.from);
  if (!wamid || !telefono) return null;
  const tipo = txt(msg.type) ?? "desconocido";
  let texto: string | null = null, opcion: string | null = null, mediaId: string | null = null, mediaTipo: string | null = null;
  if (tipo === "text") {
    texto = txt(msg.text?.body);
  } else if (tipo === "interactive") {
    const r = esObj(msg.interactive?.button_reply) ? msg.interactive.button_reply
      : esObj(msg.interactive?.list_reply) ? msg.interactive.list_reply : null;
    if (r) { texto = txt(r.title); opcion = txt(r.id); }
  } else if (tipo === "button") {
    // respuesta rápida de una plantilla
    texto = txt(msg.button?.text); opcion = txt(msg.button?.payload);
  } else if (ARCHIVOS.includes(tipo)) {
    const a = esObj(msg[tipo]) ? msg[tipo] : {};
    mediaId = txt(a.id); mediaTipo = txt(a.mime_type);
    texto = txt(a.caption) ?? txt(a.filename);
  }
  return {
    wamid, telefono, nombre: nombres.get(telefono) ?? "", direccion: "entrante", tipo, texto,
    opcion_id: opcion, media_id: mediaId, media_tipo: mediaTipo, enviado_en: horaWA(msg.timestamp),
    numero_negocio: numero, crudo: msg,
  };
}

export function extraerEventos(payload: unknown, soloNumero = ""): { mensajes: MensajeWA[]; estados: EstadoWA[] } {
  const mensajes: MensajeWA[] = [], estados: EstadoWA[] = [];
  if (!esObj(payload) || payload.object !== "whatsapp_business_account") return { mensajes, estados };
  for (const entrada of lista(payload.entry)) {
    for (const cambio of lista(entrada.changes)) {
      if (cambio.field !== "messages" || !esObj(cambio.value)) continue;
      const v = cambio.value;
      const numero = txt(v.metadata?.phone_number_id);
      if (soloNumero && numero !== soloNumero) continue;
      const nombres = new Map<string, string>();
      for (const c of lista(v.contacts)) {
        const id = txt(c.wa_id), nom = txt(c.profile?.name);
        if (id && nom) nombres.set(id, nom);
      }
      for (const msg of lista(v.messages)) {
        const m = leerMensaje(msg, nombres, numero);
        if (m) mensajes.push(m);
      }
      for (const s of lista(v.statuses)) {
        const wamid = txt(s.id), estado = txt(s.status);
        if (!wamid || !estado) continue;
        estados.push({ wamid, estado, en: horaWA(s.timestamp), telefono: txt(s.recipient_id), errores: s.errors ?? null });
      }
    }
  }
  return { mensajes, estados };
}

// ---------- Envío ----------
// Lo que el bot manda. Límites de WhatsApp: botones hasta 3 (título de 20 caracteres),
// listas hasta 10 filas (título de 24), botón de la lista de 20, cuerpo de 1024.
export type Opcion = { id: string; titulo: string };
export type Salida =
  | { tipo: "texto"; cuerpo: string }
  | { tipo: "botones"; cuerpo: string; opciones: Opcion[] }
  | { tipo: "lista"; cuerpo: string; boton: string; opciones: Opcion[] }
  | { tipo: "documento"; link: string; nombre: string; pie?: string };

export function armarMensaje(para: string, s: Salida): Obj {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
  if (s.tipo === "texto") return { ...base, type: "text", text: { body: s.cuerpo, preview_url: false } };
  if (s.tipo === "botones") {
    return { ...base, type: "interactive", interactive: { type: "button", body: { text: s.cuerpo },
      action: { buttons: s.opciones.map((o) => ({ type: "reply", reply: { id: o.id, title: o.titulo } })) } } };
  }
  if (s.tipo === "lista") {
    return { ...base, type: "interactive", interactive: { type: "list", body: { text: s.cuerpo },
      action: { button: s.boton, sections: [{ title: "Opciones", rows: s.opciones.map((o) => ({ id: o.id, title: o.titulo })) }] } } };
  }
  return { ...base, type: "document", document: { link: s.link, filename: s.nombre, ...(s.pie ? { caption: s.pie } : {}) } };
}

export function armarTexto(para: string, cuerpo: string): Obj {
  return armarMensaje(para, { tipo: "texto", cuerpo });
}

// Texto que queda guardado en la base para cada mensaje del bot
export const textoSalida = (s: Salida): string =>
  s.tipo === "documento" ? `[documento] ${s.nombre}` : s.tipo === "texto" ? s.cuerpo
  : s.cuerpo + "\n" + s.opciones.map((o) => "· " + o.titulo).join("\n");

type CfgEnvio = { token: string; version: string; phoneNumberId: string };

export async function enviarMensaje(cfg: CfgEnvio, para: string, s: Salida, pedir: typeof fetch = fetch): Promise<string | null> {
  if (!/^v\d+\.\d+$/.test(cfg.version)) throw new Error("WA_GRAPH_VERSION tiene que tener la forma vNN.0");
  if (!cfg.token) throw new Error("Falta el secreto WA_TOKEN");
  if (!cfg.phoneNumberId) throw new Error("Falta el phone_number_id del número que envía");
  const r = await pedir(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(armarMensaje(para, s)),
  });
  const j: Obj = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Meta respondió ${r.status}: ${j?.error?.message ?? "sin detalle"}`);
  return txt(j?.messages?.[0]?.id);
}

export function enviarTexto(cfg: CfgEnvio, para: string, cuerpo: string, pedir: typeof fetch = fetch): Promise<string | null> {
  return enviarMensaje(cfg, para, { tipo: "texto", cuerpo }, pedir);
}

// Celulares argentinos: WhatsApp los manda como 549 + característica + número, pero la lista de
// destinatarios del número de prueba de Meta los guarda como 54 + característica + 15 + número.
// Si Meta rechaza con #131030 ("not in allowed list"), se prueba con ese formato. La característica
// puede tener 2, 3 o 4 dígitos, así que se arman las tres variantes (primero la de 3, la más común).
export function variantesAR(tel: string): string[] {
  const m = /^549(\d{10})$/.exec(tel);
  if (!m) return [];
  const resto = m[1];
  return [3, 2, 4].map((n) => "54" + resto.slice(0, n) + "15" + resto.slice(n));
}

// Devuelve el id del mensaje y el número que funcionó (para no volver a probar variantes en la misma charla)
async function enviarConReintento(cfg: CfgEnvio, para: string, s: Salida, pedir?: typeof fetch): Promise<{ id: string | null; para: string }> {
  try {
    return { id: await enviarMensaje(cfg, para, s, pedir), para };
  } catch (e) {
    const msj = e instanceof Error ? e.message : String(e);
    const variantes = msj.includes("131030") ? variantesAR(para) : [];
    if (!variantes.length) throw e;
    let ultimo: unknown = e;
    for (const v of variantes) {
      try { return { id: await enviarMensaje(cfg, v, s, pedir), para: v }; } catch (e2) { ultimo = e2; }
    }
    throw ultimo;
  }
}

// ---------- Guion (textos editables en GUION.md) ----------
// El orden de los pasos y la lógica están en el código; los textos y los nombres de las opciones salen
// de GUION.md. La función lee la versión publicada en Supabase Storage (bucket "bot", guion.md) y, si no
// está o tiene errores, usa la copia de abajo (GUION_BASE), que se actualiza con `npm run guion`.

// Opciones de cada pregunta: el id es fijo (lo usa la lógica); el texto sale del guion, en el mismo orden
export const IDS: Record<string, string[]> = {
  "cliente que vuelve": ["vu_si", "vu_no"],
  "para quien": ["pq_empresa", "pq_revender", "pq_mi"],
  "productos": ["pr_valijas", "pr_mochilas", "pr_termicos", "pr_accesorios", "pr_gorros", "pr_no_se"],
  "productos: sumar otro": ["pr_listo"],
  "logo": ["lo_ahora", "lo_despues", "lo_no"],
};
const LISTAS = new Set(["productos", "productos: sumar otro"]); // el resto son botones (Cantidad y Fecha se escriben libres)

// Todas las secciones que tiene que tener el guion (título sin tildes ni mayúsculas)
const SECCIONES = [
  "saludo", "cliente que vuelve", "para quien", "respuesta para revender", "respuesta para mi", "empresa", "ciudad",
  "catalogo", "productos", "productos: sumar otro", "cantidad", "fecha", "logo", "logo: esperando el archivo",
  "logo: recibido", "logo: lo manda despues", "logo: no tiene", "logo: todavia no llego", "condiciones",
  "pase al equipo", "pase al equipo fuera de horario", "pase por pedido de asesor", "pase a un vendedor al inicio", "pase porque no entiende",
  "espera en horario", "espera fuera de horario", "no entendi un texto", "no entendi una opcion",
];

export type Guion = {
  textos: Record<string, string>;
  opciones: Record<string, Opcion[]>;
  catalogo: string;          // nombre de archivo en Storage, link completo o vacío
  nombreCatalogo: string;
  horario: { desde: number; hasta: number; texto: string }; // minutos desde las 0:00
  palabrasAsesor: string[];
  textoAnuncio: string;
  botonLista: string;
};

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function leerGuion(md: string): { guion: Guion | null; errores: string[] } {
  const errores: string[] = [];
  const secciones = new Map<string, string[]>();
  let actual: string | null = null;
  for (const linea of md.replace(/\r/g, "").split("\n")) {
    if (/^##\s+/.test(linea)) { actual = sinTildes(linea.replace(/^##\s+/, "")); secciones.set(actual, []); continue; }
    if (/^#\s/.test(linea) || /^\s*>/.test(linea) || actual === null) continue;
    secciones.get(actual)!.push(linea);
  }
  const cuerpo = (k: string) => (secciones.get(k) ?? []).filter((l) => !/^\s*-\s/.test(l)).join("\n").trim();
  const items = (k: string) => (secciones.get(k) ?? []).filter((l) => /^\s*-\s/.test(l)).map((l) => l.replace(/^\s*-\s+/, "").trim());

  // Configuración: "- Clave: valor"
  const cfg = new Map<string, string>();
  for (const it of items("configuracion")) {
    const i = it.indexOf(":");
    if (i > 0) cfg.set(sinTildes(it.slice(0, i)), it.slice(i + 1).trim());
  }
  const horario = (cfg.get("horario de atencion") ?? "09:00 a 16:50");
  const h = /^(\d{1,2}):(\d{2})\s*a\s*(\d{1,2}):(\d{2})$/.exec(horario);
  if (!h) errores.push(`Configuración: "Horario de atención" tiene que ser como 09:00 a 16:50 (dice "${horario}")`);
  const palabras = (cfg.get("palabras para pedir una persona") ?? "asesor").split(",").map((p) => sinTildes(p)).filter(Boolean);
  const botonLista = cfg.get("boton de las listas") ?? "Ver opciones";
  if (botonLista.length > 20) errores.push(`Configuración: "Botón de las listas" tiene más de 20 caracteres`);

  const textos: Record<string, string> = {};
  const opciones: Record<string, Opcion[]> = {};
  for (const k of SECCIONES) {
    if (!secciones.has(k)) { errores.push(`Falta la sección "## ${k}"`); continue; }
    const t = cuerpo(k);
    if (!t) errores.push(`La sección "${k}" no tiene texto`);
    if (t.length > 1024) errores.push(`La sección "${k}" tiene más de 1.024 caracteres`);
    textos[k] = t;
    if (IDS[k]) {
      const its = items(k);
      if (its.length !== IDS[k].length) errores.push(`"${k}" tiene que tener ${IDS[k].length} opciones (tiene ${its.length})`);
      const max = LISTAS.has(k) ? 24 : 20;
      for (const t2 of its) if (t2.length > max) errores.push(`"${k}": la opción "${t2}" tiene más de ${max} caracteres`);
      const vistos = new Set(its.map(sinTildes));
      if (vistos.size !== its.length) errores.push(`"${k}": hay opciones repetidas`);
      opciones[k] = IDS[k].map((id, i) => ({ id, titulo: its[i] ?? "" }));
    }
  }
  if (errores.length) return { guion: null, errores };
  return {
    guion: {
      textos, opciones,
      catalogo: cfg.get("catalogo") ?? "",
      nombreCatalogo: cfg.get("nombre del catalogo") || "Catálogo.pdf",
      horario: { desde: Number(h![1]) * 60 + Number(h![2]), hasta: Number(h![3]) * 60 + Number(h![4]), texto: `${Number(h![1])}:${h![2]} a ${Number(h![3])}:${h![4]}` },
      palabrasAsesor: palabras,
      textoAnuncio: sinTildes(cfg.get("texto del anuncio") ?? ""),
      botonLista,
    },
    errores,
  };
}

// ---------- Motor de conversación ----------
// Función pura: recibe el estado del chat, el mensaje del cliente y el guion; devuelve el estado nuevo y lo
// que hay que mandar. No toca la base ni WhatsApp, así se prueba entera en la PC.
export type EstadoChat = { paso: string | null; datos: Obj; estado: "bot" | "humano" | "cerrado" };
export type Entrada = { tipo: string; texto: string | null; opcion_id: string | null; media_id: string | null; media_tipo: string | null };
export type Resultado = EstadoChat & { salidas: Salida[]; evento: null | "derivado" | "parcial" | "mayorista" | "particular" };

// Horario de atención: lunes a viernes, hora de Buenos Aires (UTC-3, sin horario de verano)
export function enHorario(ahora: Date, desde = 9 * 60, hasta = 16 * 60 + 50): boolean {
  const ba = new Date(ahora.getTime() - 3 * 3600e3);
  const dia = ba.getUTCDay(), min = ba.getUTCHours() * 60 + ba.getUTCMinutes();
  return dia >= 1 && dia <= 5 && min >= desde && min <= hasta;
}

// Cantidad escrita por el cliente ("150", "1.000", "2 mil", "entre 50 y 100"): el número más grande, o null
export const MINIMO_UNIDADES = 20;
export function leerCantidad(texto: string): number | null {
  const s = sinTildes(texto).replace(/(\d)\.(?=\d{3}\b)/g, "$1");
  const nums: number[] = [];
  for (const m of s.matchAll(/(\d+(?:,\d+)?)\s*(mil\b|k\b)?/g)) {
    const n = Number(m[1].replace(",", ".")) * (m[2] ? 1000 : 1);
    if (Number.isFinite(n)) nums.push(n);
  }
  if (!nums.length && /\bmil\b/.test(s)) nums.push(1000);
  return nums.length ? Math.max(...nums) : null;
}
// Rango para priorizar en la bandeja (los mismos ids que tenían los botones de antes)
export function rangoCantidad(n: number | null): string | null {
  if (n == null) return null;
  return n <= 20 ? "ca_20" : n <= 50 ? "ca_50" : n <= 200 ? "ca_200" : n <= 1000 ? "ca_1000" : "ca_mas";
}

// Nombre corto de la empresa: la respuesta a "¿Cómo se llama la empresa y a qué se dedica?" suele traer
// las dos cosas ("Cindy, se dedica a la reventa"); se queda con lo de antes de la coma o del "se dedica"
// Pide hablar con una persona: alguna de las palabras del guion, o "asesor" en cualquiera de sus formas
// (asesor, asesora, asesores, ASESOR, acesor, asezor, asesr...). "Vendedor" (y vendedora, bendedor...) también sirve.
export function pidePersonaEn(texto: string, palabras: string[]): boolean {
  const s = sinTildes(texto);
  if (palabras.some((p) => p && s.includes(p))) return true;
  return s.split(/[^a-zñ0-9]+/).some((w) => (/^a(s|c|z|ss|sc)e(s|z|c|ss)o?r/.test(w) && !/sori[oa]s?$/.test(w)) || /^[bv]en+(de|den)d/.test(w));
}

export function nombreEmpresa(x: unknown): string {
  const s = String(x ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const corte = s.search(/[,;(]|\s[-–—]\s|\s(?:que\s+)?(?:se\s+dedica|nos\s+dedicamos|me\s+dedico|somos|dedicad[ao]s?)\b/i);
  const n = (corte > 0 ? s.slice(0, corte) : s).trim().replace(/[.:]+$/, "");
  return n.length > 40 ? n.slice(0, 40).trim() : n;
}

export function armarFicha(d: Obj, telefono: string): string {
  const v = (x: unknown) => (x == null || x === "" ? "—" : String(x));
  return [
    "🎁 PERSONALIZADOS — nueva consulta",
    `Nombre: ${v(d.nombre)} · Tel: +${telefono}`,
    `Empresa: ${v(d.empresa)} · ${v(d.ciudad)}`,
    ...(d.ocasion ? [`Ocasión: ${v(d.ocasion)}`] : []),
    `Productos: ${v(d.productos)}${d.productos_extra ? " + " + d.productos_extra : ""}`,
    `Cantidad: ${v(d.cantidad)}${d.bajo_minimo ? " (menos del mínimo de " + MINIMO_UNIDADES + ")" : ""} · Para: ${v(d.fecha)}`,
    `Logo: ${v(d.logo)}`,
    `Origen: ${d.origen === "anuncio" ? "Anuncio personalizados" : "Mensaje directo"}`,
  ].join("\n");
}

// Link del catálogo: nombre de archivo → URL pública del bucket "bot" de Supabase Storage
export function linkCatalogo(g: Guion, supabaseUrl = "", override = ""): string {
  if (override) return override;
  if (!g.catalogo) return "";
  if (/^https?:\/\//i.test(g.catalogo)) return g.catalogo;
  return supabaseUrl ? `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/bot/${encodeURIComponent(g.catalogo)}` : "";
}

export function avanzar(chat: EstadoChat, e: Entrada, ahora: Date, g: Guion, catalogoUrl = ""): Resultado {
  const d: Obj = { ...(chat.datos ?? {}) };
  const out: Salida[] = [];
  const res = (paso: string | null, estado: EstadoChat["estado"], evento: Resultado["evento"] = null): Resultado =>
    ({ paso, datos: d, estado, salidas: out, evento });
  const texto = e.texto?.trim() ?? "";
  const abierto = enHorario(ahora, g.horario.desde, g.horario.hasta);

  // Reemplaza {nombre}, {empresa}, {ciudad}, {espera} y {horario}; si no hay nombre, borra también la coma de antes
  const t = (k: string): string => {
    let s = g.textos[k] ?? "";
    s = d.ciudad ? s.replace(/\{ciudad\}/g, String(d.ciudad)) : s.replace(/\s+de\s+\{ciudad\}/g, "").replace(/\{ciudad\}/g, "");
    s = s.replace(/\{empresa\}/g, nombreEmpresa(d.empresa) || "tu empresa");
    s = s.replace(/\{espera\}/g, abierto ? g.textos["espera en horario"] : g.textos["espera fuera de horario"]);
    s = s.replace(/\{horario\}/g, g.horario.texto);
    const n = d.nombre ? String(d.nombre) : "";
    s = s.replace(/\{nombre\}/g, n);
    if (!n) s = s.replace(/,\s*([!?.,])/g, "$1").replace(/\s+([!?.,])/g, "$1").replace(/\s{2,}/g, " ");
    return s.trim();
  };
  const msg = (k: string): Salida => ({ tipo: "texto", cuerpo: t(k) });
  const pregunta = (k: string): Salida => LISTAS.has(k)
    ? { tipo: "lista", cuerpo: t(k), boton: g.botonLista, opciones: g.opciones[k] }
    : { tipo: "botones", cuerpo: t(k), opciones: g.opciones[k] };
  const elegida = (k: string): Opcion | null => {
    const ops = g.opciones[k];
    if (e.opcion_id) { const o = ops.find((x) => x.id === e.opcion_id); if (o) return o; }
    if (texto) { const s = sinTildes(texto); return ops.find((x) => sinTildes(x.titulo) === s) ?? null; }
    return null;
  };
  const reiniciar = (): Resultado => {
    const antes = { nombre: d.nombre, empresa: d.empresa, ciudad: d.ciudad };
    for (const k of Object.keys(d)) delete d[k];
    d.origen = g.textoAnuncio && sinTildes(texto).includes(g.textoAnuncio) ? "anuncio" : "directo";
    // Cliente que ya nos dio nombre y empresa en una charla anterior: se lo saluda por el nombre
    if (antes.nombre && antes.empresa) {
      d.nombre = antes.nombre; d.empresa = antes.empresa;
      if (antes.ciudad) d.ciudad = antes.ciudad;
      d.cliente_conocido = true;
      out.push(pregunta("cliente que vuelve"));
      return res("vuelve", "bot");
    }
    out.push(msg("saludo"));
    return res("nombre", "bot");
  };

  // Una persona ya tomó la charla: el bot no se mete
  if (chat.estado === "humano") return res(chat.paso, "humano");

  // Pide una persona escribiendo "asesor" en cualquier momento (los botones viejos de "Hablar con vendedor" siguen andando)
  const pidePersona = texto !== "" && pidePersonaEn(texto, g.palabrasAsesor);
  const pideVendedor = e.opcion_id === "sa_vendedor" || e.opcion_id === "vu_vendedor" || pidePersona;

  // Arranque (chat nuevo, o cerrado que vuelve a escribir)
  if (!chat.paso || chat.estado === "cerrado") {
    if (!pidePersona) return reiniciar();
    // Ya en el primer mensaje pide un vendedor: no se le manda el saludo, pasa directo
    reiniciar(); out.length = 0;
    out.push(msg("pase a un vendedor al inicio"));
    return res("derivado", "humano", "parcial");
  }

  // Al principio (saludo o cliente que vuelve)
  if ((chat.paso === "nombre" || chat.paso === "vuelve") && pideVendedor) {
    out.push(msg("pase a un vendedor al inicio"));
    return res("derivado", "humano", "parcial");
  }

  // Pide una persona en cualquier paso
  if (pidePersona) {
    out.push(msg("pase por pedido de asesor"));
    return res("derivado", "humano", "parcial");
  }

  // No entendió: a la segunda seguida, pasa a una persona
  const noEntiendo = (aviso: Salida[]): Resultado => {
    d.intentos = (Number(d.intentos) || 0) + 1;
    if (d.intentos >= 2) { d.intentos = 0; out.push(msg("pase porque no entiende")); return res("derivado", "humano", "parcial"); }
    out.push(...aviso);
    return res(chat.paso, "bot");
  };
  const repreguntar = (k: string) => noEntiendo([msg("no entendi una opcion"), pregunta(k)]);
  const esTexto = e.tipo === "text" && texto !== "";
  // Respuesta libre: lo escrito, o el título de un botón viejo que el cliente todavía tenga en pantalla
  const libre = texto !== "" && !e.media_id;
  const pedirTexto = () => noEntiendo([msg("no entendi un texto")]);
  const ok = (): void => { d.intentos = 0; };

  // Cierre: condiciones y pase al equipo
  const derivar = (): Resultado => {
    out.push(msg("condiciones"));
    out.push(msg(abierto ? "pase al equipo" : "pase al equipo fuera de horario"));
    return res("derivado", "humano", "derivado");
  };
  const mandarCatalogo = (): Resultado => {
    out.push(msg("catalogo"));
    if (catalogoUrl) out.push({ tipo: "documento", link: catalogoUrl, nombre: g.nombreCatalogo });
    out.push(pregunta("productos"));
    return res("productos", "bot");
  };
  const recibirLogo = (): Resultado => {
    ok(); d.logo = "Recibido (" + (e.media_tipo ?? "archivo") + ")"; d.logo_media_id = e.media_id;
    out.push(msg("logo: recibido"));
    return derivar();
  };

  switch (chat.paso) {
    // Cliente conocido: "Sí" va directo al catálogo; "No" pregunta para quién y vuelve a pedir empresa y ciudad
    case "vuelve": {
      const ops = g.opciones["cliente que vuelve"];
      let o = elegida("cliente que vuelve");
      if (!o && libre) {
        const s = sinTildes(texto);
        if (/^(si|sip|sii+|dale|claro|obvio|correcto|exacto|asi es)\b/.test(s)) o = ops[0];
        else if (/^no\b/.test(s)) o = ops[1];
      }
      if (!o) return repreguntar("cliente que vuelve");
      ok();
      if (o.id === "vu_si") { d.para = g.opciones["para quien"][0].titulo; return mandarCatalogo(); }
      delete d.empresa; delete d.ciudad; delete d.cliente_conocido;
      out.push(pregunta("para quien"));
      return res("para_quien", "bot");
    }
    case "nombre": {
      if (!esTexto) return pedirTexto();
      ok(); d.nombre = texto.slice(0, 60);
      out.push(pregunta("para quien"));
      return res("para_quien", "bot");
    }
    case "para_quien": {
      const o = elegida("para quien");
      if (!o) return repreguntar("para quien");
      ok(); d.para = o.titulo;
      if (o.id === "pq_revender") { out.push(msg("respuesta para revender")); return res("derivado", "humano", "mayorista"); }
      if (o.id === "pq_mi") { out.push(msg("respuesta para mi")); d.etiqueta = "particular"; return res("fin", "cerrado", "particular"); }
      out.push(msg("empresa"));
      return res("empresa", "bot");
    }
    case "empresa": {
      if (!esTexto) return pedirTexto();
      ok(); d.empresa = texto.slice(0, 200);
      out.push(msg("ciudad"));
      return res("ciudad", "bot");
    }
    case "ciudad": {
      if (!esTexto) return pedirTexto();
      ok(); d.ciudad = texto.slice(0, 100);
      return mandarCatalogo();
    }
    // Paso que ya no existe: un chat que quedó esperando la ocasión sigue con el catálogo
    case "ocasion": {
      ok();
      return mandarCatalogo();
    }
    // Productos: WhatsApp no deja marcar varios en una lista, así que se eligen de a uno.
    // Después de cada uno se vuelve a mostrar la lista con los que faltan y "Listo, seguimos".
    case "productos":
    case "productos_mas": {
      const todos = g.opciones["productos"];
      const listo = g.opciones["productos: sumar otro"][0];
      const elegidos: string[] = Array.isArray(d.productos_lista) ? (d.productos_lista as string[]) : [];
      const seguir = (): Resultado => { out.push(msg("cantidad")); return res("cantidad", "bot"); };
      const restantes = () => todos.filter((x) => x.id !== "pr_no_se" && !elegidos.includes(x.titulo));
      const listaMas = (ultimo: string): Salida => ({
        tipo: "lista", cuerpo: t("productos: sumar otro").replace(/\{producto\}/g, ultimo), boton: g.botonLista, opciones: [...restantes(), listo],
      });
      let o: Opcion | null = null;
      if (chat.paso === "productos_mas") {
        if (e.opcion_id === listo.id || (texto && sinTildes(texto) === sinTildes(listo.titulo))) { ok(); return seguir(); }
        o = elegida("productos");
        if (!o || o.id === "pr_no_se") {
          return noEntiendo([msg("no entendi una opcion"), listaMas(elegidos[elegidos.length - 1] ?? "")]);
        }
      } else {
        o = elegida("productos");
        if (!o) return repreguntar("productos");
        if (o.id === "pr_no_se") { ok(); d.productos = o.titulo; delete d.productos_lista; return seguir(); }
      }
      ok();
      if (!elegidos.includes(o.titulo)) elegidos.push(o.titulo);
      d.productos_lista = elegidos;
      d.productos = elegidos.join(", ");
      if (!restantes().length) return seguir();     // ya eligió todos
      out.push(listaMas(o.titulo));
      return res("productos_mas", "bot");
    }
    // Paso que ya no existe ("Algo más"): si el cliente quedó ahí, se guarda lo que escriba y sigue
    case "productos_extra": {
      if (esTexto && sinTildes(texto) !== "no, sigamos") d.productos_extra = texto.slice(0, 300);
      ok();
      out.push(msg("cantidad"));
      return res("cantidad", "bot");
    }
    case "cantidad": {
      // Se acepta lo que escriba; si es menos del mínimo igual sigue y la bandeja lo marca
      if (!libre) return pedirTexto();
      ok(); d.cantidad = texto.slice(0, 100);
      const n = leerCantidad(texto);
      delete d.cantidad_id; delete d.cantidad_num; delete d.bajo_minimo;
      if (n != null) { d.cantidad_num = n; d.cantidad_id = rangoCantidad(n); if (n < MINIMO_UNIDADES) d.bajo_minimo = true; }
      out.push(msg("fecha"));
      return res("fecha", "bot");
    }
    case "fecha": {
      if (!libre) return pedirTexto();
      ok(); d.fecha = texto.slice(0, 100); delete d.fecha_id;
      out.push(pregunta("logo"));
      return res("logo", "bot");
    }
    case "logo": {
      if (e.media_id) return recibirLogo();
      const o = elegida("logo");
      if (!o) return repreguntar("logo");
      ok();
      if (o.id === "lo_ahora") { out.push(msg("logo: esperando el archivo")); return res("logo_espera", "bot"); }
      d.logo = o.id === "lo_despues" ? "Lo manda después" : "No tiene logo";
      out.push(msg(o.id === "lo_despues" ? "logo: lo manda despues" : "logo: no tiene"));
      return derivar();
    }
    case "logo_espera": {
      if (e.media_id) return recibirLogo();
      d.intentos = (Number(d.intentos) || 0) + 1;
      if (d.intentos >= 2) { d.intentos = 0; d.logo = "Quedó en mandarlo"; out.push(msg("logo: lo manda despues")); return derivar(); }
      out.push(msg("logo: todavia no llego"));
      return res("logo_espera", "bot");
    }
    default:
      return reiniciar();
  }
}

// ---------- Guion en uso: el publicado en Storage, o la copia de abajo ----------
let guionCache: { hasta: number; guion: Guion } | null = null;
export async function guionActual(leer: (() => Promise<string | null>) | undefined, log: (...d: unknown[]) => void, ahora = Date.now()): Promise<Guion> {
  if (guionCache && guionCache.hasta > ahora) return guionCache.guion;
  let g = leerGuion(GUION_BASE).guion as Guion;
  if (leer) {
    try {
      const md = await leer();
      if (md) {
        const r = leerGuion(md);
        if (r.guion) g = r.guion;
        else log("guion.md publicado tiene errores, uso la copia interna:", r.errores.join(" | "));
      }
    } catch (e) {
      log("no se pudo leer guion.md, uso la copia interna:", e instanceof Error ? e.message : String(e));
    }
  }
  guionCache = { hasta: ahora + 60_000, guion: g };
  return g;
}
export function olvidarGuion() { guionCache = null; }

// ---------- Todo el pedido ----------
export async function manejar(req: Request, cfg: Config, deps: Deps): Promise<Response> {
  const log = deps.log ?? (() => {});
  if (req.method === "GET") return verificarSuscripcion(new URL(req.url), cfg.verifyToken);
  if (req.method !== "POST") return respuesta("Método no permitido", 405);
  if (!cfg.appSecret) return respuesta("Falta el secreto WA_APP_SECRET", 500);

  const cuerpo = await req.text();
  if (!(await firmaValida(cuerpo, req.headers.get("x-hub-signature-256"), cfg.appSecret))) {
    log("firma inválida: aviso descartado");
    return respuesta("Firma inválida", 401);
  }
  let payload: unknown;
  try { payload = JSON.parse(cuerpo); } catch { return respuesta("JSON inválido", 400); }

  const { mensajes, estados } = extraerEventos(payload, cfg.phoneNumberId);
  if (!mensajes.length && !estados.length) return respuesta("ok");

  let nuevos: string[];
  try {
    nuevos = await deps.guardar(mensajes, estados);
  } catch (e) {
    log("no se pudo guardar:", e instanceof Error ? e.message : String(e));
    return respuesta("No se pudo guardar", 500); // Meta reintenta; los duplicados se descartan
  }
  log(`guardado: ${mensajes.length} mensajes (${nuevos.length} nuevos), ${estados.length} estados`);
  if (deps.copiarMedio) {
    for (const m of mensajes) {
      if (m.media_id && nuevos.includes(m.wamid) && (m.tipo === "image" || m.tipo === "video" || m.tipo === "sticker")) {
        try { deps.copiarMedio(m); } catch (e) { log("no se pudo copiar a Cloudinary:", e instanceof Error ? e.message : String(e)); }
      }
    }
  }

  // Manda una lista de mensajes en orden y los guarda como salientes
  const enviar = async (m: MensajeWA, salidas: Salida[]) => {
    const numero = m.numero_negocio ?? cfg.phoneNumberId;
    let para = m.telefono;
    for (const s of salidas) {
      const r = await enviarConReintento({ ...cfg, phoneNumberId: numero }, para, s, deps.pedir);
      para = r.para;
      if (r.id) {
        await deps.guardar([{
          wamid: r.id, telefono: m.telefono, nombre: "", direccion: "saliente", tipo: s.tipo === "texto" ? "text" : s.tipo === "documento" ? "document" : "interactive",
          texto: textoSalida(s), opcion_id: null, media_id: null, media_tipo: null, enviado_en: new Date().toISOString(),
          numero_negocio: numero, crudo: {},
        }], []);
      }
    }
  };

  for (const m of mensajes) {
    if (m.direccion !== "entrante" || !nuevos.includes(m.wamid)) continue;
    try {
      if (cfg.eco || !deps.leerChat || !deps.guardarChat) {
        if (cfg.eco) await enviar(m, [{ tipo: "texto", cuerpo: TEXTO_ECO }]);
        continue;
      }
      const g = await guionActual(deps.leerGuion, log);
      const chat = await deps.leerChat(m.telefono);
      const r = avanzar(chat, m, new Date(), g, linkCatalogo(g, cfg.supabaseUrl, cfg.catalogoUrl));
      if (r.evento === "derivado" || r.evento === "parcial" || r.evento === "mayorista") { r.datos.ficha = armarFicha(r.datos, m.telefono); r.datos.motivo = r.evento; }
      if (chat.estado === "humano") continue; // la tiene un vendedor: el bot no toca nada
      const guardada = await deps.guardarChat(m.telefono, { paso: r.paso, datos: r.datos, estado: r.estado }, chat.estado);
      if (guardada === false) { log(`chat ${m.telefono.slice(-4)}: la tomó un vendedor, el bot no contesta`); continue; }
      if (r.evento) log(`chat ${m.telefono.slice(-4)}: ${r.evento}`);
      await enviar(m, r.salidas);
    } catch (e) {
      log("no se pudo contestar:", e instanceof Error ? e.message : String(e));
    }
  }
  return respuesta("ok");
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

// ---------- Servidor (solo en Supabase; en la PC se importan las funciones de arriba para probarlas) ----------
// deno-lint-ignore no-explicit-any
const D = (globalThis as any).Deno;
if (D && D.serve) {
  // deno-lint-ignore no-explicit-any
  let cliente: any = null;
  const base = async () => {
    if (cliente) return cliente;
    const { createClient } = await import("jsr:@supabase/supabase-js@2");
    const url = D.env.get("SUPABASE_URL");
    const service = D.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(D.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (!service) throw new Error("La función no tiene la clave de servicio configurada");
    cliente = createClient(url, service, { auth: { persistSession: false } });
    return cliente;
  };
  D.serve((req: Request) =>
    manejar(req, leerConfig((n) => D.env.get(n)), {
      guardar: async (mensajes, estados) => {
        const { data, error } = await (await base()).rpc("wa_guardar_eventos", { p_mensajes: mensajes, p_estados: estados });
        if (error) throw new Error(error.message);
        return Array.isArray(data) ? data : [];
      },
      leerChat: async (telefono) => {
        const { data, error } = await (await base()).from("wa_chats").select("paso, datos, estado").eq("telefono", telefono).maybeSingle();
        if (error) throw new Error(error.message);
        return { paso: data?.paso ?? null, datos: data?.datos ?? {}, estado: data?.estado ?? "bot" };
      },
      guardarChat: async (telefono, chat, previo) => {
        let q = (await base()).from("wa_chats")
          .update({ paso: chat.paso, datos: chat.datos, estado: chat.estado, actualizado_en: new Date().toISOString() }).eq("telefono", telefono);
        if (previo) q = q.eq("estado", previo); // si un vendedor la tomó mientras el bot pensaba, no se pisa
        const { data, error } = await q.select("telefono");
        if (error) throw new Error(error.message);
        return (data ?? []).length > 0;
      },
      leerGuion: async () => {
        const url = D.env.get("SUPABASE_URL");
        const r = await fetch(`${url}/storage/v1/object/public/bot/guion.md`, { headers: { "Cache-Control": "no-cache" } });
        if (r.status === 404 || r.status === 400) return null;
        if (!r.ok) throw new Error("Storage respondió " + r.status);
        return await r.text();
      },
      log: (...datos) => console.log("[whatsapp-webhook]", ...datos),
      copiarMedio: (() => {
        const nube = leerNube((n) => D.env.get(n));
        if (!nube) return undefined;
        return (m: MensajeWA) => {
          const tarea = (async () => {
            try {
              const recurso = m.tipo === "video" ? "video" : "image";
              const copia = await copiarDeMetaANube(leerConfig((n) => D.env.get(n)), nube, m.media_id as string, recurso);
              const { error } = await (await base()).from("wa_mensajes")
                .update({ media_url: copia.url, media_nube: copia.publicId, media_recurso: recurso }).eq("wamid", m.wamid);
              if (error) throw new Error(error.message);
            } catch (e) { console.log("[whatsapp-webhook] no se pudo guardar en Cloudinary:", e instanceof Error ? e.message : String(e)); }
          })();
          // Que la función no se apague antes de terminar la copia
          // deno-lint-ignore no-explicit-any
          const er = (globalThis as any).EdgeRuntime;
          if (er && er.waitUntil) er.waitUntil(tarea);
        };
      })(),
    })
  );
}

// ---------- Copia interna del guion (la genera `npm run guion` a partir de GUION.md; no editar a mano) ----------
// GUION_BASE_INICIO
const GUION_BASE = "# Guion del bot de personalizados\n\n> **Cómo editar este archivo**\n> - Cambiá los textos que están debajo de cada título. **No cambies los títulos** (las líneas que empiezan con `##`): el bot los usa para saber qué texto es cada uno.\n> - Las líneas que empiezan con `- ` son las **opciones** (botones o listas). Podés cambiarles el texto, pero **no agregar ni quitar** opciones.\n> - Cantidad y Fecha no tienen opciones: el cliente las escribe como quiera.\n> - Largo máximo: botones **20 caracteres**, opciones de lista **24**, cada mensaje **1.024**.\n> - `{nombre}` se reemplaza por el nombre del cliente. Si todavía no lo dijo, se borra solo (y la coma de antes también).\n> - `{empresa}` y `{ciudad}` (solo en \"Cliente que vuelve\") se reemplazan por la empresa y la ciudad que dio la vez anterior.\n> - `{producto}` (solo en \"Productos: sumar otro\") se reemplaza por el producto que el cliente acaba de elegir.\n> - `{espera}` se reemplaza por \"Espera en horario\" o \"Espera fuera de horario\" según la hora.\n> - Las líneas que empiezan con `>` son notas para quien edita: el bot no las lee.\n> - Antes de publicarlo, corré `npm run guion` para revisar que esté todo bien. Después subilo a Supabase (ver PUESTA-EN-MARCHA.md).\n\n## Configuración\n- Catálogo: catalogo.pdf\n- Nombre del catálogo: Catálogo de personalizados.pdf\n- Horario de atención: 09:00 a 16:50\n- Palabras para pedir una persona: asesor, hablar con alguien, una persona, humano, vendedor\n- Texto del anuncio: quiero info de productos personalizados\n- Botón de las listas: Ver opciones\n\n> Catálogo: si es un nombre de archivo, se busca en Supabase Storage (carpeta \"bot\"). También puede ser un link completo (https://...). Si se deja vacío, el bot no manda PDF.\n> Horario de atención: de lunes a viernes, hora de Buenos Aires.\n\n## Saludo\n¡Hola! 👋 Soy el asistente de Cindy Mayorista. Te ayudo con los productos personalizados con el logo de tu empresa. ¿Cómo te llamás?\n\nSi preferís hablar directamente con una persona del equipo, escribí *asesor* en cualquier momento de la charla.\n\n> Sin botones: el cliente escribe su nombre. Si en cualquier paso escribe \"asesor\" (o asesora, asesores, con errores de tipeo como \"acesor\" o \"asezor\") o alguna de las palabras de la configuración, el bot lo pasa con el equipo. Los asteriscos de *asesor* hacen que WhatsApp lo muestre en negrita.\n\n## Cliente que vuelve\n¡Hola, {nombre} de {ciudad}! 👋 ¿Vas a hacer un pedido para {empresa}?\n\nSi en algún momento querés hablar con una persona del equipo, escribí *asesor*.\n- Sí\n- No, es otra empresa\n\n> Se usa cuando escribe alguien que en una charla anterior ya dio su nombre y su empresa (se reconoce por el número). Con \"Sí\" pasa directo al catálogo; con \"No\" pregunta para quién son los productos y vuelve a pedir empresa y ciudad.\n\n## Para quién\n¡Gracias, {nombre}! Para orientarte mejor: ¿para quién son los productos?\n- Para mi empresa\n- Para revender\n- Para mí\n\n## Respuesta para revender\n¡Genial! Para comprar para tu negocio te paso con nuestra atención mayorista.\n\n## Respuesta para mí\n¡Gracias por escribirnos! Por ahora los personalizados los hacemos solo para empresas. Si en algún momento lo necesitás para tu empresa, escribinos y lo vemos 😊\n\n## Empresa\n¿Cómo se llama la empresa y a qué se dedica?\n\n## Ciudad\n¿De qué ciudad nos escribís?\n\n## Catálogo\nTe paso el catálogo de artículos personalizables 👇 Son ejemplos de trabajos que ya hicimos y productos disponibles para la personalización.\n\n## Productos\n¿Qué productos te interesan más? Podés elegir varios, de a uno.\n- Valijas y bolsos\n- Mochilas\n- Térmicos y botellas\n- Accesorios de viaje\n- Gorros\n- Todavía no sé\n\n## Productos: sumar otro\nAnoté {producto}. ¿Querés sumar otro?\n- Listo, seguimos\n\n> En \"sumar otro\" se muestran los productos que todavía no eligió y, al final, la opción de arriba para seguir.\n\n## Cantidad\n¿Cuántas unidades necesitás? El mínimo es de 20 unidades: a partir de ahí escribime la cantidad que quieras.\n\n## Fecha\n¿Para qué fecha lo necesitás?\n\n## Logo\n¿Tenés el logo de la empresa? Si podés, mandalo por acá (lo ideal es PDF, AI o PNG con fondo transparente).\n- Lo mando ahora\n- Lo mando después\n- No tengo logo\n\n## Logo: esperando el archivo\nDale, mandalo por acá cuando quieras 📎\n\n## Logo: recibido\n¡Recibido! 🙌\n\n## Logo: lo manda después\nDale, se lo podés mandar después a quien te atienda.\n\n## Logo: no tiene\nNo hay problema, lo vemos juntos.\n\n## Logo: todavía no llegó\nEstoy esperando el archivo del logo 📎 Si preferís, mandalo después a quien te atienda.\n\n## Condiciones\nAsí trabajamos los personalizados:\n1️⃣ Elegís los productos\n2️⃣ Nos mandás el logo\n3️⃣ Te mostramos cómo queda antes de producir\n4️⃣ Producimos y te lo enviamos\n\nLos precios son + IVA y te armamos una propuesta a medida según productos y cantidades. Enviamos a todo el país por el transporte que elijas.\n\n## Pase al equipo\n¡Listo, {nombre}! Ya le pasé todo a nuestro equipo de ventas. En breve te escribe una persona para mandarte la propuesta 🧡\n\n## Pase al equipo fuera de horario\n¡Listo, {nombre}! Ya le pasé todo a nuestro equipo. {espera}\n\n## Pase por pedido de asesor\n¡Dale, {nombre}! Te paso con una persona del equipo con lo que ya me contaste. {espera}\n\n## Pase a un vendedor al inicio\n¡Dale, {nombre}! Te paso con una persona del equipo de ventas. {espera}\n\n> Se usa cuando el cliente escribe \"asesor\" (o que quiere hablar con alguien) en el saludo o en \"Cliente que vuelve\", antes de empezar.\n\n## Pase porque no entiende\nDisculpá, {nombre}, te paso con una persona del equipo para seguir. {espera}\n\n## Espera en horario\nEn breve te escribe.\n\n## Espera fuera de horario\nAhora estamos fuera de horario (atendemos de lunes a viernes de {horario}): te escribimos el próximo día hábil a primera hora.\n\n## No entendí un texto\nPerdón, no pude entenderlo. ¿Me lo escribís?\n\n## No entendí una opción\nPerdón, no te entendí. Elegí una de las opciones 👇\n";
// GUION_BASE_FIN
