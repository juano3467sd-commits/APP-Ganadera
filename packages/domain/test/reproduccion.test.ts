import { describe, expect, it } from 'vitest';
import {
  atribuirServicio, fechaProbableParto, indicadoresReproductivos, resumenReproductivo, validarCondicionCorporal,
  type DatosCria, type DatosHembra, type EventoRepro,
} from '../src/reproduccion';

const s = (id: string, dia: string, toro = 'T1'): EventoRepro => ({ id, tipo: 'servicio', dia, toro });
const dg = (id: string, dia: string, resultado: 'prenada' | 'vacia' | 'dudosa', diasGestacion: number | null = null): EventoRepro => ({ id, tipo: 'diagnostico', dia, resultado, diasGestacion });
const p = (id: string, dia: string): EventoRepro => ({ id, tipo: 'parto', dia });

describe('fecha probable de parto', () => {
  it('desde el servicio: + 283 días', () => {
    expect(fechaProbableParto({ diaServicio: '2026-01-01' })).toBe('2026-10-11');
  });
  it('desde el diagnóstico con días de gestación', () => {
    expect(fechaProbableParto({ diaDiagnostico: '2026-03-01', diasGestacion: 60 })).toBe(fechaProbableParto({ diaServicio: '2025-12-31' }));
  });
  it('sin datos no se inventa', () => {
    expect(fechaProbableParto({ diaDiagnostico: '2026-03-01' })).toBeNull();
  });
});

describe('atribución del servicio', () => {
  const servicios = [{ id: 'a', dia: '2026-01-01' }, { id: 'b', dia: '2026-01-22' }, { id: 'c', dia: '2026-02-20' }];
  it('sin días de gestación: último servicio con al menos 35 días antes del diagnóstico', () => {
    expect(atribuirServicio(servicios, { dia: '2026-03-10' })).toBe('b');
  });
  it('con días de gestación: el servicio más cercano a la concepción estimada (±21 días)', () => {
    expect(atribuirServicio(servicios, { dia: '2026-03-10', diasGestacion: 66 })).toBe('a');
    expect(atribuirServicio(servicios, { dia: '2026-03-10', diasGestacion: 200 })).toBeNull();
  });
});

describe('estado reproductivo (eventos repetibles)', () => {
  it('sin eventos', () => {
    expect(resumenReproductivo([], '2026-06-01').estado).toBe('sin_registros');
  });
  it('servida → preñada con FPP; dos ciclos completos se cuentan', () => {
    const ev = [s('s1', '2025-01-10'), dg('d1', '2025-03-01', 'prenada'), p('p1', '2025-10-20'), s('s2', '2026-01-05'), s('s3', '2026-01-26')];
    let r = resumenReproductivo(ev, '2026-02-01');
    expect(r).toMatchObject({ estado: 'servida', partos: 1, serviciosCiclo: 2, ultimoParto: '2025-10-20', enLactancia: true });
    expect(r.diasAbiertos).toBe(104);
    r = resumenReproductivo([...ev, dg('d2', '2026-03-10', 'prenada')], '2026-03-10');
    expect(r.estado).toBe('prenada');
    expect(r.servicioConcepcion).toBe('s3');
    expect(r.fechaProbableParto).toBe(fechaProbableParto({ diaServicio: '2026-01-26' }));
    expect(r).toMatchObject({ diasAbiertos: 98, diasAbiertosCerrados: true });
  });
  it('diagnóstico vacío y un nuevo servicio: servida otra vez', () => {
    const ev = [s('s1', '2026-01-01'), dg('d1', '2026-02-15', 'vacia')];
    expect(resumenReproductivo(ev, '2026-02-20').estado).toBe('vacia');
    expect(resumenReproductivo([...ev, s('s2', '2026-02-25')], '2026-03-01').estado).toBe('servida');
  });
  it('un aborto cierra el ciclo y cuenta para la categoría', () => {
    const r = resumenReproductivo([s('s1', '2026-01-01'), dg('d1', '2026-02-15', 'prenada'), { id: 'a1', tipo: 'aborto', dia: '2026-04-01' }], '2026-04-10');
    expect(r).toMatchObject({ estado: 'vacia', abortos: 1, partos: 0, serviciosCiclo: 0, enLactancia: false });
  });
  it('el secado termina la lactancia', () => {
    const r = resumenReproductivo([p('p1', '2026-01-01'), { id: 'x', tipo: 'secado', dia: '2026-09-01' }], '2026-10-01');
    expect(r.enLactancia).toBe(false);
  });
});

