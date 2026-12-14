/**
 * Categoría del animal calculada por sexo, edad, castración y partos (§8.2).
 * Umbrales configurables por cuenta. Puede ajustarse manualmente con permisos (categoria_manual).
 */
export interface UmbralesCategoria { mesesTernero: number; mesesLevante: number }
export const UMBRALES_PREDETERMINADOS: UmbralesCategoria = { mesesTernero: 12, mesesLevante: 24 };

export type Categoria =
  | 'ternero' | 'ternera' | 'macho_levante' | 'novilla_levante' | 'novillo' | 'toro' | 'novilla_vientre' | 'vaca' | 'sin_edad';

export const NOMBRE_CATEGORIA: Record<Categoria, string> = {
  ternero: 'Ternero', ternera: 'Ternera', macho_levante: 'Macho de levante', novilla_levante: 'Novilla de levante',
  novillo: 'Novillo', toro: 'Toro', novilla_vientre: 'Novilla de vientre', vaca: 'Vaca', sin_edad: 'Sin fecha de nacimiento',
};

/** Meses completos entre dos fechas ISO (yyyy-mm-dd). */
export function edadMeses(nacimientoISO: string, alISO: string): number {
  const [a1, m1, d1] = nacimientoISO.slice(0, 10).split('-').map(Number) as [number, number, number];
  const [a2, m2, d2] = alISO.slice(0, 10).split('-').map(Number) as [number, number, number];
  let meses = (a2 - a1) * 12 + (m2 - m1);
  if (d2 < d1) meses -= 1;
  return Math.max(0, meses);
}

export function calcularCategoria(p: {
  sexo: 'M' | 'H';
  fechaNacimiento: string | null;
  al: string;
  castrado: boolean;
  /** Partos + abortos registrados (eventos reproductivos). */
  partos: number;
  umbrales?: UmbralesCategoria;
}): Categoria {
  const u = p.umbrales ?? UMBRALES_PREDETERMINADOS;
  if (p.sexo === 'H' && p.partos > 0) return 'vaca';
  if (!p.fechaNacimiento) return 'sin_edad';
  const meses = edadMeses(p.fechaNacimiento, p.al);
  if (p.sexo === 'H') {
    if (meses < u.mesesTernero) return 'ternera';
    if (meses < u.mesesLevante) return 'novilla_levante';
    return 'novilla_vientre';
  }
  if (meses < u.mesesTernero) return 'ternero';
  if (meses < u.mesesLevante) return 'macho_levante';
  return p.castrado ? 'novillo' : 'toro';
}

/**
 * Señala pesajes improbables sin bloquearlos (§24: un dato inusual no es automáticamente un error).
 * Devuelve advertencias legibles; la operación igual se registra.
 */
export function advertenciasPesaje(p: { kg: number; fecha: string; anterior?: { kg: number; fecha: string } | null }): string[] {
  const avisos: string[] = [];
  if (p.kg < 15) avisos.push('Peso muy bajo para un bovino (< 15 kg).');
  if (p.kg > 1300) avisos.push('Peso muy alto para un bovino (> 1.300 kg).');
  if (p.anterior) {
    const dias = Math.round((Date.parse(p.fecha.slice(0, 10)) - Date.parse(p.anterior.fecha.slice(0, 10))) / 86_400_000);
    if (dias > 0) {
      const gdp = (p.kg - p.anterior.kg) / dias;
      if (gdp > 2.5) avisos.push(`Ganancia diaria inusualmente alta (${gdp.toFixed(2)} kg/día) frente al pesaje anterior.`);
      if (gdp < -1.5) avisos.push(`Pérdida diaria inusualmente alta (${gdp.toFixed(2)} kg/día) frente al pesaje anterior.`);
    } else if (dias === 0 && Math.abs(p.kg - p.anterior.kg) < 0.001) {
      avisos.push('Posible pesaje duplicado: mismo peso y misma fecha que el anterior.');
    }
  }
  return avisos;
}
