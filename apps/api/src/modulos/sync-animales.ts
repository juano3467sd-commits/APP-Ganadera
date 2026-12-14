/**
 * Cambios de la ficha del animal hechos sin conexión y su revisión (§19.1, aceptación 11, D-108 y D-109).
 * - animal.editar: datos descriptivos. Se combinan campo por campo si nadie tocó los mismos campos; si alguien cambió el
 *   mismo campo a otro valor, nada se aplica y la operación queda en revisión.
 * - animal.identidad: identidad y genealogía. Si la versión cambió, siempre a revisión.
 * - animal.estado: muerte o descarte. Solo si el animal sigue activo; nunca dos salidas.
 * Quien tenga la autoridad del cambio decide en la revisión: aplicar (sobre los datos actuales) o descartar, con motivo.
 */
import { z } from 'zod';
import { NOMBRE_CAMPO_ANIMAL, analizarCambios, puede, type CampoEnConflicto } from '@ganadera/domain';
import type { App } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Db, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca } from './animales-servicio';
import { aplicarEdicionAnimal, aplicarEstado, aplicarIdentidad } from './animales-cambios';
import type { Operacion, Resultado } from './sync';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);

const Descriptivos = z.object({
  idv: z.string().trim().max(120).nullish(), nombre: z.string().trim().max(80).nullish(), razaId: uuid.nullish(), cruce: z.string().max(120).nullish(), castrado: z.boolean().optional(),
}).strict();
const Identidad = z.object({
  ide: z.string().trim().max(7).optional(), rfid: z.string().trim().max(20).nullable().optional(), sexo: z.enum(['M', 'H']).optional(),
  fechaNacimiento: fecha.nullable().optional(), fechaNacimientoEstimada: z.boolean().optional(),
  madreId: uuid.nullable().optional(), padreId: uuid.nullable().optional(), padreExternoId: uuid.nullable().optional(),
}).strict();
const PayloadEditar = z.object({ animalId: uuid, versionBase: z.number().int(), base: z.record(z.string(), z.unknown()).default({}), cambios: Descriptivos });
const PayloadIdentidad = z.object({ animalId: uuid, versionBase: z.number().int(), base: z.record(z.string(), z.unknown()).default({}), cambios: Identidad, motivo: z.string().trim().min(3).max(500) });
const PayloadEstado = z.object({ animalId: uuid, versionBase: z.number().int(), estado: z.enum(['muerto', 'descartado', 'otro']), fecha, motivo: z.string().trim().min(3).max(500) });

/** Valores actuales de la ficha con los nombres que usa la app. */
function valoresActuales(a: Record<string, any>): Record<string, unknown> {
  return {
    idv: a.idv, nombre: a.nombre, razaId: a.raza_id, cruce: a.cruce, castrado: a.castrado, ide: a.ide, rfid: a.rfid, sexo: a.sexo,
    fechaNacimiento: d(a.fecha_nacimiento), fechaNacimientoEstimada: a.fecha_nacimiento_estimada, madreId: a.madre_id, padreId: a.padre_id, padreExternoId: a.padre_externo_id,
  };
}

