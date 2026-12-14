import { describe, expect, it } from 'vitest';
import { advertenciasPesaje, calcularCategoria, edadMeses } from '../src/categoria';

describe('Categorías por sexo, edad, castración y partos', () => {
  const al = '2026-12-14';
  it('edad en meses completos', () => {
    expect(edadMeses('2025-12-14', al)).toBe(12);
    expect(edadMeses('2025-12-15', al)).toBe(11);
    expect(edadMeses('2027-01-01', al)).toBe(0);
  });
  it('hembras', () => {
    expect(calcularCategoria({ sexo: 'H', fechaNacimiento: '2026-06-01', al, castrado: false, partos: 0 })).toBe('ternera');
    expect(calcularCategoria({ sexo: 'H', fechaNacimiento: '2025-06-01', al, castrado: false, partos: 0 })).toBe('novilla_levante');
    expect(calcularCategoria({ sexo: 'H', fechaNacimiento: '2023-06-01', al, castrado: false, partos: 0 })).toBe('novilla_vientre');
    expect(calcularCategoria({ sexo: 'H', fechaNacimiento: '2023-06-01', al, castrado: false, partos: 1 })).toBe('vaca');
  });
  it('machos: castrado o entero', () => {
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: '2026-06-01', al, castrado: false, partos: 0 })).toBe('ternero');
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: '2025-06-01', al, castrado: true, partos: 0 })).toBe('macho_levante');
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: '2023-06-01', al, castrado: true, partos: 0 })).toBe('novillo');
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: '2023-06-01', al, castrado: false, partos: 0 })).toBe('toro');
  });
  it('sin fecha de nacimiento no inventa edad', () => {
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: null, al, castrado: false, partos: 0 })).toBe('sin_edad');
  });
  it('umbrales configurables', () => {
    expect(calcularCategoria({ sexo: 'M', fechaNacimiento: '2026-03-01', al, castrado: false, partos: 0, umbrales: { mesesTernero: 8, mesesLevante: 20 } })).toBe('macho_levante');
  });
});

describe('Advertencias de pesaje (no bloquean)', () => {
  it('normal sin advertencias', () => {
    expect(advertenciasPesaje({ kg: 345, fecha: '2026-04-01', anterior: { kg: 300, fecha: '2026-01-01' } })).toEqual([]);
  });
  it('ganancia improbable y duplicado probable', () => {
    expect(advertenciasPesaje({ kg: 400, fecha: '2026-01-11', anterior: { kg: 300, fecha: '2026-01-01' } })[0]).toMatch(/alta/);
    expect(advertenciasPesaje({ kg: 300, fecha: '2026-01-01', anterior: { kg: 300, fecha: '2026-01-01' } })[0]).toMatch(/duplicado/);
  });
});
