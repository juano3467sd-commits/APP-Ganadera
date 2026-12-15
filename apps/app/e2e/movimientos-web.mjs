import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
import fs from 'node:fs';
// Flujo: el operario solicita un movimiento SIN CONEXIÓN → sincroniza → la propietaria aprueba y ejecuta → cambia la ubicación.
// Requiere la API de desarrollo con su salida en $API_LOG (para leer el enlace de invitación del adaptador de correo de consola).
const API = 'http://localhost:3000/api/v1';
const LOG = process.env.API_LOG ?? '/tmp/api.log';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo) ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const me = (await llamar('GET', '/me', dueno)).body;
const finca = me.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
const EMAIL_OP = 'operario.demo@ganadera.local';
let op = await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' });
if (op.status !== 200) {
  await llamar('POST', '/auth/registro', null, { email: EMAIL_OP, nombre: 'Operario Demo', contrasena: 'demo-demo-123', crearCuenta: false });
  op = await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' });
}
const opMe = (await llamar('GET', '/me', op.body.accessToken)).body;
if (!opMe.fincas.some((f) => f.id === finca.id)) {
  const inv = await llamar('POST', `/cuentas/${finca.cuentaId}/invitaciones`, dueno, { email: EMAIL_OP, asignaciones: [{ fincaId: finca.id, rol: 'operario' }] });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  await new Promise((r) => setTimeout(r, 500));
  const token = fs.readFileSync(LOG, 'utf8').split('invitacion?token=').pop().split(/[\s"\\]/)[0];
  const ac = await llamar('POST', '/invitaciones/aceptar', op.body.accessToken, { token });
  if (ac.status !== 200) throw new Error(JSON.stringify(ac.body));
}
const sufijo = String(Math.floor(100 + Math.random() * 899));
const destino = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `D${sufijo}`, nombre: 'Destino prueba', sistema: 'levante' })).body;
const animales = (await llamar('GET', `/fincas/${finca.id}/animales`, dueno)).body.filter((a) => a.ide);
const pendientes = new Set((await llamar('GET', `/fincas/${finca.id}/movimientos`, dueno)).body.flatMap((m) => m.animales.map((x) => x.id)));
const animal = animales.find((a) => !pendientes.has(a.id));
console.log('Preparado: lote', destino.codigo, 'animal', animal.ide);

// --- Navegador ---
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').click();
  await p.getByText('Movimientos', { exact: true }).last().click();
};
const errores = [];
// 1) Operario en el celular, sin conexión
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, EMAIL_OP);
await m.getByText('+ Solicitar movimiento').click();
await m.getByRole('radio', { name: 'Cambiar de lote' }).click();
await m.getByRole('radio', { name: 'Todos los animales' }).click();
await m.getByRole('checkbox').filter({ hasText: animal.ide }).first().click();
await m.getByRole('radio', { name: destino.codigo, exact: true }).click();
await m.getByRole('radio', { name: 'Separación por desempeño' }).click();
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await m.getByRole('button', { name: 'Enviar solicitud' }).click();
await m.getByText('Solicitud guardada en el dispositivo').waitFor();
await m.screenshot({ path: `${salida}/movil-solicitud-offline.png`, fullPage: true });
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText(/Solicitud de movimiento: 1 animal → lote/).waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('Enviados: 1').waitFor();
const ub1 = (await llamar('GET', `/animales/${animal.id}`, dueno)).body.ubicacion;
if (ub1?.loteId === destino.id) throw new Error('La ubicación cambió antes de aprobar');
// 2) Propietaria en el computador: aprueba y ejecuta
const c = await b.newPage({ viewport: { width: 1366, height: 860 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
const tarjeta = c.locator('div').filter({ hasText: `1 animal → lote ${destino.codigo}` }).filter({ has: c.getByRole('button', { name: 'Aprobar' }) }).last();
await tarjeta.getByRole('button', { name: 'Aprobar' }).click();
await c.getByText('Movimiento aprobado.').waitFor();
await c.screenshot({ path: `${salida}/computador-movimiento-aprobado.png` });
await c.getByRole('button', { name: 'Marcar ejecutado' }).first().click();
await c.getByText('Movimiento ejecutado: la ubicación oficial se actualizó.').waitFor();
await c.getByRole('radio', { name: 'Ejecutados' }).click();
await c.getByText(`Ejecutó Propietario Demo`).first().waitFor();
await c.screenshot({ path: `${salida}/computador-movimientos-ejecutados.png` });
const ub2 = (await llamar('GET', `/animales/${animal.id}`, dueno)).body.ubicacion;
if (ub2?.loteId !== destino.id) throw new Error('La ubicación no cambió tras ejecutar');
if (errores.length) console.log('errores de consola:', errores);
console.log('MOVIMIENTOS OK', animal.ide, '→', destino.codigo);
await b.close();
