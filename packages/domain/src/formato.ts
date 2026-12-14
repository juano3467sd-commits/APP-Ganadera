/** Formatos regionales (§22). Predeterminado Colombia: es-CO, COP, DD/MM/AAAA. */

export interface Regional { locale: string; moneda: string; decimalesMoneda: number }
export const REGIONAL_CO: Regional = { locale: 'es-CO', moneda: 'COP', decimalesMoneda: 2 };

/** Zona horaria predeterminada (§22: la zona se gestiona por finca; Colombia por defecto). */
export const ZONA_PREDETERMINADA = 'America/Bogota';

/**
 * Día calendario (AAAA-MM-DD) de un instante en la zona horaria de la finca.
 * Un pesaje a las 8 p. m. en Colombia es 01:00 UTC del día siguiente: debe contarse en el día local.
 * Una fecha sin hora (AAAA-MM-DD) se devuelve igual.
 */
export function diaLocal(fecha: string | Date, zona: string = ZONA_PREDETERMINADA): string {
  if (typeof fecha === 'string' && fecha.length <= 10) return fecha;
  const d = typeof fecha === 'string' ? new Date(fecha) : fecha;
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const v = (t: string) => partes.find((p) => p.type === t)!.value;
  return `${v('year')}-${v('month')}-${v('day')}`;
}

/** Fecha ISO (AAAA-MM-DD o instante) → DD/MM/AAAA, en la zona horaria indicada para instantes. */
export function fechaDDMMAAAA(iso: string, zona: string = ZONA_PREDETERMINADA): string {
  const [a, m, d] = diaLocal(iso, zona).split('-');
  return `${d}/${m}/${a}`;
}

/** Instante → "DD/MM/AAAA HH:mm" en la zona horaria indicada (24 h). */
export function fechaHoraLocal(iso: string, zona: string = ZONA_PREDETERMINADA): string {
  const hora = new Intl.DateTimeFormat('en-GB', { timeZone: zona, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  return `${fechaDDMMAAAA(iso, zona)} ${hora}`;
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
