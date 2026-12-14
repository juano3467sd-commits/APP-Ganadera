import { cargarConfig } from './config';
import { construirApp } from './app';
import { crearPool } from './db/pool';
import { CorreoConsola } from './comun/correo';

const config = cargarConfig();
const db = crearPool(config.DATABASE_URL);
const app = await construirApp({ config, db, correo: new CorreoConsola() });
await app.listen({ port: config.PORT, host: config.HOST });

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, async () => { await app.close(); await db.end(); process.exit(0); });
}
