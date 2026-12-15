import { cargarConfig } from './config';
import { construirApp } from './app';
import { crearPool } from './db/pool';
import { CorreoConsola } from './comun/correo';
import { migrar } from './db/migrar';

const config = cargarConfig();
if (config.MIGRAR_AL_ARRANCAR === 'si' && config.DATABASE_ADMIN_URL) {
  const r = await migrar(config.DATABASE_ADMIN_URL, { usuarioApp: config.DATABASE_APP_USER });
  console.log(`Migraciones: ${r.aplicadas.length} aplicadas, ${r.yaAplicadas.length} ya estaban.`);
}
const db = crearPool(config.DATABASE_URL);
const app = await construirApp({ config, db, correo: new CorreoConsola() });
await app.listen({ port: config.PORT, host: config.HOST });

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, async () => { await app.close(); await db.end(); process.exit(0); });
}
