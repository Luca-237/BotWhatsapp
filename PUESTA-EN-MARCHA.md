# Bot de WhatsApp: puesta en marcha

Pasos para dejar andando el entorno de prueba (fase 3) y, más adelante, el número real (fase 9).
Plan completo y orden de las fases: https://claude.ai/artifact/7XkyCPfbasVZmn8H8NaRSF

**Regla fija:** ninguna contraseña, PIN, token ni clave va en este repo, en el vault ni en el chat. Van al gestor de contraseñas o a los secretos de Supabase.

---

## 0. El teléfono de la línea nueva

Con la API oficial, WhatsApp no vive en el celular: vive en los servidores de Meta y el bot contesta desde Supabase. La línea solo sirve para recibir **una vez** el código de verificación (por SMS o llamada), y de nuevo solo si Meta pide volver a verificar.

**Lo más importante: no instalar WhatsApp ni WhatsApp Business con ese chip, ni "para probar".** Un número que está en la app no se puede registrar en la API hasta borrar esa cuenta.

1. **El chip:** puede ir en cualquier celular, aunque sea viejo y sin datos. Tiene que poder recibir SMS y llamadas. Si al chip ya le instalaron WhatsApp, antes de la fase 9 hay que borrar esa cuenta desde la app (Ajustes, Cuenta, Eliminar cuenta).
2. **En el celular:** sin WhatsApp, sin WhatsApp Business y sin transferir un respaldo de otro teléfono. Si se puede, desactivar el buzón de voz (si Meta manda el código por llamada y atiende el buzón, se pierde).
3. **Que la línea no se dé de baja:** si es prepaga, hacerle una carga cada tanto (preguntar a la compañía cuánto aguanta sin uso). Si se pierde la línea, se pierde la forma de volver a verificar el número del bot.
4. **Dónde queda:** en la oficina, cargado y con una etiqueta "Línea del bot de WhatsApp: no instalar WhatsApp". Responsable: Luca.
5. **Al gestor de contraseñas:** número completo, compañía, a nombre de quién está, PIN y PUK del chip. Más adelante, el PIN de 6 dígitos de WhatsApp (paso 9 del alta).
6. **No es un teléfono de prueba:** para probar el bot se usan los celulares de cada uno (con su WhatsApp de siempre), cargados como destinatarios del número de prueba de Meta (sección 3). La línea nueva no se carga ahí.
7. **Cuándo se usa:** recién en la fase 9 (sección 6). Hasta entonces queda guardada.

Formato para Meta: país Argentina (+54) y el número con la característica sin 0 y sin 15. WhatsApp escribe los celulares argentinos con un 9 adelante (549...): si el formulario de Meta rechaza el número sin el 9, probar con el 9.

---

## 1. Supabase (proyecto de prueba)

1. Crear un proyecto nuevo, por ejemplo **"bot-whatsapp"**, en la región **São Paulo (sa-east-1)**, como Consultas y ventas. La región no se cambia después.
2. **SQL Editor**: pegar y correr `supabase/migrations/20261113100000_esquema_inicial.sql`. Se puede volver a correr.
3. **Edge Functions, Deploy a new function**: nombre `whatsapp-webhook`, contenido de `supabase/functions/whatsapp-webhook/index.ts`. **Apagar "Verify JWT"**: Meta no manda un JWT de Supabase; la función valida la firma de Meta en su lugar.
4. Anotar la URL de la función: `https://<ref-del-proyecto>.supabase.co/functions/v1/whatsapp-webhook`.

## 2. Meta: app de prueba

Hace falta acceso al portfolio comercial de Meta de Bags Store SRL (el de las páginas y los anuncios). Si no lo tenés, lo pide Mauricio.

1. En **developers.facebook.com**, Mis apps, **Crear app**, caso de uso con WhatsApp / tipo **Business**, conectada al portfolio de Bags Store SRL.
2. Sumar el producto **WhatsApp**. En **Configuración de la API** Meta da:
   - un **número de prueba** gratis,
   - un **token temporal** (dura 24 h),
   - el **Phone number ID** del número de prueba y el **WhatsApp Business Account ID**,
   - un ejemplo de pedido con la **versión de la API** (`vNN.0`): esa es la que va en `WA_GRAPH_VERSION`.
3. En **Para (destinatarios)** cargar hasta 5 celulares del equipo. Cada uno recibe un código por WhatsApp para confirmar.
4. En **Configuración de la app, Básica**: tocar "Mostrar" en la **clave secreta de la app**.

