import { uuidv7 } from '@ganadera/domain';
import type { Tx } from '../db/pool';

export interface EntradaAuditoria {
  cuentaId?: string | null;
  fincaId?: string | null;
  usuarioId?: string | null;
  dispositivo?: string | null;
  modulo: string;
  accion: string;
  entidad: string;
  entidadId?: string | null;
  anteriores?: unknown;
  nuevos?: unknown;
  motivo?: string | null;
  solicitanteId?: string | null;
  aprobadorId?: string | null;
  ejecutorId?: string | null;
  operationId?: string | null;
}

/** Campos que nunca se guardan en auditoría (secretos). */
const CAMPOS_SECRETOS = new Set(['hash_contrasena', 'contrasena', 'hash_token', 'hash_refresh', 'token']);
function limpiar(v: unknown): unknown {
  if (v === null || v === undefined || typeof v !== 'object') return v ?? null;
  if (Array.isArray(v)) return v.map(limpiar);
  return Object.fromEntries(Object.entries(v).filter(([k]) => !CAMPOS_SECRETOS.has(k)).map(([k, x]) => [k, limpiar(x)]));
}

/** Se llama dentro de la misma transacción del cambio: si el cambio se revierte, la auditoría también. */
export async function auditar(tx: Tx, e: EntradaAuditoria): Promise<void> {
  await tx.query(
    `INSERT INTO auditoria (id, cuenta_id, finca_id, usuario_id, dispositivo, modulo, accion, entidad, entidad_id,
       valores_anteriores, valores_nuevos, motivo, solicitante_id, aprobador_id, ejecutor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      uuidv7(), e.cuentaId ?? null, e.fincaId ?? null, e.usuarioId ?? null, e.dispositivo ?? null, e.modulo, e.accion,
      e.entidad, e.entidadId ?? null, JSON.stringify(limpiar(e.anteriores)), JSON.stringify(limpiar(e.nuevos)),
      e.motivo ?? null, e.solicitanteId ?? null, e.aprobadorId ?? null, e.ejecutorId ?? null, e.operationId ?? null,
    ],
  );
}
