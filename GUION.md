# Guion del bot de personalizados

> **Cómo editar este archivo**
> - Cambiá los textos que están debajo de cada título. **No cambies los títulos** (las líneas que empiezan con `##`): el bot los usa para saber qué texto es cada uno.
> - Las líneas que empiezan con `- ` son las **opciones** (botones o listas). Podés cambiarles el texto, pero **no agregar ni quitar** opciones.
> - Cantidad y Fecha no tienen opciones: el cliente las escribe como quiera.
> - Largo máximo: botones **20 caracteres**, opciones de lista **24**, cada mensaje **1.024**.
> - `{nombre}` se reemplaza por el nombre del cliente. Si todavía no lo dijo, se borra solo (y la coma de antes también).
> - `{empresa}` y `{ciudad}` (solo en "Cliente que vuelve") se reemplazan por la empresa y la ciudad que dio la vez anterior.
> - `{producto}` (solo en "Productos: sumar otro") se reemplaza por el producto que el cliente acaba de elegir.
> - `{espera}` se reemplaza por "Espera en horario" o "Espera fuera de horario" según la hora.
> - Las líneas que empiezan con `>` son notas para quien edita: el bot no las lee.
> - Antes de publicarlo, corré `npm run guion` para revisar que esté todo bien. Después subilo a Supabase (ver PUESTA-EN-MARCHA.md).

## Configuración
- Catálogo: catalogo.pdf
- Nombre del catálogo: Catálogo de personalizados.pdf
- Horario de atención: 09:00 a 16:50
- Palabras para pedir una persona: asesor, hablar con alguien, una persona, humano, vendedor
- Texto del anuncio: quiero info de productos personalizados
- Botón de las listas: Ver opciones

> Catálogo: si es un nombre de archivo, se busca en Supabase Storage (carpeta "bot"). También puede ser un link completo (https://...). Si se deja vacío, el bot no manda PDF.
> Horario de atención: de lunes a viernes, hora de Buenos Aires.

## Saludo
¡Hola! 👋 Soy el asistente de Cindy Mayorista. Te ayudo con los productos personalizados con el logo de tu empresa. ¿Cómo te llamás?

Si preferís hablar directamente con un vendedor, tocá el botón 👇 o escribí *vendedor* en cualquier momento de la charla.
- Hablar con vendedor

> El cliente puede escribir su nombre o tocar el botón para pasar directo con una persona del equipo. Si en cualquier paso escribe "vendedor" (o vendedora, vendedores, con errores de tipeo como "bendedor") o alguna de las palabras de la configuración, el bot lo pasa con el equipo.

## Cliente que vuelve
¡Hola, {nombre} de {ciudad}! 👋 ¿Vas a hacer un pedido para {empresa}?

Si en algún momento querés hablar con un vendedor, escribí *vendedor*.
- Sí
- No, es otra empresa
- Hablar con vendedor

> Se usa cuando escribe alguien que en una charla anterior ya dio su nombre y su empresa (se reconoce por el número). Con "Sí" pasa directo al catálogo; con "No" pregunta para quién son los productos y vuelve a pedir empresa y ciudad.

## Para quién
¡Gracias, {nombre}! Para orientarte mejor: ¿para quién son los productos?
- Para mi empresa
- Para revender
- Para mí

## Respuesta para revender
¡Genial! Para comprar para tu negocio te paso con nuestra atención mayorista.

## Respuesta para mí
¡Gracias por escribirnos! Por ahora los personalizados los hacemos solo para empresas. Si en algún momento lo necesitás para tu empresa, escribinos y lo vemos 😊

## Empresa
¿Cómo se llama la empresa y a qué se dedica?

## Ciudad
¿De qué ciudad nos escribís?

## Catálogo
Te paso el catálogo de artículos personalizables 👇 Son ejemplos de trabajos que ya hicimos y productos disponibles para la personalización.

## Productos
¿Qué productos te interesan más? Podés elegir varios, de a uno.
- Valijas y bolsos
- Mochilas
- Térmicos y botellas
- Accesorios de viaje
- Gorros
- Todavía no sé

## Productos: sumar otro
Anoté {producto}. ¿Querés sumar otro?
- Listo, seguimos

> En "sumar otro" se muestran los productos que todavía no eligió y, al final, la opción de arriba para seguir.

## Cantidad
¿Cuántas unidades necesitás? El mínimo es de 20 unidades: a partir de ahí escribime la cantidad que quieras.

## Fecha
¿Para qué fecha lo necesitás?

## Logo
¿Tenés el logo de la empresa? Si podés, mandalo por acá (lo ideal es PDF, AI o PNG con fondo transparente).
- Lo mando ahora
- Lo mando después
- No tengo logo

## Logo: esperando el archivo
Dale, mandalo por acá cuando quieras 📎

## Logo: recibido
¡Recibido! 🙌

## Logo: lo manda después
Dale, se lo podés mandar después a quien te atienda.

## Logo: no tiene
No hay problema, lo vemos juntos.

## Logo: todavía no llegó
Estoy esperando el archivo del logo 📎 Si preferís, mandalo después a quien te atienda.

## Condiciones
Así trabajamos los personalizados:
1️⃣ Elegís los productos
2️⃣ Nos mandás el logo
3️⃣ Te mostramos cómo queda antes de producir
4️⃣ Producimos y te lo enviamos

Los precios son + IVA y te armamos una propuesta a medida según productos y cantidades. Enviamos a todo el país por el transporte que elijas.

## Pase al equipo
¡Listo, {nombre}! Ya le pasé todo a nuestro equipo de ventas. En breve te escribe una persona para mandarte la propuesta 🧡

## Pase al equipo fuera de horario
¡Listo, {nombre}! Ya le pasé todo a nuestro equipo. {espera}

## Pase por pedido de asesor
¡Dale, {nombre}! Te paso con una persona del equipo con lo que ya me contaste. {espera}

## Pase a un vendedor al inicio
¡Dale, {nombre}! Te paso con una persona del equipo de ventas. {espera}

> Se usa cuando el cliente toca "Hablar con vendedor" en el saludo (o en "Cliente que vuelve"), o escribe que quiere hablar con alguien antes de empezar.

## Pase porque no entiende
Disculpá, {nombre}, te paso con una persona del equipo para seguir. {espera}

## Espera en horario
En breve te escribe.

## Espera fuera de horario
Ahora estamos fuera de horario (atendemos de lunes a viernes de {horario}): te escribimos el próximo día hábil a primera hora.

## No entendí un texto
Perdón, no pude entenderlo. ¿Me lo escribís?

## No entendí una opción
Perdón, no te entendí. Elegí una de las opciones 👇
