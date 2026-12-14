/** Compras y ventas de animales (§15): valoración por kilogramo vivo, por arroba (12,5 kg) o por precio total, y reparto de gastos asociados. */
import { KG_POR_ARROBA } from './ganaderia';
import { repartirCentavos } from './costos';

export const MODALIDADES_PRECIO = ['kg', 'arroba', 'total'] as const;
export type ModalidadPrecio = (typeof MODALIDADES_PRECIO)[number];
export const NOMBRE_MODALIDAD_PRECIO: Record<ModalidadPrecio, string> = { kg: 'Por kilogramo vivo', arroba: 'Por arroba (12,5 kg)', total: 'Precio total' };
export const TIPOS_TERCERO = ['persona', 'empresa', 'finca', 'frigorifico', 'intermediario', 'otro'] as const;
export type TipoTercero = (typeof TIPOS_TERCERO)[number];
export const NOMBRE_TIPO_TERCERO: Record<TipoTercero, string> = {
  persona: 'Persona', empresa: 'Empresa', finca: 'Finca', frigorifico: 'Frigorífico', intermediario: 'Intermediario', otro: 'Otro',
};

export interface EntradaValoracion {
  modalidad: ModalidadPrecio;
  /** Centavos por kg (modalidad kg) o por arroba (modalidad arroba). */
  precioUnitarioCentavos?: number | null;
  /** Centavos del total de los animales (modalidad total). */
  precioTotalCentavos?: number | null;
  /** Peso de cada animal en kg; null si no se pesó. */
  pesosKg: readonly (number | null)[];
  /** Gastos asociados (transporte y otros) que se reparten entre los animales. */
  gastosCentavos?: number;
}
export type Valoracion =
  | { error: string }
  | { precios: number[]; gastos: number[]; totalAnimalesCentavos: number; gastosCentavos: number; totalCentavos: number; pesoTotalKg: number | null; precioKgEfectivoCentavos: number | null };

/**
 * Valora cada animal. Por kg o arroba exige el peso de todos (no se inventan pesos) y redondea cada animal al centavo.
 * Con precio total se reparte por peso si todos están pesados y, si no, por partes iguales. Los gastos se reparten en proporción al precio de cada animal.
 */
export function valorarAnimales(e: EntradaValoracion): Valoracion {
  const n = e.pesosKg.length;
  if (!n) return { error: 'Incluya al menos un animal.' };
  if (e.pesosKg.some((p) => p !== null && !(p > 0))) return { error: 'Cada peso debe ser mayor que cero.' };
  const pesados = e.pesosKg.every((p) => p !== null);
  const pesoTotalKg = pesados ? Math.round((e.pesosKg as number[]).reduce((s, p) => s + p, 0) * 100) / 100 : null;
  let precios: number[];
  if (e.modalidad === 'kg' || e.modalidad === 'arroba') {
    if (!(e.precioUnitarioCentavos && e.precioUnitarioCentavos > 0)) return { error: e.modalidad === 'kg' ? 'Indique el precio por kilogramo.' : 'Indique el precio por arroba.' };
    if (!pesados) return { error: `Con precio ${e.modalidad === 'kg' ? 'por kilogramo' : 'por arroba'} se necesita el peso de cada animal.` };
    const factor = e.modalidad === 'kg' ? 1 : 1 / KG_POR_ARROBA;
    precios = (e.pesosKg as number[]).map((p) => Math.round(p * factor * e.precioUnitarioCentavos!));
  } else {
    if (!(e.precioTotalCentavos && e.precioTotalCentavos > 0)) return { error: 'Indique el precio total.' };
    const ids = e.pesosKg.map((_, i) => String(i).padStart(6, '0'));
    const partes = repartirCentavos(e.precioTotalCentavos, ids.map((id, i) => ({ id, peso: pesados ? (e.pesosKg[i] as number) : 1 })));
    precios = ids.map((id) => partes.find((p) => p.id === id)!.centavos);
  }
  const gastosCentavos = Math.max(0, Math.round(e.gastosCentavos ?? 0));
  const ids = precios.map((_, i) => String(i).padStart(6, '0'));
  const pg = gastosCentavos ? repartirCentavos(gastosCentavos, ids.map((id, i) => ({ id, peso: precios[i]! }))) : [];
  const gastos = ids.map((id) => pg.find((p) => p.id === id)?.centavos ?? 0);
  const totalAnimalesCentavos = precios.reduce((s, p) => s + p, 0);
  const totalCentavos = totalAnimalesCentavos + gastosCentavos;
  return {
    precios, gastos, totalAnimalesCentavos, gastosCentavos, totalCentavos, pesoTotalKg,
    precioKgEfectivoCentavos: pesoTotalKg ? Math.round(totalCentavos / pesoTotalKg) : null,
  };
}

export type TipoRestriccion = 'enfermedad_activa' | 'tratamiento_pendiente' | 'retiro_carne' | 'retiro_leche' | 'cuarentena';
/**
 * Política de restricciones sanitarias para confirmar una venta (§11.1, aceptación 8):
 * - Cuarentena activa: bloquea; primero se autoriza la salida de cuarentena (§13).
 * - Retiro de carne vigente con destino a frigorífico: bloquea siempre (no se autoriza la entrada a sacrificio).
 * - Enfermedad activa, tratamiento pendiente, retiro de leche o retiro de carne con otro destino: requieren autorización
 *   excepcional con motivo de quien puede aprobar ventas.
 */
export function evaluarRestriccionesVenta(restricciones: readonly { tipo: TipoRestriccion; mensaje: string }[], tipoComprador: string) {
  const bloqueos: string[] = [];
  const autorizables: string[] = [];
  for (const r of restricciones) {
    if (r.tipo === 'cuarentena') bloqueos.push(`${r.mensaje} Autorice primero la salida de cuarentena.`);
    else if (r.tipo === 'retiro_carne' && tipoComprador === 'frigorifico') bloqueos.push(`${r.mensaje} No se puede vender a un frigorífico durante el retiro.`);
    else autorizables.push(r.mensaje);
  }
  return { bloqueos, autorizables };
}

export const CONCEPTOS_INGRESO = ['leche', 'genetica', 'semen', 'estiercol', 'arrendamiento', 'servicios', 'subsidio', 'otro'] as const;
export type ConceptoIngreso = (typeof CONCEPTOS_INGRESO)[number];
export const NOMBRE_CONCEPTO_INGRESO: Record<ConceptoIngreso | 'venta_animales', string> = {
  venta_animales: 'Venta de animales', leche: 'Leche', genetica: 'Genética (animales de cría, embriones)', semen: 'Semen', estiercol: 'Estiércol o abono',
  arrendamiento: 'Arrendamiento de potreros', servicios: 'Servicios (monta, maquila, etc.)', subsidio: 'Apoyos o subsidios', otro: 'Otro',
};
