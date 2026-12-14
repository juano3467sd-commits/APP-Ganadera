/** Rutas de alimentación y suplementación (§12). Consumo: `alimentacion`; catálogo, protocolos y asignaciones: `protocolos`; costos: `finanzas`. */
import { z } from 'zod';
import { diaLocal, puede, sumarDias, uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura } from '../comun/acceso';
import { animalDeFinca } from './animales-servicio';
import { zonaFinca } from './potreros-servicio';
import { anularConsumo, asignarProtocolo, finalizarAsignacion, protocoloDeFinca, protocolosConComparacion, registrarConsumo } from './alimentacion-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const texto = (max: number) => z.string().trim().max(max).nullish();
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const TIPO = z.enum(['pasto', 'concentrado', 'ensilaje', 'heno', 'sal_mineral', 'suplemento', 'subproducto', 'otro']);
const UNIDAD = z.enum(['kg', 'g', 'l']);

export const ConsumoEntrada = z.object({
  id: uuid.optional(),
  operationId: uuid.optional(),
  alcance: z.enum(['individual', 'lote', 'seleccion']),
  animalIds: z.array(uuid).max(2000).nullish(),
  loteId: uuid.nullish(),
  alimentoId: uuid,
  protocoloId: uuid.nullish(),
  cantidadTotal: z.number().positive().max(1e7).nullish(),
  cantidadPorAnimal: z.number().positive().max(1e5).nullish(),
  ocurridoEn: z.string().datetime({ offset: true }),
  observaciones: texto(2000),
});

const AlimentoSalida = z.object({ id: z.string(), nombre: z.string(), tipo: z.string(), unidad: z.string(), costoUnitarioCentavos: z.number().nullable(), activo: z.boolean(), version: z.number() });
const FilaCmp = z.object({ alimentoId: z.string(), planificado: z.number().nullable(), real: z.number(), diferencia: z.number().nullable(), porcentaje: z.number().nullable(), costoRealCentavos: z.number().nullable(), limitacion: z.string().nullable() });
const ProtocoloSalida = z.object({
  id: z.string(), nombre: z.string(), sistema: z.string().nullable(), categorias: z.array(z.string()), pesoMinKg: z.number().nullable(), pesoMaxKg: z.number().nullable(),
  objetivo: z.string().nullable(), duracionDias: z.number().nullable(), condicionesCambio: z.string().nullable(), observaciones: z.string().nullable(), activo: z.boolean(), creadoEn: z.string(),
  items: z.array(z.object({ numero: z.number(), alimentoId: z.string(), alimento: z.string(), unidad: z.string(), cantidad: z.number(), frecuencia: z.string(), metodo: z.string(), observaciones: z.string().nullable() })),
  animalesVigentes: z.array(z.object({ id: z.string(), ide: z.string().nullable() })),
  comparacion: z.object({ desde: z.string(), hasta: z.string(), diasAnimal: z.number(), filas: z.array(FilaCmp), gdp: z.object({ valor: z.number().nullable(), n: z.number(), total: z.number(), limitacion: z.string().nullable() }) }),
});
const RegistroSalida = z.object({
  id: z.string(), dia: z.string(), ocurridoEn: z.string(), alcance: z.string(), lote: z.string().nullable(), alimento: z.string(), unidad: z.string(), cantidadTotal: z.number(),
  animales: z.number(), protocolo: z.string().nullable(), costoCentavos: z.number().nullable(), observaciones: z.string().nullable(), estado: z.string(),
  anulacionMotivo: z.string().nullable(), autor: z.string(), autorId: z.string(),
});

const salidaAlimento = (a: Record<string, any>, finanzas: boolean) => ({
  id: a.id, nombre: a.nombre, tipo: a.tipo, unidad: a.unidad, activo: a.activo, version: a.version,
  costoUnitarioCentavos: finanzas && a.costo_unitario_centavos !== null ? Number(a.costo_unitario_centavos) : null,
});

