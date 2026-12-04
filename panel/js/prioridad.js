// =====================================================================
//  Urgencia de cada charla en la cola (sin pantalla: se prueba en la PC).
//  Puntaje = minutos de espera + extras:
//    ventana de 24 h por vencer   +120 si quedan menos de 4 h, +360 si queda menos de 1 h
//    pidió hablar con una persona +20  (motivo "parcial")
//    cantidad grande (201 o más)  +30
//    lo necesita este mes         +30
//  Orden de la cola: primero el color y, dentro del mismo color, el puntaje.
//  Nivel (color): rojo si espera 10 min o más, o si quedan menos de 4 h de ventana;
//                 amarillo desde 3 min; verde el resto.
// =====================================================================
(function (raiz) {
  const MIN = 60e3;
  const VENTANA = 24 * 60; // minutos

  function minutosDesde(fecha, ahora) {
    if (!fecha) return 0;
    return Math.max(0, Math.floor((ahora - new Date(fecha).getTime()) / MIN));
  }

  // Minutos que quedan para poder escribirle libremente (null si nunca escribió)
  function ventanaRestante(chat, ahora) {
    if (!chat.ultimo_entrante_en) return null;
    return VENTANA - minutosDesde(chat.ultimo_entrante_en, ahora);
  }

  function enCola(chat) {
    return chat.estado === "humano" && !chat.asignado_a;
  }

  function puntaje(chat, ahora) {
    const d = chat.datos || {};
    let p = minutosDesde(chat.derivado_en, ahora);
    const v = ventanaRestante(chat, ahora);
    if (v != null && v < 60) p += 360;
    else if (v != null && v < 240) p += 120;
    if (chat.motivo === "parcial") p += 20;
    if (d.cantidad_id === "ca_1000" || d.cantidad_id === "ca_mas") p += 30;
    if (d.fecha_id === "fe_mes") p += 30;
    return p;
  }

  function nivel(chat, ahora) {
    const espera = minutosDesde(chat.derivado_en, ahora);
    const v = ventanaRestante(chat, ahora);
    if (espera >= 10 || (v != null && v < 240)) return "rojo";
    if (espera >= 3) return "amarillo";
    return "verde";
  }

  // Motivos para mostrar como etiquetas en la tarjeta
  function etiquetas(chat, ahora) {
    const d = chat.datos || {};
    const out = [];
    const v = ventanaRestante(chat, ahora);
    if (v != null && v < 240) out.push(v <= 0 ? "Ventana vencida" : "Ventana por vencer");
    if (chat.motivo === "parcial") out.push("Pidió una persona");
    if (chat.motivo === "mayorista") out.push("Mayorista");
    if (d.cantidad_id === "ca_1000" || d.cantidad_id === "ca_mas") out.push("Volumen grande");
    if (d.fecha_id === "fe_mes") out.push("Este mes");
    if (d.bajo_minimo) out.push("Menos de 20 unidades");
    return out;
  }

  // Cola: solo las que esperan a una persona. Primero por color (rojo, amarillo, verde) y dentro de cada
  // color por puntaje: una charla que ya está en rojo nunca queda detrás de una verde.
  const RANGO = { rojo: 3, amarillo: 2, verde: 1 };
  function ordenarCola(chats, ahora) {
    return chats.filter(enCola).sort((a, b) => RANGO[nivel(b, ahora)] - RANGO[nivel(a, ahora)] || puntaje(b, ahora) - puntaje(a, ahora) ||
      new Date(a.derivado_en || 0) - new Date(b.derivado_en || 0));
  }

  // "hace 5 min", "hace 2 h", "ayer"
  function hace(fecha, ahora) {
    if (!fecha) return "";
    const m = minutosDesde(fecha, ahora);
    if (m < 1) return "ahora";
    if (m < 60) return m + " min";
    const h = Math.floor(m / 60);
    if (h < 24) return h + " h";
    const dias = Math.floor(h / 24);
    return dias === 1 ? "ayer" : dias + " días";
  }

  function textoVentana(chat, ahora) {
    const v = ventanaRestante(chat, ahora);
    if (v == null) return "";
    if (v <= 0) return "Pasaron más de 24 h: solo se le puede escribir con una plantilla aprobada";
    const h = Math.floor(v / 60), m = v % 60;
    return "Podés escribirle libremente durante " + (h ? h + " h " : "") + m + " min";
  }

  raiz.Prioridad = { minutosDesde, ventanaRestante, enCola, puntaje, nivel, etiquetas, ordenarCola, hace, textoVentana };
})(typeof window !== "undefined" ? window : globalThis);
