/**
 * Auditoría ampliada (§23): consulta con filtros por persona, módulo, acción, registro y fechas; exportación solo para
 * quien tiene `auditoria_exportar` (propietario) y cada exportación queda auditada. Los valores de módulos financieros
 * se ocultan a quien no tiene finanzas: la auditoría no puede abrir lo que el rol no ve.
 */
import type { Permiso } from './permisos';

export const NOMBRE_MODULO_AUDITORIA: Record<string, string> = {
  alertas: 'Alertas', alimentacion: 'Alimentación', animales: 'Animales', auth: 'Acceso', auditoria: 'Auditoría', ceba: 'Ceba',
  compras: 'Compras', configuracion: 'Configuración', costos: 'Costos', importacion: 'Importación', informes: 'Informes',
  ingresos: 'Ingresos', inventario: 'Inventario', movimientos: 'Movimientos', organizacion: 'Organización', personal: 'Personal',
  potreros_lotes: 'Potreros y lotes', rentabilidad: 'Rentabilidad', reproduccion: 'Reproducción', sanidad: 'Sanidad',
  sync: 'Sincronización', tareas: 'Tareas', ventas: 'Ventas', calidad_datos: 'Calidad de datos',
};
export const nombreModuloAuditoria = (m: string) => NOMBRE_MODULO_AUDITORIA[m] ?? m;

/** Módulos cuyos valores llevan precios, costos o márgenes. */
export const MODULOS_FINANCIEROS: ReadonlySet<string> = new Set(['compras', 'costos', 'ingresos', 'rentabilidad', 'ventas', 'inventario']);
export const VALOR_OCULTO = '(oculto: requiere permiso de finanzas)';

/** Valores que puede ver esta persona en una entrada de auditoría. */
export function valoresVisibles<T>(permisos: Iterable<Permiso | string>, modulo: string, valores: T): T | string | null {
  if (valores === null || valores === undefined) return null;
  return MODULOS_FINANCIEROS.has(modulo) && !new Set(permisos).has('finanzas:leer') ? VALOR_OCULTO : valores;
}

/** Resumen legible de valores (para tablas y exportaciones): `clave: valor` separados por punto y coma. */
export function resumenValores(v: unknown, max = 400): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return String(v);
  const partes = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x)}`);
  const s = partes.join('; ');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Máximo de filas por exportación (el resto se acota con filtros). */
export const MAX_FILAS_EXPORTACION = 10000;
