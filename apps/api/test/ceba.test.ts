/** Fase 2 · Ceba (§10): ciclo, GDP del ciclo, clases configurables, proyección, lote, precios con permiso de finanzas, permisos e idempotencia. */
import { diaLocal } from '@ganadera/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string;
let A1: string, A2: string, A3: string, A4: string;
// Instante a las 00:30 de Colombia de ese día: su fecha (slice) coincide con el día de la finca a cualquier hora en que corra la prueba.
const haceDias = (n: number) => `${diaLocal(new Date(Date.now() - n * 86_400_000), 'America/Bogota')}T05:30:00Z`;
const iniciar = (id: string, token: string, body: Record<string, unknown>) => api(e, 'POST', `/animales/${id}/ceba`, token, body);
const pesar = (id: string, kg: number, dias: number) => api(e, 'POST', `/animales/${id}/pesajes`, dueno.token, { kg, ocurridoEn: haceDias(dias) });
const ficha = async (id: string, u: Usuario = dueno) => (await api(e, 'GET', `/animales/${id}/ceba`, u.token)).body;

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño ceba');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'C1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  const alta = async (ide: string) =>
    (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo: 'M', castrado: true, fechaNacimiento: '2024-06-01', origen: 'inventario_inicial', fechaIngreso: haceDias(200).slice(0, 10) })).body.id;
  A1 = await alta('7010'); A2 = await alta('7020'); A3 = await alta('7030'); A4 = await alta('7040');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'CB', nombre: 'Ceba 1', sistema: 'ceba' })).body.id;
  await api(e, 'POST', `/lotes/${L}/animales`, dueno.token, { animalIds: [A1, A2, A3], ocurridoEn: haceDias(150) });
});
afterAll(async () => e?.cerrar());