## 3. Secretos de la función

Supabase, Edge Functions, **Secrets**:

| Secreto | Qué va |
|---|---|
| `WA_VERIFY_TOKEN` | Un texto largo inventado por nosotros (por ejemplo 32 letras y números al azar). El mismo se carga en Meta en la sección 4. |
| `WA_APP_SECRET` | La clave secreta de la app (sección 2, paso 4). |
| `WA_TOKEN` | El token temporal de 24 h para la primera prueba. Después, el del usuario del sistema (ver abajo). |
| `WA_GRAPH_VERSION` | La versión del ejemplo de Meta, con la forma `vNN.0`. |
| `WA_PHONE_NUMBER_ID` | Opcional: el Phone number ID; si está, se ignoran avisos de otros números. |
| `WA_ECO` | `1` mientras se prueba: el bot contesta "Recibido" a cada mensaje nuevo. Sacarlo cuando llegue el motor (fase 4). |

`SUPABASE_URL` y la clave de servicio ya vienen cargadas en toda función.

**Para no renovar el token cada día:** en la configuración del portfolio, **Usuarios del sistema**, crear uno (por ejemplo "bot-whatsapp"), darle acceso total a la app y a la cuenta de WhatsApp, y **Generar token** con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. Ese token reemplaza a `WA_TOKEN`. Es el paso 10 del alta y se puede hacer ya.

## 4. Conectar el webhook

1. En la app, **WhatsApp, Configuración, Webhook, Editar**:
   - **URL de devolución de llamada**: la URL de la función (sección 1, paso 4).
   - **Token de verificación**: el mismo texto de `WA_VERIFY_TOKEN`.
2. **Verificar y guardar.** Si falla: revisar que "Verify JWT" esté apagado y que el token sea idéntico (sin espacios).
3. En **Campos del webhook**, suscribir **messages**.
4. **Suscribir la app a la cuenta de WhatsApp** (también para el número de prueba). Sin esto, el botón "Probar" llega a la función pero los mensajes reales no: Meta solo los muestra en el visor del panel ("Revisa los webhooks de prueba"). Se hace en el **Explorador de la API Graph** (developers.facebook.com/tools/explorer) con la app del bot elegida:
   - `GET <ID de la cuenta de WhatsApp>/subscribed_apps`: si solo aparece "WA DevX Webhook Events 1P App", falta.
   - `POST <ID de la cuenta de WhatsApp>/subscribed_apps`: responde `{"success": true}` y la app queda en la lista.
   - Repetirlo para la cuenta de WhatsApp de la línea real cuando se registre (fase 9).

## 5. Primera prueba (fin de la fase 3)

1. Desde **Configuración de la API**, mandar la plantilla `hello_world` a tu celular (que ya está en la lista de destinatarios).
2. Contestar desde tu celular con cualquier texto.
3. En Supabase, **Table Editor**: el mensaje aparece en `wa_mensajes` y tu número en `wa_chats`. Con `WA_ECO=1`, en el celular llega "Recibido. Esto es una prueba del bot de Cindy Mayorista."
4. Si no llega nada: **Edge Functions, whatsapp-webhook, Logs**.
   - `firma inválida`: `WA_APP_SECRET` no es la clave de esta app.
   - `no se pudo guardar`: la migración no está corrida.
   - `no se pudo contestar ... not in allowed list`: el número no está en los destinatarios o Meta lo espera con otro formato (probar cargarlo con o sin el 9).
   - Sin ninguna línea: el campo `messages` no está suscripto o la URL está mal.

**Fase 3 terminada** cuando un mensaje de un tester queda guardado en la base.

## 5 bis. Motor de conversación (fase 4)

1. Pegar `supabase/functions/whatsapp-webhook/index.ts` en la función y **Deploy**.
2. En **Secrets**, borrar `WA_ECO` (o ponerlo en `0`): con `1` el bot solo contesta "Recibido".
3. El catálogo y los textos están en Supabase Storage, bucket público **`bot`**: `catalogo.pdf` y `guion.md`. Opcional: `WA_CATALOGO_URL` con otro link pisa el de `guion.md`.
4. Probar desde un celular cargado en la lista: escribir "hola" y seguir el guion. El paso, las respuestas y el estado (`bot`, `humano`, `cerrado`) quedan en `wa_chats`.
5. **Volver a probar desde cero:** en `wa_chats`, borrar la fila del número o poner `estado = cerrado`. Con `estado = humano` el bot no contesta (una persona tomó la charla).

