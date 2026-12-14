/**
 * Reglas de cría y reproducción (§9). El ciclo reproductivo se modela con eventos repetibles (§8.4).
 * Los indicadores solo se calculan con datos suficientes; si faltan, se informa la limitación (§1.1-10, aceptación 23).
 */
import { diasEntre } from './ganaderia';
import { sumarDias } from './sanidad';

/** Gestación bovina de referencia (días). Configurable por cuenta. */
export const GESTACION_DIAS_PREDETERMINADA = 283;
/** Días mínimos desde el servicio para que un diagnóstico de preñez sea confiable (ecografía ≈ 30, palpación ≈ 45). */
export const DIAS_PARA_DIAGNOSTICO = 35;

export const METODOS_SERVICIO = ['monta_natural', 'inseminacion', 'transferencia_embrion'] as const;
export type MetodoServicio = (typeof METODOS_SERVICIO)[number];
export const NOMBRE_METODO_SERVICIO: Record<MetodoServicio, string> = {
  monta_natural: 'Monta natural', inseminacion: 'Inseminación', transferencia_embrion: 'Transferencia de embrión',
};
export const RESULTADOS_DIAGNOSTICO = ['prenada', 'vacia', 'dudosa'] as const;
export type ResultadoDiagnostico = (typeof RESULTADOS_DIAGNOSTICO)[number];
export const TIPOS_PARTO = ['normal', 'asistido', 'distocico', 'cesarea'] as const;
export type TipoParto = (typeof TIPOS_PARTO)[number];

/** Condición corporal 1 a 5 (§9), en pasos de 0,25. */
export const EXPLICACION_CONDICION_CORPORAL: Record<number, string> = {
  1: 'Muy flaca: costillas, columna y cadera muy visibles; sin grasa.',
  2: 'Flaca: costillas visibles; poca cobertura en lomo y cadera.',
  3: 'Moderada: costillas apenas visibles; lomo y cadera cubiertos. Ideal para el servicio.',
  4: 'Buena: costillas no visibles; grasa evidente en base de la cola.',
  5: 'Obesa: contornos redondeados; depósitos de grasa marcados. Riesgo en el parto.',
};
export function validarCondicionCorporal(v: number): string | null {
  if (!(v >= 1 && v <= 5)) return 'La condición corporal va de 1 a 5.';
  if (Math.round(v * 4) !== v * 4) return 'Use pasos de 0,25 (por ejemplo 2,75 o 3,5).';
  return null;
}

/** Evento reproductivo de una hembra, ya reducido a lo que necesitan las reglas. Fechas AAAA-MM-DD (día local). */
export interface EventoRepro {
  id: string;
  tipo: 'servicio' | 'diagnostico' | 'parto' | 'aborto' | 'secado';
  dia: string;
  resultado?: ResultadoDiagnostico | null;
  diasGestacion?: number | null;
  servicioId?: string | null;
  toro?: string | null;
}

export type EstadoReproductivo = 'sin_registros' | 'vacia' | 'servida' | 'prenada' | 'dudosa';
export const NOMBRE_ESTADO_REPRODUCTIVO: Record<EstadoReproductivo, string> = {
  sin_registros: 'Sin registros reproductivos', vacia: 'Vacía', servida: 'Servida (sin diagnóstico)', prenada: 'Preñada', dudosa: 'Diagnóstico dudoso',
};

export interface ResumenReproductivo {
  estado: EstadoReproductivo;
  partos: number;
  abortos: number;
  ultimoParto: string | null;
  /** Servicios desde el último parto o aborto. */
  serviciosCiclo: number;
  ultimoServicio: string | null;
  /** Servicio al que se atribuye la preñez vigente. */
  servicioConcepcion: string | null;
  fechaProbableParto: string | null;
  /** Días desde el último parto hasta la concepción (o hasta hoy si sigue vacía). Null sin parto previo. */
  diasAbiertos: number | null;
  diasAbiertosCerrados: boolean;
  enLactancia: boolean;
}

/**
 * Fecha probable de parto: desde el servicio atribuido (+ gestación) o, si no lo hay, desde el diagnóstico con días de gestación.
 */
export function fechaProbableParto(p: { diaServicio?: string | null; diaDiagnostico?: string | null; diasGestacion?: number | null }, gestacion = GESTACION_DIAS_PREDETERMINADA): string | null {
  if (p.diaServicio) return sumarDias(p.diaServicio, gestacion);
  if (p.diaDiagnostico && p.diasGestacion != null) return sumarDias(p.diaDiagnostico, gestacion - p.diasGestacion);
  return null;
}

