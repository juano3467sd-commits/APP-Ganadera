/**
 * Potreros, capacidad de carga, aforo y rotación (§7, §7.1).
 * Todo resultado de este archivo es una ESTIMACIÓN para orientar al usuario; no sustituye una evaluación técnica
 * ni ejecuta movimientos (§7.1, principio 9).
 */
import { diasEntre, redondear, type ResultadoCalculo } from './ganaderia';
import { fechaDDMMAAAA } from './formato';

/**
 * Unidad de Gran Ganado (UGG): animal de 450 kg de peso vivo. Es la referencia más usada en Colombia,
 * pero hay fuentes que usan 400 kg; por eso es configurable por cuenta.
 */
export const KG_POR_UGG_PREDETERMINADO = 450;

export const METODOS_CAPACIDAD = ['ugg_ha', 'ha_animal', 'animales'] as const;
export type MetodoCapacidad = (typeof METODOS_CAPACIDAD)[number];

/** Explicación breve para ayudar a elegir el método (§7). */
export const EXPLICACION_METODOS: Record<MetodoCapacidad, { nombre: string; explicacion: string; unidad: string }> = {
  ugg_ha: {
    nombre: 'UGG por hectárea',
    unidad: 'UGG/ha',
    explicacion:
      'Cuántas Unidades de Gran Ganado (animal de 450 kg) soporta cada hectárea. Tiene en cuenta el tamaño de los animales: dos novillos de 225 kg equivalen a una UGG. Es el método recomendado cuando los animales se pesan.',
  },
  ha_animal: {
    nombre: 'Hectáreas por animal',
    unidad: 'ha/animal',
    explicacion:
      'Cuántas hectáreas necesita cada animal, sin importar su peso. Es sencillo y útil cuando no hay pesajes, pero no distingue un ternero de una vaca adulta.',
  },
  animales: {
    nombre: 'Número fijo de animales',
    unidad: 'animales',
    explicacion:
      'Un máximo de animales definido por la experiencia de la finca. Útil para potreros pequeños o corrales; no se ajusta al área ni al peso.',
  },
};

export interface CargaLote {
  /** Animales activos en el lote. */
  animales: number;
  /** Último peso conocido de cada animal (kg); null si no tiene pesajes. */
  pesos: readonly (number | null)[];
}

export interface CargaCalculada {
  animales: number;
  animalesConPeso: number;
  /** UGG de los animales con peso conocido. Null si ninguno tiene peso. */
  ugg: number | null;
  /** true si faltan pesos: la UGG es parcial y no debe presentarse como definitiva (§26.23). */
  uggParcial: boolean;
}

export function calcularCarga(c: CargaLote, kgPorUgg = KG_POR_UGG_PREDETERMINADO): CargaCalculada {
  const conPeso = c.pesos.filter((p): p is number => p !== null && p > 0);
  const ugg = conPeso.length ? redondear(conPeso.reduce((s, p) => s + p, 0) / kgPorUgg, 2) : null;
  return { animales: c.animales, animalesConPeso: conPeso.length, ugg, uggParcial: conPeso.length < c.animales };
}

export interface CapacidadPotrero {
  metodo: MetodoCapacidad | null;
  valor: number | null;
  areaHa: number | null;
}

export interface EvaluacionCapacidad {
  /** Máximo según el método, en la unidad del método ('ugg' o 'animales'). */
  maximo: number;
  unidad: 'ugg' | 'animales';
  /** Carga actual en la misma unidad; null si no puede calcularse con los datos disponibles. */
  actual: number | null;
  /** Porcentaje de uso (0–100+); null si no hay datos suficientes. */
  porcentaje: number | null;
  excede: boolean;
  /** Advertencia cuando el cálculo se basa en datos incompletos. */
  limitacion: string | null;
}

/** Compara la carga de un lote con la capacidad configurada del potrero. Nunca bloquea: solo informa. */
export function evaluarCapacidad(cap: CapacidadPotrero, carga: CargaCalculada): ResultadoCalculo<EvaluacionCapacidad> {
  if (!cap.metodo || cap.valor === null || cap.valor <= 0) return { ok: false, limitacion: 'El potrero no tiene capacidad configurada.' };
  if (cap.metodo === 'animales') {
    const maximo = cap.valor;
    return { ok: true, valor: { maximo, unidad: 'animales', actual: carga.animales, porcentaje: redondear((carga.animales / maximo) * 100, 1), excede: carga.animales > maximo, limitacion: null } };
  }
  if (cap.areaHa === null || cap.areaHa <= 0) return { ok: false, limitacion: 'El potrero no tiene área registrada.' };
  if (cap.metodo === 'ha_animal') {
    const maximo = Math.floor(cap.areaHa / cap.valor + 1e-9);
    return { ok: true, valor: { maximo, unidad: 'animales', actual: carga.animales, porcentaje: maximo > 0 ? redondear((carga.animales / maximo) * 100, 1) : null, excede: carga.animales > maximo, limitacion: null } };
  }
  const maximo = redondear(cap.areaHa * cap.valor, 2);
  if (carga.animales === 0) return { ok: true, valor: { maximo, unidad: 'ugg', actual: 0, porcentaje: 0, excede: false, limitacion: null } };
  if (carga.ugg === null) {
    return { ok: true, valor: { maximo, unidad: 'ugg', actual: null, porcentaje: null, excede: false, limitacion: 'Ningún animal del lote tiene pesaje: no se puede calcular la carga en UGG.' } };
  }
  const limitacion = carga.uggParcial
    ? `Solo ${carga.animalesConPeso} de ${carga.animales} animales tienen pesaje: la carga real es mayor que la mostrada.`
    : null;
  return {
    ok: true,
    valor: { maximo, unidad: 'ugg', actual: carga.ugg, porcentaje: redondear((carga.ugg / maximo) * 100, 1), excede: carga.ugg > maximo, limitacion },
  };
}

