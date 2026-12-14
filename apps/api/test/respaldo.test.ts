/** Aceptación 15: los respaldos se restauran mediante un procedimiento probado. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno } from './helpers';

const SCRIPTS = new URL('../scripts/', import.meta.url).pathname;
let e: Entorno;
const nombreDestino = `ganadera_r_${Date.now()}`;
let urlDestino = '';
beforeAll(async () => {
  e = await crearEntorno();
  urlDestino = e.adminUrl.replace(/\/[^/]+$/, `/${nombreDestino}`);
  await e.admin.query(`CREATE DATABASE ${nombreDestino}`);
});
afterAll(async () => {
  const c = new pg.Client({ connectionString: urlDestino.replace(/\/[^/]+$/, '/postgres') });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${nombreDestino} WITH (FORCE)`);
  await c.end();
  await e?.cerrar();
});

const TABLAS = ['usuario', 'cuenta', 'membresia_cuenta', 'empresa', 'finca', 'asignacion_rol', 'invitacion', 'auditoria', 'schema_migrations'];
async function conteos(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const out: Record<string, number> = {};
  for (const t of TABLAS) out[t] = (await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
  out.hashAuditoria = (await c.query(`SELECT md5(string_agg(id::text || accion, ',' ORDER BY id)) AS h FROM auditoria`)).rows[0].h;
  await c.end();
  return out;
}

describe('Respaldo y restauración', () => {
  it('respaldo cifrado se restaura en una base nueva con los mismos datos', async () => {
    const u = await registrar(e, 'Respaldo');
    const f = await crearFinca(e, u, 'R1');
    await incorporar(e, u, [{ fincaId: f, rol: 'operario' }]);
    const dir = mkdtempSync(join(tmpdir(), 'resp-'));
    const env = { ...process.env, BACKUP_KEY: 'clave-de-prueba-123' };
    const archivo = execFileSync(join(SCRIPTS, 'respaldo.sh'), [e.adminUrl, dir], { env }).toString().trim();
    expect(archivo).toMatch(/\.dump\.enc$/);
    execFileSync(join(SCRIPTS, 'restaurar.sh'), [archivo, urlDestino], { env });
    expect(await conteos(urlDestino)).toEqual(await conteos(e.adminUrl));
    // La restauración conserva las protecciones (disparador de auditoría solo-inserción).
    const c = new pg.Client({ connectionString: urlDestino });
    await c.connect();
    await expect(c.query(`DELETE FROM auditoria`)).rejects.toThrow(/solo inserción/);
    await c.end();
    expect((await api(e, 'GET', '/me', u.token)).status).toBe(200);
  });
  it('se niega a restaurar sobre una base con datos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'resp-'));
    const archivo = execFileSync(join(SCRIPTS, 'respaldo.sh'), [e.adminUrl, dir]).toString().trim();
    expect(() => execFileSync(join(SCRIPTS, 'restaurar.sh'), [archivo, e.adminUrl], { stdio: 'pipe' })).toThrow(/no está vacía/);
  });
  it('detecta un archivo de respaldo dañado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'resp-'));
    const archivo = execFileSync(join(SCRIPTS, 'respaldo.sh'), [e.adminUrl, dir]).toString().trim();
    writeFileSync(archivo, 'dañado');
    expect(() => execFileSync(join(SCRIPTS, 'restaurar.sh'), [archivo, urlDestino], { stdio: 'pipe' })).toThrow(/Checksum/);
  });
});
