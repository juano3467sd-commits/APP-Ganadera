/**
 * Rutas del módulo sanitario (§11). Permisos por finca: sanidad (leer, editar) y protocolos (leer, editar).
 * Los costos de medicamentos solo se devuelven a quien puede leer finanzas (§5.1).
 */
import { z } from 'zod';
import { TIPOS_SANITARIOS, VIAS, calcularCategoria, cumpleCriterios, diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca, configCuenta, exigirApto } from './animales-servicio';
import { exigirFechaValida, loteEnFinca, zonaFinca } from './potreros-servicio';
import { crearEnfermedad, esAutoridadSanitaria, registrarSanitario, restriccionesAnimal, revertirInventarioSanitario, veCostos } from './sanidad-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const fechaHora = z.string().datetime({ offset: true });
const texto = (max: number) => z.string().trim().max(max).nullish();
const TipoSanitario = z.enum(TIPOS_SANITARIOS);
const Via = z.enum(VIAS);
const diaDe = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const iso = (v: Date | null) => (v ? v.toISOString() : null);

const Medicamento = z.object({
  productoId: uuid.nullish(),
  nombreComercial: texto(120),
  principioActivo: texto(120),
  presentacion: texto(120),
  dosis: texto(120).describe('Dosis indicada por el profesional (texto libre: la app no prescribe)'),
  via: Via.nullish(),
  loteProducto: texto(60),
  vencimiento: fecha.nullish(),
  retiroCarneDias: z.number().int().min(0).max(365).nullish(),
  retiroLecheDias: z.number().int().min(0).max(365).nullish(),
  costoCentavos: z.number().int().min(0).nullish().describe('Solo para quien puede consultar finanzas'),
  itemInventarioId: uuid.nullish().describe('Insumo del inventario de la finca que se descuenta'),
  cantidadInventario: z.number().positive().max(1e6).nullish().describe('Cantidad usada, en la unidad del insumo'),
});

export const RegistroSanitarioEntrada = z.object({
  id: uuid.optional(),
  operationId: uuid.optional(),
  tipo: TipoSanitario,
  alcance: z.enum(['individual', 'lote', 'seleccion']),
  loteId: uuid.nullish(),
  animalIds: z.array(uuid).max(2000).default([]),
  ocurridoEn: fechaHora,
  responsable: texto(120),
  profesional: texto(120),
  diagnostico: texto(500),
  observaciones: texto(2000),
  fechaFinTratamiento: fecha.nullish(),
  protocoloId: uuid.nullish(),
  medicamentos: z.array(Medicamento).max(20).default([]),
  enfermedad: z.object({ nombre: z.string().trim().min(2).max(120), estado: z.enum(['sospechada', 'confirmada']) }).nullish(),
});

const MedicamentoSalida = z.object({
  nombreComercial: z.string(), principioActivo: z.string().nullable(), presentacion: z.string().nullable(), dosis: z.string().nullable(),
  via: z.string().nullable(), loteProducto: z.string().nullable(), vencimiento: z.string().nullable(),
  retiroCarneDias: z.number(), retiroLecheDias: z.number(), costoCentavos: z.number().nullable().optional(),
});
const RegistroSalida = z.object({
  id: z.string(), fincaId: z.string(), tipo: z.string(), alcance: z.string(), lote: z.object({ id: z.string(), codigo: z.string() }).nullable(),
  protocolo: z.object({ id: z.string(), nombre: z.string() }).nullable(),
  ocurridoEn: z.string(), diaAplicacion: z.string(), registradoEn: z.string(), sincronizadoEn: z.string(),
  autor: z.object({ id: z.string(), nombre: z.string() }), responsable: z.string().nullable(), profesional: z.string().nullable(),
  diagnostico: z.string().nullable(), observaciones: z.string().nullable(), fechaFinTratamiento: z.string().nullable(),
  finalizadoEn: z.string().nullable(), estado: z.string(), anulacionMotivo: z.string().nullable(), version: z.number(),
  advertencias: z.array(z.string()), medicamentos: z.array(MedicamentoSalida),
  retiroCarneHasta: z.string().nullable(), retiroLecheHasta: z.string().nullable(),
  animales: z.array(z.object({ id: z.string(), ide: z.string().nullable() })), totalAnimales: z.number(),
});

