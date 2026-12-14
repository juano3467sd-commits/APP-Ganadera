/** Fase 2 · Alimentación (§12): catálogo, protocolos, cambio de protocolo con historia, consumo por animal, plan frente a real, costos, permisos e idempotencia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string, A1: string, A2: string, A3: string;
let conc: string, sal: string, heno: string, P1: string, P2: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const hace = (n: number) => sumarDias(hoy(), -n);
const instante = (dia: string) => `${dia}T12:00:00-05:00`;
const consumo = (u: Usuario, body: Record<string, unknown>) => api(e, 'POST', `/fincas/${f1}/alimentacion`, u.token, body);

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña alimentación');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'A1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinario');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operaria');
  const alta = async (ide: string) => (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo: 'M', castrado: true, fechaNacimiento: '2024-05-01', origen: 'inventario_inicial', fechaIngreso: hace(200) })).body.id;
  A1 = await alta('8010'); A2 = await alta('8020'); A3 = await alta('8030');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'AL', nombre: 'Suplementados', sistema: 'ceba' })).body.id;
  await api(e, 'POST', `/lotes/${L}/animales`, dueno.token, { animalIds: [A1, A2, A3], ocurridoEn: instante(hace(60)) });
});
afterAll(async () => e?.cerrar());

describe('Catálogo de alimentos', () => {
  it('el operario no crea alimentos; el veterinario sí, pero sin costo; la dirección con costo', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/alimentos`, operario.token, { nombre: 'Concentrado 18 %', tipo: 'concentrado', unidad: 'kg' })).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/alimentos`, vet.token, { nombre: 'Concentrado 18 %', tipo: 'concentrado', unidad: 'kg', costoUnitarioCentavos: 180000 })).status).toBe(403);
    const r = await api(e, 'POST', `/fincas/${f1}/alimentos`, dueno.token, { nombre: 'Concentrado 18 %', tipo: 'concentrado', unidad: 'kg', costoUnitarioCentavos: 180000 });
    expect(r.status).toBe(201);
    conc = r.body.id;
    sal = (await api(e, 'POST', `/fincas/${f1}/alimentos`, vet.token, { nombre: 'Sal mineralizada 8 %', tipo: 'sal_mineral', unidad: 'kg' })).body.id;
    heno = (await api(e, 'POST', `/fincas/${f1}/alimentos`, dueno.token, { nombre: 'Heno de angleton', tipo: 'heno', unidad: 'kg' })).body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/alimentos`, dueno.token, { nombre: 'concentrado 18 %', tipo: 'concentrado', unidad: 'kg' })).body.error).toBe('alimento_duplicado');
  });
  it('el costo solo lo ve quien tiene acceso a finanzas', async () => {
    const v = (await api(e, 'GET', `/fincas/${f1}/alimentos`, vet.token)).body.find((a: any) => a.id === conc);
    expect(v.costoUnitarioCentavos).toBeNull();
    expect((await api(e, 'GET', `/fincas/${f1}/alimentos`, dueno.token)).body.find((a: any) => a.id === conc).costoUnitarioCentavos).toBe(180000);
  });
});

describe('Protocolos y asignación', () => {
  it('el veterinario define protocolos; el operario no', async () => {
    const cuerpo = { nombre: 'Suplemento ceba', sistema: 'ceba', objetivo: 'Ganancia de 0,6 kg/día', condicionesCambio: 'Si la GDP baja de 0,4 en dos pesajes', items: [
      { alimentoId: conc, cantidad: 2, frecuencia: 'diaria', metodo: 'comedero' }, { alimentoId: sal, cantidad: 0.1, frecuencia: 'a_voluntad', metodo: 'saladero' }] };
    expect((await api(e, 'POST', `/fincas/${f1}/protocolos-alimentarios`, operario.token, cuerpo)).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/protocolos-alimentarios`, vet.token, { ...cuerpo, items: [cuerpo.items[0], cuerpo.items[0]] })).body.error).toBe('alimento_repetido');
    const r = await api(e, 'POST', `/fincas/${f1}/protocolos-alimentarios`, vet.token, cuerpo);
    expect(r.status).toBe(201);
    P1 = r.body.id;
    P2 = (await api(e, 'POST', `/fincas/${f1}/protocolos-alimentarios`, vet.token, { nombre: 'Heno de verano', items: [{ alimentoId: heno, cantidad: 4, frecuencia: 'diaria', metodo: 'comedero' }] })).body.id;
  });
  it('asignar al lote: motivo y responsable; el operario no asigna; repetir no duplica', async () => {
    expect((await api(e, 'POST', `/protocolos-alimentarios/${P1}/asignar`, operario.token, { alcance: 'lote', loteId: L, desde: hace(20), motivo: 'Inicio' })).status).toBe(403);
    const r = await api(e, 'POST', `/protocolos-alimentarios/${P1}/asignar`, vet.token, { alcance: 'lote', loteId: L, desde: hace(20), motivo: 'Inicio de suplementación' });
    expect(r.body).toEqual({ asignados: 3, omitidos: [] });
    expect((await api(e, 'POST', `/protocolos-alimentarios/${P1}/asignar`, vet.token, { alcance: 'lote', loteId: L, desde: hace(15), motivo: 'x' })).body.omitidos).toHaveLength(3);
  });
  it('cambiar de protocolo conserva el anterior, el nuevo, la fecha, el motivo y el responsable', async () => {
    expect((await api(e, 'POST', `/protocolos-alimentarios/${P2}/asignar`, vet.token, { alcance: 'individual', animalIds: [A3], desde: hace(25), motivo: 'Antes del actual' })).body.error).toBe('cronologia_invalida');
    expect((await api(e, 'POST', `/protocolos-alimentarios/${P2}/asignar`, dueno.token, { alcance: 'individual', animalIds: [A3], desde: hace(5), motivo: 'Baja GDP: pasa a heno' })).body.asignados).toBe(1);
    const f = (await api(e, 'GET', `/animales/${A3}/alimentacion`, operario.token)).body;
    expect(f.actual).toMatchObject({ protocolo: 'Heno de verano', desde: hace(5), motivo: 'Baja GDP: pasa a heno' });
    expect(f.historial[1]).toMatchObject({ protocolo: 'Suplemento ceba', desde: hace(20), hasta: hace(5) });
    const ev = (await api(e, 'GET', `/animales/${A3}`, dueno.token)).body.historial.filter((h: any) => h.tipo === 'alimentacion');
    expect(ev[0].datos).toMatchObject({ accion: 'cambio_protocolo', anterior: { nombre: 'Suplemento ceba' }, nuevo: { nombre: 'Heno de verano' } });
    expect(ev[0].motivo).toBe('Baja GDP: pasa a heno');
  });
  it('no se archiva un protocolo en uso', async () => {
    expect((await api(e, 'POST', `/protocolos-alimentarios/${P1}/archivar`, vet.token)).body.error).toBe('protocolo_en_uso');
  });
});

describe('Consumo real', () => {
  let r1: string;
  it('el operario registra el consumo del lote: se reparte por animal y el costo queda congelado', async () => {
    expect((await consumo(operario, { alcance: 'lote', loteId: L, alimentoId: conc, cantidadTotal: 30, cantidadPorAnimal: 10, ocurridoEn: instante(hace(10)) })).body.error).toBe('cantidad_invalida');
    const r = await consumo(operario, { alcance: 'lote', loteId: L, alimentoId: conc, protocoloId: P1, cantidadTotal: 30, ocurridoEn: instante(hace(10)) });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ animales: 3, cantidadTotal: 30, unidad: 'kg' });
    r1 = r.body.id;
    const filas = await e.admin.query('SELECT cantidad, costo_centavos FROM registro_alimentacion_animal WHERE registro_id = $1', [r1]);
    expect(filas.rows.map((x) => Number(x.cantidad))).toEqual([10, 10, 10]);
    expect(filas.rows.reduce((s, x) => s + Number(x.costo_centavos), 0)).toBe(30 * 180000);
    // Cambiar el costo de referencia no altera lo registrado.
    const al = (await api(e, 'GET', `/fincas/${f1}/alimentos`, dueno.token)).body.find((a: any) => a.id === conc);
    await api(e, 'PATCH', `/fincas/${f1}/alimentos/${conc}`, dueno.token, { version: al.version, costoUnitarioCentavos: 200000 });
    const lista = (await api(e, 'GET', `/fincas/${f1}/alimentacion`, dueno.token)).body;
    expect(lista.find((x: any) => x.id === r1).costoCentavos).toBe(5_400_000);
    expect((await api(e, 'GET', `/fincas/${f1}/alimentacion`, operario.token)).body.find((x: any) => x.id === r1).costoCentavos).toBeNull();
  });
  it('advierte si supera lo planificado sin bloquear; otra cuenta → 404', async () => {
    const r = await consumo(operario, { alcance: 'individual', animalIds: [A1], alimentoId: conc, protocoloId: P1, cantidadPorAnimal: 5, ocurridoEn: instante(hace(9)) });
    expect(r.status).toBe(201);
    expect(r.body.advertencias[0]).toMatch(/supera en más del 50 %/);
    expect((await consumo(otro, { alcance: 'lote', loteId: L, alimentoId: conc, cantidadTotal: 3, ocurridoEn: instante(hace(1)) })).status).toBe(404);
    expect((await api(e, 'GET', `/animales/${A1}/alimentacion`, otro.token)).status).toBe(404);
  });
  it('anular: el autor o la dirección, con motivo; en la base no se reescribe ni se borra', async () => {
    const r = await consumo(dueno, { alcance: 'individual', animalIds: [A2], alimentoId: conc, cantidadTotal: 1, ocurridoEn: instante(hace(2)) });
    expect((await api(e, 'POST', `/alimentacion/${r.body.id}/anular`, operario.token, { motivo: 'No fue así' })).status).toBe(403);
    expect((await api(e, 'POST', `/alimentacion/${r.body.id}/anular`, dueno.token, { motivo: 'Duplicado' })).status).toBe(200);
    await expect(e.admin.query('UPDATE registro_alimentacion SET cantidad_total = 99 WHERE id = $1', [r1])).rejects.toThrow(/solo se anula/);
    await expect(e.admin.query('DELETE FROM registro_alimentacion_animal WHERE registro_id = $1', [r1])).rejects.toThrow();
    await expect(e.admin.query(`UPDATE protocolo_alimentario SET nombre = 'x' WHERE id = $1`, [P1])).rejects.toThrow(/no se modifica/);
    await expect(e.admin.query(`UPDATE asignacion_alimentaria SET desde = desde - 1 WHERE protocolo_id = $1`, [P1])).rejects.toThrow();
  });
});

describe('Planificado frente a real y resultado productivo', () => {
  it('compara por protocolo en el período con días-animal, consumo de asignados y costo solo para finanzas', async () => {
    await api(e, 'POST', `/animales/${A1}/pesajes`, dueno.token, { kg: 300, ocurridoEn: instante(hace(20)) });
    await api(e, 'POST', `/animales/${A1}/pesajes`, dueno.token, { kg: 312, ocurridoEn: instante(hace(0)) });
    const q = `/fincas/${f1}/protocolos-alimentarios?desde=${hace(20)}&hasta=${hoy()}`;
    const p = (await api(e, 'GET', q, dueno.token)).body.protocolos.find((x: any) => x.id === P1);
    // A1 y A2: 21 días cada uno; A3: 15 días (del día -20 al -6) → 57 días-animal × 2 kg = 114 kg planificados.
    expect(p.comparacion.diasAnimal).toBe(57);
    const fc = p.comparacion.filas.find((f: any) => f.alimentoId === conc);
    expect(fc).toMatchObject({ planificado: 114, real: 35 }); // 30 del lote + 5 de A1; el anulado no cuenta
    expect(fc.costoRealCentavos).toBe(30 * 180000 + 5 * 200000);
    expect(p.comparacion.filas.find((f: any) => f.alimentoId === sal).limitacion).toMatch(/a voluntad/);
    expect(p.comparacion.gdp).toMatchObject({ valor: 0.6, n: 1, total: 3 });
    const pv = (await api(e, 'GET', q, vet.token)).body.protocolos.find((x: any) => x.id === P1);
    expect(pv.comparacion.filas.find((f: any) => f.alimentoId === conc).costoRealCentavos).toBeNull();
  });
});

describe('Idempotencia y sin conexión', () => {
  it('reintento con el mismo operationId no duplica', async () => {
    const body = { operationId: uuidv7(), alcance: 'lote', loteId: L, alimentoId: sal, cantidadTotal: 1.5, ocurridoEn: instante(hace(1)) };
    const [x, y] = await Promise.all([consumo(operario, body), consumo(operario, body)]);
    expect(x.body.id).toBe(y.body.id);
    expect((await consumo(operario, body)).body.repetida).toBe(true);
    expect((await e.admin.query('SELECT count(*)::int AS n FROM registro_alimentacion WHERE operation_id = $1', [body.operationId])).rows[0].n).toBe(1);
  });
  it('alimentacion.registrar conserva la fecha real y no se duplica', async () => {
    const op = { operationId: uuidv7(), tipo: 'alimentacion.registrar', fincaId: f1, ocurridoEn: instante(hace(3)), registradoEn: instante(hace(1)), payload: { id: uuidv7(), alcance: 'lote', loteId: L, alimentoId: conc, cantidadPorAnimal: 2 } };
    expect((await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: false });
    expect((await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: true });
    const r = (await api(e, 'GET', `/fincas/${f1}/alimentacion`, operario.token)).body.find((x: any) => x.id === op.payload.id);
    expect(r).toMatchObject({ dia: hace(3), cantidadTotal: 6, animales: 3 });
  });
});
