import { describe, expect, it } from 'vitest';
import { TIPOS_HALLAZGO, TOPE_CON_CRITICOS, UMBRALES_CALIDAD_PREDETERMINADOS, indicadorCalidad, periodoAvisoCalidad, validarUmbrales, type Hallazgo } from '../src/calidad';

const hz = (tipo: string, id: string): Hallazgo => ({ tipo, entidad: 'animal', entidadId: id, titulo: '', detalle: '', ruta: null });
const ev = { integridad: 100, completitud: 100, validez: 100, consistencia: 100 };

describe('calidad de datos', () => {
  it('puntaje por dimensión y general, contando registros afectados una vez', () => {
    const r = indicadorCalidad([hz('sin_ide', 'a'), hz('sin_raza', 'a'), hz('sin_pesaje', 'b'), hz('peso_improbable', 'c')], ev);
    expect(r.dimensiones.find((d) => d.dimension === 'completitud')).toMatchObject({ afectados: 2, puntaje: 98 });
    expect(r.dimensiones.find((d) => d.dimension === 'validez')!.puntaje).toBe(99);
    expect(r.puntaje).toBe(99.3);
    expect(r.nivel).toBe('bueno');
    expect(r.conteos).toEqual({ critica: 0, advertencia: 1, incompleto: 3 });
  });
  it('un error crítico no se esconde entre muchos registros correctos', () => {
    const r = indicadorCalidad([hz('cronologia_invalida', 'x')], { integridad: 10000, completitud: 10000, validez: 10000, consistencia: 10000 });
    expect(r.puntaje).toBe(TOPE_CON_CRITICOS);
    expect(r.limitadoPorCriticos).toBe(true);
    expect(r.nivel).toBe('critico');
  });
  it('sin registros revisados no hay puntaje', () => {
    const r = indicadorCalidad([], { integridad: 0, completitud: 0, validez: 0, consistencia: 0 });
    expect(r).toMatchObject({ puntaje: null, nivel: 'sin_datos' });
  });
  it('umbrales y catálogo', () => {
    expect(validarUmbrales(UMBRALES_CALIDAD_PREDETERMINADOS)).toBeNull();
    expect(validarUmbrales({ ...UMBRALES_CALIDAD_PREDETERMINADOS, pesoMaxKg: 10 })).toMatch(/peso máximo/);
    expect(validarUmbrales({ ...UMBRALES_CALIDAD_PREDETERMINADOS, gdpMaxKgDia: -2 })).toMatch(/GDP/);
    expect(new Set(TIPOS_HALLAZGO.map((t) => t.tipo)).size).toBe(TIPOS_HALLAZGO.length);
    expect(periodoAvisoCalidad('2026-12-14')).toBe(periodoAvisoCalidad('2026-12-14'));
    const p = periodoAvisoCalidad('2026-01-01');
    expect(periodoAvisoCalidad('2026-01-15')).toBe(p + 1);
  });
});
