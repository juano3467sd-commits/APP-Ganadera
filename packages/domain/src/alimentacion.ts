/**
 * Alimentación y suplementación (§12): catálogo de alimentos, protocolos definidos por personas autorizadas,
 * consumo real y comparación planificado frente a real. La app nunca prescribe cantidades (§10, §11.1).
 */
import { diasEntre, gdpHistorial, redondear, type Pesaje } from './ganaderia';

export const TIPOS_ALIMENTO = ['pasto', 'concentrado', 'ensilaje', 'heno', 'sal_mineral', 'suplemento', 'subproducto', 'otro'] as const;
export type TipoAlimento = (typeof TIPOS_ALIMENTO)[number];
export const NOMBRE_TIPO_ALIMENTO: Record<TipoAlimento, string> = {
  pasto: 'Pasto o forraje de corte', concentrado: 'Concentrado', ensilaje: 'Ensilaje', heno: 'Heno', sal_mineral: 'Sal mineralizada',
  suplemento: 'Suplemento', subproducto: 'Subproducto (melaza, cascarilla, etc.)', otro: 'Otro',
};

export const UNIDADES_ALIMENTO = ['kg', 'g', 'l'] as const;
export type UnidadAlimento = (typeof UNIDADES_ALIMENTO)[number];

/** Frecuencia de suministro y tomas por día que representa. "A voluntad" no tiene cantidad planificada. */
export const FRECUENCIAS = { diaria: 1, dos_diarias: 2, interdiaria: 0.5, semanal: 1 / 7, a_voluntad: null } as const;
export type Frecuencia = keyof typeof FRECUENCIAS;
export const NOMBRE_FRECUENCIA: Record<Frecuencia, string> = {
  diaria: 'Una vez al día', dos_diarias: 'Dos veces al día', interdiaria: 'Día de por medio', semanal: 'Una vez por semana', a_voluntad: 'A voluntad',
};

export const METODOS_SUMINISTRO = ['comedero', 'saladero', 'racion_mezclada', 'pastoreo', 'otro'] as const;
export const NOMBRE_METODO_SUMINISTRO: Record<(typeof METODOS_SUMINISTRO)[number], string> = {
  comedero: 'Comedero', saladero: 'Saladero', racion_mezclada: 'Ración mezclada', pastoreo: 'En pastoreo', otro: 'Otro',
};

export interface ItemProtocolo { alimentoId: string; cantidad: number; frecuencia: Frecuencia }

/** Cantidad planificada por animal y por día (en la unidad del alimento), o null si es a voluntad. */
export function planPorAnimalDia(i: ItemProtocolo): number | null {
  const f = FRECUENCIAS[i.frecuencia];
  return f === null ? null : i.cantidad * f;
}

export interface Intervalo { animalId: string; desde: string; hasta: string | null }

/** Días-animal de un conjunto de asignaciones dentro de [desde, hasta], ambos inclusive. */
export function diasAnimal(asignaciones: readonly Intervalo[], desde: string, hasta: string): number {
  let total = 0;
  for (const a of asignaciones) {
    const ini = a.desde > desde ? a.desde : desde;
    // La asignación cerrada termina el día anterior a `hasta` (el cambio de protocolo empieza ese día).
    const finAsig = a.hasta ? sumarDiasIso(a.hasta, -1) : hasta;
    const fin = finAsig < hasta ? finAsig : hasta;
    if (fin >= ini) total += diasEntre(ini, fin) + 1;
  }
  return total;
}

function sumarDiasIso(dia: string, n: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface ConsumoAnimal { alimentoId: string; animalId: string; fecha: string; cantidad: number; costoCentavos: number | null }

export interface FilaComparacion {
  alimentoId: string;
  planificado: number | null;
  real: number;
  diferencia: number | null;
  porcentaje: number | null;     // real ÷ planificado × 100
  costoRealCentavos: number | null;
  limitacion: string | null;
}

/**
 * Planificado frente a real de un protocolo en un período.
 * Planificado = cantidad diaria por animal × días-animal asignados. Real = consumo registrado de esos animales,
 * mientras estaban asignados al protocolo, de los alimentos del protocolo.
 */
export function compararPlanReal(p: {
  items: readonly ItemProtocolo[];
  asignaciones: readonly Intervalo[];
  consumos: readonly ConsumoAnimal[];
  desde: string;
  hasta: string;
}): { diasAnimal: number; filas: FilaComparacion[] } {
  const da = diasAnimal(p.asignaciones, p.desde, p.hasta);
  const asignadoEn = (animalId: string, fecha: string) => p.asignaciones.some((a) => a.animalId === animalId && a.desde <= fecha && (!a.hasta || fecha < a.hasta));
  const filas = p.items.map((i): FilaComparacion => {
    const dia = planPorAnimalDia(i);
    const propios = p.consumos.filter((c) => c.alimentoId === i.alimentoId && c.fecha >= p.desde && c.fecha <= p.hasta && asignadoEn(c.animalId, c.fecha));
    const real = redondear(propios.reduce((s, c) => s + c.cantidad, 0), 3);
    const conCosto = propios.filter((c) => c.costoCentavos !== null);
    const planificado = dia === null ? null : redondear(dia * da, 3);
    return {
      alimentoId: i.alimentoId, planificado, real,
      diferencia: planificado === null ? null : redondear(real - planificado, 3),
      porcentaje: planificado ? redondear((real / planificado) * 100, 1) : null,
      costoRealCentavos: conCosto.length ? Math.round(conCosto.reduce((s, c) => s + c.costoCentavos!, 0)) : null,
      limitacion: dia === null ? 'Suministro a voluntad: no hay cantidad planificada para comparar.'
        : da === 0 ? 'Ningún animal estuvo asignado al protocolo en el período.'
        : !propios.length ? 'Sin consumo registrado en el período: no significa que no se haya suministrado.' : null,
    };
  });
  return { diasAnimal: da, filas };
}

/** GDP promedio del período de los animales asignados (resultado productivo). Solo con quienes tienen dos pesajes. */
export function gdpPromedioPeriodo(pesajesPorAnimal: ReadonlyMap<string, readonly Pesaje[]>, desde: string, hasta: string): { valor: number | null; n: number; total: number; limitacion: string | null } {
  const valores: number[] = [];
  for (const ps of pesajesPorAnimal.values()) {
    const g = gdpHistorial(ps.filter((x) => x.fecha >= desde && x.fecha <= hasta));
    if (g.ok) valores.push(g.valor.acumulada);
  }
  const total = pesajesPorAnimal.size;
  return {
    valor: valores.length ? redondear(valores.reduce((s, v) => s + v, 0) / valores.length, 3) : null,
    n: valores.length, total,
    limitacion: !valores.length ? 'Sin dos pesajes en el período: no hay GDP para relacionar con la alimentación.'
      : valores.length < total ? `GDP con ${valores.length} de ${total} animales.` : null,
  };
}

/** Reparte una cantidad total entre n animales (la diferencia de redondeo queda en el último). */
export function repartirCantidad(total: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor((total / n) * 1000) / 1000;
  const r = Array.from({ length: n }, () => base);
  r[n - 1] = redondear(total - base * (n - 1), 3);
  return r;
}
