/**
 * Plantillas de correo (D-118). Colores tomados del logo de la ganadería: café #5A3E2B y dorado #B8975A.
 * HTML sencillo con tablas y estilos en línea para que se vea bien en Gmail, Outlook y el celular.
 */
const CAFE = '#5A3E2B';
const DORADO = '#B8975A';
const CREMA = '#F7F2EA';

export const NOMBRE_ROL: Record<string, string> = {
  propietario: 'Propietario', copropietario: 'Copropietario', gerente: 'Gerente', administrador: 'Administrador',
  veterinario: 'Veterinario', operario: 'Operario', invitado: 'Invitado (solo consulta)',
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function marco(titulo: string, cuerpo: string, pie: string): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:${CREMA};font-family:Arial,Helvetica,sans-serif;color:#2B2118">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${CREMA};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #E6DCCB">
<tr><td style="background:${CAFE};padding:22px 28px;border-bottom:4px solid ${DORADO}">
<div style="color:${DORADO};font-size:13px;letter-spacing:1.5px;text-transform:uppercase;font-weight:bold">Aplicación Ganadera</div>
<div style="color:#ffffff;font-size:22px;font-weight:bold;margin-top:6px">${esc(titulo)}</div></td></tr>
<tr><td style="padding:26px 28px;font-size:16px;line-height:1.55">${cuerpo}</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#8A7B6A;border-top:1px solid #EFE7DA">${pie}</td></tr>
</table></td></tr></table></body></html>`;
}

function boton(texto: string, enlace: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0"><tr><td style="border-radius:10px;background:${DORADO}">
<a href="${esc(enlace)}" style="display:inline-block;padding:14px 28px;font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:10px">${esc(texto)}</a></td></tr></table>`;
}

export interface DatosInvitacion {
  invitador: string; cuenta: string; fincas: { nombre: string; rol: string }[]; enlace: string; expiraEn: Date;
}

export function correoInvitacion(d: DatosInvitacion): { asunto: string; texto: string; html: string } {
  const vence = d.expiraEn.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric' });
  const lista = d.fincas.map((f) => `${f.nombre} (${NOMBRE_ROL[f.rol] ?? f.rol})`);
  const asunto = `${d.invitador} te invita a ${d.cuenta}`;
  const texto = `¡Bienvenido!\n\n${d.invitador} te invitó a trabajar con ${d.cuenta} en la Aplicación Ganadera.\n`
    + `Tendrás acceso a: ${lista.join(', ')}.\n\nCrea tu cuenta con este enlace (vigente hasta el ${vence}):\n${d.enlace}\n\n`
    + 'Usa este mismo correo al registrarte. Si no esperabas esta invitación, ignora este mensaje.';
  const html = marco('¡Te damos la bienvenida!', `
<p style="margin:0 0 14px"><strong>${esc(d.invitador)}</strong> te invitó a trabajar con <strong style="color:${CAFE}">${esc(d.cuenta)}</strong> en la Aplicación Ganadera.</p>
<p style="margin:0 0 8px">Tendrás acceso a:</p>
<ul style="margin:0 0 6px;padding-left:20px">${lista.map((l) => `<li style="margin:4px 0">${esc(l)}</li>`).join('')}</ul>
${boton('Crear mi cuenta', d.enlace)}
<p style="margin:0;font-size:14px;color:#6B5D4F">Regístrate con <strong>este mismo correo</strong>. Al terminar quedas activo de una vez y ves las fincas en la app.</p>`,
  `La invitación vence el ${esc(vence)}. Si el botón no funciona, copia este enlace en el navegador:<br><span style="word-break:break-all;color:${CAFE}">${esc(d.enlace)}</span><br><br>Si no esperabas esta invitación, ignora este mensaje.`);
  return { asunto, texto, html };
}

export function correoInvitacionAceptada(d: { invitador: string; invitado: string; email: string; cuenta: string; enlace: string }): { asunto: string; texto: string; html: string } {
  const asunto = `${d.invitado} ya es usuario activo de ${d.cuenta}`;
  const texto = `Hola ${d.invitador}:\n\n${d.invitado} (${d.email}) aceptó tu invitación y ya es usuario activo de ${d.cuenta}.\nPuedes revisar sus permisos en la app: ${d.enlace}`;
  const html = marco('Invitación aceptada', `
<p style="margin:0 0 14px">Hola ${esc(d.invitador)}:</p>
<p style="margin:0 0 14px"><strong>${esc(d.invitado)}</strong> (${esc(d.email)}) aceptó tu invitación y ya es <strong style="color:${CAFE}">usuario activo</strong> de ${esc(d.cuenta)}.</p>
${boton('Ver personal y permisos', d.enlace)}`, 'Mensaje automático de la Aplicación Ganadera.');
  return { asunto, texto, html };
}
