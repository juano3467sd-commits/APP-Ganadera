// Genera docs/api/openapi.json a partir de los esquemas de las rutas (fuente única de verdad).
import { mkdirSync, writeFileSync } from 'node:fs';
import { construirApp } from '../src/app';
import { CorreoMemoria } from '../src/comun/correo';
import type { Db } from '../src/db/pool';

const app = await construirApp({
  config: { NODE_ENV: 'test', PORT: 0, HOST: '127.0.0.1', DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), APP_URL: 'http://localhost', CORS_ORIGINS: '', CONFIAR_PROXY: 'no', LIMITE_POR_MINUTO: 1200, MIGRAR_AL_ARRANCAR: 'no', CORREO_REMITENTE_NOMBRE: 'Aplicación Ganadera' },
  db: {} as Db, correo: new CorreoMemoria(),
});
await app.ready();
const destino = new URL('../../../docs/api/', import.meta.url).pathname;
mkdirSync(destino, { recursive: true });
writeFileSync(destino + 'openapi.json', JSON.stringify(app.swagger(), null, 2));
console.log('docs/api/openapi.json generado');
await app.close();
