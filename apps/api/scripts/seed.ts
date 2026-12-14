// Datos de DEMOSTRACIÓN para desarrollo local. Nunca ejecutar en producción.
import 'dotenv/config';
import { cargarConfig } from '../src/config';

const config = cargarConfig();
if (config.NODE_ENV === 'production') throw new Error('El seed de demostración no se ejecuta en producción.');
const base = `http://localhost:${config.PORT}/api/v1`;
const post = async (url: string, body: unknown, token?: string) => {
  const r = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const reg = await post('/auth/registro', { email: 'demo@ganadera.local', nombre: 'Propietario Demo', contrasena: 'demo-demo-123', nombreCuenta: 'Ganadería Demo (datos de prueba)' });
const sesion = reg.status === 201 ? reg.body : (await post('/auth/login', { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body;
const me = await (await fetch(base + '/me', { headers: { authorization: `Bearer ${sesion.accessToken}` } })).json();
const cuentaId = me.cuentas[0].id;
const empresas = await (await fetch(`${base}/cuentas/${cuentaId}/empresas`, { headers: { authorization: `Bearer ${sesion.accessToken}` } })).json();
for (const [codigo, nombre, municipio, departamento, area] of [['DEMO-1', 'La Esperanza (demo)', 'Montería', 'Córdoba', 250], ['DEMO-2', 'El Recreo (demo)', 'Puerto Boyacá', 'Boyacá', 180]] as const) {
  const r = await post(`/cuentas/${cuentaId}/fincas`, { empresaId: empresas[0].id, nombre, codigo, municipio, departamento, areaHa: area }, sesion.accessToken);
  console.log(codigo, r.status === 201 ? 'creada' : `omitida (${r.body?.error})`);
}
console.log('Usuario demo: demo@ganadera.local / demo-demo-123');
