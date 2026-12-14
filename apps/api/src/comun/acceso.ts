/**
 * Resolución de permisos en el servidor. Toda ruta que toca datos de una finca pasa por aquí.
 * Los permisos se recalculan en cada solicitud desde la base de datos (nunca desde el token).
 */
import {
  PLAN_GRATUITO, permisosEfectivos, puede, validarAsignacion,
  type Accion, type ContextoPermisos, type LimitesPlan, type PersonaEnCuenta, type Recurso, type Rol,
} from '@ganadera/domain';
import type { Db, Tx } from '../db/pool';
import { conflicto, noEncontrado, prohibido } from './errores';

type Consultor = Db | Tx;

export interface ContextoFinca {
  fincaId: string;
  cuentaId: string;
  archivada: boolean;
  soloLectura: boolean; // suscripción vencida
  esTitular: boolean;
  roles: Rol[];
  permisos: ContextoPermisos;
}

export async function contextoFinca(db: Consultor, usuarioId: string, fincaId: string, bloquear = false): Promise<ContextoFinca> {
  const { rows } = await db.query<{ cuenta_id: string; archivado_en: Date | null; estado_suscripcion: string; titular_usuario_id: string; estado: string | null }>(
    `SELECT f.cuenta_id, f.archivado_en, c.estado_suscripcion, c.titular_usuario_id, m.estado
       FROM finca f JOIN cuenta c ON c.id = f.cuenta_id
       LEFT JOIN membresia_cuenta m ON m.cuenta_id = f.cuenta_id AND m.usuario_id = $2
      WHERE f.id = $1 ${bloquear ? 'FOR UPDATE OF f' : ''}`, [fincaId, usuarioId]);
  const f = rows[0];
  if (!f || !f.estado) throw noEncontrado('Finca no encontrada.');
  const r = await db.query<{ rol: Rol }>(
    'SELECT rol FROM asignacion_rol WHERE finca_id = $1 AND usuario_id = $2 AND revocado_en IS NULL', [fincaId, usuarioId]);
  const roles = r.rows.map((x) => x.rol);
  const permisos: ContextoPermisos = { roles, estadoMembresia: f.estado as ContextoPermisos['estadoMembresia'] };
  // Sin ningún permiso en esta finca ⇒ 404 (no se revela su existencia).
  if (permisosEfectivos(permisos).size === 0) throw noEncontrado('Finca no encontrada.');
  return {
    fincaId, cuentaId: f.cuenta_id, archivada: !!f.archivado_en, soloLectura: f.estado_suscripcion === 'solo_lectura',
    esTitular: f.titular_usuario_id === usuarioId, roles, permisos,
  };
}

export function exigir(ctx: ContextoFinca, recurso: Recurso, accion: Accion): void {
  if (!puede(ctx.permisos, recurso, accion)) throw prohibido();
}

/** Para escrituras: la finca no puede estar archivada ni la cuenta en solo lectura. */
export function exigirEscritura(ctx: ContextoFinca, recurso: Recurso, accion: Accion = 'editar'): void {
  exigir(ctx, recurso, accion);
  if (ctx.archivada) throw conflicto('finca_archivada', 'La finca está archivada: solo se permite consulta.');
  if (ctx.soloLectura) throw conflicto('cuenta_solo_lectura', 'La suscripción venció: la cuenta está en modo de solo lectura.');
}

export interface ContextoCuenta {
  cuentaId: string;
  esTitular: boolean;
  estado: string;
  soloLectura: boolean;
  /** Roles distintos del usuario en cualquier finca de la cuenta. */
  rolesEnCuenta: Rol[];
}

export async function contextoCuenta(db: Consultor, usuarioId: string, cuentaId: string): Promise<ContextoCuenta> {
  const { rows } = await db.query<{ titular_usuario_id: string; estado_suscripcion: string; estado: string }>(
    `SELECT c.titular_usuario_id, c.estado_suscripcion, m.estado FROM cuenta c
       JOIN membresia_cuenta m ON m.cuenta_id = c.id AND m.usuario_id = $2 WHERE c.id = $1`, [cuentaId, usuarioId]);
  const c = rows[0];
  if (!c || c.estado !== 'activo') throw noEncontrado('Cuenta no encontrada.');
  const r = await db.query<{ rol: Rol }>(
    'SELECT DISTINCT rol FROM asignacion_rol WHERE cuenta_id = $1 AND usuario_id = $2 AND revocado_en IS NULL', [cuentaId, usuarioId]);
  return {
    cuentaId, esTitular: c.titular_usuario_id === usuarioId, estado: c.estado,
    soloLectura: c.estado_suscripcion === 'solo_lectura', rolesEnCuenta: r.rows.map((x) => x.rol),
  };
}

/** Propietario, gerente y administrador (o el titular) pueden crear empresas y fincas (§4.1). */
export function esDirectivoCuenta(c: ContextoCuenta): boolean {
  return c.esTitular || c.rolesEnCuenta.some((r) => r === 'propietario' || r === 'gerente' || r === 'administrador');
}

export function exigirDirectivoCuenta(c: ContextoCuenta, escritura = true): void {
  if (!esDirectivoCuenta(c)) throw prohibido();
  if (escritura && c.soloLectura) throw conflicto('cuenta_solo_lectura', 'La suscripción venció: la cuenta está en modo de solo lectura.');
}

