/** Pruebas de aceptación de permisos (§26: 1, 2, 3, 4, 14, 17) contra la API real y PostgreSQL. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, ajeno: Usuario;
let finca1: string, finca2: string, fincaAjena: string;

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño');
  ajeno = await registrar(e, 'Otro ganadero');
  finca1 = await crearFinca(e, dueno, 'F1');
  finca2 = await crearFinca(e, dueno, 'F2');
  fincaAjena = await crearFinca(e, ajeno, 'X1');
});
afterAll(async () => e?.cerrar());

describe('Aceptación 1: un usuario sin autorización no consulta datos de otra finca', () => {
  it('lectura, edición, personal y auditoría de una finca ajena responden 404 (no revela existencia)', async () => {
    expect((await api(e, 'GET', `/fincas/${fincaAjena}`, dueno.token)).status).toBe(404);
    expect((await api(e, 'PATCH', `/fincas/${fincaAjena}`, dueno.token, { version: 1, nombre: 'Hack' })).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${fincaAjena}/personal`, dueno.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${fincaAjena}/auditoria`, dueno.token)).status).toBe(404);
    expect((await api(e, 'GET', `/cuentas/${ajeno.cuentaId}/empresas`, dueno.token)).status).toBe(404);
    expect((await api(e, 'POST', `/cuentas/${ajeno.cuentaId}/fincas`, dueno.token, { empresaId: ajeno.empresaId, nombre: 'X', codigo: 'X9' })).status).toBe(404);
  });
  it('no se puede crear una finca en una empresa de otra cuenta', async () => {
    const r = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/fincas`, dueno.token, { empresaId: ajeno.empresaId, nombre: 'X', codigo: 'X8' });
    expect(r.status).toBe(404);
  });
  it('sin token responde 401', async () => {
    expect((await api(e, 'GET', `/fincas/${finca1}`)).status).toBe(401);
    expect((await api(e, 'GET', '/me', 'token-falso')).status).toBe(401);
  });
  it('/me solo lista fincas autorizadas', async () => {
    const me = await api(e, 'GET', '/me', dueno.token);
    expect(me.body.fincas.map((f: { id: string }) => f.id).sort()).toEqual([finca1, finca2].sort());
  });
});

describe('Aceptación 2 y 3: veterinario, operario y combinaciones de roles', () => {
  let vet: Usuario, multi: Usuario;
  beforeAll(async () => {
    vet = await incorporar(e, dueno, [{ fincaId: finca1, rol: 'veterinario' }], 'Veterinaria');
    multi = await incorporar(e, dueno, [{ fincaId: finca1, rol: 'operario' }, { fincaId: finca1, rol: 'invitado' }], 'Operario');
  });
  it('veterinario y operario no reciben permisos financieros', async () => {
    for (const u of [vet, multi]) {
      const me = await api(e, 'GET', '/me', u.token);
      const permisos: string[] = me.body.fincas[0].permisos;
      expect(permisos.some((p) => /^(finanzas|compras_ventas|inventario_costos|informes_financieros):/.test(p))).toBe(false);
      expect(permisos).toContain('pesajes:editar');
    }
  });
  it('no pueden consultar auditoría, personal ni editar la finca', async () => {
    for (const u of [vet, multi]) {
      expect((await api(e, 'GET', `/fincas/${finca1}/auditoria`, u.token)).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${finca1}/personal`, u.token)).status).toBe(403);
      expect((await api(e, 'PATCH', `/fincas/${finca1}`, u.token, { version: 1, nombre: 'X' })).status).toBe(403);
      expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/empresas`, u.token, { nombre: 'X' })).status).toBe(403);
    }
  });
  it('operario + invitado no pueden asignarse roles ni invitar', async () => {
    expect((await api(e, 'POST', `/fincas/${finca1}/roles`, multi.token, { usuarioId: multi.usuarioId, rol: 'administrador' })).status).toBe(403);
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, multi.token, { email: 'x@y.co', asignaciones: [{ fincaId: finca1, rol: 'operario' }] })).status).toBe(403);
  });
  it('un administrador no puede conceder roles superiores (sin escalamiento)', async () => {
    const admin = await incorporar(e, dueno, [{ fincaId: finca2, rol: 'administrador' }], 'Admin');
    const r = await api(e, 'POST', `/fincas/${finca2}/roles`, admin.token, { usuarioId: admin.usuarioId, rol: 'gerente' });
    expect(r.status).toBe(403);
    const r2 = await api(e, 'POST', `/fincas/${finca2}/roles`, admin.token, { usuarioId: admin.usuarioId, rol: 'propietario' });
    expect(r2.status).toBe(403);
  });
});

describe('Aceptación 4: permisos correctos en cada finca', () => {
  it('gerente en F1 y operario en F2: edita F1, no F2; no ve la finca ajena', async () => {
    const p = await incorporar(e, dueno, [{ fincaId: finca1, rol: 'gerente' }, { fincaId: finca2, rol: 'operario' }], 'Mixto');
    const f1 = await api(e, 'GET', `/fincas/${finca1}`, p.token);
    expect((await api(e, 'PATCH', `/fincas/${finca1}`, p.token, { version: f1.body.version, observaciones: 'ok' })).status).toBe(200);
    const f2 = await api(e, 'GET', `/fincas/${finca2}`, p.token);
    expect(f2.status).toBe(200);
    expect((await api(e, 'PATCH', `/fincas/${finca2}`, p.token, { version: f2.body.version, observaciones: 'no' })).status).toBe(403);
    expect((await api(e, 'GET', `/fincas/${fincaAjena}`, p.token)).status).toBe(404);
    const me = await api(e, 'GET', '/me', p.token);
    const porFinca = Object.fromEntries(me.body.fincas.map((f: { id: string; permisos: string[] }) => [f.id, f.permisos]));
    expect(porFinca[finca1]).toContain('finanzas:leer');
    expect(porFinca[finca2]).not.toContain('finanzas:leer');
  });
});

describe('Aceptación 14: revocar permisos impide acceso posterior', () => {
  it('revocar el rol quita el acceso de inmediato, con el mismo token', async () => {
    const p = await incorporar(e, dueno, [{ fincaId: finca2, rol: 'operario' }], 'Temporal');
    expect((await api(e, 'GET', `/fincas/${finca2}`, p.token)).status).toBe(200);
    const personal = await api(e, 'GET', `/fincas/${finca2}/personal`, dueno.token);
    const asignacion = personal.body.miembros.find((m: { usuarioId: string }) => m.usuarioId === p.usuarioId).asignaciones[0].id;
    expect((await api(e, 'POST', `/asignaciones/${asignacion}/revocar`, dueno.token, { motivo: 'Fin de contrato' })).status).toBe(204);
    expect((await api(e, 'GET', `/fincas/${finca2}`, p.token)).status).toBe(404);
  });
  it('bloquear a la persona quita el acceso; desbloquear lo devuelve; se conserva la historia', async () => {
    const p = await incorporar(e, dueno, [{ fincaId: finca1, rol: 'administrador' }], 'Bloqueable');
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/miembros/${p.usuarioId}/bloquear`, dueno.token, {})).status).toBe(204);
    expect((await api(e, 'GET', `/fincas/${finca1}`, p.token)).status).toBe(404);
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/miembros/${p.usuarioId}/desbloquear`, dueno.token, {})).status).toBe(204);
    expect((await api(e, 'GET', `/fincas/${finca1}`, p.token)).status).toBe(200);
  });
  it('el titular principal no puede ser bloqueado ni perder la propiedad', async () => {
    const admin = await incorporar(e, dueno, [{ fincaId: finca1, rol: 'propietario' }], 'Copropietario');
    expect((await api(e, 'POST', `/cuentas/${dueno.cuentaId}/miembros/${dueno.usuarioId}/bloquear`, admin.token, {})).status).toBe(409);
    const personal = await api(e, 'GET', `/fincas/${finca1}/personal`, admin.token);
    const asig = personal.body.miembros.find((m: { usuarioId: string }) => m.usuarioId === dueno.usuarioId).asignaciones.find((a: { rol: string }) => a.rol === 'propietario').id;
    expect((await api(e, 'POST', `/asignaciones/${asig}/revocar`, admin.token, {})).status).toBe(409);
  });
});

describe('Aceptación 17 y auditoría', () => {
  it('los cambios quedan auditados con valores anteriores y nuevos', async () => {
    const f = await api(e, 'GET', `/fincas/${finca2}`, dueno.token);
    await api(e, 'PATCH', `/fincas/${finca2}`, dueno.token, { version: f.body.version, areaHa: 300 });
    const aud = await api(e, 'GET', `/fincas/${finca2}/auditoria`, dueno.token);
    const edicion = aud.body.find((a: { accion: string }) => a.accion === 'editar_finca');
    expect(Number(edicion.valoresAnteriores.area_ha)).toBe(120.5);
    expect(Number(edicion.valoresNuevos.area_ha)).toBe(300);
  });
  it('el usuario de la aplicación no puede modificar ni borrar la auditoría', async () => {
    await expect(e.db.query(`UPDATE auditoria SET accion = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(e.db.query('DELETE FROM auditoria')).rejects.toThrow(/permission denied/);
  });
  it('ni siquiera el dueño del esquema puede alterarla (disparador)', async () => {
    await expect(e.admin.query(`UPDATE auditoria SET accion = 'x'`)).rejects.toThrow(/solo inserción/);
  });
  it('no se guardan secretos en la auditoría', async () => {
    const { rows } = await e.admin.query(`SELECT valores_nuevos::text AS t FROM auditoria`);
    expect(rows.some((r) => /hash_|contrasena|argon2/.test(r.t))).toBe(false);
  });
});

describe('Fincas: archivar y concurrencia', () => {
  it('solo el propietario archiva; una finca archivada no se edita ni se borra', async () => {
    const f3 = await crearFinca(e, dueno, 'F3');
    const ger = await incorporar(e, dueno, [{ fincaId: f3, rol: 'gerente' }], 'Gerente F3');
    expect((await api(e, 'POST', `/fincas/${f3}/archivar`, ger.token, { motivo: 'Venta de la finca' })).status).toBe(403);
    const ar = await api(e, 'POST', `/fincas/${f3}/archivar`, dueno.token, { motivo: 'Venta de la finca' });
    expect(ar.status).toBe(200);
    expect(ar.body.archivada).toBe(true);
    expect((await api(e, 'PATCH', `/fincas/${f3}`, dueno.token, { version: ar.body.version, nombre: 'X' })).status).toBe(409);
    expect((await api(e, 'GET', `/fincas/${f3}`, dueno.token)).status).toBe(200);
    await expect(e.admin.query('DELETE FROM finca WHERE id = $1', [f3])).rejects.toThrow(/archivado/);
  });
  it('dos ediciones con la misma versión: la segunda recibe conflicto, no sobrescribe', async () => {
    const f = await api(e, 'GET', `/fincas/${finca1}`, dueno.token);
    expect((await api(e, 'PATCH', `/fincas/${finca1}`, dueno.token, { version: f.body.version, telefono: '3001112233' })).status).toBe(200);
    const r = await api(e, 'PATCH', `/fincas/${finca1}`, dueno.token, { version: f.body.version, telefono: '3009999999' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('conflicto_version');
    expect(r.body.detalles.actual.telefono).toBe('3001112233');
  });
  it('código de finca duplicado en la cuenta es rechazado', async () => {
    const r = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/fincas`, dueno.token, { empresaId: dueno.empresaId, nombre: 'Otra', codigo: 'F1' });
    expect(r.status).toBe(409);
  });
});