/**
 * Servicio al que se atribuye un diagnóstico positivo: el indicado; si hay días de gestación, el servicio más cercano a la concepción estimada
 * (± 21 días); si no, el último servicio anterior al diagnóstico con al menos DIAS_PARA_DIAGNOSTICO días.
 */
export function atribuirServicio(servicios: readonly { id: string; dia: string }[], diag: { dia: string; diasGestacion?: number | null }): string | null {
  const previos = servicios.filter((s) => s.dia <= diag.dia).sort((a, b) => a.dia.localeCompare(b.dia));
  if (!previos.length) return null;
  if (diag.diasGestacion != null) {
    const concepcion = sumarDias(diag.dia, -diag.diasGestacion);
    let mejor: { id: string; d: number } | null = null;
    for (const s of previos) {
      const d = Math.abs(diasEntre(s.dia, concepcion));
      if (d <= 21 && (!mejor || d < mejor.d)) mejor = { id: s.id, d };
    }
    return mejor?.id ?? null;
  }
  const aptos = previos.filter((s) => diasEntre(s.dia, diag.dia) >= DIAS_PARA_DIAGNOSTICO);
  return aptos.length ? aptos[aptos.length - 1]!.id : null;
}

/** Estado reproductivo actual derivado de la secuencia de eventos (no se guarda como campo fijo, §8.4). */
export function resumenReproductivo(eventos: readonly EventoRepro[], hoy: string, gestacion = GESTACION_DIAS_PREDETERMINADA): ResumenReproductivo {
  const ev = [...eventos].sort((a, b) => a.dia.localeCompare(b.dia) || ordenTipo(a.tipo) - ordenTipo(b.tipo));
  const partos = ev.filter((e) => e.tipo === 'parto');
  const abortos = ev.filter((e) => e.tipo === 'aborto');
  const cierre = [...ev].reverse().find((e) => e.tipo === 'parto' || e.tipo === 'aborto') ?? null;
  const ciclo = cierre ? ev.filter((e) => e.dia > cierre.dia || (e.dia === cierre.dia && ordenTipo(e.tipo) > ordenTipo(cierre.tipo))) : ev;
  const servicios = ciclo.filter((e) => e.tipo === 'servicio');
  const ultimoServicio = servicios.length ? servicios[servicios.length - 1]!.dia : null;
  const diag = [...ciclo].reverse().find((e) => e.tipo === 'diagnostico') ?? null;
  const ultimoParto = partos.length ? partos[partos.length - 1]!.dia : null;
  const ultimoSecado = [...ev].reverse().find((e) => e.tipo === 'secado')?.dia ?? null;
  const enLactancia = !!ultimoParto && (!ultimoSecado || ultimoSecado < ultimoParto);

  let estado: EstadoReproductivo = ev.length ? 'vacia' : 'sin_registros';
  let servicioConcepcion: string | null = null;
  let fpp: string | null = null;
  // Un servicio posterior al último diagnóstico abre un nuevo intento: la hembra queda "servida".
  const servidaDespues = !!ultimoServicio && (!diag || ultimoServicio > diag.dia);
  if (servidaDespues) estado = 'servida';
  else if (diag?.resultado === 'prenada') {
    estado = 'prenada';
    servicioConcepcion = diag.servicioId ?? atribuirServicio(servicios, diag);
    const s = servicios.find((x) => x.id === servicioConcepcion);
    fpp = fechaProbableParto({ diaServicio: s?.dia, diaDiagnostico: diag.dia, diasGestacion: diag.diasGestacion }, gestacion);
  } else if (diag?.resultado === 'dudosa') estado = 'dudosa';

  let diasAbiertos: number | null = null;
  let cerrados = false;
  if (ultimoParto && cierre?.tipo === 'parto') {
    const concep = servicios.find((x) => x.id === servicioConcepcion);
    if (estado === 'prenada' && concep) { diasAbiertos = diasEntre(ultimoParto, concep.dia); cerrados = true; }
    else if (estado !== 'prenada') diasAbiertos = diasEntre(ultimoParto, hoy);
  }
  return {
    estado, partos: partos.length, abortos: abortos.length, ultimoParto, serviciosCiclo: servicios.length, ultimoServicio,
    servicioConcepcion, fechaProbableParto: fpp, diasAbiertos, diasAbiertosCerrados: cerrados, enLactancia,
  };
}
function ordenTipo(t: EventoRepro['tipo']): number {
  return { parto: 0, aborto: 0, secado: 1, servicio: 2, diagnostico: 3 }[t];
}

