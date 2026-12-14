/**
 * Sincronización offline-first (§19). Ver docs/fase-0/04-offline-first.md.
 * Cada operación lleva un operation_id generado en el dispositivo; repetirla devuelve el mismo resultado (idempotencia).
 */
import { z } from 'zod';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Db } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { ErrorApp } from '../comun/errores';
import { contextoFinca, exigirEscritura } from '../comun/acceso';
import { registrarPesaje } from './animales-servicio';
import { crearMovimiento } from './movimientos-servicio';
import { SolicitudMovimiento } from './movimientos';
import { registrarSanitario } from './sanidad-servicio';
import { RegistroSanitarioEntrada } from './sanidad';
import { registrarReproductivo } from './reproduccion-servicio';
import { ReproductivoEntrada } from './reproduccion';
import { iniciarCeba } from './ceba-servicio';
import { CebaEntrada } from './ceba';
import { registrarConsumo } from './alimentacion-servicio';
import { ConsumoEntrada } from './alimentacion';
import { procesarCambioAnimal, rutasRevisionSync } from './sync-animales';

const Operacion = z.object({
  operationId: z.string().uuid(),
  tipo: z.enum(['observacion.registrar', 'pesaje.registrar', 'movimiento.solicitar', 'sanidad.registrar', 'reproduccion.registrar', 'ceba.iniciar', 'alimentacion.registrar', 'animal.editar', 'animal.identidad', 'animal.estado']),
  fincaId: z.string().uuid(),
  ocurridoEn: z.string().datetime({ offset: true }).describe('Fecha real del hecho'),
  registradoEn: z.string().datetime({ offset: true }).describe('Fecha de registro en el dispositivo'),
  payload: z.record(z.string(), z.unknown()),
});
export type Operacion = z.infer<typeof Operacion>;

const Resultado = z.object({
  operationId: z.string(),
  estado: z.enum(['aplicada', 'rechazada', 'en_revision']),
  codigo: z.string().optional(),
  mensaje: z.string().optional(),
  entidadId: z.string().optional(),
  advertencias: z.array(z.string()).optional(),
  repetida: z.boolean(),
});
export type Resultado = z.infer<typeof Resultado>;

const PayloadObservacion = z.object({ id: z.string().uuid(), texto: z.string().trim().min(1).max(4000) });
const PayloadPesaje = z.object({ eventoId: z.string().uuid(), animalId: z.string().uuid(), kg: z.number().positive().max(2000), metodo: z.enum(['manual', 'bascula', 'cinta']).default('manual') });

