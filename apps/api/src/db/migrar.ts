/**
 * Ejecutor de migraciones SQL versionadas (D-013).
 * - Aplica en orden los archivos NNNN_nombre.sql pendientes, cada uno en su transacción.
 * - Guarda checksum SHA-256: si un archivo ya aplicado cambia, se detiene (las migraciones son inmutables).
 * - Bloqueo consultivo para que dos procesos no migren a la vez.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

export interface ResultadoMigracion { aplicadas: string[]; yaAplicadas: string[] }

export const DIR_MIGRACIONES = new URL('../../migrations/', import.meta.url).pathname;

export async function migrar(adminUrl: string, opciones: { dir?: string; usuarioApp?: string } = {}): Promise<ResultadoMigracion> {
  const dir = opciones.dir ?? DIR_MIGRACIONES;
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727274)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, nombre text NOT NULL, checksum text NOT NULL, aplicado_en timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query<{ version: string; checksum: string }>('SELECT version, checksum FROM schema_migrations');
    const aplicadasPrevias = new Map(rows.map((r) => [r.version, r.checksum]));
    const archivos = readdirSync(dir).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
    const res: ResultadoMigracion = { aplicadas: [], yaAplicadas: [] };
    for (const archivo of archivos) {
      const version = archivo.slice(0, 4);
      const sql = readFileSync(join(dir, archivo), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previo = aplicadasPrevias.get(version);
      if (previo) {
        if (previo !== checksum) {
          throw new Error(`La migración ${archivo} fue modificada después de aplicarse (checksum distinto). Cree una migración nueva.`);
        }
        res.yaAplicadas.push(archivo);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, nombre, checksum) VALUES ($1, $2, $3)', [version, archivo, checksum]);
        await client.query('COMMIT');
        res.aplicadas.push(archivo);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Falló la migración ${archivo}: ${(e as Error).message}`);
      }
    }
    if (opciones.usuarioApp) {
      await client.query(`GRANT ganadera_app_role TO ${pg.escapeIdentifier(opciones.usuarioApp)}`);
    }
    return res;
  } finally {
    await client.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    await client.end();
  }
}
