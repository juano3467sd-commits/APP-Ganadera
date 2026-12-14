import { describe, expect, it } from 'vitest';
import { consolidarTablero, periodoAnterior, rangoPeriodo, permisosEfectivos, seccionesPermitidas, variacionPorcentual, type IndicadorFinca } from '../src';

const ind = (o: Partial<IndicadorFinca>): IndicadorFinca => ({
  clave: 'x', seccion: 'inventario', titulo: 'X', unidad: 'animales', tipo: 'periodo', agregacion: 'suma', valor: 0, n: 0, limitacion: null, formula: null, ruta: '/r', ...o,
});

describe('tablero', () => {
  it('secciones por perfil: dirección completo, veterinario sanitario/reproductivo, operario tareas', () => {
    const s = (rol: string) => seccionesPermitidas(permisosEfectivos({ roles: [rol as never], estadoMembresia: 'activo' }));
    expect(s('propietario')).toEqual(['tareas', 'alertas', 'inventario', 'reproduccion', 'ceba', 'sanidad', 'alimentacion', 'movimientos', 'insumos', 'finanzas', 'calidad']);
    expect(s('gerente')).not.toContain('calidad');
    expect(s('administrador')).toContain('finanzas');
    expect(s('veterinario')).toEqual(['tareas', 'alertas', 'reproduccion', 'sanidad']);
    expect(s('operario')).toEqual(['tareas', 'alertas']);
    expect(s('invitado')).toEqual([]);
    // Un rol operativo combinado no abre finanzas.
    expect(seccionesPermitidas(permisosEfectivos({ roles: ['veterinario', 'operario'], estadoMembresia: 'activo' }))).not.toContain('finanzas');
  });
  it('período anterior: mes calendario frente al mes anterior; otro rango, misma duración inmediatamente antes', () => {
    expect(periodoAnterior('2026-09-01', '2026-09-30')).toEqual({ desde: '2026-08-01', hasta: '2026-08-31' });
    expect(periodoAnterior('2026-03-01', '2026-03-31')).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
    expect(periodoAnterior('2026-01-01', '2026-01-31')).toEqual({ desde: '2025-12-01', hasta: '2025-12-31' });
    expect(periodoAnterior('2026-09-10', '2026-09-19')).toEqual({ desde: '2026-08-31', hasta: '2026-09-09' });
  });
  it('consolida sumas y promedios ponderados; la comparación solo aplica a indicadores del período', () => {
    const r = consolidarTablero(
      [[ind({ clave: 'n', valor: 3, n: 3 }), ind({ clave: 'p', agregacion: 'promedio', unidad: '%', valor: 50, n: 2 }), ind({ clave: 'h', tipo: 'actual', valor: 10, n: 10 })],
        [ind({ clave: 'n', valor: 2, n: 2 }), ind({ clave: 'p', agregacion: 'promedio', unidad: '%', valor: 100, n: 6, limitacion: 'Faltan diagnósticos.' }), ind({ clave: 'h', tipo: 'actual', valor: 5, n: 5 })]],
      [[ind({ clave: 'n', valor: 4, n: 4 }), ind({ clave: 'h', tipo: 'actual', valor: 99, n: 99 })]],
    );
    const by = Object.fromEntries(r.map((x) => [x.clave, x]));
    expect(by.n).toMatchObject({ valor: 5, anterior: 4, variacion: 25, fincas: 2, ruta: null });
    expect(by.p).toMatchObject({ valor: 87.5, n: 8, limitacion: 'Faltan diagnósticos.', anterior: null }); // (50×2 + 100×6) ÷ 8
    expect(by.h).toMatchObject({ valor: 15, anterior: null, variacion: null });
  });
  it('sin datos no hay valor; una sola finca conserva la ruta de detalle', () => {
    const r = consolidarTablero([[ind({ clave: 'p', agregacion: 'promedio', valor: null, n: 0, limitacion: 'Sin datos suficientes.' })]], null);
    expect(r[0]).toMatchObject({ valor: null, limitacion: 'Sin datos suficientes.', ruta: '/r' });
    expect(variacionPorcentual(5, 0)).toBeNull();
    expect(variacionPorcentual(-50, -100)).toBe(50);
  });
  it('períodos con nombre', () => {
    expect(rangoPeriodo('mes_actual', '2026-12-14')).toEqual({ desde: '2026-12-01', hasta: '2026-12-14' });
    expect(rangoPeriodo('mes_anterior', '2026-03-14')).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
    expect(rangoPeriodo('anio_actual', '2026-12-14')).toEqual({ desde: '2026-01-01', hasta: '2026-12-14' });
    expect(rangoPeriodo('ultimos_30', '2026-12-14')).toEqual({ desde: '2026-11-15', hasta: '2026-12-14' });
  });
});
