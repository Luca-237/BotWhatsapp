# Bot de WhatsApp de personalizados (Cindy Mayorista)

Bot que atiende a las empresas que piden regalos personalizados (DTF), junta los datos del pedido y se los pasa a Julieta o Luciano. Va directo con la API oficial de WhatsApp (Cloud API de Meta), sin intermediario, sobre Supabase.

- Flujo, guion y plan de desarrollo: https://claude.ai/artifact/7XkyCPfbasVZmn8H8NaRSF
- Cómo ponerlo en marcha (teléfono, Meta, Supabase): [PUESTA-EN-MARCHA.md](PUESTA-EN-MARCHA.md)
- Textos del bot (editables): [GUION.md](GUION.md); después de editar, `npm run guion` y subirlo a Storage

## Estado

Fase 3 funcionando con el número de prueba de Meta (02/12/2026). Fase 4 (motor del guion) escrita y probada en la PC; falta desplegarla.

| Fase | Qué | Estado |
|---|---|---|
| 3 | Recibir y guardar mensajes, verificar la firma de Meta, eco de prueba | Funcionando (02/12) |
| 4 | Motor de conversación (los 11 pasos del guion) | Código listo y probado |
| 5 | Ficha, logo y oportunidad en Odoo | Pendiente |
| 6 | Bandeja del equipo (`panel/`, tiempo real, cola por urgencia, alertas) | Código listo y probado en modo demo |

## Estructura

```
supabase/
  migrations/20261113100000_esquema_inicial.sql   tablas wa_chats, wa_mensajes, wa_estados y wa_guardar_eventos
  functions/whatsapp-webhook/index.ts             la función que recibe los avisos de Meta
  functions/panel/index.ts                        responder desde la bandeja y abrir archivos
  migrations/20261203100000_panel_vendedores.sql  vendedores, tomar/soltar/cerrar, permisos, Realtime
panel/                                            la bandeja de los vendedores (HTML + CSS + JS)
pruebas/
  ejemplos.mjs        avisos de ejemplo con la forma de los de Meta
  webhook.test.mjs    pruebas de la función
  motor.test.mjs      pruebas del guion (todos los caminos)
  base.test.mjs       pruebas de la base (PGlite)
```

## Pruebas

```bash
npm install
npm test
```
