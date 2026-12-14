/**
 * Motor de permisos (fuente de verdad). Debe coincidir con docs/fase-0/06-matriz-permisos.md.
 * Se evalúa SIEMPRE en el servidor por finca. El cliente solo lo usa para ocultar opciones.
 */

export const ROLES = [
  'propietario',
  'copropietario',
  'gerente',
  'administrador',
  'veterinario',
  'operario',
  'invitado',
] as const;
export type Rol = (typeof ROLES)[number];

/** Roles de dirección: los únicos que pueden tener acceso financiero (§5.1). */
export const ROLES_DIRECCION: readonly Rol[] = ['propietario', 'copropietario', 'gerente', 'administrador'];

export const ACCIONES = ['leer', 'editar', 'aprobar', 'ejecutar'] as const;
export type Accion = (typeof ACCIONES)[number];

export const RECURSOS = [
  'finca',
  'finca_archivar',
  'personal',
  'animales',
  'correccion_identidad',
  'pesajes',
  'sanidad',
  'protocolos',
  'reproduccion',
  'ceba',
  'alimentacion',
  'potreros_lotes',
  'movimientos',
  'mortalidad',
  'finanzas',
  'compras_ventas',
  'inventario_cantidades',
  'inventario_costos',
  'alertas_tareas',
  'informes_productivos',
  'informes_financieros',
  'calidad_datos',
  'auditoria',
  'auditoria_exportar',
  'suscripcion',
] as const;
export type Recurso = (typeof RECURSOS)[number];

/** Recursos con información financiera: nunca accesibles sin un rol de dirección. */
export const RECURSOS_FINANCIEROS: readonly Recurso[] = [
  'finanzas',
  'compras_ventas',
  'inventario_costos',
  'informes_financieros',
];

export type Permiso = `${Recurso}:${Accion}`;

const L = 'leer', E = 'editar', A = 'aprobar', X = 'ejecutar';
type Fila = Partial<Record<Rol, readonly Accion[]>>;

/** Matriz rol × recurso → acciones. Invitado: nada por defecto (solo concesiones explícitas). */
export const MATRIZ: Record<Recurso, Fila> = {
  finca: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  finca_archivar: { propietario: [A] },
  personal: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E] },
  animales: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  correccion_identidad: { propietario: [A], copropietario: [A], gerente: [A], administrador: [E] },
  pesajes: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L, E], operario: [L, E] },
  sanidad: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L, E], operario: [L, E] },
  protocolos: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L, E], operario: [L] },
  reproduccion: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L, E], operario: [L, E] },
  ceba: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  // Registro de alimentación y consumo (§12). Los protocolos alimentarios se editan con `protocolos`.
  alimentacion: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L, E], operario: [L, E] },
  potreros_lotes: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  movimientos: { propietario: [L, E, A, X], copropietario: [L, E, A, X], gerente: [L, E, A, X], administrador: [L, E, A, X], veterinario: [L, E], operario: [L, E, X] },
  mortalidad: { propietario: [L, E, A], copropietario: [L, E, A], gerente: [L, E, A], administrador: [L, E], veterinario: [L, E], operario: [L, E] },
  finanzas: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E] },
  compras_ventas: { propietario: [L, E, A], copropietario: [L, E, A], gerente: [L, E, A], administrador: [L, E] },
  inventario_cantidades: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  inventario_costos: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E] },
  alertas_tareas: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E], veterinario: [L], operario: [L] },
  informes_productivos: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E] },
  informes_financieros: { propietario: [L, E], copropietario: [L, E], gerente: [L, E], administrador: [L, E] },
  calidad_datos: { propietario: [L], copropietario: [L], administrador: [L] },
  auditoria: { propietario: [L], copropietario: [L], gerente: [L], administrador: [L] },
  auditoria_exportar: { propietario: [E] },
  suscripcion: { propietario: [L, E], gerente: [L] },
};

export interface ContextoPermisos {
  /** Roles vigentes de la persona EN ESTA FINCA (nunca de otras fincas). */
  roles: readonly Rol[];
  /** Estado de la membresía en la cuenta. Bloqueado/revocado ⇒ sin permisos. */
  estadoMembresia: 'activo' | 'invitado' | 'bloqueado' | 'revocado';
  /** Concesiones explícitas (p. ej. para invitados). No pueden incluir recursos financieros sin rol de dirección. */
  concesiones?: readonly Permiso[];
}

/** Calcula los permisos efectivos de una persona en una finca (unión controlada, regla D-008). */
export function permisosEfectivos(ctx: ContextoPermisos): Set<Permiso> {
  const out = new Set<Permiso>();
  if (ctx.estadoMembresia !== 'activo') return out;
  const tieneDireccion = ctx.roles.some((r) => ROLES_DIRECCION.includes(r));
  for (const recurso of RECURSOS) {
    for (const rol of ctx.roles) {
      for (const accion of MATRIZ[recurso][rol] ?? []) out.add(`${recurso}:${accion}`);
    }
  }
  for (const p of ctx.concesiones ?? []) out.add(p);
  if (!tieneDireccion) {
    // Restricción de seguridad: ninguna combinación de roles operativos o concesiones abre finanzas.
    for (const p of [...out]) {
      const recurso = p.split(':')[0] as Recurso;
      if (RECURSOS_FINANCIEROS.includes(recurso)) out.delete(p);
    }
  }
  return out;
}

export function puede(ctx: ContextoPermisos, recurso: Recurso, accion: Accion): boolean {
  return permisosEfectivos(ctx).has(`${recurso}:${accion}`);
}

/**
 * Separación solicitar / aprobar (D-008 regla 3): nadie aprueba su propia solicitud,
 * salvo propietario o gerente cuando es el único aprobador disponible (queda auditado).
 */
export function puedeAprobarSolicitud(params: {
  ctx: ContextoPermisos;
  recurso: Recurso;
  solicitanteId: string;
  aprobadorId: string;
  hayOtroAprobadorDisponible: boolean;
}): { permitido: boolean; autoaprobacion: boolean; motivo?: string } {
  const { ctx, recurso, solicitanteId, aprobadorId, hayOtroAprobadorDisponible } = params;
  if (!puede(ctx, recurso, 'aprobar')) return { permitido: false, autoaprobacion: false, motivo: 'sin_permiso_aprobar' };
  if (solicitanteId !== aprobadorId) return { permitido: true, autoaprobacion: false };
  const esDecisor = ctx.roles.includes('propietario') || ctx.roles.includes('gerente');
  if (esDecisor && !hayOtroAprobadorDisponible) return { permitido: true, autoaprobacion: true };
  return { permitido: false, autoaprobacion: false, motivo: 'no_puede_aprobar_propia_solicitud' };
}
