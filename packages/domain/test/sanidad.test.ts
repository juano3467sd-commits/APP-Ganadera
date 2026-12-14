import { describe, expect, it } from 'vitest';
import { advertenciasMedicamento, calcularRetiro, cumpleCriterios, retiroVigente, TRANSICIONES_ENFERMEDAD } from '../src/sanidad';

describe('Período de retiro', () => {
  it('usa el mayor retiro entre los medicamentos', () => {
    expect(calcularRetiro('2026-12-01', [{ retiroCarneDias: 14 }, { retiroCarneDias: 28, retiroLecheDias: 3 }])).toEqual({ carneHasta: '2026-12-29', lecheHasta: '2026-12-04' });
  });
  it('sin retiro no hay restricción', () => {
    expect(calcularRetiro('2026-12-01', [{ retiroCarneDias: 0 }, {}])).toEqual({ carneHasta: null, lecheHasta: null });
  });
  it('cruza meses y años', () => {
    expect(calcularRetiro('2026-12-20', [{ retiroCarneDias: 30 }]).carneHasta).toBe('2027-01-19');
  });
  it('vigente hasta el último día inclusive', () => {
    expect(retiroVigente('2026-12-29', '2026-12-29')).toBe(true);
    expect(retiroVigente('2026-12-29', '2026-12-30')).toBe(false);
    expect(retiroVigente(null, '2026-12-30')).toBe(false);
  });
});

describe('Advertencias de medicamentos', () => {
  it('producto vencido se advierte, no se bloquea', () => {
    expect(advertenciasMedicamento({ nombreComercial: 'X', vencimiento: '2026-11-30' }, '2026-12-01')).toHaveLength(1);
    expect(advertenciasMedicamento({ nombreComercial: 'X', vencimiento: '2026-12-01' }, '2026-12-01')).toHaveLength(0);
  });
});

describe('Criterios de protocolo', () => {
  const a = { sexo: 'H' as const, categoria: 'ternera', fechaNacimiento: '2026-06-01', sistemaLote: 'cria' };
  it('cumple todos los criterios', () => {
    expect(cumpleCriterios(a, { sexo: 'H', categorias: ['ternera'], edadMinMeses: 3, edadMaxMeses: 8, sistemas: ['cria'] }, '2026-12-14').cumple).toBe(true);
  });
  it('falla por sexo, edad, categoría o sistema', () => {
    expect(cumpleCriterios(a, { sexo: 'M' }, '2026-12-14').motivo).toBe('sexo');
    expect(cumpleCriterios(a, { edadMinMeses: 12 }, '2026-12-14').motivo).toBe('edad');
    expect(cumpleCriterios(a, { categorias: ['vaca'] }, '2026-12-14').motivo).toBe('categoría');
    expect(cumpleCriterios(a, { sistemas: ['ceba'] }, '2026-12-14').motivo).toBe('sistema productivo');
  });
  it('sin fecha de nacimiento no se presume la edad', () => {
    expect(cumpleCriterios({ ...a, fechaNacimiento: null }, { edadMaxMeses: 12 }, '2026-12-14').cumple).toBe(false);
  });
});

describe('Estados de enfermedad', () => {
  it('sospechada → confirmada/descartada; confirmada → resuelta', () => {
    expect(TRANSICIONES_ENFERMEDAD.sospechada).toEqual(['confirmada', 'descartada']);
    expect(TRANSICIONES_ENFERMEDAD.resuelta).toEqual([]);
  });
});
