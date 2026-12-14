import { describe, expect, it } from 'vitest';
import { calcularAforo, calcularCarga, evaluarCapacidad, sugerirRotacion } from '../src/potreros';

describe('Carga de un lote en UGG', () => {
  it('suma pesos / 450 kg', () => {
    expect(calcularCarga({ animales: 2, pesos: [225, 225] })).toEqual({ animales: 2, animalesConPeso: 2, ugg: 1, uggParcial: false });
  });
  it('marca la carga como parcial si faltan pesos (no la presenta como definitiva)', () => {
    const c = calcularCarga({ animales: 3, pesos: [450, null, 300] });
    expect(c.ugg).toBe(1.67);
    expect(c.uggParcial).toBe(true);
  });
  it('sin pesos no inventa UGG', () => {
    expect(calcularCarga({ animales: 4, pesos: [null, null, null, null] }).ugg).toBeNull();
  });
  it('UGG configurable (400 kg)', () => {
    expect(calcularCarga({ animales: 1, pesos: [400] }, 400).ugg).toBe(1);
  });
});

describe('Capacidad del potrero', () => {
  it('UGG/ha: 4 ha × 1,5 = 6 UGG', () => {
    const r = evaluarCapacidad({ metodo: 'ugg_ha', valor: 1.5, areaHa: 4 }, calcularCarga({ animales: 14, pesos: Array(14).fill(225) }));
    expect(r.ok && r.valor).toMatchObject({ maximo: 6, unidad: 'ugg', actual: 7, excede: true, porcentaje: 116.7 });
  });
  it('ha/animal: 10 ha a 0,8 ha/animal = 12 animales', () => {
    const r = evaluarCapacidad({ metodo: 'ha_animal', valor: 0.8, areaHa: 10 }, calcularCarga({ animales: 12, pesos: [] }));
    expect(r.ok && r.valor).toMatchObject({ maximo: 12, excede: false, porcentaje: 100 });
  });
  it('número fijo de animales', () => {
    const r = evaluarCapacidad({ metodo: 'animales', valor: 10, areaHa: null }, calcularCarga({ animales: 11, pesos: [] }));
    expect(r.ok && r.valor.excede).toBe(true);
  });
  it('sin capacidad o sin área informa la limitación', () => {
    expect(evaluarCapacidad({ metodo: null, valor: null, areaHa: 3 }, calcularCarga({ animales: 1, pesos: [300] })).ok).toBe(false);
    expect(evaluarCapacidad({ metodo: 'ugg_ha', valor: 1, areaHa: null }, calcularCarga({ animales: 1, pesos: [300] })).ok).toBe(false);
  });
  it('UGG/ha sin pesos: no calcula porcentaje y lo advierte', () => {
    const r = evaluarCapacidad({ metodo: 'ugg_ha', valor: 1, areaHa: 3 }, calcularCarga({ animales: 5, pesos: [null, null, null, null, null] }));
    expect(r.ok && r.valor).toMatchObject({ actual: null, porcentaje: null });
    expect(r.ok && r.valor.limitacion).toMatch(/Ningún animal/);
  });
  it('UGG/ha con pesos parciales advierte que la carga real es mayor', () => {
    const r = evaluarCapacidad({ metodo: 'ugg_ha', valor: 1, areaHa: 3 }, calcularCarga({ animales: 3, pesos: [450, null, null] }));
    expect(r.ok && r.valor.limitacion).toMatch(/1 de 3/);
  });
});

