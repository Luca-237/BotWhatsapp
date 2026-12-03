// Avisos de ejemplo con la misma forma que manda la Cloud API de WhatsApp.
// Los números y los ids son inventados.
export const NUMERO_BOT = '100000000000001';     // phone_number_id del número del bot
export const CLIENTE = '5493534000001';          // número del cliente como lo manda WhatsApp

const aviso = (value, field = 'messages') => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA-1', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '5493534000000', phone_number_id: NUMERO_BOT }, ...value } }] }],
});

const contacto = { contacts: [{ wa_id: CLIENTE, profile: { name: 'Martina' } }] };

export const texto = (id = 'wamid.T1', cuerpo = 'Hola, quiero info de productos personalizados', ts = '1794580000') => aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id, timestamp: ts, type: 'text', text: { body: cuerpo } }],
});

export const boton = aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id: 'wamid.B1', timestamp: '1794580100', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'para_empresa', title: 'Para mi empresa' } } }],
});

export const lista = aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id: 'wamid.L1', timestamp: '1794580200', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'regalo_empleados', title: 'Regalo a empleados', description: '' } } }],
});

export const imagen = aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id: 'wamid.I1', timestamp: '1794580300', type: 'image', image: { id: 'MEDIA-1', mime_type: 'image/png', sha256: 'x', caption: 'Logo de la empresa' } }],
});

export const documento = aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id: 'wamid.D1', timestamp: '1794580400', type: 'document', document: { id: 'MEDIA-2', mime_type: 'application/pdf', filename: 'logo.pdf' } }],
});

export const audio = aviso({
  ...contacto,
  messages: [{ from: CLIENTE, id: 'wamid.A1', timestamp: '1794580500', type: 'audio', audio: { id: 'MEDIA-3', mime_type: 'audio/ogg; codecs=opus', voice: true } }],
});

export const estados = aviso({
  statuses: [
    { id: 'wamid.S1', status: 'delivered', timestamp: '1794580600', recipient_id: CLIENTE },
    { id: 'wamid.S2', status: 'failed', timestamp: '1794580700', recipient_id: CLIENTE, errors: [{ code: 131047, title: 'Re-engagement message' }] },
  ],
});

export const otroCampo = aviso({ ban_info: {} }, 'account_update');

export const otroNumero = {
  ...texto('wamid.X1'),
  entry: [{ id: 'WABA-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '999' }, messages: [{ from: CLIENTE, id: 'wamid.X1', timestamp: '1794580000', type: 'text', text: { body: 'hola' } }] } }] }],
};
