/** Autenticación, cupos del plan (§5.2, aceptación 20) y sincronización idempotente (aceptación 10, 12). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, tokenDeCorreo, type Entorno, type Usuario } from './helpers';

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => e?.cerrar());

describe('Autenticación', () => {
  it('registro crea cuenta, propietario individual (empresa tipo persona) y no expone la contraseña', async () => {
    const u = await registrar(e, 'Ana');
    const emp = await api(e, 'GET', `/cuentas/${u.cuentaId}/empresas`, u.token);
    expect(emp.body[0].tipo).toBe('persona');
    const { rows } = await e.admin.query('SELECT hash_contrasena FROM usuario WHERE id = $1', [u.usuarioId]);
    expect(rows[0].hash_contrasena).toMatch(/^\$argon2id\$/);
  });
  it('rechaza contraseñas cortas y correos duplicados', async () => {
    expect((await api(e, 'POST', '/auth/registro', undefined, { email: 'c@c.co', nombre: 'C', contrasena: 'corta' })).status).toBe(422);
    const u = await registrar(e);
    expect((await api(e, 'POST', '/auth/registro', undefined, { email: u.email.toUpperCase(), nombre: 'C', contrasena: 'contrasena-segura-1' })).status).toBe(409);
  });
  it('bloqueo temporal tras 5 intentos fallidos', async () => {
    const u = await registrar(e);
    for (let i = 0; i < 5; i++) expect((await api(e, 'POST', '/auth/login', undefined, { email: u.email, contrasena: 'mala-mala-mala' })).status).toBe(401);
    const r = await api(e, 'POST', '/auth/login', undefined, { email: u.email, contrasena: 'contrasena-segura-1' });
    expect(r.status).toBe(429);
  });
  it('refresh rotativo: el token anterior no sirve y reutilizarlo revoca toda la sesión', async () => {
    const u = await registrar(e);
    const r1 = await api(e, 'POST', '/auth/refresh', undefined, { refreshToken: u.refresh });
    expect(r1.status).toBe(200);
    expect((await api(e, 'POST', '/auth/refresh', undefined, { refreshToken: u.refresh })).status).toBe(401);
    // Tras la reutilización, incluso el refresh nuevo queda revocado.
    expect((await api(e, 'POST', '/auth/refresh', undefined, { refreshToken: r1.body.refreshToken })).status).toBe(401);
    expect((await api(e, 'GET', '/me', r1.body.accessToken)).status).toBe(401);
  });
  it('cerrar sesión invalida el token de acceso de inmediato', async () => {
    const u = await registrar(e);
    expect((await api(e, 'POST', '/auth/logout', u.token)).status).toBe(204);
    expect((await api(e, 'GET', '/me', u.token)).status).toBe(401);
  });
  it('recuperación: enlace de un solo uso, cierra sesiones y no revela si el correo existe', async () => {
    const u = await registrar(e);
    expect((await api(e, 'POST', '/auth/recuperar', undefined, { email: 'noexiste@x.co' })).status).toBe(202);
    expect((await api(e, 'POST', '/auth/recuperar', undefined, { email: u.email })).status).toBe(202);
    const token = tokenDeCorreo(e, u.email, 'restablecer');
    expect((await api(e, 'POST', '/auth/restablecer', undefined, { token, nuevaContrasena: 'nueva-contrasena-2' })).status).toBe(204);
    expect((await api(e, 'POST', '/auth/restablecer', undefined, { token, nuevaContrasena: 'otra-contrasena-3' })).status).toBe(400);
    expect((await api(e, 'GET', '/me', u.token)).status).toBe(401);
    expect((await api(e, 'POST', '/auth/login', undefined, { email: u.email, contrasena: 'nueva-contrasena-2' })).status).toBe(200);
  });
  it('un enlace de recuperación vencido es rechazado', async () => {
    const u = await registrar(e);
    await api(e, 'POST', '/auth/recuperar', undefined, { email: u.email });
    const token = tokenDeCorreo(e, u.email, 'restablecer');
    await e.admin.query(`UPDATE token_recuperacion SET expira_en = now() - interval '1 minute' WHERE usuario_id = $1`, [u.usuarioId]);
    expect((await api(e, 'POST', '/auth/restablecer', undefined, { token, nuevaContrasena: 'nueva-contrasena-2' })).status).toBe(400);
  });
});

describe('Cupos del plan gratuito (aceptación 20)', () => {
  let dueno: Usuario, finca: string;
  beforeAll(async () => {
    dueno = await registrar(e, 'Dueño cupos');
    finca = await crearFinca(e, dueno, 'C1');
  });
  it('solo 1 veterinario: el segundo (aunque sea invitación pendiente) es rechazado', async () => {
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: 'vet1@x.co', asignaciones: [{ fincaId: finca, rol: 'veterinario' }] })).status).toBe(201);
    const r = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: 'vet2@x.co', asignaciones: [{ fincaId: finca, rol: 'veterinario' }] });
    expect(r.status).toBe(409);
    expect(r.body.detalles.motivo).toBe('limite_rol:veterinario');
  });
  it('revocar la invitación libera el cupo', async () => {
    const personal = await api(e, 'GET', `/fincas/${finca}/personal`, dueno.token);
    const inv = personal.body.invitacionesPendientes.find((i: { email: string }) => i.email === 'vet1@x.co');
    expect((await api(e, 'POST', `/invitaciones/${inv.id}/revocar`, dueno.token)).status).toBe(204);
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: 'vet2@x.co', asignaciones: [{ fincaId: finca, rol: 'veterinario' }] })).status).toBe(201);
  });
  it('un usuario bloqueado sigue ocupando cupo; revocado lo libera y conserva la historia', async () => {
    const g1 = await incorporar(e, dueno, [{ fincaId: finca, rol: 'gerente' }], 'G1');
    await incorporar(e, dueno, [{ fincaId: finca, rol: 'gerente' }], 'G2');
    await api(e, 'POST', `/cuentas/${dueno.cuentaId}/miembros/${g1.usuarioId}/bloquear`, dueno.token, {});
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: 'g3@x.co', asignaciones: [{ fincaId: finca, rol: 'gerente' }] })).status).toBe(409);
    await api(e, 'POST', `/cuentas/${dueno.cuentaId}/miembros/${g1.usuarioId}/revocar`, dueno.token, { motivo: 'Retiro' });
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: 'g3@x.co', asignaciones: [{ fincaId: finca, rol: 'gerente' }] })).status).toBe(201);
    const { rows } = await e.admin.query('SELECT count(*)::int AS n FROM asignacion_rol WHERE usuario_id = $1', [g1.usuarioId]);
    expect(rows[0].n).toBe(1); // historia conservada (revocada, no borrada)
  });
  it('una persona con acceso a varias fincas cuenta una sola vez', async () => {
    const f2 = await crearFinca(e, dueno, 'C2');
    const op = await incorporar(e, dueno, [{ fincaId: finca, rol: 'operario' }], 'Op');
    const antes = (await api(e, 'GET', `/cuentas/${dueno.cuentaId}/cupos`, dueno.token)).body;
    expect((await api(e, 'POST', `/fincas/${f2}/roles`, dueno.token, { usuarioId: op.usuarioId, rol: 'operario' })).status).toBe(201);
    const despues = (await api(e, 'GET', `/cuentas/${dueno.cuentaId}/cupos`, dueno.token)).body;
    expect(despues.usoTotal).toBe(antes.usoTotal);
    expect(despues.porRol.operario.uso).toBe(antes.porRol.operario.uso);
  });
  it('los límites se leen de la base de datos (configurables sin cambiar código)', async () => {
    await e.admin.query(`UPDATE limite_plan SET maximo = 7 WHERE plan_codigo = 'gratuito' AND recurso = 'rol:operario'`);
    const c = await api(e, 'GET', `/cuentas/${dueno.cuentaId}/cupos`, dueno.token);
    expect(c.body.porRol.operario.maximo).toBe(7);
    await e.admin.query(`UPDATE limite_plan SET maximo = 6 WHERE plan_codigo = 'gratuito' AND recurso = 'rol:operario'`);
  });
});

describe('Sincronización (aceptación 10 y 12)', () => {
  let dueno: Usuario, finca: string;
  const op = (fincaId: string, texto = 'Cerca del potrero 3 dañada') => ({
    operationId: uuidv7(), tipo: 'observacion.registrar', fincaId,
    ocurridoEn: '2026-12-10T07:30:00-05:00', registradoEn: '2026-12-10T07:31:00-05:00', payload: { id: uuidv7(), texto },
  });
  beforeAll(async () => {
    dueno = await registrar(e, 'Dueño sync');
    finca = await crearFinca(e, dueno, 'S1');
  });
  it('reintentar la misma operación no duplica el registro', async () => {
    const o = op(finca);
    const r1 = await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] });
    const r2 = await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] });
    expect(r1.body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: false });
    expect(r2.body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: true, entidadId: o.payload.id });
    const obs = await api(e, 'GET', `/fincas/${finca}/observaciones`, dueno.token);
    expect(obs.body.filter((x: { id: string }) => x.id === o.payload.id)).toHaveLength(1);
  });
  it('envíos simultáneos de la misma operación se aplican una sola vez', async () => {
    const o = op(finca, 'simultánea');
    const rs = await Promise.all(Array.from({ length: 5 }, () => api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] })));
    expect(rs.every((r) => r.status === 200 && r.body.resultados[0].estado === 'aplicada')).toBe(true);
    expect(rs.filter((r) => r.body.resultados[0].repetida === false)).toHaveLength(1);
    const { rows } = await e.admin.query('SELECT count(*)::int AS n FROM observacion WHERE operation_id = $1', [o.operationId]);
    expect(rows[0].n).toBe(1);
  });
  it('conserva las tres fechas: real, de registro y de sincronización', async () => {
    const o = op(finca, 'fechas');
    await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] });
    const obs = (await api(e, 'GET', `/fincas/${finca}/observaciones`, dueno.token)).body.find((x: { id: string }) => x.id === o.payload.id);
    expect(obs.ocurridoEn).toBe('2026-12-10T12:30:00.000Z');
    expect(obs.registradoEn).toBe('2026-12-10T12:31:00.000Z');
    expect(new Date(obs.sincronizadoEn).getTime()).toBeGreaterThan(new Date(obs.registradoEn).getTime());
  });
  it('una operación rechazada no impide las siguientes y su rechazo es estable', async () => {
    const ajeno = await registrar(e, 'Ajeno');
    const mala = op(finca, 'sin permiso');
    const buena = op(await crearFinca(e, ajeno, 'A1'), 'mía');
    const r = await api(e, 'POST', '/sync/push', ajeno.token, { operaciones: [mala, buena] });
    expect(r.body.resultados.map((x: { estado: string }) => x.estado)).toEqual(['rechazada', 'aplicada']);
    const r2 = await api(e, 'POST', '/sync/push', ajeno.token, { operaciones: [mala] });
    expect(r2.body.resultados[0]).toMatchObject({ estado: 'rechazada', repetida: true });
  });
  it('otro usuario no puede reutilizar un operation_id ajeno para ver su resultado', async () => {
    const o = op(finca, 'privada');
    await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] });
    const otro = await registrar(e);
    const r = await api(e, 'POST', '/sync/push', otro.token, { operaciones: [o] });
    expect(r.body.resultados[0]).toMatchObject({ estado: 'rechazada', codigo: 'operation_id_en_uso' });
    expect(r.body.resultados[0].entidadId).toBeUndefined();
  });
});
