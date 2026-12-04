// =====================================================================
//  Preparación de fotos y videos antes de mandarlos por WhatsApp.
//
//  Fotos: WhatsApp acepta JPG o PNG de hasta 5 MB y 4096 px por lado. Las fotos del celular
//  suelen pesar más (y una cámara de 50 MP se pasa de tamaño), así que se achican a 2048 px
//  en JPG, como hace la app de WhatsApp. Así también se manda más rápido con datos móviles.
//  Videos: WhatsApp acepta MP4 o 3GP de hasta 16 MB; acá solo se revisa (no se recodifica).
// =====================================================================
(function () {
  const MB = 1024 * 1024;
  const LADO = 2048;

  const esImagenComun = (t) => /^image\/(jpeg|png)$/.test(t);
  const sinExt = (n) => String(n || "foto").replace(/\.[^.]+$/, "");

  async function abrirImagen(f) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(f, { imageOrientation: "from-image" }); } catch (e) {}
      try { return await createImageBitmap(f); } catch (e) {}
    }
    const url = URL.createObjectURL(f);
    try {
      return await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error("imagen")); i.src = url; });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  function aBlob(canvas, calidad) {
    return new Promise((ok) => canvas.toBlob((b) => ok(b), "image/jpeg", calidad));
  }

  // Devuelve la foto lista para WhatsApp (o la misma si ya sirve). Los GIF se dejan como están (van como documento).
  async function prepararImagen(f) {
    const tipo = (f.type || "").toLowerCase();
    if (tipo === "image/gif" || tipo === "image/svg+xml") return f;
    let img;
    try { img = await abrirImagen(f); }
    catch (e) {
      if (esImagenComun(tipo) && f.size <= 5 * MB) return f;
      throw new Error("No se pudo abrir la foto (" + (tipo || "formato desconocido") + "). Probá sacarla de nuevo o mandarla como JPG.");
    }
    const ancho = img.width, alto = img.height;
    const lado = Math.max(ancho, alto);
    if (esImagenComun(tipo) && f.size <= 1.5 * MB && lado <= 4096) { if (img.close) img.close(); return f; }
    const escala = Math.min(1, LADO / lado);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(ancho * escala)); c.height = Math.max(1, Math.round(alto * escala));
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);      // un PNG transparente queda con fondo blanco
    g.drawImage(img, 0, 0, c.width, c.height);
    if (img.close) img.close();
    let b = null;
    for (const q of [0.85, 0.75, 0.6, 0.45]) { b = await aBlob(c, q); if (b && b.size <= 5 * MB) break; }
    if (!b) throw new Error("No se pudo preparar la foto.");
    if (b.size > 5 * MB) throw new Error("La foto sigue pesando más de 5 MB. Probá con otra.");
    return new File([b], sinExt(f.name) + ".jpg", { type: "image/jpeg" });
  }

  // Qué hacer con un archivo: { tipo, error }. tipo: image | video | audio | document
  // nube = true cuando Cloudinary está configurado: los videos se comprimen allá (MOV del iPhone y hasta 100 MB)
  function clasificar(f, nube) {
    const t = (f.type || "").toLowerCase(), n = f.name || "";
    if (!f.size) return { error: "El archivo está vacío." };
    if (/^image\//.test(t)) {
      if (t === "image/gif" || t === "image/svg+xml") return f.size <= 16 * MB ? { tipo: "document" } : { error: "El archivo pesa más de 16 MB." };
      return { tipo: "image" };
    }
    if (/^video\//.test(t)) {
      if (nube) {
        return f.size <= 100 * MB ? { tipo: "video" } : { error: `El video pesa ${(f.size / MB).toFixed(0)} MB: se pueden mandar hasta 100 MB. Grabalo más corto.` };
      }
      if (!/^video\/(mp4|3gpp)$/.test(t)) {
        return { error: t === "video/quicktime"
          ? "Ese video es .MOV (iPhone) y WhatsApp solo acepta MP4. En el iPhone: Ajustes > Cámara > Formatos > Más compatible, o mandalo desde la app de WhatsApp."
          : "WhatsApp solo acepta videos MP4 o 3GP." };
      }
      if (f.size > 16 * MB) return { error: `El video pesa ${(f.size / MB).toFixed(1)} MB y WhatsApp acepta hasta 16 MB. Grabalo más corto (con la cámara del celular, unos 30 a 60 segundos) o en menor calidad.` };
      return { tipo: "video" };
    }
    if (/^audio\/(aac|mp4|mpeg|amr|ogg|x-m4a)/.test(t) || /\.(mp3|m4a|aac|amr|ogg|opus)$/i.test(n)) {
      return f.size <= 16 * MB ? { tipo: "audio" } : { error: "El audio pesa más de 16 MB." };
    }
    if (/\.(pdf|docx?|xlsx?|pptx?|txt|csv)$/i.test(n)) return f.size <= 16 * MB ? { tipo: "document" } : { error: "El archivo pesa más de 16 MB." };
    return { error: "WhatsApp no acepta ese tipo de archivo. Probá con fotos, videos MP4, audios, PDF, Word, Excel o PowerPoint." };
  }

  // Algunos celulares ponen tipos que WhatsApp no conoce (audio/x-m4a, audio/mp3): se corrigen sin tocar el archivo
  function normalizar(f) {
    const t = (f.type || "").toLowerCase(), n = f.name || "";
    let nuevo = "";
    if (t === "audio/x-m4a" || (!t && /\.m4a$/i.test(n))) nuevo = "audio/mp4";
    else if (t === "audio/mp3" || (!t && /\.mp3$/i.test(n))) nuevo = "audio/mpeg";
    else if (/\.(ogg|opus)$/i.test(n) && (!t || t === "audio/opus")) nuevo = "audio/ogg";
    else if (t === "audio/x-aac") nuevo = "audio/aac";
    return nuevo ? new File([f], n, { type: nuevo }) : f;
  }

  // Cuánto dura un video (para que Cloudinary lo comprima justo para WhatsApp)
  function duracionVideo(f) {
    return new Promise((ok) => {
      const v = document.createElement("video");
      const url = URL.createObjectURL(f);
      const fin = (n) => { URL.revokeObjectURL(url); ok(Number.isFinite(n) && n > 0 ? n : 0); };
      v.preload = "metadata"; v.muted = true;
      v.onloadedmetadata = () => fin(v.duration);
      v.onerror = () => fin(0);
      setTimeout(() => fin(v.duration), 8000);
      v.src = url;
    });
  }

  window.Medios = { prepararImagen, clasificar, normalizar, duracionVideo, MB };
})();
