// =====================================================================
//  Grabador de notas de voz (micrófono del celular o de la PC).
//
//  Siempre intenta dejar un Ogg/Opus mono, que WhatsApp muestra como nota de voz:
//    1. Firefox graba Ogg/Opus directo.
//    2. Chrome, Edge y Android graban WebM/Opus: se pasa a Ogg sin recodificar (OggOpus.webmAOgg).
//    3. Si el navegador no graba Opus pero tiene WebCodecs (algunos Safari), se codifica a mano.
//    4. Si nada de eso existe (Safari viejo), graba AAC/MP4 y se manda como audio común.
//  El audio pasa por un nodo mono, así el archivo es mono aunque el micrófono sea estéreo.
// =====================================================================
(function () {
  const BITRATE = 20000;           // ~3 min y medio entran en 512 KB, el límite para que WhatsApp muestre el play
  const OGG = "audio/ogg; codecs=opus";

  function elegirModo() {
    const MR = window.MediaRecorder;
    if (MR && MR.isTypeSupported && MR.isTypeSupported("audio/ogg;codecs=opus")) return { modo: "ogg", mime: "audio/ogg;codecs=opus" };
    if (MR && MR.isTypeSupported && MR.isTypeSupported("audio/webm;codecs=opus")) return { modo: "webm", mime: "audio/webm;codecs=opus" };
    return null;
  }
  async function webCodecsSirve() {
    if (!window.AudioEncoder || !window.AudioData) return false;
    try { return !!(await AudioEncoder.isConfigSupported({ codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: BITRATE })).supported; }
    catch (e) { return false; }
  }

  const Grabador = {
    soportado() {
      return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.MediaRecorder || window.AudioEncoder)
        && (window.AudioContext || window.webkitAudioContext));
    },

    // Empieza a grabar. "flujo" sirve para probar sin micrófono (por ejemplo, un tono generado).
    async empezar(opciones = {}) {
      const propio = !opciones.flujo;
      let flujo;
      try {
        flujo = opciones.flujo || await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (e) {
        const n = e && e.name;
        if (n === "NotAllowedError" || n === "SecurityError") throw new Error("No hay permiso para usar el micrófono. Habilitalo en el candado de la barra de direcciones (o en los permisos de la app) y probá de nuevo.");
        if (n === "NotFoundError") throw new Error("No se encontró un micrófono en este equipo.");
        throw new Error("No se pudo usar el micrófono: " + ((e && e.message) || n || "error desconocido"));
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      let ctx;
      try { ctx = new AC({ sampleRate: 48000 }); } catch (e) { ctx = new AC(); }
      try { await ctx.resume(); } catch (e) {}
      const fuente = ctx.createMediaStreamSource(flujo);
      const mono = ctx.createGain();
      mono.channelCount = 1; mono.channelCountMode = "explicit"; mono.channelInterpretation = "speakers";
      fuente.connect(mono);
      const analizador = ctx.createAnalyser(); analizador.fftSize = 512;
      mono.connect(analizador);
      const muestrasNivel = new Uint8Array(analizador.fftSize);

      let elegido = elegirModo();
      if (!elegido && ctx.sampleRate === 48000 && await webCodecsSirve()) elegido = { modo: "webcodecs" };
      if (!elegido && window.MediaRecorder) elegido = { modo: "otro", mime: ["audio/mp4", "audio/aac", "audio/mpeg"].find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "" };
      if (!elegido) { cerrar(); throw new Error("Este navegador no puede grabar audio. Probá con Chrome."); }

      const inicio = performance.now();
      let pausaDesde = 0, pausado = 0, terminado = false;
      let rec = null, partes = [], fin = null;
      let codificador = null, procesador = null, paquetes = [], headWC = null, errorWC = null, t = 0;

      if (elegido.modo === "webcodecs") {
        codificador = new AudioEncoder({
          output: (chunk, meta) => {
            const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); paquetes.push(b);
            const d = meta && meta.decoderConfig && meta.decoderConfig.description;
            if (d && !headWC) { const u = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset || 0, (d.byteOffset || 0) + d.byteLength) : d); if (u.length >= 19) headWC = u; }
          },
          error: (e) => { errorWC = e; },
        });
        codificador.configure({ codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: BITRATE });
        procesador = ctx.createScriptProcessor(4096, 1, 1);
        procesador.onaudioprocess = (e) => {
          if (terminado || pausaDesde) return;
          const datos = new Float32Array(e.inputBuffer.getChannelData(0));
          try {
            codificador.encode(new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: datos.length, numberOfChannels: 1, timestamp: t, data: datos }));
            t += Math.round(datos.length / 48000 * 1e6);
          } catch (err) { errorWC = err; }
        };
        mono.connect(procesador); procesador.connect(ctx.destination);
      } else {
        const destino = ctx.createMediaStreamDestination();
        destino.channelCount = 1;
        mono.connect(destino);
        const o = { audioBitsPerSecond: elegido.modo === "otro" ? 48000 : BITRATE };
        if (elegido.mime) o.mimeType = elegido.mime;
        rec = new MediaRecorder(destino.stream, o);
        rec.ondataavailable = (e) => { if (e.data && e.data.size) partes.push(e.data); };
        fin = new Promise((r) => { rec.onstop = r; });
        rec.start(1000);
      }

      function cerrar() {
        terminado = true;
        try { if (procesador) { procesador.disconnect(); procesador.onaudioprocess = null; } } catch (e) {}
        try { fuente.disconnect(); } catch (e) {}
        if (propio) flujo.getTracks().forEach((tr) => tr.stop());
        try { ctx.close(); } catch (e) {}
      }

      return {
        modo: elegido.modo,
        // true si va a llegar como nota de voz de WhatsApp
        voz: elegido.modo !== "otro",
        segundos() { return Math.max(0, ((pausaDesde || performance.now()) - inicio - pausado) / 1000); },
        nivel() {
          analizador.getByteTimeDomainData(muestrasNivel);
          let s = 0; for (const v of muestrasNivel) { const x = (v - 128) / 128; s += x * x; }
          return Math.min(1, Math.sqrt(s / muestrasNivel.length) * 3.2);
        },
        pausar() { if (pausaDesde || terminado) return; pausaDesde = performance.now(); if (rec && rec.state === "recording") rec.pause(); },
        seguir() { if (!pausaDesde || terminado) return; pausado += performance.now() - pausaDesde; pausaDesde = 0; if (rec && rec.state === "paused") rec.resume(); },
        get pausado() { return !!pausaDesde; },
        cancelar() {
          if (terminado) return;
          if (rec && rec.state !== "inactive") { try { rec.stop(); } catch (e) {} }
          if (codificador) { try { codificador.close(); } catch (e) {} }
          cerrar();
        },
        // Termina y devuelve el archivo listo para mandar
        async detener() {
          const segundos = this.segundos();
          const fecha = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
          if (codificador) {
            terminado = true;
            await codificador.flush(); codificador.close();
            cerrar();
            if (errorWC) throw new Error("No se pudo grabar el audio: " + (errorWC.message || errorWC));
            const head = headWC && String.fromCharCode.apply(null, Array.from(headWC.subarray(0, 8))) === "OpusHead" ? headWC : OggOpus.cabecera(1, 312);
            const ogg = OggOpus.armarOgg(head, paquetes);
            return { archivo: new File([ogg], "nota-de-voz-" + fecha + ".ogg", { type: OGG }), segundos, voz: true };
          }
          if (rec.state !== "inactive") rec.stop();
          await fin;
          cerrar();
          const crudo = new Blob(partes, { type: rec.mimeType || elegido.mime || "" });
          if (!crudo.size) throw new Error("La grabación quedó vacía. Revisá que el micrófono funcione.");
          if (elegido.modo === "webm") {
            const ogg = OggOpus.webmAOgg(new Uint8Array(await crudo.arrayBuffer()));
            return { archivo: new File([ogg], "nota-de-voz-" + fecha + ".ogg", { type: OGG }), segundos, voz: true };
          }
          if (elegido.modo === "ogg") return { archivo: new File([crudo], "nota-de-voz-" + fecha + ".ogg", { type: OGG }), segundos, voz: true };
          // Safari viejo: AAC dentro de MP4. Llega como audio para escuchar, no como nota de voz.
          const tipo = (crudo.type || "audio/mp4").split(";")[0];
          const ext = tipo === "audio/mpeg" ? "mp3" : tipo === "audio/aac" ? "aac" : "m4a";
          return { archivo: new File([crudo], "audio-" + fecha + "." + ext, { type: tipo === "audio/x-m4a" ? "audio/mp4" : tipo }), segundos, voz: false };
        },
      };
    },
  };
  window.Grabador = Grabador;
})();
