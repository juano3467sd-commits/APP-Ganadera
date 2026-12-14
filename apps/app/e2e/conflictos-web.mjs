import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Aceptación 11 (§19.1): el mismo dato cambiado en dos dispositivos. En el celular, sin conexión, la propietaria cambia el
// nombre de un animal; en el computador, en línea, otra persona lo cambia a otro valor. Al volver la conexión, el cambio
// del celular NO sobrescribe: queda en revisión. En el computador se revisa (qué vio, qué hay hoy, qué propone) y se
// aplica con motivo; el celular se entera de la decisión y su cola queda vacía.
import { writeFileSync } from 'node:fs';
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const t = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', t)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
const IDE = String(Math.floor(1000 + Math.random() * 8980));
const animal = (await llamar('POST', `/fincas/${finca.id}/animales`, t, { ide: IDE, sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-02-01' })).body.id;
console.log('Preparado: animal', IDE);

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill('demo@ganadera.local');
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').first().waitFor();
};
const errores = [];
const editarNombre = async (p, nombre) => {
  await p.getByRole('button', { name: 'Editar datos' }).click();
  await p.getByLabel('Nombre', { exact: true }).fill(nombre);
  await p.getByRole('button', { name: 'Guardar datos' }).click();
};
// Celular: ficha cargada en línea, luego sin conexión para la sincronización
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error' && !/internetdisconnected|Failed to fetch|ERR_INTERNET/.test(x.text())) errores.push(`celular: ${x.text()}`); });
await entrar(m);
await m.goto(`http://localhost:8081/animales/${animal}`);
await m.getByRole('button', { name: 'Editar datos' }).waitFor();
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await editarNombre(m, 'Pinta');
await m.getByText('Cambio guardado en el dispositivo. Se enviará cuando haya conexión.').waitFor();
// Computador: en línea, otra persona cambia el mismo dato
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c);
await c.goto(`http://localhost:8081/animales/${animal}`);
await editarNombre(c, 'Manchada');
await c.getByText('Cambio registrado.').waitFor();
// Celular: vuelve la conexión
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText('1 registro(s) pendientes').waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText(/En revisión: 1\./).waitFor();
await m.getByText('Queda guardado aquí hasta que un responsable lo revise. No se perdió nada.').waitFor();
await m.screenshot({ path: `${salida}/celular-conflicto-en-revision.png`, fullPage: true });
if ((await llamar('GET', `/animales/${animal}`, t)).body.nombre !== 'Manchada') throw new Error('El cambio offline sobrescribió el dato');
// Computador: revisión
await c.goto(`http://localhost:8081/fincas/${finca.id}/conflictos`);
const tarjeta = c.locator('div').filter({ has: c.getByText(`Datos del animal: animal ${IDE}`, { exact: true }) }).filter({ has: c.getByRole('button', { name: 'Aplicar el cambio' }) }).last();
await tarjeta.getByText('Cuando lo cambió veía: (vacío)').waitFor();
await tarjeta.getByText('Hoy: Manchada').waitFor();
await tarjeta.getByText('Propone: Pinta').waitFor();
await c.screenshot({ path: `${salida}/computador-conflicto.png`, fullPage: true });
await tarjeta.getByRole('button', { name: 'Aplicar el cambio' }).click();
await c.getByLabel('Motivo para aplicarlo').fill('Confirmado con el vaquero: se llama Pinta');
await c.getByRole('button', { name: 'Confirmar' }).click();
await c.getByText('Cambio aplicado. Queda en la auditoría con quien lo pidió y quien lo aprobó.').waitFor();
if ((await llamar('GET', `/animales/${animal}`, t)).body.nombre !== 'Pinta') throw new Error('No se aplicó la decisión');
// Celular: se entera de la decisión
await m.reload();
await m.getByText(/Un conflicto se resolvió: se aplicó su cambio \(Confirmado con el vaquero: se llama Pinta\)\./).waitFor();
await m.getByText('No hay registros pendientes.').waitFor();
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK conflictos: cambio offline en revisión sin sobrescribir, revisado y aplicado con motivo, celular informado');
