/**
 * Tablero gerencial (§6): secciones por perfil, consolidación de varias fincas y comparación entre períodos.
 * Reglas puras: el servidor calcula los indicadores de cada finca y aquí se consolidan con las mismas definiciones
 * que usan los informes (aceptación 13). No se comparan fincas entre sí (§6): solo períodos de la misma selección.
 */
import type { Permiso } from './permisos';
import { diasEntre } from './ganaderia';
import { sumarDias } from './sanidad';

export const SECCIONES_TABLERO = ['tareas', 'alertas', 'inventario', 'reproduccion', 'ceba', 'sanidad', 'alimentacion', 'movimientos', 'insumos', 'finanzas', 'calidad'] as const;
export type SeccionTablero = (typeof SECCIONES_TABLERO)[number];
export const NOMBRE_SECCION_TABLERO: Record<SeccionTablero, string> = {
  tareas: 'Tareas', alertas: 'Alertas', inventario: 'Inventario de animales', reproduccion: 'Cría y reproducción', ceba: 'Ceba', sanidad: 'Sanidad',
  alimentacion: 'Alimentación', movimientos: 'Movimientos', insumos: 'Inventario de insumos', finanzas: 'Finanzas y rentabilidad', calidad: 'Calidad de datos',
};

/**
 * Secciones visibles según los permisos efectivos en una finca (D-090):
 * dirección (informes productivos) ve lo productivo; quien edita protocolos (veterinario) ve sanidad y reproducción;
 * finanzas solo con informes financieros; calidad con su permiso; todos ven sus tareas y alertas.
 */
export function seccionesPermitidas(permisos: Iterable<Permiso | string>): SeccionTablero[] {
  const p = new Set(permisos);
  const productivo = p.has('informes_productivos:leer');
  const tecnico = p.has('protocolos:editar');
  const ok: Record<SeccionTablero, boolean> = {
    tareas: p.has('alertas_tareas:leer'), alertas: p.has('alertas_tareas:leer'),
    inventario: productivo, reproduccion: productivo || tecnico, ceba: productivo, sanidad: productivo || tecnico,
    alimentacion: productivo, movimientos: productivo, insumos: productivo && p.has('inventario_cantidades:leer'),
    finanzas: p.has('informes_financieros:leer') && p.has('finanzas:leer'), calidad: p.has('calidad_datos:leer'),
  };
  return SECCIONES_TABLERO.filter((s) => ok[s]);
}

/**
 * Un indicador de una finca. `tipo`: 'periodo' (se compara con el período anterior) o 'actual' (foto de hoy, sin comparación).
 * `agregacion`: 'suma' o 'promedio' (ponderado por n, exacto para tasas y promedios con n = denominador).
 */
export interface IndicadorFinca {
  clave: string; seccion: SeccionTablero; titulo: string; unidad: string; tipo: 'periodo' | 'actual'; agregacion: 'suma' | 'promedio';
  valor: number | null; n: number; limitacion: string | null; formula: string | null; ruta: string | null;
}
export interface IndicadorTablero extends Omit<IndicadorFinca, 'ruta' | 'agregacion'> {
  /** Fincas de la selección que aportan este indicador (las demás no lo permiten al usuario). */
  fincas: number;
  anterior: number | null;
  variacion: number | null;
  /** Solo cuando la selección es una finca: pantalla donde se ve el detalle (segmento, lote, animal y acción). */
  ruta: string | null;
}

/** Período inmediatamente anterior, de la misma duración (p. ej. septiembre frente a agosto si es un mes calendario). */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const [y, m, d] = desde.split('-').map(Number) as [number, number, number];
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Mes calendario completo → mes calendario anterior completo.
  if (d === 1 && hasta === `${desde.slice(0, 8)}${String(fin).padStart(2, '0')}`) {
    const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    const ult = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const mm = String(pm).padStart(2, '0');
    return { desde: `${py}-${mm}-01`, hasta: `${py}-${mm}-${String(ult).padStart(2, '0')}` };
  }
  const dias = diasEntre(desde, hasta) + 1;
  return { desde: sumarDias(desde, -dias), hasta: sumarDias(desde, -1) };
}

