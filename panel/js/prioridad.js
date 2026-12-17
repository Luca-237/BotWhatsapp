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
//  Sin respuesta: charla con el bot en la que el cliente no contesta hace 5 min o más. Entra a la cola
//                 (en amarillo, detrás de las derivadas) para que alguien decida si la toma o la deja
//                 con el bot. "Dejar con el bot" la saca hasta que haya mensajes nuevos.
// =====================================================================
(function (raiz) {
  const MIN = 60e3;
  const VENTANA = 24 * 60; // minutos
  const SIN_RESPUESTA = 5;  // minutos sin contestarle al bot

  function minutosDesde(fecha, ahora) {
    if (!fecha) return 0;
    return Math.max(0, Math.floor((ahora - new Date(fecha).getTime()) / MIN));
  }

  // Minutos que quedan para poder escribirle libremente (null si nunca escribió)
  function ventanaRestante(chat, ahora) {
    if (!chat.ultimo_entrante_en) return null;
    return VENTANA - minutosDesde(chat.ultimo_entrante_en, ahora);
  }

  // Charla con el bot en la que el último mensaje es del bot y el cliente no contesta hace 5 min o más
  function sinRespuesta(chat, ahora) {
    if (chat.estado !== "bot" || !chat.paso || chat.ultimo_direccion !== "saliente" || !chat.ultimo_en) return false;
    const m = minutosDesde(chat.ultimo_en, ahora == null ? Date.now() : ahora);
    if (m < SIN_RESPUESTA || m >= VENTANA) return false;
    return !chat.revisado_en || new Date(chat.revisado_en) < new Date(chat.ultimo_en);
  }

  // Puede tomarla alguien: espera a una persona, o la tiene el bot con el guion en curso
  function sePuedeTomar(chat) {
    return !chat.asignado_a && (chat.estado === "humano" || (chat.estado === "bot" && !!chat.paso));
  }

  // Tomada a mitad del guion: al soltarla vuelve al bot, que sigue donde quedó
  function vuelveAlBot(chat) {
    return chat.estado === "humano" && !!chat.paso && chat.paso !== "derivado" && chat.paso !== "fin";
  }

  function enCola(chat, ahora) {
    return (chat.estado === "humano" && !chat.asignado_a) || sinRespuesta(chat, ahora);
  }

  // Desde cuándo espera: desde que el bot la derivó, o desde el último mensaje del bot si no contesta
  function esperaDesde(chat, ahora) {
    return sinRespuesta(chat, ahora) ? chat.ultimo_en : chat.derivado_en;
  }

  function puntaje(chat, ahora) {
    const d = chat.datos || {};
    if (sinRespuesta(chat, ahora)) return minutosDesde(chat.ultimo_en, ahora) - SIN_RESPUESTA;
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
    if (sinRespuesta(chat, ahora)) return "amarillo";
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
    if (sinRespuesta(chat, ahora)) return ["No le contesta al bot"];
    const v = ventanaRestante(chat, ahora);
    if (v != null && v < 240) out.push(v <= 0 ? "Ventana vencida" : "Ventana por vencer");
    if (chat.motivo === "tomado") out.push("Tomada del bot");
    if (chat.motivo === "parcial") out.push("Pidió una persona");
    if (chat.motivo === "mayorista") out.push("Mayorista");
    if (d.cantidad_id === "ca_1000" || d.cantidad_id === "ca_mas") out.push("Volumen grande");
    if (d.fecha_id === "fe_mes") out.push("Este mes");
    if (d.bajo_minimo) out.push("Menos de 20 unidades");
    return out;
  }

  // Cola: las que esperan a una persona van primero; después las que no le contestan al bot.
  // Dentro de cada grupo, primero por color (rojo, amarillo, verde) y dentro de cada
  // color por puntaje: una charla que ya está en rojo nunca queda detrás de una verde.
  const RANGO = { rojo: 3, amarillo: 2, verde: 1 };
  function ordenarCola(chats, ahora) {
    return chats.filter((c) => enCola(c, ahora)).sort((a, b) => (b.estado === "humano") - (a.estado === "humano") || RANGO[nivel(b, ahora)] - RANGO[nivel(a, ahora)] || puntaje(b, ahora) - puntaje(a, ahora) ||
      new Date(esperaDesde(a, ahora) || 0) - new Date(esperaDesde(b, ahora) || 0));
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

  raiz.Prioridad = { SIN_RESPUESTA, minutosDesde, ventanaRestante, sinRespuesta, sePuedeTomar, vuelveAlBot, enCola, esperaDesde, puntaje, nivel, etiquetas, ordenarCola, hace, textoVentana };
})(typeof window !== "undefined" ? window : globalThis);