async function animalDe(tx: Tx, ctx: ContextoFinca, animalId: string) {
  const a = await animalDeFinca(tx, animalId, true);
  if (a.finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado.');
  return a;
}

type Salida = Omit<Resultado, 'repetida'> & { conflicto?: unknown };

export async function procesarCambioAnimal(tx: Tx, ctx: ContextoFinca, usuarioId: string, op: Operacion, dispositivo?: string): Promise<Salida> {
  const aud = { dispositivo: dispositivo ?? null, operationId: op.operationId };
  const base = { operationId: op.operationId, estado: 'aplicada' as const };
  const revision = (a: Record<string, any>, campos: CampoEnConflicto[], payload: unknown, mensaje: string): Salida => ({
    operationId: op.operationId, estado: 'en_revision', codigo: 'conflicto', mensaje, entidadId: a.id,
    conflicto: { tipo: op.tipo, animalId: a.id, ide: a.ide, versionBase: (payload as { versionBase: number }).versionBase, versionActual: a.version, campos, payload },
  });

  if (op.tipo === 'animal.editar') {
    exigirEscritura(ctx, 'animales');
    const p = PayloadEditar.parse(op.payload);
    const a = await animalDe(tx, ctx, p.animalId);
    if (a.version === p.versionBase) {
      await aplicarEdicionAnimal(tx, ctx, usuarioId, a, p.cambios, aud);
      return { ...base, entidadId: a.id };
    }
    const r = analizarCambios(p.base, valoresActuales(a), p.cambios);
    if (r.conflictos.length) return revision(a, r.conflictos, p, 'Otra persona cambió los mismos datos de este animal. Un responsable decidirá qué valor queda.');
    if (!Object.keys(r.aplicables).length) return { ...base, entidadId: a.id, advertencias: ['Los datos ya tenían esos valores: no hubo cambios.'] };
    await aplicarEdicionAnimal(tx, ctx, usuarioId, a, r.aplicables, aud);
    return { ...base, entidadId: a.id, advertencias: ['Otra persona modificó otros datos de este animal mientras tanto; se aplicaron solo sus cambios, sin tocar los de ella.'] };
  }

  if (op.tipo === 'animal.identidad') {
    exigirEscritura(ctx, 'animales');
    const p = PayloadIdentidad.parse(op.payload);
    const a = await animalDe(tx, ctx, p.animalId);
    if (a.version !== p.versionBase) {
      const actual = valoresActuales(a);
      const campos = Object.entries(p.cambios).filter(([, v]) => v !== undefined).map(([campo, propuesto]) => ({ campo, base: p.base[campo] ?? null, actual: actual[campo] ?? null, propuesto }));
      return revision(a, campos, p, 'La ficha del animal cambió mientras usted estaba sin conexión. Los cambios de identidad los revisa un responsable.');
    }
    await aplicarIdentidad(tx, ctx, usuarioId, a, { ...p.cambios, motivo: p.motivo }, aud);
    return { ...base, entidadId: a.id };
  }

  // animal.estado
  const p = PayloadEstado.parse(op.payload);
  exigirEscritura(ctx, p.estado === 'muerto' ? 'mortalidad' : 'animales');
  const a = await animalDe(tx, ctx, p.animalId);
  if (a.estado !== 'activo') throw conflicto('animal_inactivo', `El animal ya está ${a.estado}: no se registra otra salida.`);
  await aplicarEstado(tx, ctx, usuarioId, a, p, aud);
  return { ...base, entidadId: a.id, ...(a.version !== p.versionBase ? { advertencias: ['La ficha había cambiado mientras tanto; el estado se registró porque el animal seguía activo.'] } : {}) };
}

/** ¿Quién puede decidir? Descriptivos: quien edita animales. Identidad: quien aprueba correcciones de identidad. */
function puedeDecidir(ctx: ContextoFinca, tipo: string) {
  return tipo === 'animal.identidad' ? puede(ctx.permisos, 'correccion_identidad', 'aprobar') : puede(ctx.permisos, 'animales', 'editar');
}

export function rutasRevisionSync(app: App, db: Db) {
  const Campo = z.object({ campo: z.string(), nombre: z.string(), base: z.unknown(), actual: z.unknown(), propuesto: z.unknown() });
  app.get('/fincas/:id/sync/revisiones', {
    schema: {
      tags: ['sync'], params: z.object({ id: uuid }), querystring: z.object({ estado: z.enum(['pendientes', 'resueltas']).default('pendientes') }),
      response: { 200: z.array(z.object({
        operationId: z.string(), tipo: z.string(), autor: z.string(), autorId: z.string(), ocurridoEn: z.string(), registradoEn: z.string(), recibidoEn: z.string(),
        animalId: z.string(), ide: z.string().nullable(), motivo: z.string().nullable(), mensaje: z.string().nullable(), campos: z.array(Campo),
        puedeAplicar: z.boolean(), puedeDescartar: z.boolean(),
        resolucion: z.object({ decision: z.string(), motivo: z.string(), por: z.string(), en: z.string() }).nullable(),
      })) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'animales', 'leer');
    const todas = puede(ctx.permisos, 'animales', 'editar');
    const pend = req.query.estado === 'pendientes';
    const filas = (await db.query(
      `SELECT o.*, u.nombre AS autor, r.decision, r.motivo AS r_motivo, r.resuelto_en, ru.nombre AS r_por
         FROM operacion_sync o JOIN usuario u ON u.id = o.usuario_id
         LEFT JOIN resolucion_sync r ON r.operation_id = o.operation_id LEFT JOIN usuario ru ON ru.id = r.resuelto_por
        WHERE o.finca_id = $1 AND o.estado = 'en_revision' AND (r.operation_id IS NULL) = $2 AND ($3 OR o.usuario_id = $4)
        ORDER BY o.recibido_en DESC LIMIT 200`, [ctx.fincaId, pend, todas, usuarioId])).rows;
    const out = [];
    for (const o of filas) {
      const c = o.resultado?.conflicto;
      if (!c) continue;
      const a = (await db.query('SELECT * FROM animal WHERE id = $1', [c.animalId])).rows[0];
      const actual = a ? valoresActuales(a) : {};
      out.push({
        operationId: o.operation_id, tipo: o.tipo, autor: o.autor, autorId: o.usuario_id, ocurridoEn: o.ocurrido_en.toISOString(), registradoEn: o.registrado_en.toISOString(), recibidoEn: o.recibido_en.toISOString(),
        animalId: c.animalId, ide: a?.ide ?? c.ide ?? null, motivo: c.payload?.motivo ?? null, mensaje: o.resultado?.mensaje ?? null,
        campos: (c.campos as CampoEnConflicto[]).map((x) => ({ ...x, nombre: NOMBRE_CAMPO_ANIMAL[x.campo] ?? x.campo, actual: pend ? actual[x.campo] ?? null : x.actual })),
        puedeAplicar: pend && puedeDecidir(ctx, o.tipo) && !ctx.archivada && !ctx.soloLectura,
        puedeDescartar: pend && (puedeDecidir(ctx, o.tipo) || o.usuario_id === usuarioId),
        resolucion: o.decision ? { decision: o.decision, motivo: o.r_motivo, por: o.r_por, en: o.resuelto_en.toISOString() } : null,
      });
    }
    return out;
  });

  app.post('/sync/revisiones/:operationId/resolver', {
    schema: {
      tags: ['sync'], params: z.object({ operationId: uuid }),
      body: z.object({ decision: z.enum(['aplicar', 'descartar']), motivo: z.string().trim().min(3).max(500) }),
      response: { 200: z.object({ decision: z.string(), version: z.number().nullable() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const o = (await tx.query('SELECT * FROM operacion_sync WHERE operation_id = $1 FOR UPDATE', [req.params.operationId])).rows[0];
      if (!o || o.estado !== 'en_revision' || !o.resultado?.conflicto) throw noEncontrado('Conflicto no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, o.finca_id);
      if ((await tx.query('SELECT 1 FROM resolucion_sync WHERE operation_id = $1', [o.operation_id])).rowCount) throw conflicto('ya_resuelto', 'Este conflicto ya fue resuelto.');
      const autoridad = puedeDecidir(ctx, o.tipo);
      if (!autoridad && !(b.decision === 'descartar' && o.usuario_id === usuarioId)) {
        throw prohibido(o.tipo === 'animal.identidad' ? 'Resolver un conflicto de identidad requiere autorización de propietario o gerente.' : 'No tiene permiso para resolver este conflicto.');
      }
      const c = o.resultado.conflicto;
      let version: number | null = null;
      if (b.decision === 'aplicar') {
        exigirEscritura(ctx, 'animales');
        const a = await animalDe(tx, ctx, c.animalId);
        const aud = { solicitanteId: o.usuario_id, aprobadorId: usuarioId, operationId: o.operation_id };
        if (o.tipo === 'animal.editar') version = (await aplicarEdicionAnimal(tx, ctx, usuarioId, a, Descriptivos.parse(c.payload.cambios), aud)).version;
        else version = (await aplicarIdentidad(tx, ctx, usuarioId, a, { ...Identidad.parse(c.payload.cambios), motivo: `${c.payload.motivo} · revisión: ${b.motivo}` }, aud)).version;
      }
      await tx.query('INSERT INTO resolucion_sync (operation_id, finca_id, decision, motivo, resultado, resuelto_por) VALUES ($1,$2,$3,$4,$5,$6)',
        [o.operation_id, ctx.fincaId, b.decision, b.motivo, JSON.stringify({ version }), usuarioId]);
      await auditar(tx, {
        cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'sync', accion: b.decision === 'aplicar' ? 'aplicar_conflicto' : 'descartar_conflicto',
        entidad: 'animal', entidadId: c.animalId, anteriores: { campos: c.campos }, nuevos: { cambios: c.payload.cambios ?? null }, motivo: b.motivo,
        solicitanteId: o.usuario_id, aprobadorId: usuarioId, operationId: o.operation_id,
      });
      return { decision: b.decision, version };
    });
  });

  /** Estado actual de operaciones enviadas por esta persona (para que el dispositivo sepa si su conflicto se resolvió). */
  app.post('/sync/estado', {
    schema: {
      tags: ['sync'], body: z.object({ operationIds: z.array(uuid).min(1).max(200) }),
      response: { 200: z.array(z.object({ operationId: z.string(), estado: z.string(), resolucion: z.object({ decision: z.string(), motivo: z.string() }).nullable() })) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const filas = (await db.query(
      `SELECT o.operation_id, o.estado, r.decision, r.motivo FROM operacion_sync o LEFT JOIN resolucion_sync r ON r.operation_id = o.operation_id
        WHERE o.operation_id = ANY($1::uuid[]) AND o.usuario_id = $2`, [req.body.operationIds, usuarioId])).rows;
    return filas.map((f) => ({ operationId: f.operation_id, estado: f.estado, resolucion: f.decision ? { decision: f.decision, motivo: f.motivo } : null }));
  });
}