describe('condición corporal', () => {
  it('1 a 5 en pasos de 0,25', () => {
    expect(validarCondicionCorporal(3.25)).toBeNull();
    expect(validarCondicionCorporal(0.5)).not.toBeNull();
    expect(validarCondicionCorporal(3.3)).not.toBeNull();
  });
});

describe('indicadores reproductivos', () => {
  const h1: DatosHembra = { id: 'h1', fechaNacimiento: '2023-01-01', eventos: [s('a', '2025-01-01', 'T1'), p('p0', '2025-10-11'), s('b', '2026-01-10', 'T1'), s('c', '2026-01-31', 'T2'), dg('d', '2026-03-15', 'prenada')] };
  const h2: DatosHembra = { id: 'h2', fechaNacimiento: null, eventos: [s('e', '2026-02-01', 'T1'), dg('f', '2026-03-20', 'vacia')] };
  const h3: DatosHembra = { id: 'h3', fechaNacimiento: '2024-01-01', eventos: [] };
  const crias: DatosCria[] = [
    { id: 'c1', madreId: 'h1', nacimiento: '2026-02-01', vivo: true, pesoNacerKg: 30, destete: { dia: '2026-09-01', kg: 200 }, muerte: null, toro: 'T1' },
    { id: 'c2', madreId: 'h2', nacimiento: '2026-02-10', vivo: false, pesoNacerKg: null, destete: null, muerte: null, toro: null },
  ];
  const r = indicadoresReproductivos([h1, h2, h3], crias, '2026-01-01', '2026-12-31');
  it('tasa de preñez sobre hembras diagnosticadas', () => {
    expect(r.tasaPrenez).toMatchObject({ valor: 50, n: 2 });
  });
  it('servicios por concepción y días abiertos de la preñez confirmada', () => {
    expect(r.serviciosPorConcepcion).toMatchObject({ valor: 2, n: 1 });
    expect(r.diasAbiertos).toMatchObject({ valor: 112, n: 1 }); // 11/10/2025 → 31/01/2026
  });
  it('natalidad, mortalidad predestete y kilos destetados', () => {
    expect(r.tasaNatalidad).toMatchObject({ valor: 50, n: 2 });
    expect(r.mortalidadPredestete).toMatchObject({ valor: 50, n: 2 });
    expect(r.pesoAlNacer).toMatchObject({ valor: 30, n: 1 });
    expect(r.kgDestetadosPorHembra).toMatchObject({ valor: 100, n: 2 });
  });
  it('sin datos: valor nulo con limitación (no se presenta como resultado)', () => {
    expect(r.intervaloEntrePartos.valor).toBeNull();
    expect(r.intervaloEntrePartos.limitacion).toMatch(/Sin datos/);
    expect(r.edadPrimerServicio.n).toBe(0); // el primer servicio de h1 fue en 2025
  });
  it('desempeño por toro', () => {
    const t2 = r.toros.find((t) => t.toro === 'T2')!;
    expect(t2).toMatchObject({ servicios: 1, prenadas: 1, tasaPrenez: 100 });
    expect(r.toros.find((t) => t.toro === 'T1')).toMatchObject({ servicios: 2, prenadas: 0, crias: 1 });
  });
});
