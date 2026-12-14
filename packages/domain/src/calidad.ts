/**
 * Calidad e inconsistencias de datos (§24). Catálogo de hallazgos por dimensión y severidad, umbrales configurables y un
 * indicador por finca con metodología transparente: un error crítico abierto limita el puntaje, así muchos registros
 * correctos no lo esconden. Nada se corrige solo: cada hallazgo dice qué revisar y una persona decide.
 */

export const DIMENSIONES_CALIDAD = ['integridad', 'completitud', 'validez', 'consistencia'] as const;
export type DimensionCalidad = (typeof DIMENSIONES_CALIDAD)[number];
export const NOMBRE_DIMENSION: Record<DimensionCalidad, string> = {
  integridad: 'Integridad', completitud: 'Completitud', validez: 'Validez', consistencia: 'Consistencia',
};
export const DESCRIPCION_DIMENSION: Record<DimensionCalidad, string> = {
  integridad: 'Sin duplicados de identificadores, eventos ni conflictos de sincronización pendientes.',
  completitud: 'Los animales activos tienen IDE, fecha de nacimiento, raza o cruce y al menos un pesaje.',
  validez: 'Pesos, ganancias diarias y edades dentro de los umbrales de la finca.',
  consistencia: 'Fechas en orden, inventario de animales e insumos coherente y cifras financieras que cuadran.',
};

export const SEVERIDADES_CALIDAD = ['critica', 'advertencia', 'incompleto'] as const;
export type SeveridadCalidad = (typeof SEVERIDADES_CALIDAD)[number];
export const NOMBRE_SEVERIDAD: Record<SeveridadCalidad, string> = { critica: 'Error crítico', advertencia: 'Advertencia', incompleto: 'Registro incompleto' };

export interface TipoHallazgo { tipo: string; dimension: DimensionCalidad; severidad: SeveridadCalidad; nombre: string; comoCorregir: string; financiero?: boolean }
const h = (tipo: string, dimension: DimensionCalidad, severidad: SeveridadCalidad, nombre: string, comoCorregir: string, financiero = false): TipoHallazgo =>
  ({ tipo, dimension, severidad, nombre, comoCorregir, financiero });

export const TIPOS_HALLAZGO: readonly TipoHallazgo[] = [
  h('ide_duplicado', 'integridad', 'critica', 'IDE repetido en la cuenta', 'Revise ambos animales y corrija la identificación del que esté mal (queda en el historial).'),
  h('rfid_duplicado', 'integridad', 'critica', 'RFID repetido en animales activos', 'Verifique el chip con el lector y corrija la identificación.'),
  h('pesaje_duplicado', 'integridad', 'advertencia', 'Dos pesajes del mismo animal el mismo día', 'Si es un duplicado, corrija el pesaje sobrante; si fueron dos pesajes reales, no haga nada.'),
  h('sanitario_duplicado', 'integridad', 'advertencia', 'Registro sanitario repetido el mismo día', 'Anule el registro repetido si fue un error de digitación o de sincronización.'),
  h('conflicto_sincronizacion', 'integridad', 'advertencia', 'Operación sincronizada en revisión', 'Revise la operación en Sincronización y decida qué versión conservar.'),
  h('sin_ide', 'completitud', 'incompleto', 'Animal activo sin IDE', 'Asigne el IDE: sin él no se pueden registrar actividades.'),
  h('sin_fecha_nacimiento', 'completitud', 'incompleto', 'Animal sin fecha de nacimiento', 'Registre la fecha (o una estimada, marcándola como tal).'),
  h('sin_raza', 'completitud', 'incompleto', 'Animal sin raza ni cruce', 'Registre la raza o el cruce en la ficha.'),
  h('sin_pesaje', 'completitud', 'incompleto', 'Animal activo sin pesajes', 'Registre un pesaje para calcular peso, UGG y GDP.'),
  h('peso_improbable', 'validez', 'advertencia', 'Peso fuera de los umbrales', 'Confirme el peso; si fue un error, corríjalo. Un dato inusual no siempre es un error.'),
  h('gdp_improbable', 'validez', 'advertencia', 'Ganancia diaria entre pesajes fuera de los umbrales', 'Revise los dos pesajes: uno de ellos puede tener un error.'),
  h('edad_improbable', 'validez', 'advertencia', 'Edad mayor que el umbral', 'Confirme la fecha de nacimiento.'),
  h('cronologia_invalida', 'consistencia', 'critica', 'Fechas en orden imposible', 'Corrija la fecha equivocada (nacimiento, ingreso o evento).'),
  h('animal_en_dos_lotes', 'consistencia', 'critica', 'Animal en dos lotes a la vez', 'Retire el animal del lote que no corresponde.'),
  h('vendido_activo', 'consistencia', 'critica', 'Animal activo con una venta confirmada', 'Revise la venta y el estado del animal con la dirección.'),
  h('existencia_negativa', 'consistencia', 'advertencia', 'Existencia de insumo negativa', 'Haga un conteo físico y registre el ajuste.'),
  h('venta_sin_valor', 'consistencia', 'critica', 'Venta confirmada sin valor', 'Revise la venta: el valor debe ser mayor que cero.', true),
  h('reparto_descuadrado', 'consistencia', 'critica', 'Reparto de un costo que no suma el total', 'Anule el costo y regístrelo de nuevo con el reparto correcto.', true),
];
export const TIPO_HALLAZGO: Record<string, TipoHallazgo> = Object.fromEntries(TIPOS_HALLAZGO.map((x) => [x.tipo, x]));