async function procesar(db: Db, usuarioId: string, dispositivo: string | undefined, op: Operacion): Promise<Resultado> {
  const previo = async (): Promise<Resultado | null> => {
    const { rows } = await db.query<{ usuario_id: string; estado: Resultado['estado']; resultado: Partial<Resultado> }>(
      'SELECT usuario_id, estado, resultado FROM operacion_sync WHERE operation_id = $1', [op.operationId]);
    const p = rows[0];
    if (!p) return null;
    if (p.usuario_id !== usuarioId) {
      return { operationId: op.operationId, estado: 'rechazada', codigo: 'operation_id_en_uso', mensaje: 'Identificador de operación ya utilizado.', repetida: true };
    }
    return { ...p.resultado, operationId: op.operationId, estado: p.estado, repetida: true };
  };
  const ya = await previo();
  if (ya) return ya;

  const guardar = (tx: Parameters<Parameters<typeof enTransaccion>[1]>[0], r: Omit<Resultado, 'repetida'>) =>
    tx.query(
      `INSERT INTO operacion_sync (operation_id, usuario_id, finca_id, tipo, estado, resultado, dispositivo, ocurrido_en, registrado_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [op.operationId, usuarioId, op.fincaId, op.tipo, r.estado, JSON.stringify(r), dispositivo ?? null, op.ocurridoEn, op.registradoEn]);

  try {
    return await enTransaccion(db, async (tx) => {
      // Los permisos se validan con el estado ACTUAL del servidor, no con el del momento offline.
      const ctx = await contextoFinca(tx, usuarioId, op.fincaId);
      if (op.tipo === 'pesaje.registrar') {
        const p = PayloadPesaje.parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.eventoId };
        await guardar(tx, r);
        const res = await registrarPesaje(tx, ctx, usuarioId, { ...p, ocurridoEn: op.ocurridoEn, registradoEn: op.registradoEn, dispositivo, operationId: op.operationId });
        if (res.advertencias.length) {
          r.advertencias = res.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo === 'movimiento.solicitar') {
        // Solicitud offline (§19): queda en estado "solicitado"; la ubicación oficial no cambia hasta aprobar y ejecutar.
        const p = SolicitudMovimiento.omit({ operationId: true }).extend({ id: z.string().uuid() }).parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
        await guardar(tx, r);
        const c = await crearMovimiento(tx, ctx, usuarioId, { ...p, operationId: op.operationId, registradoEn: op.registradoEn }, 'solicitud');
        if (c.advertencias.length) {
          r.advertencias = c.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo === 'alimentacion.registrar') {
        // Consumo de alimento offline (§19): lote, selección o animal; conserva la fecha real.
        const p = ConsumoEntrada.omit({ operationId: true, ocurridoEn: true }).extend({ id: z.string().uuid() }).parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
        await guardar(tx, r);
        const s = await registrarConsumo(tx, ctx, usuarioId, { ...p, ocurridoEn: op.ocurridoEn, registradoEn: op.registradoEn, operationId: op.operationId, dispositivo });
        if (s.advertencias.length) {
          r.advertencias = s.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo === 'ceba.iniciar') {
        // Ingreso a ceba offline (§19): conserva la fecha real del ingreso.
        const p = CebaEntrada.omit({ operationId: true, ocurridoEn: true }).extend({ id: z.string().uuid(), animalId: z.string().uuid() }).parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
        await guardar(tx, r);
        const s = await iniciarCeba(tx, ctx, usuarioId, { ...p, ocurridoEn: op.ocurridoEn, registradoEn: op.registradoEn, operationId: op.operationId, dispositivo });
        if (s.advertencias.length) {
          r.advertencias = s.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo === 'reproduccion.registrar') {
        // Evento reproductivo offline (§19): servicio, diagnóstico, parto (con sus crías), destete, etc.
        const p = ReproductivoEntrada.omit({ operationId: true, ocurridoEn: true }).extend({ id: z.string().uuid(), animalId: z.string().uuid() }).parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
        await guardar(tx, r);
        const s = await registrarReproductivo(tx, ctx, usuarioId, { ...p, ocurridoEn: op.ocurridoEn, registradoEn: op.registradoEn, operationId: op.operationId, dispositivo });
        if (s.advertencias.length) {
          r.advertencias = s.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo === 'sanidad.registrar') {
        // Registro sanitario offline (§19): conserva la fecha real del evento y la de registro en el dispositivo.
        const p = RegistroSanitarioEntrada.omit({ operationId: true, ocurridoEn: true }).extend({ id: z.string().uuid() }).parse(op.payload);
        const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
        await guardar(tx, r);
        const s = await registrarSanitario(tx, ctx, usuarioId, { ...p, ocurridoEn: op.ocurridoEn, registradoEn: op.registradoEn, operationId: op.operationId, dispositivo });
        if (s.advertencias.length) {
          r.advertencias = s.advertencias;
          await tx.query('UPDATE operacion_sync SET resultado = $2 WHERE operation_id = $1', [op.operationId, JSON.stringify(r)]);
        }
        return { ...r, repetida: false };
      }
      if (op.tipo.startsWith('animal.')) {
        // Cambios sobre la ficha hechos sin conexión: se aplican, se combinan o quedan en revisión (D-108).
        const r = await procesarCambioAnimal(tx, ctx, usuarioId, op, dispositivo);
        await guardar(tx, r);
        return { ...r, repetida: false };
      }
      exigirEscritura(ctx, 'finca', 'leer');
      const p = PayloadObservacion.parse(op.payload);
      const r: Omit<Resultado, 'repetida'> = { operationId: op.operationId, estado: 'aplicada', entidadId: p.id };
      await guardar(tx, r); // reserva el operation_id primero: dos envíos simultáneos no pueden aplicar dos veces
      await tx.query(
        `INSERT INTO observacion (id, cuenta_id, finca_id, autor_id, texto, ocurrido_en, registrado_en, operation_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [p.id, ctx.cuentaId, ctx.fincaId, usuarioId, p.texto, op.ocurridoEn, op.registradoEn, op.operationId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo, modulo: 'sync', accion: op.tipo, entidad: 'observacion', entidadId: p.id, nuevos: p, operationId: op.operationId });
      return { ...r, repetida: false };
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      // Otro envío simultáneo de la misma operación ganó la carrera: devolver su resultado.
      const r = await previo();
      if (r) return r;
    }
    const rechazo: Omit<Resultado, 'repetida'> = e instanceof ErrorApp
      ? { operationId: op.operationId, estado: 'rechazada', codigo: e.codigo, mensaje: e.message }
      : e instanceof z.ZodError
        ? { operationId: op.operationId, estado: 'rechazada', codigo: 'validacion', mensaje: 'Datos de la operación inválidos.' }
        : (() => { throw e; })();
    // El rechazo también se guarda: reintentar devuelve el mismo resultado sin efectos.
    await enTransaccion(db, (tx) => guardar(tx, rechazo)).catch(() => {});
    return { ...rechazo, repetida: false };
  }
}

export async function rutasSync(app: App, { db }: Contexto) {
  app.post('/sync/push', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: {
      tags: ['sync'],
      body: z.object({ dispositivo: z.string().max(120).optional(), operaciones: z.array(Operacion).min(1).max(100) }),
      response: { 200: z.object({ resultados: z.array(Resultado) }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const resultados: Resultado[] = [];
    // En orden: cada operación en su propia transacción. Una falla no impide procesar las siguientes.
    for (const op of req.body.operaciones) resultados.push(await procesar(db, usuarioId, req.body.dispositivo, op));
    return { resultados };
  });

  rutasRevisionSync(app, db);

  app.get('/fincas/:id/observaciones', {
    schema: {
      tags: ['sync'], params: z.object({ id: z.string().uuid() }),
      response: { 200: z.array(z.object({ id: z.string(), texto: z.string(), autorId: z.string(), ocurridoEn: z.string(), registradoEn: z.string(), sincronizadoEn: z.string() })) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    const { rows } = await db.query('SELECT * FROM observacion WHERE finca_id = $1 ORDER BY ocurrido_en DESC LIMIT 200', [ctx.fincaId]);
    return rows.map((r) => ({
      id: r.id, texto: r.texto, autorId: r.autor_id, ocurridoEn: r.ocurrido_en.toISOString(),
      registradoEn: r.registrado_en.toISOString(), sincronizadoEn: r.sincronizado_en.toISOString(),
    }));
  });
}