## 5 ter. Cambiar los textos del bot (GUION.md)

1. Editar `GUION.md` (las instrucciones están al principio del archivo).
2. Correr `npm run guion`: revisa que esté bien (cantidad de opciones, largos, secciones) y actualiza la copia interna de la función.
3. Subir el archivo a Supabase: **Storage → bot → Upload**, con el nombre **`guion.md`** (reemplaza al anterior).
4. El bot lo toma solo en menos de un minuto; no hace falta desplegar. Si el archivo publicado tiene errores, el bot usa la copia interna y lo avisa en los logs.
5. Para cambiar el catálogo: subir el PDF nuevo como `catalogo.pdf` al mismo bucket (o cambiar la línea "Catálogo" del guion).

Volver a desplegar la función solo hace falta si cambió el código (o para actualizar la copia interna del guion).

## 5 quater. Bandeja de los vendedores (fase 6)

Panel web en `panel/` (diseño moderno de Cindy, tipo Skype: lista de charlas, charla y ficha). Los cambios llegan en vivo por **Supabase Realtime** (WebSocket).

**Ingreso: solo con la cuenta Cindy (Clerk)**, la misma de rótulos, RRHH y Minorista. No hay usuarios ni contraseñas propios de la bandeja.

1. **Authentication → Sign In / Providers → Third-Party Auth → Add provider → Clerk**, dominio `https://nice-arachnid-8864.clerk.accounts.dev` (instancia Development; cambia cuando se pase a Production). *Hecho el 03/12/2026.*
2. **SQL Editor**: correr `supabase/migrations/20261203100000_panel_vendedores.sql` (vendedores por cuenta Cindy, tomar/soltar/cerrar, equipo, permisos y tiempo real). Se puede volver a correr; si ya estaba corrida la versión anterior (con usuarios de Supabase), la convierte sola.
3. **Edge Functions → Deploy a new function**: nombre `panel`, contenido de `supabase/functions/panel/index.ts`. **Apagar "Verify JWT"** (el token de Clerk no lo valida el gateway; la función le pregunta a la base quién es). Usa los mismos secretos del webhook (`WA_TOKEN`, `WA_GRAPH_VERSION`). Hace falta redesplegarla cada vez que cambia (03/12: se sumó el envío de adjuntos).
4. Volver a desplegar `whatsapp-webhook` con el código actual (guarda el motivo de la derivación y los datos para la urgencia).
5. `panel/js/config.js` ya tiene `supabaseKey` (publishable) y `clerkPublishableKey` (las dos son públicas).
6. Subir la carpeta `panel/` al hosting (Ferozo) o abrirla con un servidor local.
7. **Primer ingreso**: la **primera** cuenta Cindy que entra queda **admin y activa**: conviene que sea Luca o Mauricio. Las siguientes quedan registradas **desactivadas**: un supervisor o admin las activa y elige el rol en **Equipo** (botón arriba). Solo un admin da o quita el rol admin; nadie se cambia a sí mismo. Al desactivar a alguien, sus charlas vuelven a la cola.

Roles: `vendedor` (toma, responde, suelta y cierra las suyas), `supervisor` (además maneja cualquier charla y el equipo), `admin` (todo, y da el rol admin).

**Cómo funciona:**
- **En espera**: charlas que el bot derivó y nadie tomó, ordenadas por color (rojo desde 10 min o con la ventana de 24 h por vencer, amarillo desde 3 min, verde) y dentro de cada color por urgencia (pidió una persona, volumen grande, lo necesita este mes).
- **Tomar**: la charla queda a tu nombre y desaparece de la cola de los demás (si dos tocan a la vez, gana uno y el otro ve quién la tomó). **Soltar** la devuelve a la cola sin perder su espera. **Cerrar** termina la atención: si el cliente vuelve a escribir, lo atiende el bot desde el principio.
- **Alertas**: sonido al entrar una charla (más agudo si es urgente), que se repite cada 45 s mientras haya charlas sin tomar; título de la pestaña con el contador; notificación del sistema si la pestaña está de fondo. El navegador pide un clic ("Activar alertas") antes de dejar sonar.
- **Responder**: solo quien tomó la charla (o un supervisor) y dentro de las 24 h del último mensaje del cliente. Los archivos que manda el cliente (logo) se abren con "Ver".