// ---------------------------------------------------------------- Aforo

export interface EntradaAforo {
  /** Forraje verde cortado en cada lanzamiento del marco, en kg. Mínimo 3 muestras. */
  muestrasKg: readonly number[];
  /** Área del marco en m² (p. ej. 1 m² o 0,25 m²). */
  areaMarcoM2: number;
  /** Materia seca del forraje en % (se obtiene secando una submuestra o de tablas; típico 18–30 %). */
  porcentajeMateriaSeca: number;
  /** Proporción del forraje que el animal aprovecha, en % (típico 40–60 %). */
  porcentajeUtilizacion: number;
  /** Área del potrero en hectáreas. */
  areaHa: number;
  /** Consumo diario de materia seca como % del peso vivo (típico 2,5–3 %). */
  consumoPorcentajePv?: number;
  kgPorUgg?: number;
  /** Días de ocupación planeados, para estimar cuántas UGG soporta el potrero en ese tiempo. */
  diasOcupacion?: number | null;
  /** UGG del lote que entraría o está en el potrero, para estimar la duración del pastoreo. */
  uggLote?: number | null;
}

export interface ResultadoAforo {
  forrajeVerdeKgM2: number;
  materiaSecaKgHa: number;
  /** Forraje aprovechable en todo el potrero, kg de materia seca. */
  ofertaKgMs: number;
  consumoUggKgMsDia: number;
  /** UGG-día que ofrece el potrero (ofertaKgMs / consumo diario por UGG). */
  uggDia: number;
  /** UGG que soporta durante los días de ocupación indicados. */
  capacidadUgg: number | null;
  /** Días que alcanzaría el forraje para el lote indicado. */
  duracionDias: number | null;
  advertencias: string[];
}

export const AFORO_NOTA =
  'Estimación con el método del marco (cuadro): promedio de forraje verde × % de materia seca × % de utilización. Orienta la decisión; no sustituye una evaluación técnica.';

export function calcularAforo(e: EntradaAforo): ResultadoCalculo<ResultadoAforo> {
  const muestras = e.muestrasKg.filter((m) => Number.isFinite(m));
  if (muestras.length < 3) return { ok: false, limitacion: 'Se requieren al menos 3 muestras del marco en distintos puntos del potrero.' };
  if (muestras.some((m) => m < 0)) return { ok: false, limitacion: 'Las muestras no pueden ser negativas.' };
  if (!(e.areaMarcoM2 > 0)) return { ok: false, limitacion: 'El área del marco debe ser mayor que cero.' };
  if (!(e.areaHa > 0)) return { ok: false, limitacion: 'El potrero no tiene área registrada.' };
  if (!(e.porcentajeMateriaSeca > 0 && e.porcentajeMateriaSeca <= 100)) return { ok: false, limitacion: 'El % de materia seca debe estar entre 0 y 100.' };
  if (!(e.porcentajeUtilizacion > 0 && e.porcentajeUtilizacion <= 100)) return { ok: false, limitacion: 'El % de utilización debe estar entre 0 y 100.' };
  const consumoPct = e.consumoPorcentajePv ?? 3;
  if (!(consumoPct > 0 && consumoPct <= 10)) return { ok: false, limitacion: 'El consumo debe estar entre 0 y 10 % del peso vivo.' };
  const kgUgg = e.kgPorUgg ?? KG_POR_UGG_PREDETERMINADO;

  const advertencias: string[] = [];
  const promedio = muestras.reduce((s, m) => s + m, 0) / muestras.length;
  const fvM2 = promedio / e.areaMarcoM2;
  if (e.porcentajeMateriaSeca < 12 || e.porcentajeMateriaSeca > 45) advertencias.push('El % de materia seca está fuera del rango habitual (12–45 %). Verifique el dato.');
  if (e.porcentajeUtilizacion > 75) advertencias.push('Una utilización mayor al 75 % puede sobrepastorear el potrero.');
  if (muestras.length < 5) advertencias.push('Con menos de 5 muestras la estimación es poco representativa.');

  const msHa = fvM2 * 10_000 * (e.porcentajeMateriaSeca / 100);
  const oferta = msHa * e.areaHa * (e.porcentajeUtilizacion / 100);
  const consumo = kgUgg * (consumoPct / 100);
  const uggDia = oferta / consumo;
  const capacidadUgg = e.diasOcupacion && e.diasOcupacion > 0 ? uggDia / e.diasOcupacion : null;
  const duracionDias = e.uggLote && e.uggLote > 0 ? uggDia / e.uggLote : null;
  return {
    ok: true,
    valor: {
      forrajeVerdeKgM2: redondear(fvM2, 3),
      materiaSecaKgHa: redondear(msHa, 0),
      ofertaKgMs: redondear(oferta, 0),
      consumoUggKgMsDia: redondear(consumo, 2),
      uggDia: redondear(uggDia, 1),
      capacidadUgg: capacidadUgg === null ? null : redondear(capacidadUgg, 2),
      duracionDias: duracionDias === null ? null : Math.floor(duracionDias + 1e-9),
      advertencias,
    },
  };
}

