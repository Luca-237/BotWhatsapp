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
      return chequear(await sb.from("wa_mensajes").select("wamid, telefono, direccion, tipo, texto, opcion_id, media_id, media_tipo, enviado_en, autor, crudo")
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
    async equipoCambiar(id, rol, activo) { return chequear(await sb.rpc("wa_equipo_cambiar", { p_clerk_id: id, p_rol: rol, p_activo: activo })); },
    async tomar(t) { return chequear(await sb.rpc("wa_tomar", { p_telefono: t })); },
    async soltar(t) { return chequear(await sb.rpc("wa_soltar", { p_telefono: t })); },
    async cerrar(t) { return chequear(await sb.rpc("wa_cerrar", { p_telefono: t })); },
    async enviar(telefono, texto) {
      const { data, error } = await sb.functions.invoke("panel", { body: { accion: "enviar", telefono, texto } });
      if (error) {
        let m = error.message;
        try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) {}
        throw new Error(mensaje(m));
      }
      if (data && data.error) throw new Error(data.error);
      return data;
    },
    // Manda un archivo (imagen, PDF, etc.) al cliente, con un texto opcional al pie
    async enviarArchivo(telefono, archivo, texto) {
      const token = await window.CuentaCindy.token();
      const fd = new FormData();
      fd.append("accion", "adjunto");
      fd.append("telefono", telefono);
      fd.append("texto", texto || "");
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
    // Tiempo real: avisa cambios de charlas, mensajes nuevos y estados de entrega. Devuelve una función para dejar de escuchar.
    escuchar({ chat, mensaje, entrega, estado }) {
      const canal = sb.channel("bandeja")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "wa_estados" }, (p) => entrega && entrega(p.new))
        .on("postgres_changes", { event: "*", schema: "public", table: "wa_chats" }, (p) => chat && chat(p.new && p.new.telefono ? p.new : p.old))
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "wa_mensajes" }, (p) => mensaje && mensaje(p.new))
        .subscribe((s) => estado && estado(s));
      return () => sb.removeChannel(canal);
    },
  };
  window.API = API;
})();
