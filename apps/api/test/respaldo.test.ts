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

/** Huella de TODAS las tablas: filas y contenido (md5 de cada fila ordenada). Un respaldo que pierda o cambie algo no coincide. */
async function conteos(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const tablas = (await c.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.tablename as string);
  const out: Record<string, string> = {};
  for (const t of tablas) {
    const r = (await c.query(`SELECT count(*)::int AS n, md5(COALESCE(string_agg(md5(x::text), '' ORDER BY md5(x::text)), '')) AS h FROM ${t} x`)).rows[0];
    out[t] = `${r.n}:${r.h}`;
  }
  await c.end();
  return out;
}

describe('Respaldo y restauración', () => {
  it('respaldo cifrado se restaura en una base nueva con los mismos datos', async () => {
    const u = await registrar(e, 'Respaldo');
    const f = await crearFinca(e, u, 'R1');
    await incorporar(e, u, [{ fincaId: f, rol: 'operario' }]);
    // Datos operativos y económicos de varios módulos, para que el respaldo los cubra todos
    expect((await api(e, 'POST', `/fincas/${f}/lotes`, u.token, { codigo: 'L1', nombre: 'Lote uno', sistema: 'cria' })).status).toBe(201);
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()); const ddmm = `${hoy.slice(8, 10)}/${hoy.slice(5, 7)}/${hoy.slice(0, 4)}`;
    const csv = (filas: string[][]) => ({ nombre: 'datos.csv', base64: Buffer.from(filas.map((x) => x.join(';')).join('\r\n')).toString('base64') });
    const imp = await api(e, 'POST', `/fincas/${f}/importaciones`, u.token, { operationId: crypto.randomUUID(), tipo: 'animales', archivo: csv([['IDE', 'Sexo', 'Origen', 'Fecha de ingreso', 'Peso de ingreso (kg)', 'Lote'], ['5001', 'H', 'Inventario inicial', ddmm, '320', 'L1'], ['5002', 'M', 'Inventario inicial', ddmm, '280', 'L1']]) });
    expect(imp.status).toBe(201);
    expect((await api(e, 'POST', `/fincas/${f}/costos`, u.token, { operationId: crypto.randomUUID(), fecha: hoy, categoria: 'mano_obra', clase: 'indirecto', descripcion: 'Jornal', montoCentavos: 100_000_00, destino: 'finca', metodoDistribucion: 'animales' })).status).toBe(201);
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
