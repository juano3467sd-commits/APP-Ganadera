/**
 * Cambios sobre la ficha del animal, compartidos por las rutas en línea y por la sincronización (§19):
 * datos descriptivos, identidad y genealogía (sensible, §23) y cambio de estado (muerte, descarte).
 * Quien llama valida la versión (en línea: igual a la actual; sin conexión: reglas de conflicto, D-108).
 */
import { puede, uuidv7 } from '@ganadera/domain';
import type { Tx } from '../db/pool';
import type { ContextoFinca } from '../comun/acceso';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, prohibido } from '../comun/errores';
import { validarIdeDisponible, validarRfidDisponible } from './animales-servicio';
import { cerrarPertenencia } from './potreros-servicio';

export async function validarGenealogia(tx: Tx, cuentaId: string, g: { madreId?: string | null; padreId?: string | null; padreExternoId?: string | null }) {
  if (g.madreId) {
    const m = (await tx.query('SELECT sexo FROM animal WHERE id = $1 AND cuenta_id = $2', [g.madreId, cuentaId])).rows[0];
    if (!m) throw invalido('madre_invalida', 'La madre no existe en la cuenta.');
    if (m.sexo !== 'H') throw invalido('madre_invalida', 'La madre debe ser hembra.');
  }
  if (g.padreId) {
    const p = (await tx.query('SELECT sexo FROM animal WHERE id = $1 AND cuenta_id = $2', [g.padreId, cuentaId])).rows[0];
    if (!p) throw invalido('padre_invalido', 'El padre no existe en la cuenta.');
    if (p.sexo !== 'M') throw invalido('padre_invalido', 'El padre debe ser macho.');
  }
  if (g.padreExternoId) {
    const p = (await tx.query('SELECT 1 FROM reproductor_externo WHERE id = $1 AND cuenta_id = $2', [g.padreExternoId, cuentaId])).rows[0];
    if (!p) throw invalido('padre_invalido', 'El toro o semen externo no existe en la cuenta.');
  }
}

const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
type Fila = Record<string, any>;
export interface Auditoria { solicitanteId?: string | null; aprobadorId?: string | null; dispositivo?: string | null; operationId?: string | null; motivoExtra?: string | null }

export interface EdicionAnimal { idv?: string | null; nombre?: string | null; razaId?: string | null; cruce?: string | null; castrado?: boolean }
export const CAMPOS_DESCRIPTIVOS: Record<keyof EdicionAnimal, string> = { idv: 'idv', nombre: 'nombre', razaId: 'raza_id', cruce: 'cruce', castrado: 'castrado' };

export async function aplicarEdicionAnimal(tx: Tx, ctx: ContextoFinca, usuarioId: string, a: Fila, body: EdicionAnimal, aud: Auditoria = {}) {
  if (body.castrado !== undefined && a.sexo === 'H' && body.castrado) throw invalido('castrado_invalido', 'Solo los machos pueden marcarse como castrados.');
  const campos: Record<string, string> = CAMPOS_DESCRIPTIVOS;
  const sets: string[] = []; const vals: unknown[] = [a.id];
  for (const [k, col] of Object.entries(campos)) {
    const v = (body as Record<string, unknown>)[k];
    if (v === undefined) continue;
    vals.push(v); sets.push(`${col} = $${vals.length}`);
  }
  const { rows } = await tx.query(`UPDATE animal SET ${[...sets, 'version = version + 1', 'actualizado_en = now()'].join(', ')} WHERE id = $1 RETURNING *`, vals);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: 'editar_animal', entidad: 'animal', entidadId: a.id, anteriores: a, nuevos: rows[0], ...aud });
  return { id: a.id as string, version: rows[0].version as number };
}

