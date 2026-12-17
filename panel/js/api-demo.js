// =====================================================================
//  Modo demo (solo en la PC, con ?demo=vendedor o ?demo=supervisor):
//  reemplaza a API con datos de ejemplo en memoria y simula el tiempo real
//  (llega una charla nueva cada 40 s y el cliente contesta a los mensajes).
//  Nada sale a WhatsApp ni a la base.
// =====================================================================
(function () {
  const subidos = new Map();   // archivos mandados en la demo, para poder verlos y escucharlos
  const rol = /demo=supervisor/.test(location.search) ? "supervisor" : "vendedor";
  const YO = { id: "user_yo", nombre: rol === "supervisor" ? "Mauricio" : "Julieta", usuario: rol === "supervisor" ? "mauricio" : "julieta", rol, activo: true, ultimo_ingreso: new Date().toISOString() };
  const OTRO = { id: "user_luciano", nombre: "Luciano", usuario: "luciano", rol: "vendedor", activo: true, ultimo_ingreso: new Date(Date.now() - 864e5).toISOString() };
  const NUEVA = { id: "user_brenda", nombre: "Brenda", usuario: "brenda", rol: "vendedor", activo: false, ultimo_ingreso: new Date(Date.now() - 3600e3).toISOString() };
  const VEND = [YO, OTRO, NUEVA];
  const INV = [{ usuario: "mariela", rol: "supervisor", creado_en: new Date(Date.now() - 7200e3).toISOString() }];
  const ahora = Date.now();
  const hace = (min) => new Date(ahora - min * 60e3).toISOString();
  const oyentes = [];
  let n = 0;
  const wid = () => "wamid.demo" + (++n);

  const chats = [];
  const msgs = [];

  function guion(tel, nombre, empresa, ciudad, ocasion, productos, cantidad, cantidadId, fecha, fechaId, logo, min, extra = {}) {
    const datos = { nombre, para: "Para mi empresa", empresa, ciudad, ocasion, productos, cantidad, cantidad_id: cantidadId, fecha, fecha_id: fechaId, logo, origen: "anuncio", motivo: extra.motivo || "derivado" };
    const t0 = ahora - (min + 6) * 60e3;
    const m = (dir, texto, d, x = {}) => msgs.push({ wamid: wid(), telefono: tel, direccion: dir, tipo: x.tipo || "text", texto, opcion_id: x.opcion || null, media_id: x.media || null, media_tipo: x.mt || null, enviado_en: new Date(t0 + d * 20e3).toISOString(), autor: x.autor || null, crudo: {} });
    m("entrante", "Hola, quiero info de productos personalizados con el logo de mi empresa", 0);
    m("saliente", "¡Hola! 👋 Soy el asistente de Cindy Mayorista. Te ayudo con los productos personalizados con el logo de tu empresa. ¿Cómo te llamás?", 1);
    m("entrante", nombre, 2);
    m("saliente", `¡Gracias, ${nombre}! Para orientarte mejor: ¿para quién son los productos?\n· Para mi empresa\n· Para revender\n· Para mí`, 3, { tipo: "interactive" });
    m("entrante", "Para mi empresa", 4, { tipo: "interactive", opcion: "pq_empresa" });
    m("saliente", "¿Cómo se llama la empresa y a qué se dedica?", 5);
    m("entrante", empresa, 6);
    m("saliente", "¿De qué ciudad nos escribís?", 7);
    m("entrante", ciudad, 8);
    m("entrante", ocasion, 10, { tipo: "interactive", opcion: "oc" });
    m("entrante", productos, 12, { tipo: "interactive", opcion: "pr" });
    m("entrante", cantidad, 14, { tipo: "interactive", opcion: cantidadId });
    m("entrante", fecha, 15, { tipo: "interactive", opcion: fechaId });
    if (logo.startsWith("Recibido")) m("entrante", "logo.png", 16, { tipo: "image", media: "demo-logo", mt: "image/png" });
    if (extra.motivo === "parcial") m("entrante", "¿Me puede atender un asesor?", 17);
    m("saliente", `¡Listo, ${nombre}! Ya le pasé todo a nuestro equipo de ventas. En breve te escribe una persona para mandarte la propuesta 🧡`, 18);
    chats.push({ telefono: tel, nombre, estado: "humano", paso: "derivado", datos, ultimo_entrante_en: hace(min + 1), creado_en: hace(min + 10), actualizado_en: hace(min),
      derivado_en: hace(min), asignado_a: extra.asignado || null, tomado_en: extra.asignado ? hace(min - 1) : null, cerrado_en: null, motivo: extra.motivo || "derivado" });
  }
  guion("5493512223344", "Martina", "Distribuidora Andina, bebidas", "Rosario", "Regalo a clientes", "Térmicos y botellas", "51 a 200", "ca_200", "En 1 o 2 meses", "fe_1_2", "Recibido (image/png)", 12);
  guion("5491145556677", "Gonzalo", "Estudio Lagos, arquitectura", "Buenos Aires", "Fin de año", "Mochilas", "Más de 1.000", "ca_mas", "Este mes", "fe_mes", "Lo manda después", 2);
  guion("5493534001122", "Carla", "Clínica del Sol", "Villa María", "Regalo a empleados", "Valijas y bolsos", "21 a 50", "ca_50", "Sin fecha fija", "fe_sin", "No tiene logo", 5, { motivo: "parcial" });
  guion("5492614445566", "Ignacio", "Bodega Los Álamos", "Mendoza", "Evento o feria", "Gorros", "201 a 1.000", "ca_1000", "Este mes", "fe_mes", "Recibido (image/png)", 30, { asignado: YO.id });
  guion("5493416667788", "Paula", "Agencia Rumbo", "Córdoba", "Regalo a clientes", "Accesorios de viaje", "Hasta 20", "ca_20", "En 1 o 2 meses", "fe_1_2", "No tiene logo", 50, { asignado: OTRO.id });
  // Una con el bot todavía y una cerrada
  chats.push({ telefono: "5493517778899", nombre: "Lucía", estado: "bot", paso: "ciudad", datos: { nombre: "Lucía" }, ultimo_entrante_en: hace(1), creado_en: hace(3), actualizado_en: hace(1), derivado_en: null, asignado_a: null, tomado_en: null, cerrado_en: null, motivo: null });
  msgs.push({ wamid: wid(), telefono: "5493517778899", direccion: "entrante", tipo: "text", texto: "Hola!", enviado_en: hace(3), autor: null, crudo: {} });
  msgs.push({ wamid: wid(), telefono: "5493517778899", direccion: "saliente", tipo: "text", texto: "¿De qué ciudad nos escribís?", enviado_en: hace(1), autor: null, crudo: {} });
  // Una con el bot en la que el cliente no contesta hace 7 min: aparece en la cola como "No le contesta al bot"
  chats.push({ telefono: "5493516660011", nombre: "Tomás", estado: "bot", paso: "cantidad", datos: { nombre: "Tomás", empresa: "Ferretería Sur", ciudad: "Río Cuarto" }, ultimo_entrante_en: hace(8), creado_en: hace(12), actualizado_en: hace(7), derivado_en: null, asignado_a: null, tomado_en: null, cerrado_en: null, motivo: null, revisado_en: null });
  msgs.push({ wamid: wid(), telefono: "5493516660011", direccion: "entrante", tipo: "text", texto: "Mochilas", enviado_en: hace(8), autor: null, crudo: {} });
  msgs.push({ wamid: wid(), telefono: "5493516660011", direccion: "saliente", tipo: "text", texto: "¿Cuántas unidades necesitás? El mínimo es de 20 unidades.", enviado_en: hace(7), autor: null, crudo: {} });

  const nombreDe = (id) => (VEND.find((v) => v.id === id) || {}).nombre || null;
  function fila(c) {
    const ms = msgs.filter((m) => m.telefono === c.telefono);
    const u = ms[ms.length - 1] || {};
    return { ...c, asignado_nombre: nombreDe(c.asignado_a), ultimo_texto: u.texto, ultimo_direccion: u.direccion, ultimo_en: u.enviado_en, ultimo_autor: u.autor || null };
  }
  const emitir = (tipo, x) => oyentes.forEach((o) => o[tipo] && o[tipo](x));
  const buscar = (t) => { const c = chats.find((x) => x.telefono === t); if (!c) throw new Error("No existe esa charla"); return c; };
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  const estadosDemo = new Map();
  function marcar(wamid, estado, ms) { setTimeout(() => { const e = { wamid, estado, en: new Date().toISOString(), errores: null }; estadosDemo.set(wamid + estado, e); emitir("entrega", e); }, ms); }
  function agregarMensaje(m) {
    msgs.push(m); emitir("mensaje", m);
    if (m.direccion === "saliente") { marcar(m.wamid, "sent", 600); marcar(m.wamid, "delivered", 1600); marcar(m.wamid, "read", 3500); }
  }
  function cambiar(c, x) { Object.assign(c, x, { actualizado_en: new Date().toISOString() }); emitir("chat", { ...c }); }

  // Llega una charla nueva derivada cada 40 s (máximo 4 en la demo)
  const nuevos = [["5491133334444", "Federico", "Logística Norte", "Tucumán"], ["5493585556666", "Sofía", "Colegio San José", "Río Cuarto"], ["5492215550000", "Diego", "Banco Central Sur", "La Plata"], ["5493874443322", "Valeria", "Hotel Altura", "Salta"]];
  let i = 0;
  setInterval(() => {
    if (i >= nuevos.length) return;
    const [tel, nombre, empresa, ciudad] = nuevos[i++];
    const t = new Date().toISOString();
    chats.push({ telefono: tel, nombre, estado: "bot", paso: "nombre", datos: {}, ultimo_entrante_en: t, creado_en: t, actualizado_en: t, derivado_en: null, asignado_a: null, tomado_en: null, cerrado_en: null, motivo: null });
    agregarMensaje({ wamid: wid(), telefono: tel, direccion: "entrante", tipo: "text", texto: "Hola, quiero hablar con un asesor", enviado_en: t, autor: null, crudo: {} });
    agregarMensaje({ wamid: wid(), telefono: tel, direccion: "saliente", tipo: "text", texto: "¡Dale! Te paso con una persona del equipo con lo que ya me contaste. En breve te escribe.", enviado_en: t, autor: null, crudo: {} });
    const c = buscar(tel);
    cambiar(c, { estado: "humano", paso: "derivado", derivado_en: t, motivo: "parcial", datos: { nombre, empresa, ciudad, origen: "directo", motivo: "parcial" } });
  }, 40000);

  window.API = {
    demo: true,
    configurado: () => true,
    iniciar() {},
    async sesion() { return { via: "demo" }; },
    entrar() {},
    async salir() { location.search = ""; },
    async yo() { return YO; },
    async invitaciones() { await esperar(150); if (YO.rol === "vendedor") return []; return INV.map((i) => ({ ...i })); },
    async invitar(usuario, r) {
      await esperar(250);
      const u = String(usuario || "").trim().toLowerCase();
      if (YO.rol === "vendedor") throw new Error("Solo un supervisor o admin cambia el equipo");
      if (!u) throw new Error("Escribí el usuario de la cuenta Cindy");
      if (/\s/.test(u) || u.length > 60) throw new Error("Ese usuario no es válido (sin espacios, hasta 60 caracteres)");
      if (r === "admin" && YO.rol !== "admin") throw new Error("Solo un admin da el rol admin");
      const v = VEND.find((x) => x.usuario === u);
      if (v) {
        if (v.id === YO.id) throw new Error("Esa es tu propia cuenta");
        Object.assign(v, { rol: r, activo: true });
        emitir("vendedor", { ...v }, "UPDATE");
        return "activada";
      }
      const i = INV.findIndex((x) => x.usuario === u);
      if (i >= 0) INV.splice(i, 1);
      INV.unshift({ usuario: u, rol: r, creado_en: new Date().toISOString() });
      return "invitada";
    },
    async invitacionBorrar(usuario) { await esperar(150); const i = INV.findIndex((x) => x.usuario === String(usuario).toLowerCase()); if (i >= 0) INV.splice(i, 1); },
    async equipoCambiar(id, r, activo) {
      await esperar(200);
      if (YO.rol === "vendedor") throw new Error("Solo un supervisor o admin cambia el equipo");
      if (id === YO.id) throw new Error("No podés cambiar tu propia cuenta");
      const v = VEND.find((x) => x.id === id);
      Object.assign(v, { rol: r, activo });
      if (!activo) chats.filter((c) => c.asignado_a === id && c.estado === "humano").forEach((c) => cambiar(c, { asignado_a: null, tomado_en: null }));
      return v;
    },
    async chats() { await esperar(250); return chats.map(fila); },
    async chat(t) { return fila(buscar(t)); },
    async mensajes(t) { await esperar(120); return msgs.filter((m) => m.telefono === t).slice(); },
    async vendedores() { return VEND.map((v) => ({ ...v })); },
    async estados(ids) {
      // Las salientes viejas de la demo: leídas, salvo una que no llegó
      const out = [];
      ids.forEach((w, i) => { out.push({ wamid: w, estado: i === 2 ? "failed" : "read", en: new Date().toISOString(), errores: i === 2 ? [{ code: 131026, title: "Message undeliverable" }] : null }); });
      for (const e of estadosDemo.values()) if (ids.includes(e.wamid)) out.push(e);
      return out;
    },
    async tomar(t) {
      await esperar(200);
      const c = buscar(t);
      if (c.asignado_a) throw new Error("Ya la tomó " + nombreDe(c.asignado_a));
      if (!(c.estado === "humano" || (c.estado === "bot" && c.paso))) throw new Error("Esta charla ya no está esperando a una persona");
      const ahora = new Date().toISOString();
      if (c.estado === "bot") cambiar(c, { estado: "humano", motivo: "tomado", derivado_en: ahora, asignado_a: YO.id, tomado_en: ahora });
      else cambiar(c, { asignado_a: YO.id, tomado_en: ahora });
      return c;
    },
    async devolverBot(t) {
      const c = buscar(t);
      if ((c.asignado_a !== YO.id && YO.rol === "vendedor") || !c.paso || c.paso === "derivado" || c.paso === "fin") throw new Error("Solo se puede devolver al bot una charla que tengas vos y en la que el bot no haya terminado el guion");
      cambiar(c, { estado: "bot", asignado_a: null, tomado_en: null, revisado_en: new Date().toISOString() }); return c;
    },
    async dejarConBot(t) { const c = buscar(t); if (c.estado !== "bot") throw new Error("Esta charla ya no la está atendiendo el bot"); cambiar(c, { revisado_en: new Date().toISOString() }); return c; },
    async soltar(t) { const c = buscar(t); if (c.asignado_a !== YO.id && YO.rol === "vendedor") throw new Error("No podés soltar esta charla"); cambiar(c, { asignado_a: null, tomado_en: null }); return c; },
    async cerrar(t) { const c = buscar(t); if (c.asignado_a !== YO.id && YO.rol === "vendedor") throw new Error("Solo puede cerrarla quien la tomó (o un supervisor)"); cambiar(c, { estado: "cerrado", asignado_a: null, cerrado_en: new Date().toISOString() }); return c; },
    async enviar(t, texto) {
      await esperar(300);
      const c = buscar(t);
      if (c.asignado_a !== YO.id && YO.rol === "vendedor") throw new Error("Primero tomá la charla");
      agregarMensaje({ wamid: wid(), telefono: t, direccion: "saliente", tipo: "text", texto, enviado_en: new Date().toISOString(), autor: YO.id, crudo: {} });
      cambiar(c, {});
      setTimeout(() => {
        const r = new Date().toISOString();
        agregarMensaje({ wamid: wid(), telefono: t, direccion: "entrante", tipo: "text", texto: "¡Genial, gracias! Quedo atento 🙌", enviado_en: r, autor: null, crudo: {} });
        cambiar(c, { ultimo_entrante_en: r });
      }, 4000);
      return { ok: true };
    },
    async enviarArchivo(t, archivo, texto, voz) {
      await esperar(900);
      const c = buscar(t);
      if (c.asignado_a !== YO.id && YO.rol === "vendedor") throw new Error("Primero tomá la charla");
      const mime = (archivo.type || "").toLowerCase();
      const tipo = /^image\/(jpeg|png)$/.test(mime) ? "image" : /^video\//.test(mime) ? "video" : /^audio\//.test(mime) ? "audio" : "document";
      const media_id = String(Date.now());
      subidos.set(media_id, archivo);
      agregarMensaje({ wamid: wid(), telefono: t, direccion: "saliente", tipo, texto: voz ? "Nota de voz" : (texto || "").trim() || archivo.name, media_id, media_tipo: voz ? "audio/ogg; codecs=opus" : mime, enviado_en: new Date().toISOString(), autor: YO.id, crudo: voz ? { voz: true } : {} });
      cambiar(c, {});
      return { ok: true, media_id, tipo };
    },
    // Cloudinary simulado: la subida avanza de a poco y el archivo queda en la memoria del navegador
    async nubeActiva() { return true; },
    async subirNube(t, archivo, recurso, avance) {
      for (let i = 1; i <= 10; i++) { await esperar(120); if (avance) avance(i / 10); }
      const public_id = "demo/salientes/" + Date.now();
      subidos.set(public_id, archivo);
      return { public_id, url: URL.createObjectURL(archivo) };
    },
    async enviarNube(t, datos) {
      await esperar(700);
      const c = buscar(t);
      if (c.asignado_a !== YO.id && YO.rol === "vendedor") throw new Error("Primero tomá la charla");
      const archivo = subidos.get(datos.public_id);
      const media_url = URL.createObjectURL(archivo);
      const media_id = String(Date.now());
      subidos.set(media_id, archivo);
      agregarMensaje({ wamid: wid(), telefono: t, direccion: "saliente", tipo: datos.recurso, texto: (datos.texto || "").trim() || datos.nombre, media_id, media_tipo: datos.recurso === "image" ? "image/jpeg" : "video/mp4", media_url, media_nube: datos.public_id, media_recurso: datos.recurso, enviado_en: new Date().toISOString(), autor: YO.id, crudo: {} });
      cambiar(c, {});
      return { ok: true, media_id, tipo: datos.recurso, media_url };
    },
    async guardarNube(wamid) {
      const m = msgs.find((x) => x.wamid === wamid);
      if (!m) throw new Error("No existe ese mensaje");
      return { media_url: await this.archivo(m.media_id) };
    },
    async archivo(id) {
      if (subidos.has(String(id))) return URL.createObjectURL(subidos.get(String(id)));
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140"><rect width="240" height="140" rx="14" fill="#1d3557"/><text x="120" y="82" text-anchor="middle" font-family="Georgia" font-size="34" fill="#fff">LOGO</text></svg>';
      return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    },
    // Solo para probar a mano (consola): simula un corte del WebSocket o un mensaje que llegó sin aviso
    __estado(e) { emitir("estado", e); },
    __sinAviso(t, texto) { msgs.push({ wamid: wid(), telefono: t, direccion: "entrante", tipo: "text", texto, enviado_en: new Date().toISOString(), autor: null, crudo: {} }); },
    escuchar(o) {
      // Demo del supervisor: a los 15 s una cuenta nueva entra y pide acceso
      if (YO.rol !== "vendedor" && !VEND.some((v) => v.id === "user_tomas")) setTimeout(() => {
        const t = { id: "user_tomas", nombre: "Tomás", usuario: "tomas", rol: "vendedor", activo: false, ultimo_ingreso: new Date().toISOString() };
        VEND.push(t); emitir("vendedor", { ...t }, "INSERT");
      }, 15000);
      oyentes.push(o); setTimeout(() => o.estado && o.estado("SUBSCRIBED"), 300); return () => oyentes.splice(oyentes.indexOf(o), 1); },
  };
})();
