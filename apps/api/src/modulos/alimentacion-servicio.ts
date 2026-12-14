/** Reglas de alimentación y suplementación (§12) compartidas entre rutas directas y sincronización offline. */
import {
  ROLES_DIRECCION, compararPlanReal, diaLocal, gdpPromedioPeriodo, planPorAnimalDia, puede, redondear, repartirCantidad, uuidv7,
  type Frecuencia,
} from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { aplicarMovimiento, calcularMovimiento, itemDeAlimento, revertirMovimientosDe, type Movimiento } from './inventario-servicio';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { exigirApto } from './animales-servicio';
import { animalesDeLote, loteEnFinca, zonaFinca } from './potreros-servicio';
import { pesajesDe } from './ceba-servicio';

const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);

export interface Alcance { alcance: 'individual' | 'lote' | 'seleccion'; animalIds?: string[] | null; loteId?: string | null }

/** Animales afectados: el lote completo (composición actual) o la selección indicada; todos activos y con IDE. */
export async function resolverAnimales(tx: Tx, ctx: ContextoFinca, a: Alcance) {
  let loteCodigo: string | null = null;
  let ids = [...new Set(a.animalIds ?? [])];
  if (a.loteId) {
    const lote = await loteEnFinca(tx, a.loteId);
    if (lote.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
    loteCodigo = lote.codigo;
    if (a.alcance === 'lote') {
      if (lote.estado !== 'activo') throw conflicto('lote_cerrado', `El lote ${lote.codigo} está cerrado.`);
      ids = await animalesDeLote(tx, lote.id);
      if (!ids.length) throw invalido('lote_vacio', `El lote ${lote.codigo} no tiene animales.`);
    }
  } else if (a.alcance === 'lote') throw invalido('alcance_invalido', 'Indique el lote.');
  if (a.alcance === 'individual' && ids.length !== 1) throw invalido('alcance_invalido', 'Un registro individual corresponde a un solo animal.');
  if (!ids.length) throw invalido('sin_animales', 'Seleccione al menos un animal.');
  if (ids.length > 2000) throw invalido('demasiados_animales', 'Máximo 2.000 animales por registro.');
  const animales = (await tx.query('SELECT id, ide, estado, finca_id FROM animal WHERE id = ANY($1::uuid[]) ORDER BY ide', [ids])).rows;
  if (animales.length !== ids.length || animales.some((x) => x.finca_id !== ctx.fincaId)) throw noEncontrado('Animal no encontrado en esta finca.');
  for (const x of animales) {
    try { exigirApto(x); } catch (e) { throw conflicto((e as { codigo: string }).codigo, `${x.ide ?? 'Animal sin IDE'}: ${(e as Error).message}`); }
  }
  return { animales: animales as { id: string; ide: string }[], loteCodigo };
}

async function alimentoDeCuenta(db: Consultor, ctx: ContextoFinca, alimentoId: string) {
  const a = (await db.query('SELECT * FROM alimento WHERE id = $1', [alimentoId])).rows[0];
  if (!a || a.cuenta_id !== ctx.cuentaId) throw noEncontrado('Alimento no encontrado.');
  return a;
}

export async function protocoloDeFinca(db: Consultor, protocoloId: string) {
  const p = (await db.query('SELECT * FROM protocolo_alimentario WHERE id = $1', [protocoloId])).rows[0];
  if (!p) throw noEncontrado('Protocolo no encontrado.');
  return p;
}

export interface DatosConsumo extends Alcance {
  id?: string;
  alimentoId: string;
  protocoloId?: string | null;
  cantidadTotal?: number | null;
  cantidadPorAnimal?: number | null;
  ocurridoEn: string;
  registradoEn?: string;
  observaciones?: string | null;
  operationId?: string | null;
  dispositivo?: string | null;
}

export async function registrarConsumo(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosConsumo) {
  exigirEscritura(ctx, 'alimentacion');
  if (Date.parse(d.ocurridoEn) > Date.now() + 60_000) throw invalido('fecha_futura', 'La fecha no puede estar en el futuro.');
  const al = await alimentoDeCuenta(tx, ctx, d.alimentoId);
  if (!al.activo) throw conflicto('alimento_inactivo', `${al.nombre} está desactivado en el catálogo.`);
  const { animales, loteCodigo } = await resolverAnimales(tx, ctx, d);
  const n = animales.length;
  if ((d.cantidadTotal == null) === (d.cantidadPorAnimal == null)) throw invalido('cantidad_invalida', 'Indique la cantidad total o la cantidad por animal (una de las dos).');
  const total = redondear(d.cantidadTotal ?? d.cantidadPorAnimal! * n, 3);
  if (!(total > 0)) throw invalido('cantidad_invalida', 'La cantidad debe ser mayor que cero.');
  const advertencias: string[] = [];
  let protocolo: Record<string, any> | null = null;
  if (d.protocoloId) {
    const pr = await protocoloDeFinca(tx, d.protocoloId);
    protocolo = pr;
    if (pr.finca_id !== ctx.fincaId) throw noEncontrado('Protocolo no encontrado.');
    const item = (await tx.query('SELECT * FROM protocolo_alimentario_item WHERE protocolo_id = $1 AND alimento_id = $2', [pr.id, al.id])).rows[0];
    if (!item) advertencias.push(`${al.nombre} no forma parte del protocolo ${pr.nombre}.`);
    else {
      const plan = planPorAnimalDia({ alimentoId: al.id, cantidad: Number(item.cantidad), frecuencia: item.frecuencia as Frecuencia });
      if (plan !== null && total / n > plan * 1.5) advertencias.push(`La cantidad por animal (${redondear(total / n, 2)} ${al.unidad}) supera en más del 50 % lo planificado para un día (${redondear(plan, 2)} ${al.unidad}).`);
    }
  }
  const zona = await zonaFinca(tx, ctx.fincaId);
  const diaConsumo = diaLocal(d.ocurridoEn, zona);
  const id = d.id ?? uuidv7();
  // Si la finca lleva inventario de este alimento, el consumo lo descuenta y se valora al costo promedio (§14, D-068);
  // si no, se usa el costo de referencia del catálogo (D-059).
  const item = await itemDeAlimento(tx, ctx.fincaId, al.id);
  const movInv: Movimiento = { tipo: 'consumo_alimentacion', sentido: 'salida', cantidad: total, ocurridoEn: d.ocurridoEn, registroAlimentacionId: id, operationId: null };
  const calcInv = item ? calcularMovimiento(item, movInv) : null;
  const costo = calcInv && calcInv.costoCentavos !== null ? calcInv.costoCentavos
    : al.costo_unitario_centavos !== null ? Math.round(total * Number(al.costo_unitario_centavos)) : null;
  await tx.query(
    `INSERT INTO registro_alimentacion (id, cuenta_id, finca_id, alcance, lote_id, alimento_id, protocolo_id, cantidad_total, unidad, animales, costo_centavos,
       ocurrido_en, dia, registrado_en, observaciones, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [id, ctx.cuentaId, ctx.fincaId, d.alcance, d.loteId ?? null, al.id, protocolo?.id ?? null, total, al.unidad, n, costo,
      d.ocurridoEn, diaConsumo, d.registradoEn ?? new Date().toISOString(), d.observaciones ?? null, usuarioId, d.operationId ?? null]);
  if (item) advertencias.push(...(await aplicarMovimiento(tx, ctx, usuarioId, item, movInv, calcInv!)).advertencias);
  const partes = repartirCantidad(total, n);
  const costos = costo === null ? null : repartirCantidad(costo, n).map((x) => Math.round(x));
  for (const [i, a] of animales.entries()) {
    await tx.query('INSERT INTO registro_alimentacion_animal (registro_id, animal_id, cantidad, costo_centavos) VALUES ($1,$2,$3,$4)', [id, a.id, partes[i], costos ? costos[i] : null]);
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo: d.dispositivo, modulo: 'alimentacion', accion: 'registrar_consumo', entidad: 'registro_alimentacion', entidadId: id,
    nuevos: { alimento: al.nombre, alcance: d.alcance, lote: loteCodigo, animales: n, cantidadTotal: total, unidad: al.unidad, protocolo: protocolo?.nombre ?? null, dia: diaConsumo }, operationId: d.operationId,
  });
  return { id, animales: n, cantidadTotal: total, unidad: al.unidad as string, advertencias };
}

export async function anularConsumo(tx: Tx, ctx: ContextoFinca, usuarioId: string, r: Record<string, any>, motivo: string) {
  exigirEscritura(ctx, 'alimentacion');
  const direccion = ctx.esTitular || ctx.roles.some((x) => ROLES_DIRECCION.includes(x));
  if (r.autor_id !== usuarioId && !direccion) throw prohibido('Solo quien hizo el registro o la dirección de la finca pueden anularlo.');
  if (r.estado === 'anulado') throw conflicto('ya_anulado', 'El registro ya está anulado.');
  await tx.query(`UPDATE registro_alimentacion SET estado = 'anulado', anulacion_motivo = $2, anulado_por = $3, anulado_en = now() WHERE id = $1`, [r.id, motivo, usuarioId]);
  await revertirMovimientosDe(tx, ctx, usuarioId, { registroAlimentacionId: r.id }, `Anulación de consumo: ${motivo}`);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'anular_consumo', entidad: 'registro_alimentacion', entidadId: r.id, anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulado' }, motivo });
}

export interface DatosAsignacion extends Alcance { protocoloId: string; desde: string; motivo: string }

/** Asigna un protocolo: cierra la asignación vigente de cada animal y abre la nueva, con motivo y responsable (§12). */
export async function asignarProtocolo(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosAsignacion) {
  exigirEscritura(ctx, 'protocolos');
  const p = await protocoloDeFinca(tx, d.protocoloId);
  if (p.finca_id !== ctx.fincaId) throw noEncontrado('Protocolo no encontrado.');
  if (!p.activo) throw conflicto('protocolo_archivado', 'El protocolo está archivado.');
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (d.desde > hoy) throw invalido('fecha_futura', 'La fecha de inicio no puede estar en el futuro.');
  const { animales } = await resolverAnimales(tx, ctx, d);
  const omitidos: { ide: string; motivo: string }[] = [];
  let asignados = 0;
  for (const a of animales) {
    const actual = (await tx.query(
      `SELECT s.*, p.nombre FROM asignacion_alimentaria s JOIN protocolo_alimentario p ON p.id = s.protocolo_id WHERE s.animal_id = $1 AND s.hasta IS NULL FOR UPDATE OF s`, [a.id])).rows[0];
    if (actual?.protocolo_id === p.id) { omitidos.push({ ide: a.ide, motivo: 'Ya tiene este protocolo.' }); continue; }
    if (actual && d.desde <= dia(actual.desde)!) {
      throw conflicto('cronologia_invalida', `${a.ide}: el cambio debe ser posterior al inicio del protocolo actual (${dia(actual.desde)}).`);
    }
    if (actual) await tx.query('UPDATE asignacion_alimentaria SET hasta = $2, cerrada_por = $3 WHERE id = $1', [actual.id, d.desde, usuarioId]);
    const id = uuidv7();
    await tx.query(
      `INSERT INTO asignacion_alimentaria (id, cuenta_id, finca_id, animal_id, protocolo_id, desde, motivo, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ctx.cuentaId, ctx.fincaId, a.id, p.id, d.desde, d.motivo, usuarioId]);
    await tx.query(
      `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
       VALUES ($1,$2,$3,$4,'alimentacion',$5,now(),$6,$7,$8)`,
      [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, `${d.desde}T12:00:00Z`,
        JSON.stringify({ accion: 'cambio_protocolo', anterior: actual ? { id: actual.protocolo_id, nombre: actual.nombre } : null, nuevo: { id: p.id, nombre: p.nombre }, desde: d.desde }), usuarioId, d.motivo]);
    asignados++;
  }
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'asignar_protocolo', entidad: 'protocolo_alimentario', entidadId: p.id, nuevos: { alcance: d.alcance, loteId: d.loteId ?? null, asignados, omitidos: omitidos.length, desde: d.desde }, motivo: d.motivo });
  return { asignados, omitidos };
}

