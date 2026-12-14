/** Rutas de movimientos y cuarentena (§13). Permiso: movimientos (leer, editar=solicitar, aprobar, ejecutar) por finca. */
import { z } from 'zod';
import { uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura } from '../comun/acceso';
import { animalDeFinca, exigirApto } from './animales-servicio';
import { aprobarMovimiento, cerrarMovimiento, crearMovimiento, ejecutarMovimiento, movimientoDirecto } from './movimientos-servicio';
import { MotivoTipo } from './potreros-lotes';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const fechaHora = z.string().datetime({ offset: true });

export const SolicitudMovimiento = z.object({
  id: uuid.optional(),
  operationId: uuid.optional(),
  tipo: z.enum(['cambio_lote', 'cambio_potrero', 'salida_potrero', 'retiro_lote', 'traslado_finca']),
  loteOrigenId: uuid.nullish(),
  loteCompleto: z.boolean().default(false),
  animalIds: z.array(uuid).max(1000).default([]),
  loteDestinoId: uuid.nullish(),
  potreroDestinoId: uuid.nullish(),
  fincaDestinoId: uuid.nullish(),
  motivoTipo: MotivoTipo,
  motivo: z.string().trim().max(500).nullish(),
  fechaPrevista: fecha.nullish(),
});

const MovimientoSalida = z.object({
  id: z.string(), fincaId: z.string(), tipo: z.string(), modalidad: z.string(), estado: z.string(), version: z.number(),
  loteOrigen: z.object({ id: z.string(), codigo: z.string() }).nullable(), loteCompleto: z.boolean(),
  loteDestino: z.object({ id: z.string(), codigo: z.string() }).nullable(),
  potreroDestino: z.object({ id: z.string(), codigo: z.string() }).nullable(),
  fincaDestino: z.object({ id: z.string(), nombre: z.string() }).nullable(),
  motivoTipo: z.string(), motivo: z.string().nullable(), fechaPrevista: z.string().nullable(),
  ocurridoEn: z.string().nullable(), registradoEn: z.string(), sincronizadoEn: z.string(),
  solicitante: z.object({ id: z.string(), nombre: z.string() }), aprobador: z.object({ id: z.string(), nombre: z.string() }).nullable(), aprobadoEn: z.string().nullable(), autoaprobacion: z.boolean(),
  ejecutor: z.object({ id: z.string(), nombre: z.string() }).nullable(), ejecutadoEn: z.string().nullable(),
  cerradoPor: z.object({ id: z.string(), nombre: z.string() }).nullable(), cierreMotivo: z.string().nullable(),
  advertenciasConfirmadas: z.array(z.string()),
  animales: z.array(z.object({ id: z.string(), ide: z.string().nullable(), loteOrigenCodigo: z.string().nullable() })),
});

