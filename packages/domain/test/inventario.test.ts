import { describe, expect, it } from 'vitest';
import { ajusteInventario, bajoMinimo, entradaInventario, salidaInventario } from '../src/inventario';

describe('costo promedio ponderado', () => {
  it('primera compra fija el promedio; la segunda lo pondera', () => {
    const a = entradaInventario({ existencia: 0, costoPromedioCentavos: null }, 100, 180_000_00); // 100 kg a $1.800
    expect(a.saldo).toEqual({ existencia: 100, costoPromedioCentavos: 180000 });
    const b = entradaInventario(a.saldo, 50, 105_000_00); // 50 kg a $2.100
    expect(b.saldo).toEqual({ existencia: 150, costoPromedioCentavos: 190000 }); // (180.000 + 105.000) / 150 = $1.900
  });
  it('la salida se valora al promedio y no lo cambia', () => {
    const s = salidaInventario({ existencia: 150, costoPromedioCentavos: 190000 }, 60);
    expect(s).toEqual({ saldo: { existencia: 90, costoPromedioCentavos: 190000 }, costoCentavos: 11_400_000, advertencias: [] });
  });
  it('promedios con decimales no acumulan redondeo', () => {
    let s = entradaInventario({ existencia: 0, costoPromedioCentavos: null }, 3, 1000).saldo; // 333,3333 c/u
    expect(s.costoPromedioCentavos).toBe(333.3333);
    expect(salidaInventario(s, 3).costoCentavos).toBe(1000);
    s = entradaInventario(s, 7, 2000).saldo; // (1000 + 2000) / 10
    expect(s.costoPromedioCentavos).toBe(300);
  });
  it('salida sin existencia suficiente: queda negativa con advertencia; la siguiente compra reinicia el promedio', () => {
    const s = salidaInventario({ existencia: 5, costoPromedioCentavos: 200 }, 8);
    expect(s.saldo.existencia).toBe(-3);
    expect(s.advertencias[0]).toMatch(/negativa/);
    expect(entradaInventario(s.saldo, 10, 3000).saldo).toEqual({ existencia: 7, costoPromedioCentavos: 300 });
  });
  it('entrada sin costo no cambia el promedio; sin promedio la salida no tiene costo', () => {
    expect(entradaInventario({ existencia: 10, costoPromedioCentavos: 500 }, 5, null).saldo).toEqual({ existencia: 15, costoPromedioCentavos: 500 });
    expect(salidaInventario({ existencia: 10, costoPromedioCentavos: null }, 2).costoCentavos).toBeNull();
  });
  it('ajuste por conteo físico y stock mínimo', () => {
    expect(ajusteInventario({ existencia: 90, costoPromedioCentavos: 190000 }, 85)).toMatchObject({ diferencia: -5, saldo: { existencia: 85 }, costoCentavos: 950000 });
    expect(bajoMinimo(20, 20)).toBe(true);
    expect(bajoMinimo(21, 20)).toBe(false);
    expect(bajoMinimo(0, null)).toBe(false);
  });
});
