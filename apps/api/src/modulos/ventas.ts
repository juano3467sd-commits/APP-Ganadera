/**
 * Ventas de animales (§15, §11.1, §13). Solo dirección (`compras_ventas`).
 * - Se programan (fecha prevista, sin precio) y se confirman después, o se confirman directamente.
 * - Confirmar valida, con los animales bloqueados: estado activo, IDE, que no estén en otra venta, movimientos pendientes,
 *   cuarentena y restricciones sanitarias (retiro de carne a frigorífico bloquea siempre; lo demás exige autorización
 *   excepcional con motivo de quien aprueba ventas).
 * - Al confirmar: el animal queda vendido y sale del lote, se registra el peso de venta, se cierra la ceba activa (D-051) y
 *   se congelan precio, gastos y costo acumulado (compra + operación) para el margen. Repetir la solicitud no duplica.
 */
import { z } from 'zod';
import { diaLocal, evaluarRestriccionesVenta, puede, sumarDias, uuidv7, valorarAnimales, type TipoRestriccion } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { ErrorApp, conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { registrarPesaje } from './animales-servicio';
import { costosDeAnimal } from './costos';
import { restriccionesAnimal } from './sanidad-servicio';
import { cerrarPertenencia, zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const centavos = z.number().int().min(0).max(1e13);
const texto = (max: number) => z.string().trim().min(1).max(max).nullish();
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const AnimalVenta = z.object({ animalId: uuid, pesoKg: z.number().positive().max(2000).nullish() });
const Transporte = z.object({
  entrega: z.enum(['despacho', 'en_finca']), transportador: texto(120), conductor: texto(120), conductorTelefono: texto(30),
  vehiculo: texto(80), placa: texto(10), destino: texto(200),
});
const Confirmacion = z.object({
  fecha, modalidad: z.enum(['kg', 'arroba', 'total']), precioUnitarioCentavos: centavos.positive().nullish(), precioTotalCentavos: centavos.positive().nullish(),
  gastosCentavos: centavos.default(0), gastosDetalle: texto(300), transporte: Transporte,
  excepcion: z.object({ motivo: z.string().trim().min(5).max(500) }).nullish().describe('Autorización excepcional de restricciones sanitarias'),
});
type DatosConfirmacion = z.infer<typeof Confirmacion>;
const Resultado = z.object({ id: z.string(), estado: z.string(), totalCentavos: z.number().nullable(), animales: z.number(), advertencias: z.array(z.string()), repetida: z.boolean() });

interface Verificacion { animalId: string; ide: string | null; bloqueos: string[]; autorizables: string[]; advertencias: string[] }

/** Bloquea los animales (en orden, para evitar interbloqueos) y exige que puedan venderse. */
async function animalesVendibles(tx: Tx, ctx: ContextoFinca, ids: string[], excluirVentaId: string | null) {
  if (new Set(ids).size !== ids.length) throw invalido('animal_repetido', 'Un animal aparece dos veces en la venta.');
  const as = (await tx.query('SELECT * FROM animal WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])).rows;
  if (as.length !== ids.length || as.some((a) => a.finca_id !== ctx.fincaId)) throw noEncontrado('Algún animal no existe en esta finca.');
  for (const a of as) {
    if (!a.ide) throw invalido('ide_obligatorio', 'Hay un animal sin IDE: complete su identificación antes de venderlo.');
    if (a.estado !== 'activo') throw conflicto('animal_inactivo', `El animal ${a.ide} ya está ${a.estado}.`);
  }
  const otra = (await tx.query(
    `SELECT a.ide FROM venta_animal va JOIN venta v ON v.id = va.venta_id JOIN animal a ON a.id = va.animal_id
      WHERE va.animal_id = ANY($1::uuid[]) AND v.estado IN ('programada', 'confirmada') AND v.id <> COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000') LIMIT 1`,
    [ids, excluirVentaId])).rows[0];
  if (otra) throw conflicto('venta_en_curso', `El animal ${otra.ide} ya está en otra venta programada.`);
  return new Map(as.map((a) => [a.id as string, a]));
}

/** Restricciones y movimientos pendientes de cada animal, sin lanzar errores (vista previa y programación). */
async function verificarAnimales(db: Consultor, animales: { id: string; ide: string | null }[], tipoComprador: string): Promise<Verificacion[]> {
  const pend = new Set((await db.query(
    `SELECT DISTINCT ma.animal_id FROM movimiento_animal ma JOIN movimiento m ON m.id = ma.movimiento_id WHERE ma.animal_id = ANY($1::uuid[]) AND m.estado IN ('solicitado', 'aprobado')`,
    [animales.map((a) => a.id)])).rows.map((r) => r.animal_id as string));
  const out: Verificacion[] = [];
  for (const a of animales) {
    const { restricciones } = await restriccionesAnimal(db, a.id);
    const ev = evaluarRestriccionesVenta(restricciones as { tipo: TipoRestriccion; mensaje: string }[], tipoComprador);
    out.push({ animalId: a.id, ide: a.ide, bloqueos: [...ev.bloqueos, ...(pend.has(a.id) ? ['Tiene un movimiento pendiente: apruébelo, rechácelo o cancélelo primero.'] : [])], autorizables: ev.autorizables, advertencias: [] });
  }
  return out;
}

async function terceroDeCuenta(db: Consultor, ctx: ContextoFinca, id: string) {
  const t = (await db.query('SELECT * FROM tercero WHERE id = $1', [id])).rows[0];
  if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Comprador no encontrado.');
  if (!t.activo) throw invalido('tercero_inactivo', 'El comprador está desactivado.');
  return t;
}

async function programar(tx: Tx, ctx: ContextoFinca, usuarioId: string, b: { operationId: string; terceroId: string; fechaPrevista: string; animales: { animalId: string }[]; documento?: string | null; observaciones?: string | null }) {
  exigirEscritura(ctx, 'compras_ventas');
  const t = await terceroDeCuenta(tx, ctx, b.terceroId);
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (b.fechaPrevista < hoy) throw invalido('fecha_pasada', 'La fecha prevista de una venta programada no puede estar en el pasado. Si ya se vendió, confírmela.');
  const ids = b.animales.map((a) => a.animalId);
  const as = await animalesVendibles(tx, ctx, ids, null);
  const ver = await verificarAnimales(tx, [...as.values()].map((a) => ({ id: a.id, ide: a.ide })), t.tipo);
  const advertencias = ver.flatMap((v) => [...v.bloqueos, ...v.autorizables].map((m) => `${v.ide}: ${m}`));
  const id = uuidv7();
  await tx.query(
    `INSERT INTO venta (id, cuenta_id, finca_id, estado, tercero_id, fecha_prevista, documento, observaciones, animales, autor_id, operation_id)
     VALUES ($1,$2,$3,'programada',$4,$5,$6,$7,$8,$9,$10)`,
    [id, ctx.cuentaId, ctx.fincaId, t.id, b.fechaPrevista, b.documento ?? null, b.observaciones ?? null, ids.length, usuarioId, b.operationId]);
  for (const aid of [...ids].sort()) {
    const lote = (await tx.query('SELECT lote_id FROM pertenencia_lote WHERE animal_id = $1 AND hasta IS NULL', [aid])).rows[0]?.lote_id ?? null;
    await tx.query('INSERT INTO venta_animal (venta_id, animal_id, lote_id) VALUES ($1,$2,$3)', [id, aid, lote]);
  }
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ventas', accion: 'programar_venta', entidad: 'venta', entidadId: id, nuevos: { ...b, advertencias }, operationId: b.operationId });
  return { id, estado: 'programada', totalCentavos: null, animales: ids.length, advertencias };
}

/** Confirma una venta nueva (venta = null) o programada. Todas las validaciones de §15 ocurren aquí, en una transacción. */
async function confirmar(tx: Tx, ctx: ContextoFinca, usuarioId: string, venta: Record<string, any> | null, base: { operationId: string; terceroId: string; documento?: string | null; observaciones?: string | null },
  animales: { animalId: string; pesoKg?: number | null }[], d: DatosConfirmacion) {
  exigirEscritura(ctx, 'compras_ventas');
  const t = await terceroDeCuenta(tx, ctx, base.terceroId);
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (d.fecha > hoy) throw invalido('fecha_futura', 'La fecha de la venta no puede estar en el futuro. Si aún no se ha hecho, prográmela.');
  if (d.modalidad === 'total' && d.precioUnitarioCentavos) throw invalido('precio_invalido', 'Con precio total no se indica precio por kilogramo ni por arroba.');
  if (d.modalidad !== 'total' && d.precioTotalCentavos) throw invalido('precio_invalido', 'Con precio por kilogramo o arroba el total se calcula; no lo indique.');
  const tr = d.transporte;
  if (tr.entrega === 'despacho' && !(tr.conductor && tr.placa && tr.destino)) throw invalido('transporte_incompleto', 'Para despachar los animales indique conductor, placa del vehículo y destino.');
  const ids = animales.map((a) => a.animalId);
  if (venta) {
    const prog = (await tx.query('SELECT animal_id FROM venta_animal WHERE venta_id = $1', [venta.id])).rows.map((r) => r.animal_id as string).sort();
    if (prog.join() !== [...ids].sort().join()) throw invalido('animales_distintos', 'Confirme los mismos animales programados. Para cambiarlos, cancele la venta y prográmela de nuevo.');
  }
  const as = await animalesVendibles(tx, ctx, ids, venta?.id ?? null);
  for (const a of as.values()) if (d.fecha < dia(a.fecha_ingreso)!) throw invalido('cronologia_invalida', `La fecha de venta es anterior al ingreso del animal ${a.ide}.`);
  // Validaciones sanitarias y de movimientos (§15, §11.1)
  const ver = await verificarAnimales(tx, [...as.values()].map((a) => ({ id: a.id, ide: a.ide })), t.tipo);
  const bloqueados = ver.filter((v) => v.bloqueos.length);
  if (bloqueados.length) {
    throw new ErrorApp(409, 'venta_bloqueada', `No se puede confirmar: ${bloqueados.map((v) => `${v.ide}: ${v.bloqueos.join(' ')}`).join(' · ')}`, { animales: bloqueados });
  }
  const autorizar = ver.filter((v) => v.autorizables.length);
  if (autorizar.length && !d.excepcion) {
    throw new ErrorApp(409, 'requiere_autorizacion', `Restricciones sanitarias vigentes: ${autorizar.map((v) => `${v.ide}: ${v.autorizables.join(' ')}`).join(' · ')} Solo se confirma con autorización excepcional y motivo.`, { animales: autorizar });
  }
  if (autorizar.length) exigirEscritura(ctx, 'compras_ventas', 'aprobar');
  // Valoración
  const pesos = ids.map((id) => animales.find((a) => a.animalId === id)!.pesoKg ?? null);
  const v = valorarAnimales({ modalidad: d.modalidad, precioUnitarioCentavos: d.precioUnitarioCentavos, precioTotalCentavos: d.precioTotalCentavos, pesosKg: pesos, gastosCentavos: d.gastosCentavos });
  if ('error' in v) throw invalido('valoracion_invalida', v.error);
  const id = venta?.id ?? uuidv7();
  const excepcion = autorizar.length ? { restricciones: autorizar.map((x) => ({ animalId: x.animalId, ide: x.ide, restricciones: x.autorizables })), motivo: d.excepcion!.motivo } : null;
  const ahora = new Date().toISOString();
  const valores = [d.fecha, d.modalidad, d.modalidad === 'total' ? null : d.precioUnitarioCentavos, v.totalAnimalesCentavos, d.gastosCentavos, d.gastosDetalle ?? null, v.pesoTotalKg,
    tr.entrega, tr.transportador ?? null, tr.conductor ?? null, tr.conductorTelefono ?? null, tr.vehiculo ?? null, tr.placa?.toUpperCase() ?? null, tr.destino ?? null,
    excepcion ? JSON.stringify(excepcion.restricciones) : null, excepcion?.motivo ?? null, excepcion ? usuarioId : null, usuarioId, ahora];
  if (venta) {
    await tx.query(
      `UPDATE venta SET estado = 'confirmada', fecha = $2, modalidad = $3, precio_unitario_centavos = $4, total_animales_centavos = $5, gastos_centavos = $6, gastos_detalle = $7,
         peso_total_kg = $8, entrega = $9, transportador = $10, conductor = $11, conductor_telefono = $12, vehiculo = $13, placa = $14, destino = $15,
         excepcion_restricciones = $16, excepcion_motivo = $17, excepcion_aprobada_por = $18, confirmada_por = $19, confirmada_en = $20,
         documento = COALESCE($21, documento), observaciones = COALESCE($22, observaciones), confirmacion_operation_id = $23, version = version + 1 WHERE id = $1`,
      [id, ...valores, base.documento ?? null, base.observaciones ?? null, base.operationId]);
  } else {
    await tx.query(
      `INSERT INTO venta (id, cuenta_id, finca_id, estado, tercero_id, fecha, modalidad, precio_unitario_centavos, total_animales_centavos, gastos_centavos, gastos_detalle,
         peso_total_kg, entrega, transportador, conductor, conductor_telefono, vehiculo, placa, destino, excepcion_restricciones, excepcion_motivo, excepcion_aprobada_por,
         confirmada_por, confirmada_en, documento, observaciones, animales, autor_id, operation_id, confirmacion_operation_id)
       VALUES ($1,$2,$3,'confirmada',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$22,$27,$27)`,
      [id, ctx.cuentaId, ctx.fincaId, t.id, ...valores, base.documento ?? null, base.observaciones ?? null, ids.length, base.operationId]);
  }
  const advertencias: string[] = [];
  const ocurrido = `${d.fecha}T12:00:00Z`;
  for (const [i, aid] of ids.entries()) {
    const a = as.get(aid)!;
    if (pesos[i]) {
      const p = await registrarPesaje(tx, ctx, usuarioId, { eventoId: uuidv7(), animalId: aid, kg: pesos[i]!, metodo: 'manual', ocurridoEn: ocurrido, registradoEn: ahora });
      advertencias.push(...p.advertencias.map((x) => `${a.ide}: ${x}`));
    }
    const k = await costosDeAnimal(tx, aid);
    const lote = (await tx.query('SELECT lote_id FROM pertenencia_lote WHERE animal_id = $1 AND hasta IS NULL', [aid])).rows[0]?.lote_id ?? null;
    const fila = [v.precios[i], v.gastos[i], k.adquisicion?.totalCentavos ?? null, k.totalCentavos, pesos[i]];
    if (venta) await tx.query('UPDATE venta_animal SET precio_centavos = $3, gastos_centavos = $4, costo_compra_centavos = $5, costo_operacion_centavos = $6, peso_kg = $7 WHERE venta_id = $1 AND animal_id = $2', [id, aid, ...fila]);
    else await tx.query('INSERT INTO venta_animal (venta_id, animal_id, lote_id, precio_centavos, gastos_centavos, costo_compra_centavos, costo_operacion_centavos, peso_kg) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id, aid, lote, ...fila]);
    // Estado comercial cerrado: vendido, fuera del lote; el historial no lleva precios ni comprador (D-052).
    await tx.query(`UPDATE animal SET estado = 'vendido', estado_motivo = 'Venta', estado_fecha = $2, version = version + 1, actualizado_en = now() WHERE id = $1`, [aid, d.fecha]);
    await tx.query(
      `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'cambio_estado',$5,$6,$7,$8,'Venta')`,
      [uuidv7(), ctx.cuentaId, ctx.fincaId, aid, ocurrido, ahora, JSON.stringify({ anterior: 'activo', nuevo: 'vendido', ventaId: id, pesoKg: pesos[i] }), usuarioId]);
    await cerrarPertenencia(tx, ctx, usuarioId, { animalId: aid, ocurridoEn: ocurrido, motivo: 'venta' });
    // La venta cierra el ciclo de ceba activo con su fecha (el peso queda como pesaje y el precio en la venta) (D-051).
    const c = (await tx.query(`SELECT id, fecha_ingreso FROM ceba_ciclo WHERE animal_id = $1 AND estado = 'activo' FOR UPDATE`, [aid])).rows[0];
    if (c) {
      const cierre = d.fecha < dia(c.fecha_ingreso)! ? dia(c.fecha_ingreso)! : d.fecha;
      await tx.query(`UPDATE ceba_ciclo SET estado = 'cerrado', cerrado_en = $2, motivo_cierre = 'venta', detalle_cierre = NULL, version = version + 1, actualizado_en = now() WHERE id = $1`, [c.id, cierre]);
      await tx.query(`INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id) VALUES ($1,$2,$3,$4,'ceba',$5,$6,$7,$8)`,
        [uuidv7(), ctx.cuentaId, ctx.fincaId, aid, `${cierre}T12:00:00Z`, ahora, JSON.stringify({ accion: 'cierre', cicloId: c.id, motivo: 'venta', ventaId: id }), usuarioId]);
    }
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ventas', accion: 'confirmar_venta', entidad: 'venta', entidadId: id,
    anteriores: venta ? { estado: 'programada' } : null, nuevos: { ...d, animales, comprador: t.nombre, totalCentavos: v.totalAnimalesCentavos, excepcion },
    motivo: excepcion?.motivo ?? null, aprobadorId: excepcion ? usuarioId : null, operationId: base.operationId,
  });
  return { id, estado: 'confirmada', totalCentavos: v.totalAnimalesCentavos, animales: ids.length, advertencias };
}

const ResumenVenta = z.object({
  id: z.string(), estado: z.string(), comprador: z.string(), compradorTipo: z.string(), fechaPrevista: z.string().nullable(), fecha: z.string().nullable(),
  animales: z.number(), pesoTotalKg: z.number().nullable(), modalidad: z.string().nullable(), totalCentavos: z.number().nullable(), gastosCentavos: z.number().nullable(),
  excepcionSanitaria: z.boolean(), autor: z.string(), version: z.number(),
});
const SELECT_VENTA = `SELECT v.*, t.nombre AS comprador, t.tipo AS comprador_tipo, u.nombre AS autor FROM venta v JOIN tercero t ON t.id = v.tercero_id JOIN usuario u ON u.id = v.autor_id`;
const resumenVenta = (v: Record<string, any>, fin: boolean) => ({
  id: v.id, estado: v.estado, comprador: v.comprador, compradorTipo: v.comprador_tipo, fechaPrevista: dia(v.fecha_prevista), fecha: dia(v.fecha), animales: v.animales,
  pesoTotalKg: n(v.peso_total_kg), modalidad: v.modalidad, totalCentavos: fin ? n(v.total_animales_centavos) : null, gastosCentavos: fin ? Number(v.gastos_centavos) : null,
  excepcionSanitaria: !!v.excepcion_motivo, autor: v.autor, version: v.version,
});

export function rutasVentas(app: App, { db }: Contexto) {
  const repetida = (v: Record<string, any>, usuarioId: string) => {
    if (v.autor_id !== usuarioId && v.confirmada_por !== usuarioId) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
    return { id: v.id as string, estado: v.estado as string, totalCentavos: n(v.total_animales_centavos), animales: v.animales as number, advertencias: [] as string[], repetida: true };
  };

  app.post('/fincas/:id/ventas/verificar', {
    schema: {
      tags: ['ventas'], params: z.object({ id: uuid }), body: z.object({ animalIds: z.array(uuid).min(1).max(500), terceroId: uuid.nullish() }),
      response: { 200: z.array(z.object({ animalId: z.string(), ide: z.string().nullable(), bloqueos: z.array(z.string()), autorizables: z.array(z.string()), advertencias: z.array(z.string()) })) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'compras_ventas', 'leer');
    const t = req.body.terceroId ? await terceroDeCuenta(db, ctx, req.body.terceroId) : null;
    const as = (await db.query('SELECT id, ide, estado, finca_id FROM animal WHERE id = ANY($1::uuid[]) ORDER BY ide', [req.body.animalIds])).rows;
    if (as.length !== req.body.animalIds.length || as.some((a) => a.finca_id !== ctx.fincaId)) throw noEncontrado('Algún animal no existe en esta finca.');
    const ver = await verificarAnimales(db, as, t?.tipo ?? 'otro');
    const enVenta = new Set((await db.query(`SELECT va.animal_id FROM venta_animal va JOIN venta v ON v.id = va.venta_id WHERE va.animal_id = ANY($1::uuid[]) AND v.estado = 'programada'`, [req.body.animalIds])).rows.map((r) => r.animal_id));
    return ver.map((x) => {
      const a = as.find((y) => y.id === x.animalId)!;
      return { ...x, advertencias: [...(a.estado !== 'activo' ? [`Está ${a.estado}.`] : []), ...(!a.ide ? ['No tiene IDE.'] : []), ...(enVenta.has(a.id) ? ['Ya está en una venta programada.'] : [])] };
    });
  });

  app.post('/fincas/:id/ventas', {
    schema: {
      tags: ['ventas'], params: z.object({ id: uuid }),
      body: z.object({
        operationId: uuid, accion: z.enum(['programar', 'confirmar']), terceroId: uuid, animales: z.array(AnimalVenta).min(1).max(500),
        fechaPrevista: fecha.nullish(), documento: texto(60), observaciones: texto(500), confirmacion: Confirmacion.nullish(),
      }),
      response: { 201: Resultado },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    if (b.accion === 'programar' && !b.fechaPrevista) throw invalido('fecha_prevista', 'Indique la fecha prevista de la venta.');
    if (b.accion === 'confirmar' && !b.confirmacion) throw invalido('confirmacion_incompleta', 'Indique fecha, precio y entrega para confirmar la venta.');
    const previo = async () => (await db.query('SELECT * FROM venta WHERE operation_id = $1 AND finca_id = $2', [b.operationId, req.params.id])).rows[0]
      ?? ((await db.query('SELECT 1 FROM venta WHERE operation_id = $1', [b.operationId])).rows[0] ? (() => { throw invalido('operacion_ajena', 'Identificador de operación inválido.'); })() : null);
    const ya = await previo();
    if (ya) return reply.status(201).send(repetida(ya, usuarioId));
    try {
      const r = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        return b.accion === 'programar'
          ? programar(tx, ctx, usuarioId, { ...b, fechaPrevista: b.fechaPrevista! })
          : confirmar(tx, ctx, usuarioId, null, b, b.animales, b.confirmacion!);
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      const p = (e as { code?: string }).code === '23505' ? await previo() : null;
      if (p) return reply.status(201).send(repetida(p, usuarioId));
      throw e;
    }
  });

  app.post('/ventas/:id/confirmar', {
    schema: {
      tags: ['ventas'], params: z.object({ id: uuid }),
      body: Confirmacion.extend({ operationId: uuid, version: z.number().int(), animales: z.array(AnimalVenta).min(1).max(500), documento: texto(60), observaciones: texto(500) }),
      response: { 201: Resultado },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const ya = (await db.query('SELECT * FROM venta WHERE confirmacion_operation_id = $1', [b.operationId])).rows[0];
    if (ya) { if (ya.id !== req.params.id) throw invalido('operacion_ajena', 'Identificador de operación inválido.'); return reply.status(201).send(repetida(ya, usuarioId)); }
    const r = await enTransaccion(db, async (tx) => {
      const v = (await tx.query('SELECT * FROM venta WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!v) throw noEncontrado('Venta no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, v.finca_id).catch(() => { throw noEncontrado('Venta no encontrada.'); });
      exigirEscritura(ctx, 'compras_ventas');
      if (v.estado !== 'programada') throw conflicto('venta_cerrada', `La venta ya está ${v.estado}.`);
      if (v.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó la venta. Revise los datos actuales.');
      return confirmar(tx, ctx, usuarioId, v, { operationId: b.operationId, terceroId: v.tercero_id, documento: b.documento, observaciones: b.observaciones }, b.animales, b);
    });
    return reply.status(201).send({ ...r, repetida: false });
  });

  app.post('/ventas/:id/cancelar', {
    schema: { tags: ['ventas'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const v = (await tx.query('SELECT * FROM venta WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!v) throw noEncontrado('Venta no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, v.finca_id).catch(() => { throw noEncontrado('Venta no encontrada.'); });
      exigirEscritura(ctx, 'compras_ventas');
      if (v.estado !== 'programada') throw conflicto('venta_cerrada', v.estado === 'confirmada' ? 'Una venta confirmada no se cancela.' : 'La venta ya está cancelada.');
      if (v.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona modificó la venta. Revise los datos actuales.');
      await tx.query(`UPDATE venta SET estado = 'cancelada', cancelacion_motivo = $2, cancelada_por = $3, cancelada_en = now(), version = version + 1 WHERE id = $1`, [v.id, req.body.motivo, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ventas', accion: 'cancelar_venta', entidad: 'venta', entidadId: v.id, anteriores: { estado: 'programada' }, nuevos: { estado: 'cancelada' }, motivo: req.body.motivo });
      return { ok: true };
    });
  });

  app.get('/fincas/:id/ventas', {
    schema: { tags: ['ventas'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }), response: { 200: z.array(ResumenVenta) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'compras_ventas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? sumarDias(hasta, -364);
    const { rows } = await db.query(
      `${SELECT_VENTA} WHERE v.finca_id = $1 AND (v.estado = 'programada' OR COALESCE(v.fecha, v.fecha_prevista, v.registrado_en::date) BETWEEN $2 AND $3)
        ORDER BY (v.estado = 'programada') DESC, COALESCE(v.fecha, v.fecha_prevista) DESC, v.registrado_en DESC LIMIT 500`, [ctx.fincaId, desde, hasta]);
    const fin = puede(ctx.permisos, 'finanzas', 'leer');
    return rows.map((v) => resumenVenta(v, fin));
  });

  app.get('/ventas/:id', {
    schema: {
      tags: ['ventas'], params: z.object({ id: uuid }),
      response: { 200: ResumenVenta.extend({
        documento: z.string().nullable(), observaciones: z.string().nullable(), gastosDetalle: z.string().nullable(), precioUnitarioCentavos: z.number().nullable(),
        transporte: z.object({ entrega: z.string().nullable(), transportador: z.string().nullable(), conductor: z.string().nullable(), conductorTelefono: z.string().nullable(), vehiculo: z.string().nullable(), placa: z.string().nullable(), destino: z.string().nullable() }),
        excepcion: z.object({ motivo: z.string(), aprobadaPor: z.string(), restricciones: z.unknown() }).nullable(),
        cancelacionMotivo: z.string().nullable(), puedeConfirmar: z.boolean(),
        resultado: z.object({ ingresoCentavos: z.number(), gastosCentavos: z.number(), costoCompraCentavos: z.number(), costoOperacionCentavos: z.number(), margenCentavos: z.number(), animalesSinCompra: z.number() }).nullable(),
        detalle: z.array(z.object({
          animalId: z.string(), ide: z.string().nullable(), sexo: z.string(), lote: z.string().nullable(), pesoKg: z.number().nullable(), ultimoPesoKg: z.number().nullable(),
          precioCentavos: z.number().nullable(), gastosCentavos: z.number().nullable(), costoCompraCentavos: z.number().nullable(), costoOperacionCentavos: z.number().nullable(), margenCentavos: z.number().nullable(),
        })),
      }) },
    },
  }, async (req) => {
    const v = (await db.query(`${SELECT_VENTA} WHERE v.id = $1`, [req.params.id])).rows[0];
    if (!v) throw noEncontrado('Venta no encontrada.');
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, v.finca_id).catch(() => { throw noEncontrado('Venta no encontrada.'); });
    exigir(ctx, 'compras_ventas', 'leer');
    const fin = puede(ctx.permisos, 'finanzas', 'leer');
    const det = (await db.query(
      `SELECT va.*, a.ide, a.sexo, l.codigo AS lote,
              (SELECT p.kg FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id WHERE p.animal_id = a.id ORDER BY e.ocurrido_en DESC LIMIT 1) AS ultimo_kg
         FROM venta_animal va JOIN animal a ON a.id = va.animal_id LEFT JOIN lote l ON l.id = va.lote_id WHERE va.venta_id = $1 ORDER BY a.ide`, [v.id])).rows;
    const filas = det.map((x) => {
      const precio = n(x.precio_centavos), gastos = n(x.gastos_centavos), compra = n(x.costo_compra_centavos), oper = n(x.costo_operacion_centavos);
      return {
        animalId: x.animal_id, ide: x.ide, sexo: x.sexo, lote: x.lote, pesoKg: n(x.peso_kg), ultimoPesoKg: n(x.ultimo_kg),
        precioCentavos: fin ? precio : null, gastosCentavos: fin ? gastos : null, costoCompraCentavos: fin ? compra : null, costoOperacionCentavos: fin ? oper : null,
        // Margen = precio − gastos de venta − compra − costos de operación (sin compra, el margen no incluye la adquisición: se informa).
        margenCentavos: fin && precio !== null ? precio - (gastos ?? 0) - (compra ?? 0) - (oper ?? 0) : null,
      };
    });
    const confirmada = v.estado === 'confirmada';
    const sum = (k: 'precioCentavos' | 'gastosCentavos' | 'costoCompraCentavos' | 'costoOperacionCentavos' | 'margenCentavos') => filas.reduce((s, f) => s + (f[k] ?? 0), 0);
    const aprob = v.excepcion_aprobada_por ? (await db.query('SELECT nombre FROM usuario WHERE id = $1', [v.excepcion_aprobada_por])).rows[0]?.nombre : null;
    return {
      ...resumenVenta(v, fin), documento: v.documento, observaciones: v.observaciones, gastosDetalle: v.gastos_detalle, precioUnitarioCentavos: fin ? n(v.precio_unitario_centavos) : null,
      transporte: { entrega: v.entrega, transportador: v.transportador, conductor: v.conductor, conductorTelefono: v.conductor_telefono, vehiculo: v.vehiculo, placa: v.placa, destino: v.destino },
      excepcion: v.excepcion_motivo ? { motivo: v.excepcion_motivo, aprobadaPor: aprob ?? '', restricciones: v.excepcion_restricciones } : null,
      cancelacionMotivo: v.cancelacion_motivo,
      puedeConfirmar: v.estado === 'programada' && puede(ctx.permisos, 'compras_ventas', 'editar') && !ctx.archivada,
      resultado: confirmada && fin ? {
        ingresoCentavos: sum('precioCentavos'), gastosCentavos: sum('gastosCentavos'), costoCompraCentavos: sum('costoCompraCentavos'), costoOperacionCentavos: sum('costoOperacionCentavos'),
        margenCentavos: sum('margenCentavos'), animalesSinCompra: filas.filter((f) => f.costoCompraCentavos === null).length,
      } : null,
      detalle: filas,
    };
  });
}
