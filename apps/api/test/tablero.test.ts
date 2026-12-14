/** Fase 4 · Tablero (§6; aceptación 13 y 23): consolidación, perfiles, comparación entre períodos y preferencias. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, periodoAnterior, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, gerente2: Usuario, otro: Usuario;
let f1: string, f2: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const desde = () => `${hoy().slice(0, 8)}01`;
const q = () => `desde=${desde()}&hasta=${hoy()}`;
const ind = (t: any, clave: string) => t.secciones.flatMap((s: any) => s.indicadores).find((i: any) => i.clave === clave);
const ingreso = (f: string, monto: number, fecha = hoy()) => api(e, 'POST', `/fincas/${f}/ingresos`, dueno.token, { operationId: uuidv7(), fecha, concepto: 'leche', descripcion: 'Leche', montoCentavos: monto });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña tablero');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'T1');
  f2 = await crearFinca(e, dueno, 'T2');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  gerente2 = await incorporar(e, dueno, [{ fincaId: f2, rol: 'gerente' }], 'Gerente T2');
  const alta = (f: string, ide: string, o: Record<string, unknown> = {}) => api(e, 'POST', `/fincas/${f}/animales`, dueno.token, { ide, sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10', ...o });
  expect((await alta(f1, '8101', { pesoIngresoKg: 300 })).status).toBe(201);
  expect((await alta(f1, '8102', { origen: 'nacido', fechaIngreso: hoy() })).status).toBe(201);
  expect((await alta(f2, '8201', { pesoIngresoKg: 400 })).status).toBe(201);
  expect((await ingreso(f1, 1_000_000)).status).toBe(201);
  expect((await ingreso(f2, 500_000)).status).toBe(201);
  expect((await ingreso(f1, 250_000, sumarDias(desde(), -1))).status).toBe(201); // período anterior
  expect((await api(e, 'POST', `/fincas/${f1}/costos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), clase: 'directo', categoria: 'mano_obra', descripcion: 'Jornal', montoCentavos: 600_000, destino: 'finca', metodoDistribucion: 'ninguno' })).status).toBe(201);
});
afterAll(async () => e?.cerrar());

describe('Tablero', () => {
  it('consolida todas las fincas autorizadas, sin ruta de detalle; con una finca da la ruta al módulo', async () => {
    const r0 = await api(e, 'GET', `/tablero?${q()}`, dueno.token);
    const t = r0.body;
    expect(t.fincas.map((x: any) => x.id).sort()).toEqual([f1, f2].sort());
    expect(ind(t, 'inv_activos')).toMatchObject({ valor: 3, fincas: 2, ruta: null, anterior: null });
    expect(ind(t, 'inv_nacimientos')).toMatchObject({ valor: 1 });
    expect(ind(t, 'inv_peso_prom')).toMatchObject({ valor: 350, n: 2 });
    expect(ind(t, 'inv_peso_prom').limitacion).toMatch(/1 animal sin pesaje/);
    expect(ind(t, 'fin_ingresos')).toMatchObject({ valor: 1_500_000, anterior: 250_000, variacion: 500 });
    expect(ind(t, 'fin_resultado').valor).toBe(900_000);
    expect(ind(t, 'fin_margen')).toMatchObject({ valor: 60, unidad: '%' }); // 900.000 ÷ 1.500.000, con sumas
    const uno = (await api(e, 'GET', `/tablero?fincas=${f1}&${q()}`, dueno.token)).body;
    expect(ind(uno, 'inv_activos')).toMatchObject({ valor: 2, fincas: 1, ruta: `/fincas/${f1}/animales` });
    expect(uno.anterior).toEqual(periodoAnterior(desde(), hoy()));
  });

  it('coincide con los módulos para el mismo filtro y período (aceptación 13)', async () => {
    const t = (await api(e, 'GET', `/tablero?fincas=${f1}&${q()}`, dueno.token)).body;
    const res = (await api(e, 'GET', `/fincas/${f1}/ingresos/resumen?${q()}`, dueno.token)).body;
    const ren = (await api(e, 'GET', `/fincas/${f1}/rentabilidad?${q()}`, dueno.token)).body;
    expect(ind(t, 'fin_ingresos').valor).toBe(res.totalCentavos);
    expect(ind(t, 'fin_resultado').valor).toBe(ren.resultadoCentavos);
    expect(ind(t, 'fin_costos').valor).toBe(ren.costosOperacionCentavos);
    const rep = (await api(e, 'GET', `/fincas/${f1}/reproduccion/indicadores?${q()}`, dueno.token)).body;
    expect(ind(t, 'rep_prenez')).toMatchObject({ valor: rep.tasaPrenez.valor, n: rep.tasaPrenez.n });
  });

  it('indicadores sin datos suficientes no se presentan como resultado (aceptación 23)', async () => {
    const t = (await api(e, 'GET', `/tablero?${q()}`, dueno.token)).body;
    expect(ind(t, 'rep_prenez').valor).toBeNull();
    expect(ind(t, 'rep_prenez').limitacion).toBeTruthy();
    expect(ind(t, 'fin_costo_oportunidad')).toMatchObject({ valor: null });
    expect(ind(t, 'fin_costo_oportunidad').limitacion).toMatch(/tasa de oportunidad/);
  });

  it('perfiles: veterinario solo sanidad y reproducción; operario solo tareas y alertas; gerente solo su finca; nadie ve fincas ajenas', async () => {
    const v = (await api(e, 'GET', `/tablero?${q()}`, vet.token)).body;
    expect(v.fincas.map((x: any) => x.id)).toEqual([f1]);
    expect(v.secciones.map((s: any) => s.seccion)).toEqual(['tareas', 'alertas', 'reproduccion', 'sanidad']);
    expect(JSON.stringify(v)).not.toMatch(/fin_|COP/);
    expect((await api(e, 'GET', `/tablero?${q()}`, operario.token)).body.secciones.map((s: any) => s.seccion)).toEqual(['tareas', 'alertas']);
    const g = (await api(e, 'GET', `/tablero?${q()}`, gerente2.token)).body;
    expect(g.fincas.map((x: any) => x.id)).toEqual([f2]);
    expect(ind(g, 'fin_ingresos').valor).toBe(500_000);
    expect((await api(e, 'GET', `/tablero?fincas=${f1}`, gerente2.token)).status).toBe(404);
    expect((await api(e, 'GET', `/tablero?fincas=${f1}`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/tablero?fincas=no-es-id`, dueno.token)).status).toBe(422);
    expect((await api(e, 'GET', `/tablero?desde=2026-05-01&hasta=2026-04-01`, dueno.token)).status).toBe(422);
  });

  it('preferencias personales: no afectan a otras personas ni guardan fincas ajenas', async () => {
    const pref = { secciones: ['finanzas', 'inventario'], ocultos: ['inv_machos'], filtros: [{ nombre: 'Solo T1', fincas: [f1], periodo: 'mes_actual' }], filtroPredeterminado: 'Solo T1' };
    expect((await api(e, 'PUT', '/tablero/preferencias', dueno.token, pref)).status).toBe(200);
    expect((await api(e, 'GET', '/tablero/preferencias', dueno.token)).body).toEqual(pref);
    expect((await api(e, 'GET', '/tablero/preferencias', gerente2.token)).body).toEqual({});
    expect((await api(e, 'PUT', '/tablero/preferencias', gerente2.token, { filtros: [{ nombre: 'X', fincas: [f1], periodo: 'mes_actual' }] })).status).toBe(404);
    expect((await api(e, 'PUT', '/tablero/preferencias', dueno.token, { secciones: ['no_existe'] })).status).toBe(422);
  });
});
