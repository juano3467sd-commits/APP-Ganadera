/**
 * Reglas de potreros y lotes (§7). Se usan desde las rutas directas y, en el módulo de movimientos,
 * desde la ejecución de movimientos aprobados: así la ubicación oficial cambia por un solo camino.
 */
import {
  calcularCarga, diaLocal, evaluarCapacidad, fechaDDMMAAAA, formatoNumero, sugerirRotacion, uuidv7, type EvaluacionCapacidad, type MetodoCapacidad,
} from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import type { ContextoFinca } from '../comun/acceso';
import { exigirApto } from './animales-servicio';

export const fechaISO = (v: Date | null) => (v ? v.toISOString() : null);
/** Día local en la zona horaria de la finca (instantes) o la fecha tal cual (columnas DATE). */
const dia = (v: Date | string, zona?: string) => diaLocal(v, zona);
export async function zonaFinca(db: Consultor, fincaId: string): Promise<string> {
  return (await db.query<{ zona_horaria: string }>('SELECT zona_horaria FROM finca WHERE id = $1', [fincaId])).rows[0]?.zona_horaria ?? 'America/Bogota';
}

export async function kgPorUgg(db: Consultor, cuentaId: string): Promise<number> {
  const r = await db.query<{ kg_por_ugg: number }>('SELECT kg_por_ugg FROM configuracion_cuenta WHERE cuenta_id = $1', [cuentaId]);
  return r.rows[0]?.kg_por_ugg ?? 450;
}

export function exigirFechaValida(ocurridoEn: string) {
  if (Date.parse(ocurridoEn) > Date.now() + 5 * 60_000) throw invalido('fecha_futura', 'La fecha no puede estar en el futuro.');
}

export async function loteEnFinca(db: Consultor, loteId: string, bloquear = false) {
  const r = await db.query(`SELECT * FROM lote WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [loteId]);
  if (!r.rows[0]) throw noEncontrado('Lote no encontrado.');
  return r.rows[0];
}
export async function potreroEnFinca(db: Consultor, potreroId: string, bloquear = false) {
  const r = await db.query(`SELECT * FROM potrero WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [potreroId]);
  if (!r.rows[0]) throw noEncontrado('Potrero no encontrado.');
  return r.rows[0];
}

function exigirLoteActivo(lote: { estado: string; codigo: string }) {
  if (lote.estado !== 'activo') throw conflicto('lote_cerrado', `El lote ${lote.codigo} está cerrado.`);
}

/** Último peso vigente de cada animal (null si no tiene pesajes). */
export async function ultimosPesos(db: Consultor, animalIds: string[]): Promise<Map<string, number>> {
  if (!animalIds.length) return new Map();
  const { rows } = await db.query<{ animal_id: string; kg: string }>(
    `SELECT DISTINCT ON (p.animal_id) p.animal_id, p.kg FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id
      WHERE p.animal_id = ANY($1::uuid[]) ORDER BY p.animal_id, e.ocurrido_en DESC, e.registrado_en DESC`, [animalIds]);
  return new Map(rows.map((r) => [r.animal_id, Number(r.kg)]));
}

export async function animalesDeLote(db: Consultor, loteId: string): Promise<string[]> {
  const { rows } = await db.query<{ animal_id: string }>(
    'SELECT animal_id FROM pertenencia_lote WHERE lote_id = $1 AND hasta IS NULL ORDER BY animal_id', [loteId]);
  return rows.map((r) => r.animal_id);
}

export async function cargaDeLote(db: Consultor, loteId: string, kgUgg: number) {
  const ids = await animalesDeLote(db, loteId);
  const pesos = await ultimosPesos(db, ids);
  return calcularCarga({ animales: ids.length, pesos: ids.map((id) => pesos.get(id) ?? null) }, kgUgg);
}

async function eventoUbicacion(tx: Tx, ctx: ContextoFinca, usuarioId: string, animalId: string, ocurridoEn: string, datos: Record<string, unknown>, motivo?: string | null) {
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
     VALUES ($1,$2,$3,$4,'ubicacion',$5,$6,$7,$8,$9)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, animalId, ocurridoEn, new Date().toISOString(), JSON.stringify(datos), usuarioId, motivo ?? null]);
}

async function ocupacionVigenteDeLote(db: Consultor, loteId: string) {
  const r = await db.query(
    `SELECT o.*, p.codigo AS potrero_codigo, p.nombre AS potrero_nombre FROM ocupacion_potrero o JOIN potrero p ON p.id = o.potrero_id
      WHERE o.lote_id = $1 AND o.salida IS NULL`, [loteId]);
  return r.rows[0] ?? null;
}

