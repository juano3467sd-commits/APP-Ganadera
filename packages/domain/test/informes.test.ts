import { describe, expect, it } from 'vitest';
import { aCsv, nombreArchivoInforme, permisosEfectivos, puedeInforme, textoCelda } from '../src';

const p = (rol: string) => permisosEfectivos({ roles: [rol as never], estadoMembresia: 'activo' });
describe('informes', () => {
  it('solo la dirección genera informes; veterinario y operario nunca los financieros', () => {
    expect(puedeInforme(p('propietario'), 'ventas')).toBe(true);
    expect(puedeInforme(p('administrador'), 'indicadores_financieros')).toBe(true);
    expect(puedeInforme(p('veterinario'), 'sanitario')).toBe(false);
    expect(puedeInforme(p('operario'), 'animales')).toBe(false);
    expect(puedeInforme(permisosEfectivos({ roles: ['veterinario', 'operario'], estadoMembresia: 'activo' }), 'costos')).toBe(false);
    expect(puedeInforme(p('propietario'), 'no_existe')).toBe(false);
  });
  it('celdas con formato colombiano y CSV por punto y coma con comillas', () => {
    expect(textoCelda(123456789, { titulo: 'V', tipo: 'moneda' })).toBe('1234567,89');
    expect(textoCelda(123456789, { titulo: 'V', tipo: 'moneda' }, true)).toBe('1.234.567,89');
    expect(textoCelda('2026-09-05', { titulo: 'F', tipo: 'fecha' })).toBe('05/09/2026');
    expect(textoCelda(0.5, { titulo: 'G', tipo: 'numero', decimales: 3 })).toBe('0,500');
    const csv = aCsv({ titulo: 'T', subtitulo: '', encabezado: [], tablas: [{ titulo: 'A', columnas: [{ titulo: 'Nombre', tipo: 'texto' }, { titulo: 'Valor', tipo: 'moneda' }], filas: [['Leche; "fresca"', 150000], ['Otro', null]] }], notas: ['Parcial'] });
    expect(csv).toBe('﻿Nombre;Valor\r\n"Leche; ""fresca""";1500,00\r\nOtro;\r\nNota: Parcial\r\n');
    expect(nombreArchivoInforme('ventas', '2026-09-01', '2026-09-30', 2, 'pdf')).toBe('ventas_2026-09-01_a_2026-09-30_v2.pdf');
  });
});
