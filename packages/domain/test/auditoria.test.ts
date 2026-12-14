import { describe, expect, it } from 'vitest';
import { VALOR_OCULTO, nombreModuloAuditoria, resumenValores, valoresVisibles } from '../src/auditoria';

describe('auditoría ampliada', () => {
  it('oculta valores financieros a quien no tiene finanzas', () => {
    expect(valoresVisibles(['auditoria:leer'], 'ventas', { precio: 100 })).toBe(VALOR_OCULTO);
    expect(valoresVisibles(['auditoria:leer', 'finanzas:leer'], 'ventas', { precio: 100 })).toEqual({ precio: 100 });
    expect(valoresVisibles(['auditoria:leer'], 'sanidad', { producto: 'X' })).toEqual({ producto: 'X' });
    expect(valoresVisibles(['auditoria:leer'], 'ventas', null)).toBeNull();
  });
  it('resume valores y nombra módulos', () => {
    expect(resumenValores({ a: 1, b: 'x', c: { d: 2 } })).toBe('a: 1; b: x; c: {"d":2}');
    expect(resumenValores(null)).toBe('');
    expect(resumenValores({ t: 'x'.repeat(50) }, 10)).toHaveLength(10);
    expect(nombreModuloAuditoria('potreros_lotes')).toBe('Potreros y lotes');
    expect(nombreModuloAuditoria('otro')).toBe('otro');
  });
});