/**
 * Agrega animales a un lote. Si el animal está en otro lote, se trata de un traslado: se cierra la pertenencia anterior.
 * Cada animal recibe un evento de ubicación en su historial.
 */
export async function ubicarEnLote(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { loteId: string; animalIds: string[]; ocurridoEn: string; motivo?: string | null; origen?: string }) {
  exigirFechaValida(p.ocurridoEn);
  const ids = [...new Set(p.animalIds)].sort();
  if (!ids.length) throw invalido('sin_animales', 'Seleccione al menos un animal.');
  const lote = await loteEnFinca(tx, p.loteId, true);
  if (lote.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
  exigirLoteActivo(lote);
  const ocupacion = await ocupacionVigenteDeLote(tx, lote.id);
  // Bloqueo en orden de id para evitar interbloqueos entre operaciones concurrentes.
  const animales = (await tx.query('SELECT * FROM animal WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])).rows;
  if (animales.length !== ids.length) throw noEncontrado('Algún animal no existe.');
  const vigentes = new Map((await tx.query(
    `SELECT pl.*, l.codigo AS lote_codigo FROM pertenencia_lote pl JOIN lote l ON l.id = pl.lote_id
      WHERE pl.animal_id = ANY($1::uuid[]) AND pl.hasta IS NULL`, [ids])).rows.map((r) => [r.animal_id, r]));
  for (const a of animales) {
    if (a.finca_id !== ctx.fincaId) throw invalido('animal_otra_finca', `El animal ${a.ide ?? a.idv ?? a.id} no está en esta finca.`);
    try { exigirApto(a); } catch (e) { (e as Error).message = `${a.ide ?? a.idv ?? 'Animal sin IDE'}: ${(e as Error).message}`; throw e; }
    const v = vigentes.get(a.id);
    if (v && v.lote_id === lote.id) throw conflicto('ya_en_lote', `El animal ${a.ide} ya está en el lote ${lote.codigo}.`);
    if (v && Date.parse(p.ocurridoEn) < v.desde.getTime()) {
      throw invalido('cronologia_invalida', `El animal ${a.ide} entró al lote ${v.lote_codigo} el ${fechaDDMMAAAA(dia(v.desde))}: la nueva fecha no puede ser anterior.`);
    }
    if (dia(p.ocurridoEn) < a.fecha_ingreso.toISOString().slice(0, 10)) throw invalido('cronologia_invalida', `La fecha es anterior al ingreso del animal ${a.ide}.`);
  }
  for (const a of animales) {
    const v = vigentes.get(a.id);
    if (v) {
      await tx.query('UPDATE pertenencia_lote SET hasta = $2, motivo_salida = $3, cerrado_por = $4 WHERE id = $1',
        [v.id, p.ocurridoEn, `traslado a ${lote.codigo}`, usuarioId]);
    }
    await tx.query(
      `INSERT INTO pertenencia_lote (id, cuenta_id, finca_id, animal_id, lote_id, desde, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, lote.id, p.ocurridoEn, usuarioId]);
    await eventoUbicacion(tx, ctx, usuarioId, a.id, p.ocurridoEn, {
      accion: 'ingreso_lote', origen: p.origen ?? 'manual', loteId: lote.id, loteCodigo: lote.codigo,
      loteAnteriorId: v?.lote_id ?? null, loteAnteriorCodigo: v?.lote_codigo ?? null,
      potreroId: ocupacion?.potrero_id ?? null, potreroCodigo: ocupacion?.potrero_codigo ?? null,
    }, p.motivo);
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'agregar_animales_lote', entidad: 'lote', entidadId: lote.id,
    nuevos: { animalIds: ids, ocurridoEn: p.ocurridoEn, origen: p.origen ?? 'manual' }, motivo: p.motivo,
  });
  return { loteId: lote.id, animales: ids.length };
}

/** Cierra la pertenencia vigente (retiro del lote, muerte, descarte, venta…). No falla si el animal no tiene lote. */
export async function cerrarPertenencia(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { animalId: string; ocurridoEn: string; motivo: string; evento?: boolean }) {
  const v = (await tx.query(
    `SELECT pl.*, l.codigo AS lote_codigo FROM pertenencia_lote pl JOIN lote l ON l.id = pl.lote_id WHERE pl.animal_id = $1 AND pl.hasta IS NULL FOR UPDATE OF pl`,
    [p.animalId])).rows[0];
  if (!v) return null;
  const hasta = Date.parse(p.ocurridoEn) < v.desde.getTime() ? v.desde.toISOString() : p.ocurridoEn;
  await tx.query('UPDATE pertenencia_lote SET hasta = $2, motivo_salida = $3, cerrado_por = $4 WHERE id = $1', [v.id, hasta, p.motivo, usuarioId]);
  if (p.evento !== false) {
    await eventoUbicacion(tx, ctx, usuarioId, p.animalId, hasta, { accion: 'salida_lote', loteId: v.lote_id, loteCodigo: v.lote_codigo }, p.motivo);
  }
  return v.lote_id as string;
}

export async function retirarDeLote(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { loteId: string; animalIds: string[]; ocurridoEn: string; motivo: string }) {
  exigirFechaValida(p.ocurridoEn);
  const lote = await loteEnFinca(tx, p.loteId, true);
  if (lote.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
  exigirLoteActivo(lote);
  const ids = [...new Set(p.animalIds)].sort();
  const vig = (await tx.query('SELECT animal_id, desde FROM pertenencia_lote WHERE lote_id = $1 AND hasta IS NULL AND animal_id = ANY($2::uuid[]) FOR UPDATE',
    [lote.id, ids])).rows;
  if (vig.length !== ids.length) throw invalido('animal_fuera_de_lote', 'Algún animal seleccionado no pertenece a este lote.');
  for (const v of vig) {
    if (Date.parse(p.ocurridoEn) < v.desde.getTime()) throw invalido('cronologia_invalida', 'La fecha de retiro es anterior a la entrada al lote.');
  }
  for (const id of ids) await cerrarPertenencia(tx, ctx, usuarioId, { animalId: id, ocurridoEn: p.ocurridoEn, motivo: p.motivo });
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'retirar_animales_lote', entidad: 'lote', entidadId: lote.id, nuevos: { animalIds: ids, ocurridoEn: p.ocurridoEn }, motivo: p.motivo });
  return { loteId: lote.id, animales: ids.length };
}

export async function crearLote(tx: Tx, ctx: ContextoFinca, usuarioId: string, b: { id?: string; codigo: string; nombre: string; sistema: string; observaciones?: string | null }) {
  const dup = await tx.query("SELECT 1 FROM lote WHERE finca_id = $1 AND upper(codigo) = upper($2) AND estado = 'activo'", [ctx.fincaId, b.codigo]);
  if (dup.rowCount) throw conflicto('codigo_duplicado', `Ya existe un lote activo con el código ${b.codigo}.`);
  const id = b.id ?? uuidv7();
  const { rows } = await tx.query(
    `INSERT INTO lote (id, cuenta_id, finca_id, codigo, nombre, sistema, observaciones, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [id, ctx.cuentaId, ctx.fincaId, b.codigo.trim(), b.nombre.trim(), b.sistema, b.observaciones ?? null, usuarioId]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'crear_lote', entidad: 'lote', entidadId: id, nuevos: rows[0] });
  return rows[0];
}

/** Saca el lote del potrero en que está (el potrero inicia descanso). Emite eventos por animal. */
export async function sacarDePotrero(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { loteId: string; ocurridoEn: string; motivo?: string | null; eventos?: boolean }) {
  const o = await ocupacionVigenteDeLote(tx, p.loteId);
  if (!o) return null;
  if (Date.parse(p.ocurridoEn) < o.entrada.getTime()) throw invalido('cronologia_invalida', `El lote entró al potrero ${o.potrero_codigo} el ${fechaDDMMAAAA(dia(o.entrada))}: la salida no puede ser anterior.`);
  await tx.query('UPDATE ocupacion_potrero SET salida = $2, cerrado_por = $3 WHERE id = $1', [o.id, p.ocurridoEn, usuarioId]);
  if (p.eventos !== false) {
    for (const id of await animalesDeLote(tx, p.loteId)) {
      await eventoUbicacion(tx, ctx, usuarioId, id, p.ocurridoEn, { accion: 'salida_potrero', potreroId: o.potrero_id, potreroCodigo: o.potrero_codigo, loteId: p.loteId }, p.motivo);
    }
  }
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'salida_potrero', entidad: 'ocupacion_potrero', entidadId: o.id, nuevos: { loteId: p.loteId, potreroId: o.potrero_id, salida: p.ocurridoEn }, motivo: p.motivo });
  return o.potrero_id as string;
}

/**
 * Asigna un lote a un potrero. Valida estado del potrero, ocupación y capacidad.
 * Exceder la capacidad o usar un potrero en mantenimiento/descanso requiere confirmación explícita (advertencia, no bloqueo).
 */
export async function asignarPotrero(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { loteId: string; potreroId: string; ocurridoEn: string; confirmarAdvertencias?: boolean; motivo?: string | null }) {
  exigirFechaValida(p.ocurridoEn);
  const lote = await loteEnFinca(tx, p.loteId, true);
  const potrero = await potreroEnFinca(tx, p.potreroId, true);
  if (lote.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
  if (potrero.finca_id !== ctx.fincaId) throw noEncontrado('Potrero no encontrado.');
  exigirLoteActivo(lote);
  if (potrero.estado === 'inactivo') throw conflicto('potrero_inactivo', `El potrero ${potrero.codigo} está inactivo.`);
  const ocupante = (await tx.query(
    `SELECT o.lote_id, l.codigo FROM ocupacion_potrero o JOIN lote l ON l.id = o.lote_id WHERE o.potrero_id = $1 AND o.salida IS NULL`, [potrero.id])).rows[0];
  if (ocupante?.lote_id === lote.id) throw conflicto('ya_en_potrero', `El lote ya está en el potrero ${potrero.codigo}.`);
  if (ocupante) throw conflicto('potrero_ocupado', `El potrero ${potrero.codigo} está ocupado por el lote ${ocupante.codigo}. Primero saque ese lote.`);

  const kgUgg = await kgPorUgg(tx, ctx.cuentaId);
  const carga = await cargaDeLote(tx, lote.id, kgUgg);
  const advertencias: string[] = [];
  const cap = evaluarCapacidad({ metodo: potrero.metodo_capacidad, valor: num(potrero.capacidad_valor), areaHa: num(potrero.area_ha) }, carga);
  let capacidad: EvaluacionCapacidad | null = null;
  if (cap.ok) {
    capacidad = cap.valor;
    if (cap.valor.excede) advertencias.push(`El lote supera la capacidad del potrero (${formatoNumero(cap.valor.actual ?? 0)} de ${formatoNumero(cap.valor.maximo)} ${cap.valor.unidad === 'ugg' ? 'UGG' : 'animales'}).`);
    if (cap.valor.limitacion) advertencias.push(cap.valor.limitacion);
  } else {
    advertencias.push(`No se pudo validar la capacidad: ${cap.limitacion}`);
  }
  if (potrero.estado === 'mantenimiento') advertencias.push(`El potrero ${potrero.codigo} está en mantenimiento.`);
  const ultSalida = (await tx.query<{ salida: Date }>('SELECT max(salida) AS salida FROM ocupacion_potrero WHERE potrero_id = $1', [potrero.id])).rows[0]?.salida ?? null;
  const zona = await zonaFinca(tx, ctx.fincaId);
  const rot = sugerirRotacion({ estado: potrero.estado, entradaActual: null, ultimaSalida: ultSalida ? dia(ultSalida, zona) : null, diasOcupacion: potrero.dias_ocupacion, diasDescanso: potrero.dias_descanso, duracionAforo: null, hoy: dia(p.ocurridoEn, zona) });
  if (rot.situacion === 'descanso') advertencias.push(`El potrero no ha completado el descanso (disponible desde el ${fechaDDMMAAAA(rot.disponibleDesde!)}).`);
  if (ultSalida && Date.parse(p.ocurridoEn) < ultSalida.getTime()) throw invalido('cronologia_invalida', 'La entrada es anterior a la última salida registrada en ese potrero.');

  // Las advertencias que comprometen el potrero (sobrecarga, mantenimiento, descanso) exigen confirmación.
  const bloqueantes = advertencias.filter((a) => /supera la capacidad|mantenimiento|descanso/.test(a));
  if (bloqueantes.length && !p.confirmarAdvertencias) {
    throw conflicto('requiere_confirmacion', 'Revise las advertencias y confirme para continuar.', { advertencias });
  }

  await sacarDePotrero(tx, ctx, usuarioId, { loteId: lote.id, ocurridoEn: p.ocurridoEn, motivo: `traslado a ${potrero.codigo}` });
  const id = uuidv7();
  await tx.query(
    `INSERT INTO ocupacion_potrero (id, cuenta_id, finca_id, potrero_id, lote_id, entrada, animales_entrada, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, ctx.cuentaId, ctx.fincaId, potrero.id, lote.id, p.ocurridoEn, carga.animales, usuarioId]);
  for (const a of await animalesDeLote(tx, lote.id)) {
    await eventoUbicacion(tx, ctx, usuarioId, a, p.ocurridoEn, { accion: 'entrada_potrero', potreroId: potrero.id, potreroCodigo: potrero.codigo, loteId: lote.id, loteCodigo: lote.codigo }, p.motivo);
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'entrada_potrero', entidad: 'ocupacion_potrero', entidadId: id,
    nuevos: { loteId: lote.id, potreroId: potrero.id, entrada: p.ocurridoEn, animales: carga.animales, advertenciasConfirmadas: bloqueantes }, motivo: p.motivo,
  });
  return { ocupacionId: id, advertencias, capacidad };
}

export async function cerrarLote(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: { loteId: string; ocurridoEn: string; motivo: 'division' | 'fusion' | 'vacio' | 'otro' }) {
  const lote = await loteEnFinca(tx, p.loteId, true);
  exigirLoteActivo(lote);
  if ((await animalesDeLote(tx, lote.id)).length) throw conflicto('lote_con_animales', `El lote ${lote.codigo} todavía tiene animales.`);
  await sacarDePotrero(tx, ctx, usuarioId, { loteId: lote.id, ocurridoEn: p.ocurridoEn, motivo: `cierre del lote (${p.motivo})`, eventos: false });
  await tx.query("UPDATE lote SET estado = 'cerrado', cerrado_en = $2, cerrado_motivo = $3, version = version + 1 WHERE id = $1", [lote.id, p.ocurridoEn, p.motivo]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'cerrar_lote', entidad: 'lote', entidadId: lote.id, anteriores: { estado: 'activo' }, nuevos: { estado: 'cerrado', motivo: p.motivo } });
}

export const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));

/** Resumen de un potrero: situación, lote actual, carga frente a capacidad y sugerencia de rotación. */
export async function resumenPotrero(db: Consultor, p: Record<string, any>, kgUgg: number) {
  const zona = await zonaFinca(db, p.finca_id);
  const hoy = diaLocal(new Date(), zona);
  const o = (await db.query(
    `SELECT o.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre FROM ocupacion_potrero o JOIN lote l ON l.id = o.lote_id WHERE o.potrero_id = $1 AND o.salida IS NULL`, [p.id])).rows[0];
  const ultSalida = o ? null : (await db.query<{ salida: Date | null }>('SELECT max(salida) AS salida FROM ocupacion_potrero WHERE potrero_id = $1', [p.id])).rows[0]?.salida ?? null;
  const aforo = (await db.query('SELECT id, fecha, resultados FROM aforo WHERE potrero_id = $1 ORDER BY fecha DESC, creado_en DESC LIMIT 1', [p.id])).rows[0] ?? null;
  const carga = o ? await cargaDeLote(db, o.lote_id, kgUgg) : calcularCarga({ animales: 0, pesos: [] }, kgUgg);
  const cap = evaluarCapacidad({ metodo: p.metodo_capacidad as MetodoCapacidad | null, valor: num(p.capacidad_valor), areaHa: num(p.area_ha) }, carga);
  // Duración por aforo: solo si el aforo es posterior a la entrada del lote y hay UGG del lote.
  let duracionAforo: number | null = null;
  if (o && aforo && aforo.fecha.toISOString().slice(0, 10) >= dia(o.entrada, zona) && aforo.resultados?.uggDia && carga.ugg) {
    duracionAforo = Math.floor(aforo.resultados.uggDia / carga.ugg);
  }
  const rotacion = sugerirRotacion({
    estado: p.estado, entradaActual: o ? dia(o.entrada, zona) : null, ultimaSalida: ultSalida ? dia(ultSalida, zona) : null,
    diasOcupacion: p.dias_ocupacion, diasDescanso: p.dias_descanso, duracionAforo, hoy,
  });
  return {
    id: p.id, fincaId: p.finca_id, codigo: p.codigo, nombre: p.nombre, areaHa: num(p.area_ha), tipoPasto: p.tipo_pasto,
    metodoCapacidad: p.metodo_capacidad, capacidadValor: num(p.capacidad_valor), diasOcupacion: p.dias_ocupacion, diasDescanso: p.dias_descanso,
    estado: p.estado, observaciones: p.observaciones, version: p.version,
    loteActual: o ? { id: o.lote_id, codigo: o.lote_codigo, nombre: o.lote_nombre, entrada: o.entrada.toISOString() } : null,
    carga, capacidad: cap.ok ? cap.valor : null, capacidadLimitacion: cap.ok ? null : cap.limitacion,
    rotacion, ultimoAforo: aforo ? { id: aforo.id, fecha: aforo.fecha.toISOString().slice(0, 10), resultados: aforo.resultados } : null,
  };
}
