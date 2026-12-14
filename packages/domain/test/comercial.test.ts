import { describe, expect, it } from 'vitest';
import { valorarAnimales } from '../src/comercial';

describe('valorarAnimales (§15)', () => {
  it('por kilogramo: cada animal al centavo y precio efectivo por kg con gastos', () => {
    const v = valorarAnimales({ modalidad: 'kg', precioUnitarioCentavos: 950000, pesosKg: [250, 300.5], gastosCentavos: 30_000_000 });
    if ('error' in v) throw new Error(v.error);
    expect(v.precios).toEqual([237_500_000, 285_475_000]);
    expect(v.totalAnimalesCentavos).toBe(522_975_000);
    expect(v.gastos.reduce((s, g) => s + g, 0)).toBe(30_000_000);
    expect(v.gastos[0]).toBe(Math.round(30_000_000 * 237_500_000 / 522_975_000));
    expect(v.pesoTotalKg).toBe(550.5);
    expect(v.precioKgEfectivoCentavos).toBe(Math.round(552_975_000 / 550.5));
  });
  it('por arroba usa 12,5 kg', () => {
    const v = valorarAnimales({ modalidad: 'arroba', precioUnitarioCentavos: 12_000_000, pesosKg: [250] });
    if ('error' in v) throw new Error(v.error);
    expect(v.precios).toEqual([240_000_000]); // 20 @ × $120.000
  });
  it('por kg o arroba no inventa pesos faltantes', () => {
    expect(valorarAnimales({ modalidad: 'kg', precioUnitarioCentavos: 900000, pesosKg: [250, null] })).toEqual({ error: expect.stringMatching(/peso de cada animal/) });
    expect(valorarAnimales({ modalidad: 'arroba', pesosKg: [250] })).toEqual({ error: expect.stringMatching(/arroba/) });
  });
  it('precio total: por peso si todos están pesados; si no, por partes iguales', () => {
    const a = valorarAnimales({ modalidad: 'total', precioTotalCentavos: 100_000_000, pesosKg: [100, 300] });
    if ('error' in a) throw new Error(a.error);
    expect(a.precios).toEqual([25_000_000, 75_000_000]);
    const b = valorarAnimales({ modalidad: 'total', precioTotalCentavos: 100, pesosKg: [100, null, 50] });
    if ('error' in b) throw new Error(b.error);
    expect(b.precios).toEqual([34, 33, 33]);
    expect(b.pesoTotalKg).toBeNull();
    expect(b.precioKgEfectivoCentavos).toBeNull();
  });
  it('rechaza listas vacías y pesos no positivos', () => {
    expect('error' in valorarAnimales({ modalidad: 'total', precioTotalCentavos: 1, pesosKg: [] })).toBe(true);
    expect('error' in valorarAnimales({ modalidad: 'total', precioTotalCentavos: 1, pesosKg: [0] })).toBe(true);
  });
});

import { evaluarRestriccionesVenta } from '../src/comercial';
describe('evaluarRestriccionesVenta (§11.1)', () => {
  const retiro = { tipo: 'retiro_carne' as const, mensaje: 'Retiro de carne vigente hasta el 20/12/2026.' };
  it('retiro de carne a frigorífico y cuarentena bloquean; lo demás requiere autorización', () => {
    expect(evaluarRestriccionesVenta([retiro], 'frigorifico')).toEqual({ bloqueos: [expect.stringMatching(/frigorífico/)], autorizables: [] });
    expect(evaluarRestriccionesVenta([retiro], 'finca')).toEqual({ bloqueos: [], autorizables: [retiro.mensaje] });
    const r = evaluarRestriccionesVenta([{ tipo: 'cuarentena', mensaje: 'En cuarentena: ingreso.' }, { tipo: 'enfermedad_activa', mensaje: 'Enfermedad sospechada: fiebre.' }], 'persona');
    expect(r.bloqueos).toHaveLength(1);
    expect(r.autorizables).toEqual(['Enfermedad sospechada: fiebre.']);
    expect(evaluarRestriccionesVenta([], 'frigorifico')).toEqual({ bloqueos: [], autorizables: [] });
  });
});
