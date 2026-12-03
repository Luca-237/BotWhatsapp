// Service worker de la bandeja: permite instalarla como app y mostrar notificaciones en Android.
// No guarda nada en caché: la bandeja siempre se carga de la web, así cada cambio que se publica se ve enseguida.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
// Al tocar una notificación se abre (o se trae al frente) la bandeja
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) return w.focus();
    return self.clients.openWindow ? self.clients.openWindow("./") : null;
  }));
});
