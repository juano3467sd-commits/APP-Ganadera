import { chromium } from 'playwright';
// Recorre la app de demostración contra una API real (con datos ficticios) y guarda cada respuesta GET:
// así la versión "Probar en Claude" muestra exactamente lo que mostraría el servidor.
import { writeFileSync } from 'node:fs';
const API = process.env.API ?? 'http://localhost:3001';
const WEB = process.env.WEB ?? 'http://localhost:8082';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
const datos = {};
await p.route('https://demo.invalid/**', async (r) => {
  const u = new URL(r.request().url());
  const res = await r.fetch({ url: API + u.pathname + u.search });
  if (r.request().method() === 'GET' && res.ok()) {
    try { datos[u.pathname.replace('/api/v1', '') + u.search] = await res.json(); } catch { /* no json */ }
  }
  await r.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
});
await p.goto(WEB + '/');
await p.getByLabel('Correo').fill('demo@ganadera.local');
await p.getByLabel('Contraseña').fill('demo-demo-123');
await p.getByRole('button', { name: 'Ingresar' }).click();
await p.getByText('La Esperanza (demo)').first().waitFor();
const ir = async (ruta) => { await p.goto(WEB + ruta); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(500); };
const g = async (ruta) => p.evaluate(async ([api, ruta]) => {
  const t = JSON.parse(sessionStorage.getItem('ganadera.tokens')).accessToken;
  return (await fetch(`${api}/api/v1${ruta}`, { headers: { authorization: `Bearer ${t}` } })).json();
}, [API, ruta]);
const me = await g('/me');
for (const r of ['/', '/fincas', '/tablero', '/informes', '/tareas', '/sincronizacion']) await ir(r);
for (const f of me.fincas) {
  for (const s of ['', '/animales', '/lotes', '/potreros', '/movimientos', '/solicitar-movimiento', '/sanidad', '/registrar-sanidad', '/protocolos', '/reproduccion', '/ceba', '/alimentacion', '/inventario', '/compras', '/ventas', '/costos', '/ingresos', '/rentabilidad', '/alertas', '/calidad', '/auditoria', '/personal', '/importar', '/nuevo-animal', '/conflictos']) await ir(`/fincas/${f.id}${s}`);
  const animales = await g(`/fincas/${f.id}/animales`);
  for (const a of animales) await ir(`/animales/${a.id}`);
  for (const l of await g(`/fincas/${f.id}/lotes`)) await ir(`/lotes/${l.id}`);
  for (const x of await g(`/fincas/${f.id}/potreros`)) await ir(`/potreros/${x.id}`);
  const san = await g(`/fincas/${f.id}/sanidad`);
  for (const x of (Array.isArray(san) ? san : san.registros ?? []).slice(0, 15)) await ir(`/sanidad/${x.id}`);
}
writeFileSync(process.env.SALIDA ?? '/tmp/demo-datos.json', JSON.stringify({ capturado: new Date().toISOString(), usuario: me.usuario, datos }));
console.log(`Capturadas ${Object.keys(datos).length} respuestas`);
await b.close();