**Probar sin base**: servidor local en `panel/` y abrir `http://localhost:PUERTO/?demo=vendedor` (o `?demo=supervisor`). Llega una charla nueva cada 40 s y el cliente de prueba contesta.

## 6. Número real (fase 9, más adelante)

Orden, con la línea de la sección 0:

1. **WhatsApp Manager, Números de teléfono, Agregar**: nombre visible "Cindy Mayorista" (Meta lo revisa) y categoría.
2. Verificar con el código que llega a la línea nueva por SMS (o llamada).
3. Registrar el número por API con un PIN de 6 dígitos inventado (verificación en dos pasos). El PIN va al gestor de contraseñas. Tope: 10 intentos cada 72 h.
4. Suscribir la app a la cuenta de WhatsApp (`subscribed_apps`); sin eso no llegan los mensajes del número real.
5. Pasar la app a **modo Live** (pide la URL de la política de privacidad de cindymayorista.com.ar).
6. Perfil del negocio, plantilla para retomar charlas pasadas 24 h y conexión con el anuncio.

Desde que el número queda registrado en la API, ya no se puede usar en la app de WhatsApp: se atiende desde la bandeja (fase 6).

---

## Probar en la PC

```bash
npm install
npm test
```

Prueba la función (firma, verificación, lectura de avisos, envío, eco sin duplicados) con avisos de ejemplo, y corre la migración en un Postgres en memoria (PGlite) para probar que no se duplican mensajes, la ventana de 24 h y los permisos. No usa internet ni WhatsApp.


### Adjuntos desde la bandeja (03/12/2026)

El vendedor puede mandar archivos con el clip, arrastrándolos a la charla o pegando una imagen (Ctrl+V). El texto que escriba va al pie.

| Tipo | Formatos | Máximo | Llega como |
|---|---|---|---|
| Imagen | JPG, PNG | 5 MB | foto |
| Otras imágenes | WEBP, GIF | 16 MB | documento |
| Documento | PDF, Word, Excel, PowerPoint, TXT, CSV | 16 MB | documento con su nombre |
| Video | MP4, 3GP | 16 MB | video |
| Audio | AAC, MP3, M4A, AMR, OGG | 16 MB | audio (sin pie) |

Las mismas reglas que para escribir: la charla tiene que ser tuya (o ser supervisor) y estar dentro de las 24 h. La función `panel` sube el archivo a Meta (`/{numero}/media`) y manda el mensaje con ese id; queda guardado en `wa_mensajes` con `media_id` y `media_tipo`, así se puede volver a abrir desde la bandeja (Meta lo guarda unos 30 días).


### Configuración: dar acceso a otras cuentas Cindy (03/12/2026)

El botón **Configuración** (arriba, solo para supervisores y admins; muestra un número si hay cuentas sin acceso) abre la pantalla donde se maneja quién usa la bandeja:

- **Dar acceso a una cuenta Cindy:** se escribe el usuario con el que entra a los programas de Cindy (el mismo de Rótulos o RRHH) y el rol. Si todavía no entró a la bandeja, queda **autorizada** y se activa sola, con ese rol, la primera vez que entre. Si ya había entrado, se activa en el momento.
- **Sin acceso:** cuentas que entraron pero todavía no pueden usar la bandeja. Se elige el rol y se toca **Activar**. Un supervisor ve el aviso en vivo cuando alguien nuevo pide acceso.
- **Equipo:** quienes tienen acceso; se cambia el rol o se les quita el acceso con el interruptor (sus charlas vuelven a la cola).
- Reglas de siempre: solo un admin da o quita el rol admin y nadie cambia su propia cuenta.

**Para activarlo en Supabase** (una vez): SQL Editor, correr `supabase/migrations/20261203200000_configuracion_equipo.sql` (se puede volver a correr; va después de la migración del 03/12), y subir `panel/` actualizado a Ferozo (Desplegar). No hay funciones que redesplegar. Ojo: la autorización es por el **usuario** de la cuenta Cindy, así que hay que escribirlo tal como figura en Clerk.


### Tiempo real: que los mensajes aparezcan sin recargar (03/12/2026)

