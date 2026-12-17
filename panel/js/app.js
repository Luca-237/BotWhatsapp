// =====================================================================
//  Bandeja de WhatsApp: lista de charlas | charla | ficha (tipo Skype).
//  Los datos llegan por API (Supabase) y los cambios en vivo por Realtime
//  (WebSocket). Todo el texto del cliente se muestra como texto, nunca HTML.
// =====================================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const I = window.Icono;
  const P = window.Prioridad;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);


  // Pinta cambiando solo lo que cambió (en vez de reescribir todo): no hay parpadeo, las fotos ya cargadas no se
  // recargan, un audio que se está escuchando no se corta y no se pierde el scroll ni el hover.
  // Los nodos con data-k (cada mensaje, cada día) se reconocen por esa clave y no por su posición: si entra un
  // mensaje en el medio (por ejemplo al resincronizar), se agrega solo ese y los demás no se tocan ni se recargan.
  function igual(v, n) { return v.nodeType === n.nodeType && (v.nodeType === 1 ? v.outerHTML === n.outerHTML : v.nodeValue === n.nodeValue); }
  const clave = (x) => (x && x.nodeType === 1 ? x.getAttribute("data-k") : null);
  function sincronizar(el, nuevos) {
    const nuevasClaves = new Set(nuevos.map(clave).filter(Boolean));
    let cambio = false;
    nuevos.forEach((n, i) => {
      const kn = clave(n);
      let v = el.childNodes[i];
      if (kn && v && clave(v) !== kn) {
        const mismo = Array.from(el.childNodes).slice(i + 1).find((x) => clave(x) === kn);
        if (mismo) {
          // Se van los que quedaron en el medio y ya no están; si hay otros, se trae este a su lugar
          while (el.childNodes[i] !== mismo && !nuevasClaves.has(clave(el.childNodes[i]))) { el.removeChild(el.childNodes[i]); cambio = true; }
          if (el.childNodes[i] !== mismo) { el.insertBefore(mismo, el.childNodes[i]); cambio = true; }
        } else if (nuevasClaves.has(clave(v))) {
          el.insertBefore(n, v); cambio = true; return;          // uno nuevo en el medio
        }
        // Si no, el viejo se va y este es nuevo: se actualiza en el lugar (un mensaje temporal que ya tiene su id)
      }
      v = el.childNodes[i];
      if (!v) { el.appendChild(n); cambio = true; return; }
      if (igual(v, n)) return;
      cambio = true;
      if (v.nodeType !== 1 || v.nodeName !== n.nodeName || /^(AUDIO|VIDEO|IMG)$/.test(v.nodeName)) { el.replaceChild(n, v); return; }
      for (const at of Array.from(v.attributes)) if (!n.hasAttribute(at.name)) v.removeAttribute(at.name);
      for (const at of Array.from(n.attributes)) if (v.getAttribute(at.name) !== at.value) v.setAttribute(at.name, at.value);
      sincronizar(v, Array.from(n.childNodes));
    });
    while (el.childNodes.length > nuevos.length) { el.removeChild(el.lastChild); cambio = true; }
    return cambio;
  }
  function ponerHtml(el, html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    return sincronizar(el, Array.from(t.content.childNodes));
  }

  const S = {
    yo: null, vendedores: new Map(), chats: new Map(), mensajes: new Map(),
    filtro: "cola", buscar: "", sel: null, nuevas: new Set(), enCola: new Set(), cargado: false, archivos: new Map(), entregas: new Map(), adjuntos: [], cargando: new Set(), fallidos: new Set(), nube: false,
  };
  const sup = () => S.yo && (S.yo.rol === "supervisor" || S.yo.rol === "admin");

  // ---------- Utilidades ----------
  function toast(texto, error) {
    const t = document.createElement("div");
    t.className = "toast" + (error ? " error" : "");
    t.setAttribute("role", error ? "alert" : "status");
    t.textContent = texto;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), error ? 5200 : 3200);
  }
  const COLORES = ["#e84e1b", "#2f7a46", "#3b6fb6", "#8a4fbf", "#c2185b", "#00838f", "#b77b06", "#5d4037"];
  function colorDe(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORES[h % COLORES.length]; }
  function iniciales(nombre, tel) {
    const p = String(nombre || "").trim().split(/\s+/).filter(Boolean);
    if (!p.length) return String(tel || "?").slice(-2);
    return (p[0][0] + (p[1] ? p[1][0] : "")).toUpperCase();
  }
  const nombreChat = (c) => (c.datos && c.datos.nombre) || c.nombre || "+" + c.telefono;
  const telefonoLindo = (t) => "+" + String(t).replace(/^(\d{2})(9)(\d{3,4})(\d+)$/, "$1 $2 $3 $4");
  const hora = (f) => new Date(f).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  function dia(f) {
    const d = new Date(f), hoy = new Date(); const ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
    if (d.toDateString() === hoy.toDateString()) return "Hoy";
    if (d.toDateString() === ayer.toDateString()) return "Ayer";
    return d.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
  }
  function puntoEstado(c) {
    if (P.enCola(c, Date.now())) return P.nivel(c, Date.now());
    if (c.estado === "humano") return "naranja";
    return "gris";
  }

  // ---------- Tema y sonido ----------
  function pintarTema() {
    const oscuro = document.documentElement.dataset.tema === "oscuro";
    document.querySelectorAll("[data-tema-boton]").forEach((b) => { b.innerHTML = I(oscuro ? "sol" : "luna"); b.title = oscuro ? "Tema claro" : "Tema oscuro"; });
  }
  document.querySelectorAll("[data-tema-boton]").forEach((b) => b.addEventListener("click", () => {
    const t = document.documentElement.dataset.tema === "oscuro" ? "claro" : "oscuro";
    document.documentElement.dataset.tema = t;
    try { localStorage.setItem("bw-tema", t); } catch (e) {}
    pintarTema();
  }));
  function pintarSonido() {
    const b = $("btn-sonido");
    b.innerHTML = I(Alertas.silenciado ? "campanaNo" : "campana");
    b.title = Alertas.silenciado ? "Sonido apagado (tocá para prenderlo)" : "Sonido prendido (tocá para apagarlo)";
    b.classList.toggle("activo", !Alertas.silenciado);
    const a = $("activar-alertas");
    a.hidden = Alertas.activado || Alertas.silenciado;
    a.innerHTML = I("campana") + "Activar alertas";
  }
  $("btn-sonido").addEventListener("click", () => { Alertas.activar(); Alertas.setSilencio(!Alertas.silenciado); pintarSonido(); });
  $("activar-alertas").addEventListener("click", () => { if (Alertas.activar()) { Alertas.sonar(false); toast("Alertas activadas: va a sonar cuando entre una charla."); } pintarSonido(); });
  // Cualquier clic en la página ya habilita el audio (requisito de los navegadores)
  document.addEventListener("pointerdown", () => { if (!Alertas.activado && !Alertas.silenciado && S.yo) { Alertas.activar(); pintarSonido(); } }, { once: false });

  // ---------- Lista ----------
  function visibles() {
    const ahora = Date.now();
    const todas = [...S.chats.values()];
    let l;
    if (S.filtro === "cola") l = P.ordenarCola(todas, ahora);
    else if (S.filtro === "mias") l = todas.filter((c) => c.estado === "humano" && c.asignado_a === S.yo.id);
    else l = todas.slice();
    if (S.filtro !== "cola") l.sort((a, b) => new Date(b.ultimo_en || b.actualizado_en) - new Date(a.ultimo_en || a.actualizado_en));
    const q = S.buscar.trim().toLowerCase();
    if (q) l = l.filter((c) => [nombreChat(c), c.nombre, c.datos && c.datos.empresa, c.telefono].join(" ").toLowerCase().includes(q));
    return l;
  }

  function itemHtml(c) {
    const ahora = Date.now();
    const d = c.datos || {};
    const enCola = P.enCola(c, ahora);
    let lado;
    if (enCola) {
      const nv = P.nivel(c, ahora);
      const sr = P.sinRespuesta(c, ahora);
      lado = `<span class="espera ${nv}" title="${sr ? "El cliente no le contesta al bot desde hace" : "Esperando desde que el bot la derivó"}">${I("reloj")}${esc(P.hace(P.esperaDesde(c, ahora), ahora))}</span>`;
    } else lado = `<span>${esc(P.hace(c.ultimo_en || c.actualizado_en, ahora))}</span>`;
    let chips = "";
    if (enCola) chips = P.etiquetas(c, ahora).map((e) => `<span class="chip ${/Ventana|persona/.test(e) ? "rojo" : "naranja"}">${esc(e)}</span>`).join("");
    else if (c.estado === "humano" && c.motivo === "tomado" && c.asignado_a === S.yo.id) chips = `<span class="chip naranja">Mía · tomada del bot</span>`;
    else if (c.estado === "humano") chips = `<span class="chip ${c.asignado_a === S.yo.id ? "naranja" : ""}">${c.asignado_a === S.yo.id ? "Mía" : "De " + esc(c.asignado_nombre || "otra persona")}</span>`;
    else chips = `<span class="chip">${c.estado === "bot" ? "Con el bot" : "Cerrada"}</span>`;
    const quien = c.ultimo_direccion !== "saliente" ? "" : !c.ultimo_autor ? "Bot: " : c.ultimo_autor === S.yo.id ? "Vos: " : ((S.vendedores.get(c.ultimo_autor) || {}).nombre || "Vendedor") + ": ";
    const previa = c.ultimo_texto ? quien +String(c.ultimo_texto).split("\n")[0] : "";
    return `<button type="button" class="item${S.sel === c.telefono ? " activo" : ""}${S.nuevas.has(c.telefono) ? " nueva" : ""}" data-tel="${esc(c.telefono)}">
      <span class="avatar" style="background:${colorDe(c.telefono)}">${esc(iniciales(nombreChat(c), c.telefono))}<span class="punto ${puntoEstado(c)}"></span></span>
      <span style="min-width:0"><span class="nombre">${esc(nombreChat(c))}</span><span class="linea2">${esc(d.empresa || telefonoLindo(c.telefono))}</span>
        <span class="previa">${esc(previa)}</span><span class="chips">${chips}</span></span>
      <span class="lado">${lado}</span></button>`;
  }

  function pintarLista() {
    const l = visibles();
    const cola = P.ordenarCola([...S.chats.values()], Date.now());
    const mias = [...S.chats.values()].filter((c) => c.estado === "humano" && c.asignado_a === S.yo.id);
    $("n-cola").textContent = cola.length; $("n-cola").classList.toggle("hay", cola.length > 0); $("n-cola").classList.toggle("alerta", cola.length > 0);
    $("n-mias").textContent = mias.length; $("n-mias").classList.toggle("hay", mias.length > 0);
    Alertas.titulo(cola.length);
    if (!S.cargado) return;
    if (!l.length) {
      const txt = S.buscar ? "No hay charlas que coincidan." : S.filtro === "cola" ? "No hay nadie esperando. Cuando el bot derive una charla, o un cliente deje de contestarle al bot por 5 min, aparece acá y suena la alerta." : S.filtro === "mias" ? "No tenés charlas tomadas." : "Todavía no hay charlas.";
      ponerHtml($("lista"), `<div class="vacio">${I(S.filtro === "cola" ? "bandeja" : "charla")}${esc(txt)}</div>`);
      return;
    }
    ponerHtml($("lista"), l.map(itemHtml).join(""));
  }
  $("lista").addEventListener("click", (e) => { const b = e.target.closest(".item"); if (b) abrir(b.dataset.tel); });
  document.querySelectorAll(".pestanas button").forEach((b) => b.addEventListener("click", () => {
    S.filtro = b.dataset.filtro;
    document.querySelectorAll(".pestanas button").forEach((x) => x.classList.toggle("activo", x === b));
    pintarLista();
  }));
  $("buscar").addEventListener("input", (e) => { S.buscar = e.target.value; pintarLista(); });

  // ---------- Charla ----------
  async function abrir(tel) {
    if (S.sel !== tel) {
      if (S.adjuntos.length) quitarAdjuntos();
      if (grab) { descartarGrabacion(); toast("Se descartó la nota de voz que estabas grabando."); }
    }
    // En el celular, el botón "atrás" vuelve a la lista en vez de salir de la bandeja
    if (enCelular()) { if (history.state && history.state.charla) history.replaceState({ charla: tel }, ""); else history.pushState({ charla: tel }, ""); }
    S.sel = tel; S.nuevas.delete(tel);
    $("sin-charla").hidden = true;
    $("charla-activa").hidden = false;
    $("cuerpo").classList.add("viendo-charla");
    pintarLista(); pintarCabecera(); pintarFicha();
    $("mensajes").innerHTML = '<span class="esq" style="width:60%;height:38px;margin:8px 0"></span><span class="esq" style="width:45%;height:38px;align-self:flex-end"></span>';
    try {
      const ms = await API.mensajes(tel);
      if (S.sel !== tel) return;
      S.mensajes.set(tel, ms);
      try { (await API.estados(ms.filter((m) => m.direccion === "saliente").map((m) => m.wamid))).forEach(registrarEntrega); } catch (e) {}
      pintarMensajes(true);
    } catch (e) { toast(e.message, true); }
  }
  $("btn-volver").innerHTML = I("volver");
  const enCelular = () => window.matchMedia("(max-width: 760px)").matches;
  function volverALista() {
    if (grab) descartarGrabacion();
    menuAdjuntar(false);
    $("cuerpo").classList.remove("viendo-charla");
  }
  $("btn-volver").addEventListener("click", () => { if (history.state && history.state.charla) history.back(); else volverALista(); });
  window.addEventListener("popstate", () => {
    if ($("visor").open && !(history.state && history.state.visor)) { cerrarVisor(); return; }
    if (!(history.state && history.state.charla)) volverALista();
  });

  function pintarCabecera() {
    const c = S.chats.get(S.sel); if (!c) return;
    const d = c.datos || {};
    const av = $("charla-avatar");
    av.style.background = colorDe(c.telefono);
    av.innerHTML = esc(iniciales(nombreChat(c), c.telefono)) + `<span class="punto ${puntoEstado(c)}"></span>`;
    $("charla-nombre").textContent = nombreChat(c) + (d.empresa ? " · " + d.empresa : "");
    let estado;
    if (c.estado === "bot") estado = P.sinRespuesta(c, Date.now()) ? "No le contesta al bot hace " + P.hace(c.ultimo_en, Date.now()) : "La está atendiendo el bot";
    else if (c.estado === "cerrado") estado = "Cerrada";
    else if (!c.asignado_a) estado = "Esperando a una persona hace " + P.hace(c.derivado_en, Date.now());
    else estado = c.asignado_a === S.yo.id ? "La tenés vos" : "La tiene " + (c.asignado_nombre || "otra persona");
    $("charla-sub").textContent = telefonoLindo(c.telefono) + " · " + estado;
    // Acciones
    const mia = c.asignado_a === S.yo.id;
    let h = "";
    if (P.sePuedeTomar(c)) h += `<button type="button" class="btn-sec primario" data-accion="tomar" title="${c.estado === "bot" ? "El bot deja de contestar hasta que la sueltes" : "La atendés vos"}">${I("tomar")}Tomar</button>`;
    if (P.sinRespuesta(c, Date.now())) h += `<button type="button" class="btn-sec" data-accion="dejar" title="Que siga el bot; el aviso vuelve si hay mensajes nuevos">${I("soltar")}Dejar con el bot</button>`;
    if (c.estado === "humano" && c.asignado_a && (mia || sup())) {
      if (P.vuelveAlBot(c)) h += `<button type="button" class="btn-sec" data-accion="devolver" title="Vuelve al bot, que sigue el guion donde quedó">${I("soltar")}Soltar</button>`;
      else h += `<button type="button" class="btn-sec" data-accion="soltar" title="Vuelve a la cola de espera">${I("soltar")}Soltar</button>`;
      h += `<button type="button" class="btn-sec" data-accion="cerrar" title="Termina la atención; si vuelve a escribir lo atiende el bot">${I("cerrar")}Cerrar</button>`;
    }
    h += `<button type="button" class="btn-icono plano" data-accion="ficha" title="Mostrar u ocultar la ficha" aria-label="Ficha">${I("ficha")}</button>`;
    $("charla-acciones").innerHTML = h;
    pintarCompositor();
  }

  function pintarCompositor() {
    const c = S.chats.get(S.sel); if (!c) return;
    const ahora = Date.now();
    const puede = c.estado === "humano" && (c.asignado_a === S.yo.id || (sup() && c.asignado_a));
    const v = P.ventanaRestante(c, ahora);
    const abierta = v != null && v > 0;
    $("compositor").hidden = !(puede && abierta);
    if ($("compositor").hidden && grab) { descartarGrabacion(); toast("Se descartó la nota de voz: ya no podés escribir en esta charla."); }
    pintarBotonEnviar();
    const b = $("bloqueo");
    let motivo = "";
    if (c.estado === "bot") motivo = "La está atendiendo el bot. Si querés responder vos, tomala: el bot deja de contestar hasta que la sueltes.";
    else if (c.estado === "cerrado") motivo = "Esta charla está cerrada. Si el cliente vuelve a escribir, lo atiende el bot.";
    else if (!c.asignado_a) motivo = "Tomala para poder responder.";
    else if (!puede) motivo = "La está atendiendo " + (c.asignado_nombre || "otra persona") + ".";
    else if (!abierta) motivo = P.textoVentana(c, ahora);
    b.hidden = !motivo;
    b.innerHTML = esc(motivo) + (P.sePuedeTomar(c) ? ` <button type="button" class="btn-sec primario" data-accion="tomar">${I("tomar")}Tomar</button>` : "");
    const nota = $("nota-ventana");
    nota.textContent = puede && abierta ? P.textoVentana(c, ahora) : "";
    nota.classList.toggle("urgente", abierta && v < 240);
  }

  // Tildes como en WhatsApp: reloj = saliendo, ✓ enviado, ✓✓ entregado, ✓✓ en color = leído, ! = no llegó
  const RANGO_ENTREGA = { sent: 1, delivered: 2, read: 3, failed: 4 };
  function registrarEntrega(e) {
    if (!e || !e.wamid || !RANGO_ENTREGA[e.estado]) return false;
    const antes = S.entregas.get(e.wamid);
    if (antes && RANGO_ENTREGA[antes.estado] >= RANGO_ENTREGA[e.estado]) return false;
    S.entregas.set(e.wamid, e);
    return true;
  }
  function tildeHtml(m) {
    if (m._enviando) return `<span class="tilde saliendo" title="Enviando…">${I("reloj")}</span>`;
    const e = S.entregas.get(m.wamid);
    if (!e) return `<span class="tilde" title="Enviado a WhatsApp (sin confirmación todavía)">${I("tilde")}</span>`;
    if (e.estado === "failed") {
      const err = Array.isArray(e.errores) && e.errores[0] ? (e.errores[0].title || e.errores[0].message || "") : "";
      return `<span class="tilde fallido" title="${esc("No llegó" + (err ? ": " + err : ""))}">${I("alerta")}</span>`;
    }
    if (e.estado === "read") return `<span class="tilde leido" title="Leído">${I("tildes")}</span>`;
    if (e.estado === "delivered") return `<span class="tilde" title="Entregado">${I("tildes")}</span>`;
    return `<span class="tilde" title="Enviado">${I("tilde")}</span>`;
  }

  function burbujaHtml(m, previo) {
    const deCliente = m.direccion === "entrante";
    const vendedor = !deCliente && m.autor;
    const clase = deCliente ? "cliente" : vendedor ? "vendedor" : "bot";
    const seguida = previo && previo.direccion === m.direccion && (previo.autor || null) === (m.autor || null);
    let autor = "";
    if (!seguida && !deCliente) autor = `<span class="autor">${vendedor ? esc((S.vendedores.get(m.autor) || {}).nombre || "Vendedor") : "Bot"}</span>`;
    let cuerpo;
    if (m.media_id) cuerpo = medioHtml(m, deCliente);
    else if (deCliente && m.opcion_id) {
      cuerpo = `<span class="eleccion">${I("cerrar")}${esc(m.texto)}</span>`;
    } else if (!deCliente && m.tipo === "interactive" && /\n· /.test(m.texto || "")) {
      const [cab, ...ops] = String(m.texto).split("\n· ");
      cuerpo = esc(cab) + `<span class="opciones">${ops.map((o) => `<span>${esc(o)}</span>`).join("")}</span>`;
    } else if (!deCliente && m.tipo === "document") {
      cuerpo = `<span class="archivo">${I("archivo")}<span>${esc(String(m.texto || "").replace(/^\[documento\]\s*/, ""))}</span></span>`;
    } else cuerpo = esc(m.texto || (m.tipo === "audio" ? "Audio" : "[" + m.tipo + "]"));
    return `<div class="burbuja ${clase}${seguida ? " seguida" : ""}${m._enviando ? " enviando" : ""}" data-k="m-${esc(m.wamid)}">${autor}${cuerpo}<span class="meta">${esc(hora(m.enviado_en))}${deCliente ? "" : tildeHtml(m)}</span></div>`;
  }

  // Fotos, audios, videos y documentos dentro de la charla
  const esArchivoNombre = (t) => /\.\w{2,4}$/.test(t || "");
  function pieHtml(m) { return m.texto && !esArchivoNombre(m.texto) && m.texto !== "Nota de voz" ? `<span class="pie">${esc(m.texto)}</span>` : ""; }
  // Fotos y videos guardados en Cloudinary: miniatura liviana para la charla y el archivo completo para verlo en grande
  function nubeMiniatura(m) {
    if (!m.media_url) return "";
    const c = /^https:\/\/res\.cloudinary\.com\/([^/]+)\//.exec(m.media_url);
    if (!c || !m.media_nube || m.media_recurso !== "image") return m.media_url;
    return `https://res.cloudinary.com/${c[1]}/image/upload/f_auto,q_auto,c_limit,w_720,h_720/${m.media_nube}`;
  }
  function progresoHtml(m) {
    if (!m._enviando || m._avance == null) return "";
    const pct = Math.round(m._avance * 100);
    const txt = pct < 100 ? `Subiendo ${pct} %` : m.tipo === "video" ? "Comprimiendo el video para WhatsApp…" : "Mandando…";
    return `<span class="progreso" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="progreso-txt">${txt}</span>`;
  }
  function medioHtml(m, deCliente) {
    const mt = (m.media_tipo || "").toLowerCase();
    const id = m.media_id, url = S.archivos.get(id) || (m.media_recurso === "image" || m.media_recurso === "video" ? nubeMiniatura(m) : "");
    const tipo = m.tipo === "sticker" ? "image" : m.tipo === "document" ? "document" : /^image\//.test(mt) ? "image"
      : /^audio\//.test(mt) || m.tipo === "audio" ? "audio" : /^video\//.test(mt) || m.tipo === "video" ? "video" : "document";
    const fallo = S.fallidos.has(id) ? `<button type="button" class="btn-sec chico" data-reintentar="${esc(id)}">Reintentar</button>` : "";
    if (tipo === "image") {
      if (url) return `<button type="button" class="foto" data-ver="${esc(m.media_url && !m._enviando ? m.media_url : url)}" aria-label="Ver la foto en grande"><img src="${esc(url)}" alt="${deCliente ? "Foto del cliente" : "Foto enviada"}"></button>` + progresoHtml(m) + pieHtml(m);
      return `<span class="foto vacia">${I("imagen")}<span>${fallo ? "No se pudo cargar la foto" : "Cargando foto…"}</span>${fallo}</span>` + pieHtml(m);
    }
    if (tipo === "audio") {
      const voz = /opus/.test(mt) || m.texto === "Nota de voz";
      const cab = `<span class="audio-ic${voz ? " voz" : ""}">${I(voz ? "microfono" : "musica")}</span>`;
      if (url) return `<span class="audio">${cab}<audio controls preload="metadata" src="${esc(url)}"></audio></span>`;
      return `<span class="audio">${cab}<span class="audio-txt">${fallo ? "No se pudo cargar el audio" : voz ? "Nota de voz…" : "Audio…"}</span>${fallo}</span>`;
    }
    if (tipo === "video") {
      if (url) return `<video class="video" controls playsinline preload="metadata" src="${esc(url)}"></video>` + progresoHtml(m) + pieHtml(m);
      return `<button type="button" class="video-tapa" data-media="${esc(id)}" data-tipo="video"${m._enviando ? " disabled" : ""}>${I("play")}<span>Ver video</span></button>` + pieHtml(m);
    }
    const nombre = String(m.texto || mt || "Archivo").replace(/^\[documento\]\s*/, "");
    return `<span class="archivo">${I("archivo")}<span class="archivo-nombre">${esc(nombre)}</span>${m._enviando ? "" : `<button type="button" class="btn-sec" data-media="${esc(id)}" data-tipo="${esc(mt)}">Abrir</button>`}</span>`;
  }
  // Las fotos y los audios de la charla abierta se cargan solos (de a 3); los videos y documentos, al tocarlos
  function cargarMedios() {
    const tel = S.sel;
    const ms = S.mensajes.get(tel) || [];
    for (const m of ms) {
      if (S.cargando.size >= 3) break;
      if (!m.media_id || m._enviando || m.media_url || S.archivos.has(m.media_id) || S.cargando.has(m.media_id) || S.fallidos.has(m.media_id)) continue;
      const aNube = S.nube && (m.tipo === "image" || m.tipo === "sticker" || m.tipo === "video");
      if (!(aNube || m.tipo === "image" || m.tipo === "sticker" || m.tipo === "audio")) continue;
      const id = m.media_id;
      S.cargando.add(id);
      // Con Cloudinary: se guarda una copia (Meta los borra a los pocos días); si falla, se ve directo de Meta
      const traer = aNube
        ? API.guardarNube(m.wamid).then((r) => { m.media_url = r.media_url; if (r.media_nube) m.media_nube = r.media_nube; m.media_recurso = m.tipo === "video" ? "video" : "image"; })
            .catch(() => (m.tipo === "video" ? Promise.reject(new Error("video")) : API.archivo(id).then((u) => { S.archivos.set(id, u); })))
        : API.archivo(id).then((u) => { S.archivos.set(id, u); });
      traer
        .catch(() => { S.fallidos.add(id); })
        .finally(() => { S.cargando.delete(id); if (S.sel === tel) pintarMensajes(false); });
    }
  }

  function pintarMensajes(alFinal) {
    const cont = $("mensajes");
    const ms = S.mensajes.get(S.sel) || [];
    const c = S.chats.get(S.sel);
    const cerca = cont.scrollHeight - cont.scrollTop - cont.clientHeight < 120;
    const altoAntes = cont.scrollHeight;
    let h = "", ultDia = "", prev = null, avisoDerivado = false;
    for (const m of ms) {
      const d = dia(m.enviado_en);
      if (d !== ultDia) { h += `<div class="dia" data-k="d-${esc(d)}">${esc(d)}</div>`; ultDia = d; prev = null; }
      if (!avisoDerivado && c && c.derivado_en && new Date(m.enviado_en) > new Date(c.derivado_en)) {
        h += `<div class="aviso-sistema" data-k="aviso">El bot derivó la charla · ${esc(hora(c.derivado_en))}</div>`; avisoDerivado = true; prev = null;
      }
      h += burbujaHtml(m, prev); prev = m;
    }
    if (!ms.length) h = '<div class="vacio">Sin mensajes.</div>';
    const cambio = ponerHtml(cont, h);
    if (alFinal || (cambio && cerca && cont.scrollHeight > altoAntes)) cont.scrollTop = cont.scrollHeight;
    cargarMedios();
  }
  // Las fotos y los videos tienen el lugar reservado desde antes de cargar (ver app.css): al terminar de cargar
  // no cambia el alto de la charla, así que no hay saltos mientras se scrollea.
  // Un solo audio o video a la vez, como en WhatsApp
  $("mensajes").addEventListener("play", (e) => { document.querySelectorAll("#mensajes audio, #mensajes video").forEach((x) => { if (x !== e.target) x.pause(); }); }, true);
  $("mensajes").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-reintentar]");
    if (r) { S.fallidos.delete(r.dataset.reintentar); pintarMensajes(false); return; }
    const f = e.target.closest("[data-ver]");
    if (f) { abrirVisor(f.dataset.ver); return; }
    const b = e.target.closest("[data-media]"); if (!b || b.disabled) return;
    const span = b.querySelector("span") || b;
    const antes = span.textContent;
    b.disabled = true; span.textContent = "Abriendo…";
    try {
      const url = S.archivos.get(b.dataset.media) || await API.archivo(b.dataset.media);
      S.archivos.set(b.dataset.media, url);
      if (b.dataset.tipo === "video" || /^video\//.test(b.dataset.tipo)) {
        pintarMensajes(false);
        const v = Array.from($("mensajes").querySelectorAll("video")).find((x) => x.getAttribute("src") === url);
        if (v) v.play().catch(() => {});
      } else { window.open(url, "_blank", "noopener"); span.textContent = antes; b.disabled = false; }
    } catch (err) { toast(err.message, true); span.textContent = antes; b.disabled = false; }
  });

  // Visor de fotos a pantalla completa
  $("visor-cerrar").innerHTML = I("x");
  $("visor-bajar").innerHTML = I("descargar") + "<span>Descargar</span>";
  function abrirVisor(id) {
    const url = S.archivos.get(id) || (/^(https:|blob:)/.test(id) ? id : ""); if (!url) return;
    $("visor-img").src = url;
    $("visor-bajar").href = url;
    $("visor-bajar").download = "foto-" + new Date().toISOString().slice(0, 10) + ".jpg";
    const d = $("visor");
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    // "Atrás" cierra la foto y deja la charla abierta
    history.pushState(Object.assign({}, history.state, { visor: true }), "");
  }
  function cerrarVisor() { const d = $("visor"); if (d.open) { if (d.close) d.close(); else d.removeAttribute("open"); } }
  function salirVisor() { if (history.state && history.state.visor) history.back(); else cerrarVisor(); }
  $("visor-cerrar").addEventListener("click", salirVisor);
  $("visor").addEventListener("click", (e) => { if (e.target === $("visor") || e.target.classList.contains("visor-centro")) salirVisor(); });
  $("visor").addEventListener("cancel", (e) => { e.preventDefault(); salirVisor(); });   // tecla Esc

  // ---------- Ficha ----------
  function pintarFicha() {
    const c = S.chats.get(S.sel);
    if (!c) { $("ficha-contenido").innerHTML = '<p class="vacio">Elegí una conversación para ver sus datos.</p>'; $("ficha-botones").innerHTML = ""; return; }
    const d = c.datos || {};
    const campos = [["Nombre", d.nombre || c.nombre], ["Teléfono", telefonoLindo(c.telefono)], ["Empresa", d.empresa], ["Ciudad", d.ciudad], ["Ocasión", d.ocasion],
      ["Productos", [d.productos, d.productos_extra].filter(Boolean).join(" + ")], ["Cantidad", d.cantidad], ["Para cuándo", d.fecha], ["Logo", d.logo],
      ["Origen", d.origen === "anuncio" ? "Anuncio de personalizados" : d.origen ? "Mensaje directo" : ""],
      ["Por qué se derivó", { derivado: "Completó el guion", parcial: "Pidió una persona o el bot no entendió", mayorista: "Es para revender (mayorista)" }[c.motivo] || ""]];
    let asign = "";
    if (c.estado === "humano") asign = `<div class="estado-asignado">${c.asignado_a ? "Atiende: <strong>" + esc(c.asignado_nombre || "—") + "</strong> desde las " + esc(hora(c.tomado_en)) : "Esperando a una persona hace " + esc(P.hace(c.derivado_en, Date.now()))}</div>`;
    $("ficha-contenido").innerHTML = asign + "<dl>" + campos.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("") + "</dl>";
    $("ficha-botones").innerHTML = d.ficha ? `<button type="button" class="btn-icono plano" id="copiar-ficha" title="Copiar la ficha" aria-label="Copiar la ficha">${I("copiar")}</button>` : "";
  }
  $("ficha").addEventListener("click", async (e) => {
    if (!e.target.closest("#copiar-ficha")) return;
    const c = S.chats.get(S.sel);
    try { await navigator.clipboard.writeText((c.datos || {}).ficha || ""); toast("Ficha copiada."); } catch (err) { toast("No se pudo copiar.", true); }
  });

  // ---------- Acciones ----------
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-accion]"); if (!b || !S.sel) return;
    const a = b.dataset.accion, tel = S.sel;
    if (a === "ficha") { $("cuerpo").classList.toggle(matchMedia("(max-width: 1180px)").matches ? "ficha-abierta" : "sin-ficha"); e.stopPropagation(); return; }
    if (a === "cerrar" && !confirmarCerrar()) return;
    b.disabled = true;
    try {
      if (a === "tomar") { await API.tomar(tel); toast("La charla es tuya. Ya podés responder."); }
      if (a === "soltar") { await API.soltar(tel); toast("Volvió a la cola de espera."); }
      if (a === "devolver") { await API.devolverBot(tel); toast("La soltaste: el bot sigue el guion donde quedó."); }
      if (a === "dejar") { await API.dejarConBot(tel); toast("Sigue con el bot. Si vuelve a quedar sin respuesta, avisa de nuevo."); }
      if (a === "cerrar") { await API.cerrar(tel); toast("Charla cerrada."); }
      await refrescarChat(tel);
      if (a === "tomar") $("texto").focus();
    } catch (err) { toast(err.message, true); await refrescarChat(tel); }
    finally { b.disabled = false; }
  });
  // La ficha flotante (pantallas medianas y celular) se cierra tocando cualquier otra parte o con Esc
  document.addEventListener("pointerdown", (e) => {
    const c = $("cuerpo");
    if (!c.classList.contains("ficha-abierta")) return;
    if (e.target.closest("#ficha") || e.target.closest('[data-accion="ficha"]')) return;
    c.classList.remove("ficha-abierta");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("cuerpo").classList.contains("ficha-abierta")) $("cuerpo").classList.remove("ficha-abierta");
  });
  // Los diálogos (Equipo) se cierran tocando el fondo oscuro de afuera
  document.querySelectorAll("dialog.dlg").forEach((d) => d.addEventListener("click", (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  }));

  // Confirmación sin diálogos del navegador: segundo clic dentro de 4 s
  let cerrarPendiente = 0;
  function confirmarCerrar() {
    if (Date.now() - cerrarPendiente < 4000) { cerrarPendiente = 0; return true; }
    cerrarPendiente = Date.now();
    toast("Tocá Cerrar otra vez para confirmar.");
    return false;
  }

  // ---------- Enviar ----------
  const ta = $("texto");
  const tactil = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  $("btn-enviar").innerHTML = I("enviar");
  $("btn-microfono").innerHTML = I("microfono");
  if (tactil) ta.placeholder = "Mensaje";
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 140) + "px"; pintarBotonEnviar(); });
  // En la PC Enter envía; en el celular Enter baja de línea (como en WhatsApp) y se envía con el botón
  ta.addEventListener("keydown", (e) => { if (!tactil && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("compositor").requestSubmit(); } });
  // Sin texto ni archivos se ve el micrófono; apenas se escribe algo, el botón de enviar
  function pintarBotonEnviar() {
    const vacio = !ta.value.trim() && !S.adjuntos.length;
    const mic = vacio && window.Grabador && Grabador.soportado();
    $("btn-microfono").hidden = !mic;
    $("btn-enviar").hidden = mic;
  }

  // ---------- Adjuntos: menú (cámara, video, galería, documento), arrastrar y soltar, o pegar ----------
  const MAX_ADJUNTOS = 10;
  function tamanio(n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / Medios.MB).toFixed(1) + " MB"; }
  async function agregarArchivos(lista) {
    const archivos = Array.from(lista || []).filter(Boolean);
    if (!archivos.length) return;
    if ($("compositor").hidden) { toast("Para mandar un archivo primero tomá la charla.", true); return; }
    const tel = S.sel;
    let aviso = null;
    for (let f of archivos) {
      if (S.adjuntos.length >= MAX_ADJUNTOS) { toast("Se pueden mandar hasta " + MAX_ADJUNTOS + " archivos juntos.", true); break; }
      // Una imagen pegada sin nombre propio
      if (!f.name || f.name === "image.png") f = new File([f], "imagen-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + "." + ((f.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: f.type });
      f = Medios.normalizar(f);
      const c = Medios.clasificar(f, S.nube);
      if (c.error) { toast((archivos.length > 1 ? f.name + ": " : "") + c.error, true); continue; }
      if (c.tipo === "image") {
        if (!aviso && f.size > 1.5 * Medios.MB) { toast("Preparando la foto…"); aviso = true; }
        try { f = await Medios.prepararImagen(f); } catch (e) { toast(e.message, true); continue; }
      }
      if (S.sel !== tel) return;                     // cambió de charla mientras se preparaba
      const tipo = c.tipo === "image" && !/^image\/(jpeg|png)$/.test(f.type) ? "document" : c.tipo;
      S.adjuntos.push({ file: f, tipo, url: tipo === "image" || tipo === "video" ? URL.createObjectURL(f) : "" });
    }
    pintarAdjuntos();
    if (!tactil) ta.focus();
  }
  function iconoTipo(t) { return t === "video" ? "video" : t === "audio" ? "microfono" : t === "image" ? "imagen" : "archivo"; }
  function pintarAdjuntos() {
    const a = $("adjunto");
    if (!S.adjuntos.length) { a.hidden = true; a.innerHTML = ""; pintarBotonEnviar(); return; }
    const pie = S.adjuntos.some((x) => x.tipo !== "audio");
    a.innerHTML = '<div class="adjuntos-fila">' + S.adjuntos.map((x, i) => `<div class="adj">`
      + (x.tipo === "image" ? `<img src="${esc(x.url)}" alt="">` : x.tipo === "video" ? `<video src="${esc(x.url)}" muted playsinline preload="metadata"></video><span class="adj-tipo">${I("video")}</span>` : `<span class="ic-doc">${I(iconoTipo(x.tipo))}</span>`)
      + `<span class="adj-nombre">${esc(x.voz ? "Nota de voz" : x.file.name)}</span><span class="adj-peso">${esc(tamanio(x.file.size))}</span>`
      + `<button type="button" class="adj-quitar" data-quitar="${i}" aria-label="Quitar ${esc(x.file.name)}">${I("x")}</button></div>`).join("") + "</div>"
      + `<span class="adjuntos-nota">${S.adjuntos.length > 1 ? S.adjuntos.length + " archivos. " : ""}${pie ? "El texto que escribas va al pie" + (S.adjuntos.length > 1 ? " del primero." : ".") : "Se mandan tal cual."}</span>`;
    a.hidden = false;
    pintarBotonEnviar();
  }
  function quitarAdjuntos(liberar = true) {
    if (liberar) S.adjuntos.forEach((x) => { if (x.url) URL.revokeObjectURL(x.url); });
    S.adjuntos = [];
    pintarAdjuntos();
  }
  $("adjunto").addEventListener("click", (e) => {
    const b = e.target.closest("[data-quitar]"); if (!b) return;
    const [x] = S.adjuntos.splice(Number(b.dataset.quitar), 1);
    if (x && x.url) URL.revokeObjectURL(x.url);
    pintarAdjuntos();
  });

  // Menú del clip
  $("btn-adjuntar").innerHTML = I("clip");
  const menuAdj = $("menu-adjuntar");
  menuAdj.querySelectorAll("[data-icono]").forEach((b) => b.insertAdjacentHTML("afterbegin", I(b.dataset.icono)));
  if (!tactil) menuAdj.querySelectorAll(".solo-tactil").forEach((b) => b.remove());
  function menuAdjuntar(abrirlo) {
    menuAdj.hidden = !abrirlo;
    $("btn-adjuntar").setAttribute("aria-expanded", abrirlo ? "true" : "false");
  }
  $("btn-adjuntar").addEventListener("click", (e) => { e.stopPropagation(); menuAdjuntar(menuAdj.hidden); });
  menuAdj.addEventListener("click", (e) => {
    const b = e.target.closest("[data-entrada]"); if (!b) return;
    menuAdjuntar(false);
    $(b.dataset.entrada).click();
  });
  document.addEventListener("click", (e) => { if (!menuAdj.hidden && !e.target.closest("#menu-adjuntar")) menuAdjuntar(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menuAdj.hidden) menuAdjuntar(false); });
  ["in-camara", "in-video", "in-galeria", "in-doc"].forEach((id) => $(id).addEventListener("change", (e) => { const fs = [...e.target.files]; e.target.value = ""; agregarArchivos(fs); }));

  ta.addEventListener("paste", (e) => {
    const fs = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (fs.length) { e.preventDefault(); agregarArchivos(fs); }
  });
  let arrastres = 0;
  const hayArchivos = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  $("charla").addEventListener("dragenter", (e) => { if (!hayArchivos(e) || !S.sel) return; e.preventDefault(); arrastres++; $("soltar-aqui").hidden = false; });
  $("charla").addEventListener("dragover", (e) => { if (hayArchivos(e) && S.sel) e.preventDefault(); });
  $("charla").addEventListener("dragleave", () => { if (--arrastres <= 0) { arrastres = 0; $("soltar-aqui").hidden = true; } });
  $("charla").addEventListener("drop", (e) => {
    if (!hayArchivos(e) || !S.sel) return;
    e.preventDefault(); arrastres = 0; $("soltar-aqui").hidden = true;
    agregarArchivos(e.dataTransfer.files);
  });

  // Manda un archivo; mientras sube se ve en la charla con "Enviando"
  async function mandarAdjunto(tel, a, texto) {
    const { file } = a;
    const mime = a.voz ? "audio/ogg; codecs=opus" : (file.type || "").toLowerCase();
    const tmp = "tmp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    const url = a.url || (a.tipo === "audio" ? URL.createObjectURL(file) : "");
    if (url) S.archivos.set(tmp, url);
    const temporal = { wamid: tmp, telefono: tel, direccion: "saliente", tipo: a.tipo, texto: a.voz ? "Nota de voz" : texto || file.name, media_id: tmp, media_tipo: mime, enviado_en: new Date().toISOString(), autor: S.yo.id, _enviando: true };
    const lista = S.mensajes.get(tel) || []; lista.push(temporal); S.mensajes.set(tel, lista);
    if (S.sel === tel) pintarMensajes(true);
    try {
      let r;
      if (S.nube && (a.tipo === "image" || a.tipo === "video")) {
        // Sube directo a Cloudinary (con barra de avance); Cloudinary lo comprime y la función lo manda por WhatsApp
        temporal._avance = 0;
        let ultimo = -1;
        const sub = await API.subirNube(tel, file, a.tipo, (x) => {
          const pct = Math.floor(x * 100);
          if (pct === ultimo) return;
          ultimo = pct; temporal._avance = x;
          if (S.sel === tel) pintarMensajes(false);
        });
        temporal._avance = 1;
        if (S.sel === tel) pintarMensajes(false);
        const segundos = a.tipo === "video" ? await Medios.duracionVideo(file) : 0;
        const datos = { public_id: sub.public_id, recurso: a.tipo, segundos, texto, nombre: file.name };
        r = await API.enviarNube(tel, datos);
        // Un video largo puede tardar en comprimirse: se vuelve a pedir (hasta unos 8 minutos en total)
        for (let i = 0; i < 5 && r && r.pendiente; i++) r = await API.enviarNube(tel, datos);
        if (r && r.pendiente) throw new Error("Cloudinary sigue comprimiendo el video. Probá mandarlo de nuevo en unos minutos.");
        if (r && r.media_url) { temporal.media_url = r.media_url; temporal.media_nube = r.media_nube || sub.public_id; temporal.media_recurso = a.tipo; }
      } else {
        r = await API.enviarArchivo(tel, file, a.tipo === "audio" ? "" : texto, !!a.voz);
      }
      // Se sigue viendo (o escuchando) sin volver a bajarlo de Meta
      if (url && r && r.media_id) S.archivos.set(String(r.media_id), url);
      if (temporal._enviando && (S.mensajes.get(tel) || []).includes(temporal)) {
        temporal._enviando = false; delete temporal._avance;
        if (r && r.wamid) temporal.wamid = r.wamid;
        if (r && r.media_id) temporal.media_id = String(r.media_id);
      }
      if (S.sel === tel) pintarMensajes(false);
      return true;
    } catch (err) {
      toast(err.message, true);
      S.mensajes.set(tel, (S.mensajes.get(tel) || []).filter((m) => m !== temporal));
      S.archivos.delete(tmp);
      if (S.sel === tel) pintarMensajes(false);
      return false;
    }
  }

  async function mandarTexto(tel, texto) {
    const temporal = { wamid: "tmp-" + Date.now(), telefono: tel, direccion: "saliente", tipo: "text", texto, enviado_en: new Date().toISOString(), autor: S.yo.id, _enviando: true };
    const lista = S.mensajes.get(tel) || []; lista.push(temporal); S.mensajes.set(tel, lista);
    pintarMensajes(true);
    try {
      const r = await API.enviar(tel, texto);
      // Confirmado: queda como enviado ya mismo (si el WebSocket llega después, lo reemplaza por el real)
      if (temporal._enviando && (S.mensajes.get(tel) || []).includes(temporal)) {
        temporal._enviando = false; if (r && r.wamid) temporal.wamid = r.wamid;
        if (S.sel === tel) pintarMensajes(false);
      }
      return true;
    } catch (err) {
      toast(err.message, true);
      S.mensajes.set(tel, (S.mensajes.get(tel) || []).filter((m) => m !== temporal));
      if (S.sel === tel) pintarMensajes(true);
      return false;
    }
  }

  let enviando = false;
  $("compositor").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (enviando) return;
    const texto = ta.value.trim(), tel = S.sel;
    if (!tel || (!texto && !S.adjuntos.length)) return;
    const lista = S.adjuntos.slice();
    const conPie = lista.findIndex((x) => x.tipo !== "audio");
    if (lista.length && conPie >= 0 && texto.length > 1024) { toast("El texto que acompaña al archivo es demasiado largo (máximo 1.024 caracteres).", true); return; }
    enviando = true;
    $("btn-enviar").disabled = true;
    S.adjuntos = []; pintarAdjuntos();
    ta.value = ""; ta.style.height = "auto"; pintarBotonEnviar();
    try {
      for (let i = 0; i < lista.length; i++) {
        const ok = await mandarAdjunto(tel, lista[i], i === conPie ? texto : "");
        if (!ok) {
          // Lo que no salió vuelve al compositor para reintentar
          if (S.sel === tel) { S.adjuntos = lista.slice(i).concat(S.adjuntos); pintarAdjuntos(); if (i <= conPie && texto && !ta.value) ta.value = texto; }
          return;
        }
      }
      if (texto && (!lista.length || conPie < 0)) {
        if (!(await mandarTexto(tel, texto)) && S.sel === tel && !ta.value) ta.value = texto;
      }
    } finally {
      enviando = false;
      $("btn-enviar").disabled = false;
      pintarBotonEnviar();
      if (!tactil) ta.focus();
    }
  });

  // ---------- Notas de voz ----------
  // Se graba con el micrófono y llega al cliente como nota de voz de WhatsApp (Ogg/Opus, con "voice": true)
  const MAX_VOZ = 15 * 60;
  let grab = null, grabTimer = null, niveles = [];
  const onda = $("grab-onda");
  $("grab-cancelar").innerHTML = I("basura");
  $("grab-enviar").innerHTML = I("enviar");
  $("grab-pausa").innerHTML = I("pausa");
  function minSeg(s) { s = Math.floor(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function pintarOnda() {
    const n = Math.max(12, Math.floor((onda.clientWidth || 160) / 5));
    while (niveles.length < n) niveles.unshift(0);
    niveles = niveles.slice(-n);
    if (onda.childElementCount !== n) onda.innerHTML = "<i></i>".repeat(n);
    Array.from(onda.children).forEach((b, i) => { b.style.height = Math.max(3, Math.round(niveles[i] * 26)) + "px"; });
  }
  async function empezarGrabacion() {
    if (grab || !S.sel || $("compositor").hidden) return;
    menuAdjuntar(false);
    const tel = S.sel;
    $("btn-microfono").disabled = true;
    let g;
    try { g = await Grabador.empezar(); }
    catch (e) { toast(e.message, true); return; }
    finally { $("btn-microfono").disabled = false; }
    if (S.sel !== tel) { g.cancelar(); return; }
    grab = g; grab.tel = tel; niveles = [];
    $("compositor").classList.add("grabando");
    $("grabacion").hidden = false;
    $("grab-pausa").innerHTML = I("pausa"); $("grab-pausa").setAttribute("aria-label", "Pausar");
    if (!g.voz) toast("En este navegador el audio llega como archivo de audio, no como nota de voz. Con Chrome o en Android llega como nota de voz.");
    if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) {} }
    grabTimer = setInterval(() => {
      if (!grab) return;
      const s = grab.segundos();
      $("grab-tiempo").textContent = minSeg(s);
      if (!grab.pausado) { niveles.push(grab.nivel()); pintarOnda(); }
      if (s >= MAX_VOZ) enviarGrabacion();
    }, 90);
  }
  function cerrarGrabacion() {
    clearInterval(grabTimer); grabTimer = null; grab = null;
    $("compositor").classList.remove("grabando", "en-pausa");
    $("grabacion").hidden = true;
    $("grab-tiempo").textContent = "0:00";
    onda.innerHTML = "";
    pintarBotonEnviar();
  }
  function descartarGrabacion() { if (!grab) return; grab.cancelar(); cerrarGrabacion(); }
  async function enviarGrabacion() {
    if (!grab) return;
    const g = grab, tel = g.tel;
    cerrarGrabacion();
    let r;
    try { r = await g.detener(); } catch (e) { toast(e.message, true); return; }
    if (r.segundos < 1) { toast("La nota de voz es muy corta. Tocá el micrófono, hablá y tocá enviar."); return; }
    if (r.archivo.size > 512 * 1024) toast("Es una nota larga: en WhatsApp el cliente la va a tener que descargar antes de escucharla.");
    await mandarAdjunto(tel, { file: r.archivo, tipo: "audio", voz: r.voz }, "");
  }
  $("btn-microfono").addEventListener("click", empezarGrabacion);
  $("grab-cancelar").addEventListener("click", descartarGrabacion);
  $("grab-enviar").addEventListener("click", enviarGrabacion);
  $("grab-pausa").addEventListener("click", () => {
    if (!grab) return;
    if (grab.pausado) { grab.seguir(); $("grab-pausa").innerHTML = I("pausa"); $("grab-pausa").setAttribute("aria-label", "Pausar"); $("compositor").classList.remove("en-pausa"); }
    else { grab.pausar(); $("grab-pausa").innerHTML = I("microfono"); $("grab-pausa").setAttribute("aria-label", "Seguir grabando"); $("compositor").classList.add("en-pausa"); }
  });

  // ---------- Tiempo real ----------
  // Guarda la fila de una charla y, si recién entró a la cola, avisa con sonido
  function aplicarChat(tel, fila) {
    S.chats.set(tel, fila);
    const ahora = Date.now();
    const entra = P.enCola(fila, ahora) && !S.enCola.has(tel);
    if (P.enCola(fila, ahora)) S.enCola.add(tel); else S.enCola.delete(tel);
    if (entra && S.cargado) avisarEntrada(tel, fila);
  }
  function avisarEntrada(tel, fila) {
    S.nuevas.add(tel);
    const emp = (fila.datos || {}).empresa ? " · " + fila.datos.empresa : "";
    if (P.sinRespuesta(fila, Date.now())) {
      Alertas.sonar(false);
      Alertas.notificar("Cliente sin responder", nombreChat(fila) + emp + ": no le contesta al bot hace " + P.SIN_RESPUESTA + " min. ¿La tomás o la dejás con el bot?");
      return;
    }
    Alertas.sonar(P.nivel(fila, Date.now()) === "rojo" || fila.motivo === "parcial");
    Alertas.notificar("Nueva charla en espera", nombreChat(fila) + emp);
  }
  // Las charlas con el bot entran a la cola por tiempo (5 min sin contestar), sin que cambie nada en la base
  function revisarSinRespuesta() {
    if (!S.cargado) return;
    const ahora = Date.now();
    let cambio = false;
    for (const [tel, c] of S.chats) {
      const esta = P.enCola(c, ahora);
      if (esta && !S.enCola.has(tel)) { S.enCola.add(tel); avisarEntrada(tel, c); cambio = true; }
      else if (!esta && S.enCola.has(tel)) { S.enCola.delete(tel); cambio = true; }
    }
    if (cambio) { pintarLista(); if (S.sel) pintarCabecera(); }
  }
  async function refrescarChat(tel) {
    let fila = null;
    try { fila = await API.chat(tel); } catch (e) { return; }
    if (!fila) { S.chats.delete(tel); S.enCola.delete(tel); pintarLista(); return; }
    aplicarChat(tel, fila);
    pintarLista();
    if (S.sel === tel) { pintarCabecera(); pintarFicha(); pintarMensajes(false); }
  }

  // ---------- Conexión en vivo ----------
  // El WebSocket avisa al instante. Si se corta (o durmió la PC), al volver se trae todo lo que se perdió, y un
  // chequeo liviano cada 15 s (cada 60 s si está en vivo) asegura que la pantalla nunca quede desactualizada.
  let enVivo = false, huboCaida = false, resincronizando = false, latidos = 0;
  function pintarVivo() {
    const e = $("estado-vivo");
    if (e.dataset.estado === (enVivo ? "ok" : "caida")) return;
    e.dataset.estado = enVivo ? "ok" : "caida";
    e.querySelector(".t").textContent = enVivo ? "En vivo" : "Reconectando…";
    e.title = enVivo ? "Conectado: los mensajes llegan al instante" : "Sin conexión en vivo: se actualiza solo cada pocos segundos y vuelve a conectar";
  }
  let timerCaida = null;
  function alEstadoVivo(s) {
    const antes = enVivo;
    enVivo = s === "SUBSCRIBED";
    if (enVivo) {
      clearTimeout(timerCaida); timerCaida = null;
      pintarVivo();
      if (!antes && huboCaida) resincronizar();
    } else {
      huboCaida = true;
      // Un corte corto (por ejemplo, al renovar el token) se arregla solo: no se muestra el cartel hasta 4 s después
      if (!timerCaida) timerCaida = setTimeout(() => { timerCaida = null; if (!enVivo) pintarVivo(); }, 4000);
    }
  }
  async function resincronizar() {
    if (resincronizando || !S.yo || !S.cargado) return;
    resincronizando = true;
    try {
      const filas = await API.chats();
      filas.forEach((c) => aplicarChat(c.telefono, c));
      pintarLista();
      const tel = S.sel;
      if (tel) {
        const fila = S.chats.get(tel);
        const ms = await API.mensajes(tel);
        if (S.sel === tel) {
          const pendientes = (S.mensajes.get(tel) || []).filter((m) => m._enviando);
          S.mensajes.set(tel, ms.concat(pendientes));
          try { (await API.estados(ms.filter((m) => m.direccion === "saliente").map((m) => m.wamid))).forEach(registrarEntrega); } catch (e) {}
          if (fila) { pintarCabecera(); pintarFicha(); }
          pintarMensajes(false);
        }
      }
    } catch (e) { /* sin conexión: reintenta en el próximo chequeo */ }
    resincronizando = false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resincronizar(); });
  window.addEventListener("online", () => resincronizar());
  window.addEventListener("focus", () => resincronizar());

  // Un mensaje que cambió (por ejemplo, ya quedó guardada su foto o video en Cloudinary)
  function alCambioMensaje(m) {
    if (!m || !m.telefono) return;
    const x = (S.mensajes.get(m.telefono) || []).find((y) => y.wamid === m.wamid);
    if (!x || x.media_url === m.media_url) return;
    Object.assign(x, { media_url: m.media_url, media_nube: m.media_nube, media_recurso: m.media_recurso });
    if (S.sel === m.telefono) pintarMensajes(false);
  }
  function alMensaje(m) {
    if (!m || !m.telefono) return;
    const lista = S.mensajes.get(m.telefono);
    if (lista) {
      // reemplaza el mensaje temporal que mandó este vendedor
      const i = lista.findIndex((x) => x._enviando && x.texto === m.texto && m.direccion === "saliente");
      if (i >= 0) lista.splice(i, 1);
      const k = lista.findIndex((x) => x.wamid === m.wamid);
      if (k >= 0) lista[k] = m; else lista.push(m);     // el que ya estaba (enviado desde acá) se cambia por el real
    }
    if (S.sel === m.telefono) pintarMensajes(false);
    else if (m.direccion === "entrante") {
      const c = S.chats.get(m.telefono);
      if (c && c.asignado_a === S.yo.id) { S.nuevas.add(m.telefono); Alertas.sonar(false); Alertas.notificar("Mensaje de " + nombreChat(c), m.texto || ""); }
    }
    refrescarChat(m.telefono);
  }

  // ---------- Configuración (supervisores y admins): quién usa la bandeja ----------
  const ROLES = [["vendedor", "Vendedor"], ["supervisor", "Supervisor"], ["admin", "Admin"]];
  const rolTexto = (r) => (ROLES.find(([k]) => k === r) || [r, r])[1];
  const soloAdmin = () => S.yo && S.yo.rol !== "admin";
  function opcionesRol(actual) {
    return ROLES.filter(([r]) => !(soloAdmin() && r === "admin") || actual === "admin")
      .map(([r, t]) => `<option value="${r}"${actual === r ? " selected" : ""}>${t}</option>`).join("");
  }
  // Insignia con la cantidad de cuentas que esperan acceso
  function pintarInsignia() {
    const b = $("btn-config");
    const n = [...S.vendedores.values()].filter((v) => !v.activo).length;
    b.innerHTML = I("ajustes") + '<span class="txt">Configuración</span>' + (n ? `<span class="insignia" title="${n} cuenta${n === 1 ? "" : "s"} sin acceso">${n}</span>` : "");
    b.setAttribute("aria-label", "Configuración" + (n ? `, ${n} cuenta${n === 1 ? "" : "s"} sin acceso` : ""));
  }
  let avisoTimer = null;
  function avisoConfig(texto, error) {
    const a = $("config-aviso");
    a.textContent = texto || ""; a.className = "config-aviso" + (error ? " error" : texto ? " ok" : "");
    clearTimeout(avisoTimer);
    if (texto && !error) avisoTimer = setTimeout(() => { a.textContent = ""; a.className = "config-aviso"; }, 6000);
  }
  function personaHtml(v, sinAcceso) {
    const yo = v.id === S.yo.id;
    const bloq = yo || (soloAdmin() && v.rol === "admin");
    const ingreso = v.ultimo_ingreso ? "último ingreso " + new Date(v.ultimo_ingreso).toLocaleDateString("es-AR") : "";
    const sub = [v.usuario, ingreso].filter(Boolean).join(" · ");
    const control = sinAcceso
      ? `<button type="button" class="btn-sec primario" data-activar${bloq ? " disabled" : ""}>Activar</button>`
      : `<button type="button" class="interruptor" role="switch" aria-checked="true" aria-label="Activa" title="Activa: puede usar la bandeja. Tocá para quitarle el acceso." data-activo${bloq ? " disabled" : ""}></button>`;
    return `<div class="persona" data-id="${esc(v.id)}" data-sin="${sinAcceso ? 1 : 0}">
      <span class="avatar" style="background:${colorDe(v.id)}">${esc(iniciales(v.nombre, v.id))}</span>
      <span style="min-width:0"><span class="n">${esc(v.nombre || v.usuario)}${yo ? " (vos)" : ""}</span><span class="u">${esc(sub)}</span></span>
      <select data-rol aria-label="Rol de ${esc(v.nombre || v.usuario)}"${bloq ? " disabled" : ""}>${opcionesRol(v.rol)}</select>
      ${control}
    </div>`;
  }
  function pintarConfig(lista, inv) {
    const ord = (a, b) => String(a.nombre).localeCompare(String(b.nombre));
    const sin = lista.filter((v) => !v.activo).sort((a, b) => String(b.ultimo_ingreso || "").localeCompare(String(a.ultimo_ingreso || "")));
    const eq = lista.filter((v) => v.activo).sort(ord);
    $("config-sin-sec").hidden = !sin.length;
    $("config-sin-n").textContent = sin.length ? "(" + sin.length + ")" : "";
    $("config-sin").innerHTML = sin.map((v) => personaHtml(v, true)).join("");
    $("config-eq-n").textContent = eq.length ? "(" + eq.length + ")" : "";
    $("config-equipo").innerHTML = eq.map((v) => personaHtml(v, false)).join("") || '<p class="vacio">Todavía no hay nadie con acceso.</p>';
    $("config-invitadas").innerHTML = inv.length
      ? '<p class="config-sub">Autorizadas, todavía no entraron</p>' + inv.map((i) => {
        const bloq = soloAdmin() && i.rol === "admin";
        return `<div class="persona invitada" data-usuario="${esc(i.usuario)}">
          <span class="avatar inv">${I("usuarioMas")}</span>
          <span style="min-width:0"><span class="n">${esc(i.usuario)}</span><span class="u">${esc(rolTexto(i.rol))} · se activa sola cuando entre</span></span>
          <span></span>
          <button type="button" class="btn-icono plano" data-borrar-inv aria-label="Cancelar la autorización de ${esc(i.usuario)}" title="Cancelar"${bloq ? " disabled" : ""}>${I("x")}</button>
        </div>`;
      }).join("")
      : "";
  }
  async function cargarConfig() {
    try {
      const [lista, inv] = await Promise.all([API.vendedores(), API.invitaciones()]);
      S.vendedores.clear(); lista.forEach((v) => S.vendedores.set(v.id, v));
      pintarConfig(lista, inv);
      pintarInsignia();
    } catch (e) { avisoConfig(e.message, true); }
  }
  function abrirConfig() {
    const dlg = $("dlg-config");
    $("config-cerrar").innerHTML = I("x");
    $("config-dar").innerHTML = I("usuarioMas") + "Dar acceso";
    $("config-rol").innerHTML = opcionesRol("vendedor");
    avisoConfig("");
    $("config-equipo").innerHTML = '<p class="vacio">Cargando…</p>';
    if (!dlg.open) dlg.showModal();
    cargarConfig();
  }
  $("btn-config").addEventListener("click", abrirConfig);
  $("config-cerrar").addEventListener("click", () => $("dlg-config").close());

  // Autorizar o activar por usuario
  $("config-invitar").addEventListener("submit", async (e) => {
    e.preventDefault();
    const u = $("config-usuario").value.trim().toLowerCase();
    if (!u) { avisoConfig("Escribí el usuario de la cuenta Cindy.", true); $("config-usuario").focus(); return; }
    const b = $("config-dar"); b.disabled = true;
    try {
      const r = await API.invitar(u, $("config-rol").value);
      avisoConfig(r === "activada" ? `${u} ya había entrado: quedó activa.` : `${u} quedó autorizada: se activa sola la primera vez que entre.`);
      $("config-usuario").value = "";
    } catch (err) { avisoConfig(err.message, true); }
    b.disabled = false;
    await cargarConfig();
  });
  $("config-invitadas").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-borrar-inv]"); if (!b || b.disabled) return;
    const u = b.closest(".persona").dataset.usuario; b.disabled = true;
    try { await API.invitacionBorrar(u); avisoConfig(`Se canceló la autorización de ${u}.`); }
    catch (err) { avisoConfig(err.message, true); }
    await cargarConfig();
  });

  // Cambiar rol, activar y quitar acceso
  $("dlg-config").addEventListener("change", (e) => {
    const f = e.target.closest(".persona[data-id]");
    // En "Sin acceso" el rol se elige y se guarda al tocar Activar
    if (e.target.matches("[data-rol]") && f && f.dataset.sin === "0") guardarPersona(f, true);
  });
  $("dlg-config").addEventListener("click", (e) => {
    const f = e.target.closest(".persona[data-id]"); if (!f) return;
    const a = e.target.closest("[data-activar]");
    if (a && !a.disabled) { guardarPersona(f, true); return; }
    const sw = e.target.closest("[data-activo]");
    if (sw && !sw.disabled) guardarPersona(f, false);
  });
  async function guardarPersona(fila, activo) {
    const id = fila.dataset.id, rol = fila.querySelector("[data-rol]").value;
    const v = S.vendedores.get(id) || {}, nombre = v.nombre || v.usuario || "La cuenta";
    fila.querySelectorAll("select, button").forEach((x) => (x.disabled = true));
    try {
      await API.equipoCambiar(id, rol, activo);
      avisoConfig(activo ? (fila.dataset.sin === "1" ? `${nombre} ya puede usar la bandeja como ${rolTexto(rol).toLowerCase()}.` : `Rol de ${nombre}: ${rolTexto(rol).toLowerCase()}.`) : `${nombre} ya no tiene acceso: sus charlas volvieron a la cola.`);
    } catch (err) { avisoConfig(err.message, true); }
    await cargarConfig();
  }
  $("dlg-config").addEventListener("click", (e) => { if (e.target === $("dlg-config")) avisoConfig(""); });

  // Cambios del equipo en vivo: la insignia se actualiza y avisa cuando alguien pide acceso
  async function alVendedor(v, tipo) {
    if (!v || !S.yo) return;
    const antes = S.vendedores.get(v.id);
    if (tipo === "DELETE") S.vendedores.delete(v.id); else S.vendedores.set(v.id, { ...(antes || {}), ...v });
    // Si cambiaron mi propio acceso o mi rol, la página se acomoda sola
    if (v.id === S.yo.id && tipo !== "DELETE" && (v.activo === false || v.rol !== S.yo.rol)) { location.reload(); return; }
    if (!sup()) return;
    pintarInsignia();
    if (tipo === "INSERT" && !v.activo && S.cargado) toast(`${v.nombre || v.usuario} entró con su cuenta Cindy y pide acceso. Está en Configuración.`);
    if ($("dlg-config").open) cargarConfig();
  }

  // ---------- Arranque ----------
  let arrancado = false;
  async function entrarApp() {
    let yo;
    try { yo = await API.yo(); } catch (e) { mostrarLogin(e.message, true); return; }
    if (!yo || !yo.activo) {
      mostrarLogin("Tu cuenta Cindy (" + ((yo && (yo.nombre || yo.usuario)) || "sin nombre") + ") ya quedó registrada. Pedile a un supervisor que la active en Configuración y volvé a entrar.", true);
      return;
    }
    S.yo = yo;
    $("pantalla-login").hidden = true; $("app").hidden = false;
    $("usuario-nombre").textContent = yo.nombre || yo.usuario;
    $("usuario-rol").textContent = yo.rol; $("usuario-rol").className = "rol " + yo.rol;
    $("btn-salir").innerHTML = I("salir");
    $("btn-config").hidden = !sup();
    if (arrancado) return;
    arrancado = true;
    $("ic-buscar").outerHTML = I("buscar");
    $("ic-sin-charla").innerHTML = I("charla");
    pintarSonido();
    $("lista").innerHTML = Array.from({ length: 5 }, () => '<div style="display:flex;gap:10px;padding:10px"><span class="esq" style="width:42px;height:42px;border-radius:50%"></span><span style="flex:1"><span class="esq" style="height:13px;width:60%;margin:4px 0 8px"></span><span class="esq" style="height:11px;width:85%"></span></span></div>').join("");
    try {
      API.nubeActiva().then((v) => { S.nube = !!v; });
      (await API.vendedores()).forEach((v) => S.vendedores.set(v.id, v));
      pintarInsignia();
      for (const c of await API.chats()) { S.chats.set(c.telefono, c); if (P.enCola(c, Date.now())) S.enCola.add(c.telefono); }
      S.cargado = true;
      pintarLista();
    } catch (e) { toast(e.message, true); }
    API.escuchar({ chat: (c) => c && c.telefono && refrescarChat(c.telefono), mensaje: alMensaje, vendedor: alVendedor, cambio: alCambioMensaje,
      entrega: (e) => { if (registrarEntrega(e) && S.sel && (S.mensajes.get(S.sel) || []).some((m) => m.wamid === e.wamid)) pintarMensajes(false); }, estado: alEstadoVivo });
    if (!API.demo) setInterval(() => { latidos++; if (!enVivo || latidos % 4 === 0) resincronizar(); }, 15000);
    // Contadores de espera y alerta repetida mientras haya charlas sin tomar
    setInterval(() => { pintarLista(); if (S.sel) { pintarCabecera(); } }, 30000);
    setInterval(revisarSinRespuesta, 10000);
    setInterval(() => {
      // La alerta repetida es solo para las que esperan a una persona; "sin respuesta" avisa una vez
      const cola = P.ordenarCola([...S.chats.values()], Date.now()).filter((c) => c.estado === "humano");
      if (cola.length) Alertas.sonar(cola.some((c) => P.nivel(c, Date.now()) === "rojo"));
    }, ((window.BW_CONFIG || {}).repetirAlertaSeg || 45) * 1000);
  }

  // ---------- App instalable (celular y PC) ----------
  if ("serviceWorker" in navigator && (location.protocol === "https:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
    window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
  }
  let pedidoInstalar = null;
  $("btn-instalar").innerHTML = I("celular") + '<span class="txt">Instalar app</span>';
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); pedidoInstalar = e; $("btn-instalar").hidden = false; });
  window.addEventListener("appinstalled", () => { pedidoInstalar = null; $("btn-instalar").hidden = true; toast("Listo: la bandeja quedó instalada como app."); });
  $("btn-instalar").addEventListener("click", async () => {
    if (!pedidoInstalar) return;
    pedidoInstalar.prompt();
    try { await pedidoInstalar.userChoice; } catch (e) {}
    pedidoInstalar = null; $("btn-instalar").hidden = true;
  });

  // Pantalla de ingreso: un solo botón, "Entrar con cuenta Cindy"
  function mostrarLogin(error, conSesion) {
    $("app").hidden = true; $("pantalla-login").hidden = false;
    $("login-error").textContent = error || "";
    $("login-entrar").hidden = !!conSesion;
    $("login-texto").hidden = !!conSesion;
    $("login-salir-caja").hidden = !conSesion;
  }
  $("login-entrar").addEventListener("click", () => {
    $("login-error").textContent = "";
    try { Alertas.activar(); API.entrar(); } catch (e) { $("login-error").textContent = e.message; }
  });
  $("login-salir").addEventListener("click", async () => { await API.salir(); location.reload(); });
  $("btn-salir").addEventListener("click", async () => {
    const ok = await window.CuentaCindy.confirmar("Vas a cerrar tu cuenta Cindy en este navegador: también se cierra en los otros programas de Cindy.", { aceptar: "Salir" });
    if (!ok) return;
    await API.salir(); location.reload();
  });

  (async function () {
    pintarTema();
    if (!API.configurado()) { $("pantalla-config").hidden = false; return; }
    try {
      API.iniciar();
      const u = await API.sesion();
      if (u) await entrarApp(); else mostrarLogin();
      // Al entrar o salir con la cuenta Cindy (en esta u otra pestaña), se acomoda solo
      if (window.CuentaCindy.hayClerk && window.CuentaCindy.hayClerk()) window.CuentaCindy.alCambiar(() => {
        if (window.CuentaCindy.conSesion() && !S.yo) entrarApp();
        if (!window.CuentaCindy.conSesion() && S.yo) location.reload();
      });
    } catch (e) { mostrarLogin(e.message); }
  })();
})();