export async function finalizarAsignacion(tx: Tx, ctx: ContextoFinca, usuarioId: string, animalId: string, fecha: string, motivo: string) {
  exigirEscritura(ctx, 'protocolos');
  const actual = (await tx.query(
    `SELECT s.*, p.nombre FROM asignacion_alimentaria s JOIN protocolo_alimentario p ON p.id = s.protocolo_id WHERE s.animal_id = $1 AND s.hasta IS NULL FOR UPDATE OF s`, [animalId])).rows[0];
  if (!actual || actual.finca_id !== ctx.fincaId) throw conflicto('sin_protocolo', 'El animal no tiene un protocolo alimentario vigente.');
  if (fecha <= dia(actual.desde)!) throw invalido('cronologia_invalida', 'La fecha debe ser posterior al inicio del protocolo.');
  await tx.query('UPDATE asignacion_alimentaria SET hasta = $2, cerrada_por = $3 WHERE id = $1', [actual.id, fecha, usuarioId]);
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'alimentacion',$5,now(),$6,$7,$8)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, animalId, `${fecha}T12:00:00Z`, JSON.stringify({ accion: 'fin_protocolo', anterior: { id: actual.protocolo_id, nombre: actual.nombre }, nuevo: null, desde: fecha }), usuarioId, motivo]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'finalizar_protocolo', entidad: 'asignacion_alimentaria', entidadId: actual.id, nuevos: { hasta: fecha }, motivo });
}