- **Causa:** la librería de Supabase (2.49.4) une el canal de tiempo real con la clave pública y recién después cambia al token de la cuenta Cindy. Con esa unión inicial la base no manda ningún evento (las tablas solo las ven las cuentas activas), y la pantalla quedaba quieta hasta recargar. Ahora el token se carga **antes** de unirse (`sb.realtime.setAuth()`).
- **Reconexión:** si el canal se cae o el token vence (el de Clerk dura 1 minuto), se vuelve a unir solo, con espera creciente (1, 2, 4, 8 y 15 s), y al volver se trae todo lo que se perdió.
- **Indicador "En vivo"** arriba: verde = conectado; amarillo = reconectando (la pantalla se sigue actualizando sola cada 15 s). Al volver a la pestaña o a tener internet también se pone al día.
- **Mensajes enviados:** al confirmarse el envío quedan como enviados al instante, sin esperar al WebSocket (si llega después, se reemplaza por el real).
- Si aun así el indicador queda amarillo: Supabase, Database, Replication (o Publications), verificar que `wa_chats`, `wa_mensajes`, `wa_estados` y `wa_vendedores` estén en `supabase_realtime`.
- Solo cambió `panel/`: se publica subiendo a GitHub y tocando Desplegar en Ferozo.

## Celular: fotos, videos, notas de voz y app instalable (04/12/2026)
- **Notas de voz nativas:** el micrófono del compositor graba y manda el audio como nota de voz de WhatsApp (Ogg/Opus mono con `"voice": true`). Chrome y Android graban WebM/Opus y la bandeja lo pasa a Ogg sin recodificar (`panel/js/ogg-opus.js`). Si el navegador no puede (Safari viejo), llega como audio común y la bandeja lo avisa.
- Hasta 512 KB (unos 3 min y medio) WhatsApp muestra el play directo; más largo, el cliente lo descarga antes de escuchar.
- **Clip:** sacar foto y grabar video (solo en celular), fotos y videos de la galería (hasta 10 juntos) y documentos o audios. Las fotos se achican a 2048 px en JPG antes de subir. Videos: MP4 o 3GP de hasta 16 MB (los .MOV del iPhone no los acepta WhatsApp).
- Las fotos y audios recibidos se cargan solos en la charla; los videos y documentos, al tocarlos. Visor de fotos a pantalla completa.
- **App instalable:** `manifest.webmanifest`, `sw.js` (sin caché) e íconos en `panel/iconos/`. En Android aparece "Instalar app"; en iPhone: Compartir > Agregar a inicio. El botón "atrás" del celular vuelve a la lista.
- Hay que volver a desplegar la función `panel` (acepta el campo `voz`) además de publicar el panel en Ferozo.

## Cloudinary: guardar y comprimir fotos y videos (04/12/2026)
Se usa la misma cuenta de Cloudinary que el Panel IT (plan gratis, 25 créditos por mes compartidos entre los dos).
- **Mandar:** la bandeja sube la foto o el video directo a Cloudinary (con barra de avance), firmado por la función `panel`. Cloudinary lo comprime para WhatsApp (fotos JPG 2048 px; videos H.264/AAC livianos como la calidad estándar de WhatsApp: hasta 848 px (480p) y 1000 kbps, unos 4 MB cada 30 s; si el video es largo baja más para entrar en 16 MB, hasta 10 min) y la función lo manda. Con Cloudinary activo se aceptan videos de hasta 100 MB, incluidos los .MOV del iPhone.
- **Recibir:** el webhook guarda en segundo plano una copia de cada foto, video o sticker del cliente (Meta los borra a los pocos días). La charla muestra una miniatura liviana y el visor abre la original.
- Audios y documentos siguen yendo directo por Meta, como antes.
- Sin los secretos, todo funciona como antes (sin Cloudinary).

Pasos, en este orden:
1. Supabase del bot > Edge Functions > Secrets: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (los mismos del Panel IT) y opcional `CLOUDINARY_CARPETA` (por defecto `bandeja-whatsapp`).
2. SQL Editor: correr `supabase/migrations/20261204100000_medios_nube.sql` (agrega `media_url`, `media_nube`, `media_recurso` a `wa_mensajes`). Tiene que ir antes que lo siguiente.
3. Volver a desplegar las funciones `panel` y `whatsapp-webhook` (Verify JWT apagado en las dos).
4. Publicar el panel en Ferozo.
5. Probar desde un celular: mandar una foto, un video del iPhone (.MOV) y recibir una foto del cliente; en Cloudinary tienen que aparecer en `bandeja-whatsapp/salientes` y `bandeja-whatsapp/entrantes`.
- Videos (04/12/2026): Meta rechaza con error 131053 los H.264 con B-frames, así que se pide perfil Baseline (`vc_h264:baseline:3.1`). La primera vez que se pide un video, Cloudinary lo entrega en pedazos mientras comprime; la función espera hasta tener el MP4 terminado y, si tarda, responde `pendiente` y la bandeja vuelve a pedirlo. Si un video no llega, mirar `wa_estados` (estado `failed` y `errores`).

