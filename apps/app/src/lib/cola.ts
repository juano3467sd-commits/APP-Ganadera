/**
 * Cola de sincronización (outbox). Estados visibles: en cola, sincronizando, sincronizado, con error, en revisión, rechazada.
 * - El operation_id se genera una vez y se reutiliza en cada reintento (idempotencia en el servidor).
 * - Un error de red deja la operación "con_error" y conserva los datos locales.
 * - Solo se elimina localmente lo que el servidor confirmó como aplicado.
 */
import { uuidv7 } from '@ganadera/domain';
import { almacenCola } from './cola-almacen';
import type { OperacionLocal } from './cola-tipos';
import type { ClienteApi } from './api';

export async function encolarObservacion(usuarioId: string, fincaId: string, texto: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const ahora = new Date().toISOString();
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'observacion.registrar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: ahora,
    payload: { id: uuidv7(), texto }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

export const listarCola = (usuarioId: string) => almacenCola.listar(usuarioId);

let sincronizando = false;
/** Envía las operaciones pendientes en lotes. Devuelve un resumen. Nunca borra lo no confirmado. */
export async function sincronizar(api: ClienteApi, usuarioId: string): Promise<{ aplicadas: number; errores: number; rechazadas: number; revision: number; advertencias: string[] }> {
  if (sincronizando) return { aplicadas: 0, errores: 0, rechazadas: 0, revision: 0, advertencias: [] };
  sincronizando = true;
  const res = { aplicadas: 0, errores: 0, rechazadas: 0, revision: 0, advertencias: [] as string[] };
  try {
    const pendientes = (await almacenCola.listar(usuarioId)).filter((o) => o.estado === 'en_cola' || o.estado === 'con_error' || o.estado === 'sincronizando');
    for (let i = 0; i < pendientes.length; i += 50) {
      const lote = pendientes.slice(i, i + 50);
      for (const op of lote) await almacenCola.guardar({ ...op, estado: 'sincronizando' });
      try {
        const r = await api.post<{ resultados: { operationId: string; estado: string; codigo?: string; mensaje?: string; advertencias?: string[] }[] }>('/sync/push', {
          dispositivo: 'app', operaciones: lote.map(({ operationId, tipo, fincaId, ocurridoEn, registradoEn, payload }) => ({ operationId, tipo, fincaId, ocurridoEn, registradoEn, payload })),
        });
        for (const op of lote) {
          const rr = r.resultados.find((x) => x.operationId === op.operationId);
          if (rr?.estado === 'aplicada') { await almacenCola.eliminar(op.operationId); res.aplicadas++; res.advertencias.push(...(rr.advertencias ?? [])); }
          else if (rr?.estado === 'en_revision') { await almacenCola.guardar({ ...op, estado: 'en_revision', ultimoError: rr.mensaje }); res.revision++; }
          else { await almacenCola.guardar({ ...op, estado: 'rechazada', ultimoError: rr?.mensaje ?? 'Sin respuesta para esta operación' }); res.rechazadas++; }
        }
      } catch (e) {
        for (const op of lote) await almacenCola.guardar({ ...op, estado: 'con_error', intentos: op.intentos + 1, ultimoError: (e as Error).message });
        res.errores += lote.length;
        break; // sin conexión: se reintenta después, los datos quedan en el dispositivo
      }
    }
  } finally {
    sincronizando = false;
  }
  return res;
}

/** El usuario puede descartar manualmente una operación rechazada (queda su decisión explícita). */
export const descartar = (operationId: string) => almacenCola.eliminar(operationId);

/** Pesaje registrado en campo: queda en el dispositivo hasta que el servidor lo confirme. */
export async function encolarPesaje(usuarioId: string, fincaId: string, animalId: string, kg: number, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'pesaje.registrar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { eventoId: uuidv7(), animalId, kg, metodo: 'manual' }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/** Solicitud de movimiento en campo (§19): se envía cuando hay conexión; la ubicación no cambia hasta aprobar y ejecutar. */
export async function encolarSolicitudMovimiento(usuarioId: string, fincaId: string, datos: Record<string, unknown>, descripcion: string): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'movimiento.solicitar', fincaId,
    ocurridoEn: new Date().toISOString(), registradoEn: new Date().toISOString(),
    payload: { id: uuidv7(), ...datos, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/** Registro sanitario offline (§19): conserva la fecha real de aplicación; el servidor genera un evento por animal al sincronizar. */
export async function encolarSanidad(usuarioId: string, fincaId: string, datos: Record<string, unknown>, descripcion: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'sanidad.registrar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { id: uuidv7(), ...datos, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/** Evento reproductivo offline (§19): servicio, diagnóstico, parto con sus crías, destete… con la fecha real del hecho. */
export async function encolarReproduccion(usuarioId: string, fincaId: string, animalId: string, datos: Record<string, unknown>, descripcion: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'reproduccion.registrar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { id: uuidv7(), animalId, ...datos, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

export async function encolarCeba(usuarioId: string, fincaId: string, animalId: string, datos: Record<string, unknown>, descripcion: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'ceba.iniciar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { id: uuidv7(), animalId, ...datos, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/** Consumo de alimento offline (§19): lote, selección o animal, con la fecha real del suministro. */
export async function encolarAlimentacion(usuarioId: string, fincaId: string, datos: Record<string, unknown>, descripcion: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo: 'alimentacion.registrar', fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { id: uuidv7(), ...datos, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/**
 * Cambio en la ficha de un animal (datos, identidad o estado). Lleva la versión y los valores que vio el dispositivo:
 * el servidor combina, rechaza o deja en revisión si otra persona cambió lo mismo (§19.1).
 */
export async function encolarCambioAnimal(usuarioId: string, fincaId: string, tipo: 'animal.editar' | 'animal.identidad' | 'animal.estado', payload: Record<string, unknown>, descripcion: string, ocurridoEn = new Date()): Promise<OperacionLocal> {
  const op: OperacionLocal = {
    operationId: uuidv7(), usuarioId, tipo, fincaId,
    ocurridoEn: ocurridoEn.toISOString(), registradoEn: new Date().toISOString(),
    payload: { ...payload, descripcion }, estado: 'en_cola', intentos: 0,
  };
  await almacenCola.guardar(op);
  return op;
}

/** Consulta si los conflictos enviados por esta persona ya se resolvieron; los resueltos salen de la cola local. */
export async function actualizarRevisiones(api: ClienteApi, usuarioId: string): Promise<{ operationId: string; decision: string; motivo: string }[]> {
  const enRevision = (await almacenCola.listar(usuarioId)).filter((o) => o.estado === 'en_revision');
  if (!enRevision.length) return [];
  const r = await api.post<{ operationId: string; estado: string; resolucion: { decision: string; motivo: string } | null }[]>('/sync/estado', { operationIds: enRevision.map((o) => o.operationId) });
  const resueltas = r.filter((x) => x.resolucion).map((x) => ({ operationId: x.operationId, ...x.resolucion! }));
  for (const x of resueltas) await almacenCola.eliminar(x.operationId);
  return resueltas;
}