async function salidaRegistros(db: Consultor, ctx: ContextoFinca, filas: Record<string, any>[], conAnimales: boolean) {
  if (!filas.length) return [];
  const ids = filas.map((r) => r.id);
  const costos = veCostos(ctx);
  const usuarios = new Map((await db.query('SELECT id, nombre FROM usuario WHERE id = ANY($1::uuid[])', [[...new Set(filas.map((r) => r.autor_id))]])).rows.map((u) => [u.id, u.nombre]));
  const lotes = new Map((await db.query('SELECT id, codigo FROM lote WHERE id = ANY($1::uuid[])', [filas.map((r) => r.lote_id).filter(Boolean)])).rows.map((l) => [l.id, l.codigo]));
  const protos = new Map((await db.query('SELECT id, nombre FROM protocolo_sanitario WHERE id = ANY($1::uuid[])', [filas.map((r) => r.protocolo_id).filter(Boolean)])).rows.map((p) => [p.id, p.nombre]));
  const meds = (await db.query('SELECT * FROM registro_medicamento WHERE registro_id = ANY($1::uuid[]) ORDER BY orden', [ids])).rows;
  const animales = (await db.query(
    `SELECT ra.registro_id, ra.retiro_carne_hasta, ra.retiro_leche_hasta, a.id, a.ide FROM registro_animal ra JOIN animal a ON a.id = ra.animal_id
      WHERE ra.registro_id = ANY($1::uuid[]) ORDER BY a.ide_normalizado`, [ids])).rows;
  return filas.map((r) => {
    const an = animales.filter((a) => a.registro_id === r.id);
    return {
      id: r.id, fincaId: r.finca_id, tipo: r.tipo, alcance: r.alcance,
      lote: r.lote_id ? { id: r.lote_id, codigo: lotes.get(r.lote_id) ?? '—' } : null,
      protocolo: r.protocolo_id ? { id: r.protocolo_id, nombre: protos.get(r.protocolo_id) ?? '—' } : null,
      ocurridoEn: r.ocurrido_en.toISOString(), diaAplicacion: diaDe(r.dia_aplicacion)!, registradoEn: r.registrado_en.toISOString(), sincronizadoEn: r.sincronizado_en.toISOString(),
      autor: { id: r.autor_id, nombre: usuarios.get(r.autor_id) ?? '—' }, responsable: r.responsable, profesional: r.profesional,
      diagnostico: r.diagnostico, observaciones: r.observaciones, fechaFinTratamiento: diaDe(r.fecha_fin_tratamiento),
      finalizadoEn: iso(r.finalizado_en), estado: r.estado, anulacionMotivo: r.anulacion_motivo, version: r.version, advertencias: r.advertencias,
      medicamentos: meds.filter((m) => m.registro_id === r.id).map((m) => ({
        nombreComercial: m.nombre_comercial, principioActivo: m.principio_activo, presentacion: m.presentacion, dosis: m.dosis, via: m.via,
        loteProducto: m.lote_producto, vencimiento: diaDe(m.vencimiento), retiroCarneDias: m.retiro_carne_dias, retiroLecheDias: m.retiro_leche_dias,
        ...(costos ? { costoCentavos: m.costo_centavos === null ? null : Number(m.costo_centavos) } : {}),
      })),
      retiroCarneHasta: diaDe(an[0]?.retiro_carne_hasta ?? null), retiroLecheHasta: diaDe(an[0]?.retiro_leche_hasta ?? null),
      animales: conAnimales ? an.map((a) => ({ id: a.id, ide: a.ide })) : [], totalAnimales: an.length,
    };
  });
}

const ProductoEntrada = z.object({
  nombreComercial: z.string().trim().min(2).max(120), principioActivo: texto(120), presentacion: texto(120), via: Via.nullish(),
  retiroCarneDias: z.number().int().min(0).max(365).default(0), retiroLecheDias: z.number().int().min(0).max(365).default(0),
});
const ProductoSalida = z.object({
  id: z.string(), nombreComercial: z.string(), principioActivo: z.string().nullable(), presentacion: z.string().nullable(), via: z.string().nullable(),
  retiroCarneDias: z.number(), retiroLecheDias: z.number(), activo: z.boolean(), version: z.number(),
});
const salidaProducto = (p: Record<string, any>) => ({
  id: p.id, nombreComercial: p.nombre_comercial, principioActivo: p.principio_activo, presentacion: p.presentacion, via: p.via,
  retiroCarneDias: p.retiro_carne_dias, retiroLecheDias: p.retiro_leche_dias, activo: p.activo, version: p.version,
});

