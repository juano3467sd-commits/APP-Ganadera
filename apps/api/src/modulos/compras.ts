/**
 * Compras de animales (§15) y terceros (vendedores y compradores).
 * - Solo propietario, copropietario, gerente y administrador (`compras_ventas`); anular exige `compras_ventas:aprobar`.
 * - Una compra crea los animales (origen "comprado") en una sola transacción: todo o nada. Repetirla no duplica.
 * - Valoración por kg vivo, arroba (12,5 kg) o precio total; transporte y otros gastos se reparten por animal y quedan congelados.
 * - El historial del animal registra el alta con la compra, sin precios (D-052).
 */
import { z } from 'zod';
import { TIPOS_TERCERO, diaLocal, puede, sumarDias, uuidv7, valorarAnimales } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { crearAnimal } from './animales';
import { cerrarPertenencia, loteEnFinca, ubicarEnLote, zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const centavos = z.number().int().min(0).max(1e13);
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const TerceroEntrada = z.object({
  tipo: z.enum(TIPOS_TERCERO), nombre: z.string().trim().min(2).max(160), documento: z.string().trim().max(30).nullish(),
  telefono: z.string().trim().max(30).nullish(), municipio: z.string().trim().max(80).nullish(), observaciones: z.string().trim().max(500).nullish(),
});
const TerceroSalida = z.object({ id: z.string(), tipo: z.string(), nombre: z.string(), documento: z.string().nullable(), telefono: z.string().nullable(), municipio: z.string().nullable(), activo: z.boolean() });
const tercero = (t: Record<string, any>) => ({ id: t.id, tipo: t.tipo, nombre: t.nombre, documento: t.documento, telefono: t.telefono, municipio: t.municipio, activo: t.activo });

const AnimalCompra = z.object({
  ide: z.string().trim().min(1).max(7).nullish(), idv: z.string().trim().max(120).nullish(), rfid: z.string().trim().max(20).nullish(),
  sexo: z.enum(['M', 'H']), castrado: z.boolean().default(false), razaId: uuid.nullish(), cruce: z.string().trim().max(120).nullish(),
  fechaNacimiento: fecha.nullish(), fechaNacimientoEstimada: z.boolean().default(false), pesoKg: z.number().positive().max(2000).nullish(),
});
const CompraEntrada = z.object({
  operationId: uuid, fecha, terceroId: uuid, modalidad: z.enum(['kg', 'arroba', 'total']),
  precioUnitarioCentavos: centavos.positive().nullish().describe('Por kg o por arroba según la modalidad'),
  precioTotalCentavos: centavos.positive().nullish().describe('Total de los animales (modalidad total)'),
  transporteCentavos: centavos.default(0), otrosGastosCentavos: centavos.default(0), otrosGastosDetalle: z.string().trim().max(300).nullish(),
  documento: z.string().trim().max(60).nullish(), loteId: uuid.nullish(), observaciones: z.string().trim().max(500).nullish(),
  animales: z.array(AnimalCompra).min(1).max(500),
});
type DatosCompra = z.infer<typeof CompraEntrada>;

const CompraResumen = z.object({
  id: z.string(), fecha: z.string(), vendedor: z.string(), vendedorTipo: z.string(), modalidad: z.string(), precioUnitarioCentavos: z.number().nullable(),
  totalAnimalesCentavos: z.number(), transporteCentavos: z.number(), otrosGastosCentavos: z.number(), totalCentavos: z.number(),
  animales: z.number(), pesoTotalKg: z.number().nullable(), documento: z.string().nullable(), lote: z.string().nullable(),
  estado: z.string(), anulacionMotivo: z.string().nullable(), autor: z.string(), registradoEn: z.string(),
});
const resumenCompra = (c: Record<string, any>) => ({
  id: c.id, fecha: dia(c.fecha)!, vendedor: c.vendedor, vendedorTipo: c.vendedor_tipo, modalidad: c.modalidad, precioUnitarioCentavos: n(c.precio_unitario_centavos),
  totalAnimalesCentavos: Number(c.total_animales_centavos), transporteCentavos: Number(c.transporte_centavos), otrosGastosCentavos: Number(c.otros_gastos_centavos),
  totalCentavos: Number(c.total_animales_centavos) + Number(c.transporte_centavos) + Number(c.otros_gastos_centavos),
  animales: c.animales, pesoTotalKg: n(c.peso_total_kg), documento: c.documento, lote: c.lote, estado: c.estado, anulacionMotivo: c.anulacion_motivo, autor: c.autor,
  registradoEn: c.registrado_en.toISOString(),
});
const SELECT_COMPRA = `SELECT c.*, t.nombre AS vendedor, t.tipo AS vendedor_tipo, u.nombre AS autor, l.codigo AS lote
  FROM compra_animales c JOIN tercero t ON t.id = c.tercero_id JOIN usuario u ON u.id = c.autor_id LEFT JOIN lote l ON l.id = c.lote_id`;

async function registrarCompra(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosCompra) {
  exigirEscritura(ctx, 'compras_ventas');
  exigirEscritura(ctx, 'animales');
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (d.fecha > hoy) throw invalido('fecha_futura', 'La fecha de la compra no puede estar en el futuro.');
  const t = (await tx.query('SELECT * FROM tercero WHERE id = $1', [d.terceroId])).rows[0];
  if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Vendedor no encontrado.');
  if (!t.activo) throw invalido('tercero_inactivo', 'El vendedor está desactivado.');
  if (d.modalidad === 'total' && d.precioUnitarioCentavos) throw invalido('precio_invalido', 'Con precio total no se indica precio por kilogramo ni por arroba.');
  if (d.modalidad !== 'total' && d.precioTotalCentavos) throw invalido('precio_invalido', 'Con precio por kilogramo o arroba el total se calcula; no lo indique.');
  const ides = d.animales.map((a) => a.ide?.trim()).filter(Boolean) as string[];
  if (new Set(ides.map((i) => i.toUpperCase())).size !== ides.length) throw invalido('ide_repetido', 'Hay un IDE repetido en la compra.');
  const v = valorarAnimales({
    modalidad: d.modalidad, precioUnitarioCentavos: d.precioUnitarioCentavos, precioTotalCentavos: d.precioTotalCentavos,
    pesosKg: d.animales.map((a) => a.pesoKg ?? null), gastosCentavos: d.transporteCentavos + d.otrosGastosCentavos,
  });
  if ('error' in v) throw invalido('valoracion_invalida', v.error);
  let lote: Record<string, any> | null = null;
  if (d.loteId) {
    const l = await loteEnFinca(tx, d.loteId);
    if (l.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
    if (l.estado !== 'activo') throw invalido('lote_cerrado', `El lote ${l.codigo} está cerrado.`);
    lote = l;
  }
  const id = uuidv7();
  await tx.query(
    `INSERT INTO compra_animales (id, cuenta_id, finca_id, fecha, tercero_id, modalidad, precio_unitario_centavos, total_animales_centavos, transporte_centavos,
       otros_gastos_centavos, otros_gastos_detalle, documento, lote_id, observaciones, animales, peso_total_kg, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [id, ctx.cuentaId, ctx.fincaId, d.fecha, t.id, d.modalidad, d.modalidad === 'total' ? null : d.precioUnitarioCentavos, v.totalAnimalesCentavos, d.transporteCentavos,
      d.otrosGastosCentavos, d.otrosGastosDetalle ?? null, d.documento ?? null, lote?.id ?? null, d.observaciones ?? null, d.animales.length, v.pesoTotalKg, usuarioId, d.operationId]);
  const advertencias: string[] = [];
  const creados: { id: string; ide: string | null }[] = [];
  for (const [i, a] of d.animales.entries()) {
    let r;
    try {
      r = await crearAnimal(tx, ctx, usuarioId, {
        ide: a.ide ?? null, idv: a.idv ?? null, rfid: a.rfid ?? null, sexo: a.sexo, castrado: a.castrado, razaId: a.razaId ?? null, cruce: a.cruce ?? null,
        fechaNacimiento: a.fechaNacimiento ?? null, fechaNacimientoEstimada: a.fechaNacimientoEstimada, origen: 'comprado', fechaIngreso: d.fecha,
        pesoIngresoKg: a.pesoKg ?? null, compraId: id,
      }, `Compra a ${t.nombre}`);
    } catch (e) {
      (e as Error).message = `Animal ${i + 1}${a.ide ? ` (IDE ${a.ide})` : ''}: ${(e as Error).message}`;
      throw e;
    }
    creados.push({ id: r.fila.id, ide: r.fila.ide });
    await tx.query('INSERT INTO compra_animal_detalle (compra_id, animal_id, peso_kg, precio_centavos, gastos_centavos) VALUES ($1,$2,$3,$4,$5)',
      [id, r.fila.id, a.pesoKg ?? null, v.precios[i], v.gastos[i]]);
  }
  const sinIde = creados.filter((c) => !c.ide).length;
  if (sinIde) advertencias.push(`${sinIde} animal${sinIde === 1 ? '' : 'es'} sin IDE: complete la identificación para pesarlos, ubicarlos en un lote y registrar actividades.`);
  if (lote) {
    const conIde = creados.filter((c) => c.ide).map((c) => c.id);
    if (conIde.length) await ubicarEnLote(tx, ctx, usuarioId, { loteId: lote.id, animalIds: conIde, ocurridoEn: `${d.fecha}T12:00:00Z`, motivo: 'Ingreso por compra', origen: 'compra' });
  }
  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'compras', accion: 'registrar_compra', entidad: 'compra_animales', entidadId: id,
    nuevos: { ...d, totalAnimalesCentavos: v.totalAnimalesCentavos, totalCentavos: v.totalCentavos, animalIds: creados.map((c) => c.id) }, operationId: d.operationId,
  });
  return { id, animales: creados, totalCentavos: v.totalCentavos, precioKgEfectivoCentavos: v.precioKgEfectivoCentavos, advertencias };
}

export function rutasCompras(app: App, { db }: Contexto) {
  // ---------- Terceros (por cuenta; se consultan desde una finca para resolver permisos) ----------
  app.get('/fincas/:id/terceros', {
    schema: { tags: ['compras'], params: z.object({ id: uuid }), querystring: z.object({ todos: z.coerce.boolean().optional() }), response: { 200: z.array(TerceroSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'compras_ventas', 'leer');
    const { rows } = await db.query(`SELECT * FROM tercero WHERE cuenta_id = $1 ${req.query.todos ? '' : 'AND activo'} ORDER BY lower(nombre)`, [ctx.cuentaId]);
    return rows.map(tercero);
  });

  app.post('/fincas/:id/terceros', {
    schema: { tags: ['compras'], params: z.object({ id: uuid }), body: TerceroEntrada, response: { 201: TerceroSalida } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const t = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'compras_ventas');
      const ya = (await tx.query('SELECT 1 FROM tercero WHERE cuenta_id = $1 AND tipo = $2 AND lower(trim(nombre)) = lower(trim($3))', [ctx.cuentaId, b.tipo, b.nombre])).rows[0];
      if (ya) throw conflicto('tercero_duplicado', `Ya existe "${b.nombre}" de ese tipo.`);
      const id = uuidv7();
      const { rows } = await tx.query(
        'INSERT INTO tercero (id, cuenta_id, tipo, nombre, documento, telefono, municipio, observaciones, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
        [id, ctx.cuentaId, b.tipo, b.nombre, b.documento ?? null, b.telefono ?? null, b.municipio ?? null, b.observaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'compras', accion: 'crear_tercero', entidad: 'tercero', entidadId: id, nuevos: { tipo: b.tipo, nombre: b.nombre } });
      return rows[0];
    });
    return reply.status(201).send(tercero(t));
  });

  // ---------- Compras ----------
  app.post('/fincas/:id/compras-animales', {
    schema: {
      tags: ['compras'], params: z.object({ id: uuid }), body: CompraEntrada,
      response: { 201: z.object({ id: z.string(), animales: z.array(z.object({ id: z.string(), ide: z.string().nullable() })), totalCentavos: z.number(), precioKgEfectivoCentavos: z.number().nullable(), advertencias: z.array(z.string()), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const previo = async () => (await db.query('SELECT id, autor_id, finca_id FROM compra_animales WHERE operation_id = $1', [req.body.operationId])).rows[0];
    const repetida = async (p: Record<string, any>) => {
      if (p.autor_id !== usuarioId || p.finca_id !== req.params.id) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
      const c = (await db.query(`${SELECT_COMPRA} WHERE c.id = $1`, [p.id])).rows[0];
      const as = (await db.query('SELECT a.id, a.ide FROM compra_animal_detalle d JOIN animal a ON a.id = d.animal_id WHERE d.compra_id = $1 ORDER BY a.id', [p.id])).rows;
      const r = resumenCompra(c);
      return reply.status(201).send({ id: p.id, animales: as.map((a) => ({ id: a.id, ide: a.ide })), totalCentavos: r.totalCentavos, precioKgEfectivoCentavos: r.pesoTotalKg ? Math.round(r.totalCentavos / r.pesoTotalKg) : null, advertencias: [], repetida: true });
    };
    const ya = await previo();
    if (ya) return repetida(ya);
    try {
      const r = await enTransaccion(db, async (tx) => registrarCompra(tx, await contextoFinca(tx, usuarioId, req.params.id), usuarioId, req.body));
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      const p = (e as { code?: string }).code === '23505' ? await previo() : null;
      if (p) return repetida(p);
      throw e;
    }
  });

  app.get('/fincas/:id/compras-animales', {
    schema: { tags: ['compras'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }), response: { 200: z.array(CompraResumen) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'compras_ventas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? sumarDias(hasta, -364);
    const { rows } = await db.query(`${SELECT_COMPRA} WHERE c.finca_id = $1 AND c.fecha BETWEEN $2 AND $3 ORDER BY c.fecha DESC, c.registrado_en DESC LIMIT 500`, [ctx.fincaId, desde, hasta]);
    return rows.map(resumenCompra);
  });

  app.get('/compras-animales/:id', {
    schema: {
      tags: ['compras'], params: z.object({ id: uuid }),
      response: { 200: CompraResumen.extend({
        otrosGastosDetalle: z.string().nullable(), observaciones: z.string().nullable(), puedeAnular: z.boolean(),
        detalle: z.array(z.object({ animalId: z.string(), ide: z.string().nullable(), idv: z.string().nullable(), sexo: z.string(), estado: z.string(), pesoKg: z.number().nullable(), precioCentavos: z.number(), gastosCentavos: z.number(), costoCentavos: z.number() })),
      }) },
    },
  }, async (req) => {
    const c = (await db.query(`${SELECT_COMPRA} WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!c) throw noEncontrado('Compra no encontrada.');
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, c.finca_id).catch(() => { throw noEncontrado('Compra no encontrada.'); });
    exigir(ctx, 'compras_ventas', 'leer');
    const det = (await db.query(
      `SELECT d.*, a.ide, a.idv, a.sexo, a.estado FROM compra_animal_detalle d JOIN animal a ON a.id = d.animal_id WHERE d.compra_id = $1 ORDER BY a.id`, [c.id])).rows;
    return {
      ...resumenCompra(c), otrosGastosDetalle: c.otros_gastos_detalle, observaciones: c.observaciones,
      puedeAnular: c.estado === 'vigente' && puede(ctx.permisos, 'compras_ventas', 'aprobar') && !ctx.archivada,
      detalle: det.map((x) => ({ animalId: x.animal_id, ide: x.ide, idv: x.idv, sexo: x.sexo, estado: x.estado, pesoKg: n(x.peso_kg), precioCentavos: Number(x.precio_centavos), gastosCentavos: Number(x.gastos_centavos), costoCentavos: Number(x.precio_centavos) + Number(x.gastos_centavos) })),
    };
  });

  /**
   * Anular una compra registrada por error: solo si sus animales no tienen historia propia después del ingreso
   * (solo el alta, el pesaje de ingreso, la identificación y la ubicación). Los animales quedan en estado "otro"
   * con el motivo; no se borran (§8.3).
   */
  app.post('/compras-animales/:id/anular', {
    schema: { tags: ['compras'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ ok: z.boolean(), animales: z.number() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const c = (await tx.query('SELECT * FROM compra_animales WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!c) throw noEncontrado('Compra no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Compra no encontrada.'); });
      exigirEscritura(ctx, 'compras_ventas', 'aprobar');
      if (c.estado !== 'vigente') throw conflicto('ya_anulada', 'La compra ya está anulada.');
      const ids = (await tx.query('SELECT animal_id FROM compra_animal_detalle WHERE compra_id = $1 ORDER BY animal_id', [c.id])).rows.map((r) => r.animal_id as string);
      const animales = (await tx.query('SELECT * FROM animal WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])).rows;
      const conHistoria = (await tx.query(
        `SELECT DISTINCT a.ide FROM evento_animal e JOIN animal a ON a.id = e.animal_id
          WHERE e.animal_id = ANY($1::uuid[]) AND e.tipo NOT IN ('alta', 'pesaje', 'identificacion', 'ubicacion')`, [ids])).rows;
      const otrosPesajes = (await tx.query(
        `SELECT a.ide FROM evento_animal e JOIN animal a ON a.id = e.animal_id WHERE e.animal_id = ANY($1::uuid[]) AND e.tipo = 'pesaje'
          GROUP BY a.ide HAVING count(*) > 1`, [ids])).rows;
      const inactivos = animales.filter((a) => a.estado !== 'activo');
      const bloqueo = [...conHistoria, ...otrosPesajes].map((r) => r.ide ?? 'sin IDE');
      if (bloqueo.length || inactivos.length) {
        throw conflicto('animales_con_historia', `No se puede anular: ${[...new Set([...bloqueo, ...inactivos.map((a) => a.ide ?? 'sin IDE')])].join(', ')} ya tienen registros o cambios de estado posteriores a la compra. Corrija cada animal desde su ficha.`);
      }
      await tx.query(`UPDATE compra_animales SET estado = 'anulada', anulacion_motivo = $2, anulado_por = $3, anulado_en = now() WHERE id = $1`, [c.id, req.body.motivo, usuarioId]);
      const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
      const ahora = new Date().toISOString();
      const motivo = `Compra anulada: ${req.body.motivo}`;
      for (const a of animales) {
        await tx.query(`UPDATE animal SET estado = 'otro', estado_motivo = $2, estado_fecha = $3, version = version + 1, actualizado_en = now() WHERE id = $1`, [a.id, motivo, hoy]);
        await tx.query(
          `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'cambio_estado',$5,$5,$6,$7,$8)`,
          [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, ahora, JSON.stringify({ anterior: 'activo', nuevo: 'otro', compraId: c.id }), usuarioId, motivo]);
        await cerrarPertenencia(tx, ctx, usuarioId, { animalId: a.id, ocurridoEn: ahora, motivo: 'compra anulada' });
      }
      await auditar(tx, {
        cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'compras', accion: 'anular_compra', entidad: 'compra_animales', entidadId: c.id,
        anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulada', animalIds: ids }, motivo: req.body.motivo, aprobadorId: usuarioId,
      });
      return { ok: true, animales: animales.length };
    });
  });
}
