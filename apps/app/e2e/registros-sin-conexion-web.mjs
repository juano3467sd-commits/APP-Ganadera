import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// §19: sin señal en la finca, la propietaria registra un costo, un ingreso y cambia una tarea. Todo queda en la cola del
// dispositivo con el mismo operationId; al volver la conexión se envía una sola vez (reenviar no duplica).
import { writeFileSync } from 'node:fs';
const salida = process.env.SALIDA ?? '.';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const errores = [];
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error' && !/internetdisconnected|Failed to fetch|ERR_INTERNET|net::/.test(x.text())) errores.push(x.text()); });
await m.goto('http://localhost:8081/');
await m.getByLabel('Correo').fill('demo@ganadera.local');
await m.getByLabel('Contraseña').fill('demo-demo-123');
await m.getByRole('button', { name: 'Ingresar' }).click();
await m.getByText('La Esperanza (demo)').first().waitFor();
const marca = Date.now().toString(36);
const COSTO = `Jornal sin señal ${marca}`, INGRESO = `Venta de leche sin señal ${marca}`, TAREA = `Revisar cerca sin señal ${marca}`;
const { finca, api } = await m.evaluate(async (titulo) => {
  const t = JSON.parse(sessionStorage.getItem('ganadera.tokens')).accessToken;
  const h = { authorization: `Bearer ${t}`, 'content-type': 'application/json' };
  const me = await (await fetch('http://localhost:3000/api/v1/me', { headers: h })).json();
  const finca = me.fincas.find((f) => f.nombre === 'La Esperanza (demo)').id;
  const r = await fetch(`http://localhost:3000/api/v1/fincas/${finca}/tareas`, { method: 'POST', headers: h, body: JSON.stringify({ operationId: crypto.randomUUID(), titulo, responsableId: me.usuario.id, fechaLimite: new Date().toISOString().slice(0, 10), prioridad: 'importante' }) });
  if (!r.ok) throw new Error(`tarea ${r.status} ${await r.text()}`);
  return { finca, api: t };
}, TAREA);
const offline = () => m.route('**/api/v1/**', (r) => r.abort('internetdisconnected'));
const online = () => m.unroute('**/api/v1/**');

// Costo
await m.goto(`http://localhost:8081/fincas/${finca}/costos`);
await m.getByRole('button', { name: 'Registrar costo' }).waitFor();
await m.waitForTimeout(800);
await offline();
await m.getByLabel('Descripción').fill(COSTO);
await m.getByLabel('Valor (COP)').fill('80.000');
await m.getByRole('radio', { name: 'Finca', exact: true }).click();
await m.getByRole('button', { name: 'Registrar costo' }).click();
await m.getByText(/^Costo de .*Sin conexión: quedó guardado en este dispositivo/).waitFor();
await m.screenshot({ path: `${salida}/celular-costo-sin-conexion.png`, fullPage: true });
await online();
// Ingreso
await m.goto(`http://localhost:8081/fincas/${finca}/ingresos`);
await m.getByRole('button', { name: 'Registrar ingreso' }).waitFor();
await m.waitForTimeout(800);
await offline();
await m.getByLabel('Descripción').fill(INGRESO);
await m.getByLabel('Valor (COP)').fill('250.000');
await m.getByRole('button', { name: 'Registrar ingreso' }).click();
await m.getByText(/^Ingreso de .*Sin conexión: quedó guardado en este dispositivo/).waitFor();
await online();
// Tarea
await m.goto('http://localhost:8081/tareas');
await m.getByText(TAREA, { exact: true }).waitFor();
await offline();
const t = m.locator('div').filter({ has: m.getByText(TAREA, { exact: true }) }).filter({ has: m.getByRole('button', { name: 'Iniciar' }) }).last();
await t.getByRole('button', { name: 'Iniciar' }).click();
await m.getByText(/^Tarea «.*»: en proceso\. Sin conexión: quedó guardado/).waitFor();
// En la cola (aún sin conexión)
await m.goto('http://localhost:8081/sincronizacion');
for (const x of [COSTO, INGRESO, TAREA]) await m.getByText(new RegExp(x)).first().waitFor();
await m.screenshot({ path: `${salida}/celular-cola-registros.png`, fullPage: true });
// Vuelve la conexión
await online();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('No hay registros pendientes.').waitFor();
// Llegaron una sola vez
const r = await m.evaluate(async ({ finca, api, COSTO, INGRESO, TAREA }) => {
  const h = { authorization: `Bearer ${api}` };
  const g = async (p) => (await fetch(`http://localhost:3000/api/v1${p}`, { headers: h })).json();
  const costos = (await g(`/fincas/${finca}/costos`)).filter((c) => c.descripcion === COSTO).length;
  const ingresos = (await g(`/fincas/${finca}/ingresos`)).filter((c) => c.descripcion === INGRESO).length;
  const tarea = (await g(`/fincas/${finca}/tareas`)).find((x) => x.titulo === TAREA);
  return { costos, ingresos, estado: tarea?.estado };
}, { finca, api, COSTO, INGRESO, TAREA });
if (r.costos !== 1 || r.ingresos !== 1 || r.estado !== 'en_proceso') throw new Error(`Resultado inesperado ${JSON.stringify(r)}`);
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK registros sin conexión: costo, ingreso y tarea en cola y enviados una sola vez', JSON.stringify(r));
