/** Aceptación 21: migraciones repetibles, inmutables y que preservan datos. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrar, DIR_MIGRACIONES } from '../src/db/migrar';
import { crearEntorno, crearFinca, registrar, type Entorno } from './helpers';

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => e?.cerrar());

describe('Migraciones', () => {
  it('aplicar de nuevo no cambia nada', async () => {
    const r = await migrar(e.adminUrl);
    expect(r.aplicadas).toEqual([]);
    expect(r.yaAplicadas.length).toBeGreaterThan(0);
  });
  it('una migración nueva preserva los datos existentes', async () => {
    const u = await registrar(e, 'Datos previos');
    const finca = await crearFinca(e, u, 'M1');
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    cpSync(DIR_MIGRACIONES, dir, { recursive: true });
    writeFileSync(join(dir, '9999_prueba.sql'), `ALTER TABLE finca ADD COLUMN prueba_migracion text DEFAULT 'x';`);
    const r = await migrar(e.adminUrl, { dir });
    expect(r.aplicadas).toEqual(['9999_prueba.sql']);
    const { rows } = await e.admin.query('SELECT nombre, prueba_migracion FROM finca WHERE id = $1', [finca]);
    expect(rows[0]).toEqual({ nombre: 'Finca M1', prueba_migracion: 'x' });
  });
  it('detecta una migración ya aplicada que fue modificada', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    cpSync(DIR_MIGRACIONES, dir, { recursive: true });
    appendFileSync(join(dir, '0001_base.sql'), '\n-- cambio no permitido\n');
    await expect(migrar(e.adminUrl, { dir })).rejects.toThrow(/modificada/);
  });
  it('una migración con error se revierte por completo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    cpSync(DIR_MIGRACIONES, dir, { recursive: true });
    writeFileSync(join(dir, '9998_rota.sql'), `CREATE TABLE tabla_parcial (id int); SELECT * FROM tabla_que_no_existe;`);
    await expect(migrar(e.adminUrl, { dir })).rejects.toThrow(/9998_rota/);
    const { rows } = await e.admin.query(`SELECT to_regclass('tabla_parcial') AS t`);
    expect(rows[0].t).toBeNull();
  });
});
