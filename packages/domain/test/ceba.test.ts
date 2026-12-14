import { describe, expect, it } from 'vitest';
import { analizarCeba, clasesDesdeLimites, frenteAlLote, resumenLoteCeba, validarLimitesGdp } from '../src/ceba';

const clases = clasesDesdeLimites(0.3, 0.55);
const ciclo = (o: Partial<Parameters<typeof analizarCeba>[0]> = {}) => ({ fechaIngreso: '2026-01-01', pesoObjetivoKg: null, fechaObjetivo: null, pesoMinimoVentaKg: null, ...o });

describe('clases de GDP configurables', () => {
  it('predeterminadas: 0,30 es baja; 0,31 media; 0,55 media; 0,56 alta', () => {
    const a = (kg: number) => analizarCeba(ciclo(), [{ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-04-11', kg: 300 + kg * 100 }], '2026-04-11', clases).clase!.codigo;
    expect(a(0.3)).toBe('baja'); expect(a(0.31)).toBe('media'); expect(a(0.55)).toBe('media'); expect(a(0.56)).toBe('alta');
  });
  it('límites propios válidos y rechazo de rangos superpuestos o vacíos', () => {
    expect(validarLimitesGdp(0.4, 0.7)).toBeNull();
    expect(validarLimitesGdp(0.6, 0.5)).toMatch(/mayor/);
    expect(validarLimitesGdp(0.5, 0.5)).toMatch(/mayor/);
    expect(validarLimitesGdp(0, 0.5)).toMatch(/mayor que 0/);
    expect(clasesDesdeLimites(0.4, 0.7)[1]).toEqual({ codigo: 'media', nombre: 'Media', minExclusivo: 0.4, maxInclusivo: 0.7 });
  });
});

describe('análisis del ciclo', () => {
  const pesajes = [
    { fecha: '2025-12-01', kg: 280 }, // antes del ingreso: no cuenta
    { fecha: '2026-01-01', kg: 300 }, { fecha: '2026-03-02', kg: 330 }, { fecha: '2026-04-01', kg: 345 },
  ];
  it('GDP acumulada y del período solo con pesajes del ciclo; ganancia y días', () => {
    const a = analizarCeba(ciclo(), pesajes, '2026-04-11', clases);
    expect(a.pesoEntrada).toEqual({ fecha: '2026-01-01', kg: 300 });
    expect(a.gananciaKg).toBe(45);
    expect(a.gdp).toEqual({ acumulada: 0.5, periodo: 0.5 }); // 45/90 y 15/30
    expect(a.diasEnCeba).toBe(100);
    expect(a.clase?.codigo).toBe('media');
  });
  it('proyección al peso objetivo (estimación) y peso en la fecha objetivo', () => {
    const a = analizarCeba(ciclo({ pesoObjetivoKg: 450, fechaObjetivo: '2026-09-01' }), pesajes, '2026-04-11', clases);
    expect(a.proyeccion.estado).toBe('proyectado');
    expect(a.proyeccion.diasParaObjetivo).toBe(210); // (450-345)/0,5
    expect(a.proyeccion.fechaProyectada).toBe('2026-10-28');
    expect(a.proyeccion.pesoEnFechaObjetivo).toBe(421.5); // 345 + 0,5 × 153
    expect(a.proyeccion.aTiempo).toBe(false);
    expect(a.proyeccion.limitacion).toMatch(/Estimación/);
    expect(a.sugerencias.join(' ')).toMatch(/no llega al peso objetivo/);
  });
  it('objetivo alcanzado y peso mínimo de venta', () => {
    const a = analizarCeba(ciclo({ pesoObjetivoKg: 340, pesoMinimoVentaKg: 340 }), pesajes, '2026-04-11', clases);
    expect(a.proyeccion.estado).toBe('alcanzado');
    expect(a.alcanzaPesoMinimoVenta).toBe(true);
  });
  it('sin datos suficientes no proyecta ni clasifica, e informa la limitación', () => {
    const a = analizarCeba(ciclo({ pesoObjetivoKg: 450 }), [{ fecha: '2026-01-01', kg: 300 }], '2026-01-20', clases);
    expect(a.gdp).toBeNull(); expect(a.clase).toBeNull();
    expect(a.gdpLimitacion).toBeTruthy();
    expect(a.proyeccion.estado).toBe('sin_datos');
    expect(a.gananciaKg).toBeNull();
  });
  it('pérdida de peso: no proyecta, sugiere revisar; GDP baja sugiere revisar el protocolo alimentario sin prescribir', () => {
    const a = analizarCeba(ciclo({ pesoObjetivoKg: 450 }), [{ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-02-01', kg: 295 }], '2026-02-02', clases);
    expect(a.proyeccion.estado).toBe('sin_datos');
    expect(a.clase?.codigo).toBe('baja');
    expect(a.sugerencias.join(' ')).toMatch(/protocolo alimentario/);
    expect(a.sugerencias.join(' ')).toMatch(/Perdió peso/);
    expect(a.sugerencias.join(' ')).not.toMatch(/\d+ ?kg de/); // no recomienda cantidades de alimento
  });
  it('sugiere pesar tras 45 días sin pesaje', () => {
    const a = analizarCeba(ciclo(), [{ fecha: '2026-01-01', kg: 300 }], '2026-02-20', clases);
    expect(a.diasDesdeUltimoPesaje).toBe(50);
    expect(a.sugerencias.join(' ')).toMatch(/Sin pesaje hace 50 días/);
  });
});

describe('lote', () => {
  const an = (inicial: number, final: number) => analizarCeba(ciclo(), [{ fecha: '2026-01-01', kg: inicial }, { fecha: '2026-04-11', kg: final }], '2026-04-11', clases);
  it('promedio solo con quienes tienen GDP e informa cuántos faltan; sugiere separar sin mover', () => {
    const sinGdp = analizarCeba(ciclo(), [{ fecha: '2026-01-01', kg: 300 }], '2026-04-11', clases);
    const r = resumenLoteCeba([an(300, 320), an(300, 345), an(300, 370), an(300, 380), sinGdp], clases);
    expect(r.n).toBe(5); expect(r.nConGdp).toBe(4);
    expect(r.gdpPromedio).toBe(0.538); // (0,2+0,45+0,7+0,8)/4 = 0,5375
    expect(r.porClase).toEqual({ baja: 1, media: 1, alta: 2 });
    expect(r.limitacion).toMatch(/4 de 5/);
    expect(r.sugerencia).toMatch(/La app no los mueve/);
    expect(frenteAlLote(0.7, 0.5)).toEqual({ kgDia: 0.2, porcentaje: 40 });
    expect(frenteAlLote(null, 0.5)).toBeNull();
  });
  it('sin pesajes suficientes no hay promedio', () => {
    const r = resumenLoteCeba([analizarCeba(ciclo(), [], '2026-01-02', clases)], clases);
    expect(r.gdpPromedio).toBeNull(); expect(r.limitacion).toMatch(/Ningún animal/);
  });
});
