/** Identificación de animales (§8.1, §21.1). Reglas de unicidad: ver decisión D-005 (pendiente de aprobación). */

export interface ConfigIde { longitudMinima: number; longitudMaxima: number }

/** Predeterminado: 4 caracteres; configurable hasta 7 (incluye caracteres especiales). */
export const CONFIG_IDE_PREDETERMINADA: ConfigIde = { longitudMinima: 4, longitudMaxima: 4 };
export const IDE_LONGITUD_MAXIMA_PERMITIDA = 7;

/** Normaliza para comparar duplicados: sin espacios, mayúsculas. No altera caracteres especiales. */
export function normalizarIde(ide: string): string {
  return ide.normalize('NFC').replace(/\s+/g, '').toUpperCase();
}

export function validarIde(ide: string, config: ConfigIde = CONFIG_IDE_PREDETERMINADA): string | null {
  const n = normalizarIde(ide);
  if (config.longitudMaxima > IDE_LONGITUD_MAXIMA_PERMITIDA) return 'Configuración inválida: máximo 7 caracteres.';
  if (n.length === 0) return 'El IDE es obligatorio.';
  if (n.length < config.longitudMinima || n.length > config.longitudMaxima) {
    return config.longitudMinima === config.longitudMaxima
      ? `El IDE debe tener ${config.longitudMaxima} caracteres.`
      : `El IDE debe tener entre ${config.longitudMinima} y ${config.longitudMaxima} caracteres.`;
  }
  return null;
}

/** RFID ISO 11784/11785: 15 dígitos (3 de país/fabricante + 12 de identificación). */
export function validarRfid(rfid: string): string | null {
  return /^\d{15}$/.test(rfid.replace(/\s+/g, '')) ? null : 'El RFID debe tener 15 dígitos (ISO 11784/11785).';
}