// ------------------------------------------------------------ Indicadores (§9)
export interface Indicador { valor: number | null; n: number; unidad: string; limitacion: string | null; formula: string }
const ind = (valor: number | null, n: number, unidad: string, formula: string, limitacion: string | null = null): Indicador =>
  ({ valor: valor === null ? null : Math.round(valor * 100) / 100, n, unidad, formula, limitacion: valor === null ? limitacion ?? 'Sin datos suficientes en el período.' : limitacion });
const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface DatosHembra {
  id: string;
  fechaNacimiento: string | null;
  eventos: EventoRepro[];
}
export interface DatosCria { id: string; madreId: string; nacimiento: string; vivo: boolean; pesoNacerKg: number | null; destete: { dia: string; kg: number | null } | null; muerte: string | null; toro: string | null }

/**
 * Indicadores reproductivos de un período [desde, hasta] (días locales inclusive). Fórmulas documentadas en `formula`.
 * Cada indicador indica cuántos casos usa (n) y la limitación cuando no hay datos suficientes.
 */
export function indicadoresReproductivos(hembras: readonly DatosHembra[], crias: readonly DatosCria[], desde: string, hasta: string, gestacion = GESTACION_DIAS_PREDETERMINADA) {
  const enPeriodo = (d: string) => d >= desde && d <= hasta;
  const diags = hembras.flatMap((h) => h.eventos.filter((e) => e.tipo === 'diagnostico' && enPeriodo(e.dia) && e.resultado !== 'dudosa').map((e) => ({ h, e })));
  // Por hembra se toma el último diagnóstico concluyente del período.
  const ultimoDiag = new Map<string, EventoRepro>();
  for (const { h, e } of diags) if (!ultimoDiag.has(h.id) || ultimoDiag.get(h.id)!.dia <= e.dia) ultimoDiag.set(h.id, e);
  const diagnosticadas = ultimoDiag.size;
  const prenadas = [...ultimoDiag.values()].filter((e) => e.resultado === 'prenada').length;

  const expuestas = hembras.filter((h) => h.eventos.some((e) => e.tipo === 'servicio' && enPeriodo(e.dia)));
  const partosPeriodo = hembras.flatMap((h) => h.eventos.filter((e) => e.tipo === 'parto' && enPeriodo(e.dia)));
  const criasPeriodo = crias.filter((c) => enPeriodo(c.nacimiento));
  const vivas = criasPeriodo.filter((c) => c.vivo);
  const abortosPeriodo = hembras.flatMap((h) => h.eventos.filter((e) => e.tipo === 'aborto' && enPeriodo(e.dia)));

  // Intervalo entre partos: partos del período con un parto anterior de la misma hembra.
  const iep: number[] = [];
  const diasAb: number[] = [];
  const spc: number[] = [];
  const edadPrimerServicio: number[] = [];
  const edadPrimerParto: number[] = [];
  for (const h of hembras) {
    const ord = [...h.eventos].sort((a, b) => a.dia.localeCompare(b.dia));
    const ps = ord.filter((e) => e.tipo === 'parto');
    for (let i = 1; i < ps.length; i++) if (enPeriodo(ps[i]!.dia)) iep.push(diasEntre(ps[i - 1]!.dia, ps[i]!.dia));
    // Concepciones confirmadas en el período: servicios por concepción y días abiertos.
    for (const d of ord.filter((e) => e.tipo === 'diagnostico' && e.resultado === 'prenada' && enPeriodo(e.dia))) {
      const cierre = [...ord].reverse().find((e) => (e.tipo === 'parto' || e.tipo === 'aborto') && e.dia < d.dia);
      const serv = ord.filter((e) => e.tipo === 'servicio' && e.dia <= d.dia && (!cierre || e.dia > cierre.dia));
      const sid = d.servicioId ?? atribuirServicio(serv, d);
      const idx = serv.findIndex((s) => s.id === sid);
      if (idx >= 0) {
        spc.push(idx + 1);
        if (cierre?.tipo === 'parto') diasAb.push(diasEntre(cierre.dia, serv[idx]!.dia));
      }
    }
    if (h.fechaNacimiento) {
      const s1 = ord.find((e) => e.tipo === 'servicio');
      if (s1 && enPeriodo(s1.dia)) edadPrimerServicio.push(diasEntre(h.fechaNacimiento, s1.dia) / 30.4375);
      if (ps[0] && enPeriodo(ps[0].dia)) edadPrimerParto.push(diasEntre(h.fechaNacimiento, ps[0].dia) / 30.4375);
    }
  }
  const pesosNacer = criasPeriodo.filter((c) => c.vivo && c.pesoNacerKg != null).map((c) => c.pesoNacerKg!);
  const destetes = crias.filter((c) => c.destete && enPeriodo(c.destete.dia));
  const pesosDestete = destetes.filter((c) => c.destete!.kg != null).map((c) => c.destete!.kg!);
  // Mortalidad predestete: crías nacidas en el período que nacieron muertas o murieron antes del destete.
  const muertasPre = criasPeriodo.filter((c) => !c.vivo || (c.muerte && (!c.destete || c.muerte < c.destete.dia))).length;

  // Desempeño por toro: servicios del período y preñeces atribuidas.
  const toros = new Map<string, { servicios: number; prenadas: number; crias: number }>();
  const t = (k: string) => toros.get(k) ?? (toros.set(k, { servicios: 0, prenadas: 0, crias: 0 }), toros.get(k)!);
  for (const h of hembras) {
    for (const s of h.eventos.filter((e) => e.tipo === 'servicio' && enPeriodo(e.dia) && e.toro)) t(s.toro!).servicios++;
    for (const d of h.eventos.filter((e) => e.tipo === 'diagnostico' && e.resultado === 'prenada' && enPeriodo(e.dia))) {
      const serv = h.eventos.filter((e) => e.tipo === 'servicio');
      const sid = d.servicioId ?? atribuirServicio(serv, d);
      const s = serv.find((x) => x.id === sid);
      // Sin servicio individual, la preñez puede atribuirse a una monta grupal (toro registrado en el diagnóstico).
      const toro = s?.toro ?? d.toro;
      if (toro) t(toro).prenadas++;
    }
  }
  for (const c of vivas) if (c.toro) t(c.toro).crias++;

  const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
  return {
    periodo: { desde, hasta },
    tasaPrenez: ind(pct(prenadas, diagnosticadas), diagnosticadas, '%', 'Hembras con diagnóstico de preñez positivo ÷ hembras con diagnóstico concluyente en el período (último diagnóstico de cada una).'),
    tasaNatalidad: ind(pct(vivas.length, expuestas.length), expuestas.length, '%', 'Crías nacidas vivas en el período ÷ hembras con al menos un servicio en el período.',
      expuestas.length ? 'Los partos del período suelen provenir de servicios del período anterior: compare temporadas completas.' : null),
    abortos: ind(pct(abortosPeriodo.length, abortosPeriodo.length + partosPeriodo.length), abortosPeriodo.length + partosPeriodo.length, '%', 'Abortos ÷ (abortos + partos) en el período.'),
    intervaloEntrePartos: ind(prom(iep), iep.length, 'días', 'Promedio de días entre dos partos consecutivos de la misma hembra, para partos del período.'),
    diasAbiertos: ind(prom(diasAb), diasAb.length, 'días', 'Promedio de días entre el parto y el servicio que produjo la preñez confirmada en el período.'),
    serviciosPorConcepcion: ind(prom(spc), spc.length, 'servicios', 'Promedio de servicios del ciclo hasta el servicio de la preñez confirmada en el período.'),
    edadPrimerServicio: ind(prom(edadPrimerServicio), edadPrimerServicio.length, 'meses', 'Edad promedio al primer servicio registrado (hembras con fecha de nacimiento).'),
    edadPrimerParto: ind(prom(edadPrimerParto), edadPrimerParto.length, 'meses', 'Edad promedio al primer parto registrado (hembras con fecha de nacimiento).'),
    pesoAlNacer: ind(prom(pesosNacer), pesosNacer.length, 'kg', 'Promedio del peso al nacer de las crías vivas del período.'),
    pesoAlDestete: ind(prom(pesosDestete), pesosDestete.length, 'kg', 'Promedio del peso al destete de los destetes del período.'),
    mortalidadPredestete: ind(pct(muertasPre, criasPeriodo.length), criasPeriodo.length, '%', 'Crías nacidas en el período que nacieron muertas o murieron antes del destete ÷ crías nacidas en el período.',
      criasPeriodo.some((c) => c.vivo && !c.destete && !c.muerte) ? 'Hay crías aún sin destetar: el valor puede aumentar.' : null),
    kgDestetadosPorHembra: ind(expuestas.length && pesosDestete.length ? pesosDestete.reduce((a, b) => a + b, 0) / expuestas.length : null, expuestas.length, 'kg',
      'Kilos destetados en el período ÷ hembras con al menos un servicio en el período (productividad por vaca).',
      destetes.length > pesosDestete.length ? 'Hay destetes sin peso: el valor está subestimado.' : null),
    toros: [...toros.entries()].map(([toro, v]) => ({ toro, ...v, tasaPrenez: v.servicios ? Math.round((v.prenadas / v.servicios) * 10000) / 100 : null })),
    gestacionDias: gestacion,
  };
}
