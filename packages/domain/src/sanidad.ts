/** Reglas sanitarias (§11, §11.1). La app registra lo indicado por el profesional: no diagnostica ni prescribe. */
import { diasEntre } from './ganaderia';

export const TIPOS_SANITARIOS = [
  'vacuna', 'vitamina', 'desparasitacion', 'enfermedad', 'tratamiento', 'herida_curacion', 'procedimiento', 'suplementacion', 'observacion_clinica',
] as const;
export type TipoSanitario = (typeof TIPOS_SANITARIOS)[number];

export const NOMBRE_TIPO_SANITARIO: Record<TipoSanitario, string> = {
  vacuna: 'Vacuna', vitamina: 'Vitamina', desparasitacion: 'Desparasitación', enfermedad: 'Enfermedad', tratamiento: 'Tratamiento',
  herida_curacion: 'Herida y curación', procedimiento: 'Procedimiento', suplementacion: 'Suplementación', observacion_clinica: 'Observación clínica',
};

export const VIAS = ['subcutanea', 'intramuscular', 'intravenosa', 'oral', 'topica', 'intramamaria', 'pour_on', 'otra'] as const;
export type Via = (typeof VIAS)[number];

export function sumarDias(iso: string, dias: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export interface MedicamentoRetiro { retiroCarneDias?: number | null; retiroLecheDias?: number | null }

/**
 * Fin del período de retiro: el mayor de los medicamentos aplicados, contado desde el día de aplicación.
 * El último día de retiro es aplicación + días; desde el día siguiente el animal queda libre.
 */
export function calcularRetiro(diaAplicacion: string, meds: readonly MedicamentoRetiro[]): { carneHasta: string | null; lecheHasta: string | null } {
  const max = (k: keyof MedicamentoRetiro) => Math.max(0, ...meds.map((m) => m[k] ?? 0));
  const c = max('retiroCarneDias');
  const l = max('retiroLecheDias');
  return { carneHasta: c > 0 ? sumarDias(diaAplicacion, c) : null, lecheHasta: l > 0 ? sumarDias(diaAplicacion, l) : null };
}

export function retiroVigente(hasta: string | null, hoy: string): boolean {
  return !!hasta && hasta >= hoy;
}

/** Advertencias de un medicamento (no bloquean: se registra lo que realmente ocurrió, §24). */
export function advertenciasMedicamento(m: { nombreComercial: string; vencimiento?: string | null }, diaAplicacion: string): string[] {
  const w: string[] = [];
  if (m.vencimiento && m.vencimiento < diaAplicacion) w.push(`${m.nombreComercial}: el producto estaba vencido al aplicarlo (${m.vencimiento}).`);
  return w;
}

export interface CriteriosProtocolo {
  sexo?: 'M' | 'H' | null;
  categorias?: string[] | null;
  edadMinMeses?: number | null;
  edadMaxMeses?: number | null;
  sistemas?: string[] | null;
}

/** Un animal cumple el protocolo si satisface todos los criterios definidos. Sin fecha de nacimiento no se presume la edad. */
export function cumpleCriterios(
  a: { sexo: 'M' | 'H'; categoria: string; fechaNacimiento: string | null; sistemaLote: string | null },
  c: CriteriosProtocolo, hoy: string,
): { cumple: boolean; motivo?: string } {
  if (c.sexo && a.sexo !== c.sexo) return { cumple: false, motivo: 'sexo' };
  if (c.categorias?.length && !c.categorias.includes(a.categoria)) return { cumple: false, motivo: 'categoría' };
  if (c.sistemas?.length && (!a.sistemaLote || !c.sistemas.includes(a.sistemaLote))) return { cumple: false, motivo: 'sistema productivo' };
  if (c.edadMinMeses != null || c.edadMaxMeses != null) {
    if (!a.fechaNacimiento) return { cumple: false, motivo: 'sin fecha de nacimiento' };
    const meses = Math.floor(diasEntre(a.fechaNacimiento, hoy) / 30.4375);
    if (c.edadMinMeses != null && meses < c.edadMinMeses) return { cumple: false, motivo: 'edad' };
    if (c.edadMaxMeses != null && meses > c.edadMaxMeses) return { cumple: false, motivo: 'edad' };
  }
  return { cumple: true };
}

export const ESTADOS_ENFERMEDAD = ['sospechada', 'confirmada', 'descartada', 'resuelta'] as const;
export type EstadoEnfermedad = (typeof ESTADOS_ENFERMEDAD)[number];
/** Transiciones permitidas. Una enfermedad activa (sospechada o confirmada) es una restricción sanitaria para la venta. */
export const TRANSICIONES_ENFERMEDAD: Record<EstadoEnfermedad, readonly EstadoEnfermedad[]> = {
  sospechada: ['confirmada', 'descartada'],
  confirmada: ['resuelta'],
  descartada: [],
  resuelta: [],
};