const Criterios = z.object({
  sexo: z.enum(['M', 'H']).nullish(),
  categorias: z.array(z.string().max(40)).max(20).nullish(),
  edadMinMeses: z.number().int().min(0).max(400).nullish(),
  edadMaxMeses: z.number().int().min(0).max(400).nullish(),
  sistemas: z.array(z.enum(['cria', 'levante', 'ceba', 'mixto', 'otro'])).max(5).nullish(),
}).refine((c) => c.edadMinMeses == null || c.edadMaxMeses == null || c.edadMinMeses <= c.edadMaxMeses, 'La edad mínima no puede superar la máxima.');
const ProtocoloEntrada = z.object({
  nombre: z.string().trim().min(3).max(120), tipo: TipoSanitario, criterios: Criterios.default({}),
  productos: z.array(Medicamento.omit({ costoCentavos: true, loteProducto: true, vencimiento: true, itemInventarioId: true, cantidadInventario: true })).max(20).default([]),
  frecuenciaDias: z.number().int().min(1).max(3650).nullish(), indicaciones: texto(2000),
});
const ProtocoloSalida = z.object({
  id: z.string(), fincaId: z.string(), nombre: z.string(), tipo: z.string(), criterios: z.record(z.string(), z.unknown()),
  productos: z.array(z.record(z.string(), z.unknown())), frecuenciaDias: z.number().nullable(), indicaciones: z.string().nullable(), activo: z.boolean(), version: z.number(),
});
const salidaProtocolo = (p: Record<string, any>) => ({
  id: p.id, fincaId: p.finca_id, nombre: p.nombre, tipo: p.tipo, criterios: p.criterios, productos: p.productos,
  frecuenciaDias: p.frecuencia_dias, indicaciones: p.indicaciones, activo: p.activo, version: p.version,
});

const EnfermedadSalida = z.object({
  id: z.string(), animalId: z.string(), nombre: z.string(), estado: z.string(), detectadaEn: z.string(), confirmadaEn: z.string().nullable(),
  cerradaEn: z.string().nullable(), observaciones: z.string().nullable(), registroId: z.string().nullable(), version: z.number(),
});
const salidaEnfermedad = (e: Record<string, any>) => ({
  id: e.id, animalId: e.animal_id, nombre: e.nombre, estado: e.estado, detectadaEn: e.detectada_en.toISOString(), confirmadaEn: iso(e.confirmada_en),
  cerradaEn: iso(e.cerrada_en), observaciones: e.observaciones, registroId: e.registro_id, version: e.version,
});

