import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CorreoBrevo } from '../src/comun/correo';
import { api, crearEntorno, crearFinca, registrar, tokenDeCorreo, type Entorno, type Usuario } from './helpers';

describe('invitación por correo con bienvenida y activación automática', () => {
  let e: Entorno;
  let dueno: Usuario;
  let f1: string;
  beforeAll(async () => {
    e = await crearEntorno();
    dueno = await registrar(e, 'Juan Dueño');
    f1 = await crearFinca(e, dueno, 'INV1');
  });
  afterAll(async () => { await e.cerrar(); });

  it('el correo de invitación lleva bienvenida, la finca, el rol y el botón para crear la cuenta', async () => {
    const email = `nuevo_${Date.now()}@prueba.co`;
    const r = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email, asignaciones: [{ fincaId: f1, rol: 'operario' }] });
    expect(r.status).toBe(201);
    const m = e.correo.enviados.find((x) => x.para === email)!;
    expect(m.asunto).toContain('Juan Dueño te invita');
    expect(m.html).toContain('#5A3E2B');
    expect(m.html).toContain('#B8975A');
    expect(m.html).toContain('Finca INV1 (Operario)');
    expect(m.html).toContain('Crear mi cuenta');
    expect(m.html).toContain('/invitacion?token=');
    expect(m.texto).toContain('/invitacion?token=');

    // La pantalla de bienvenida consulta la invitación sin sesión
    const token = tokenDeCorreo(e, email, 'invitacion');
    const c = await api(e, 'POST', '/invitaciones/consultar', undefined, { token });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ email, invitador: 'Juan Dueño', usuarioExiste: false, fincas: [{ nombre: 'Finca INV1', rol: 'operario' }] });
    expect((await api(e, 'POST', '/invitaciones/consultar', undefined, { token: 'x'.repeat(40) })).status).toBe(400);

    // Se registra con ese correo (sin cuenta propia), acepta y queda activo; a quien invitó le llega el aviso
    const reg = await api(e, 'POST', '/auth/registro', undefined, { email, nombre: 'Pedro Nuevo', contrasena: 'contrasena-segura-1', crearCuenta: false });
    expect(reg.status).toBe(201);
    const ac = await api(e, 'POST', '/invitaciones/aceptar', reg.body.accessToken, { token });
    expect(ac.status).toBe(200);
    const me = await api(e, 'GET', '/me', reg.body.accessToken);
    expect(me.body.fincas.map((f: { id: string }) => f.id)).toEqual([f1]);
    const aviso = e.correo.enviados.find((x) => x.para === dueno.email && x.asunto.includes('ya es usuario activo'));
    expect(aviso?.html).toContain('Pedro Nuevo');
    expect(aviso?.texto).toContain(`/fincas/${f1}/personal`);

    // Ya usada: la consulta la rechaza
    expect((await api(e, 'POST', '/invitaciones/consultar', undefined, { token })).status).toBe(400);
  });

  it('Brevo recibe remitente, destinatario, asunto, texto y HTML; un fallo no rompe la operación', async () => {
    const llamadas: { url: string; init: RequestInit }[] = [];
    const errores: string[] = [];
    const ok = new CorreoBrevo('clave-de-prueba-123', { email: 'finca@ejemplo.com', nombre: 'Hacienda' }, (m) => errores.push(m),
      (async (url: string, init: RequestInit) => { llamadas.push({ url, init }); return new Response('{}', { status: 201 }); }) as typeof fetch);
    await ok.enviar({ para: 'a@b.co', asunto: 'Hola', texto: 'texto', html: '<b>hola</b>' });
    expect(llamadas[0]!.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((llamadas[0]!.init.headers as Record<string, string>)['api-key']).toBe('clave-de-prueba-123');
    expect(JSON.parse(String(llamadas[0]!.init.body))).toMatchObject({ sender: { email: 'finca@ejemplo.com', nombre: 'Hacienda' }, to: [{ email: 'a@b.co' }], subject: 'Hola', textContent: 'texto', htmlContent: '<b>hola</b>' });
    expect(errores).toEqual([]);

    const malo = new CorreoBrevo('clave-de-prueba-123', { email: 'finca@ejemplo.com', nombre: 'Hacienda' }, (m) => errores.push(m),
      (async () => new Response('{"message":"unauthorized"}', { status: 401 })) as unknown as typeof fetch);
    await expect(malo.enviar({ para: 'a@b.co', asunto: 'Hola', texto: 'texto' })).resolves.toBeUndefined();
    expect(errores[0]).toContain('401');
  });
});
