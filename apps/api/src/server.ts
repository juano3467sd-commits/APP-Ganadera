import { cargarConfig } from './config';
import { construirApp } from './app';
import { crearPool } from './db/pool';
import { CorreoBrevo, CorreoConsola } from './comun/correo';
import { migrar } from './db/migrar';

const config = cargarConfig();
if (config.MIGRAR_AL_ARRANCAR === 'si' && config.DATABASE_ADMIN_URL) {
  const r = await migrar(config.DATABASE_ADMIN_URL, { usuarioApp: config.DATABASE_APP_USER });
  console.log(`Migraciones: ${r.aplicadas.length} aplicadas, ${r.yaAplicadas.length} ya estaban.`);
}
const db = crearPool(config.DATABASE_URL);
const correo = config.BREVO_API_KEY && config.CORREO_REMITENTE
  ? new CorreoBrevo(config.BREVO_API_KEY, { email: config.CORREO_REMITENTE, nombre: config.CORREO_REMITENTE_NOMBRE })
  : new CorreoConsola();
const app = await construirApp({ config, db, correo });
await app.listen({ port: config.PORT, host: config.HOST });

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, async () => { await app.close(); await db.end(); process.exit(0); });
}
