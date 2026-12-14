/**
 * Ingresos (§14). Las ventas de animales confirmadas ya son ingreso; aquí se registran los demás conceptos
 * (leche, genética, semen, estiércol, arrendamiento de potreros, servicios, apoyos y otros). Todo con `finanzas`.
 * Un ingreso no se edita: se anula con motivo. Repetir el registro con el mismo identificador no lo duplica.
 */
import { z } from 'zod';
import { CONCEPTOS_INGRESO, diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca } from './animales-servicio';
import { loteEnFinca, potreroEnFinca, zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const IngresoSalida = z.object({
  id: z.string(), fecha: z.string(), concepto: z.string(), descripcion: z.string(), montoCentavos: z.number(), cantidad: z.number().nullable(), unidad: z.string().nullable(),
  tercero: z.string().nullable(), documento: z.string().nullable(), atribucion: z.string().nullable(), estado: z.string(), anulacionMotivo: z.string().nullable(), autor: z.string(),
});

/** Ingresos del período por concepto: ventas de animales confirmadas + ingresos registrados. */
export async function resumenIngresos(db: Consultor, fincaId: string, desde: string, hasta: string) {
  const ventas = (await db.query(
    `SELECT COALESCE(sum(total_animales_centavos), 0)::bigint AS total, COALESCE(sum(gastos_centavos), 0)::bigint AS gastos, COALESCE(sum(animales), 0)::int AS animales, count(*)::int AS n
       FROM venta WHERE finca_id = $1 AND estado = 'confirmada' AND fecha BETWEEN $2 AND $3`, [fincaId, desde, hasta])).rows[0];
  const otros = (await db.query(
    `SELECT concepto, sum(monto_centavos)::bigint AS c, count(*)::int AS n FROM ingreso WHERE finca_id = $1 AND estado = 'vigente' AND fecha BETWEEN $2 AND $3 GROUP BY concepto ORDER BY 2 DESC`,
    [fincaId, desde, hasta])).rows;
  const porConcepto = [
    ...(Number(ventas.total) ? [{ concepto: 'venta_animales', centavos: Number(ventas.total), registros: ventas.n }] : []),
    ...otros.map((o) => ({ concepto: o.concepto as string, centavos: Number(o.c), registros: o.n as number })),
  ].sort((a, b) => b.centavos - a.centavos);
  return {
    desde, hasta, totalCentavos: porConcepto.reduce((s, x) => s + x.centavos, 0), ventasAnimalesCentavos: Number(ventas.total), gastosVentaCentavos: Number(ventas.gastos),
    animalesVendidos: ventas.animales as number, otrosCentavos: otros.reduce((s, o) => s + Number(o.c), 0), porConcepto,
  };
}

export function rutasIngresos(app: App, { db }: Contexto) {
  app.post('/fincas/:id/ingresos', {
    schema: {
      tags: ['ingresos'], params: z.object({ id: uuid }),
      body: z.object({
        operationId: uuid, fecha, concepto: z.enum(CONCEPTOS_INGRESO), descripcion: z.string().trim().min(2).max(300), montoCentavos: z.number().int().positive().max(1e13),
        cantidad: z.number().positive().max(1e9).nullish(), unidad: z.enum(['l', 'kg', 'dosis', 'unidad', 'ha', 'mes', 'dia']).nullish(),
        terceroId: uuid.nullish(), documento: z.string().trim().max(60).nullish(), loteId: uuid.nullish(), animalId: uuid.nullish(), potreroId: uuid.nullish(),
      }),
      response: { 201: z.object({ id: z.string(), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const previo = async () => (await db.query('SELECT id, autor_id FROM ingreso WHERE operation_id = $1', [b.operationId])).rows[0];
    const rep = (p: Record<string, any>) => {
      if (p.autor_id !== usuarioId) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
      return reply.status(201).send({ id: p.id, repetida: true });
    };
    const ya = await previo();
    if (ya) return rep(ya);
    try {
      const id = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        exigirEscritura(ctx, 'finanzas');
        const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
        if (b.fecha > hoy) throw invalido('fecha_futura', 'La fecha del ingreso no puede estar en el futuro.');
        if ((b.cantidad == null) !== (b.unidad == null)) throw invalido('cantidad_incompleta', 'Indique cantidad y unidad juntas.');
        if ([b.loteId, b.animalId, b.potreroId].filter(Boolean).length > 1) throw invalido('atribucion_invalida', 'Atribuya el ingreso a un lote, un animal o un potrero, no a varios.');
        if (b.loteId && (await loteEnFinca(tx, b.loteId)).finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
        if (b.potreroId && (await potreroEnFinca(tx, b.potreroId)).finca_id !== ctx.fincaId) throw noEncontrado('Potrero no encontrado.');
        if (b.animalId && (await animalDeFinca(tx, b.animalId)).finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado.');
        if (b.terceroId) {
          const t = (await tx.query('SELECT cuenta_id FROM tercero WHERE id = $1', [b.terceroId])).rows[0];
          if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Comprador no encontrado.');
        }
        const id = uuidv7();
        await tx.query(
          `INSERT INTO ingreso (id, cuenta_id, finca_id, fecha, concepto, descripcion, monto_centavos, cantidad, unidad, tercero_id, documento, lote_id, animal_id, potrero_id, autor_id, operation_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [id, ctx.cuentaId, ctx.fincaId, b.fecha, b.concepto, b.descripcion, b.montoCentavos, b.cantidad ?? null, b.unidad ?? null, b.terceroId ?? null, b.documento ?? null,
            b.loteId ?? null, b.animalId ?? null, b.potreroId ?? null, usuarioId, b.operationId]);
        await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ingresos', accion: 'registrar_ingreso', entidad: 'ingreso', entidadId: id, nuevos: b, operationId: b.operationId });
        return id;
      });
      return reply.status(201).send({ id, repetida: false });
    } catch (e) {
      const p = (e as { code?: string }).code === '23505' ? await previo() : null;
      if (p) return rep(p);
      throw e;
    }
  });

  app.get('/fincas/:id/ingresos', {
    schema: { tags: ['ingresos'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }), response: { 200: z.array(IngresoSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? sumarDias(hasta, -364);
    const { rows } = await db.query(
      `SELECT i.*, u.nombre AS autor, t.nombre AS tercero, l.codigo AS lote, a.ide, p.codigo AS potrero FROM ingreso i JOIN usuario u ON u.id = i.autor_id
         LEFT JOIN tercero t ON t.id = i.tercero_id LEFT JOIN lote l ON l.id = i.lote_id LEFT JOIN animal a ON a.id = i.animal_id LEFT JOIN potrero p ON p.id = i.potrero_id
        WHERE i.finca_id = $1 AND i.fecha BETWEEN $2 AND $3 ORDER BY i.fecha DESC, i.registrado_en DESC LIMIT 500`, [ctx.fincaId, desde, hasta]);
    return rows.map((i) => ({
      id: i.id, fecha: dia(i.fecha)!, concepto: i.concepto, descripcion: i.descripcion, montoCentavos: Number(i.monto_centavos), cantidad: n(i.cantidad), unidad: i.unidad,
      tercero: i.tercero, documento: i.documento, atribucion: i.lote ? `Lote ${i.lote}` : i.ide ? `Animal ${i.ide}` : i.potrero ? `Potrero ${i.potrero}` : null,
      estado: i.estado, anulacionMotivo: i.anulacion_motivo, autor: i.autor,
    }));
  });

  app.post('/ingresos/:id/anular', {
    schema: { tags: ['ingresos'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const i = (await tx.query('SELECT * FROM ingreso WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!i) throw noEncontrado('Ingreso no encontrado.');
      const ctx: ContextoFinca = await contextoFinca(tx, usuarioId, i.finca_id).catch(() => { throw noEncontrado('Ingreso no encontrado.'); });
      exigirEscritura(ctx, 'finanzas');
      if (i.estado === 'anulado') throw conflicto('ya_anulado', 'El ingreso ya está anulado.');
      await tx.query(`UPDATE ingreso SET estado = 'anulado', anulacion_motivo = $2, anulado_por = $3, anulado_en = now() WHERE id = $1`, [i.id, req.body.motivo, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ingresos', accion: 'anular_ingreso', entidad: 'ingreso', entidadId: i.id, anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulado' }, motivo: req.body.motivo });
      return { ok: true };
    });
  });

  app.get('/fincas/:id/ingresos/resumen', {
    schema: {
      tags: ['ingresos'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }),
      response: { 200: z.object({
        desde: z.string(), hasta: z.string(), totalCentavos: z.number(), ventasAnimalesCentavos: z.number(), gastosVentaCentavos: z.number(), animalesVendidos: z.number(), otrosCentavos: z.number(),
        porConcepto: z.array(z.object({ concepto: z.string(), centavos: z.number(), registros: z.number() })),
      }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? `${hasta.slice(0, 8)}01`;
    if (desde > hasta) throw invalido('periodo_invalido', 'El inicio del período es posterior al final.');
    return resumenIngresos(db, ctx.fincaId, desde, hasta);
  });
}
