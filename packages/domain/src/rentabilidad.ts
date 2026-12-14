/** Rentabilidad (§14). El costo de oportunidad de ceba está en `ganaderia.ts` (costoOportunidad, §6.2). */

/** Margen porcentual sobre ingresos; null si no hay ingresos (no se presenta un margen sin base). */
export function margenPorcentaje(resultadoCentavos: number, ingresosCentavos: number): number | null {
  if (!(ingresosCentavos > 0)) return null;
  return Math.round((resultadoCentavos / ingresosCentavos) * 10000) / 100;
}
