// Celular: SQLite del dispositivo (misma base que la cola). Cada lectura guardada lleva la finca para purgarla al revocar.
import * as SQLite from 'expo-sqlite';
import type { AlmacenCopia } from './copia-tipos';

let db: SQLite.SQLiteDatabase | null = null;
async function abrir() {
  if (db) return db;
  db = await SQLite.openDatabaseAsync('ganadera.db');
  await db.execAsync(`CREATE TABLE IF NOT EXISTS copia_local (
    usuario_id TEXT NOT NULL, ruta TEXT NOT NULL, finca_id TEXT, json TEXT NOT NULL, guardado_en TEXT NOT NULL, PRIMARY KEY (usuario_id, ruta))`);
  return db;
}
export const almacenCopia: AlmacenCopia = {
  async obtener(u, ruta) {
    const f = await (await abrir()).getFirstAsync<{ json: string; guardado_en: string }>('SELECT json, guardado_en FROM copia_local WHERE usuario_id = ? AND ruta = ?', [u, ruta]);
    return f ? { json: f.json, guardadoEn: f.guardado_en } : null;
  },
  async guardar(u, ruta, fincaId, json) {
    await (await abrir()).runAsync(
      `INSERT INTO copia_local (usuario_id, ruta, finca_id, json, guardado_en) VALUES (?,?,?,?,?)
       ON CONFLICT(usuario_id, ruta) DO UPDATE SET finca_id = excluded.finca_id, json = excluded.json, guardado_en = excluded.guardado_en`,
      [u, ruta, fincaId, json, new Date().toISOString()]);
  },
  async purgar(u, vigentes) {
    const d = await abrir();
    if (vigentes === null) return (await d.runAsync('DELETE FROM copia_local WHERE usuario_id = ?', [u])).changes;
    const lista = vigentes.length ? vigentes : [''];
    return (await d.runAsync(`DELETE FROM copia_local WHERE usuario_id = ? AND finca_id IS NOT NULL AND finca_id NOT IN (${lista.map(() => '?').join(',')})`, [u, ...lista])).changes;
  },
  async resumen(u) {
    const filas = await (await abrir()).getAllAsync<{ finca_id: string | null; n: number; bytes: number; ultima: string }>(
      'SELECT finca_id, count(*) AS n, sum(length(json)) AS bytes, max(guardado_en) AS ultima FROM copia_local WHERE usuario_id = ? GROUP BY finca_id', [u]);
    return filas.map((f) => ({ fincaId: f.finca_id, registros: f.n, bytes: f.bytes, ultima: f.ultima }));
  },
};
