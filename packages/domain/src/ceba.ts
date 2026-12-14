/**
 * Ceba (§10): ciclo de engorde de un animal, GDP del ciclo, clases configurables, proyecciones y comparación con el lote.
 * Todo lo proyectado es una ESTIMACIÓN (§1.1-10) y nada mueve animales ni prescribe alimento (§10).
 */
import { clasificarGdp, diasEntre, gdpHistorial, redondear, validarClasesGdp, type ClaseGdp, type Pesaje } from './ganaderia';

export const ORIGENES_CEBA = ['compra', 'nacido_finca', 'traslado', 'otro'] as const;
export type OrigenCeba = (typeof ORIGENES_CEBA)[number];
export const NOMBRE_ORIGEN_CEBA: Record<OrigenCeba, string> = {
  compra: 'Compra', nacido_finca: 'Nacido en la finca', traslado: 'Traslado de otra finca', otro: 'Otro',
};

export const SISTEMAS_ALIMENTACION = ['pastoreo', 'pastoreo_suplementado', 'semiestabulado', 'estabulado'] as const;
export type SistemaAlimentacion = (typeof SISTEMAS_ALIMENTACION)[number];
export const NOMBRE_SISTEMA_ALIMENTACION: Record<SistemaAlimentacion, string> = {
  pastoreo: 'Pastoreo', pastoreo_suplementado: 'Pastoreo con suplemento', semiestabulado: 'Semiestabulado', estabulado: 'Estabulado (confinamiento)',
};

export const MOTIVOS_CIERRE_CEBA = ['venta', 'muerte', 'descarte', 'cambio_sistema', 'otro'] as const;

/** Días sin pesaje a partir de los cuales se sugiere pesar. */
export const DIAS_SIN_PESAJE_AVISO = 45;

/** Tres clases con límites propios del usuario, contiguas y sin superposición (§10). */
export function clasesDesdeLimites(bajaMax: number, mediaMax: number): ClaseGdp[] {
  return [
    { codigo: 'baja', nombre: 'Baja', minExclusivo: null, maxInclusivo: bajaMax },
    { codigo: 'media', nombre: 'Media', minExclusivo: bajaMax, maxInclusivo: mediaMax },
    { codigo: 'alta', nombre: 'Alta', minExclusivo: mediaMax, maxInclusivo: null },
  ];
}

export function validarLimitesGdp(bajaMax: number, mediaMax: number): string | null {
  if (!(bajaMax > 0)) return 'El límite de la clase baja debe ser mayor que 0 kg/día.';
  if (!(mediaMax <= 3)) return 'El límite de la clase media no puede superar 3 kg/día.';
  const errores = validarClasesGdp(clasesDesdeLimites(bajaMax, mediaMax));
  if (!(mediaMax > bajaMax)) return 'El límite de la clase media debe ser mayor que el de la baja.';
  return errores[0] ?? null;
}

export interface CicloCeba {
  fechaIngreso: string;              // AAAA-MM-DD
  pesoObjetivoKg: number | null;
  fechaObjetivo: string | null;
  pesoMinimoVentaKg: number | null;
}

export interface AnalisisCeba {
  diasEnCeba: number;
  pesoEntrada: Pesaje | null;
  ultimoPeso: Pesaje | null;
  gananciaKg: number | null;
  gdp: { acumulada: number; periodo: number | null } | null;
  gdpLimitacion: string | null;
  clase: { codigo: string; nombre: string } | null;
  proyeccion: {
    estado: 'alcanzado' | 'proyectado' | 'sin_objetivo' | 'sin_datos';
    diasParaObjetivo: number | null;
    fechaProyectada: string | null;
    pesoEnFechaObjetivo: number | null;
    aTiempo: boolean | null;
    limitacion: string | null;
  };
  alcanzaPesoMinimoVenta: boolean | null;
  diasDesdeUltimoPesaje: number | null;
  sugerencias: string[];
}

function sumarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Analiza un ciclo con los pesajes del animal (solo cuentan los del ciclo: desde la fecha de ingreso). */
export function analizarCeba(c: CicloCeba, pesajes: readonly Pesaje[], hoy: string, clases: readonly ClaseGdp[]): AnalisisCeba {
  const ciclo = pesajes.filter((p) => p.fecha >= c.fechaIngreso).map((p, i) => ({ ...p, i }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.i - b.i).map(({ fecha, kg }) => ({ fecha, kg }));
  const pesoEntrada = ciclo[0] ?? null;
  const ultimoPeso = ciclo[ciclo.length - 1] ?? null;
  const g = gdpHistorial(ciclo);
  const gdp = g.ok ? { acumulada: redondear(g.valor.acumulada, 3), periodo: g.valor.periodo === null ? null : redondear(g.valor.periodo, 3) } : null;
  const clase = gdp ? clasificarGdp(gdp.acumulada, clases) : null;
  const diasDesdeUltimoPesaje = ultimoPeso ? diasEntre(ultimoPeso.fecha, hoy) : null;

  let proyeccion: AnalisisCeba['proyeccion'];
  if (c.pesoObjetivoKg === null) {
    proyeccion = { estado: 'sin_objetivo', diasParaObjetivo: null, fechaProyectada: null, pesoEnFechaObjetivo: null, aTiempo: null, limitacion: null };
  } else if (ultimoPeso && ultimoPeso.kg >= c.pesoObjetivoKg) {
    proyeccion = { estado: 'alcanzado', diasParaObjetivo: 0, fechaProyectada: ultimoPeso.fecha, pesoEnFechaObjetivo: null, aTiempo: c.fechaObjetivo ? ultimoPeso.fecha <= c.fechaObjetivo : null, limitacion: null };
  } else if (!gdp || !ultimoPeso) {
    proyeccion = { estado: 'sin_datos', diasParaObjetivo: null, fechaProyectada: null, pesoEnFechaObjetivo: null, aTiempo: null, limitacion: 'Se necesitan al menos dos pesajes del ciclo en fechas distintas para proyectar.' };
  } else if (gdp.acumulada <= 0) {
    proyeccion = { estado: 'sin_datos', diasParaObjetivo: null, fechaProyectada: null, pesoEnFechaObjetivo: null, aTiempo: null, limitacion: 'Sin ganancia de peso no se puede proyectar cuándo llegará al objetivo.' };
  } else {
    const dias = Math.ceil((c.pesoObjetivoKg - ultimoPeso.kg) / gdp.acumulada);
    const fechaProyectada = sumarDias(ultimoPeso.fecha, dias);
    const pesoEnFechaObjetivo = c.fechaObjetivo && c.fechaObjetivo >= ultimoPeso.fecha
      ? redondear(ultimoPeso.kg + gdp.acumulada * diasEntre(ultimoPeso.fecha, c.fechaObjetivo), 1) : null;
    proyeccion = {
      estado: 'proyectado', diasParaObjetivo: dias, fechaProyectada, pesoEnFechaObjetivo,
      aTiempo: c.fechaObjetivo ? fechaProyectada <= c.fechaObjetivo : null,
      limitacion: 'Estimación con la GDP acumulada del ciclo: supone que el animal sigue ganando al mismo ritmo.',
    };
  }

  const sugerencias: string[] = [];
  if (clase && clase.codigo === clases[0]!.codigo) sugerencias.push('GDP baja: revise el protocolo alimentario con el veterinario o el administrador.');
  if (gdp && gdp.periodo !== null && gdp.periodo < 0) sugerencias.push('Perdió peso en el último período: revise sanidad y alimentación.');
  if (diasDesdeUltimoPesaje !== null && diasDesdeUltimoPesaje >= DIAS_SIN_PESAJE_AVISO) sugerencias.push(`Sin pesaje hace ${diasDesdeUltimoPesaje} días: programe un pesaje.`);
  if (!ultimoPeso) sugerencias.push('Sin pesajes en el ciclo: registre el peso de entrada.');
  if (proyeccion.aTiempo === false && proyeccion.estado === 'proyectado') sugerencias.push('Al ritmo actual no llega al peso objetivo en la fecha objetivo.');

  return {
    diasEnCeba: Math.max(0, diasEntre(c.fechaIngreso, hoy)),
    pesoEntrada, ultimoPeso,
    gananciaKg: pesoEntrada && ultimoPeso && ciclo.length > 1 ? redondear(ultimoPeso.kg - pesoEntrada.kg, 1) : null,
    gdp, gdpLimitacion: g.ok ? null : g.limitacion,
    clase: clase ? { codigo: clase.codigo, nombre: clase.nombre } : null,
    proyeccion,
    alcanzaPesoMinimoVenta: c.pesoMinimoVentaKg !== null && ultimoPeso ? ultimoPeso.kg >= c.pesoMinimoVentaKg : null,
    diasDesdeUltimoPesaje,
    sugerencias,
  };
}

export interface ResumenLoteCeba {
  n: number;
  nConGdp: number;
  gdpPromedio: number | null;
  pesoPromedio: number | null;
  porClase: Record<string, number>;
  limitacion: string | null;
  sugerencia: string | null;
}

/** Promedios del lote: solo con los animales que tienen el dato; informa cuántos quedan fuera (§23). */
export function resumenLoteCeba(analisis: readonly AnalisisCeba[], clases: readonly ClaseGdp[]): ResumenLoteCeba {
  const conGdp = analisis.filter((a) => a.gdp);
  const conPeso = analisis.filter((a) => a.ultimoPeso);
  const porClase: Record<string, number> = Object.fromEntries(clases.map((c) => [c.codigo, 0]));
  for (const a of conGdp) porClase[a.clase!.codigo] = (porClase[a.clase!.codigo] ?? 0) + 1;
  const gdpPromedio = conGdp.length ? redondear(conGdp.reduce((s, a) => s + a.gdp!.acumulada, 0) / conGdp.length, 3) : null;
  const sinGdp = analisis.length - conGdp.length;
  const clasesPresentes = clases.filter((c) => (porClase[c.codigo] ?? 0) > 0);
  return {
    n: analisis.length, nConGdp: conGdp.length, gdpPromedio,
    pesoPromedio: conPeso.length ? redondear(conPeso.reduce((s, a) => s + a.ultimoPeso!.kg, 0) / conPeso.length, 1) : null,
    porClase,
    limitacion: !conGdp.length ? 'Ningún animal del lote tiene dos pesajes del ciclo: no hay promedio de GDP.'
      : sinGdp ? `Promedio con ${conGdp.length} de ${analisis.length} animales; ${sinGdp} sin pesajes suficientes.` : null,
    sugerencia: clasesPresentes.length >= 2 && conGdp.length >= 4
      ? `El lote mezcla animales de GDP ${clasesPresentes.map((c) => c.nombre.toLowerCase()).join(', ')}: puede separarlos por desempeño solicitando un movimiento. La app no los mueve.`
      : null,
  };
}

/** Diferencia de la GDP individual frente al promedio del lote. */
export function frenteAlLote(gdpAnimal: number | null, gdpPromedio: number | null): { kgDia: number; porcentaje: number | null } | null {
  if (gdpAnimal === null || gdpPromedio === null) return null;
  return { kgDia: redondear(gdpAnimal - gdpPromedio, 3), porcentaje: gdpPromedio > 0 ? redondear(((gdpAnimal - gdpPromedio) / gdpPromedio) * 100, 1) : null };
}
