/** Cálculos ganaderos con precisión documentada (§8.2, §10, §6.2). */

export const KG_POR_ARROBA = 12.5;

/** Convierte kg a arrobas (presentación). No redondea: el redondeo es responsabilidad de la vista. */
export function kgAArrobas(kg: number): number {
  return kg / KG_POR_ARROBA;
}
export function arrobasAKg(arrobas: number): number {
  return arrobas * KG_POR_ARROBA;
}

/** Redondeo decimal sin errores de coma flotante típicos (0.1+0.2). */
export function redondear(valor: number, decimales = 2): number {
  const f = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * f) / f;
}

const MS_DIA = 86_400_000;

/** Días calendario entre dos fechas ISO (yyyy-mm-dd), independientes de la hora. */
export function diasEntre(desdeISO: string, hastaISO: string): number {
  const d = Date.UTC(+desdeISO.slice(0, 4), +desdeISO.slice(5, 7) - 1, +desdeISO.slice(8, 10));
  const h = Date.UTC(+hastaISO.slice(0, 4), +hastaISO.slice(5, 7) - 1, +hastaISO.slice(8, 10));
  return Math.round((h - d) / MS_DIA);
}

export interface Pesaje { fecha: string; kg: number }

export type ResultadoCalculo<T> =
  | { ok: true; valor: T }
  | { ok: false; limitacion: string };

/** Ganancia diaria de peso entre dos pesajes. Nunca calcula con datos insuficientes (§9, §24). */
export function gdp(inicial: Pesaje, final: Pesaje): ResultadoCalculo<number> {
  const dias = diasEntre(inicial.fecha, final.fecha);
  if (dias <= 0) return { ok: false, limitacion: 'Se requieren dos pesajes en fechas distintas y en orden cronológico.' };
  if (inicial.kg <= 0 || final.kg <= 0) return { ok: false, limitacion: 'Pesos inválidos.' };
  return { ok: true, valor: (final.kg - inicial.kg) / dias };
}

/**
 * GDP acumulada (primer → último pesaje) y del último período (último pesaje frente al más reciente de una fecha anterior).
 * Varios pesajes el mismo día: cuenta el último registrado. El período es null si no hay un pesaje de fecha anterior.
 */
export function gdpHistorial(pesajes: readonly Pesaje[]): ResultadoCalculo<{ acumulada: number; periodo: number | null }> {
  if (pesajes.length < 2) return { ok: false, limitacion: 'Se requieren al menos dos pesajes.' };
  const orden = pesajes.map((p, i) => ({ ...p, i })).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.i - b.i);
  const ultimo = orden[orden.length - 1]!;
  const acum = gdp(orden[0]!, ultimo);
  if (!acum.ok) return { ok: false, limitacion: 'Se requieren pesajes en al menos dos fechas distintas.' };
  // Existe porque la acumulada fue válida (hay al menos una fecha anterior a la última).
  const previo = [...orden].reverse().find((p) => p.fecha < ultimo.fecha)!;
  const per = gdp(previo, ultimo);
  return { ok: true, valor: { acumulada: acum.valor, periodo: per.ok ? per.valor : null } };
}

export interface ClaseGdp { codigo: string; nombre: string; minExclusivo: number | null; maxInclusivo: number | null }

/** Clases predeterminadas aprobadas: baja 0–0,30; media >0,30–0,55; alta >0,55 kg/día. */
export const CLASES_GDP_PREDETERMINADAS: readonly ClaseGdp[] = [
  { codigo: 'baja', nombre: 'Baja', minExclusivo: null, maxInclusivo: 0.3 },
  { codigo: 'media', nombre: 'Media', minExclusivo: 0.3, maxInclusivo: 0.55 },
  { codigo: 'alta', nombre: 'Alta', minExclusivo: 0.55, maxInclusivo: null },
];

/** Valida que las clases definidas por el usuario sean contiguas y sin superposición. */
export function validarClasesGdp(clases: readonly ClaseGdp[]): string[] {
  const errores: string[] = [];
  if (clases.length === 0) return ['Debe existir al menos una clase.'];
  if (clases[0]!.minExclusivo !== null) errores.push('La primera clase no debe tener límite inferior.');
  if (clases[clases.length - 1]!.maxInclusivo !== null) errores.push('La última clase no debe tener límite superior.');
  for (let i = 1; i < clases.length; i++) {
    const prev = clases[i - 1]!, cur = clases[i]!;
    if (prev.maxInclusivo === null || cur.minExclusivo !== prev.maxInclusivo) {
      errores.push(`La clase "${cur.nombre}" debe iniciar exactamente donde termina "${prev.nombre}".`);
    }
    if (cur.maxInclusivo !== null && cur.minExclusivo !== null && cur.maxInclusivo <= cur.minExclusivo) {
      errores.push(`La clase "${cur.nombre}" tiene un rango vacío.`);
    }
  }
  return errores;
}

export function clasificarGdp(valor: number, clases: readonly ClaseGdp[] = CLASES_GDP_PREDETERMINADAS): ClaseGdp {
  for (const c of clases) {
    const sobreMin = c.minExclusivo === null || valor > c.minExclusivo;
    const bajoMax = c.maxInclusivo === null || valor <= c.maxInclusivo;
    if (sobreMin && bajoMax) return c;
  }
  // Valores negativos (pérdida de peso) caen en la primera clase.
  return clases[0]!;
}

/**
 * Costo de oportunidad de ceba (indicador gerencial, separado de la contabilidad).
 * Interés compuesto: CO = capital × ((1 + tasa)^(días / díasPeriodo) − 1)
 * Interés simple:    CO = capital × tasa × (días / díasPeriodo)
 * `capitalCentavos` en la unidad mínima de la moneda; el resultado también.
 */
export function costoOportunidad(params: {
  capitalCentavos: number;
  fechaEntrada: string;
  fechaCorte: string;
  tasaPeriodo: number; // p. ej. 0.12 = 12 % por período
  diasPeriodo: number; // p. ej. 365
  metodo: 'compuesto' | 'simple';
}): ResultadoCalculo<{ dias: number; costoCentavos: number }> {
  const dias = diasEntre(params.fechaEntrada, params.fechaCorte);
  if (dias < 0) return { ok: false, limitacion: 'La fecha de corte es anterior a la de entrada.' };
  if (params.diasPeriodo <= 0) return { ok: false, limitacion: 'El período debe ser mayor que cero.' };
  if (params.tasaPeriodo < 0) return { ok: false, limitacion: 'La tasa no puede ser negativa.' };
  const fraccion = dias / params.diasPeriodo;
  const factor = params.metodo === 'compuesto' ? (1 + params.tasaPeriodo) ** fraccion - 1 : params.tasaPeriodo * fraccion;
  return { ok: true, valor: { dias, costoCentavos: Math.round(params.capitalCentavos * factor) } };
}