export interface CambioIdentidad {
  motivo: string; ide?: string; rfid?: string | null; sexo?: 'M' | 'H'; fechaNacimiento?: string | null; fechaNacimientoEstimada?: boolean;
  madreId?: string | null; padreId?: string | null; padreExternoId?: string | null;
}
export async function aplicarIdentidad(tx: Tx, ctx: ContextoFinca, usuarioId: string, a: Fila, b: CambioIdentidad & { version?: number }, aud: Auditoria = {}) {
  const soloCompletaIde = !a.ide && b.ide !== undefined && Object.keys(b).every((k) => ['version', 'motivo', 'ide', 'rfid'].includes(k)) && (b.rfid === undefined || !a.rfid);
  if (!soloCompletaIde && !puede(ctx.permisos, 'correccion_identidad', 'aprobar')) {
    throw prohibido('Corregir la identidad o genealogía requiere autorización de propietario o gerente.');
  }
  const cambios: Record<string, unknown> = {};
  if (b.ide !== undefined) { const n = await validarIdeDisponible(tx, ctx.cuentaId, b.ide, a.id); cambios.ide = n; cambios.ide_normalizado = n; }
  if (b.rfid !== undefined) cambios.rfid = b.rfid === null ? null : await validarRfidDisponible(tx, b.rfid, a.id);
  if (b.sexo !== undefined) { cambios.sexo = b.sexo; if (b.sexo === 'H') cambios.castrado = false; }
  if (b.fechaNacimiento !== undefined) cambios.fecha_nacimiento = b.fechaNacimiento;
  if (b.fechaNacimientoEstimada !== undefined) cambios.fecha_nacimiento_estimada = b.fechaNacimientoEstimada;
  if (b.madreId !== undefined) cambios.madre_id = b.madreId;
  if (b.padreId !== undefined) cambios.padre_id = b.padreId;
  if (b.padreExternoId !== undefined) cambios.padre_externo_id = b.padreExternoId;
  if (b.madreId === a.id || b.padreId === a.id) throw invalido('genealogia_invalida', 'Un animal no puede ser su propio padre o madre.');
  await validarGenealogia(tx, ctx.cuentaId, { madreId: b.madreId, padreId: b.padreId, padreExternoId: b.padreExternoId });
  if (Object.keys(cambios).length === 0) throw invalido('sin_cambios', 'No se indicaron cambios.');
  const cols = Object.keys(cambios);
  const { rows } = await tx.query(
    `UPDATE animal SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING *`,
    [a.id, ...cols.map((c) => cambios[c])]);
  const anteriores = Object.fromEntries(cols.map((c) => [c, a[c] instanceof Date ? d(a[c]) : a[c]]));
  const ahora = new Date().toISOString();
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
     VALUES ($1,$2,$3,$4,'identificacion',$5,$5,$6,$7,$8)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, ahora, JSON.stringify({ anteriores, nuevos: cambios }), usuarioId, b.motivo]);
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: soloCompletaIde ? 'completar_identificacion' : 'corregir_identidad',
    entidad: 'animal', entidadId: a.id, anteriores, nuevos: cambios, motivo: b.motivo, aprobadorId: soloCompletaIde ? null : usuarioId, ...aud,
  });
  return { id: a.id as string, version: rows[0].version as number, ide: rows[0].ide as string | null };
}

export interface CambioEstado { estado: 'muerto' | 'descartado' | 'otro'; fecha: string; motivo: string }
export async function aplicarEstado(tx: Tx, ctx: ContextoFinca, usuarioId: string, a: Fila, b: CambioEstado, aud: Auditoria = {}) {
  if (a.estado !== 'activo') throw conflicto('animal_inactivo', `El animal ya está ${a.estado}.`);
  if (b.fecha < d(a.fecha_ingreso)!) throw invalido('cronologia_invalida', 'La fecha es anterior al ingreso del animal.');
  const { rows } = await tx.query(
    `UPDATE animal SET estado = $2, estado_motivo = $3, estado_fecha = $4, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING version`,
    [a.id, b.estado, b.motivo, b.fecha]);
  const ahora = new Date().toISOString();
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
     VALUES ($1,$2,$3,$4,'cambio_estado',$5,$6,$7,$8,$9)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, `${b.fecha}T12:00:00Z`, ahora, JSON.stringify({ anterior: a.estado, nuevo: b.estado }), usuarioId, b.motivo]);
  // El animal deja su lote: la pertenencia se cierra (la historia se conserva).
  await cerrarPertenencia(tx, ctx, usuarioId, { animalId: a.id, ocurridoEn: `${b.fecha}T12:00:00Z`, motivo: `estado: ${b.estado}` });
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: b.estado === 'muerto' ? 'registrar_mortalidad' : 'cambiar_estado', entidad: 'animal', entidadId: a.id, anteriores: { estado: a.estado }, nuevos: { estado: b.estado, fecha: b.fecha }, motivo: b.motivo, ...aud });
  return { id: a.id as string, estado: b.estado, version: rows[0].version as number };
}
