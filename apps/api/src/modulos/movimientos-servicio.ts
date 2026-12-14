/**
 * Movimientos (§13): solicitar → aprobar → ejecutar. La ubicación oficial cambia solo al ejecutar (aceptación 9),
 * siempre a través de las funciones de potreros-servicio.
 */
import { puede, puedeAprobarSolicitud, uuidv7 } from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { exigirApto } from './animales-servicio';
import {
  animalesDeLote, asignarPotrero, cargaDeLote, cerrarPertenencia, exigirFechaValida, kgPorUgg, loteEnFinca, potreroEnFinca,
  retirarDeLote, sacarDePotrero, ubicarEnLote, num,
} from './potreros-servicio';
import { evaluarCapacidad } from '@ganadera/domain';

export type TipoMovimiento = 'cambio_lote' | 'cambio_potrero' | 'salida_potrero' | 'retiro_lote' | 'traslado_finca';

export interface DatosMovimiento {
  id?: string;
  operationId?: string | null;
  tipo: TipoMovimiento;
  loteOrigenId?: string | null;
  loteCompleto?: boolean;
  animalIds?: string[];
  loteDestinoId?: string | null;
  potreroDestinoId?: string | null;
  fincaDestinoId?: string | null;
  motivoTipo: string;
  motivo?: string | null;
  fechaPrevista?: string | null;
  registradoEn?: string;
}

/** Animales con movimientos pendientes (solicitados o aprobados). */
export async function exigirSinPendientes(db: Consultor, animalIds: string[], excluirMovimientoId?: string) {
  if (!animalIds.length) return;
  const r = await db.query<{ ide: string | null; movimiento_id: string }>(
    `SELECT a.ide, ma.movimiento_id FROM movimiento_animal ma JOIN movimiento m ON m.id = ma.movimiento_id JOIN animal a ON a.id = ma.animal_id
      WHERE ma.animal_id = ANY($1::uuid[]) AND m.estado IN ('solicitado', 'aprobado') AND m.id <> COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000')
      LIMIT 1`, [animalIds, excluirMovimientoId ?? null]);
  if (r.rows[0]) {
    throw conflicto('movimiento_pendiente', `El animal ${r.rows[0].ide} tiene un movimiento pendiente. Apruébelo, rechácelo o cancélelo primero.`, { movimientoId: r.rows[0].movimiento_id });
  }
}

async function exigirSinCuarentena(db: Consultor, animalIds: string[]) {
  const r = await db.query<{ ide: string }>(
    `SELECT a.ide FROM cuarentena c JOIN animal a ON a.id = c.animal_id WHERE c.animal_id = ANY($1::uuid[]) AND c.estado = 'activa' LIMIT 1`, [animalIds]);
  if (r.rows[0]) throw conflicto('animal_en_cuarentena', `El animal ${r.rows[0].ide} está en cuarentena: se requiere autorizar su salida antes de moverlo.`);
}

async function ubicacionActual(db: Consultor, animalIds: string[]) {
  const { rows } = await db.query<{ animal_id: string; lote_id: string | null; potrero_id: string | null }>(
    `SELECT a.id AS animal_id, pl.lote_id, o.potrero_id FROM animal a
       LEFT JOIN pertenencia_lote pl ON pl.animal_id = a.id AND pl.hasta IS NULL
       LEFT JOIN ocupacion_potrero o ON o.lote_id = pl.lote_id AND o.salida IS NULL
      WHERE a.id = ANY($1::uuid[])`, [animalIds]);
  return new Map(rows.map((r) => [r.animal_id, r]));
}

/** Hay otra persona (distinta del solicitante) con autoridad para aprobar en la finca. */
async function hayOtroAprobador(db: Consultor, fincaId: string, solicitanteId: string): Promise<boolean> {
  const r = await db.query(
    `SELECT 1 FROM asignacion_rol ar JOIN finca f ON f.id = ar.finca_id
       JOIN membresia_cuenta m ON m.cuenta_id = f.cuenta_id AND m.usuario_id = ar.usuario_id AND m.estado = 'activo'
      WHERE ar.finca_id = $1 AND ar.revocado_en IS NULL AND ar.usuario_id <> $2
        AND ar.rol IN ('propietario', 'copropietario', 'gerente', 'administrador') LIMIT 1`, [fincaId, solicitanteId]);
  return !!r.rowCount;
}

