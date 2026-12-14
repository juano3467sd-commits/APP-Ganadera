// Cola offline persistente en SQLite del dispositivo. Los registros solo se eliminan tras confirmación del servidor.
import * as SQLite from 'expo-sqlite';
import type { AlmacenCola, OperacionLocal } from './cola-tipos';

let db: SQLite.SQLiteDatabase | null = null;
async function abrir() {
  if (db) return db;
  db = await SQLite.openDatabaseAsync('ganadera.db');
  await db.execAsync(`CREATE TABLE IF NOT EXISTS cola_operaciones (
    operation_id TEXT PRIMARY KEY NOT NULL, usuario_id TEXT NOT NULL, json TEXT NOT NULL, estado TEXT NOT NULL,
    intentos INTEGER NOT NULL DEFAULT 0, ultimo_error TEXT, creado_en TEXT NOT NULL)`);
  return db;
}
export const almacenCola: AlmacenCola = {
  async listar(usuarioId) {
    const d = await abrir();
    const filas = await d.getAllAsync<{ json: string }>('SELECT json FROM cola_operaciones WHERE usuario_id = ? ORDER BY creado_en', [usuarioId]);
    return filas.map((f) => JSON.parse(f.json) as OperacionLocal);
  },
  async guardar(op) {
    const d = await abrir();
    await d.runAsync(
      `INSERT INTO cola_operaciones (operation_id, usuario_id, json, estado, intentos, ultimo_error, creado_en) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(operation_id) DO UPDATE SET json = excluded.json, estado = excluded.estado, intentos = excluded.intentos, ultimo_error = excluded.ultimo_error`,
      [op.operationId, op.usuarioId, JSON.stringify(op), op.estado, op.intentos, op.ultimoError ?? null, op.registradoEn]);
  },
  async eliminar(operationId) {
    const d = await abrir();
    await d.runAsync('DELETE FROM cola_operaciones WHERE operation_id = ?', [operationId]);
  },
};
