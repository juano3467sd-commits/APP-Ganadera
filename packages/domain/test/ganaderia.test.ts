import { describe, expect, it } from 'vitest';
import {
  CLASES_GDP_PREDETERMINADAS, arrobasAKg, clasificarGdp, costoOportunidad, diasEntre, gdp, gdpHistorial,
  kgAArrobas, redondear, validarClasesGdp,
} from '../src/ganaderia';
import { normalizarIde, validarIde, validarRfid } from '../src/identificacion';
import { fechaDDMMAAAA, parseDDMMAAAA, formatoMoneda } from '../src/formato';
import { uuidv7, UUID_RE } from '../src/ids';

describe('Prueba de aceptación 18: kg, arrobas, GDP, costo de oportunidad', () => {
  it('1 arroba = 12,5 kg', () => {
    expect(kgAArrobas(12.5)).toBe(1);
    expect(kgAArrobas(450)).toBe(36);
    expect(arrobasAKg(36)).toBe(450);
    expect(redondear(kgAArrobas(437.3), 2)).toBe(34.98);
  });
  it('conversión ida y vuelta es estable', () => {
    for (const kg of [0.5, 37.8, 212.25, 498.125]) expect(arrobasAKg(kgAArrobas(kg))).toBeCloseTo(kg, 10);
  });
  it('días entre fechas sin efecto de horario', () => {
    expect(diasEntre('2026-01-01', '2026-03-01')).toBe(59);
    expect(diasEntre('2024-02-28', '2024-03-01')).toBe(2);
  });
  it('GDP: 300 → 345 kg en 90 días = 0,5 kg/día (media)', () => {
    const r = gdp({ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-04-01', kg: 345 });
    expect(r.ok && r.valor).toBe(0.5);
    expect(clasificarGdp(0.5).codigo).toBe('media');
  });
  it('GDP no se calcula con datos insuficientes', () => {
    expect(gdp({ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-01-01', kg: 310 }).ok).toBe(false);
    expect(gdpHistorial([{ fecha: '2026-01-01', kg: 300 }]).ok).toBe(false);
  });
  it('GDP acumulada y del período', () => {
    const r = gdpHistorial([
      { fecha: '2026-03-02', kg: 330 }, { fecha: '2026-01-01', kg: 300 }, { fecha: '2026-04-01', kg: 345 },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.acumulada).toBeCloseTo(0.5, 10);
      expect(r.valor.periodo).toBeCloseTo(0.5, 10);
    }
  });
  it('pesajes repetidos el mismo día: usa el último y calcula el período frente a la fecha anterior', () => {
    const r = gdpHistorial([{ fecha: '2026-09-01', kg: 300 }, { fecha: '2026-12-10', kg: 345 }, { fecha: '2026-12-10', kg: 350 }]);
    expect(r.ok && r.valor.acumulada).toBeCloseTo(50 / 100, 10);
    expect(r.ok && r.valor.periodo).toBeCloseTo(50 / 100, 10);
    expect(gdpHistorial([{ fecha: '2026-01-01', kg: 300 }, { fecha: '2026-01-01', kg: 301 }]).ok).toBe(false);
  });
  it('clases GDP en los bordes exactos', () => {
    expect(clasificarGdp(0).codigo).toBe('baja');
    expect(clasificarGdp(0.3).codigo).toBe('baja');
    expect(clasificarGdp(0.3001).codigo).toBe('media');
    expect(clasificarGdp(0.55).codigo).toBe('media');
    expect(clasificarGdp(0.5501).codigo).toBe('alta');
    expect(clasificarGdp(-0.2).codigo).toBe('baja');
  });
  it('validación de clases sin superposición', () => {
    expect(validarClasesGdp(CLASES_GDP_PREDETERMINADAS)).toEqual([]);
    expect(validarClasesGdp([
      { codigo: 'a', nombre: 'A', minExclusivo: null, maxInclusivo: 0.4 },
      { codigo: 'b', nombre: 'B', minExclusivo: 0.3, maxInclusivo: null },
    ]).length).toBeGreaterThan(0);
  });
  it('costo de oportunidad compuesto: $1.000.000 al 12 % anual por 365 días = $120.000', () => {
    const r = costoOportunidad({ capitalCentavos: 100_000_000, fechaEntrada: '2025-01-01', fechaCorte: '2026-01-01', tasaPeriodo: 0.12, diasPeriodo: 365, metodo: 'compuesto' });
    expect(r.ok && r.valor).toEqual({ dias: 365, costoCentavos: 12_000_000 });
  });
  it('costo de oportunidad simple a medio período', () => {
    const r = costoOportunidad({ capitalCentavos: 100_000_000, fechaEntrada: '2025-01-01', fechaCorte: '2025-07-02', tasaPeriodo: 0.12, diasPeriodo: 365, metodo: 'simple' });
    expect(r.ok && r.valor.costoCentavos).toBe(Math.round(100_000_000 * 0.12 * 182 / 365));
  });
  it('costo de oportunidad rechaza fechas invertidas', () => {
    expect(costoOportunidad({ capitalCentavos: 1, fechaEntrada: '2026-02-01', fechaCorte: '2026-01-01', tasaPeriodo: 0.1, diasPeriodo: 365, metodo: 'simple' }).ok).toBe(false);
  });
});

describe('Identificación', () => {
  it('normaliza IDE', () => {
    expect(normalizarIde(' ab-1 ')).toBe('AB-1');
  });
  it('IDE predeterminado de 4 caracteres; configurable hasta 7 con caracteres especiales', () => {
    expect(validarIde('0123')).toBeNull();
    expect(validarIde('123')).not.toBeNull();
    expect(validarIde('A-12/#7', { longitudMinima: 4, longitudMaxima: 7 })).toBeNull();
    expect(validarIde('12345678', { longitudMinima: 4, longitudMaxima: 8 })).not.toBeNull();
  });
  it('RFID de 15 dígitos', () => {
    expect(validarRfid('170000123456789')).toBeNull();
    expect(validarRfid('17000012345678')).not.toBeNull();
  });
});

describe('Formatos regionales', () => {
  it('DD/MM/AAAA ida y vuelta', () => {
    expect(fechaDDMMAAAA('2026-12-14')).toBe('14/12/2026');
    expect(parseDDMMAAAA('14/12/2026')).toBe('2026-12-14');
    expect(parseDDMMAAAA('31/02/2026')).toBeNull();
  });
  it('moneda COP', () => {
    expect(formatoMoneda(150_000_000).replace(/\s/g, ' ')).toMatch(/1\.500\.000/);
  });
});

describe('UUIDv7', () => {
  it('formato válido y ordenable por tiempo', () => {
    const a = uuidv7(1_700_000_000_000), b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(UUID_RE);
    expect(a < b).toBe(true);
    expect(a.charAt(14)).toBe('7');
  });
});

import { diaLocal, fechaHoraLocal } from '../src/formato';
describe('Fechas en la zona horaria de la finca (§22)', () => {
  it('un instante de la noche en Colombia pertenece al día local, no al día UTC', () => {
    expect(diaLocal('2026-12-15T02:00:00Z')).toBe('2026-12-14');
    expect(fechaDDMMAAAA('2026-12-15T02:00:00Z')).toBe('14/12/2026');
    expect(fechaHoraLocal('2026-12-15T02:05:00Z')).toBe('14/12/2026 21:05');
  });
  it('las fechas sin hora no cambian', () => {
    expect(diaLocal('2026-12-15')).toBe('2026-12-15');
    expect(fechaDDMMAAAA('2026-01-31')).toBe('31/01/2026');
  });
  it('otra zona configurada', () => {
    expect(diaLocal('2026-12-15T02:00:00Z', 'Europe/Madrid')).toBe('2026-12-15');
  });
});
