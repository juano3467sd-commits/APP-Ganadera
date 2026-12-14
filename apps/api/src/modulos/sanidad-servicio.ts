/**
 * Reglas sanitarias (§11, §11.1). Un registro por lote o selección genera un evento individual por animal (aceptación 6).
 * La app registra lo indicado por el profesional: no diagnostica ni prescribe.
 */
import {
  ROLES_DIRECCION, advertenciasMedicamento, calcularRetiro, diaLocal, fechaDDMMAAAA, puede, retiroVigente, uuidv7,
  type TipoSanitario,
} from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { exigirApto } from './animales-servicio';
import { aplicarMovimiento, calcularMovimiento, itemDeFinca, revertirMovimientosDe, type Movimiento } from './inventario-servicio';
import { animalesDeLote, exigirFechaValida, loteEnFinca, zonaFinca } from './potreros-servicio';

export interface MedicamentoEntrada {
  productoId?: string | null;
  nombreComercial?: string | null;
  principioActivo?: string | null;
  presentacion?: string | null;
  dosis?: string | null;
  via?: string | null;
  loteProducto?: string | null;
  vencimiento?: string | null;
  retiroCarneDias?: number | null;
  retiroLecheDias?: number | null;
  costoCentavos?: number | null;
  /** Descuenta del inventario de la finca (cantidad en la unidad del ítem); el costo se toma del promedio (D-069). */
  itemInventarioId?: string | null;
  cantidadInventario?: number | null;
}

export interface DatosRegistroSanitario {
  id?: string;
  operationId?: string;
  tipo: TipoSanitario;
  alcance: 'individual' | 'lote' | 'seleccion';
  loteId?: string | null;
  animalIds?: string[];
  ocurridoEn: string;
  registradoEn?: string;
  responsable?: string | null;
  profesional?: string | null;
  diagnostico?: string | null;
  observaciones?: string | null;
  fechaFinTratamiento?: string | null;
  protocoloId?: string | null;
  medicamentos?: MedicamentoEntrada[];
  enfermedad?: { nombre: string; estado: 'sospechada' | 'confirmada' } | null;
  dispositivo?: string;
}

/** Veterinario o roles de dirección: confirman, descartan o dan por resueltas las enfermedades. */
export function esAutoridadSanitaria(ctx: ContextoFinca): boolean {
  return ctx.esTitular || ctx.roles.some((r) => r === 'veterinario' || ROLES_DIRECCION.includes(r));
}

export const veCostos = (ctx: ContextoFinca) => puede(ctx.permisos, 'finanzas', 'leer');