// ---------------------------------------------------------------- Rotación

export type SituacionPotrero = 'ocupado' | 'descanso' | 'disponible' | 'mantenimiento' | 'inactivo';

export interface EntradaRotacion {
  estado: 'activo' | 'mantenimiento' | 'inactivo';
  /** Fecha (AAAA-MM-DD) de entrada del lote actual, si está ocupado. */
  entradaActual: string | null;
  /** Fecha de la última salida, si está desocupado. */
  ultimaSalida: string | null;
  diasOcupacion: number | null;
  diasDescanso: number | null;
  /** Duración estimada por el último aforo (días), si existe y es reciente. */
  duracionAforo: number | null;
  hoy: string;
}

export interface SugerenciaRotacion {
  situacion: SituacionPotrero;
  /** Fecha sugerida para sacar el lote (si está ocupado). */
  salidaSugerida: string | null;
  /** Fecha desde la cual el potrero habrá completado el descanso (si está en descanso). */
  disponibleDesde: string | null;
  diasEnSituacion: number | null;
  vencida: boolean;
  /** Explicación de cómo se calculó, para que el usuario decida (§7.1: la sugerencia no ejecuta movimientos). */
  explicacion: string;
}

function sumarDias(iso: string, dias: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function sugerirRotacion(e: EntradaRotacion): SugerenciaRotacion {
  if (e.estado === 'inactivo') return { situacion: 'inactivo', salidaSugerida: null, disponibleDesde: null, diasEnSituacion: null, vencida: false, explicacion: 'Potrero inactivo.' };
  if (e.entradaActual) {
    const dias = diasEntre(e.entradaActual, e.hoy);
    const candidatos: { dias: number; fuente: string }[] = [];
    if (e.diasOcupacion && e.diasOcupacion > 0) candidatos.push({ dias: e.diasOcupacion, fuente: `${e.diasOcupacion} días de ocupación configurados` });
    if (e.duracionAforo !== null && e.duracionAforo >= 0) candidatos.push({ dias: e.duracionAforo, fuente: `forraje estimado por el último aforo (${e.duracionAforo} días)` });
    if (!candidatos.length) {
      return { situacion: 'ocupado', salidaSugerida: null, disponibleDesde: null, diasEnSituacion: dias, vencida: false, explicacion: 'Configure los días de ocupación o registre un aforo para recibir una sugerencia de rotación.' };
    }
    const menor = candidatos.reduce((a, b) => (b.dias < a.dias ? b : a));
    const salida = sumarDias(e.entradaActual, menor.dias);
    return {
      situacion: 'ocupado', salidaSugerida: salida, disponibleDesde: null, diasEnSituacion: dias, vencida: salida < e.hoy,
      explicacion: `Sugerencia basada en ${menor.fuente}. Es una guía: el traslado debe decidirse y registrarse por una persona autorizada.`,
    };
  }
  if (e.estado === 'mantenimiento') return { situacion: 'mantenimiento', salidaSugerida: null, disponibleDesde: null, diasEnSituacion: null, vencida: false, explicacion: 'Potrero en mantenimiento.' };
  if (e.ultimaSalida && e.diasDescanso && e.diasDescanso > 0) {
    const dias = diasEntre(e.ultimaSalida, e.hoy);
    const desde = sumarDias(e.ultimaSalida, e.diasDescanso);
    if (desde > e.hoy) {
      return { situacion: 'descanso', salidaSugerida: null, disponibleDesde: desde, diasEnSituacion: dias, vencida: false, explicacion: `En descanso: completa ${e.diasDescanso} días el ${fechaDDMMAAAA(desde)}.` };
    }
    return { situacion: 'disponible', salidaSugerida: null, disponibleDesde: desde, diasEnSituacion: dias, vencida: false, explicacion: `Completó ${e.diasDescanso} días de descanso.` };
  }
  return {
    situacion: 'disponible', salidaSugerida: null, disponibleDesde: null, diasEnSituacion: e.ultimaSalida ? diasEntre(e.ultimaSalida, e.hoy) : null, vencida: false,
    explicacion: e.ultimaSalida ? 'Configure los días de descanso para saber cuándo se recupera el forraje.' : 'Sin ocupaciones registradas.',
  };
}