describe('Aforo (método del marco)', () => {
  const base = { muestrasKg: [2, 2.5, 3, 2.5, 2.5], areaMarcoM2: 1, porcentajeMateriaSeca: 20, porcentajeUtilizacion: 50, areaHa: 4 };
  it('calcula materia seca, oferta, UGG-día, capacidad y duración', () => {
    const r = calcularAforo({ ...base, diasOcupacion: 5, uggLote: 20 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.forrajeVerdeKgM2).toBe(2.5);
    expect(r.valor.materiaSecaKgHa).toBe(5000);
    expect(r.valor.ofertaKgMs).toBe(10000);
    expect(r.valor.consumoUggKgMsDia).toBe(13.5);
    expect(r.valor.uggDia).toBe(740.7);
    expect(r.valor.capacidadUgg).toBe(148.15);
    expect(r.valor.duracionDias).toBe(37);
    expect(r.valor.advertencias).toEqual([]);
  });
  it('marco de 0,25 m² escala a m²', () => {
    const r = calcularAforo({ ...base, muestrasKg: [0.5, 0.5, 0.5, 0.5, 0.5], areaMarcoM2: 0.25 });
    expect(r.ok && r.valor.forrajeVerdeKgM2).toBe(2);
  });
  it('exige al menos 3 muestras y datos válidos', () => {
    expect(calcularAforo({ ...base, muestrasKg: [2, 3] }).ok).toBe(false);
    expect(calcularAforo({ ...base, areaHa: 0 }).ok).toBe(false);
    expect(calcularAforo({ ...base, porcentajeMateriaSeca: 0 }).ok).toBe(false);
    expect(calcularAforo({ ...base, muestrasKg: [1, -1, 2] }).ok).toBe(false);
  });
  it('advierte datos fuera de rango o pocas muestras sin bloquear', () => {
    const r = calcularAforo({ ...base, muestrasKg: [2, 2, 2], porcentajeMateriaSeca: 60, porcentajeUtilizacion: 80 });
    expect(r.ok && r.valor.advertencias.length).toBe(3);
  });
});

describe('Sugerencia de rotación (no ejecuta movimientos)', () => {
  const hoy = '2026-03-20';
  it('ocupado: sugiere salida con los días de ocupación', () => {
    const s = sugerirRotacion({ estado: 'activo', entradaActual: '2026-03-15', ultimaSalida: null, diasOcupacion: 7, diasDescanso: 35, duracionAforo: null, hoy });
    expect(s).toMatchObject({ situacion: 'ocupado', salidaSugerida: '2026-03-22', diasEnSituacion: 5, vencida: false });
  });
  it('usa el aforo si el forraje alcanza menos días', () => {
    const s = sugerirRotacion({ estado: 'activo', entradaActual: '2026-03-15', ultimaSalida: null, diasOcupacion: 7, diasDescanso: 35, duracionAforo: 3, hoy });
    expect(s.salidaSugerida).toBe('2026-03-18');
    expect(s.vencida).toBe(true);
    expect(s.explicacion).toMatch(/aforo/);
  });
  it('descanso hasta completar los días configurados', () => {
    const s = sugerirRotacion({ estado: 'activo', entradaActual: null, ultimaSalida: '2026-03-01', diasOcupacion: 7, diasDescanso: 35, duracionAforo: null, hoy });
    expect(s).toMatchObject({ situacion: 'descanso', disponibleDesde: '2026-04-05', diasEnSituacion: 19 });
  });
  it('disponible al completar el descanso', () => {
    const s = sugerirRotacion({ estado: 'activo', entradaActual: null, ultimaSalida: '2026-01-01', diasOcupacion: 7, diasDescanso: 35, duracionAforo: null, hoy });
    expect(s.situacion).toBe('disponible');
  });
  it('sin configuración no inventa fechas', () => {
    const s = sugerirRotacion({ estado: 'activo', entradaActual: '2026-03-15', ultimaSalida: null, diasOcupacion: null, diasDescanso: null, duracionAforo: null, hoy });
    expect(s.salidaSugerida).toBeNull();
  });
  it('mantenimiento e inactivo', () => {
    expect(sugerirRotacion({ estado: 'mantenimiento', entradaActual: null, ultimaSalida: null, diasOcupacion: 7, diasDescanso: 30, duracionAforo: null, hoy }).situacion).toBe('mantenimiento');
    expect(sugerirRotacion({ estado: 'inactivo', entradaActual: null, ultimaSalida: null, diasOcupacion: 7, diasDescanso: 30, duracionAforo: null, hoy }).situacion).toBe('inactivo');
  });
});
