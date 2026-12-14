/** Fase 3 · Ingresos, rentabilidad y costo de oportunidad (§14, §6.2; aceptación 2 y 18). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string, LC: string, V1: string, A2: string, comprador: string;
let leche: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const inicio = () => sumarDias(hoy(), -40);
const ingreso = (u: Usuario, d: Record<string, unknown>, operationId = uuidv7()) => api(e, 'POST', `/fincas/${f1}/ingresos`, u.token, { operationId, fecha: hoy(), ...d });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña rentabilidad');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'R1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinario');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'RC1', nombre: 'Ceba', sistema: 'ceba' })).body.id;
  LC = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'RV1', nombre: 'Vacas', sistema: 'cria' })).body.id;
  const vendedor = (await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'persona', nombre: 'Vendedor' })).body.id;
  comprador = (await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'frigorifico', nombre: 'Frigorífico' })).body.id;
  V1 = (await api(e, 'POST', `/fincas/${f1}/compras-animales`, dueno.token, { operationId: uuidv7(), fecha: inicio(), terceroId: vendedor, modalidad: 'kg', precioUnitarioCentavos: 900000, loteId: L, animales: [{ ide: '7301', sexo: 'M', pesoKg: 300 }] })).body.animales[0].id;
  A2 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '7302', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  await api(e, 'POST', `/lotes/${LC}/animales`, dueno.token, { animalIds: [A2], ocurridoEn: '2026-02-01T12:00:00Z' });
  await api(e, 'POST', `/animales/${V1}/ceba`, dueno.token, { operationId: uuidv7(), ocurridoEn: `${inicio()}T13:00:00Z`, origen: 'compra', sistemaAlimentacion: 'pastoreo' });
  await api(e, 'POST', `/animales/${A2}/ceba`, dueno.token, { operationId: uuidv7(), ocurridoEn: `${sumarDias(hoy(), -10)}T13:00:00Z`, origen: 'nacido_finca', sistemaAlimentacion: 'pastoreo' });
  const costo = (d: Record<string, unknown>) => api(e, 'POST', `/fincas/${f1}/costos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), clase: 'directo', categoria: 'mano_obra', descripcion: 'Costo', ...d });
  await costo({ montoCentavos: 100000, destino: 'lote', loteId: L, metodoDistribucion: 'animales' });
  await costo({ montoCentavos: 50000, destino: 'finca', clase: 'indirecto', categoria: 'administracion' });
  const v = await api(e, 'POST', `/fincas/${f1}/ventas`, dueno.token, { operationId: uuidv7(), accion: 'confirmar', terceroId: comprador, animales: [{ animalId: V1, pesoKg: 330 }],
    confirmacion: { fecha: hoy(), modalidad: 'kg', precioUnitarioCentavos: 1_000_000, gastosCentavos: 2_000_000, transporte: { entrega: 'en_finca' } } });
  expect(v.status).toBe(201);
});
afterAll(async () => e?.cerrar());

describe('Ingresos adicionales', () => {
  it('permisos: solo quien tiene finanzas registra y consulta ingresos', async () => {
    for (const u of [vet, operario]) {
      expect((await ingreso(u, { concepto: 'leche', descripcion: 'Leche', montoCentavos: 1000 })).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/ingresos`, u.token)).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/rentabilidad`, u.token)).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/costo-oportunidad`, u.token)).status).toBe(403);
    }
    expect((await ingreso(otro, { concepto: 'leche', descripcion: 'Leche', montoCentavos: 1000 })).status).toBe(404);
  });
  it('registra con cantidad y atribución; valida; repetir no duplica; se anula con motivo', async () => {
    const r = await ingreso(dueno, { concepto: 'leche', descripcion: 'Leche de la semana', montoCentavos: 500000, cantidad: 250, unidad: 'l', loteId: LC });
    expect(r.status).toBe(201);
    leche = r.body.id;
    expect((await ingreso(dueno, { concepto: 'leche', descripcion: 'Leche', montoCentavos: 1, cantidad: 2 })).body.error).toBe('cantidad_incompleta');
    expect((await ingreso(dueno, { concepto: 'otro', descripcion: 'Varios', montoCentavos: 1, loteId: LC, animalId: A2 })).body.error).toBe('atribucion_invalida');
    expect((await ingreso(dueno, { concepto: 'otro', descripcion: 'Futuro', montoCentavos: 1, fecha: sumarDias(hoy(), 3) })).body.error).toBe('fecha_futura');
    const op = uuidv7();
    const a = await ingreso(dueno, { concepto: 'arrendamiento', descripcion: 'Arriendo potrero', montoCentavos: 300000 }, op);
    expect((await ingreso(dueno, { concepto: 'arrendamiento', descripcion: 'Arriendo potrero', montoCentavos: 300000 }, op)).body).toEqual({ id: a.body.id, repetida: true });
    const x = await ingreso(dueno, { concepto: 'estiercol', descripcion: 'Error', montoCentavos: 999 });
    expect((await api(e, 'POST', `/ingresos/${x.body.id}/anular`, dueno.token, { motivo: 'Registro duplicado' })).status).toBe(200);
    expect((await api(e, 'POST', `/ingresos/${x.body.id}/anular`, dueno.token, { motivo: 'Otra vez' })).status).toBe(409);
    const lista = (await api(e, 'GET', `/fincas/${f1}/ingresos`, dueno.token)).body;
    expect(lista.find((i: { id: string }) => i.id === leche)).toMatchObject({ cantidad: 250, unidad: 'l', atribucion: 'Lote RV1' });
    const res = (await api(e, 'GET', `/fincas/${f1}/ingresos/resumen?desde=${inicio()}&hasta=${hoy()}`, dueno.token)).body;
    expect(res).toMatchObject({ totalCentavos: 330_000_000 + 800000, ventasAnimalesCentavos: 330_000_000, otrosCentavos: 800000, animalesVendidos: 1 });
    expect(res.porConcepto[0]).toMatchObject({ concepto: 'venta_animales', centavos: 330_000_000 });
  });
  it('la base de datos impide editar o borrar ingresos', async () => {
    await expect(e.db.query('UPDATE ingreso SET monto_centavos = 1 WHERE id = $1', [leche])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM ingreso WHERE id = $1', [leche])).rejects.toThrow();
  });
});

describe('Rentabilidad del período', () => {
  it('resultado = ingresos − costos de operación − gastos de venta − compra de los vendidos; por lote y sistema cuadran con el total', async () => {
    const r = (await api(e, 'GET', `/fincas/${f1}/rentabilidad?desde=${inicio()}&hasta=${hoy()}`, dueno.token)).body;
    expect(r).toMatchObject({
      ingresosCentavos: 330_800_000, costosOperacionCentavos: 150000, gastosVentaCentavos: 2_000_000, costoCompraVendidosCentavos: 270_000_000,
      resultadoCentavos: 330_800_000 - 150000 - 2_000_000 - 270_000_000, comprasAnimalesCentavos: 270_000_000, animalesVendidos: 1,
    });
    expect(r.margenPorcentaje).toBe(Math.round(((330_800_000 - 272_150_000) / 330_800_000) * 10000) / 100);
    const lote = (c: string) => r.porLote.find((x: { nombre: string }) => x.nombre.startsWith(c));
    expect(lote('RC1')).toMatchObject({ ingresosCentavos: 330_000_000, costosCentavos: 272_100_000, resultadoCentavos: 57_900_000 });
    expect(lote('RV1')).toMatchObject({ ingresosCentavos: 500000, costosCentavos: 0 });
    expect(r.porLote.at(-1)).toMatchObject({ id: null, ingresosCentavos: 300000, costosCentavos: 50000 });
    for (const g of [r.porLote, r.porSistema]) {
      expect(g.reduce((s: number, x: { resultadoCentavos: number }) => s + x.resultadoCentavos, 0)).toBe(r.resultadoCentavos);
    }
    expect(r.porSistema.map((x: { nombre: string }) => x.nombre).sort()).toEqual(['Ceba', 'Cría', 'Sin asignar']);
    expect(r.limitaciones[0]).toMatch(/no valora el crecimiento/);
  });
  it('sin ingresos no presenta margen', async () => {
    const r = (await api(e, 'GET', `/fincas/${f1}/rentabilidad?desde=2026-01-01&hasta=2026-01-02`, dueno.token)).body;
    expect(r).toMatchObject({ ingresosCentavos: 0, margenPorcentaje: null });
    expect(r.limitaciones.join(' ')).toMatch(/margen no se calcula/);
  });
});

describe('Costo de oportunidad de ceba (§6.2)', () => {
  it('sin tasa definida no se calcula; con tasa usa el capital de la compra y los días del ciclo; separado del resultado', async () => {
    const sin = (await api(e, 'GET', `/fincas/${f1}/costo-oportunidad`, dueno.token)).body;
    expect(sin).toMatchObject({ tasa: null, totalCentavos: null });
    expect(sin.limitaciones[0]).toMatch(/no asume una tasa/);
    expect((await api(e, 'POST', `/fincas/${f1}/tasa-oportunidad`, vet.token, { tasaPorcentaje: 12, periodo: 'anual', vigenteDesde: '2026-01-01' })).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/tasa-oportunidad`, dueno.token, { tasaPorcentaje: 12, periodo: 'anual', vigenteDesde: '2026-01-01', motivo: 'CDT de referencia' })).status).toBe(201);
    const r = (await api(e, 'GET', `/fincas/${f1}/costo-oportunidad`, dueno.token)).body;
    expect(r.tasa).toMatchObject({ tasa: 0.12, diasPeriodo: 365, metodo: 'compuesto' });
    const c1 = r.ciclos.find((c: { ide: string }) => c.ide === '7301');
    expect(c1).toMatchObject({ estado: 'cerrado', dias: 40, capitalCentavos: 270_000_000, fechaCorte: hoy() });
    expect(c1.costoCentavos).toBe(Math.round(270_000_000 * (1.12 ** (40 / 365) - 1)));
    const c2 = r.ciclos.find((c: { ide: string }) => c.ide === '7302');
    expect(c2).toMatchObject({ capitalCentavos: null, costoCentavos: null, dias: 10 });
    expect(r.totalCentavos).toBe(c1.costoCentavos);
    expect(r.limitaciones.join(' ')).toMatch(/1 ciclo sin capital/);
    const rent = (await api(e, 'GET', `/fincas/${f1}/rentabilidad?desde=${inicio()}&hasta=${hoy()}`, dueno.token)).body;
    expect(rent.resultadoCentavos).toBe(330_800_000 - 150000 - 2_000_000 - 270_000_000);
  });
});
