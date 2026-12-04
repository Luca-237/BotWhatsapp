-- =====================================================================
--  Fotos y videos guardados en Cloudinary
--
--  Meta borra los archivos de los clientes a los pocos días (los que manda la bandeja,
--  a los 30). Con Cloudinary queda una copia para siempre, ya comprimida:
--    media_url      dirección del archivo en Cloudinary (la versión que se mandó o la del cliente)
--    media_nube     public_id en Cloudinary (para armar miniaturas o borrarlo)
--    media_recurso  image o video
--  Se puede volver a correr. Va después de 20261203200000_configuracion_equipo.sql.
--  Correrla ANTES de desplegar la función "panel" y publicar la bandeja nueva.
-- =====================================================================

alter table public.wa_mensajes add column if not exists media_url text;
alter table public.wa_mensajes add column if not exists media_nube text;
alter table public.wa_mensajes add column if not exists media_recurso text;