/** Advertencias del destino (capacidad, mantenimiento, ocupación). No bloquean la solicitud: se confirman al aprobar. */
async function advertenciasDestino(db: Consultor, ctx: ContextoFinca, m: { tipo: TipoMovimiento; lote_origen_id: string | null; potrero_destino_id: string | null }) {
  const adv: string[] = [];
  if (m.tipo !== 'cambio_potrero' || !m.potrero_destino_id || !m.lote_origen_id) return adv;
  const p = await potreroEnFinca(db, m.potrero_destino_id);
  if (p.estado !== 'activo') adv.push(`El potrero ${p.codigo} está ${p.estado === 'mantenimiento' ? 'en mantenimiento' : p.estado}.`);
  const ocup = (await db.query('SELECT l.codigo FROM ocupacion_potrero o JOIN lote l ON l.id = o.lote_id WHERE o.potrero_id = $1 AND o.salida IS NULL AND o.lote_id <> $2', [p.id, m.lote_origen_id])).rows[0];
  if (ocup) adv.push(`El potrero ${p.codigo} está ocupado por el lote ${ocup.codigo}; debe desocuparse antes de ejecutar.`);
  const carga = await cargaDeLote(db, m.lote_origen_id, await kgPorUgg(db, ctx.cuentaId));
  const cap = evaluarCapacidad({ metodo: p.metodo_capacidad, valor: num(p.capacidad_valor), areaHa: num(p.area_ha) }, carga);
  if (cap.ok && cap.valor.excede) adv.push(`El lote supera la capacidad del potrero ${p.codigo}.`);
  if (cap.ok && cap.valor.limitacion) adv.push(cap.valor.limitacion);
  return adv;
}