export interface UmbralesCalidad { pesoMinKg: number; pesoMaxKg: number; gdpMinKgDia: number; gdpMaxKgDia: number; edadMaxAnios: number }
export const UMBRALES_CALIDAD_PREDETERMINADOS: UmbralesCalidad = { pesoMinKg: 15, pesoMaxKg: 1200, gdpMinKgDia: -1, gdpMaxKgDia: 2.5, edadMaxAnios: 25 };

export function validarUmbrales(u: UmbralesCalidad): string | null {
  const ok = (v: number) => typeof v === 'number' && Number.isFinite(v);
  if (![u.pesoMinKg, u.pesoMaxKg, u.gdpMinKgDia, u.gdpMaxKgDia, u.edadMaxAnios].every(ok)) return 'Todos los umbrales deben ser números.';
  if (u.pesoMinKg < 0 || u.pesoMaxKg <= u.pesoMinKg || u.pesoMaxKg > 3000) return 'El peso máximo debe ser mayor que el mínimo (0 a 3.000 kg).';
  if (u.gdpMaxKgDia <= u.gdpMinKgDia || u.gdpMaxKgDia > 10 || u.gdpMinKgDia < -10) return 'La GDP máxima debe ser mayor que la mínima (−10 a 10 kg/día).';
  if (u.edadMaxAnios < 1 || u.edadMaxAnios > 40) return 'La edad máxima debe estar entre 1 y 40 años.';
  return null;
}

export interface Hallazgo { tipo: string; entidad: string; entidadId: string; titulo: string; detalle: string; ruta: string | null }

export interface DimensionResultado { dimension: DimensionCalidad; evaluados: number; afectados: number; puntaje: number | null }
export interface IndicadorCalidad {
  puntaje: number | null; nivel: 'bueno' | 'aceptable' | 'bajo' | 'critico' | 'sin_datos'; limitadoPorCriticos: boolean;
  dimensiones: DimensionResultado[]; conteos: Record<SeveridadCalidad, number>; formula: string;
}
/** Con errores críticos abiertos el puntaje no pasa de este valor. */
export const TOPE_CON_CRITICOS = 59;
export const FORMULA_CALIDAD =
  'Por dimensión: 100 × (1 − registros con hallazgos ÷ registros revisados). Puntaje general: promedio de las dimensiones con registros revisados. ' +
  `Si hay errores críticos abiertos, el puntaje general no pasa de ${TOPE_CON_CRITICOS}, para que muchos registros correctos no oculten un error grave. ` +
  `Niveles: 90 o más bueno; 75 a 89 aceptable; 60 a 74 bajo; menos de 60 crítico.`;

const nivel = (p: number | null): IndicadorCalidad['nivel'] => (p === null ? 'sin_datos' : p >= 90 ? 'bueno' : p >= 75 ? 'aceptable' : p >= 60 ? 'bajo' : 'critico');
export const NOMBRE_NIVEL: Record<IndicadorCalidad['nivel'], string> = { bueno: 'Bueno', aceptable: 'Aceptable', bajo: 'Bajo', critico: 'Crítico', sin_datos: 'Sin datos suficientes' };

/** Indicador de calidad. `evaluados` = registros revisados por las reglas de cada dimensión. */
export function indicadorCalidad(hallazgos: readonly Hallazgo[], evaluados: Record<DimensionCalidad, number>): IndicadorCalidad {
  const conteos: Record<SeveridadCalidad, number> = { critica: 0, advertencia: 0, incompleto: 0 };
  const afectados = new Map<DimensionCalidad, Set<string>>(DIMENSIONES_CALIDAD.map((d) => [d, new Set<string>()]));
  for (const x of hallazgos) {
    const t = TIPO_HALLAZGO[x.tipo];
    if (!t) continue;
    conteos[t.severidad]++;
    afectados.get(t.dimension)!.add(`${x.entidad}:${x.entidadId}`);
  }
  const dimensiones = DIMENSIONES_CALIDAD.map((d) => {
    const ev = evaluados[d] ?? 0;
    const af = Math.min(afectados.get(d)!.size, ev);
    return { dimension: d, evaluados: ev, afectados: af, puntaje: ev > 0 ? Math.round(1000 * (1 - af / ev)) / 10 : null };
  });
  const con = dimensiones.filter((d) => d.puntaje !== null);
  let puntaje = con.length ? Math.round(10 * con.reduce((s, d) => s + d.puntaje!, 0) / con.length) / 10 : null;
  const limitadoPorCriticos = conteos.critica > 0 && puntaje !== null && puntaje > TOPE_CON_CRITICOS;
  if (limitadoPorCriticos) puntaje = TOPE_CON_CRITICOS;
  return { puntaje, nivel: nivel(puntaje), limitadoPorCriticos, dimensiones, conteos, formula: FORMULA_CALIDAD };
}

/** Período de 14 días al que pertenece un día (AAAA-MM-DD): el aviso de "informe disponible" se emite una vez por período. */
export const DIAS_AVISO_CALIDAD = 14;
export function periodoAvisoCalidad(dia: string): number {
  return Math.floor(Date.parse(`${dia}T00:00:00Z`) / 86_400_000 / DIAS_AVISO_CALIDAD);
}