const iso = (v: Date | null) => (v ? v.toISOString() : null);
async function salidaMovimientos(db: Consultor, filas: Record<string, any>[]) {
  if (!filas.length) return [];
  const ids = filas.map((m) => m.id);
  const usuarios = new Map((await db.query('SELECT id, nombre FROM usuario WHERE id = ANY($1::uuid[])',
    [[...new Set(filas.flatMap((m) => [m.solicitante_id, m.aprobador_id, m.ejecutor_id, m.cerrado_por]).filter(Boolean))]])).rows.map((u) => [u.id, u]));
  const lotes = new Map((await db.query('SELECT id, codigo FROM lote WHERE id = ANY($1::uuid[])', [[...new Set(filas.flatMap((m) => [m.lote_origen_id, m.lote_destino_id]).filter(Boolean))]])).rows.map((l) => [l.id, l]));
  const potreros = new Map((await db.query('SELECT id, codigo FROM potrero WHERE id = ANY($1::uuid[])', [filas.map((m) => m.potrero_destino_id).filter(Boolean)])).rows.map((p) => [p.id, p]));
  const fincas = new Map((await db.query('SELECT id, nombre FROM finca WHERE id = ANY($1::uuid[])', [filas.map((m) => m.finca_destino_id).filter(Boolean)])).rows.map((f) => [f.id, f]));
  const animales = (await db.query(
    `SELECT ma.movimiento_id, a.id, a.ide, l.codigo AS lote_codigo FROM movimiento_animal ma JOIN animal a ON a.id = ma.animal_id LEFT JOIN lote l ON l.id = ma.lote_origen_id
      WHERE ma.movimiento_id = ANY($1::uuid[]) ORDER BY a.ide_normalizado`, [ids])).rows;
  const u = (id: string | null) => (id ? { id, nombre: usuarios.get(id)?.nombre ?? '—' } : null);
  return filas.map((m) => ({
    id: m.id, fincaId: m.finca_id, tipo: m.tipo, modalidad: m.modalidad, estado: m.estado, version: m.version,
    loteOrigen: m.lote_origen_id ? lotes.get(m.lote_origen_id) ?? null : null, loteCompleto: m.lote_completo,
    loteDestino: m.lote_destino_id ? lotes.get(m.lote_destino_id) ?? null : null,
    potreroDestino: m.potrero_destino_id ? potreros.get(m.potrero_destino_id) ?? null : null,
    fincaDestino: m.finca_destino_id ? fincas.get(m.finca_destino_id) ?? null : null,
    motivoTipo: m.motivo_tipo, motivo: m.motivo, fechaPrevista: m.fecha_prevista ? m.fecha_prevista.toISOString().slice(0, 10) : null,
    ocurridoEn: iso(m.ocurrido_en), registradoEn: iso(m.registrado_en)!, sincronizadoEn: iso(m.sincronizado_en)!,
    solicitante: u(m.solicitante_id)!, aprobador: u(m.aprobador_id), aprobadoEn: iso(m.aprobado_en), autoaprobacion: m.autoaprobacion,
    ejecutor: u(m.ejecutor_id), ejecutadoEn: iso(m.ejecutado_en), cerradoPor: u(m.cerrado_por), cierreMotivo: m.cierre_motivo,
    advertenciasConfirmadas: m.advertencias_confirmadas ?? [],
    animales: animales.filter((a) => a.movimiento_id === m.id).map((a) => ({ id: a.id, ide: a.ide, loteOrigenCodigo: a.lote_codigo })),
  }));
}

