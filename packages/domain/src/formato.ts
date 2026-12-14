/** Formatos regionales (§22). Predeterminado Colombia: es-CO, COP, DD/MM/AAAA. */

export interface Regional { locale: string; moneda: string; decimalesMoneda: number }
export const REGIONAL_CO: Regional = { locale: 'es-CO', moneda: 'COP', decimalesMoneda: 2 };

/** Fecha ISO (yyyy-mm-dd o timestamp) → DD/MM/AAAA. */
export function fechaDDMMAAAA(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/** DD/MM/AAAA → yyyy-mm-dd, validando que la fecha exista. */
export function parseDDMMAAAA(texto: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto.trim());
  if (!m) return null;
  const [, d, mo, a] = m;
  const dt = new Date(Date.UTC(+a!, +mo! - 1, +d!));
  if (dt.getUTCFullYear() !== +a! || dt.getUTCMonth() !== +mo! - 1 || dt.getUTCDate() !== +d!) return null;
  return `${a}-${mo}-${d}`;
}

/** Montos en unidad mínima (centavos) → texto de moneda. */
export function formatoMoneda(centavos: number, r: Regional = REGIONAL_CO): string {
  return new Intl.NumberFormat(r.locale, { style: 'currency', currency: r.moneda, maximumFractionDigits: 0 }).format(
    centavos / 10 ** r.decimalesMoneda,
  );
}

export function formatoNumero(valor: number, decimales = 2, r: Regional = REGIONAL_CO): string {
  return new Intl.NumberFormat(r.locale, { maximumFractionDigits: decimales, minimumFractionDigits: 0 }).format(valor);
}
