import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construirApp, type App } from '../src/app';
import { CorreoMemoria } from '../src/comun/correo';
import { api, crearEntorno, registrar, type Entorno } from './helpers';

// Fase 5, revisión de seguridad: cabeceras, límites de solicitudes y documentación fuera de producción.
describe('seguridad de la API', () => {
  let e: Entorno;
  let limitada: App;
  let produccion: App;
  const config = { PORT: 0, HOST: '127.0.0.1', DATABASE_URL: '', JWT_SECRET: 'secreto-de-pruebas-0123456789-0123456789', APP_URL: 'http://app.local', CORS_ORIGINS: 'http://app.local', CONFIAR_PROXY: 'no' as const, MIGRAR_AL_ARRANCAR: 'no' as const, CORREO_REMITENTE_NOMBRE: 'Aplicación Ganadera' };
  beforeAll(async () => {
    e = await crearEntorno();
    limitada = await construirApp({ config: { ...config, NODE_ENV: 'development', LIMITE_POR_MINUTO: 60 }, db: e.db, correo: new CorreoMemoria() });
    produccion = await construirApp({ config: { ...config, NODE_ENV: 'production', LIMITE_POR_MINUTO: 1200 }, db: e.db, correo: new CorreoMemoria() });
  });
  afterAll(async () => { await limitada.close(); await produccion.close(); await e.cerrar(); });

  it('responde con cabeceras de seguridad y sin caché cuando hay sesión', async () => {
    const u = await registrar(e, 'Seguridad');
    const r = await e.app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${u.token}` } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('limita las solicitudes por persona y no confía en X-Forwarded-For sin proxy', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 65; i++) {
      // Cambiar la IP "reenviada" no debe dar solicitudes nuevas
      const r = await limitada.inject({ method: 'GET', url: '/api/v1/me', headers: { 'x-forwarded-for': `10.0.0.${i}` } });
      estados.push(r.statusCode);
    }
    expect(estados.slice(0, 60).every((s) => s === 401)).toBe(true);
    expect(estados.slice(60).every((s) => s === 429)).toBe(true);
  });

  it('el ingreso tiene un límite propio más estricto', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 12; i++) estados.push((await limitada.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'nadie@prueba.co', contrasena: 'incorrecta-123' } })).statusCode);
    expect(estados.filter((s) => s === 429).length).toBeGreaterThanOrEqual(2);
  });

  it('no publica la documentación interactiva en producción y exige HTTPS', async () => {
    expect((await produccion.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
    const r = await produccion.inject({ method: 'GET', url: '/api/v1/me' });
    expect(r.headers['strict-transport-security']).toContain('max-age=');
    expect((await api(e, 'GET', '/me')).status).toBe(401);
  });

  it('monitoreo: estado detallado sin datos personales e identificador en cada respuesta', async () => {
    const r = await e.app.inject({ method: 'GET', url: '/salud/detalle' });
    expect(r.statusCode).toBe(200);
    const d = JSON.parse(r.body);
    expect(d).toMatchObject({ estado: 'ok', baseDatos: { estado: 'ok' } });
    expect(typeof d.solicitudes).toBe('number');
    expect(r.body).not.toMatch(/@/);
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