## Pasar al número real 353 479-5932: lista de pendientes (04/12/2026)

### A. Antes del cambio (no rompe nada, se puede hacer ya)
- [ ] Publicar la bandeja en Ferozo (versión 20261204.5) y probarla en un celular: fotos, video de iPhone, nota de voz, sin saltos al scrollear.
- [ ] Charla de prueba completa con el guion nuevo (productos de a uno, cantidad y fecha escritas) desde el número de prueba.
- [ ] Equipo: que Julieta, Luciano y quien atienda entren una vez con su cuenta Cindy y activarlos en Equipo (rol vendedor o supervisor).
- [ ] Chip 353 479-5932: confirmar que NO tiene WhatsApp ni WhatsApp Business instalado (si lo tuvo, borrar la cuenta desde la app) y que recibe SMS y llamadas. Buzón de voz apagado.
- [ ] Meta, WhatsApp Manager: cargar un medio de pago (hace falta para lo que se cobra: más de 1.000 mensajes de servicio por mes y plantillas).
- [ ] Tener a mano la URL de la política de privacidad de cindymayorista.com.ar (la pide el modo Live).
- [ ] Revisar que `catalogo.pdf` del bucket "bot" sea el catálogo vigente.
- [ ] Decidir el plan de Supabase del bot (el gratis pausa proyectos sin uso; con el bot en producción conviene no depender de eso).
- [ ] Opcional: instancia Production de Clerk (hoy la bandeja usa la Development, la misma de los otros programas).

### B. El día del cambio (en este orden)
1. [ ] WhatsApp Manager, Números de teléfono, Agregar: nombre visible "Cindy Mayorista" y categoría. Meta revisa el nombre.
2. [ ] Verificar con el código que llega al chip (SMS o llamada).
3. [ ] Registrar el número por API con un PIN de 6 dígitos (verificación en dos pasos). El PIN va al gestor de contraseñas. Tope: 10 intentos cada 72 h.
4. [ ] Dar al usuario del sistema `bot-whatsapp` control total de la cuenta de WhatsApp del número real. Si al mandar Meta responde error de permisos, generar un token nuevo y cargarlo en `WA_TOKEN`.
5. [ ] Suscribir la app a esa cuenta: `POST <id de la cuenta de WhatsApp>/subscribed_apps` y confirmar con GET. Sin esto los mensajes no llegan (ya pasó con el de prueba).
6. [ ] Pasar la app a modo Live.
7. [ ] Secretos de Supabase: `WA_PHONE_NUMBER_ID` = id del número real (así se ignoran los avisos del de prueba) y `WA_ECO` borrado o distinto de "1".

### C. Probar con el número real
- [ ] Escribir al 353 479-5932 desde un celular personal (ya no hace falta la lista de destinatarios): guion completo hasta el pase al equipo.
- [ ] En la bandeja: tomar la charla, responder texto, foto, video y nota de voz.
- [ ] Revisar `wa_estados`: ningún `failed` (si hay, el motivo está en `errores`).

### D. Después
- [ ] Anuncios: que los de "clic a WhatsApp" apunten al número nuevo y que el mensaje precargado coincida con "Texto del anuncio" del guion ("quiero info de productos personalizados").
- [ ] Perfil del negocio: foto, descripción, horario y web.
- [ ] Plantilla (utility) para retomar charlas pasadas las 24 h: crearla en Meta y esperar la aprobación. La bandeja todavía no manda plantillas: falta programarlo.
- [ ] Borrar de la base las charlas de prueba (wa_chats, wa_mensajes, wa_estados del número de prueba), con confirmación.
- [ ] Mauricio: portfolio de Meta que se usa y quién más queda de administrador (pregunta abierta en el inbox del vault).

Desde que el número queda registrado en la API, ya no se puede usar en la app de WhatsApp: se atiende solo desde la bandeja.