/** Crea el movimiento (solicitud o directo) validando origen, destino, pendientes y cuarentena. */
export async function crearMovimiento(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosMovimiento, modalidad: 'solicitud' | 'directa') {
  exigirEscritura(ctx, 'movimientos', 'editar');
  if (modalidad === 'directa') { exigir(ctx, 'movimientos', 'aprobar'); exigir(ctx, 'movimientos', 'ejecutar'); }
  if (d.motivoTipo === 'otro' && !(d.motivo && d.motivo.trim().length >= 3)) throw invalido('motivo_obligatorio', 'Describa el motivo del movimiento.');

  // Animales: los indicados, o todos los del lote de origen si es el lote completo.
  const loteOrigen: Record<string, any> | null = d.loteOrigenId ? await loteEnFinca(tx, d.loteOrigenId, true) : null;
  if (loteOrigen && loteOrigen.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
  if (loteOrigen && loteOrigen.estado !== 'activo') throw conflicto('lote_cerrado', `El lote ${loteOrigen.codigo} está cerrado.`);
  const porLote = ['cambio_potrero', 'salida_potrero'].includes(d.tipo) || (d.loteCompleto && !!loteOrigen);
  let ids = porLote && loteOrigen ? await animalesDeLote(tx, loteOrigen.id) : [...new Set(d.animalIds ?? [])].sort();
  if (d.tipo === 'cambio_potrero' || d.tipo === 'salida_potrero') {
    if (!loteOrigen) throw invalido('lote_obligatorio', 'Indique el lote que se mueve.');
  } else if (!ids.length) throw invalido('sin_animales', 'Seleccione al menos un animal.');

  const animales = ids.length ? (await tx.query('SELECT * FROM animal WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])).rows : [];
  if (animales.length !== ids.length) throw noEncontrado('Algún animal no existe.');
  for (const a of animales) {
    if (a.finca_id !== ctx.fincaId) throw invalido('animal_otra_finca', `El animal ${a.ide ?? a.id} no está en esta finca.`);
    exigirApto(a);
  }
  await exigirSinPendientes(tx, ids);
  if (d.motivoTipo !== 'cuarentena') await exigirSinCuarentena(tx, ids);
  const ubic = await ubicacionActual(tx, ids);

  // Validaciones por tipo
  if (d.tipo === 'cambio_lote') {
    const dest = await loteEnFinca(tx, d.loteDestinoId!);
    if (dest.finca_id !== ctx.fincaId) throw noEncontrado('Lote destino no encontrado.');
    if (dest.estado !== 'activo') throw conflicto('lote_cerrado', `El lote destino ${dest.codigo} está cerrado.`);
    for (const a of animales) if (ubic.get(a.id)?.lote_id === dest.id) throw conflicto('ya_en_lote', `El animal ${a.ide} ya está en el lote ${dest.codigo}.`);
  }
  if (d.tipo === 'retiro_lote') {
    if (!loteOrigen) throw invalido('lote_obligatorio', 'Indique el lote del que se retiran los animales.');
    for (const a of animales) if (ubic.get(a.id)?.lote_id !== loteOrigen.id) throw invalido('animal_fuera_de_lote', `El animal ${a.ide} no está en el lote ${loteOrigen.codigo}.`);
  }
  if (d.tipo === 'cambio_potrero') {
    const p = await potreroEnFinca(tx, d.potreroDestinoId!);
    if (p.finca_id !== ctx.fincaId) throw noEncontrado('Potrero no encontrado.');
    if (p.estado === 'inactivo') throw conflicto('potrero_inactivo', `El potrero ${p.codigo} está inactivo.`);
  }
  if (d.tipo === 'salida_potrero') {
    const o = await tx.query('SELECT 1 FROM ocupacion_potrero WHERE lote_id = $1 AND salida IS NULL', [loteOrigen!.id]);
    if (!o.rowCount) throw conflicto('lote_sin_potrero', 'El lote no está en ningún potrero.');
  }
  if (d.tipo === 'traslado_finca') {
    if (!d.fincaDestinoId || d.fincaDestinoId === ctx.fincaId) throw invalido('finca_destino_invalida', 'Elija una finca destino distinta.');
    const dest = await contextoFinca(tx, usuarioId, d.fincaDestinoId).catch(() => { throw noEncontrado('Finca destino no encontrada.'); });
    if (dest.cuentaId !== ctx.cuentaId) throw noEncontrado('Finca destino no encontrada.');
    if (dest.archivada) throw conflicto('finca_archivada', 'La finca destino está archivada.');
    if (d.loteDestinoId) {
      const l = await loteEnFinca(tx, d.loteDestinoId);
      if (l.finca_id !== d.fincaDestinoId || l.estado !== 'activo') throw invalido('lote_destino_invalido', 'El lote destino debe estar activo en la finca destino.');
    }
  }
  // Para cambios por lote, también se bloquean pendientes sobre el mismo lote.
  if (loteOrigen && porLote) {
    const pend = await tx.query(`SELECT 1 FROM movimiento WHERE lote_origen_id = $1 AND estado IN ('solicitado', 'aprobado') AND tipo IN ('cambio_potrero', 'salida_potrero')`, [loteOrigen.id]);
    if (pend.rowCount && (d.tipo === 'cambio_potrero' || d.tipo === 'salida_potrero')) throw conflicto('movimiento_pendiente', `El lote ${loteOrigen.codigo} ya tiene un movimiento de potrero pendiente.`);
  }

  const id = d.id ?? uuidv7();
  const registradoEn = d.registradoEn ?? new Date().toISOString();
  await tx.query(
    `INSERT INTO movimiento (id, cuenta_id, finca_id, tipo, modalidad, estado, lote_origen_id, lote_completo, lote_destino_id, potrero_destino_id, finca_destino_id,
       motivo_tipo, motivo, fecha_prevista, registrado_en, solicitante_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,'solicitado',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [id, ctx.cuentaId, ctx.fincaId, d.tipo, modalidad, loteOrigen?.id ?? null, !!porLote, d.loteDestinoId ?? null, d.potreroDestinoId ?? null, d.fincaDestinoId ?? null,
      d.motivoTipo, d.motivo ?? null, d.fechaPrevista ?? null, registradoEn, usuarioId, d.operationId ?? null]);
  for (const aid of ids) {
    const u = ubic.get(aid);
    await tx.query('INSERT INTO movimiento_animal (movimiento_id, animal_id, lote_origen_id, potrero_origen_id) VALUES ($1,$2,$3,$4)', [id, aid, u?.lote_id ?? null, u?.potrero_id ?? null]);
  }
  const advertencias = await advertenciasDestino(tx, ctx, { tipo: d.tipo, lote_origen_id: loteOrigen?.id ?? null, potrero_destino_id: d.potreroDestinoId ?? null });
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: modalidad === 'directa' ? 'registrar_movimiento_directo' : 'solicitar_movimiento',
    entidad: 'movimiento', entidadId: id, nuevos: { ...d, animales: ids.length }, solicitanteId: usuarioId, operationId: d.operationId,
  });
  return { id, advertencias, animales: ids.length };
}

async function cargarMovimiento(tx: Tx, id: string) {
  const m = (await tx.query('SELECT * FROM movimiento WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!m) throw noEncontrado('Movimiento no encontrado.');
  return m;
}

/** Aprobación: autoridad para aprobar, sin autoaprobación salvo único aprobador (propietario o gerente). */
export async function aprobarMovimiento(tx: Tx, usuarioId: string, p: { id: string; version?: number; confirmarAdvertencias?: boolean; directa?: boolean }) {
  const m = await cargarMovimiento(tx, p.id);
  const ctx = await contextoFinca(tx, usuarioId, m.finca_id).catch(() => { throw noEncontrado('Movimiento no encontrado.'); });
  exigirEscritura(ctx, 'movimientos', 'aprobar');
  if (p.version !== undefined && m.version !== p.version) throw conflicto('conflicto_version', 'Otra persona actualizó este movimiento.');
  if (m.estado !== 'solicitado') throw conflicto('estado_invalido', `El movimiento está ${m.estado}.`);
  if (m.tipo === 'traslado_finca') {
    const dest = await contextoFinca(tx, usuarioId, m.finca_destino_id).catch(() => { throw prohibido('Aprobar un traslado requiere autorización también en la finca destino.'); });
    if (!puede(dest.permisos, 'movimientos', 'aprobar')) throw prohibido('Aprobar un traslado requiere autorización también en la finca destino.');
  }
  let autoaprobacion = false;
  if (!p.directa) {
    const r = puedeAprobarSolicitud({
      ctx: ctx.permisos, recurso: 'movimientos', solicitanteId: m.solicitante_id, aprobadorId: usuarioId,
      hayOtroAprobadorDisponible: await hayOtroAprobador(tx, m.finca_id, m.solicitante_id),
    });
    if (!r.permitido) throw prohibido(r.motivo === 'no_puede_aprobar_propia_solicitud' ? 'No puede aprobar su propia solicitud: debe aprobarla otra persona autorizada.' : 'No tiene permiso para aprobar.');
    autoaprobacion = r.autoaprobacion;
  }
  const advertencias = await advertenciasDestino(tx, ctx, m);
  if (advertencias.length && !p.confirmarAdvertencias) throw conflicto('requiere_confirmacion', 'Revise las advertencias y confirme para aprobar.', { advertencias });
  const { rows } = await tx.query(
    `UPDATE movimiento SET estado = 'aprobado', aprobador_id = $2, aprobado_en = now(), autoaprobacion = $3, advertencias_confirmadas = $4, version = version + 1 WHERE id = $1 RETURNING version`,
    [m.id, usuarioId, autoaprobacion, JSON.stringify(advertencias)]);
  if (!p.directa) {
    await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: 'aprobar_movimiento', entidad: 'movimiento', entidadId: m.id, anteriores: { estado: m.estado }, nuevos: { estado: 'aprobado', autoaprobacion, advertencias }, solicitanteId: m.solicitante_id, aprobadorId: usuarioId });
  }
  return { id: m.id as string, estado: 'aprobado', version: rows[0].version as number, autoaprobacion, advertencias };
}

/** Ejecución: verifica que la ubicación de origen no cambió y aplica el cambio oficial. */
export async function ejecutarMovimiento(tx: Tx, usuarioId: string, p: { id: string; version?: number; ocurridoEn: string; confirmarAdvertencias?: boolean; directa?: boolean }) {
  exigirFechaValida(p.ocurridoEn);
  const m = await cargarMovimiento(tx, p.id);
  const ctx = await contextoFinca(tx, usuarioId, m.finca_id).catch(() => { throw noEncontrado('Movimiento no encontrado.'); });
  exigirEscritura(ctx, 'movimientos', 'ejecutar');
  if (p.version !== undefined && m.version !== p.version) throw conflicto('conflicto_version', 'Otra persona actualizó este movimiento.');
  if (m.estado !== 'aprobado') throw conflicto(m.estado === 'solicitado' ? 'pendiente_aprobacion' : 'estado_invalido', m.estado === 'solicitado' ? 'El movimiento aún no ha sido aprobado: la ubicación no cambia hasta su aprobación.' : `El movimiento está ${m.estado}.`);
  // Directo: confirma quien ejecuta. Solicitud: vale la confirmación del aprobador (o la de quien ejecuta, si puede aprobar).
  const confirmar = p.directa ? !!p.confirmarAdvertencias
    : (!!p.confirmarAdvertencias && puede(ctx.permisos, 'movimientos', 'aprobar')) || (m.advertencias_confirmadas?.length > 0);

  const filas = (await tx.query('SELECT * FROM movimiento_animal WHERE movimiento_id = $1 ORDER BY animal_id', [m.id])).rows;
  const ids = filas.map((f) => f.animal_id as string);
  const ubic = await ubicacionActual(tx, ids);
  for (const f of filas) {
    if ((ubic.get(f.animal_id)?.lote_id ?? null) !== f.lote_origen_id) {
      throw conflicto('ubicacion_cambiada', 'La ubicación de algún animal cambió desde la solicitud. Cancele este movimiento y registre uno nuevo.');
    }
  }
  if (ids.length) await exigirSinPendientes(tx, ids, m.id);
  if (m.motivo_tipo !== 'cuarentena' && ids.length) await exigirSinCuarentena(tx, ids);
  const motivo = `Movimiento ${m.motivo_tipo.replace('_', ' ')}${m.motivo ? `: ${m.motivo}` : ''}`;
  let advertencias: string[] = [];
  let detalle: Record<string, unknown> = {};

  switch (m.tipo as TipoMovimiento) {
    case 'cambio_lote':
      await ubicarEnLote(tx, ctx, usuarioId, { loteId: m.lote_destino_id, animalIds: ids, ocurridoEn: p.ocurridoEn, motivo, origen: 'movimiento' });
      break;
    case 'retiro_lote':
      await retirarDeLote(tx, ctx, usuarioId, { loteId: m.lote_origen_id, animalIds: ids, ocurridoEn: p.ocurridoEn, motivo });
      break;
    case 'cambio_potrero': {
      // Si el lote cambió de integrantes desde la solicitud, se exige una nueva solicitud.
      const actuales = await animalesDeLote(tx, m.lote_origen_id);
      if (actuales.join() !== ids.join()) throw conflicto('ubicacion_cambiada', 'Los animales del lote cambiaron desde la solicitud. Cancele este movimiento y registre uno nuevo.');
      try {
        const r = await asignarPotrero(tx, ctx, usuarioId, { loteId: m.lote_origen_id, potreroId: m.potrero_destino_id, ocurridoEn: p.ocurridoEn, confirmarAdvertencias: confirmar, motivo });
        advertencias = r.advertencias; detalle = r;
      } catch (e) {
        if ((e as { codigo?: string }).codigo === 'requiere_confirmacion' && !puede(ctx.permisos, 'movimientos', 'aprobar')) {
          throw conflicto('requiere_confirmacion', 'Las condiciones del potrero cambiaron desde la aprobación: una persona autorizada debe confirmar.', (e as { detalles?: unknown }).detalles);
        }
        throw e;
      }
      break;
    }
    case 'salida_potrero':
      if (!(await sacarDePotrero(tx, ctx, usuarioId, { loteId: m.lote_origen_id, ocurridoEn: p.ocurridoEn, motivo }))) throw conflicto('lote_sin_potrero', 'El lote ya no está en ningún potrero.');
      break;
    case 'traslado_finca': {
      const dest = await contextoFinca(tx, usuarioId, m.finca_destino_id).catch(() => { throw prohibido('Ejecutar el traslado requiere acceso a la finca destino.'); });
      const fincaDest = (await tx.query('SELECT nombre FROM finca WHERE id = $1', [m.finca_destino_id])).rows[0];
      const fincaOrig = (await tx.query('SELECT nombre FROM finca WHERE id = $1', [m.finca_id])).rows[0];
      for (const aid of ids) {
        await cerrarPertenencia(tx, ctx, usuarioId, { animalId: aid, ocurridoEn: p.ocurridoEn, motivo: `traslado a ${fincaDest.nombre}` });
        await tx.query(
          `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'ubicacion',$5,$6,$7,$8,$9)`,
          [uuidv7(), ctx.cuentaId, ctx.fincaId, aid, p.ocurridoEn, new Date().toISOString(), JSON.stringify({ accion: 'salida_finca', fincaDestinoId: m.finca_destino_id, fincaDestino: fincaDest.nombre, movimientoId: m.id }), usuarioId, motivo]);
        await tx.query('UPDATE animal SET finca_id = $2, version = version + 1, actualizado_en = now() WHERE id = $1', [aid, m.finca_destino_id]);
        await tx.query(
          `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'ubicacion',$5,$6,$7,$8,$9)`,
          [uuidv7(), ctx.cuentaId, m.finca_destino_id, aid, p.ocurridoEn, new Date().toISOString(), JSON.stringify({ accion: 'ingreso_finca', fincaOrigenId: m.finca_id, fincaOrigen: fincaOrig.nombre, movimientoId: m.id }), usuarioId, motivo]);
      }
      if (m.lote_destino_id) await ubicarEnLote(tx, dest, usuarioId, { loteId: m.lote_destino_id, animalIds: ids, ocurridoEn: p.ocurridoEn, motivo, origen: 'movimiento' });
      break;
    }
  }
  const { rows } = await tx.query(
    `UPDATE movimiento SET estado = 'ejecutado', ejecutor_id = $2, ejecutado_en = now(), ocurrido_en = $3, version = version + 1 WHERE id = $1 RETURNING version`,
    [m.id, usuarioId, p.ocurridoEn]);
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: p.directa ? 'ejecutar_movimiento_directo' : 'ejecutar_movimiento', entidad: 'movimiento', entidadId: m.id,
    anteriores: { estado: m.estado }, nuevos: { estado: 'ejecutado', ocurridoEn: p.ocurridoEn, advertencias }, solicitanteId: m.solicitante_id, aprobadorId: m.aprobador_id, ejecutorId: usuarioId,
  });
  return { id: m.id as string, estado: 'ejecutado', version: rows[0].version as number, advertencias, detalle };
}

/** Registro directo: quien puede aprobar y ejecutar mueve en un paso; queda trazado como movimiento. */
export async function movimientoDirecto(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosMovimiento & { ocurridoEn: string; confirmarAdvertencias?: boolean }) {
  const c = await crearMovimiento(tx, ctx, usuarioId, d, 'directa');
  await aprobarMovimiento(tx, usuarioId, { id: c.id, confirmarAdvertencias: true, directa: true });
  const e = await ejecutarMovimiento(tx, usuarioId, { id: c.id, ocurridoEn: d.ocurridoEn, confirmarAdvertencias: d.confirmarAdvertencias, directa: true });
  return { ...e.detalle, movimientoId: c.id, advertencias: e.advertencias };
}

export async function cerrarMovimiento(tx: Tx, usuarioId: string, p: { id: string; version: number; accion: 'rechazar' | 'cancelar'; motivo: string }) {
  const m = await cargarMovimiento(tx, p.id);
  const ctx = await contextoFinca(tx, usuarioId, m.finca_id).catch(() => { throw noEncontrado('Movimiento no encontrado.'); });
  if (m.version !== p.version) throw conflicto('conflicto_version', 'Otra persona actualizó este movimiento.');
  if (p.accion === 'rechazar') {
    exigirEscritura(ctx, 'movimientos', 'aprobar');
    if (m.estado !== 'solicitado') throw conflicto('estado_invalido', `El movimiento está ${m.estado}.`);
  } else {
    // Cancela quien lo solicitó (si sigue con permiso) o quien puede aprobar.
    exigirEscritura(ctx, 'movimientos', m.solicitante_id === usuarioId ? 'editar' : 'aprobar');
    if (!['solicitado', 'aprobado'].includes(m.estado)) throw conflicto('estado_invalido', `El movimiento está ${m.estado}.`);
  }
  const estado = p.accion === 'rechazar' ? 'rechazado' : 'cancelado';
  const { rows } = await tx.query(
    `UPDATE movimiento SET estado = $2, cerrado_por = $3, cerrado_en = now(), cierre_motivo = $4, version = version + 1 WHERE id = $1 RETURNING version`,
    [m.id, estado, usuarioId, p.motivo]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: `${p.accion}_movimiento`, entidad: 'movimiento', entidadId: m.id, anteriores: { estado: m.estado }, nuevos: { estado }, motivo: p.motivo, solicitanteId: m.solicitante_id });
  return { id: m.id as string, estado, version: rows[0].version as number };
}
