// =====================================================================
//  Única capa de datos: todo lo que habla con Supabase pasa por acá.
//  El tiempo real usa Supabase Realtime, que mantiene un WebSocket abierto
//  con la base: cada mensaje o cambio de una charla llega al instante.
//  Ingreso SOLO con la cuenta Cindy (Clerk): Supabase recibe el token de Clerk
//  (Third Party Auth) y la base reconoce a cada vendedor por su id de Clerk.
//  (En modo demo, js/api-demo.js reemplaza este objeto.)
// =====================================================================
(function () {
  let sb = null;
  const C = () => window.BW_CONFIG || {};

  function mensaje(error) {
    const m = (error && (error.message || error.error_description || error.error)) || String(error);
    if (/Invalid login credentials/i.test(m)) return "Email o contraseña incorrectos.";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "No hay conexión con la base de datos. Revisá internet.";
    if (/JWT expired/i.test(m)) return "La sesión venció. Volvé a ingresar.";
    if (/No suitable key|wrong key type|JWS|signature/i.test(m)) return "La base todavía no acepta la cuenta Cindy (falta conectar Clerk en Supabase). Avisale a un admin.";
    return m;
  }
  function chequear({ data, error }) { if (error) throw new Error(mensaje(error)); return data; }

  // Llama a la función "panel" con un pedido JSON y devuelve la respuesta o un error entendible
  async function panel(cuerpo) {
    const { data, error } = await sb.functions.invoke("panel", { body: cuerpo });
    if (error) {
      let m = error.message;
      try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) {}
      throw new Error(mensaje(m));
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }
  const API = {
    demo: false,
    configurado() { return /^https:\/\/\S+$/.test(C().supabaseUrl || "") && (C().supabaseKey || "").length > 20; },
    iniciar() {
      if (!window.supabase || !window.supabase.createClient) throw new Error("No se pudo cargar la librería de Supabase. Revisá la conexión a internet.");
      // Cada pedido a la base (y el WebSocket de tiempo real) lleva el token de la cuenta Cindy
      sb = window.supabase.createClient(C().supabaseUrl.replace(/\/+$/, ""), C().supabaseKey, {
        accessToken: async () => (await window.CuentaCindy.token()) || null,
      });
    },
    // Hay sesión de cuenta Cindy abierta en este navegador
    async sesion() {
      const clerk = await window.CuentaCindy.cargar(C().clerkPublishableKey);
      if (!clerk) throw new Error("No se pudo cargar la cuenta Cindy. Revisá internet y recargá la página.");
      return window.CuentaCindy.conSesion() ? { via: "clerk" } : null;
    },
    entrar() { window.CuentaCindy.abrirIngreso(); },   // cuadro "Iniciá sesión en Cindy"; vuelve a esta página
    async salir() { try { await sb.removeAllChannels(); } catch (e) {} await window.CuentaCindy.salir(); },
    // Registra la cuenta la primera vez (queda desactivada hasta que un supervisor la active)
    async yo() {
      const r = chequear(await sb.rpc("wa_entrar"));
      return r && { id: r.clerk_id, nombre: r.nombre || r.usuario, usuario: r.usuario, rol: r.rol, activo: r.activo };
    },
    async chats() {
      // Las charlas con una persona, más las del bot y cerradas de los últimos 7 días
      const desde = new Date(Date.now() - 7 * 864e5).toISOString();
      return chequear(await sb.from("wa_chats_panel").select("*").or(`estado.eq.humano,actualizado_en.gte.${desde}`).order("actualizado_en", { ascending: false }).limit(500));
    },
    async chat(telefono) { return chequear(await sb.from("wa_chats_panel").select("*").eq("telefono", telefono).maybeSingle()); },
    async mensajes(telefono) {
      return chequear(await sb.from("wa_mensajes").select("wamid, telefono, direccion, tipo, texto, opcion_id, media_id, media_tipo, media_url, media_nube, media_recurso, enviado_en, autor, crudo")
        .eq("telefono", telefono).order("enviado_en", { ascending: true }).limit(1000));
    },
    // Estados de los mensajes que salieron (enviado, entregado, leído, fallido), por wamid
    async estados(wamids) {
      const ids = wamids.filter((w) => w && !String(w).startsWith("tmp-"));
      if (!ids.length) return [];
      const out = [];
      for (let i = 0; i < ids.length; i += 150) out.push(...chequear(await sb.from("wa_estados").select("wamid, estado, en, errores").in("wamid", ids.slice(i, i + 150))));
      return out;
    },
    async vendedores() {
      const filas = chequear(await sb.from("wa_vendedores").select("clerk_id, nombre, usuario, rol, activo, ultimo_ingreso").order("nombre"));
      return filas.map((v) => ({ id: v.clerk_id, nombre: v.nombre || v.usuario, usuario: v.usuario, rol: v.rol, activo: v.activo, ultimo_ingreso: v.ultimo_ingreso }));
    },
    // Cuentas Cindy autorizadas que todavía no entraron (solo supervisores y admins las ven)
    async invitaciones() {
      return chequear(await sb.from("wa_invitaciones").select("usuario, rol, creado_en").order("creado_en", { ascending: false }));
    },
    async invitar(usuario, rol) { return chequear(await sb.rpc("wa_invitar", { p_usuario: usuario, p_rol: rol })); },
    async invitacionBorrar(usuario) { return chequear(await sb.rpc("wa_invitacion_borrar", { p_usuario: usuario })); },
    async equipoCambiar(id, rol, activo) { return chequear(await sb.rpc("wa_equipo_cambiar", { p_clerk_id: id, p_rol: rol, p_activo: activo })); },
    async tomar(t) { return chequear(await sb.rpc("wa_tomar", { p_telefono: t })); },
    async soltar(t) { return chequear(await sb.rpc("wa_soltar", { p_telefono: t })); },
    async devolverBot(t) { return chequear(await sb.rpc("wa_devolver_bot", { p_telefono: t })); },
    async dejarConBot(t) { return chequear(await sb.rpc("wa_dejar_con_bot", { p_telefono: t })); },
    async cerrar(t) { return chequear(await sb.rpc("wa_cerrar", { p_telefono: t })); },
    async enviar(telefono, texto) { return await panel({ accion: "enviar", telefono, texto }); },
    // ---------- Cloudinary: fotos y videos guardados y comprimidos ----------
    async nubeActiva() { try { return !!(await panel({ accion: "nube_estado" })).activo; } catch (e) { return false; } },
    // Sube la foto o el video directo a Cloudinary (con firma de la función), avisando el avance de 0 a 1
    async subirNube(telefono, archivo, recurso, avance) {
      const f = await panel({ accion: "firma", telefono, recurso });
      const fd = new FormData();
      fd.append("file", archivo);
      fd.append("api_key", f.api_key);
      fd.append("public_id", f.public_id);
      fd.append("timestamp", String(f.timestamp));
      fd.append("signature", f.signature);
      return await new Promise((ok, mal) => {
        const x = new XMLHttpRequest();
        x.open("POST", f.url);
        x.upload.onprogress = (e) => { if (e.lengthComputable && avance) avance(e.loaded / e.total); };
        x.onload = () => {
          let j = {}; try { j = JSON.parse(x.responseText); } catch (e) {}
          if (x.status >= 200 && x.status < 300 && j.public_id) ok({ public_id: j.public_id, url: j.secure_url });
          else mal(new Error("Cloudinary no aceptó el archivo" + (j.error && j.error.message ? ": " + j.error.message : "")));
        };
        x.onerror = () => mal(new Error("No se pudo subir el archivo: revisá la conexión"));
        x.send(fd);
      });
    },
    // Le pide a la función que lo mande por WhatsApp (Cloudinary lo comprime antes)
    async enviarNube(telefono, datos) { return await panel(Object.assign({ accion: "adjunto_nube", telefono }, datos)); },
    // Guarda en Cloudinary la foto o el video que mandó el cliente y devuelve su dirección
    async guardarNube(wamid) { return await panel({ accion: "guardar_nube", wamid }); },
    // Manda un archivo (imagen, PDF, etc.) al cliente, con un texto opcional al pie
    // voz = true: se manda como nota de voz de WhatsApp (el archivo tiene que ser Ogg/Opus)
    async enviarArchivo(telefono, archivo, texto, voz) {
      const token = await window.CuentaCindy.token();
      const fd = new FormData();
      fd.append("accion", "adjunto");
      fd.append("telefono", telefono);
      fd.append("texto", texto || "");
      if (voz) fd.append("voz", "1");
      fd.append("archivo", archivo, archivo.name || "archivo");
      let r;
      try {
        r = await fetch(C().supabaseUrl.replace(/\/+$/, "") + "/functions/v1/panel", {
          method: "POST", headers: { Authorization: "Bearer " + (token || ""), apikey: C().supabaseKey }, body: fd,
        });
      } catch (e) { throw new Error("No se pudo conectar para mandar el archivo"); }
      let j = {};
      try { j = await r.json(); } catch (e) {}
      if (!r.ok || j.error) throw new Error(mensaje(j.error || "No se pudo mandar el archivo"));
      return j;
    },
    async archivo(mediaId) {
      const token = await window.CuentaCindy.token();
      const r = await fetch(C().supabaseUrl.replace(/\/+$/, "") + "/functions/v1/panel", {
        method: "POST",
        headers: { Authorization: "Bearer " + (token || ""), apikey: C().supabaseKey, "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "archivo", media_id: mediaId }),
      });
      if (!r.ok) { let m = "No se pudo abrir el archivo"; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
      return URL.createObjectURL(await r.blob());
    },
    // Tiempo real (WebSocket): avisa cambios de charlas, mensajes nuevos, estados de entrega y cambios del equipo.
    // Importante: la librería une el canal con la clave pública y recién después cambia al token de la cuenta Cindy;
    // con esa unión inicial la base no manda ningún evento (las tablas solo las ven las cuentas activas). Por eso el token
    // se carga ANTES de unirse. Si el canal se cae o el token vence, se vuelve a unir solo con un token nuevo.
    // Devuelve una función para dejar de escuchar.
    escuchar({ chat, mensaje, entrega, vendedor, estado, cambio }) {
      let canal = null, parado = false, intentos = 0, timer = null;
      const avisar = (s) => { try { estado && estado(s); } catch (e) {} };
      async function conectar() {
        if (parado) return;
        try { await sb.realtime.setAuth(); } catch (e) { /* token vencido: se reintenta abajo */ }
        if (parado) return;
        const viejo = canal; canal = null;
        if (viejo) { try { await sb.removeChannel(viejo); } catch (e) {} }
        if (parado) return;
        const mio = sb.channel("bandeja-" + Date.now().toString(36))
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "wa_estados" }, (p) => entrega && entrega(p.new))
          .on("postgres_changes", { event: "*", schema: "public", table: "wa_chats" }, (p) => chat && chat(p.new && p.new.telefono ? p.new : p.old))
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "wa_mensajes" }, (p) => mensaje && mensaje(p.new))
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "wa_mensajes" }, (p) => cambio && cambio(p.new))
          .on("postgres_changes", { event: "*", schema: "public", table: "wa_vendedores" }, (p) => {
            const v = p.new && p.new.clerk_id ? p.new : p.old;
            if (vendedor && v && v.clerk_id) vendedor({ id: v.clerk_id, nombre: v.nombre || v.usuario, usuario: v.usuario, rol: v.rol, activo: v.activo, ultimo_ingreso: v.ultimo_ingreso }, p.eventType);
          });
        canal = mio;
        mio.subscribe((s) => {
          if (canal !== mio) return;                       // un canal viejo que se está cerrando
          if (s === "SUBSCRIBED") { intentos = 0; avisar("SUBSCRIBED"); return; }
          if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") { avisar(s); reintentar(); }
        });
      }
      function reintentar() {
        if (parado) return;
        clearTimeout(timer);
        timer = setTimeout(conectar, intentos === 0 ? (intentos++, 300) : Math.min(15000, 1000 * Math.pow(2, intentos++ - 1)));
      }
      conectar();
      return () => { parado = true; clearTimeout(timer); const c = canal; canal = null; if (c) sb.removeChannel(c); };
    },
  };
  window.API = API;
})();
