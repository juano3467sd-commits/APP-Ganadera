import { describe, expect, it } from 'vitest';
import { repartirCentavos, saldosParticipantes, validarParticipacion } from '../src/costos';

describe('reparto de costos', () => {
  it('por número de animales: la suma es exacta aunque no sea divisible', () => {
    const r = repartirCentavos(100_000, [{ id: 'a', peso: 1 }, { id: 'b', peso: 1 }, { id: 'c', peso: 1 }]);
    expect(r.map((x) => x.centavos).sort()).toEqual([33333, 33333, 33334]);
    expect(r.reduce((s, x) => s + x.centavos, 0)).toBe(100_000);
  });
  it('por peso vivo; sin peso no recibe parte', () => {
    const r = repartirCentavos(1_000_000, [{ id: 'a', peso: 300 }, { id: 'b', peso: 450 }, { id: 'c', peso: 0 }]);
    expect(r).toEqual([{ id: 'a', centavos: 400_000 }, { id: 'b', centavos: 600_000 }]);
    expect(repartirCentavos(100, [])).toEqual([]);
  });
});

describe('participación de propietarios', () => {
  it('por porcentaje debe sumar 100 %', () => {
    expect(validarParticipacion([{ nombre: 'Juan', porcentaje: 60 }, { nombre: 'Ana', porcentaje: 40 }])).toEqual({ porcentajes: [60, 40] });
    expect(validarParticipacion([{ nombre: 'Juan', porcentaje: 60 }, { nombre: 'Ana', porcentaje: 30 }])).toEqual({ error: 'Los porcentajes deben sumar 100 % (suman 90 %).' });
    expect(validarParticipacion([{ nombre: 'A', porcentaje: 33.3333 }, { nombre: 'B', porcentaje: 33.3333 }, { nombre: 'C', porcentaje: 33.3334 }])).toHaveProperty('porcentajes');
  });
  it('por monto exacto: los porcentajes salen de los montos; no se mezclan métodos ni se repiten nombres', () => {
    expect(validarParticipacion([{ nombre: 'Juan', montoCentavos: 300 }, { nombre: 'Ana', montoCentavos: 100 }])).toEqual({ porcentajes: [75, 25] });
    expect(validarParticipacion([{ nombre: 'Juan', montoCentavos: 300 }, { nombre: 'Ana', porcentaje: 25 }])).toHaveProperty('error');
    expect(validarParticipacion([{ nombre: 'Juan', porcentaje: 50 }, { nombre: 'juan ', porcentaje: 50 }])).toEqual({ error: 'Cada participante aparece una sola vez.' });
  });
  it('saldo de cada participante: parte del total frente a lo que pagó', () => {
    const s = saldosParticipantes(1_000_000, [{ id: 'j', porcentaje: 60 }, { id: 'a', porcentaje: 40 }], new Map([['j', 1_000_000]]));
    expect(s).toEqual([
      { id: 'j', porcentaje: 60, parteCentavos: 600_000, pagadoCentavos: 1_000_000, saldoCentavos: 400_000 },
      { id: 'a', porcentaje: 40, parteCentavos: 400_000, pagadoCentavos: 0, saldoCentavos: -400_000 },
    ]);
  });
});