describe('Inicio del ciclo y permisos', () => {
  it('veterinario y operario consultan pero no inician ceba (matriz: ceba L)', async () => {
    expect((await iniciar(A1, operario.token, { ocurridoEn: haceDias(90), origen: 'compra', sistemaAlimentacion: 'pastoreo' })).status).toBe(403);
    expect((await iniciar(A1, vet.token, { ocurridoEn: haceDias(90), origen: 'compra', sistemaAlimentacion: 'pastoreo' })).status).toBe(403);
  });
  it('otra cuenta → 404', async () => {
    expect((await iniciar(A1, otro.token, { ocurridoEn: haceDias(90), origen: 'compra', sistemaAlimentacion: 'pastoreo' })).status).toBe(404);
    expect((await api(e, 'GET', `/animales/${A1}/ceba`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f1}/ceba`, otro.token)).status).toBe(404);
  });
  it('validaciones: fecha objetivo posterior al ingreso, sin fecha futura', async () => {
    expect((await iniciar(A1, dueno.token, { ocurridoEn: haceDias(90), origen: 'compra', sistemaAlimentacion: 'pastoreo', fechaObjetivo: haceDias(100).slice(0, 10) })).body.error).toBe('fecha_objetivo_invalida');
    expect((await iniciar(A1, dueno.token, { ocurridoEn: new Date(Date.now() + 3 * 86_400_000).toISOString(), origen: 'compra', sistemaAlimentacion: 'pastoreo' })).body.error).toBe('fecha_futura');
  });
  it('la dirección inicia con peso de entrada (queda como pesaje) y precio de compra; no hay dos ciclos activos', async () => {
    const r = await iniciar(A1, dueno.token, { ocurridoEn: haceDias(90), origen: 'compra', sistemaAlimentacion: 'pastoreo_suplementado', pesoEntradaKg: 300, precioCompraCentavos: 270_000_000, pesoObjetivoKg: 450, pesoMinimoVentaKg: 420 });
    expect(r.status).toBe(201);
    const a = (await api(e, 'GET', `/animales/${A1}`, dueno.token)).body;
    expect(a.historial.filter((h: any) => h.tipo === 'pesaje')).toHaveLength(1);
    const ev = a.historial.find((h: any) => h.tipo === 'ceba');
    expect(ev.datos.accion).toBe('inicio');
    expect(JSON.stringify(ev.datos)).not.toMatch(/precio/i); // el historial no lleva datos financieros
    expect((await iniciar(A1, dueno.token, { ocurridoEn: haceDias(10), origen: 'otro', sistemaAlimentacion: 'pastoreo' })).body.error).toBe('ceba_activa');
  });
});

describe('GDP del ciclo, clase y proyección', () => {
  it('GDP acumulada y del período solo con pesajes del ciclo; proyección como estimación', async () => {
    await pesar(A1, 280, 120); // anterior al ingreso: no cuenta para el ciclo
    await pesar(A1, 330, 30);
    await pesar(A1, 345, 0);
    const c = (await ficha(A1)).activo;
    expect(c.analisis.pesoEntrada.kg).toBe(300);
    expect(c.analisis.gananciaKg).toBe(45);
    expect(c.analisis.gdp).toEqual({ acumulada: 0.5, periodo: 0.5 });
    expect(c.analisis.clase.codigo).toBe('media');
    expect(c.analisis.proyeccion.estado).toBe('proyectado');
    expect(c.analisis.proyeccion.diasParaObjetivo).toBe(210);
    expect(c.analisis.proyeccion.limitacion).toMatch(/Estimación/);
    expect(c.analisis.alcanzaPesoMinimoVenta).toBe(false);
    expect(c.analisis.ultimoPesoArrobas).toBe(27.6);
  });
  it('clases configurables por la dirección: rangos superpuestos se rechazan y la clasificación cambia', async () => {
    expect((await api(e, 'PUT', `/cuentas/${dueno.cuentaId}/clases-gdp`, dueno.token, { bajaMax: 0.6, mediaMax: 0.5 })).body.error).toBe('clases_invalidas');
    expect((await api(e, 'PUT', `/cuentas/${dueno.cuentaId}/clases-gdp`, vet.token, { bajaMax: 0.4, mediaMax: 0.7 })).status).toBe(403);
    expect((await api(e, 'PUT', `/cuentas/${dueno.cuentaId}/clases-gdp`, dueno.token, { bajaMax: 0.5, mediaMax: 0.8 })).status).toBe(200);
    const c = (await ficha(A1)).activo;
    expect(c.analisis.clase.codigo).toBe('baja');
    expect(c.analisis.sugerencias.join(' ')).toMatch(/protocolo alimentario/);
    await api(e, 'PUT', `/cuentas/${dueno.cuentaId}/clases-gdp`, dueno.token, { bajaMax: 0.3, mediaMax: 0.55 });
  });
});

describe('Información financiera (§5.1)', () => {
  it('veterinario y operario no ven precio de compra ni valor estimado; no consultan ni registran precios de mercado', async () => {
    for (const u of [vet, operario]) {
      const c = (await ficha(A1, u)).activo;
      expect(c.precioCompraCentavos).toBeNull();
      expect(c.valorEstimadoCentavos).toBeNull();
      expect((await api(e, 'GET', `/fincas/${f1}/precios-mercado`, u.token)).status).toBe(403);
      expect((await api(e, 'POST', `/fincas/${f1}/precios-mercado`, u.token, { fecha: haceDias(0).slice(0, 10), precioKgCentavos: 1_000_000, fuente: 'Subasta' })).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/ceba`, u.token)).body.precioMercado).toBeNull();
    }
    expect((await iniciar(A2, vet.token, { ocurridoEn: haceDias(60), origen: 'compra', sistemaAlimentacion: 'pastoreo', precioCompraCentavos: 1 })).status).toBe(403);
  });
  it('la dirección registra el precio de mercado manual y ve el valor estimado (último peso × precio)', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/precios-mercado`, dueno.token, { fecha: haceDias(0).slice(0, 10), precioKgCentavos: 980_000, fuente: 'Subasta regional' })).status).toBe(201);
    const c = (await ficha(A1)).activo;
    expect(c.precioCompraCentavos).toBe(270_000_000);
    expect(c.valorEstimadoCentavos).toBe(345 * 980_000);
    expect((await api(e, 'GET', `/fincas/${f1}/ceba`, dueno.token)).body.precioMercado.fuente).toBe('Subasta regional');
  });
});

describe('Lote: promedio, comparación y limitaciones', () => {
  it('iniciar ceba para el lote omite al que ya tiene ciclo', async () => {
    const r = await api(e, 'POST', `/lotes/${L}/ceba`, dueno.token, { ocurridoEn: haceDias(60), origen: 'nacido_finca', sistemaAlimentacion: 'pastoreo' });
    expect(r.status).toBe(201);
    expect(r.body.iniciados).toBe(2);
    expect(r.body.omitidos).toEqual([{ ide: '7010', motivo: 'Ya tiene un ciclo de ceba activo.' }]);
  });
  it('promedio de GDP solo con quienes tienen datos, comparación individual y limitación', async () => {
    await pesar(A2, 280, 60); await pesar(A2, 316, 0); // 0,6
    await pesar(A3, 290, 59); // un solo pesaje del ciclo
    const r = (await api(e, 'GET', `/fincas/${f1}/ceba`, vet.token)).body;
    const g = r.lotes.find((x: any) => x.lote?.codigo === 'CB');
    expect(g.resumen.n).toBe(3);
    expect(g.resumen.nConGdp).toBe(2);
    expect(g.resumen.gdpPromedio).toBe(0.55);
    expect(g.resumen.limitacion).toMatch(/2 de 3/);
    const a1 = g.animales.find((x: any) => x.ide === '7010');
    expect(a1.frenteAlLote).toEqual({ kgDia: -0.05, porcentaje: -9.1 });
    expect(g.animales.find((x: any) => x.ide === '7030').analisis.gdpLimitacion).toBeTruthy();
  });
});

describe('Ajustes, cierre e inmutabilidad', () => {
  it('ajustar objetivos con versión; versión vieja → 409; el operario no ajusta', async () => {
    const c = (await ficha(A1)).activo;
    expect((await api(e, 'PATCH', `/ceba/${c.id}`, operario.token, { version: c.version, pesoObjetivoKg: 460 })).status).toBe(403);
    expect((await api(e, 'PATCH', `/ceba/${c.id}`, dueno.token, { version: c.version, pesoObjetivoKg: 460, sistemaAlimentacion: 'semiestabulado' })).status).toBe(200);
    expect((await api(e, 'PATCH', `/ceba/${c.id}`, dueno.token, { version: c.version, pesoObjetivoKg: 470 })).body.error).toBe('version_desactualizada');
    const n = (await ficha(A1)).activo;
    expect(n.pesoObjetivoKg).toBe(460);
    const aud = await e.admin.query(`SELECT valores_anteriores AS anteriores FROM auditoria WHERE entidad_id = $1 AND accion = 'actualizar_ceba'`, [c.id]);
    expect(aud.rows[0].anteriores.pesoObjetivoKg).toBe(450);
  });
  it('la venta se cierra desde el módulo de ventas; otros cierres con motivo; un ciclo cerrado no cambia', async () => {
    const c = (await ficha(A3)).activo;
    expect((await api(e, 'POST', `/ceba/${c.id}/cerrar`, dueno.token, { fecha: haceDias(0).slice(0, 10), motivo: 'venta' })).body.error).toBe('venta_en_ventas');
    expect((await api(e, 'POST', `/ceba/${c.id}/cerrar`, dueno.token, { fecha: haceDias(0).slice(0, 10), motivo: 'descarte', detalle: 'Cojera crónica' })).status).toBe(200);
    const f = await ficha(A3);
    expect(f.activo).toBeNull();
    expect(f.anteriores[0]).toMatchObject({ estado: 'cerrado', motivoCierre: 'descarte' });
    expect((await api(e, 'PATCH', `/ceba/${c.id}`, dueno.token, { version: f.anteriores[0].version, pesoObjetivoKg: 400 })).body.error).toBe('ceba_cerrada');
    // Puede iniciar un nuevo ciclo después.
    expect((await iniciar(A3, dueno.token, { ocurridoEn: haceDias(0), origen: 'otro', sistemaAlimentacion: 'estabulado' })).status).toBe(201);
  });
  it('en la base: el ingreso no se reescribe, un ciclo cerrado no cambia y nada se borra', async () => {
    const c = (await ficha(A1)).activo;
    await expect(e.admin.query(`UPDATE ceba_ciclo SET fecha_ingreso = fecha_ingreso - 1 WHERE id = $1`, [c.id])).rejects.toThrow(/no se modifican/);
    const cerrado = (await ficha(A3)).anteriores[0];
    await expect(e.admin.query(`UPDATE ceba_ciclo SET observaciones = 'x' WHERE id = $1`, [cerrado.id])).rejects.toThrow(/cerrado/);
    await expect(e.admin.query('DELETE FROM ceba_ciclo WHERE id = $1', [c.id])).rejects.toThrow();
    await expect(e.admin.query('DELETE FROM precio_mercado')).rejects.toThrow();
  });
});

describe('Idempotencia y operación sin conexión', () => {
  it('reintento con el mismo operationId no duplica', async () => {
    const body = { operationId: uuidv7(), ocurridoEn: haceDias(5), origen: 'compra', sistemaAlimentacion: 'pastoreo', pesoEntradaKg: 250 };
    const [x, y] = await Promise.all([iniciar(A4, dueno.token, body), iniciar(A4, dueno.token, body)]);
    expect(x.body.id).toBe(y.body.id);
    expect((await iniciar(A4, dueno.token, body)).body.repetida).toBe(true);
    const n = await e.admin.query('SELECT count(*)::int AS n FROM ceba_ciclo WHERE animal_id = $1', [A4]);
    expect(n.rows[0].n).toBe(1);
    const p = await e.admin.query('SELECT count(*)::int AS n FROM pesaje WHERE animal_id = $1', [A4]);
    expect(p.rows[0].n).toBe(1);
  });
  it('ceba.iniciar sin conexión conserva la fecha real; el operario es rechazado por permisos', async () => {
    const c = (await ficha(A4)).activo;
    await api(e, 'POST', `/ceba/${c.id}/cerrar`, dueno.token, { fecha: haceDias(0).slice(0, 10), motivo: 'otro' });
    const op = (u: Usuario) => ({ operationId: uuidv7(), tipo: 'ceba.iniciar', fincaId: f1, ocurridoEn: haceDias(2), registradoEn: haceDias(1), payload: { id: uuidv7(), animalId: A4, origen: 'otro', sistemaAlimentacion: 'pastoreo' } });
    expect((await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op(operario)] })).body.resultados[0].estado).toBe('rechazada');
    const o = op(dueno);
    expect((await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: false });
    expect((await api(e, 'POST', '/sync/push', dueno.token, { operaciones: [o] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: true });
    expect((await ficha(A4)).activo.fechaIngreso).toBe(new Date(Date.parse(o.ocurridoEn) - 5 * 3600_000).toISOString().slice(0, 10));
  });
});
