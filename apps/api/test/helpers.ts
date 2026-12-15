import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { construirApp, type App } from '../src/app';
import { crearPool, type Db } from '../src/db/pool';
import { migrar } from '../src/db/migrar';
import { CorreoMemoria } from '../src/comun/correo';
import type { Config } from '../src/config';

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ganadera_admin:dev_admin@localhost:5432';
const APP_USER = process.env.TEST_DATABASE_APP_USER ?? 'ganadera_app';
const APP_PASS = process.env.TEST_DATABASE_APP_PASSWORD ?? 'dev_app';

export interface Entorno { app: App; db: Db; admin: Db; correo: CorreoMemoria; nombreDb: string; adminUrl: string; cerrar(): Promise<void> }

/** Crea una base de datos aislada por archivo de pruebas, aplica migraciones y construye la API. */
export async function crearEntorno(): Promise<Entorno> {
  const nombreDb = `ganadera_t_${randomBytes(5).toString('hex')}`;
  const root = new pg.Client({ connectionString: `${ADMIN}/postgres` });
  await root.connect();
  await root.query(`CREATE DATABASE ${nombreDb}`);
  await root.end();
  const adminUrl = `${ADMIN}/${nombreDb}`;
  await migrar(adminUrl, { usuarioApp: APP_USER });
  const host = new URL(ADMIN).host;
  const db = crearPool(`postgres://${APP_USER}:${APP_PASS}@${host}/${nombreDb}`);
  const admin = crearPool(adminUrl);
  const correo = new CorreoMemoria();
  const config: Config = {
    NODE_ENV: 'test', PORT: 0, HOST: '127.0.0.1', DATABASE_URL: '', JWT_SECRET: 'secreto-de-pruebas-0123456789-0123456789',
    APP_URL: 'http://app.local', CORS_ORIGINS: 'http://app.local', CONFIAR_PROXY: 'no', LIMITE_POR_MINUTO: 1200, MIGRAR_AL_ARRANCAR: 'no', CORREO_REMITENTE_NOMBRE: 'Aplicación Ganadera',
  };
  const app = await construirApp({ config, db, correo });
  return {
    app, db, admin, correo, nombreDb, adminUrl,
    async cerrar() {
      await app.close(); await db.end(); await admin.end();
      const r = new pg.Client({ connectionString: `${ADMIN}/postgres` });
      await r.connect();
      await r.query(`DROP DATABASE IF EXISTS ${nombreDb} WITH (FORCE)`);
      await r.end();
    },
  };
}

export interface Usuario { token: string; refresh: string; usuarioId: string; email: string; cuentaId: string; empresaId: string }

export async function api(e: Entorno, metodo: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token?: string, body?: unknown) {
  const r = await e.app.inject({ method: metodo, url: `/api/v1${url}`, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: body as object });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}

let n = 0;
export async function registrar(e: Entorno, nombre = 'Usuario', crearCuenta = true): Promise<Usuario> {
  const email = `u${++n}_${randomBytes(3).toString('hex')}@prueba.co`;
  const r = await api(e, 'POST', '/auth/registro', undefined, { email, nombre, contrasena: 'contrasena-segura-1', crearCuenta });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const me = await api(e, 'GET', '/me', r.body.accessToken);
  const cuentaId = me.body.cuentas[0]?.id ?? '';
  let empresaId = '';
  if (cuentaId) empresaId = (await api(e, 'GET', `/cuentas/${cuentaId}/empresas`, r.body.accessToken)).body[0].id;
  return { token: r.body.accessToken, refresh: r.body.refreshToken, usuarioId: r.body.usuarioId, email, cuentaId, empresaId };
}

export async function crearFinca(e: Entorno, u: Usuario, codigo: string): Promise<string> {
  const r = await api(e, 'POST', `/cuentas/${u.cuentaId}/fincas`, u.token, { empresaId: u.empresaId, nombre: `Finca ${codigo}`, codigo, areaHa: 120.5 });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body.id;
}

/** Invita a una persona nueva con roles en fincas y la hace aceptar. */
export async function incorporar(e: Entorno, dueno: Usuario, asignaciones: { fincaId: string; rol: string }[], nombre = 'Colaborador'): Promise<Usuario> {
  const persona = await registrar(e, nombre, false);
  const inv = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/invitaciones`, dueno.token, { email: persona.email, asignaciones });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const token = tokenDeCorreo(e, persona.email, 'invitacion');
  const ac = await api(e, 'POST', '/invitaciones/aceptar', persona.token, { token });
  if (ac.status !== 200) throw new Error(JSON.stringify(ac.body));
  return { ...persona, cuentaId: dueno.cuentaId, empresaId: dueno.empresaId };
}

export function tokenDeCorreo(e: Entorno, email: string, ruta: 'invitacion' | 'restablecer'): string {
  const m = [...e.correo.enviados].reverse().find((x) => x.para === email && x.texto.includes(`/${ruta}?token=`));
  if (!m) throw new Error(`No hay correo ${ruta} para ${email}`);
  return m.texto.split('token=')[1]!.split(/\s/)[0]!;
}