/** Gestión de personas a nivel de cuenta (bloquear, revocar): titular o propietario. */
export function exigirPropietarioCuenta(c: ContextoCuenta): void {
  if (!(c.esTitular || c.rolesEnCuenta.includes('propietario'))) throw prohibido();
}

/**
 * Qué roles puede asignar o revocar quien tiene ciertos roles en la finca (D-016: evita escalamiento de privilegios).
 * Nadie puede conceder un rol con más autoridad que el propio.
 */
export function rolesAsignables(rolesActor: readonly Rol[], esTitular: boolean): Set<Rol> {
  if (esTitular || rolesActor.includes('propietario')) {
    return new Set<Rol>(['propietario', 'copropietario', 'gerente', 'administrador', 'veterinario', 'operario', 'invitado']);
  }
  if (rolesActor.includes('copropietario')) {
    return new Set<Rol>(['copropietario', 'gerente', 'administrador', 'veterinario', 'operario', 'invitado']);
  }
  if (rolesActor.includes('gerente')) return new Set<Rol>(['administrador', 'veterinario', 'operario', 'invitado']);
  if (rolesActor.includes('administrador')) return new Set<Rol>(['veterinario', 'operario', 'invitado']);
  return new Set();
}

/** Carga límites del plan desde la base de datos (configurables). */
export async function limitesCuenta(db: Consultor, cuentaId: string): Promise<LimitesPlan> {
  const { rows } = await db.query<{ recurso: string; maximo: number }>(
    `SELECT l.recurso, l.maximo FROM limite_plan l JOIN cuenta c ON c.plan_codigo = l.plan_codigo WHERE c.id = $1`, [cuentaId]);
  if (!rows.length) return PLAN_GRATUITO;
  const limites: LimitesPlan = { personasTotal: Number.POSITIVE_INFINITY, porRol: {} };
  for (const r of rows) {
    if (r.recurso === 'personas_total') limites.personasTotal = r.maximo;
    else if (r.recurso.startsWith('rol:')) limites.porRol[r.recurso.slice(4) as Rol] = r.maximo;
  }
  return limites;
}

/** Personas que ocupan cupo: miembros (activos y bloqueados) e invitaciones pendientes vigentes. */
export async function personasDeCuenta(db: Consultor, cuentaId: string): Promise<PersonaEnCuenta[]> {
  const miembros = await db.query<{ usuario_id: string; estado: PersonaEnCuenta['estado']; es_titular: boolean; roles: Rol[] }>(
    `SELECT m.usuario_id, m.estado, (c.titular_usuario_id = m.usuario_id) AS es_titular,
            COALESCE(array_agg(DISTINCT a.rol) FILTER (WHERE a.rol IS NOT NULL), '{}') AS roles
       FROM membresia_cuenta m JOIN cuenta c ON c.id = m.cuenta_id
       LEFT JOIN asignacion_rol a ON a.cuenta_id = m.cuenta_id AND a.usuario_id = m.usuario_id AND a.revocado_en IS NULL
      WHERE m.cuenta_id = $1 GROUP BY m.usuario_id, m.estado, c.titular_usuario_id`, [cuentaId]);
  const invitaciones = await db.query<{ email: string; roles: Rol[] }>(
    `SELECT i.email, COALESCE(array_agg(DISTINCT ir.rol), '{}') AS roles
       FROM invitacion i JOIN invitacion_rol ir ON ir.invitacion_id = i.id
      WHERE i.cuenta_id = $1 AND i.aceptada_en IS NULL AND i.revocada_en IS NULL AND i.expira_en > now()
      GROUP BY i.email`, [cuentaId]);
  return [
    ...miembros.rows.map((m) => ({ personaId: m.usuario_id, esTitular: m.es_titular, estado: m.estado, roles: m.roles })),
    ...invitaciones.rows.map((i) => ({ personaId: `inv:${i.email}`, esTitular: false, estado: 'invitado' as const, roles: i.roles })),
  ];
}

/**
 * Valida cupos para agregar `roles` a una persona (nueva o existente), bloqueando la cuenta
 * para evitar carreras entre asignaciones simultáneas.
 */
export async function exigirCupo(tx: Tx, cuentaId: string, personaId: string, roles: readonly Rol[]): Promise<void> {
  await tx.query('SELECT 1 FROM cuenta WHERE id = $1 FOR UPDATE', [cuentaId]);
  const limites = await limitesCuenta(tx, cuentaId);
  const personas = await personasDeCuenta(tx, cuentaId);
  for (const rol of roles) {
    const r = validarAsignacion(limites, personas, personaId, rol);
    if (!r.permitido) {
      throw conflicto('limite_plan', r.motivo === 'limite_total'
        ? 'Se alcanzó el número máximo de personas del plan.'
        : `Se alcanzó el máximo de personas con el rol ${rol} en el plan.`, { motivo: r.motivo });
    }
    const existente = personas.find((p) => p.personaId === personaId && p.estado !== 'revocado');
    if (existente) existente.roles = [...existente.roles, rol];
    else personas.push({ personaId, esTitular: false, estado: 'invitado', roles: [rol] });
  }
}
