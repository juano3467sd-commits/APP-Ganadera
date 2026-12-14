import pg from 'pg';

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