export async function registrarSanitario(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosRegistroSanitario) {
  exigirEscritura(ctx, 'sanidad', 'editar');
  exigirFechaValida(d.ocurridoEn);
  const meds = d.medicamentos ?? [];
  // §5.1: quien no puede consultar finanzas tampoco registra costos (se cargan desde inventario en la Fase 3).
  if (meds.some((m) => m.costoCentavos != null) && !veCostos(ctx)) throw prohibido('Solo quien tiene acceso a finanzas puede registrar costos.');
  if (d.enfermedad?.estado === 'confirmada' && !esAutoridadSanitaria(ctx)) {
    throw prohibido('Confirmar una enfermedad corresponde al veterinario o a la dirección. Regístrela como sospechada.');
  }

  // Animales afectados: el lote completo (su composición actual) o la selección indicada.
  let loteCodigo: string | null = null;
  let animalIds = [...new Set(d.animalIds ?? [])];
  if (d.loteId) {
    const lote = await loteEnFinca(tx, d.loteId);
    if (lote.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
    loteCodigo = lote.codigo;
    if (d.alcance === 'lote') {
      if (lote.estado !== 'activo') throw conflicto('lote_cerrado', `El lote ${lote.codigo} está cerrado.`);
      animalIds = await animalesDeLote(tx, lote.id);
      if (!animalIds.length) throw invalido('lote_vacio', `El lote ${lote.codigo} no tiene animales.`);
    }
  }
  if (d.alcance === 'individual' && animalIds.length !== 1) throw invalido('alcance_invalido', 'Un registro individual corresponde a un solo animal.');
  if (!animalIds.length) throw invalido('sin_animales', 'Seleccione al menos un animal.');
  if (animalIds.length > 2000) throw invalido('demasiados_animales', 'Máximo 2.000 animales por registro.');
  const animales = (await tx.query('SELECT id, ide, estado, finca_id FROM animal WHERE id = ANY($1::uuid[])', [animalIds])).rows;
  if (animales.length !== animalIds.length || animales.some((a) => a.finca_id !== ctx.fincaId)) throw noEncontrado('Animal no encontrado en esta finca.');
  for (const a of animales) {
    try { exigirApto(a); } catch (e) { throw conflicto((e as { codigo: string }).codigo, `${a.ide ?? 'Animal sin IDE'}: ${(e as Error).message}`); }
  }

  let protocolo: Record<string, any> | null = null;
  if (d.protocoloId) {
    protocolo = (await tx.query('SELECT * FROM protocolo_sanitario WHERE id = $1', [d.protocoloId])).rows[0] ?? null;
    if (!protocolo || protocolo.finca_id !== ctx.fincaId) throw noEncontrado('Protocolo no encontrado.');
    if (!protocolo.activo) throw conflicto('protocolo_inactivo', 'El protocolo está desactivado.');
  }

  // Medicamentos: los datos del catálogo se copian al registro (la historia no cambia si cambia el catálogo).
  const productos = new Map<string, Record<string, any>>();
  const idsProd = meds.map((m) => m.productoId).filter((x): x is string => !!x);
  if (idsProd.length) {
    for (const p of (await tx.query('SELECT * FROM producto_veterinario WHERE id = ANY($1::uuid[]) AND cuenta_id = $2', [idsProd, ctx.cuentaId])).rows) productos.set(p.id, p);
    if (idsProd.some((id) => !productos.has(id))) throw noEncontrado('Producto veterinario no encontrado.');
  }
  const medsFinal = meds.map((m) => {
    const p = m.productoId ? productos.get(m.productoId)! : null;
    const nombre = (m.nombreComercial ?? p?.nombre_comercial ?? '').trim();
    if (nombre.length < 2) throw invalido('medicamento_sin_nombre', 'Indique el nombre comercial de cada medicamento.');
    return {
      productoId: p?.id ?? null, nombreComercial: nombre,
      principioActivo: m.principioActivo ?? p?.principio_activo ?? null, presentacion: m.presentacion ?? p?.presentacion ?? null,
      dosis: m.dosis ?? null, via: m.via ?? p?.via ?? null, loteProducto: m.loteProducto ?? null, vencimiento: m.vencimiento ?? null,
      retiroCarneDias: m.retiroCarneDias ?? p?.retiro_carne_dias ?? 0, retiroLecheDias: m.retiroLecheDias ?? p?.retiro_leche_dias ?? 0,
      costoCentavos: m.costoCentavos ?? null,
      itemInventarioId: m.itemInventarioId ?? null, cantidadInventario: m.cantidadInventario ?? null,
    };
  });
  // Inventario: cada medicamento con ítem descuenta su cantidad una sola vez; el costo sale del promedio y no lo ve quien no tiene finanzas.
  const items = new Map<string, Record<string, any>>();
  for (const m of medsFinal) {
    if ((m.itemInventarioId == null) !== (m.cantidadInventario == null)) throw invalido('inventario_incompleto', `${m.nombreComercial}: indique el insumo del inventario y la cantidad usada.`);
    if (!m.itemInventarioId) continue;
    if (!(m.cantidadInventario! > 0)) throw invalido('cantidad_invalida', `${m.nombreComercial}: la cantidad usada debe ser mayor que cero.`);
    const it = items.get(m.itemInventarioId) ?? await itemDeFinca(tx, m.itemInventarioId, true);
    if (it.finca_id !== ctx.fincaId) throw noEncontrado('Insumo no encontrado.');
    if (!it.activo) throw conflicto('insumo_inactivo', `${it.nombre} está desactivado en el inventario.`);
    if (it.tipo === 'alimento') throw invalido('insumo_invalido', `${it.nombre} es un alimento: regístrelo en alimentación.`);
    items.set(it.id, it);
  }

  const zona = await zonaFinca(tx, ctx.fincaId);
  const dia = diaLocal(d.ocurridoEn, zona);
  if (d.fechaFinTratamiento && d.fechaFinTratamiento < dia) throw invalido('cronologia_invalida', 'El fin del tratamiento no puede ser anterior a la aplicación.');
  // Un producto vencido no bloquea (se registra lo que realmente ocurrió, §24) pero queda la advertencia.
  const advertencias = medsFinal.flatMap((m) => advertenciasMedicamento(m, dia).map(() => `${m.nombreComercial}: el producto estaba vencido al aplicarlo (${fechaDDMMAAAA(m.vencimiento!)}).`));
  const retiro = calcularRetiro(dia, medsFinal);
  const id = d.id ?? uuidv7();
  const registradoEn = d.registradoEn ?? new Date().toISOString();

  await tx.query(
    `INSERT INTO registro_sanitario (id, cuenta_id, finca_id, tipo, alcance, lote_id, protocolo_id, ocurrido_en, dia_aplicacion, registrado_en, autor_id,
       responsable, profesional, diagnostico, observaciones, fecha_fin_tratamiento, advertencias, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [id, ctx.cuentaId, ctx.fincaId, d.tipo, d.alcance, d.loteId ?? null, protocolo?.id ?? null, d.ocurridoEn, dia, registradoEn, usuarioId,
      d.responsable ?? null, d.profesional ?? null, d.diagnostico ?? null, d.observaciones ?? null, d.fechaFinTratamiento ?? null,
      JSON.stringify(advertencias), d.operationId ?? null]);
  for (const [i, m] of medsFinal.entries()) {
    const medId = uuidv7();
    const it = m.itemInventarioId ? items.get(m.itemInventarioId)! : null;
    const mov: Movimiento | null = it ? { tipo: 'consumo_sanidad', sentido: 'salida', cantidad: m.cantidadInventario!, ocurridoEn: d.ocurridoEn, registroMedicamentoId: medId } : null;
    const calc = it ? calcularMovimiento(it, mov!) : null;
    const costo = m.costoCentavos ?? calc?.costoCentavos ?? null;
    await tx.query(
      `INSERT INTO registro_medicamento (id, registro_id, orden, producto_id, nombre_comercial, principio_activo, presentacion, dosis, via, lote_producto, vencimiento,
         retiro_carne_dias, retiro_leche_dias, costo_centavos, item_inventario_id, cantidad_inventario) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [medId, id, i + 1, m.productoId, m.nombreComercial, m.principioActivo, m.presentacion, m.dosis, m.via, m.loteProducto, m.vencimiento,
        m.retiroCarneDias, m.retiroLecheDias, costo, m.itemInventarioId, m.cantidadInventario]);
    if (it) advertencias.push(...(await aplicarMovimiento(tx, ctx, usuarioId, it, mov!, calc!)).advertencias);
  }
  // Un evento por animal (§11): el historial individual muestra el registro grupal. Sin costos: el historial lo ven roles sin finanzas.
  const datosEvento = {
    registroId: id, tipoSanitario: d.tipo, alcance: d.alcance, loteCodigo, protocolo: protocolo?.nombre ?? null,
    medicamentos: medsFinal.map((m) => ({ nombre: m.nombreComercial, dosis: m.dosis, via: m.via })),
    diagnostico: d.diagnostico ?? null, profesional: d.profesional ?? null,
    retiroCarneHasta: retiro.carneHasta, retiroLecheHasta: retiro.lecheHasta, animalesEnRegistro: animalIds.length,
  };
  for (const a of animales) {
    const eventoId = uuidv7();
    await tx.query(
      `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
       VALUES ($1,$2,$3,$4,'sanidad',$5,$6,$7,$8,$9)`,
      [eventoId, ctx.cuentaId, ctx.fincaId, a.id, d.ocurridoEn, registradoEn, JSON.stringify(datosEvento), usuarioId, d.observaciones ?? null]);
    await tx.query('INSERT INTO registro_animal (registro_id, animal_id, evento_id, retiro_carne_hasta, retiro_leche_hasta) VALUES ($1,$2,$3,$4,$5)',
      [id, a.id, eventoId, retiro.carneHasta, retiro.lecheHasta]);
    if (d.enfermedad) await crearEnfermedad(tx, ctx, usuarioId, { animalId: a.id, nombre: d.enfermedad.nombre, estado: d.enfermedad.estado, detectadaEn: d.ocurridoEn, registroId: id });
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo: d.dispositivo, modulo: 'sanidad', accion: 'registrar', entidad: 'registro_sanitario', entidadId: id,
    nuevos: { tipo: d.tipo, alcance: d.alcance, loteId: d.loteId ?? null, animales: animalIds.length, medicamentos: medsFinal, retiro, enfermedad: d.enfermedad ?? null },
    operationId: d.operationId ?? null,
  });
  return { id, animales: animalIds.length, advertencias, retiroCarneHasta: retiro.carneHasta, retiroLecheHasta: retiro.lecheHasta };
}

