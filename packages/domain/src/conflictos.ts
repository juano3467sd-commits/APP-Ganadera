/**
 * Conflictos de cambios hechos sin conexión (§19.1, aceptación 11). El dispositivo envía, con cada cambio, la versión
 * que vio y el valor que tenía cada campo ("base"). Reglas (D-108):
 * - Datos descriptivos: si nadie tocó esos campos desde la base, se aplican aunque la versión cambió (otro cambió otros
 *   campos). Si alguien cambió el mismo campo a otro valor, nada se aplica: la operación queda en revisión.
 * - Identidad y genealogía: si la versión cambió, siempre a revisión (no hay resolución automática segura).
 * - Estado (muerte, descarte): solo si el animal sigue activo; nunca dos salidas del mismo animal.
 */

export interface CampoEnConflicto { campo: string; base: unknown; actual: unknown; propuesto: unknown }
export interface AnalisisConflicto { aplicables: Record<string, unknown>; conflictos: CampoEnConflicto[]; sinCambios: string[] }

const igual = (x: unknown, y: unknown) => (x ?? null) === (y ?? null) || JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/** Compara campo por campo: base (lo que vio el dispositivo), actual (servidor) y propuesto (el cambio). */
export function analizarCambios(base: Record<string, unknown>, actual: Record<string, unknown>, propuestos: Record<string, unknown>): AnalisisConflicto {
  const aplicables: Record<string, unknown> = {};
  const conflictos: CampoEnConflicto[] = [];
  const sinCambios: string[] = [];
  for (const [campo, propuesto] of Object.entries(propuestos)) {
    if (propuesto === undefined) continue;
    const a = actual[campo];
    if (igual(a, propuesto)) { sinCambios.push(campo); continue; } // ya quedó así: nada que hacer
    if (!(campo in base) || igual(a, base[campo])) aplicables[campo] = propuesto; // nadie lo tocó desde la base
    else conflictos.push({ campo, base: base[campo] ?? null, actual: a ?? null, propuesto });
  }
  return { aplicables, conflictos, sinCambios };
}

export const NOMBRE_CAMPO_ANIMAL: Record<string, string> = {
  idv: 'IDV', nombre: 'Nombre', razaId: 'Raza', cruce: 'Cruce', castrado: 'Castrado', ide: 'IDE', rfid: 'RFID', sexo: 'Sexo',
  fechaNacimiento: 'Fecha de nacimiento', fechaNacimientoEstimada: 'Nacimiento estimado', madreId: 'Madre', padreId: 'Padre', padreExternoId: 'Padre externo',
};

export const DECISIONES_REVISION = ['aplicar', 'descartar'] as const;
export type DecisionRevision = (typeof DECISIONES_REVISION)[number];
