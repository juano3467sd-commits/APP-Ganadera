/** Fase 3 · Inventario de insumos (§14): ítems por finca, compras con costo promedio ponderado, consumo desde alimentación y sanidad sin duplicar, reversas, ajustes, permisos e idempotencia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string, conc: string, iver: string;
let itConc: string, itIver: string, itAlambre: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const ahora = () => new Date().toISOString();
const item = async (id: string, u = dueno) => (await api(e, 'GET', `/fincas/${f1}/inventario`, u.token)).body.find((i: { id: string }) => i.id === id);
const compra = (u: Usuario, itemId: string, cantidad: number, costoTotalCentavos: number | null, operationId = uuidv7()) =>
  api(e, 'POST', `/inventario/${itemId}/entradas`, u.token, { operationId, tipo: 'compra', cantidad, costoTotalCentavos, proveedor: 'Agroinsumos El Llano', documento: 'FV-1203', fecha: hoy() });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña inventario');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'V1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinario');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operaria');
  const alta = async (ide: string) => (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  const ids = [await alta('6101'), await alta('6102'), await alta('6103')];
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'INV', nombre: 'Lote inventario', sistema: 'ceba' })).body.id;
  await api(e, 'POST', `/lotes/${L}/animales`, dueno.token, { animalIds: ids, ocurridoEn: '2026-02-01T12:00:00Z' });
  conc = (await api(e, 'POST', `/fincas/${f1}/alimentos`, dueno.token, { nombre: 'Concentrado inventario', tipo: 'concentrado', unidad: 'kg', costoUnitarioCentavos: 200000 })).body.id;
  iver = (await api(e, 'POST', `/fincas/${f1}/productos-veterinarios`, dueno.token, { nombreComercial: 'Ivermectina 1 %', principioActivo: 'Ivermectina', via: 'subcutanea', retiroCarneDias: 35 })).body.id;
});
afterAll(async () => e?.cerrar());

describe('Ítems de inventario', () => {
  it('la dirección crea ítems; veterinario y operario no; otra cuenta → 404; sin duplicados', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/inventario`, operario.token, { tipo: 'alimento', alimentoId: conc })).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/inventario`, vet.token, { tipo: 'alimento', alimentoId: conc })).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/inventario`, otro.token, { tipo: 'alimento', alimentoId: conc })).status).toBe(404);
    const a = await api(e, 'POST', `/fincas/${f1}/inventario`, dueno.token, { tipo: 'alimento', alimentoId: conc, unidad: 'g', stockMinimo: 40 });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ nombre: 'Concentrado inventario', unidad: 'kg', existencia: 0, bajoMinimo: true });
    itConc = a.body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/inventario`, dueno.token, { tipo: 'medicamento', productoId: iver })).body.error).toBe('unidad_obligatoria');
    itIver = (await api(e, 'POST', `/fincas/${f1}/inventario`, dueno.token, { tipo: 'medicamento', productoId: iver, unidad: 'ml' })).body.id;
    itAlambre = (await api(e, 'POST', `/fincas/${f1}/inventario`, dueno.token, { tipo: 'insumo', nombre: 'Alambre de púas', unidad: 'unidad' })).body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/inventario`, dueno.token, { tipo: 'alimento', alimentoId: conc })).body.error).toBe('insumo_duplicado');
  });
});

describe('Compras y costo promedio ponderado', () => {
  it('dos compras ponderan el costo; el veterinario no compra; una compra exige costo', async () => {
    expect((await compra(vet, itConc, 10, 100000)).status).toBe(403);
    expect((await compra(dueno, itConc, 10, null)).body.error).toBe('costo_obligatorio');
    expect((await compra(dueno, itConc, 100, 18_000_000)).body.existencia).toBe(100);
    expect((await compra(dueno, itConc, 50, 10_500_000)).body.existencia).toBe(150);
    expect(await item(itConc)).toMatchObject({ existencia: 150, costoPromedioCentavos: 190000, valorCentavos: 28_500_000, bajoMinimo: false });
  });
  it('veterinario y operario ven cantidades pero no costos ni proveedores', async () => {
    for (const u of [vet, operario]) {
      expect(await item(itConc, u)).toMatchObject({ existencia: 150, costoPromedioCentavos: null, valorCentavos: null });
      const k = (await api(e, 'GET', `/inventario/${itConc}/movimientos`, u.token)).body.movimientos;
      expect(k.every((m: { costoCentavos: unknown; proveedor: unknown }) => m.costoCentavos === null && m.proveedor === null)).toBe(true);
    }
  });
  it('repetir la compra con el mismo identificador no duplica', async () => {
    const op = uuidv7();
    expect((await compra(dueno, itAlambre, 20, 400000, op)).body.repetida).toBe(false);
    expect((await compra(dueno, itAlambre, 20, 400000, op)).body).toMatchObject({ repetida: true, existencia: 20 });
    expect((await item(itAlambre)).existencia).toBe(20);
  });
});

describe('Consumo desde alimentación', () => {
  let reg: string;
  it('el consumo del operario descuenta el inventario una vez y se valora al costo promedio', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/alimentacion`, operario.token, { alcance: 'lote', loteId: L, alimentoId: conc, cantidadTotal: 30, ocurridoEn: ahora() });
    expect(r.status).toBe(201);
    reg = r.body.id;
    expect((await item(itConc)).existencia).toBe(120);
    const fila = (await e.db.query('SELECT costo_centavos FROM registro_alimentacion WHERE id = $1', [reg])).rows[0];
    expect(Number(fila.costo_centavos)).toBe(5_700_000); // 30 kg × $1.900 (promedio), no el costo de referencia $2.000
    const k = (await api(e, 'GET', `/inventario/${itConc}/movimientos`, dueno.token)).body.movimientos;
    expect(k[0]).toMatchObject({ tipo: 'consumo_alimentacion', cantidad: -30, costoCentavos: 5_700_000, origen: 'alimentacion', autor: 'Operaria' });
  });
  it('anular el consumo devuelve la existencia con una reversa', async () => {
    expect((await api(e, 'POST', `/alimentacion/${reg}/anular`, operario.token, { motivo: 'Cantidad mal digitada' })).status).toBe(200);
    expect(await item(itConc)).toMatchObject({ existencia: 150, costoPromedioCentavos: 190000 });
    const k = (await api(e, 'GET', `/inventario/${itConc}/movimientos`, dueno.token)).body.movimientos;
    expect(k[0]).toMatchObject({ tipo: 'reversa', cantidad: 30, costoCentavos: 5_700_000 });
    expect(await e.db.query('SELECT count(*)::int AS n FROM movimiento_inventario WHERE registro_alimentacion_id = $1', [reg]).then((x) => x.rows[0].n)).toBe(1);
  });
});

describe('Consumo desde sanidad', () => {
  it('un medicamento con insumo descuenta su cantidad; el costo lo ve solo la dirección; anular lo devuelve', async () => {
    await compra(dueno, itIver, 500, 25_000_000); // $500 por ml
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, {
      tipo: 'desparasitacion', alcance: 'lote', loteId: L, ocurridoEn: ahora(),
      medicamentos: [{ productoId: iver, dosis: '1 ml / 50 kg', itemInventarioId: itIver, cantidadInventario: 15 }],
    });
    expect(r.status).toBe(201);
    expect((await item(itIver)).existencia).toBe(485);
    const det = (await api(e, 'GET', `/sanidad/${r.body.id}`, dueno.token)).body;
    expect(det.medicamentos[0].costoCentavos).toBe(750_000);
    expect((await api(e, 'GET', `/sanidad/${r.body.id}`, operario.token)).body.medicamentos[0].costoCentavos).toBeUndefined();
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, {
      tipo: 'vitamina', alcance: 'lote', loteId: L, ocurridoEn: ahora(), medicamentos: [{ nombreComercial: 'Concentrado', itemInventarioId: itConc, cantidadInventario: 1 }],
    })).body.error).toBe('insumo_invalido');
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, {
      tipo: 'vitamina', alcance: 'lote', loteId: L, ocurridoEn: ahora(), medicamentos: [{ nombreComercial: 'Vitamina', itemInventarioId: itIver }],
    })).body.error).toBe('inventario_incompleto');
    expect((await api(e, 'POST', `/sanidad/${r.body.id}/anular`, dueno.token, { version: det.version, motivo: 'Registro duplicado' })).status).toBe(200);
    expect((await item(itIver)).existencia).toBe(500);
  });
});

describe('Salidas y ajustes', () => {
  it('una salida mayor que la existencia queda negativa con advertencia; el ajuste por conteo la corrige', async () => {
    const s = await api(e, 'POST', `/inventario/${itAlambre}/salidas`, dueno.token, { operationId: uuidv7(), cantidad: 25, fecha: hoy(), motivo: 'Cerca del potrero 3' });
    expect(s.body.existencia).toBe(-5);
    expect(s.body.advertencias[0]).toMatch(/negativa/);
    expect((await api(e, 'POST', `/inventario/${itAlambre}/salidas`, operario.token, { operationId: uuidv7(), cantidad: 1, fecha: hoy(), motivo: 'x x x' })).status).toBe(403);
    const a = await api(e, 'POST', `/inventario/${itAlambre}/ajustes`, dueno.token, { operationId: uuidv7(), contado: 3, fecha: hoy(), motivo: 'Conteo físico' });
    expect(a.body.existencia).toBe(3);
    expect((await api(e, 'POST', `/inventario/${itAlambre}/ajustes`, dueno.token, { operationId: uuidv7(), contado: 3, fecha: hoy(), motivo: 'Conteo físico' })).body.error).toBe('sin_diferencia');
  });
  it('el kardex no se modifica ni se borra en la base', async () => {
    await expect(e.admin.query(`UPDATE movimiento_inventario SET cantidad = 1 WHERE item_id = $1`, [itAlambre])).rejects.toThrow();
    await expect(e.admin.query(`DELETE FROM movimiento_inventario WHERE item_id = $1`, [itAlambre])).rejects.toThrow();
    await expect(e.admin.query(`DELETE FROM item_inventario WHERE id = $1`, [itAlambre])).rejects.toThrow();
  });
});