export async function crearEnfermedad(tx: Tx, ctx: ContextoFinca, usuarioId: string,
  p: { animalId: string; nombre: string; estado: 'sospechada' | 'confirmada'; detectadaEn: string; registroId?: string | null; observaciones?: string | null }) {
  const id = uuidv7();
  await tx.query(
    `INSERT INTO enfermedad_animal (id, cuenta_id, finca_id, animal_id, nombre, estado, detectada_en, confirmada_en, registro_id, observaciones, autor_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, ctx.cuentaId, ctx.fincaId, p.animalId, p.nombre, p.estado, p.detectadaEn, p.estado === 'confirmada' ? p.detectadaEn : null, p.registroId ?? null, p.observaciones ?? null, usuarioId]);
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'enfermedad',$5,$6,$7,$8,$9)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, p.animalId, p.detectadaEn, new Date().toISOString(), JSON.stringify({ enfermedadId: id, nombre: p.nombre, estado: p.estado }), usuarioId, p.observaciones ?? null]);
  return id;
}

export interface Restriccion { tipo: 'enfermedad_activa' | 'tratamiento_pendiente' | 'retiro_carne' | 'retiro_leche' | 'cuarentena'; mensaje: string; hasta: string | null; referenciaId: string }

/**
 * Restricciones sanitarias vigentes de un animal (§11.1). Las consultará la confirmación de ventas (Fase 3).
 * Solo se consideran registros no anulados.
 */
export async function restriccionesAnimal(db: Consultor, animalId: string): Promise<{ hoy: string; restricciones: Restriccion[] }> {
  const a = (await db.query('SELECT a.finca_id, f.zona_horaria FROM animal a JOIN finca f ON f.id = a.finca_id WHERE a.id = $1', [animalId])).rows[0];
  if (!a) throw noEncontrado('Animal no encontrado.');
  const hoy = diaLocal(new Date(), a.zona_horaria);
  const r: Restriccion[] = [];
  for (const e of (await db.query("SELECT id, nombre, estado FROM enfermedad_animal WHERE animal_id = $1 AND estado IN ('sospechada', 'confirmada') ORDER BY detectada_en", [animalId])).rows) {
    r.push({ tipo: 'enfermedad_activa', mensaje: `Enfermedad ${e.estado}: ${e.nombre}.`, hasta: null, referenciaId: e.id });
  }
  const regs = (await db.query(
    `SELECT rs.id, rs.tipo, rs.fecha_fin_tratamiento, rs.finalizado_en, ra.retiro_carne_hasta, ra.retiro_leche_hasta
       FROM registro_animal ra JOIN registro_sanitario rs ON rs.id = ra.registro_id
      WHERE ra.animal_id = $1 AND rs.estado = 'vigente' ORDER BY rs.ocurrido_en`, [animalId])).rows;
  const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
  // Retiros: rige el que termina más tarde (una sola restricción por tipo, con el registro que la origina).
  const retiro: Record<'retiro_carne' | 'retiro_leche', { hasta: string; id: string } | null> = { retiro_carne: null, retiro_leche: null };
  for (const x of regs) {
    const fin = d(x.fecha_fin_tratamiento);
    if (fin && !x.finalizado_en && fin >= hoy) r.push({ tipo: 'tratamiento_pendiente', mensaje: `Tratamiento en curso hasta el ${fechaDDMMAAAA(fin)}.`, hasta: fin, referenciaId: x.id });
    for (const [k, v] of [['retiro_carne', d(x.retiro_carne_hasta)], ['retiro_leche', d(x.retiro_leche_hasta)]] as const) {
      if (retiroVigente(v, hoy) && (!retiro[k] || v! > retiro[k]!.hasta)) retiro[k] = { hasta: v!, id: x.id };
    }
  }
  if (retiro.retiro_carne) r.push({ tipo: 'retiro_carne', mensaje: `Retiro de carne vigente hasta el ${fechaDDMMAAAA(retiro.retiro_carne.hasta)}.`, hasta: retiro.retiro_carne.hasta, referenciaId: retiro.retiro_carne.id });
  if (retiro.retiro_leche) r.push({ tipo: 'retiro_leche', mensaje: `Retiro de leche vigente hasta el ${fechaDDMMAAAA(retiro.retiro_leche.hasta)}.`, hasta: retiro.retiro_leche.hasta, referenciaId: retiro.retiro_leche.id });
  for (const c of (await db.query("SELECT id, motivo FROM cuarentena WHERE animal_id = $1 AND estado = 'activa'", [animalId])).rows) {
    r.push({ tipo: 'cuarentena', mensaje: `En cuarentena: ${c.motivo}.`, hasta: null, referenciaId: c.id });
  }
  return { hoy, restricciones: r };
}

/** Al anular un registro sanitario, el inventario descontado por sus medicamentos vuelve a la existencia. */
export async function revertirInventarioSanitario(tx: Tx, ctx: ContextoFinca, usuarioId: string, registroId: string, motivo: string) {
  const ids = (await tx.query('SELECT id FROM registro_medicamento WHERE registro_id = $1 AND item_inventario_id IS NOT NULL', [registroId])).rows.map((r) => r.id as string);
  if (ids.length) await revertirMovimientosDe(tx, ctx, usuarioId, { registroMedicamentoIds: ids }, `Anulación de registro sanitario: ${motivo}`);
}
