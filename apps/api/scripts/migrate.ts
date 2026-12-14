import 'dotenv/config';
import { migrar } from '../src/db/migrar';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error('Defina DATABASE_ADMIN_URL');
const r = await migrar(url, { usuarioApp: process.env.DATABASE_APP_USER });
console.log(`Migraciones aplicadas: ${r.aplicadas.length ? r.aplicadas.join(', ') : 'ninguna'} · ya aplicadas: ${r.yaAplicadas.length}`);
