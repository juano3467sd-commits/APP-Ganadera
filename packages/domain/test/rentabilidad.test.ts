import { describe, expect, it } from 'vitest';
import { margenPorcentaje } from '../src/rentabilidad';

describe('margenPorcentaje', () => {
  it('margen porcentual solo con ingresos', () => {
    expect(margenPorcentaje(25, 100)).toBe(25);
    expect(margenPorcentaje(-1, 3)).toBe(-33.33);
    expect(margenPorcentaje(-10, 0)).toBeNull();
  });
});
