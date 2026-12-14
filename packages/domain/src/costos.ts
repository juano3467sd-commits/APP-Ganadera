/**
 * Costos (§14): categorías, reparto de un costo entre animales y participación de propietarios.
 * - Reparto en centavos por el método del mayor residuo: la suma de las partes es exactamente el total.
 * - Participación: por porcentaje (suma 100 %) o por monto exacto (los porcentajes salen de los montos).
 *   La participación en la propiedad es distinta de quién paga un gasto.
 */

export const CATEGORIAS_COSTO = ['mano_obra', 'alimento', 'medicamento', 'vacuna', 'suplemento', 'insumo', 'transporte', 'servicios', 'arrendamiento', 'mantenimiento', 'administracion', 'impuestos', 'otro'] as const;
export type CategoriaCosto = (typeof CATEGORIAS_COSTO)[number];
export const NOMBRE_CATEGORIA_COSTO: Record<CategoriaCosto, string> = {
  mano_obra: 'Mano de obra', alimento: 'Alimentos', medicamento: 'Medicamentos', vacuna: 'Vacunas', suplemento: 'Suplementos', insumo: 'Insumos',
  transporte: 'Transporte', servicios: 'Servicios públicos', arrendamiento: 'Arrendamiento', mantenimiento: 'Mantenimiento', administracion: 'Administración',
  impuestos: 'Impuestos', otro: 'Otro',
};
export const DESTINOS_COSTO = ['animal', 'lote', 'potrero', 'finca', 'sistema', 'actividad', 'empresa'] as const;
export type DestinoCosto = (typeof DESTINOS_COSTO)[number];
export const NOMBRE_DESTINO_COSTO: Record<DestinoCosto, string> = {
  animal: 'Animal', lote: 'Lote', potrero: 'Potrero', finca: 'Finca', sistema: 'Sistema productivo', actividad: 'Actividad', empresa: 'Empresa',
};
export const METODOS_DISTRIBUCION = ['ninguno', 'animales', 'peso', 'manual'] as const;
export type MetodoDistribucion = (typeof METODOS_DISTRIBUCION)[number];
export const NOMBRE_METODO_DISTRIBUCION: Record<MetodoDistribucion, string> = {
  ninguno: 'Sin repartir (queda en el destino)', animales: 'Por número de animales', peso: 'Por peso vivo (equivale a UGG)', manual: 'Porcentaje manual por lote',
};

/** Reparte un total en centavos según pesos relativos (mayor residuo). Pesos no positivos no reciben parte. */
export function repartirCentavos<T extends string>(total: number, pesos: readonly { id: T; peso: number }[]): { id: T; centavos: number }[] {
  const validos = pesos.filter((p) => p.peso > 0);
  const suma = validos.reduce((s, p) => s + p.peso, 0);
  if (!validos.length || suma <= 0) return [];
  const exactos = validos.map((p) => ({ id: p.id, exacto: (total * p.peso) / suma }));
  const partes = exactos.map((e) => ({ id: e.id, centavos: Math.floor(e.exacto), resto: e.exacto - Math.floor(e.exacto) }));
  let faltan = total - partes.reduce((s, p) => s + p.centavos, 0);
  for (const p of [...partes].sort((a, b) => b.resto - a.resto || (a.id < b.id ? -1 : 1))) {
    if (faltan <= 0) break;
    p.centavos++; faltan--;
  }
  return partes.map(({ id, centavos }) => ({ id, centavos }));
}

export interface Participante { nombre: string; porcentaje?: number | null; montoCentavos?: number | null }

/** Valida la participación: todos por porcentaje (suma 100 %) o todos por monto. Devuelve los porcentajes efectivos. */
export function validarParticipacion(ps: readonly Participante[]): { porcentajes: number[] } | { error: string } {
  if (!ps.length) return { error: 'Indique al menos un participante.' };
  const nombres = new Set(ps.map((p) => p.nombre.trim().toLowerCase()));
  if (nombres.size !== ps.length) return { error: 'Cada participante aparece una sola vez.' };
  const porPct = ps.every((p) => p.porcentaje != null && p.montoCentavos == null);
  const porMonto = ps.every((p) => p.montoCentavos != null && p.porcentaje == null);
  if (!porPct && !porMonto) return { error: 'Use porcentajes para todos los participantes o montos para todos.' };
  if (porPct) {
    if (ps.some((p) => !(p.porcentaje! > 0))) return { error: 'Cada porcentaje debe ser mayor que cero.' };
    const suma = Math.round(ps.reduce((s, p) => s + p.porcentaje!, 0) * 10000) / 10000;
    if (suma !== 100) return { error: `Los porcentajes deben sumar 100 % (suman ${suma} %).` };
    return { porcentajes: ps.map((p) => p.porcentaje!) };
  }
  if (ps.some((p) => !(p.montoCentavos! > 0))) return { error: 'Cada monto debe ser mayor que cero.' };
  const total = ps.reduce((s, p) => s + p.montoCentavos!, 0);
  return { porcentajes: ps.map((p) => Math.round((p.montoCentavos! / total) * 1_000_000) / 10_000) };
}

/** Parte de cada participante en un total y saldo frente a lo que pagó (positivo = pagó de más). */
export function saldosParticipantes(total: number, ps: readonly { id: string; porcentaje: number }[], pagado: ReadonlyMap<string, number>) {
  const partes = repartirCentavos(total, ps.map((p) => ({ id: p.id, peso: p.porcentaje })));
  return ps.map((p) => {
    const parte = partes.find((x) => x.id === p.id)?.centavos ?? 0;
    const pago = pagado.get(p.id) ?? 0;
    return { id: p.id, porcentaje: p.porcentaje, parteCentavos: parte, pagadoCentavos: pago, saldoCentavos: pago - parte };
  });
}
