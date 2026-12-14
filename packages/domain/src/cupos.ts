/**
 * Conteo de cupos de personas por cuenta (§5.2).
 * Los límites vienen de configuración (tabla limite_plan), nunca fijos en el código.
 * PLAN_GRATUITO es el valor semilla aprobado en el documento rector.
 */
import type { Rol } from './permisos';

export interface LimitesPlan {
  personasTotal: number;
  /** Límite por rol para cupos ADICIONALES al titular principal. */
  porRol: Partial<Record<Rol, number>>;
}

export const PLAN_GRATUITO: LimitesPlan = {
  personasTotal: 20,
  porRol: {
    propietario: 3,
    copropietario: 2,
    gerente: 2,
    administrador: 4,
    veterinario: 1,
    operario: 6,
    invitado: 1,
  },
};

export type EstadoMembresia = 'invitado' | 'activo' | 'bloqueado' | 'revocado';

export interface PersonaEnCuenta {
  personaId: string; // usuario o email de invitación pendiente
  esTitular: boolean;
  estado: EstadoMembresia;
  /** Roles distintos que la persona tiene en cualquier finca de la cuenta. */
  roles: readonly Rol[];
}

/** Invitaciones pendientes y bloqueados ocupan cupo; revocados no. */
const ocupaCupo = (p: PersonaEnCuenta) => p.estado !== 'revocado';

export interface ResultadoCupo {
  permitido: boolean;
  motivo?: 'limite_total' | `limite_rol:${Rol}`;
  usoTotal: number;
  usoPorRol: Partial<Record<Rol, number>>;
}

export function usoActual(personas: readonly PersonaEnCuenta[]) {
  const activas = personas.filter(ocupaCupo);
  const usoPorRol: Partial<Record<Rol, number>> = {};
  for (const p of activas) {
    if (p.esTitular) continue; // el titular ocupa el cupo incluido, no un cupo de rol adicional
    for (const r of new Set(p.roles)) usoPorRol[r] = (usoPorRol[r] ?? 0) + 1;
  }
  return { usoTotal: activas.length, usoPorRol };
}

/**
 * ¿Se puede asignar `rol` a `personaId`? (nueva persona o persona existente que gana un rol).
 * Límite total y límite por rol se aplican simultáneamente. Una persona cuenta una vez en el total.
 */
export function validarAsignacion(
  limites: LimitesPlan,
  personas: readonly PersonaEnCuenta[],
  personaId: string,
  rol: Rol,
): ResultadoCupo {
  const { usoTotal, usoPorRol } = usoActual(personas);
  const existente = personas.find((p) => p.personaId === personaId && ocupaCupo(p));
  if (!existente && usoTotal + 1 > limites.personasTotal) {
    return { permitido: false, motivo: 'limite_total', usoTotal, usoPorRol };
  }
  if (existente?.esTitular || existente?.roles.includes(rol)) {
    return { permitido: true, usoTotal, usoPorRol };
  }
  const max = limites.porRol[rol];
  if (max !== undefined && (usoPorRol[rol] ?? 0) + 1 > max) {
    return { permitido: false, motivo: `limite_rol:${rol}`, usoTotal, usoPorRol };
  }
  return { permitido: true, usoTotal, usoPorRol };
}