export async function rutasMovimientos(app: App, { db }: Contexto) {
  app.get('/fincas/:id/movimientos', {
    schema: {
      tags: ['movimientos'], params: z.object({ id: uuid }),
      querystring: z.object({ estado: z.enum(['pendientes', 'ejecutado', 'cerrados', 'todos']).default('pendientes') }),
      response: { 200: z.array(MovimientoSalida) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'movimientos', 'leer');
    const estados = { pendientes: ['solicitado', 'aprobado'], ejecutado: ['ejecutado'], cerrados: ['rechazado', 'cancelado'], todos: ['solicitado', 'aprobado', 'ejecutado', 'rechazado', 'cancelado'] }[req.query.estado];
    // Incluye los traslados que llegan a esta finca desde otra.
    const { rows } = await db.query(
      `SELECT * FROM movimiento WHERE (finca_id = $1 OR finca_destino_id = $1) AND estado = ANY($2::text[]) ORDER BY registrado_en DESC LIMIT 300`, [ctx.fincaId, estados]);
    return salidaMovimientos(db, rows);
  });

  app.get('/movimientos/:id', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), response: { 200: MovimientoSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const m = (await db.query('SELECT * FROM movimiento WHERE id = $1', [req.params.id])).rows[0];
    if (!m) throw noEncontrado('Movimiento no encontrado.');
    const ctx = await contextoFinca(db, usuarioId, m.finca_id).catch(() => null)
      ?? (m.finca_destino_id ? await contextoFinca(db, usuarioId, m.finca_destino_id).catch(() => null) : null);
    if (!ctx) throw noEncontrado('Movimiento no encontrado.');
    exigir(ctx, 'movimientos', 'leer');
    return (await salidaMovimientos(db, [m]))[0]!;
  });

  /** Solicitar (cualquiera con movimientos:editar). Con ejecutarAhora, quien puede aprobar y ejecutar lo registra en un paso. */
  app.post('/fincas/:id/movimientos', {
    schema: {
      tags: ['movimientos'], params: z.object({ id: uuid }),
      body: SolicitudMovimiento.extend({ ejecutarAhora: z.boolean().default(false), ocurridoEn: fechaHora.optional(), confirmarAdvertencias: z.boolean().default(false) }),
      response: { 201: z.object({ id: z.string(), estado: z.string(), advertencias: z.array(z.string()), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    // Idempotencia: repetir la misma solicitud (mismo operationId) devuelve el movimiento ya creado.
    if (b.operationId) {
      const previo = (await db.query('SELECT id, estado, solicitante_id FROM movimiento WHERE operation_id = $1', [b.operationId])).rows[0];
      if (previo) {
        if (previo.solicitante_id !== usuarioId) throw conflicto('operation_id_en_uso', 'Identificador de operación ya utilizado.');
        return reply.status(201).send({ id: previo.id, estado: previo.estado, advertencias: [], repetida: true });
      }
    }
    try {
      const r = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        if (b.ejecutarAhora) {
          const d = await movimientoDirecto(tx, ctx, usuarioId, { ...b, ocurridoEn: b.ocurridoEn ?? new Date().toISOString() });
          return { id: d.movimientoId, estado: 'ejecutado', advertencias: d.advertencias };
        }
        const c = await crearMovimiento(tx, ctx, usuarioId, b, 'solicitud');
        return { id: c.id, estado: 'solicitado', advertencias: c.advertencias };
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      // Un envío simultáneo de la misma operación pudo ganar la carrera (choque de clave única o, al esperar el bloqueo
      // de los animales, "movimiento pendiente" por su propia solicitud): se devuelve el movimiento ya creado.
      if (b.operationId) {
        const previo = (await db.query('SELECT id, estado FROM movimiento WHERE operation_id = $1 AND solicitante_id = $2', [b.operationId, usuarioId])).rows[0];
        if (previo) return reply.status(201).send({ id: previo.id, estado: previo.estado, advertencias: [], repetida: true });
      }
      throw e;
    }
  });

  app.post('/movimientos/:id/aprobar', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), confirmarAdvertencias: z.boolean().default(false) }), response: { 200: z.object({ id: z.string(), estado: z.string(), version: z.number(), autoaprobacion: z.boolean(), advertencias: z.array(z.string()) }) } },
  }, async (req) => enTransaccion(db, (tx) => aprobarMovimiento(tx, usuarioDe(req).usuarioId, { id: req.params.id, ...req.body })));

  app.post('/movimientos/:id/ejecutar', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), ocurridoEn: fechaHora, confirmarAdvertencias: z.boolean().default(false) }), response: { 200: z.object({ id: z.string(), estado: z.string(), version: z.number(), advertencias: z.array(z.string()) }) } },
  }, async (req) => {
    const r = await enTransaccion(db, (tx) => ejecutarMovimiento(tx, usuarioDe(req).usuarioId, { id: req.params.id, ...req.body }));
    return { id: r.id, estado: r.estado, version: r.version, advertencias: r.advertencias };
  });

  for (const accion of ['rechazar', 'cancelar'] as const) {
    app.post(`/movimientos/:id/${accion}`, {
      schema: { tags: ['movimientos'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ id: z.string(), estado: z.string(), version: z.number() }) } },
    }, async (req) => enTransaccion(db, (tx) => cerrarMovimiento(tx, usuarioDe(req).usuarioId, { id: req.params.id, accion, ...req.body })));
  }

  // ------------------------------------------------------------ Cuarentena
  const CuarentenaSalida = z.object({
    id: z.string(), animalId: z.string(), ide: z.string().nullable(), fincaId: z.string(), motivo: z.string(), ingreso: z.string(), ubicacion: z.string().nullable(),
    responsable: z.string().nullable(), salidaPrevista: z.string().nullable(), estado: z.string(), salidaEn: z.string().nullable(),
    salidaObservaciones: z.string().nullable(), version: z.number(),
    seguimiento: z.array(z.object({ id: z.string(), fecha: z.string(), nota: z.string() })),
  });
  async function salidaCuarentenas(filas: Record<string, any>[]) {
    const seg = filas.length ? (await db.query('SELECT * FROM cuarentena_seguimiento WHERE cuarentena_id = ANY($1::uuid[]) ORDER BY fecha DESC', [filas.map((c) => c.id)])).rows : [];
    return filas.map((c) => ({
      id: c.id, animalId: c.animal_id, ide: c.ide ?? null, fincaId: c.finca_id, motivo: c.motivo, ingreso: c.ingreso.toISOString(), ubicacion: c.ubicacion,
      responsable: c.responsable, salidaPrevista: c.salida_prevista ? c.salida_prevista.toISOString().slice(0, 10) : null, estado: c.estado,
      salidaEn: iso(c.salida_en), salidaObservaciones: c.salida_observaciones, version: c.version,
      seguimiento: seg.filter((s) => s.cuarentena_id === c.id).map((s) => ({ id: s.id, fecha: s.fecha.toISOString(), nota: s.nota })),
    }));
  }

  app.get('/fincas/:id/cuarentenas', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), querystring: z.object({ estado: z.enum(['activa', 'cerrada', 'todas']).default('activa') }), response: { 200: z.array(CuarentenaSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'movimientos', 'leer');
    const { rows } = await db.query(
      `SELECT c.*, a.ide FROM cuarentena c JOIN animal a ON a.id = c.animal_id WHERE c.finca_id = $1 AND ($2 = 'todas' OR c.estado = $2) ORDER BY c.ingreso DESC LIMIT 300`, [ctx.fincaId, req.query.estado]);
    return salidaCuarentenas(rows);
  });

  app.get('/animales/:id/cuarentenas', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), response: { 200: z.array(CuarentenaSalida) } },
  }, async (req) => {
    const a = await animalDeFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    exigir(ctx, 'movimientos', 'leer');
    const { rows } = await db.query('SELECT c.*, a.ide FROM cuarentena c JOIN animal a ON a.id = c.animal_id WHERE c.animal_id = $1 ORDER BY c.ingreso DESC', [a.id]);
    return salidaCuarentenas(rows);
  });

  app.post('/animales/:id/cuarentena', {
    schema: {
      tags: ['movimientos'], params: z.object({ id: uuid }),
      body: z.object({ motivo: z.string().trim().min(3).max(500), ingreso: fechaHora, ubicacion: z.string().trim().max(200).nullish(), responsable: z.string().trim().max(120).nullish(), salidaPrevista: fecha.nullish() }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      exigirEscritura(ctx, 'movimientos', 'editar');
      exigirApto(a);
      if (Date.parse(b.ingreso) > Date.now() + 5 * 60_000) throw invalido('fecha_futura', 'La fecha de ingreso no puede estar en el futuro.');
      const activa = await tx.query("SELECT 1 FROM cuarentena WHERE animal_id = $1 AND estado = 'activa'", [a.id]);
      if (activa.rowCount) throw conflicto('ya_en_cuarentena', 'El animal ya está en cuarentena.');
      await tx.query(
        `INSERT INTO cuarentena (id, cuenta_id, finca_id, animal_id, motivo, ingreso, ubicacion, responsable, salida_prevista, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, ctx.cuentaId, ctx.fincaId, a.id, b.motivo, b.ingreso, b.ubicacion ?? null, b.responsable ?? null, b.salidaPrevista ?? null, usuarioId]);
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'cuarentena',$5,$6,$7,$8,$9)`,
        [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, b.ingreso, new Date().toISOString(), JSON.stringify({ accion: 'ingreso', cuarentenaId: id, ubicacion: b.ubicacion ?? null, salidaPrevista: b.salidaPrevista ?? null }), usuarioId, b.motivo]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: 'ingresar_cuarentena', entidad: 'cuarentena', entidadId: id, nuevos: b });
    });
    return reply.status(201).send({ id });
  });

  app.post('/cuarentenas/:id/seguimiento', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), body: z.object({ nota: z.string().trim().min(1).max(2000), fecha: fechaHora.optional() }), response: { 201: z.object({ id: z.string() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const c = (await tx.query('SELECT * FROM cuarentena WHERE id = $1', [req.params.id])).rows[0];
      if (!c) throw noEncontrado('Cuarentena no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Cuarentena no encontrada.'); });
      exigirEscritura(ctx, 'movimientos', 'editar');
      if (c.estado !== 'activa') throw conflicto('cuarentena_cerrada', 'La cuarentena ya terminó.');
      await tx.query('INSERT INTO cuarentena_seguimiento (id, cuarentena_id, fecha, nota, autor_id) VALUES ($1,$2,$3,$4,$5)', [id, c.id, req.body.fecha ?? new Date().toISOString(), req.body.nota, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: 'seguimiento_cuarentena', entidad: 'cuarentena', entidadId: c.id, nuevos: req.body });
    });
    return reply.status(201).send({ id });
  });

  /** Autorizar la salida de cuarentena requiere autoridad de aprobación de movimientos. */
  app.post('/cuarentenas/:id/autorizar-salida', {
    schema: { tags: ['movimientos'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), salidaEn: fechaHora, observaciones: z.string().trim().min(3).max(2000) }), response: { 200: z.object({ id: z.string(), estado: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const c = (await tx.query('SELECT * FROM cuarentena WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!c) throw noEncontrado('Cuarentena no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Cuarentena no encontrada.'); });
      exigirEscritura(ctx, 'movimientos', 'aprobar');
      if (c.version !== b.version) throw conflicto('conflicto_version', 'Otra persona actualizó la cuarentena.');
      if (c.estado !== 'activa') throw conflicto('cuarentena_cerrada', 'La cuarentena ya terminó.');
      if (Date.parse(b.salidaEn) < c.ingreso.getTime()) throw invalido('cronologia_invalida', 'La salida no puede ser anterior al ingreso.');
      if (Date.parse(b.salidaEn) > Date.now() + 5 * 60_000) throw invalido('fecha_futura', 'La fecha de salida no puede estar en el futuro.');
      await tx.query(`UPDATE cuarentena SET estado = 'cerrada', salida_en = $2, salida_autorizada_por = $3, salida_observaciones = $4, version = version + 1 WHERE id = $1`, [c.id, b.salidaEn, usuarioId, b.observaciones]);
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'cuarentena',$5,$6,$7,$8,$9)`,
        [uuidv7(), ctx.cuentaId, ctx.fincaId, c.animal_id, b.salidaEn, new Date().toISOString(), JSON.stringify({ accion: 'salida', cuarentenaId: c.id }), usuarioId, b.observaciones]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'movimientos', accion: 'autorizar_salida_cuarentena', entidad: 'cuarentena', entidadId: c.id, anteriores: { estado: 'activa' }, nuevos: { estado: 'cerrada', salidaEn: b.salidaEn }, motivo: b.observaciones, aprobadorId: usuarioId });
      return { id: c.id as string, estado: 'cerrada' };
    });
  });
}
