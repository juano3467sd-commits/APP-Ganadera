/**
 * Informes y exportaciones (§17, §18). Un informe es un conjunto de tablas con columnas tipadas; se exporta a Excel,
 * CSV o PDF desde el mismo modelo, así los tres formatos dicen lo mismo. Los informes de indicadores usan exactamente
 * el cálculo del tablero (aceptación 13).
 */
import type { Permiso } from './permisos';

export const FORMATOS_INFORME = ['xlsx', 'csv', 'pdf'] as const;
export type FormatoInforme = (typeof FORMATOS_INFORME)[number];
export const TIPO_MIME: Record<FormatoInforme, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv; charset=utf-8', pdf: 'application/pdf',
};

export interface TipoInforme { tipo: string; nombre: string; clase: 'productivo' | 'financiero' | 'calidad'; descripcion: string; usaPeriodo: boolean }
export const TIPOS_INFORME: readonly TipoInforme[] = [
  { tipo: 'indicadores_productivos', nombre: 'Indicadores productivos', clase: 'productivo', descripcion: 'Inventario, cría, ceba, sanidad, alimentación, movimientos e insumos: los mismos indicadores del tablero.', usaPeriodo: true },
  { tipo: 'animales', nombre: 'Inventario de animales', clase: 'productivo', descripcion: 'Animales activos con identificación, categoría, lote y último pesaje.', usaPeriodo: false },
  { tipo: 'sanitario', nombre: 'Registros sanitarios', clase: 'productivo', descripcion: 'Vacunas, tratamientos y demás registros del período.', usaPeriodo: true },
  { tipo: 'movimientos', nombre: 'Movimientos', clase: 'productivo', descripcion: 'Movimientos del período con solicitante, aprobador y ejecutor.', usaPeriodo: true },
  { tipo: 'indicadores_financieros', nombre: 'Indicadores financieros', clase: 'financiero', descripcion: 'Ingresos, costos, resultado, margen y costo de oportunidad: los mismos del tablero.', usaPeriodo: true },
  { tipo: 'costos', nombre: 'Costos', clase: 'financiero', descripcion: 'Costos registrados del período.', usaPeriodo: true },
  { tipo: 'compras', nombre: 'Compras de animales', clase: 'financiero', descripcion: 'Compras del período con vendedor, animales y valor.', usaPeriodo: true },
  { tipo: 'ventas', nombre: 'Ventas de animales', clase: 'financiero', descripcion: 'Ventas confirmadas del período con comprador, valor y margen.', usaPeriodo: true },
  { tipo: 'calidad_datos', nombre: 'Calidad de datos', clase: 'calidad', descripcion: 'Indicador de calidad, errores críticos, advertencias y registros incompletos de la finca, con cómo corregirlos.', usaPeriodo: false },
];
export const TIPO_INFORME: Record<string, TipoInforme> = Object.fromEntries(TIPOS_INFORME.map((t) => [t.tipo, t]));

/** Puede generar (y volver a descargar) este tipo de informe en una finca. Solo dirección (§17); calidad, propietario y administradores (§24.1). */
export function puedeInforme(permisos: Iterable<Permiso | string>, tipo: string): boolean {
  const p = new Set(permisos);
  const t = TIPO_INFORME[tipo];
  if (!t) return false;
  if (t.clase === 'calidad') return p.has('calidad_datos:leer');
  return t.clase === 'productivo' ? p.has('informes_productivos:leer') : p.has('informes_financieros:leer') && p.has('finanzas:leer');
}

export type TipoColumna = 'texto' | 'numero' | 'moneda' | 'porcentaje' | 'fecha';
export interface ColumnaInforme { titulo: string; tipo: TipoColumna; decimales?: number }
/** Valor de celda: moneda en centavos; fecha AAAA-MM-DD; null = vacío. */
export type Celda = string | number | null;
export interface TablaInforme { titulo: string; columnas: ColumnaInforme[]; filas: Celda[][] }
export interface ModeloInforme { titulo: string; subtitulo: string; encabezado: string[]; tablas: TablaInforme[]; notas: string[] }

const numeroCO = (v: number, dec: number) => v.toLocaleString('es-CO', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: false });
/** Texto de una celda para CSV/PDF (Colombia: coma decimal; fecha DD/MM/AAAA; moneda en pesos con dos decimales). */
export function textoCelda(v: Celda, c: ColumnaInforme, agrupar = false): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return c.tipo === 'fecha' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10).split('-').reverse().join('/') : v;
  const f = (n: number, d: number) => (agrupar ? n.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d }) : numeroCO(n, d));
  if (c.tipo === 'moneda') return f(v / 100, 2);
  if (c.tipo === 'porcentaje') return `${f(v, c.decimales ?? 1)}${agrupar ? ' %' : ''}`;
  return f(v, c.decimales ?? (Number.isInteger(v) ? 0 : 2));
}

/** CSV con separador punto y coma (Excel en español lo abre en columnas), BOM UTF-8 y comillas cuando hace falta. */
export function aCsv(m: ModeloInforme): string {
  const esc = (s: string) => (/[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lineas: string[] = [];
  const multiple = m.tablas.length > 1;
  for (const t of m.tablas) {
    lineas.push([...(multiple ? ['Sección'] : []), ...t.columnas.map((c) => c.titulo)].map(esc).join(';'));
    for (const f of t.filas) lineas.push([...(multiple ? [t.titulo] : []), ...f.map((v, i) => textoCelda(v, t.columnas[i]!))].map(esc).join(';'));
    if (multiple) lineas.push('');
  }
  for (const n of m.notas) lineas.push(esc(`Nota: ${n}`));
  return `﻿${lineas.join('\r\n')}\r\n`;
}

/** Nombre de archivo: tipo, período y versión, sin caracteres problemáticos. */
export function nombreArchivoInforme(tipo: string, desde: string | null, hasta: string | null, version: number, formato: FormatoInforme): string {
  return `${tipo}${desde ? `_${desde}_a_${hasta}` : ''}_v${version}.${formato}`.replace(/[^a-zA-Z0-9_.-]/g, '_');
}
