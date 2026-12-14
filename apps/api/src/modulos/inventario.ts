/**
 * Rutas de inventario de insumos por finca (§14). Cantidades: `inventario_cantidades` (veterinario y operario consultan);
 * costos: `inventario_costos` (solo dirección). Compras con costo, entradas sin costo, salidas manuales y ajustes por
 * conteo físico, cada una con identificador de operación (repetirla no duplica).
 */
import { z } from 'zod';
import { bajoMinimo, puede, uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { aplicarMovimiento, itemDeFinca, type Movimiento } from './inventario-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const UNIDAD = z.enum(['kg', 'g', 'l', 'ml', 'unidad', 'dosis']);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const ItemSalida = z.object({
  id: z.string(), tipo: z.string(), nombre: z.string(), unidad: z.string(), alimentoId: z.string().nullable(), productoId: z.string().nullable(),
  stockMinimo: z.number().nullable(), existencia: z.number(), bajoMinimo: z.boolean(), activo: z.boolean(), version: z.number(),
  costoPromedioCentavos: z.number().nullable(), valorCentavos: z.number().nullable(),
});
const MovSalida = z.object({
  id: z.string(), tipo: z.string(), cantidad: z.number(), existenciaResultante: z.number(), costoCentavos: z.number().nullable(), costoPromedioResultante: z.number().nullable(),
  proveedor: z.string().nullable(), documento: z.string().nullable(), motivo: z.string().nullable(), ocurridoEn: z.string(), registradoEn: z.string(), autor: z.string(),
  origen: z.string().nullable(),
});
const MovResultado = z.object({ movimientoId: z.string(), existencia: z.number(), advertencias: z.array(z.string()), repetida: z.boolean() });

function salidaItem(it: Record<string, any>, costos: boolean) {
  const existencia = Number(it.existencia);
  const prom = n(it.costo_promedio_centavos);
  return {
    id: it.id, tipo: it.tipo, nombre: it.nombre, unidad: it.unidad, alimentoId: it.alimento_id, productoId: it.producto_id,
    stockMinimo: n(it.stock_minimo), existencia, bajoMinimo: bajoMinimo(existencia, n(it.stock_minimo)), activo: it.activo, version: it.version,
    costoPromedioCentavos: costos ? prom : null, valorCentavos: costos && prom !== null ? Math.round(Math.max(existencia, 0) * prom) : null,
  };
}
const instante = (dia: string) => `${dia}T12:00:00Z`;

