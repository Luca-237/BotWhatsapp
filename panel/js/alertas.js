// =====================================================================
//  Alertas de charlas nuevas: sonido (generado, sin archivos), título de la
//  pestaña que parpadea y notificación del sistema.
//  Los navegadores no dejan sonar nada hasta que la persona toca la página:
//  por eso hay un botón "Activar alertas" la primera vez.
// =====================================================================
(function () {
  let ctx = null;
  let activado = false;
  let silenciado = false;
  try { silenciado = localStorage.getItem("bw-silencio") === "1"; } catch (e) {}
  let tituloBase = document.title;
  let parpadeo = null;

  function activar() {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === "suspended") ctx.resume();
      activado = true;
    } catch (e) { activado = false; }
    if ("Notification" in window && Notification.permission === "default") {
      try { Notification.requestPermission(); } catch (e) {}
    }
    return activado;
  }

  // Dos notas cortas, como un timbre suave; "urgente" toca tres y más agudas
  function sonar(urgente) {
    if (!activado || silenciado || !ctx) return;
    const notas = urgente ? [988, 1319, 988] : [784, 1047];
    const t0 = ctx.currentTime;
    notas.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t = t0 + i * 0.18;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + 0.34);
    });
  }

  function notificar(titulo, cuerpo) {
    if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
    const op = { body: cuerpo, tag: "bw-cola", renotify: true, icon: "iconos/icono-192.png", badge: "iconos/icono-96.png" };
    const comun = () => { try { const n = new Notification(titulo, op); n.onclick = () => { window.focus(); n.close(); }; } catch (e) {} };
    // En Android, Chrome solo muestra notificaciones a través del service worker
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
      navigator.serviceWorker.getRegistration().then((r) => { if (r && r.showNotification) r.showNotification(titulo, op).catch(comun); else comun(); }).catch(comun);
    } else comun();
  }

  // Título: "(2) En espera · Bandeja" alternando con el título normal mientras haya charlas sin tomar
  function titulo(enEspera) {
    clearInterval(parpadeo); parpadeo = null;
    if (!enEspera) { document.title = tituloBase; return; }
    let alt = false;
    const marcado = "(" + enEspera + ") En espera · Bandeja";
    document.title = marcado;
    parpadeo = setInterval(() => { alt = !alt; document.title = alt ? "● " + marcado : marcado; }, 1200);
  }

  function setSilencio(v) { silenciado = v; try { localStorage.setItem("bw-silencio", v ? "1" : "0"); } catch (e) {} }

  window.Alertas = { activar, sonar, notificar, titulo, setSilencio, get activado() { return activado; }, get silenciado() { return silenciado; } };
})();
