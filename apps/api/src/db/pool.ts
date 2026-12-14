import pg from 'pg';

// Columnas DATE (sin hora): se leen como medianoche UTC para que .toISOString().slice(0, 10) devuelva siempre
// la misma fecha guardada, sin importar la zona horaria del servidor.
pg.types.setTypeParser(1082, (v: string) => new Date(`${v}T00:00:00Z`));

// numeric → string por defecto en pg; se convierte explícitamente donde se necesite.
export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function crearPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10 });
}

/** Ejecuta fn en una transacción. Si fn lanza, se revierte todo (principio: sin cambios parciales). */
export async function enTransaccion<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    const r = await fn(tx);
    await tx.query('COMMIT');
    return r;
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    tx.release();
  }
}
export type Consultor = Db | Tx;
