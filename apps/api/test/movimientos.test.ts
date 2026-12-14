/** Fase 2 · Movimientos (§13). Aceptación 9 (pendiente no cambia ubicación) y 10 (reintento no duplica). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, gerente: Usuario, admin: Usuario, operario: Usuario, vet: Usuario, otro: Usuario;
let f1: string, f2: string;
const a: string[] = [];
let L1: string, L2: string, Ldest: string, P1: string, P2: string;
const ahora = () => new Date().toISOString();

async function ubicacion(id: string) { return (await api(e, 'GET', `/animales/${id}`, dueno.token)).body.ubicacion; }
async function mov(id: string, token = dueno.token) { return (await api(e, 'GET', `/movimientos/${id}`, token)).body; }

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña movimientos');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'M1');
  f2 = await crearFinca(e, dueno, 'M2');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Admin');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Vet');
  gerente = await incorporar(e, dueno, [{ fincaId: f1, rol: 'gerente' }, { fincaId: f2, rol: 'gerente' }], 'Gerente');
  for (let i = 1; i <= 5; i++) {
    const r = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: `50${i}0`, sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-01', pesoIngresoKg: 300 });
    a.push(r.body.id);
  }
  L1 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'L1', nombre: 'Uno', sistema: 'ceba' })).body.id;
  L2 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'L2', nombre: 'Dos', sistema: 'ceba' })).body.id;
  Ldest = (await api(e, 'POST', `/fincas/${f2}/lotes`, dueno.token, { codigo: 'LD', nombre: 'Destino', sistema: 'ceba' })).body.id;
  P1 = (await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'P1', nombre: 'Uno', areaHa: 5 })).body.id;
  P2 = (await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'P2', nombre: 'Dos', areaHa: 1, metodoCapacidad: 'ugg_ha', capacidadValor: 0.1 })).body.id;
  await api(e, 'POST', `/lotes/${L1}/animales`, dueno.token, { animalIds: [a[0], a[1]], ocurridoEn: ahora() });
  await api(e, 'POST', `/lotes/${L1}/potrero`, dueno.token, { potreroId: P1, ocurridoEn: ahora() });
});
afterAll(async () => e?.cerrar());

describe('Aceptación 9: solicitud → aprobación → ejecución', () => {
  let id: string;
  it('el operario solicita; la ubicación oficial no cambia', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_lote', animalIds: [a[0]], loteDestinoId: L2, motivoTipo: 'separacion_desempeno' });
    expect(r.status).toBe(201);
    expect(r.body.estado).toBe('solicitado');
    id = r.body.id;
    expect((await ubicacion(a[0]!)).loteCodigo).toBe('L1');
  });
  it('el operario no puede aprobar ni ejecutar antes de la aprobación', async () => {
    const m = await mov(id);
    expect((await api(e, 'POST', `/movimientos/${id}/aprobar`, operario.token, { version: m.version })).status).toBe(403);
    const x = await api(e, 'POST', `/movimientos/${id}/ejecutar`, operario.token, { version: m.version, ocurridoEn: ahora() });
    expect(x.body.error).toBe('pendiente_aprobacion');
    expect((await ubicacion(a[0]!)).loteCodigo).toBe('L1');
  });
  it('otro movimiento del mismo animal queda bloqueado mientras haya uno pendiente (también los directos)', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/movimientos`, admin.token, { tipo: 'retiro_lote', loteOrigenId: L1, animalIds: [a[0]], motivoTipo: 'otro', motivo: 'Prueba' })).body.error).toBe('movimiento_pendiente');
    expect((await api(e, 'POST', `/lotes/${L2}/animales`, dueno.token, { animalIds: [a[0]], ocurridoEn: ahora() })).body.error).toBe('movimiento_pendiente');
  });
  it('el administrador aprueba y el operario ejecuta: cambia la ubicación y quedan los tres responsables y las fechas', async () => {
    const m = await mov(id);
    const ap = await api(e, 'POST', `/movimientos/${id}/aprobar`, admin.token, { version: m.version });
    expect(ap.status).toBe(200);
    expect(ap.body.autoaprobacion).toBe(false);
    expect((await ubicacion(a[0]!)).loteCodigo).toBe('L1');
    const ej = await api(e, 'POST', `/movimientos/${id}/ejecutar`, operario.token, { version: ap.body.version, ocurridoEn: ahora() });
    expect(ej.status).toBe(200);
    expect((await ubicacion(a[0]!)).loteCodigo).toBe('L2');
    const fin = await mov(id, operario.token);
    expect(fin).toMatchObject({ estado: 'ejecutado', modalidad: 'solicitud', solicitante: { id: operario.usuarioId }, aprobador: { id: admin.usuarioId }, ejecutor: { id: operario.usuarioId } });
    expect(fin.aprobadoEn && fin.ejecutadoEn && fin.ocurridoEn && fin.registradoEn).toBeTruthy();
    expect(fin.animales[0].loteOrigenCodigo).toBe('L1');
  });
  it('un movimiento ejecutado no se modifica (ni por la base de datos)', async () => {
    expect((await api(e, 'POST', `/movimientos/${id}/cancelar`, dueno.token, { version: 3, motivo: 'tarde' })).status).toBe(409);
    await expect(e.db.query("UPDATE movimiento SET motivo = 'x' WHERE id = $1", [id])).rejects.toThrow(/no se puede modificar/);
    await expect(e.db.query('DELETE FROM movimiento WHERE id = $1', [id])).rejects.toThrow();
  });
});

describe('Autoridad de aprobación', () => {
  it('nadie aprueba su propia solicitud si hay otro aprobador', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, admin.token, { tipo: 'cambio_lote', animalIds: [a[2]], loteDestinoId: L2, motivoTipo: 'manejo' });
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, admin.token, { version: 1 });
    expect(ap.status).toBe(403);
    expect(ap.body.mensaje).toMatch(/propia solicitud/);
    const rech = await api(e, 'POST', `/movimientos/${r.body.id}/rechazar`, dueno.token, { version: 1, motivo: 'No corresponde' });
    expect(rech.body.estado).toBe('rechazado');
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/ejecutar`, dueno.token, { version: 2, ocurridoEn: ahora() })).body.error).toBe('estado_invalido');
  });
  it('la propietaria, como única aprobadora de la finca, puede aprobar su propia solicitud y queda marcado', async () => {
    const f3 = await crearFinca(e, dueno, 'M3');
    const lote = (await api(e, 'POST', `/fincas/${f3}/lotes`, dueno.token, { codigo: 'X', nombre: 'X', sistema: 'cria' })).body.id;
    const an = (await api(e, 'POST', `/fincas/${f3}/animales`, dueno.token, { ide: '6001', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-01' })).body.id;
    const r = await api(e, 'POST', `/fincas/${f3}/movimientos`, dueno.token, { tipo: 'cambio_lote', animalIds: [an], loteDestinoId: lote, motivoTipo: 'manejo' });
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, dueno.token, { version: 1 });
    expect(ap.body.autoaprobacion).toBe(true);
  });
  it('el veterinario puede solicitar pero no ejecutar', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, vet.token, { tipo: 'cambio_lote', animalIds: [a[3]], loteDestinoId: L2, motivoTipo: 'sanitario' });
    expect(r.status).toBe(201);
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, dueno.token, { version: 1 });
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/ejecutar`, vet.token, { version: ap.body.version, ocurridoEn: ahora() })).status).toBe(403);
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/cancelar`, vet.token, { version: ap.body.version, motivo: 'Ya no hace falta' })).body.estado).toBe('cancelado');
  });
  it('otra cuenta no ve los movimientos (404)', async () => {
    const lista = (await api(e, 'GET', `/fincas/${f1}/movimientos?estado=todos`, dueno.token)).body;
    expect((await api(e, 'GET', `/movimientos/${lista[0].id}`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f1}/movimientos`, otro.token)).status).toBe(404);
  });
});

describe('Aceptación 10: reintentos no duplican movimientos', () => {
  it('la misma solicitud enviada dos veces (y en paralelo) crea un solo movimiento', async () => {
    const operationId = uuidv7();
    const cuerpo = { operationId, tipo: 'cambio_lote', animalIds: [a[4]], loteDestinoId: L2, motivoTipo: 'manejo' };
    const [r1, r2] = await Promise.all([1, 2].map(() => api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, cuerpo)));
    const r3 = await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, cuerpo);
    expect(new Set([r1!.body.id, r2!.body.id, r3.body.id]).size).toBe(1);
    expect(r3.body.repetida).toBe(true);
    const n = await e.admin.query('SELECT count(*)::int AS n FROM movimiento WHERE operation_id = $1', [operationId]);
    expect(n.rows[0].n).toBe(1);
    await api(e, 'POST', `/movimientos/${r3.body.id}/cancelar`, operario.token, { version: 1, motivo: 'Limpieza de prueba' });
  });
  it('solicitud offline por la cola de sincronización: idempotente y sin cambiar la ubicación', async () => {
    const op = { operationId: uuidv7(), tipo: 'movimiento.solicitar', fincaId: f1, ocurridoEn: ahora(), registradoEn: ahora(), payload: { id: uuidv7(), tipo: 'cambio_lote', animalIds: [a[4]], loteDestinoId: L2, motivoTipo: 'manejo' } };
    const p1 = await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] });
    const p2 = await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] });
    expect(p1.body.resultados[0].estado).toBe('aplicada');
    expect(p2.body.resultados[0].repetida).toBe(true);
    expect((await mov(op.payload.id)).estado).toBe('solicitado');
    expect(await ubicacion(a[4]!)).toBeNull();
    const n = await e.admin.query('SELECT count(*)::int AS n FROM movimiento WHERE id = $1', [op.payload.id]);
    expect(n.rows[0].n).toBe(1);
  });
});

describe('Cambio de potrero, capacidad y cambios de origen', () => {
  it('aprobar con sobrecarga exige confirmación; después el operario ejecuta', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_potrero', loteOrigenId: L2, potreroDestinoId: P2, motivoTipo: 'rotacion' });
    expect(r.body.advertencias.join(' ')).toMatch(/capacidad/);
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, admin.token, { version: 1 })).body.error).toBe('requiere_confirmacion');
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, admin.token, { version: 1, confirmarAdvertencias: true });
    expect(ap.status).toBe(200);
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/ejecutar`, operario.token, { version: ap.body.version, ocurridoEn: ahora() })).status).toBe(200);
    expect((await ubicacion(a[0]!)).potreroCodigo).toBe('P2');
    expect((await mov(r.body.id)).advertenciasConfirmadas.length).toBeGreaterThan(0);
  });
  it('si los animales del lote cambian entre la aprobación y la ejecución, no se ejecuta', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'salida_potrero', loteOrigenId: L1, motivoTipo: 'rotacion' });
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, admin.token, { version: 1 });
    // a[1] sale del lote L1 por otra vía (muerte) antes de ejecutar.
    const an = await api(e, 'GET', `/animales/${a[1]}`, dueno.token);
    await api(e, 'POST', `/animales/${a[1]}/estado`, dueno.token, { version: an.body.version, estado: 'muerto', fecha: ahora().slice(0, 10), motivo: 'Prueba de cambio' });
    const ej = await api(e, 'POST', `/movimientos/${r.body.id}/ejecutar`, operario.token, { version: ap.body.version, ocurridoEn: ahora() });
    expect(ej.body.error).toBe('ubicacion_cambiada');
  });
});

describe('Traslado entre fincas', () => {
  it('requiere aprobación en la finca destino; al ejecutar sale de una finca y entra en la otra conservando la historia', async () => {
    const datos = { tipo: 'traslado_finca', animalIds: [a[2]], fincaDestinoId: f2, loteDestinoId: Ldest, motivoTipo: 'transferencia' };
    // Quien no tiene acceso a la finca destino no puede ni verla como destino.
    expect((await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, datos)).status).toBe(404);
    const r = await api(e, 'POST', `/fincas/${f1}/movimientos`, dueno.token, datos);
    expect(r.status).toBe(201);
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, admin.token, { version: 1 })).status).toBe(403);
    const ap = await api(e, 'POST', `/movimientos/${r.body.id}/aprobar`, gerente.token, { version: 1 });
    expect(ap.status).toBe(200);
    expect((await api(e, 'POST', `/movimientos/${r.body.id}/ejecutar`, dueno.token, { version: ap.body.version, ocurridoEn: ahora() })).status).toBe(200);
    const ficha = await api(e, 'GET', `/animales/${a[2]}`, dueno.token);
    expect(ficha.body.fincaId).toBe(f2);
    expect(ficha.body.ide).toBe('5030');
    expect(ficha.body.ubicacion.loteCodigo).toBe('LD');
    const acciones = ficha.body.historial.filter((h: any) => h.tipo === 'ubicacion').map((h: any) => h.datos.accion);
    expect(acciones).toEqual(expect.arrayContaining(['salida_finca', 'ingreso_finca']));
    expect(ficha.body.historial.some((h: any) => h.tipo === 'pesaje')).toBe(true);
    expect((await api(e, 'GET', `/fincas/${f2}/animales`, dueno.token)).body.map((x: any) => x.id)).toContain(a[2]);
    expect((await api(e, 'GET', `/fincas/${f1}/animales`, dueno.token)).body.map((x: any) => x.id)).not.toContain(a[2]);
    // El operario de la finca origen ya no ve el animal trasladado.
    expect((await api(e, 'GET', `/animales/${a[2]}`, operario.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f2}/movimientos?estado=ejecutado`, dueno.token)).body.map((m: any) => m.id)).toContain(r.body.id);
  });
});

describe('Cuarentena', () => {
  let c: string;
  it('el veterinario ingresa un animal a cuarentena; no se puede mover hasta autorizar la salida', async () => {
    const r = await api(e, 'POST', `/animales/${a[3]}/cuarentena`, vet.token, { motivo: 'Sospecha de enfermedad', ingreso: ahora(), ubicacion: 'Corral 2', responsable: 'Dr. Ruiz', salidaPrevista: '2027-01-15' });
    expect(r.status).toBe(201);
    c = r.body.id;
    expect((await api(e, 'POST', `/animales/${a[3]}/cuarentena`, vet.token, { motivo: 'Otra', ingreso: ahora() })).body.error).toBe('ya_en_cuarentena');
    expect((await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_lote', animalIds: [a[3]], loteDestinoId: L1, motivoTipo: 'manejo' })).body.error).toBe('animal_en_cuarentena');
  });
  it('seguimiento por el veterinario; solo quien aprueba movimientos autoriza la salida', async () => {
    expect((await api(e, 'POST', `/cuarentenas/${c}/seguimiento`, vet.token, { nota: 'Temperatura normal' })).status).toBe(201);
    expect((await api(e, 'POST', `/cuarentenas/${c}/autorizar-salida`, vet.token, { version: 1, salidaEn: ahora(), observaciones: 'Sano' })).status).toBe(403);
    expect((await api(e, 'POST', `/cuarentenas/${c}/autorizar-salida`, admin.token, { version: 1, salidaEn: ahora(), observaciones: 'Alta veterinaria' })).body.estado).toBe('cerrada');
    const lista = (await api(e, 'GET', `/animales/${a[3]}/cuarentenas`, operario.token)).body;
    expect(lista[0]).toMatchObject({ estado: 'cerrada', ubicacion: 'Corral 2', seguimiento: [expect.objectContaining({ nota: 'Temperatura normal' })] });
    expect((await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_lote', animalIds: [a[3]], loteDestinoId: L1, motivoTipo: 'manejo' })).status).toBe(201);
    const hist = (await api(e, 'GET', `/animales/${a[3]}`, dueno.token)).body.historial.filter((h: any) => h.tipo === 'cuarentena');
    expect(hist).toHaveLength(2);
  });
});