async function ctxDeAnimal(db: Consultor, usuarioId: string, animalId: string) {
  const a = await animalDeFinca(db, animalId);
  const ctx = await contextoFinca(db, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
  return { a, ctx };
}

export async function rutasSanidad(app: App, { db }: Contexto) {
  // ------------------------------------------------------------ Catálogo de productos (por cuenta)
  app.get('/fincas/:id/productos-veterinarios', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), querystring: z.object({ todos: z.coerce.boolean().default(false) }), response: { 200: z.array(ProductoSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'sanidad', 'leer');
    const { rows } = await db.query(`SELECT * FROM producto_veterinario WHERE cuenta_id = $1 AND ($2 OR activo) ORDER BY lower(nombre_comercial)`, [ctx.cuentaId, req.query.todos]);
    return rows.map(salidaProducto);
  });

  app.post('/fincas/:id/productos-veterinarios', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), body: ProductoEntrada, response: { 201: ProductoSalida } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const p = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos', 'editar');
      const b = req.body;
      const dup = await tx.query(`SELECT 1 FROM producto_veterinario WHERE cuenta_id = $1 AND lower(nombre_comercial) = lower($2) AND coalesce(lower(presentacion), '') = coalesce(lower($3), '')`, [ctx.cuentaId, b.nombreComercial, b.presentacion ?? null]);
      if (dup.rowCount) throw conflicto('producto_duplicado', 'Ya existe ese producto con esa presentación en el catálogo.');
      const id = uuidv7();
      const r = await tx.query(
        `INSERT INTO producto_veterinario (id, cuenta_id, nombre_comercial, principio_activo, presentacion, via, retiro_carne_dias, retiro_leche_dias, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [id, ctx.cuentaId, b.nombreComercial, b.principioActivo ?? null, b.presentacion ?? null, b.via ?? null, b.retiroCarneDias, b.retiroLecheDias, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'sanidad', accion: 'crear_producto', entidad: 'producto_veterinario', entidadId: id, nuevos: b });
      return r.rows[0];
    });
    return reply.status(201).send(salidaProducto(p));
  });

  app.patch('/fincas/:id/productos-veterinarios/:productoId', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid, productoId: uuid }), body: ProductoEntrada.partial().extend({ version: z.number().int(), activo: z.boolean().optional() }), response: { 200: ProductoSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos', 'editar');
      const p = (await tx.query('SELECT * FROM producto_veterinario WHERE id = $1 AND cuenta_id = $2 FOR UPDATE', [req.params.productoId, ctx.cuentaId])).rows[0];
      if (!p) throw noEncontrado('Producto no encontrado.');
      if (p.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona actualizó el producto.');
      const b = req.body;
      const r = await tx.query(
        `UPDATE producto_veterinario SET nombre_comercial = $2, principio_activo = $3, presentacion = $4, via = $5, retiro_carne_dias = $6, retiro_leche_dias = $7, activo = $8, version = version + 1
          WHERE id = $1 RETURNING *`,
        [p.id, b.nombreComercial ?? p.nombre_comercial, b.principioActivo !== undefined ? b.principioActivo : p.principio_activo, b.presentacion !== undefined ? b.presentacion : p.presentacion,
          b.via !== undefined ? b.via : p.via, b.retiroCarneDias ?? p.retiro_carne_dias, b.retiroLecheDias ?? p.retiro_leche_dias, b.activo ?? p.activo]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'sanidad', accion: 'editar_producto', entidad: 'producto_veterinario', entidadId: p.id, anteriores: salidaProducto(p), nuevos: b });
      return salidaProducto(r.rows[0]);
    });
  });

  // ------------------------------------------------------------ Registros sanitarios
  app.post('/fincas/:id/sanidad', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }), body: RegistroSanitarioEntrada,
      response: { 201: z.object({ id: z.string(), animales: z.number(), advertencias: z.array(z.string()), retiroCarneHasta: z.string().nullable(), retiroLecheHasta: z.string().nullable(), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    try {
      const r = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        return registrarSanitario(tx, ctx, usuarioId, req.body);
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      // Reintento por falla de conexión (§19): devuelve el registro ya creado con el mismo operationId, sin duplicar.
      if (req.body.operationId) {
        const p = (await db.query('SELECT rs.id, rs.advertencias, (SELECT count(*)::int FROM registro_animal WHERE registro_id = rs.id) AS n FROM registro_sanitario rs WHERE operation_id = $1 AND autor_id = $2', [req.body.operationId, usuarioId])).rows[0];
        if (p) {
          const ra = (await db.query('SELECT retiro_carne_hasta, retiro_leche_hasta FROM registro_animal WHERE registro_id = $1 LIMIT 1', [p.id])).rows[0];
          return reply.status(201).send({ id: p.id, animales: p.n, advertencias: p.advertencias, retiroCarneHasta: diaDe(ra?.retiro_carne_hasta ?? null), retiroLecheHasta: diaDe(ra?.retiro_leche_hasta ?? null), repetida: true });
        }
      }
      throw e;
    }
  });

  app.get('/fincas/:id/sanidad', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }),
      querystring: z.object({ tipo: TipoSanitario.optional(), loteId: uuid.optional(), desde: fecha.optional(), hasta: fecha.optional(), incluirAnulados: z.coerce.boolean().default(false), limite: z.coerce.number().int().min(1).max(500).default(100) }),
      response: { 200: z.array(RegistroSalida) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'sanidad', 'leer');
    const q = req.query;
    const { rows } = await db.query(
      `SELECT * FROM registro_sanitario WHERE finca_id = $1 AND ($2::text IS NULL OR tipo = $2) AND ($3::uuid IS NULL OR lote_id = $3)
          AND ($4::date IS NULL OR dia_aplicacion >= $4) AND ($5::date IS NULL OR dia_aplicacion <= $5) AND ($6 OR estado = 'vigente')
        ORDER BY ocurrido_en DESC, id DESC LIMIT $7`,
      [ctx.fincaId, q.tipo ?? null, q.loteId ?? null, q.desde ?? null, q.hasta ?? null, q.incluirAnulados, q.limite]);
    return salidaRegistros(db, ctx, rows, false);
  });

  app.get('/sanidad/:id', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), response: { 200: RegistroSalida } },
  }, async (req) => {
    const r = (await db.query('SELECT * FROM registro_sanitario WHERE id = $1', [req.params.id])).rows[0];
    if (!r) throw noEncontrado('Registro no encontrado.');
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, r.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
    exigir(ctx, 'sanidad', 'leer');
    return (await salidaRegistros(db, ctx, [r], true))[0]!;
  });

  /** Anular: el autor o la dirección, con motivo. Cada evento individual queda corregido (no se borra) y el retiro deja de aplicar. */
  app.post('/sanidad/:id/anular', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ id: z.string(), estado: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const r = (await tx.query('SELECT * FROM registro_sanitario WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!r) throw noEncontrado('Registro no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, r.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
      exigirEscritura(ctx, 'sanidad', 'editar');
      const direccion = ctx.esTitular || ctx.roles.some((x) => ['propietario', 'copropietario', 'gerente', 'administrador'].includes(x));
      if (r.autor_id !== usuarioId && !direccion) throw prohibido('Solo quien hizo el registro o la dirección de la finca pueden anularlo.');
      if (r.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona actualizó el registro.');
      if (r.estado === 'anulado') throw conflicto('registro_anulado', 'El registro ya está anulado.');
      await tx.query(`UPDATE registro_sanitario SET estado = 'anulado', anulado_por = $2, anulado_en = now(), anulacion_motivo = $3, version = version + 1 WHERE id = $1`, [r.id, usuarioId, req.body.motivo]);
      await revertirInventarioSanitario(tx, ctx, usuarioId, r.id, req.body.motivo);
      const ahora = new Date().toISOString();
      for (const ra of (await tx.query('SELECT animal_id, evento_id FROM registro_animal WHERE registro_id = $1', [r.id])).rows) {
        await tx.query(
          `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, corrige_evento_id, motivo)
           VALUES ($1,$2,$3,$4,'correccion',$5,$5,$6,$7,$8,$9)`,
          [uuidv7(), r.cuenta_id, r.finca_id, ra.animal_id, ahora, JSON.stringify({ anulado: true, registroId: r.id }), usuarioId, ra.evento_id, req.body.motivo]);
      }
      await auditar(tx, { cuentaId: r.cuenta_id, fincaId: r.finca_id, usuarioId, modulo: 'sanidad', accion: 'anular', entidad: 'registro_sanitario', entidadId: r.id, anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulado' }, motivo: req.body.motivo });
      return { id: r.id as string, estado: 'anulado' };
    });
  });

  app.post('/sanidad/:id/finalizar', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), finalizadoEn: fechaHora.optional() }), response: { 200: z.object({ id: z.string(), finalizadoEn: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const r = (await tx.query('SELECT * FROM registro_sanitario WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!r) throw noEncontrado('Registro no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, r.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
      exigirEscritura(ctx, 'sanidad', 'editar');
      if (r.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona actualizó el registro.');
      if (r.estado === 'anulado') throw conflicto('registro_anulado', 'El registro está anulado.');
      if (r.finalizado_en) throw conflicto('ya_finalizado', 'El tratamiento ya fue finalizado.');
      const fin = req.body.finalizadoEn ?? new Date().toISOString();
      exigirFechaValida(fin);
      if (Date.parse(fin) < r.ocurrido_en.getTime()) throw invalido('cronologia_invalida', 'La finalización no puede ser anterior a la aplicación.');
      await tx.query('UPDATE registro_sanitario SET finalizado_en = $2, finalizado_por = $3, version = version + 1 WHERE id = $1', [r.id, fin, usuarioId]);
      await auditar(tx, { cuentaId: r.cuenta_id, fincaId: r.finca_id, usuarioId, modulo: 'sanidad', accion: 'finalizar_tratamiento', entidad: 'registro_sanitario', entidadId: r.id, nuevos: { finalizadoEn: fin } });
      return { id: r.id as string, finalizadoEn: new Date(fin).toISOString() };
    });
  });

  // ------------------------------------------------------------ Animal: historial sanitario, enfermedades y restricciones
  app.get('/animales/:id/sanidad', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), response: { 200: z.object({ registros: z.array(RegistroSalida), enfermedades: z.array(EnfermedadSalida) }) } },
  }, async (req) => {
    const { a, ctx } = await ctxDeAnimal(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'sanidad', 'leer');
    const regs = (await db.query(
      `SELECT rs.* FROM registro_sanitario rs JOIN registro_animal ra ON ra.registro_id = rs.id WHERE ra.animal_id = $1 ORDER BY rs.ocurrido_en DESC LIMIT 300`, [a.id])).rows;
    const salida = (await salidaRegistros(db, ctx, regs, false)).map((r) => ({ ...r, animales: [] }));
    const enf = (await db.query('SELECT * FROM enfermedad_animal WHERE animal_id = $1 ORDER BY detectada_en DESC', [a.id])).rows;
    return { registros: salida, enfermedades: enf.map(salidaEnfermedad) };
  });

  app.get('/animales/:id/restricciones', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }),
      response: { 200: z.object({ hoy: z.string(), restringido: z.boolean(), restricciones: z.array(z.object({ tipo: z.string(), mensaje: z.string(), hasta: z.string().nullable(), referenciaId: z.string() })) }) },
    },
  }, async (req) => {
    const { a, ctx } = await ctxDeAnimal(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'sanidad', 'leer');
    const r = await restriccionesAnimal(db, a.id);
    return { ...r, restringido: r.restricciones.length > 0 };
  });

  app.post('/animales/:id/enfermedades', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }),
      body: z.object({ nombre: z.string().trim().min(2).max(120), estado: z.enum(['sospechada', 'confirmada']).default('sospechada'), detectadaEn: fechaHora, observaciones: texto(2000) }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = await enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      exigirEscritura(ctx, 'sanidad', 'editar');
      exigirApto(a);
      exigirFechaValida(req.body.detectadaEn);
      if (req.body.estado === 'confirmada' && !esAutoridadSanitaria(ctx)) throw prohibido('Confirmar una enfermedad corresponde al veterinario o a la dirección. Regístrela como sospechada.');
      const nueva = await crearEnfermedad(tx, ctx, usuarioId, { animalId: a.id, ...req.body });
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'sanidad', accion: 'registrar_enfermedad', entidad: 'enfermedad_animal', entidadId: nueva, nuevos: req.body });
      return nueva;
    });
    return reply.status(201).send({ id });
  });

  /** Confirmar, descartar o dar por resuelta: veterinario o dirección. Cada cambio queda como evento en el historial. */
  app.patch('/enfermedades/:id', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }),
      body: z.object({ version: z.number().int(), estado: z.enum(['confirmada', 'descartada', 'resuelta']), fecha: fechaHora, observaciones: texto(2000) }),
      response: { 200: EnfermedadSalida },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const e = (await tx.query('SELECT * FROM enfermedad_animal WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!e) throw noEncontrado('Enfermedad no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, e.finca_id).catch(() => { throw noEncontrado('Enfermedad no encontrada.'); });
      exigirEscritura(ctx, 'sanidad', 'editar');
      if (!esAutoridadSanitaria(ctx)) throw prohibido('Confirmar, descartar o cerrar una enfermedad corresponde al veterinario o a la dirección.');
      if (e.version !== b.version) throw conflicto('conflicto_version', 'Otra persona actualizó la enfermedad.');
      const permitidas: Record<string, string[]> = { sospechada: ['confirmada', 'descartada'], confirmada: ['resuelta'] };
      if (!(permitidas[e.estado] ?? []).includes(b.estado)) throw conflicto('transicion_invalida', `Una enfermedad ${e.estado} no puede pasar a ${b.estado}.`);
      exigirFechaValida(b.fecha);
      if (Date.parse(b.fecha) < e.detectada_en.getTime()) throw invalido('cronologia_invalida', 'La fecha no puede ser anterior a la detección.');
      const cierre = b.estado === 'confirmada' ? null : b.fecha;
      const r = await tx.query(
        `UPDATE enfermedad_animal SET estado = $2, confirmada_en = COALESCE($3, confirmada_en), cerrada_en = $4, observaciones = COALESCE($5, observaciones), actualizado_por = $6, version = version + 1
          WHERE id = $1 RETURNING *`,
        [e.id, b.estado, b.estado === 'confirmada' ? b.fecha : null, cierre, b.observaciones ?? null, usuarioId]);
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'enfermedad',$5,$6,$7,$8,$9)`,
        [uuidv7(), e.cuenta_id, e.finca_id, e.animal_id, b.fecha, new Date().toISOString(), JSON.stringify({ enfermedadId: e.id, nombre: e.nombre, estado: b.estado, anterior: e.estado }), usuarioId, b.observaciones ?? null]);
      await auditar(tx, { cuentaId: e.cuenta_id, fincaId: e.finca_id, usuarioId, modulo: 'sanidad', accion: `enfermedad_${b.estado}`, entidad: 'enfermedad_animal', entidadId: e.id, anteriores: { estado: e.estado }, nuevos: { estado: b.estado }, motivo: b.observaciones ?? null });
      return salidaEnfermedad(r.rows[0]);
    });
  });

  // ------------------------------------------------------------ Protocolos sanitarios (por finca)
  app.get('/fincas/:id/protocolos-sanitarios', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), querystring: z.object({ todos: z.coerce.boolean().default(false) }), response: { 200: z.array(ProtocoloSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'protocolos', 'leer');
    const { rows } = await db.query('SELECT * FROM protocolo_sanitario WHERE finca_id = $1 AND ($2 OR activo) ORDER BY nombre', [ctx.fincaId, req.query.todos]);
    return rows.map(salidaProtocolo);
  });

  app.post('/fincas/:id/protocolos-sanitarios', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), body: ProtocoloEntrada, response: { 201: ProtocoloSalida } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const p = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos', 'editar');
      const b = req.body;
      const id = uuidv7();
      const r = await tx.query(
        `INSERT INTO protocolo_sanitario (id, cuenta_id, finca_id, nombre, tipo, criterios, productos, frecuencia_dias, indicaciones, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [id, ctx.cuentaId, ctx.fincaId, b.nombre, b.tipo, JSON.stringify(b.criterios), JSON.stringify(b.productos), b.frecuenciaDias ?? null, b.indicaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'sanidad', accion: 'crear_protocolo', entidad: 'protocolo_sanitario', entidadId: id, nuevos: b });
      return r.rows[0];
    });
    return reply.status(201).send(salidaProtocolo(p));
  });

  app.patch('/protocolos-sanitarios/:id', {
    schema: { tags: ['sanidad'], params: z.object({ id: uuid }), body: ProtocoloEntrada.partial().extend({ version: z.number().int(), activo: z.boolean().optional() }), response: { 200: ProtocoloSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const p = (await tx.query('SELECT * FROM protocolo_sanitario WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!p) throw noEncontrado('Protocolo no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Protocolo no encontrado.'); });
      exigirEscritura(ctx, 'protocolos', 'editar');
      if (p.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona actualizó el protocolo.');
      const b = req.body;
      const r = await tx.query(
        `UPDATE protocolo_sanitario SET nombre = $2, tipo = $3, criterios = $4, productos = $5, frecuencia_dias = $6, indicaciones = $7, activo = $8, version = version + 1 WHERE id = $1 RETURNING *`,
        [p.id, b.nombre ?? p.nombre, b.tipo ?? p.tipo, JSON.stringify(b.criterios ?? p.criterios), JSON.stringify(b.productos ?? p.productos),
          b.frecuenciaDias !== undefined ? b.frecuenciaDias : p.frecuencia_dias, b.indicaciones !== undefined ? b.indicaciones : p.indicaciones, b.activo ?? p.activo]);
      await auditar(tx, { cuentaId: p.cuenta_id, fincaId: p.finca_id, usuarioId, modulo: 'sanidad', accion: 'editar_protocolo', entidad: 'protocolo_sanitario', entidadId: p.id, anteriores: salidaProtocolo(p), nuevos: b });
      return salidaProtocolo(r.rows[0]);
    });
  });

  /**
   * Animales que cumplen los criterios del protocolo, con su última aplicación y la próxima fecha sugerida.
   * Es una sugerencia: nada se aplica automáticamente.
   */
  app.get('/protocolos-sanitarios/:id/candidatos', {
    schema: {
      tags: ['sanidad'], params: z.object({ id: uuid }), querystring: z.object({ loteId: uuid.optional() }),
      response: {
        200: z.object({
          hoy: z.string(), excluidos: z.number(), sinFechaNacimiento: z.number(),
          animales: z.array(z.object({ id: z.string(), ide: z.string().nullable(), categoria: z.string(), loteCodigo: z.string().nullable(), ultimaAplicacion: z.string().nullable(), proximaFecha: z.string().nullable(), pendiente: z.boolean() })),
        }),
      },
    },
  }, async (req) => {
    const p = (await db.query('SELECT * FROM protocolo_sanitario WHERE id = $1', [req.params.id])).rows[0];
    if (!p) throw noEncontrado('Protocolo no encontrado.');
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, p.finca_id).catch(() => { throw noEncontrado('Protocolo no encontrado.'); });
    exigir(ctx, 'protocolos', 'leer');
    if (req.query.loteId) {
      const l = await loteEnFinca(db, req.query.loteId);
      if (l.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
    }
    const cfg = await configCuenta(db, ctx.cuentaId);
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const { rows } = await db.query(
      `SELECT (SELECT count(*)::int FROM evento_reproductivo er WHERE er.animal_id = a.id AND er.tipo IN ('parto', 'aborto') AND er.estado = 'vigente') AS partos,
              a.id, a.ide, a.sexo, a.fecha_nacimiento, a.castrado, a.categoria_manual, l.codigo AS lote_codigo, l.sistema,
              (SELECT max(rs.dia_aplicacion) FROM registro_animal ra JOIN registro_sanitario rs ON rs.id = ra.registro_id
                WHERE ra.animal_id = a.id AND rs.protocolo_id = $2 AND rs.estado = 'vigente') AS ultima
         FROM animal a LEFT JOIN pertenencia_lote pl ON pl.animal_id = a.id AND pl.hasta IS NULL LEFT JOIN lote l ON l.id = pl.lote_id
        WHERE a.finca_id = $1 AND a.estado = 'activo' AND a.ide IS NOT NULL AND ($3::uuid IS NULL OR pl.lote_id = $3)
        ORDER BY a.ide_normalizado`, [ctx.fincaId, p.id, req.query.loteId ?? null]);
    let excluidos = 0, sinFecha = 0;
    const animales = [];
    for (const a of rows) {
      const fn = diaDe(a.fecha_nacimiento);
      const categoria = a.categoria_manual ?? calcularCategoria({ sexo: a.sexo, fechaNacimiento: fn, al: hoy, castrado: a.castrado, partos: a.partos, umbrales: cfg });
      const c = cumpleCriterios({ sexo: a.sexo, categoria, fechaNacimiento: fn, sistemaLote: a.sistema ?? null }, p.criterios, hoy);
      if (!c.cumple) { excluidos++; if (c.motivo === 'sin fecha de nacimiento') sinFecha++; continue; }
      const ultima = diaDe(a.ultima);
      const proxima = ultima ? (p.frecuencia_dias ? sumarDias(ultima, p.frecuencia_dias) : null) : hoy;
      animales.push({ id: a.id, ide: a.ide, categoria, loteCodigo: a.lote_codigo, ultimaAplicacion: ultima, proximaFecha: proxima, pendiente: proxima !== null && proxima <= hoy });
    }
    return { hoy, excluidos, sinFechaNacimiento: sinFecha, animales };
  });
}