export function rutasAlimentacion(app: App, { db }: Contexto) {
  // ---------- Catálogo de alimentos (por cuenta) ----------
  app.get('/fincas/:id/alimentos', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), querystring: z.object({ todos: z.coerce.boolean().default(false) }), response: { 200: z.array(AlimentoSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'alimentacion', 'leer');
    const { rows } = await db.query('SELECT * FROM alimento WHERE cuenta_id = $1 AND ($2 OR activo) ORDER BY lower(nombre)', [ctx.cuentaId, req.query.todos]);
    return rows.map((a) => salidaAlimento(a, puede(ctx.permisos, 'finanzas', 'leer')));
  });

  app.post('/fincas/:id/alimentos', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid }),
      body: z.object({ nombre: z.string().trim().min(1).max(120), tipo: TIPO, unidad: UNIDAD, costoUnitarioCentavos: z.number().int().min(0).max(1e10).nullish() }),
      response: { 201: AlimentoSalida },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos');
      if (req.body.costoUnitarioCentavos != null) exigir(ctx, 'finanzas', 'editar');
      if ((await tx.query('SELECT 1 FROM alimento WHERE cuenta_id = $1 AND lower(nombre) = lower($2)', [ctx.cuentaId, req.body.nombre])).rowCount) throw conflicto('alimento_duplicado', 'Ya existe un alimento con ese nombre.');
      const id = uuidv7();
      const a = (await tx.query('INSERT INTO alimento (id, cuenta_id, nombre, tipo, unidad, costo_unitario_centavos, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [id, ctx.cuentaId, req.body.nombre, req.body.tipo, req.body.unidad, req.body.costoUnitarioCentavos ?? null, usuarioId])).rows[0];
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'crear_alimento', entidad: 'alimento', entidadId: id, nuevos: req.body });
      return salidaAlimento(a, puede(ctx.permisos, 'finanzas', 'leer'));
    });
    return reply.status(201).send(r);
  });

  app.patch('/fincas/:id/alimentos/:alimentoId', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid, alimentoId: uuid }),
      body: z.object({ version: z.number().int(), activo: z.boolean().optional(), costoUnitarioCentavos: z.number().int().min(0).max(1e10).nullish() }),
      response: { 200: AlimentoSalida },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos');
      if (req.body.costoUnitarioCentavos !== undefined) exigir(ctx, 'finanzas', 'editar');
      const a = (await tx.query('SELECT * FROM alimento WHERE id = $1 AND cuenta_id = $2 FOR UPDATE', [req.params.alimentoId, ctx.cuentaId])).rows[0];
      if (!a) throw noEncontrado('Alimento no encontrado.');
      if (a.version !== req.body.version) throw conflicto('version_desactualizada', 'Otra persona cambió este alimento. Recargue.');
      const n = (await tx.query('UPDATE alimento SET activo = $2, costo_unitario_centavos = $3, version = version + 1 WHERE id = $1 RETURNING *',
        [a.id, req.body.activo ?? a.activo, req.body.costoUnitarioCentavos !== undefined ? req.body.costoUnitarioCentavos : a.costo_unitario_centavos])).rows[0];
      // El costo de los consumos ya registrados no cambia: quedó congelado al registrarlos.
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'editar_alimento', entidad: 'alimento', entidadId: a.id, anteriores: { activo: a.activo, costo: a.costo_unitario_centavos }, nuevos: req.body });
      return salidaAlimento(n, puede(ctx.permisos, 'finanzas', 'leer'));
    });
  });

  // ---------- Protocolos ----------
  app.get('/fincas/:id/protocolos-alimentarios', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional(), todos: z.coerce.boolean().default(false) }), response: { 200: z.object({ desde: z.string(), hasta: z.string(), protocolos: z.array(ProtocoloSalida) }) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy;
    const desde = req.query.desde ?? sumarDias(hasta, -29);
    if (desde > hasta) throw invalido('periodo_invalido', 'El inicio del período es posterior al final.');
    return { desde, hasta, protocolos: await protocolosConComparacion(db, ctx, desde, hasta, req.query.todos) };
  });

  app.post('/fincas/:id/protocolos-alimentarios', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid }),
      body: z.object({
        nombre: z.string().trim().min(1).max(120), sistema: z.enum(['cria', 'levante', 'ceba', 'mixto', 'otro']).nullish(), categorias: z.array(z.string().max(40)).max(12).nullish(),
        pesoMinKg: z.number().positive().max(1300).nullish(), pesoMaxKg: z.number().positive().max(1300).nullish(), objetivo: texto(300), duracionDias: z.number().int().min(1).max(730).nullish(),
        condicionesCambio: texto(1000), observaciones: texto(2000),
        items: z.array(z.object({ alimentoId: uuid, cantidad: z.number().positive().max(1e4), frecuencia: z.enum(['diaria', 'dos_diarias', 'interdiaria', 'semanal', 'a_voluntad']), metodo: z.enum(['comedero', 'saladero', 'racion_mezclada', 'pastoreo', 'otro']), observaciones: texto(500) })).min(1).max(20),
      }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const id = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos');
      if (b.pesoMinKg && b.pesoMaxKg && b.pesoMinKg >= b.pesoMaxKg) throw invalido('rango_peso_invalido', 'El peso mínimo debe ser menor que el máximo.');
      if (new Set(b.items.map((i) => i.alimentoId)).size !== b.items.length) throw invalido('alimento_repetido', 'Cada alimento aparece una sola vez en el protocolo.');
      const als = (await tx.query('SELECT id, cuenta_id, activo FROM alimento WHERE id = ANY($1::uuid[])', [b.items.map((i) => i.alimentoId)])).rows;
      if (als.length !== b.items.length || als.some((a) => a.cuenta_id !== ctx.cuentaId)) throw noEncontrado('Alimento no encontrado.');
      if (als.some((a) => !a.activo)) throw conflicto('alimento_inactivo', 'El protocolo incluye un alimento desactivado.');
      if ((await tx.query('SELECT 1 FROM protocolo_alimentario WHERE finca_id = $1 AND lower(nombre) = lower($2) AND activo', [ctx.fincaId, b.nombre])).rowCount) throw conflicto('protocolo_duplicado', 'Ya existe un protocolo activo con ese nombre.');
      const id = uuidv7();
      await tx.query(
        `INSERT INTO protocolo_alimentario (id, cuenta_id, finca_id, nombre, sistema, categorias, peso_min_kg, peso_max_kg, objetivo, duracion_dias, condiciones_cambio, observaciones, autor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [id, ctx.cuentaId, ctx.fincaId, b.nombre, b.sistema ?? null, b.categorias ?? null, b.pesoMinKg ?? null, b.pesoMaxKg ?? null, b.objetivo ?? null, b.duracionDias ?? null, b.condicionesCambio ?? null, b.observaciones ?? null, usuarioId]);
      for (const [i, it] of b.items.entries()) {
        await tx.query('INSERT INTO protocolo_alimentario_item (protocolo_id, numero, alimento_id, cantidad, frecuencia, metodo, observaciones) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, i + 1, it.alimentoId, it.cantidad, it.frecuencia, it.metodo, it.observaciones ?? null]);
      }
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'crear_protocolo', entidad: 'protocolo_alimentario', entidadId: id, nuevos: b });
      return id;
    });
    return reply.status(201).send({ id });
  });

  app.post('/protocolos-alimentarios/:id/archivar', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const p = await protocoloDeFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Protocolo no encontrado.'); });
      exigirEscritura(ctx, 'protocolos');
      const enUso = (await tx.query('SELECT count(*)::int AS n FROM asignacion_alimentaria WHERE protocolo_id = $1 AND hasta IS NULL', [p.id])).rows[0].n;
      if (enUso) throw conflicto('protocolo_en_uso', `El protocolo está asignado a ${enUso} animales: cámbielos de protocolo antes de archivarlo.`);
      await tx.query('UPDATE protocolo_alimentario SET activo = false WHERE id = $1', [p.id]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alimentacion', accion: 'archivar_protocolo', entidad: 'protocolo_alimentario', entidadId: p.id });
    });
    return { ok: true };
  });

  app.post('/protocolos-alimentarios/:id/asignar', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid }),
      body: z.object({ alcance: z.enum(['individual', 'lote', 'seleccion']), animalIds: z.array(uuid).max(2000).nullish(), loteId: uuid.nullish(), desde: fecha, motivo: z.string().trim().min(1).max(500) }),
      response: { 200: z.object({ asignados: z.number(), omitidos: z.array(z.object({ ide: z.string(), motivo: z.string() })) }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const p = await protocoloDeFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Protocolo no encontrado.'); });
      return asignarProtocolo(tx, ctx, usuarioId, { ...req.body, protocoloId: p.id });
    });
  });

  app.post('/animales/:id/alimentacion/finalizar', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), body: z.object({ fecha, motivo: z.string().trim().min(1).max(500) }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      await finalizarAsignacion(tx, ctx, usuarioId, a.id, req.body.fecha, req.body.motivo);
    });
    return { ok: true };
  });

  // ---------- Consumo real ----------
  app.post('/fincas/:id/alimentacion', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid }), body: ConsumoEntrada,
      response: { 201: z.object({ id: z.string(), animales: z.number(), cantidadTotal: z.number(), unidad: z.string(), advertencias: z.array(z.string()), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    try {
      const r = await enTransaccion(db, async (tx) => registrarConsumo(tx, await contextoFinca(tx, usuarioId, req.params.id), usuarioId, req.body));
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      if (req.body.operationId) {
        const p = (await db.query('SELECT id, animales, cantidad_total, unidad FROM registro_alimentacion WHERE operation_id = $1 AND autor_id = $2', [req.body.operationId, usuarioId])).rows[0];
        if (p) return reply.status(201).send({ id: p.id, animales: p.animales, cantidadTotal: Number(p.cantidad_total), unidad: p.unidad, advertencias: [], repetida: true });
      }
      throw e;
    }
  });

  app.get('/fincas/:id/alimentacion', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }), response: { 200: z.array(RegistroSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'alimentacion', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const { rows } = await db.query(
      `SELECT r.*, a.nombre AS alimento, l.codigo AS lote, p.nombre AS protocolo, u.nombre AS autor FROM registro_alimentacion r
         JOIN alimento a ON a.id = r.alimento_id LEFT JOIN lote l ON l.id = r.lote_id LEFT JOIN protocolo_alimentario p ON p.id = r.protocolo_id JOIN usuario u ON u.id = r.autor_id
        WHERE r.finca_id = $1 AND r.dia BETWEEN $2 AND $3 ORDER BY r.dia DESC, r.registrado_en DESC LIMIT 300`,
      [ctx.fincaId, req.query.desde ?? sumarDias(hoy, -29), req.query.hasta ?? hoy]);
    const finanzas = puede(ctx.permisos, 'finanzas', 'leer');
    return rows.map((r) => ({
      id: r.id, dia: dia(r.dia)!, ocurridoEn: r.ocurrido_en.toISOString(), alcance: r.alcance, lote: r.lote, alimento: r.alimento, unidad: r.unidad, cantidadTotal: Number(r.cantidad_total),
      animales: r.animales, protocolo: r.protocolo, costoCentavos: finanzas && r.costo_centavos !== null ? Number(r.costo_centavos) : null, observaciones: r.observaciones,
      estado: r.estado, anulacionMotivo: r.anulacion_motivo, autor: r.autor, autorId: r.autor_id,
    }));
  });

  app.post('/alimentacion/:id/anular', {
    schema: { tags: ['alimentacion'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const r = (await tx.query('SELECT * FROM registro_alimentacion WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!r) throw noEncontrado('Registro no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, r.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
      await anularConsumo(tx, ctx, usuarioId, r, req.body.motivo);
    });
    return { ok: true };
  });

  // ---------- Ficha del animal ----------
  app.get('/animales/:id/alimentacion', {
    schema: {
      tags: ['alimentacion'], params: z.object({ id: uuid }),
      response: { 200: z.object({
        actual: z.object({ protocoloId: z.string(), protocolo: z.string(), desde: z.string(), motivo: z.string(), autor: z.string() }).nullable(),
        historial: z.array(z.object({ protocolo: z.string(), desde: z.string(), hasta: z.string().nullable(), motivo: z.string(), autor: z.string() })),
        consumo30: z.array(z.object({ alimento: z.string(), unidad: z.string(), cantidad: z.number(), registros: z.number(), costoCentavos: z.number().nullable() })),
      }) },
    },
  }, async (req) => {
    const a = await animalDeFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    exigir(ctx, 'alimentacion', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hist = (await db.query(
      `SELECT s.*, p.nombre, u.nombre AS autor FROM asignacion_alimentaria s JOIN protocolo_alimentario p ON p.id = s.protocolo_id JOIN usuario u ON u.id = s.autor_id
        WHERE s.animal_id = $1 ORDER BY s.desde DESC, s.creado_en DESC`, [a.id])).rows;
    const finanzas = puede(ctx.permisos, 'finanzas', 'leer');
    const cons = (await db.query(
      `SELECT al.nombre AS alimento, al.unidad, sum(ra.cantidad) AS cantidad, count(*)::int AS registros, sum(ra.costo_centavos) AS costo
         FROM registro_alimentacion_animal ra JOIN registro_alimentacion r ON r.id = ra.registro_id JOIN alimento al ON al.id = r.alimento_id
        WHERE ra.animal_id = $1 AND r.estado = 'vigente' AND r.dia > $2 GROUP BY al.nombre, al.unidad ORDER BY al.nombre`, [a.id, sumarDias(hoy, -30)])).rows;
    const vig = hist.find((h) => !h.hasta);
    return {
      actual: vig ? { protocoloId: vig.protocolo_id, protocolo: vig.nombre, desde: dia(vig.desde)!, motivo: vig.motivo, autor: vig.autor } : null,
      historial: hist.map((h) => ({ protocolo: h.nombre, desde: dia(h.desde)!, hasta: dia(h.hasta), motivo: h.motivo, autor: h.autor })),
      consumo30: cons.map((c) => ({ alimento: c.alimento, unidad: c.unidad, cantidad: Number(Number(c.cantidad).toFixed(3)), registros: c.registros, costoCentavos: finanzas && c.costo !== null ? Number(c.costo) : null })),
    };
  });
}