/** Variación porcentual frente al período anterior; null si no hay base (anterior nulo o cero). */
export function variacionPorcentual(actual: number | null, anterior: number | null): number | null {
  if (actual === null || anterior === null || anterior === 0) return null;
  return Math.round(((actual - anterior) / Math.abs(anterior)) * 1000) / 10;
}

/** Consolida el mismo indicador de varias fincas. Promedios: ponderados por n; sin n no hay valor. */
export function consolidarIndicador(items: readonly IndicadorFinca[]): Omit<IndicadorTablero, 'anterior' | 'variacion'> {
  const base = items[0]!;
  const limitaciones = [...new Set(items.map((i) => i.limitacion).filter((x): x is string => !!x))];
  let valor: number | null;
  let n = items.reduce((s, i) => s + i.n, 0);
  if (base.agregacion === 'suma') {
    const conValor = items.filter((i) => i.valor !== null);
    valor = conValor.length ? conValor.reduce((s, i) => s + i.valor!, 0) : null;
  } else {
    const ok = items.filter((i) => i.valor !== null && i.n > 0);
    n = ok.reduce((s, i) => s + i.n, 0);
    valor = n ? Math.round((ok.reduce((s, i) => s + i.valor! * i.n, 0) / n) * 100) / 100 : null;
  }
  return {
    clave: base.clave, seccion: base.seccion, titulo: base.titulo, unidad: base.unidad, tipo: base.tipo, valor, n,
    limitacion: limitaciones.length ? limitaciones.join(' ') : null, formula: base.formula, fincas: items.length, ruta: items.length === 1 ? base.ruta : null,
  };
}

/** Consolida listas de indicadores por finca (misma clave → un indicador) y agrega la comparación con el período anterior. */
export function consolidarTablero(actual: readonly IndicadorFinca[][], anterior: readonly IndicadorFinca[][] | null): IndicadorTablero[] {
  const agrupar = (ls: readonly IndicadorFinca[][]) => {
    const m = new Map<string, IndicadorFinca[]>();
    for (const l of ls) for (const i of l) { if (!m.has(i.clave)) m.set(i.clave, []); m.get(i.clave)!.push(i); }
    return m;
  };
  const a = agrupar(actual), b = anterior ? agrupar(anterior) : new Map<string, IndicadorFinca[]>();
  return [...a.values()].map((items) => {
    const c = consolidarIndicador(items);
    const prev = c.tipo === 'periodo' && b.has(c.clave) ? consolidarIndicador(b.get(c.clave)!).valor : null;
    return { ...c, anterior: prev, variacion: variacionPorcentual(c.valor, prev) };
  });
}

/** Margen consolidado: se recalcula con las sumas (nunca promediando márgenes de fincas). */
export function margenConsolidado(resultado: number | null, ingresos: number | null): number | null {
  if (resultado === null || !ingresos) return null;
  return Math.round((resultado / ingresos) * 1000) / 10;
}

export const PERIODOS_TABLERO = ['mes_actual', 'mes_anterior', 'anio_actual', 'ultimos_30', 'ultimos_90'] as const;
export type PeriodoTablero = (typeof PERIODOS_TABLERO)[number];
export const NOMBRE_PERIODO_TABLERO: Record<PeriodoTablero, string> = {
  mes_actual: 'Este mes', mes_anterior: 'Mes anterior', anio_actual: 'Este año', ultimos_30: 'Últimos 30 días', ultimos_90: 'Últimos 90 días',
};
/** Fechas de un período con nombre, respecto a hoy (AAAA-MM-DD en la zona de la finca). */
export function rangoPeriodo(p: PeriodoTablero, hoy: string): { desde: string; hasta: string } {
  switch (p) {
    case 'mes_actual': return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy };
    case 'mes_anterior': return periodoAnterior(`${hoy.slice(0, 8)}01`, `${hoy.slice(0, 8)}${String(new Date(Date.UTC(+hoy.slice(0, 4), +hoy.slice(5, 7), 0)).getUTCDate()).padStart(2, '0')}`);
    case 'anio_actual': return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy };
    case 'ultimos_30': return { desde: sumarDias(hoy, -29), hasta: hoy };
    case 'ultimos_90': return { desde: sumarDias(hoy, -89), hasta: hoy };
  }
}
