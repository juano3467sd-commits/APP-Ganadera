/** Fase 5 · Conflictos sin conexión (§19.1; aceptación 10 y 11): se combinan, se revisan o se rechazan; nunca se sobrescriben en silencio. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, operario: Usuario, vet: Usuario;
let f1: string, animal: string;
const ficha = async () => (await e.admin.query('SELECT * FROM animal WHERE id = $1', [animal])).rows[0];
const op = (tipo: string, payload: Record<string, unknown>, operationId = uuidv7()) => ({ operationId, tipo, fincaId: f1, ocurridoEn: '2026-12-10T08:00:00-05:00', registradoEn: '2026-12-10T08:00:05-05:00', payload });
const push = async (u: Usuario, ...ops: ReturnType<typeof op>[]) => (await api(e, 'POST', '/sync/push', u.token, { dispositivo: 'celular de prueba', operaciones: ops })).body.resultados as any[];
const revisiones = async (u: Usuario, estado = 'pendientes') => (await api(e, 'GET', `/fincas/${f1}/sync/revisiones?estado=${estado}`, u.token)).body as any[];
const resolver = (u: Usuario, id: string, decision: string, motivo = 'Revisado con el equipo') => api(e, 'POST', `/sync/revisiones/${id}/resolver`, u.token, { decision, motivo });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña conflictos');
  f1 = await crearFinca(e, dueno, 'CF1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Admin Campo');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario Campo');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  animal = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9601', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
});
afterAll(async () => e?.cerrar());

describe('Conflictos de cambios sin conexión', () => {
  let enRevision: string;

  it('datos descriptivos: se combinan si otra persona cambió otros campos', async () => {
    const v1 = (await ficha()).version;
    expect((await api(e, 'PATCH', `/animales/${animal}`, dueno.token, { version: v1, cruce: 'Brahman x Gyr' })).status).toBe(200); // en línea, mientras tanto
    const [r] = await push(admin, op('animal.editar', { animalId: animal, versionBase: v1, base: { nombre: null }, cambios: { nombre: 'Lola' } }));
    expect(r).toMatchObject({ estado: 'aplicada', repetida: false });
    expect(r.advertencias[0]).toMatch(/se aplicaron solo sus cambios/);
    const a = await ficha();
    expect(a).toMatchObject({ nombre: 'Lola', cruce: 'Brahman x Gyr' });
  });

  it('mismo campo cambiado por dos personas: queda en revisión y no se sobrescribe (aceptación 11)', async () => {
    const antes = await ficha();
    const o = op('animal.editar', { animalId: animal, versionBase: antes.version - 2, base: { nombre: null }, cambios: { nombre: 'Lula' } });
    const [r] = await push(admin, o);
    expect(r).toMatchObject({ estado: 'en_revision', codigo: 'conflicto' });
    expect((await ficha())).toMatchObject({ nombre: 'Lola', version: antes.version });
    const [otra] = await push(admin, o); // reintento: mismo resultado, sin efectos
    expect(otra).toMatchObject({ estado: 'en_revision', repetida: true });
    enRevision = o.operationId;
    const lista = await revisiones(dueno);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ operationId: o.operationId, autor: 'Admin Campo', ide: '9601', puedeAplicar: true, campos: [{ campo: 'nombre', nombre: 'Nombre', base: null, actual: 'Lola', propuesto: 'Lula' }] });
    expect(await revisiones(vet)).toEqual([]);
  });

  it('la revisión decide con autoridad y motivo, una sola vez, y queda en la auditoría', async () => {
    expect((await resolver(vet, enRevision, 'aplicar')).status).toBe(403);
    expect((await resolver(dueno, enRevision, 'aplicar', 'x')).status).toBe(422);
    const r = await resolver(dueno, enRevision, 'aplicar', 'El nombre correcto es Lula');
    expect(r.status).toBe(200);
    expect((await ficha()).nombre).toBe('Lula');
    expect((await resolver(dueno, enRevision, 'descartar')).status).toBe(409);
    expect(await revisiones(dueno)).toEqual([]);
    expect((await revisiones(dueno, 'resueltas'))[0].resolucion).toMatchObject({ decision: 'aplicar', por: 'Dueña conflictos' });
    const aud = (await api(e, 'GET', `/fincas/${f1}/auditoria?accion=aplicar_conflicto`, dueno.token)).body[0];
    expect(aud).toMatchObject({ usuario: 'Dueña conflictos', solicitante: 'Admin Campo', aprobador: 'Dueña conflictos', motivo: 'El nombre correcto es Lula' });
    const est = (await api(e, 'POST', '/sync/estado', admin.token, { operationIds: [enRevision] })).body;
    expect(est).toEqual([{ operationId: enRevision, estado: 'en_revision', resolucion: { decision: 'aplicar', motivo: 'El nombre correcto es Lula' } }]);
    expect((await api(e, 'POST', '/sync/estado', dueno.token, { operationIds: [enRevision] })).body).toEqual([]); // solo el autor
  });

  it('identidad: si la ficha cambió, siempre a revisión; el administrador no la aprueba pero puede descartar la suya', async () => {
    const a = await ficha();
    const o = op('animal.identidad', { animalId: animal, versionBase: a.version - 1, base: { fechaNacimiento: null }, cambios: { fechaNacimiento: '2024-05-01' }, motivo: 'Fecha según registro del vendedor' });
    const [r] = await push(admin, o);
    expect(r.estado).toBe('en_revision');
    expect((await ficha()).fecha_nacimiento).toBeNull();
    expect((await resolver(admin, o.operationId, 'aplicar')).status).toBe(403);
    expect((await resolver(admin, o.operationId, 'descartar', 'Me equivoqué de animal')).status).toBe(200);
    expect((await ficha()).fecha_nacimiento).toBeNull();
    const [ok] = await push(dueno, op('animal.identidad', { animalId: animal, versionBase: (await ficha()).version, base: {}, cambios: { fechaNacimiento: '2024-05-02' }, motivo: 'Registro del vendedor' }));
    expect(ok.estado).toBe('aplicada');
    const ev = (await e.admin.query(`SELECT motivo FROM evento_animal WHERE animal_id = $1 AND tipo = 'identificacion'`, [animal])).rows;
    expect(ev.map((x) => x.motivo)).toEqual(['Registro del vendedor']);
  });

  it('dos registros de muerte sin conexión: uno se aplica, el otro se rechaza (nunca dos salidas)', async () => {
    const v = (await ficha()).version;
    const m1 = op('animal.estado', { animalId: animal, versionBase: v, estado: 'muerto', fecha: '2026-12-09', motivo: 'Rayo en el potrero 3' });
    const m2 = op('animal.estado', { animalId: animal, versionBase: v, estado: 'muerto', fecha: '2026-12-10', motivo: 'Encontrada muerta' });
    const [r1, r2] = await Promise.all([push(operario, m1), push(admin, m2)]).then((x) => x.map((y) => y[0]));
    expect([r1.estado, r2.estado].sort()).toEqual(['aplicada', 'rechazada']);
    expect([r1, r2].find((x) => x.estado === 'rechazada').codigo).toBe('animal_inactivo');
    expect((await ficha()).estado).toBe('muerto');
    expect((await e.admin.query(`SELECT count(*)::int AS n FROM evento_animal WHERE animal_id = $1 AND tipo = 'cambio_estado'`, [animal])).rows[0].n).toBe(1);
  });

  it('permisos actuales del servidor: el operario no edita fichas ni siquiera sin conexión', async () => {
    const otro = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9602', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
    const [r] = await push(operario, op('animal.editar', { animalId: otro, versionBase: 1, base: {}, cambios: { nombre: 'Toro' } }));
    expect(r).toMatchObject({ estado: 'rechazada', codigo: 'prohibido' });
    const [x] = await push(admin, op('animal.editar', { animalId: otro, versionBase: 1, base: {}, cambios: { ide: '1234' } }));
    expect(x).toMatchObject({ estado: 'rechazada', codigo: 'validacion' }); // la identidad no entra por edición descriptiva
  });

  it('el mismo cambio enviado dos veces a la vez se aplica una sola vez (aceptación 10)', async () => {
    const otro = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9603', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
    const o = op('animal.editar', { animalId: otro, versionBase: 1, base: { idv: null }, cambios: { idv: 'chapeta azul' } });
    const rs = (await Promise.all([push(admin, o), push(admin, o), push(admin, o)])).map((x) => x[0]);
    expect(rs.filter((x) => !x.repetida)).toHaveLength(1);
    expect(rs.every((x) => x.estado === 'aplicada')).toBe(true);
    expect((await e.admin.query('SELECT version FROM animal WHERE id = $1', [otro])).rows[0].version).toBe(2);
  });
});
