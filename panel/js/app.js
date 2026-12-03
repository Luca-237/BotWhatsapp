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

  const S = {
    yo: null, vendedores: new Map(), chats: new Map(), mensajes: new Map(),
    filtro: "cola", buscar: "", sel: null, nuevas: new Set(), enCola: new Set(), cargado: false, archivos: new Map(), entregas: new Map(), adjunto: null,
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
    if (c.estado === "humano" && !c.asignado_a) return P.nivel(c, Date.now());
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
    const enCola = P.enCola(c);
    let lado;
    if (enCola) {
      const nv = P.nivel(c, ahora);
      lado = `<span class="espera ${nv}" title="Esperando desde que el bot la derivó">${I("reloj")}${esc(P.hace(c.derivado_en, ahora))}</span>`;
    } else lado = `<span>${esc(P.hace(c.ultimo_en || c.actualizado_en, ahora))}</span>`;
    let chips = "";
    if (enCola) chips = P.etiquetas(c, ahora).map((e) => `<span class="chip ${/Ventana|persona/.test(e) ? "rojo" : "naranja"}">${esc(e)}</span>`).join("");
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
      const txt = S.buscar ? "No hay charlas que coincidan." : S.filtro === "cola" ? "No hay nadie esperando. Cuando el bot derive una charla, aparece acá y suena la alerta." : S.filtro === "mias" ? "No tenés charlas tomadas." : "Todavía no hay charlas.";
      $("lista").innerHTML = `<div class="vacio">${I(S.filtro === "cola" ? "bandeja" : "charla")}${esc(txt)}</div>`;
      return;
    }
    $("lista").innerHTML = l.map(itemHtml).join("");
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
    if (S.sel !== tel && S.adjunto) quitarAdjunto();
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
  $("btn-volver").addEventListener("click", () => { $("cuerpo").classList.remove("viendo-charla"); });

  function pintarCabecera() {
    const c = S.chats.get(S.sel); if (!c) return;
    const d = c.datos || {};
    const av = $("charla-avatar");
    av.style.background = colorDe(c.telefono);
    av.innerHTML = esc(iniciales(nombreChat(c), c.telefono)) + `<span class="punto ${puntoEstado(c)}"></span>`;
    $("charla-nombre").textContent = nombreChat(c) + (d.empresa ? " · " + d.empresa : "");
    let estado;
    if (c.estado === "bot") estado = "La está atendiendo el bot";
    else if (c.estado === "cerrado") estado = "Cerrada";
    else if (!c.asignado_a) estado = "Esperando a una persona hace " + P.hace(c.derivado_en, Date.now());
    else estado = c.asignado_a === S.yo.id ? "La tenés vos" : "La tiene " + (c.asignado_nombre || "otra persona");
    $("charla-sub").textContent = telefonoLindo(c.telefono) + " · " + estado;
    // Acciones
    const mia = c.asignado_a === S.yo.id;
    let h = "";
    if (c.estado === "humano" && !c.asignado_a) h += `<button type="button" class="btn-sec primario" data-accion="tomar">${I("tomar")}Tomar</button>`;
    if (c.estado === "humano" && c.asignado_a && (mia || sup())) {
      h += `<button type="button" class="btn-sec" data-accion="soltar" title="Vuelve a la cola de espera">${I("soltar")}Soltar</button>`;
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
    const b = $("bloqueo");
    let motivo = "";
    if (c.estado === "bot") motivo = "La está atendiendo el bot. Si pide una persona o termina el guion, pasa a la cola.";
    else if (c.estado === "cerrado") motivo = "Esta charla está cerrada. Si el cliente vuelve a escribir, lo atiende el bot.";
    else if (!c.asignado_a) motivo = "Tomala para poder responder.";
    else if (!puede) motivo = "La está atendiendo " + (c.asignado_nombre || "otra persona") + ".";
    else if (!abierta) motivo = P.textoVentana(c, ahora);
    b.hidden = !motivo;
    b.innerHTML = esc(motivo) + (c.estado === "humano" && !c.asignado_a ? ` <button type="button" class="btn-sec primario" data-accion="tomar">${I("tomar")}Tomar</button>` : "");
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
    if (m.media_id && S.archivos.has(m.media_id) && /^image\//.test(m.media_tipo || "")) {
      cuerpo = `<img src="${esc(S.archivos.get(m.media_id))}" alt="${deCliente ? "Archivo del cliente" : "Imagen enviada"}" style="display:block;max-width:240px;max-height:220px;border-radius:8px">` + (m.texto && !/\.\w{2,4}$/.test(m.texto) ? `<span style="display:block;margin-top:4px">${esc(m.texto)}</span>` : "");
    } else if (m.media_id && m._enviando) {
      cuerpo = `<span class="archivo">${I("archivo")}<span>${esc(m.texto || "Archivo")}</span></span>`;
    } else if (m.media_id) {
      cuerpo = `<span class="archivo">${I("archivo")}<span>${esc(m.texto || (m.media_tipo || "Archivo"))}</span><button type="button" class="btn-sec" data-media="${esc(m.media_id)}" data-tipo="${esc(m.media_tipo || "")}">Ver</button></span>`;
    } else if (deCliente && m.opcion_id) {
      cuerpo = `<span class="eleccion">${I("cerrar")}${esc(m.texto)}</span>`;
    } else if (!deCliente && m.tipo === "interactive" && /\n· /.test(m.texto || "")) {
      const [cab, ...ops] = String(m.texto).split("\n· ");
      cuerpo = esc(cab) + `<span class="opciones">${ops.map((o) => `<span>${esc(o)}</span>`).join("")}</span>`;
    } else if (!deCliente && m.tipo === "document") {
      cuerpo = `<span class="archivo">${I("archivo")}<span>${esc(String(m.texto || "").replace(/^\[documento\]\s*/, ""))}</span></span>`;
    } else cuerpo = esc(m.texto || (m.tipo === "audio" ? "Audio" : "[" + m.tipo + "]"));
    return `<div class="burbuja ${clase}${seguida ? " seguida" : ""}${m._enviando ? " enviando" : ""}">${autor}${cuerpo}<span class="meta">${esc(hora(m.enviado_en))}${deCliente ? "" : tildeHtml(m)}</span></div>`;
  }

  function pintarMensajes(alFinal) {
    const cont = $("mensajes");
    const ms = S.mensajes.get(S.sel) || [];
    const c = S.chats.get(S.sel);
    const cerca = cont.scrollHeight - cont.scrollTop - cont.clientHeight < 120;
    let h = "", ultDia = "", prev = null, avisoDerivado = false;
    for (const m of ms) {
      const d = dia(m.enviado_en);
      if (d !== ultDia) { h += `<div class="dia">${esc(d)}</div>`; ultDia = d; prev = null; }
      if (!avisoDerivado && c && c.derivado_en && new Date(m.enviado_en) > new Date(c.derivado_en)) {
        h += `<div class="aviso-sistema">El bot derivó la charla · ${esc(hora(c.derivado_en))}</div>`; avisoDerivado = true; prev = null;
      }
      h += burbujaHtml(m, prev); prev = m;
    }
    if (!ms.length) h = '<div class="vacio">Sin mensajes.</div>';
    cont.innerHTML = h;
    if (alFinal || cerca) cont.scrollTop = cont.scrollHeight;
  }
  $("mensajes").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-media]"); if (!b) return;
    b.disabled = true; b.textContent = "Abriendo…";
    try {
      const url = S.archivos.get(b.dataset.media) || await API.archivo(b.dataset.media);
      S.archivos.set(b.dataset.media, url);
      if (/^image\//.test(b.dataset.tipo)) pintarMensajes(false);
      else { window.open(url, "_blank", "noopener"); b.textContent = "Ver"; b.disabled = false; }
    } catch (err) { toast(err.message, true); b.textContent = "Ver"; b.disabled = false; }
  });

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
  $("btn-enviar").innerHTML = I("enviar");
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 140) + "px"; });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("compositor").requestSubmit(); } });
  // ---------- Adjuntos: clip, arrastrar y soltar, o pegar una imagen ----------
  const MB = 1024 * 1024;
  const DOCS = /\.(pdf|docx?|xlsx?|pptx?|txt|csv)$/i;
  function revisarAdjunto(f) {
    const mime = (f.type || "").toLowerCase();
    let max;
    if (mime === "image/jpeg" || mime === "image/png") max = 5 * MB;
    else if (/^(video\/(mp4|3gpp)|audio\/(aac|mp4|mpeg|amr|ogg))/.test(mime) || DOCS.test(f.name || "") || /^image\//.test(mime)) max = 16 * MB;
    else return "WhatsApp no acepta ese tipo de archivo. Probá con JPG, PNG, PDF, Word, Excel, PowerPoint, MP4 o audio.";
    if (f.size > max) return `El archivo pesa ${(f.size / MB).toFixed(1)} MB: el máximo para este tipo es ${max / MB} MB.`;
    if (!f.size) return "El archivo está vacío.";
    return "";
  }
  function tamanio(n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / MB).toFixed(1) + " MB"; }
  function ponerAdjunto(f) {
    if (!f) return;
    if ($("compositor").hidden) { toast("Para mandar un archivo primero tomá la charla.", true); return; }
    // Una imagen pegada sin nombre propio
    if (!f.name || f.name === "image.png") f = new File([f], "imagen-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + "." + ((f.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: f.type });
    const err = revisarAdjunto(f);
    if (err) { toast(err, true); return; }
    quitarAdjunto();
    S.adjunto = { file: f, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : "" };
    const a = $("adjunto");
    a.innerHTML = (S.adjunto.url ? `<img src="${esc(S.adjunto.url)}" alt="">` : `<span class="ic-doc">${I("archivo")}</span>`)
      + `<span class="datos"><span class="nombre">${esc(f.name)}</span><span class="peso">${esc(tamanio(f.size))} · el texto que escribas va al pie</span></span>`
      + `<button type="button" class="btn-icono plano" id="btn-quitar-adjunto" aria-label="Quitar archivo">${I("x")}</button>`;
    a.hidden = false;
    $("btn-enviar").disabled = false;
    ta.focus();
  }
  function quitarAdjunto(liberar = true) {
    if (S.adjunto && S.adjunto.url && liberar) URL.revokeObjectURL(S.adjunto.url);
    S.adjunto = null;
    $("adjunto").hidden = true; $("adjunto").innerHTML = "";
  }
  $("btn-adjuntar").innerHTML = I("clip");
  $("btn-adjuntar").addEventListener("click", () => $("archivo-input").click());
  $("archivo-input").addEventListener("change", (e) => { ponerAdjunto(e.target.files[0]); e.target.value = ""; });
  $("adjunto").addEventListener("click", (e) => { if (e.target.closest("#btn-quitar-adjunto")) { quitarAdjunto(); ta.focus(); } });
  ta.addEventListener("paste", (e) => {
    const f = [...(e.clipboardData ? e.clipboardData.files : [])][0];
    if (f) { e.preventDefault(); ponerAdjunto(f); }
  });
  let arrastres = 0;
  const hayArchivos = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  $("charla").addEventListener("dragenter", (e) => { if (!hayArchivos(e) || !S.sel) return; e.preventDefault(); arrastres++; $("soltar-aqui").hidden = false; });
  $("charla").addEventListener("dragover", (e) => { if (hayArchivos(e) && S.sel) e.preventDefault(); });
  $("charla").addEventListener("dragleave", () => { if (--arrastres <= 0) { arrastres = 0; $("soltar-aqui").hidden = true; } });
  $("charla").addEventListener("drop", (e) => {
    if (!hayArchivos(e) || !S.sel) return;
    e.preventDefault(); arrastres = 0; $("soltar-aqui").hidden = true;
    ponerAdjunto(e.dataTransfer.files[0]);
  });

  async function mandarAdjunto(tel, texto) {
    const { file, url } = S.adjunto;
    const mime = (file.type || "").toLowerCase();
    const tipo = /^image\/(jpeg|png)$/.test(mime) ? "image" : /^video\//.test(mime) ? "video" : /^audio\//.test(mime) ? "audio" : "document";
    const tmp = "tmp-" + Date.now();
    if (url) S.archivos.set(tmp, url);
    const temporal = { wamid: tmp, telefono: tel, direccion: "saliente", tipo, texto: texto || file.name, media_id: tmp, media_tipo: mime, enviado_en: new Date().toISOString(), autor: S.yo.id, _enviando: true };
    const lista = S.mensajes.get(tel) || []; lista.push(temporal); S.mensajes.set(tel, lista);
    const guardado = S.adjunto;
    quitarAdjunto(false);
    ta.value = ""; ta.style.height = "auto";
    pintarMensajes(true);
    try {
      const r = await API.enviarArchivo(tel, file, texto);
      // La imagen se sigue viendo sin volver a bajarla de Meta
      if (url && r && r.media_id) S.archivos.set(String(r.media_id), url);
      if (temporal._enviando && (S.mensajes.get(tel) || []).includes(temporal)) {
        temporal._enviando = false;
        if (r && r.wamid) temporal.wamid = r.wamid;
        if (r && r.media_id) temporal.media_id = String(r.media_id);
      }
      if (S.sel === tel) pintarMensajes(false);
    } catch (err) {
      toast(err.message, true);
      S.mensajes.set(tel, (S.mensajes.get(tel) || []).filter((m) => m !== temporal));
      if (S.sel === tel) { S.adjunto = null; ponerAdjunto(guardado.file); if (guardado.url) URL.revokeObjectURL(guardado.url); ta.value = texto; }
      pintarMensajes(true);
    }
  }

  $("compositor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const texto = ta.value.trim(), tel = S.sel;
    if (tel && S.adjunto) {
      if (texto.length > 1024) { toast("El texto que acompaña al archivo es demasiado largo (máximo 1.024 caracteres).", true); return; }
      $("btn-enviar").disabled = true;
      try { await mandarAdjunto(tel, texto); } finally { $("btn-enviar").disabled = false; ta.focus(); }
      return;
    }
    if (!texto || !tel) return;
    $("btn-enviar").disabled = true;
    const temporal = { wamid: "tmp-" + Date.now(), telefono: tel, direccion: "saliente", tipo: "text", texto, enviado_en: new Date().toISOString(), autor: S.yo.id, _enviando: true };
    const lista = S.mensajes.get(tel) || []; lista.push(temporal); S.mensajes.set(tel, lista);
    ta.value = ""; ta.style.height = "auto";
    pintarMensajes(true);
    try {
      const r = await API.enviar(tel, texto);
      // Confirmado: queda como enviado ya mismo (si el WebSocket llega después, lo reemplaza por el real)
      if (temporal._enviando && (S.mensajes.get(tel) || []).includes(temporal)) {
        temporal._enviando = false; if (r && r.wamid) temporal.wamid = r.wamid;
        if (S.sel === tel) pintarMensajes(false);
      }
    } catch (err) {
      toast(err.message, true);
      S.mensajes.set(tel, (S.mensajes.get(tel) || []).filter((m) => m !== temporal));
      ta.value = texto; pintarMensajes(true);
    } finally { $("btn-enviar").disabled = false; ta.focus(); }
  });

  // ---------- Tiempo real ----------
  // Guarda la fila de una charla y, si recién entró a la cola, avisa con sonido
  function aplicarChat(tel, fila) {
    S.chats.set(tel, fila);
    const entra = P.enCola(fila) && !S.enCola.has(tel);
    if (P.enCola(fila)) S.enCola.add(tel); else S.enCola.delete(tel);
    if (entra && S.cargado) {
      S.nuevas.add(tel);
      const urgente = P.nivel(fila, Date.now()) === "rojo" || fila.motivo === "parcial";
      Alertas.sonar(urgente);
      Alertas.notificar("Nueva charla en espera", nombreChat(fila) + ((fila.datos || {}).empresa ? " · " + fila.datos.empresa : ""));
    }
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
    e.dataset.estado = enVivo ? "ok" : "caida";
    e.querySelector(".t").textContent = enVivo ? "En vivo" : "Reconectando…";
    e.title = enVivo ? "Conectado: los mensajes llegan al instante" : "Sin conexión en vivo: se actualiza solo cada pocos segundos y vuelve a conectar";
  }
  function alEstadoVivo(s) {
    const antes = enVivo;
    enVivo = s === "SUBSCRIBED";
    if (!enVivo) huboCaida = true;
    pintarVivo();
    if (enVivo && !antes && huboCaida) resincronizar();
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
      (await API.vendedores()).forEach((v) => S.vendedores.set(v.id, v));
      pintarInsignia();
      for (const c of await API.chats()) { S.chats.set(c.telefono, c); if (P.enCola(c)) S.enCola.add(c.telefono); }
      S.cargado = true;
      pintarLista();
    } catch (e) { toast(e.message, true); }
    API.escuchar({ chat: (c) => c && c.telefono && refrescarChat(c.telefono), mensaje: alMensaje, vendedor: alVendedor,
      entrega: (e) => { if (registrarEntrega(e) && S.sel && (S.mensajes.get(S.sel) || []).some((m) => m.wamid === e.wamid)) pintarMensajes(false); }, estado: alEstadoVivo });
    if (!API.demo) setInterval(() => { latidos++; if (!enVivo || latidos % 4 === 0) resincronizar(); }, 15000);
    // Contadores de espera y alerta repetida mientras haya charlas sin tomar
    setInterval(() => { pintarLista(); if (S.sel) { pintarCabecera(); } }, 30000);
    setInterval(() => {
      const cola = P.ordenarCola([...S.chats.values()], Date.now());
      if (cola.length) Alertas.sonar(cola.some((c) => P.nivel(c, Date.now()) === "rojo"));
    }, ((window.BW_CONFIG || {}).repetirAlertaSeg || 45) * 1000);
  }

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