/** Protocolos de la finca con su comparación planificado frente a real y la GDP del período. */
export async function protocolosConComparacion(db: Consultor, ctx: ContextoFinca, desde: string, hasta: string, incluirArchivados: boolean) {
  exigir(ctx, 'alimentacion', 'leer');
  const finanzas = puede(ctx.permisos, 'finanzas', 'leer');
  const protos = (await db.query(`SELECT * FROM protocolo_alimentario WHERE finca_id = $1 AND ($2 OR activo) ORDER BY activo DESC, lower(nombre)`, [ctx.fincaId, incluirArchivados])).rows;
  const ids = protos.map((p) => p.id);
  const items = ids.length ? (await db.query(
    `SELECT i.*, a.nombre AS alimento, a.unidad, a.tipo FROM protocolo_alimentario_item i JOIN alimento a ON a.id = i.alimento_id WHERE i.protocolo_id = ANY($1::uuid[]) ORDER BY i.numero`, [ids])).rows : [];
  const asig = ids.length ? (await db.query(
    `SELECT s.protocolo_id, s.animal_id, s.desde, s.hasta, s.motivo, a.ide FROM asignacion_alimentaria s JOIN animal a ON a.id = s.animal_id
      WHERE s.protocolo_id = ANY($1::uuid[]) AND s.desde <= $3 AND (s.hasta IS NULL OR s.hasta > $2)`, [ids, desde, hasta])).rows : [];
  const animalIds = [...new Set(asig.map((x) => x.animal_id as string))];
  const consumos = animalIds.length ? (await db.query(
    `SELECT r.alimento_id, ra.animal_id, r.dia, ra.cantidad, ra.costo_centavos FROM registro_alimentacion_animal ra JOIN registro_alimentacion r ON r.id = ra.registro_id
      WHERE ra.animal_id = ANY($1::uuid[]) AND r.estado = 'vigente' AND r.dia BETWEEN $2 AND $3`, [animalIds, desde, hasta])).rows : [];
  const pesajes = await pesajesDe(db, animalIds);
  return protos.map((p) => {
    const its = items.filter((i) => i.protocolo_id === p.id);
    const as = asig.filter((x) => x.protocolo_id === p.id).map((x) => ({ animalId: x.animal_id as string, desde: dia(x.desde)!, hasta: dia(x.hasta) }));
    const cmp = compararPlanReal({
      items: its.map((i) => ({ alimentoId: i.alimento_id, cantidad: Number(i.cantidad), frecuencia: i.frecuencia as Frecuencia })),
      asignaciones: as,
      consumos: consumos.map((c) => ({ alimentoId: c.alimento_id, animalId: c.animal_id, fecha: dia(c.dia)!, cantidad: Number(c.cantidad), costoCentavos: c.costo_centavos === null ? null : Number(c.costo_centavos) })),
      desde, hasta,
    });
    const deEste = new Map([...new Set(as.map((x) => x.animalId))].map((id) => [id, pesajes.get(id) ?? []]));
    const vigentes = asig.filter((x) => x.protocolo_id === p.id && !x.hasta);
    return {
      id: p.id as string, nombre: p.nombre as string, sistema: p.sistema as string | null, categorias: (p.categorias ?? []) as string[],
      pesoMinKg: p.peso_min_kg === null ? null : Number(p.peso_min_kg), pesoMaxKg: p.peso_max_kg === null ? null : Number(p.peso_max_kg),
      objetivo: p.objetivo as string | null, duracionDias: p.duracion_dias as number | null, condicionesCambio: p.condiciones_cambio as string | null,
      observaciones: p.observaciones as string | null, activo: p.activo as boolean, creadoEn: (p.creado_en as Date).toISOString(),
      items: its.map((i) => ({ numero: i.numero as number, alimentoId: i.alimento_id as string, alimento: i.alimento as string, unidad: i.unidad as string, cantidad: Number(i.cantidad), frecuencia: i.frecuencia as string, metodo: i.metodo as string, observaciones: i.observaciones as string | null })),
      animalesVigentes: vigentes.map((x) => ({ id: x.animal_id as string, ide: x.ide as string | null })),
      comparacion: {
        desde, hasta, diasAnimal: cmp.diasAnimal,
        filas: cmp.filas.map((f) => ({ ...f, costoRealCentavos: finanzas ? f.costoRealCentavos : null })),
        gdp: gdpPromedioPeriodo(deEste, desde, hasta),
      },
    };
  });
}