export function rutasInventario(app: App, { db }: Contexto) {
  app.get('/fincas/:id/inventario', {
    schema: { tags: ['inventario'], params: z.object({ id: uuid }), querystring: z.object({ todos: z.coerce.boolean().default(false) }), response: { 200: z.array(ItemSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'inventario_cantidades', 'leer');
    const { rows } = await db.query('SELECT * FROM item_inventario WHERE finca_id = $1 AND ($2 OR activo) ORDER BY tipo, lower(nombre)', [ctx.fincaId, req.query.todos]);
    return rows.map((r) => salidaItem(r, puede(ctx.permisos, 'inventario_costos', 'leer')));
  });

  app.post('/fincas/:id/inventario', {
    schema: {
      tags: ['inventario'], params: z.object({ id: uuid }),
      body: z.object({ tipo: z.enum(['alimento', 'medicamento', 'insumo']), alimentoId: uuid.nullish(), productoId: uuid.nullish(), nombre: z.string().trim().min(1).max(120).nullish(), unidad: UNIDAD.nullish(), stockMinimo: z.number().min(0).max(1e7).nullish() }),
      response: { 201: ItemSalida },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'inventario_cantidades');
      let nombre = b.nombre ?? null, unidad = b.unidad ?? null, alimentoId: string | null = null, productoId: string | null = null;
      if (b.tipo === 'alimento') {
        const al = b.alimentoId ? (await tx.query('SELECT * FROM alimento WHERE id = $1 AND cuenta_id = $2', [b.alimentoId, ctx.cuentaId])).rows[0] : null;
        if (!al) throw noEncontrado('Alimento no encontrado en el catálogo.');
        nombre = al.nombre; unidad = al.unidad; alimentoId = al.id; // la unidad del alimento: el consumo se descuenta sin conversiones
      } else if (b.tipo === 'medicamento') {
        const p = b.productoId ? (await tx.query('SELECT * FROM producto_veterinario WHERE id = $1 AND cuenta_id = $2', [b.productoId, ctx.cuentaId])).rows[0] : null;
        if (!p) throw noEncontrado('Producto veterinario no encontrado en el catálogo.');
        nombre = p.nombre_comercial; productoId = p.id;
        if (!unidad) throw invalido('unidad_obligatoria', 'Indique la unidad en que se lleva el inventario (ml, dosis, unidad…).');
      } else if (!nombre || !unidad) throw invalido('datos_incompletos', 'Indique nombre y unidad del insumo.');
      const dup = (await tx.query(
        'SELECT 1 FROM item_inventario WHERE finca_id = $1 AND (lower(nombre) = lower($2) OR alimento_id = $3 OR producto_id = $4)', [ctx.fincaId, nombre, alimentoId, productoId])).rowCount;
      if (dup) throw conflicto('insumo_duplicado', `${nombre} ya está en el inventario de la finca.`);
      const id = uuidv7();
      const it = (await tx.query(
        `INSERT INTO item_inventario (id, cuenta_id, finca_id, tipo, alimento_id, producto_id, nombre, unidad, stock_minimo, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [id, ctx.cuentaId, ctx.fincaId, b.tipo, alimentoId, productoId, nombre, unidad, b.stockMinimo ?? null, usuarioId])).rows[0];
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'inventario', accion: 'crear_insumo', entidad: 'item_inventario', entidadId: id, nuevos: it });
      return salidaItem(it, puede(ctx.permisos, 'inventario_costos', 'leer'));
    });
    return reply.status(201).send(r);
  });

  app.patch('/inventario/:itemId', {
    schema: { tags: ['inventario'], params: z.object({ itemId: uuid }), body: z.object({ version: z.number().int(), stockMinimo: z.number().min(0).max(1e7).nullish(), activo: z.boolean().optional() }), response: { 200: ItemSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const it = await itemDeFinca(tx, req.params.itemId, true);
      const ctx = await contextoFinca(tx, usuarioId, it.finca_id).catch(() => { throw noEncontrado('Insumo no encontrado.'); });
      exigirEscritura(ctx, 'inventario_cantidades');
      if (it.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona modificó el insumo. Revise los datos actuales.');
      const nuevo = (await tx.query('UPDATE item_inventario SET stock_minimo = $2, activo = $3, version = version + 1 WHERE id = $1 RETURNING *',
        [it.id, req.body.stockMinimo === undefined ? it.stock_minimo : req.body.stockMinimo, req.body.activo ?? it.activo])).rows[0];
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'inventario', accion: 'editar_insumo', entidad: 'item_inventario', entidadId: it.id, anteriores: it, nuevos: nuevo });
      return salidaItem(nuevo, puede(ctx.permisos, 'inventario_costos', 'leer'));
    });
  });

  /** Ejecuta un movimiento manual con idempotencia por operationId. */
  async function movimientoManual(usuarioId: string, itemId: string, operationId: string, permiso: (ctx: ContextoFinca) => void, armar: () => Movimiento) {
    const previo = async () => (await db.query('SELECT id, existencia_resultante, autor_id FROM movimiento_inventario WHERE operation_id = $1', [operationId])).rows[0];
    const ya = await previo();
    if (ya) {
      if (ya.autor_id !== usuarioId) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
      return { movimientoId: ya.id, existencia: Number(ya.existencia_resultante), advertencias: [], repetida: true };
    }
    try {
      return await enTransaccion(db, async (tx) => {
        const it = await itemDeFinca(tx, itemId, true);
        const ctx = await contextoFinca(tx, usuarioId, it.finca_id).catch(() => { throw noEncontrado('Insumo no encontrado.'); });
        permiso(ctx);
        if (!it.activo) throw conflicto('insumo_inactivo', `${it.nombre} está desactivado.`);
        const m = armar();
        const r = await aplicarMovimiento(tx, ctx, usuarioId, it, { ...m, operationId });
        await auditar(tx, {
          cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'inventario', accion: `movimiento_${m.tipo}`, entidad: 'movimiento_inventario', entidadId: r.id,
          nuevos: { item: it.nombre, tipo: m.tipo, cantidad: m.cantidad ?? m.contado, costoTotalCentavos: m.costoTotalCentavos ?? null, proveedor: m.proveedor ?? null, documento: m.documento ?? null },
          motivo: m.motivo ?? null, operationId,
        });
        return { movimientoId: r.id, existencia: r.existencia, advertencias: r.advertencias, repetida: false };
      });
    } catch (e) {
      const p = (e as { code?: string }).code === '23505' ? await previo() : null;
      if (p) return { movimientoId: p.id, existencia: Number(p.existencia_resultante), advertencias: [], repetida: true };
      throw e;
    }
  }

  app.post('/inventario/:itemId/entradas', {
    schema: {
      tags: ['inventario'], params: z.object({ itemId: uuid }),
      body: z.object({
        operationId: uuid, tipo: z.enum(['compra', 'entrada']), cantidad: z.number().positive().max(1e7), costoTotalCentavos: z.number().int().min(0).max(1e13).nullish(),
        proveedor: z.string().trim().max(120).nullish(), documento: z.string().trim().max(60).nullish(), fecha, motivo: z.string().trim().max(500).nullish(),
      }),
      response: { 201: MovResultado },
    },
  }, async (req, reply) => {
    const b = req.body;
    const r = await movimientoManual(usuarioDe(req).usuarioId, req.params.itemId, b.operationId, (ctx) => {
      exigirEscritura(ctx, 'inventario_cantidades');
      // Una compra lleva costo: solo quien maneja costos de inventario (§5.1).
      if (b.tipo === 'compra' || b.costoTotalCentavos != null) exigirEscritura(ctx, 'inventario_costos');
      if (b.tipo === 'compra' && b.costoTotalCentavos == null) throw invalido('costo_obligatorio', 'Una compra lleva su costo total.');
      if (b.tipo === 'entrada' && !b.motivo) throw invalido('motivo_obligatorio', 'Indique el motivo de la entrada sin compra (donación, sobrante, devolución…).');
      if (b.fecha > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw invalido('fecha_futura', 'La fecha no puede estar en el futuro.');
    }, () => ({ tipo: b.tipo, sentido: 'entrada', cantidad: b.cantidad, costoTotalCentavos: b.tipo === 'compra' ? b.costoTotalCentavos ?? null : null, proveedor: b.proveedor, documento: b.documento, motivo: b.motivo, ocurridoEn: instante(b.fecha) }));
    return reply.status(201).send(r);
  });

  app.post('/inventario/:itemId/salidas', {
    schema: {
      tags: ['inventario'], params: z.object({ itemId: uuid }),
      body: z.object({ operationId: uuid, cantidad: z.number().positive().max(1e7), fecha, motivo: z.string().trim().min(3).max(500) }),
      response: { 201: MovResultado },
    },
  }, async (req, reply) => {
    const b = req.body;
    const r = await movimientoManual(usuarioDe(req).usuarioId, req.params.itemId, b.operationId, (ctx) => exigirEscritura(ctx, 'inventario_cantidades'),
      () => ({ tipo: 'salida', sentido: 'salida', cantidad: b.cantidad, motivo: b.motivo, ocurridoEn: instante(b.fecha) }));
    return reply.status(201).send(r);
  });

  app.post('/inventario/:itemId/ajustes', {
    schema: {
      tags: ['inventario'], params: z.object({ itemId: uuid }),
      body: z.object({ operationId: uuid, contado: z.number().min(0).max(1e7), fecha, motivo: z.string().trim().min(3).max(500) }),
      response: { 201: MovResultado },
    },
  }, async (req, reply) => {
    const b = req.body;
    const r = await movimientoManual(usuarioDe(req).usuarioId, req.params.itemId, b.operationId, (ctx) => exigirEscritura(ctx, 'inventario_cantidades'),
      () => ({ tipo: 'ajuste', sentido: 'ajuste', contado: b.contado, motivo: b.motivo, ocurridoEn: instante(b.fecha) }));
    return reply.status(201).send(r);
  });

  app.get('/inventario/:itemId/movimientos', {
    schema: { tags: ['inventario'], params: z.object({ itemId: uuid }), response: { 200: z.object({ item: ItemSalida, movimientos: z.array(MovSalida) }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const it = await itemDeFinca(db, req.params.itemId);
    const ctx = await contextoFinca(db, usuarioId, it.finca_id).catch(() => { throw noEncontrado('Insumo no encontrado.'); });
    exigir(ctx, 'inventario_cantidades', 'leer');
    const costos = puede(ctx.permisos, 'inventario_costos', 'leer');
    const { rows } = await db.query(
      `SELECT m.*, u.nombre AS autor, CASE WHEN m.registro_alimentacion_id IS NOT NULL THEN 'alimentacion' WHEN m.registro_medicamento_id IS NOT NULL THEN 'sanidad' END AS origen
         FROM movimiento_inventario m JOIN usuario u ON u.id = m.autor_id WHERE m.item_id = $1 ORDER BY m.registrado_en DESC, m.id DESC LIMIT 200`, [it.id]);
    return {
      item: salidaItem(it, costos),
      movimientos: rows.map((m) => ({
        id: m.id, tipo: m.tipo, cantidad: Number(m.cantidad), existenciaResultante: Number(m.existencia_resultante),
        costoCentavos: costos ? n(m.costo_centavos) : null, costoPromedioResultante: costos ? n(m.costo_promedio_resultante) : null,
        proveedor: costos ? m.proveedor : null, documento: costos ? m.documento : null, motivo: m.motivo, ocurridoEn: m.ocurrido_en.toISOString(), registradoEn: m.registrado_en.toISOString(),
        autor: m.autor, origen: m.origen,
      })),
    };
  });
}
