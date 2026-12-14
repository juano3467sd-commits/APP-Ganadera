import { describe, expect, it } from 'vitest';
import { compararPlanReal, diasAnimal, gdpPromedioPeriodo, planPorAnimalDia, repartirCantidad } from '../src/alimentacion';
import { puede } from '../src/permisos';

describe('plan por animal y día', () => {
  it('según la frecuencia; a voluntad no tiene plan', () => {
    expect(planPorAnimalDia({ alimentoId: 'a', cantidad: 2, frecuencia: 'diaria' })).toBe(2);
    expect(planPorAnimalDia({ alimentoId: 'a', cantidad: 1.5, frecuencia: 'dos_diarias' })).toBe(3);
    expect(planPorAnimalDia({ alimentoId: 'a', cantidad: 2, frecuencia: 'interdiaria' })).toBe(1);
    expect(planPorAnimalDia({ alimentoId: 'a', cantidad: 0.1, frecuencia: 'a_voluntad' })).toBeNull();
  });
});

describe('días-animal', () => {
  it('cuenta la intersección con el período; la asignación cerrada termina el día anterior al cambio', () => {
    expect(diasAnimal([{ animalId: 'x', desde: '2026-01-01', hasta: null }], '2026-01-10', '2026-01-19')).toBe(10);
    expect(diasAnimal([{ animalId: 'x', desde: '2026-01-15', hasta: null }], '2026-01-10', '2026-01-19')).toBe(5);
    expect(diasAnimal([{ animalId: 'x', desde: '2026-01-01', hasta: '2026-01-13' }], '2026-01-10', '2026-01-19')).toBe(3);
    expect(diasAnimal([{ animalId: 'x', desde: '2026-02-01', hasta: null }], '2026-01-10', '2026-01-19')).toBe(0);
  });
});

describe('planificado frente a real', () => {
  const asig = [{ animalId: 'A', desde: '2026-01-01', hasta: null }, { animalId: 'B', desde: '2026-01-01', hasta: '2026-01-06' }];
  it('solo cuenta consumo de animales asignados en esa fecha y de alimentos del protocolo', () => {
    const r = compararPlanReal({
      items: [{ alimentoId: 'conc', cantidad: 2, frecuencia: 'diaria' }, { alimentoId: 'sal', cantidad: 0.1, frecuencia: 'a_voluntad' }],
      asignaciones: asig,
      consumos: [
        { alimentoId: 'conc', animalId: 'A', fecha: '2026-01-02', cantidad: 9, costoCentavos: 1000 },
        { alimentoId: 'conc', animalId: 'B', fecha: '2026-01-03', cantidad: 6, costoCentavos: 600 },
        { alimentoId: 'conc', animalId: 'B', fecha: '2026-01-08', cantidad: 5, costoCentavos: 500 }, // ya no estaba asignado
        { alimentoId: 'heno', animalId: 'A', fecha: '2026-01-02', cantidad: 4, costoCentavos: null },  // fuera del protocolo
      ],
      desde: '2026-01-01', hasta: '2026-01-10',
    });
    expect(r.diasAnimal).toBe(15); // A 10 días + B 5 días
    expect(r.filas[0]).toMatchObject({ planificado: 30, real: 15, diferencia: -15, porcentaje: 50, costoRealCentavos: 1600, limitacion: null });
    expect(r.filas[1]).toMatchObject({ planificado: null, real: 0, porcentaje: null });
    expect(r.filas[1]!.limitacion).toMatch(/a voluntad/);
  });
  it('sin consumo registrado lo dice sin asumir que no se suministró', () => {
    const r = compararPlanReal({ items: [{ alimentoId: 'c', cantidad: 1, frecuencia: 'diaria' }], asignaciones: asig, consumos: [], desde: '2026-01-01', hasta: '2026-01-02' });
    expect(r.filas[0]!.limitacion).toMatch(/no significa/);
  });
});

describe('resultado productivo', () => {
  it('GDP promedio del período con los animales que tienen dos pesajes en él', () => {
    const m = new Map([
      ['A', [{ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-01-31', kg: 318 }]],
      ['B', [{ fecha: '2026-01-01', kg: 280 }]],
    ]);
    expect(gdpPromedioPeriodo(m, '2026-01-01', '2026-01-31')).toEqual({ valor: 0.6, n: 1, total: 2, limitacion: 'GDP con 1 de 2 animales.' });
    expect(gdpPromedioPeriodo(new Map([['B', [{ fecha: '2026-01-01', kg: 280 }]]]), '2026-01-01', '2026-01-31').valor).toBeNull();
  });
});

describe('reparto y permisos', () => {
  it('reparte sin perder cantidad', () => {
    const r = repartirCantidad(10, 3);
    expect(r).toEqual([3.333, 3.333, 3.334]);
    expect(r.reduce((s, x) => s + x, 0)).toBeCloseTo(10, 6);
  });
  it('el operario registra consumo pero no edita protocolos', () => {
    const op = { roles: ['operario'] as const, estadoMembresia: 'activo' as const };
    expect(puede(op, 'alimentacion', 'editar')).toBe(true);
    expect(puede(op, 'protocolos', 'editar')).toBe(false);
  });
});
