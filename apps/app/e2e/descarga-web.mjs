import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// §19: en el celular, la propietaria descarga La Esperanza para trabajar sin señal. Sin ninguna conexión con el servidor,
// abre la lista de animales, una ficha y los lotes desde la copia del dispositivo (con aviso visible) y registra un
// pesaje que queda en la cola. Al volver la conexión se envía. Si el servidor deja de autorizar la finca, la copia de esa
// finca se borra del dispositivo.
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
const finca = await m.evaluate(async () => {
  const t = JSON.parse(sessionStorage.getItem('ganadera.tokens')).accessToken;
  const me = await (await fetch('http://localhost:3000/api/v1/me', { headers: { authorization: `Bearer ${t}` } })).json();
  return me.fincas.find((f) => f.nombre === 'La Esperanza (demo)').id;
});
await m.goto('http://localhost:8081/sincronizacion');
const fila = m.locator('div').filter({ has: m.getByText('La Esperanza (demo)', { exact: true }) }).filter({ has: m.getByRole('button', { name: /Descargar para trabajar sin conexión|Actualizar descarga/ }) }).last();
await fila.getByRole('button', { name: /Descargar para trabajar sin conexión|Actualizar descarga/ }).click();
await m.getByText(/^La Esperanza \(demo\): \d+ lecturas guardadas, incluidas \d+ fichas de animales/).waitFor({ timeout: 120000 });
await fila.getByText(/^\d+ lecturas guardadas \(\d+ KB\)/).waitFor();
await m.screenshot({ path: `${salida}/celular-descarga.png`, fullPage: true });
// Sin conexión con el servidor (la página sigue abierta)
await m.route('**/api/v1/**', (r) => r.abort('internetdisconnected'));
await m.goto(`http://localhost:8081/fincas/${finca}/animales`);
await m.getByText(/^Sin conexión: datos guardados en este dispositivo el /).filter({ visible: true }).first().waitFor();
await m.getByText(/^Animales \([1-9]\d*\)$/).waitFor(); // la lista llega desde la copia del dispositivo
await m.screenshot({ path: `${salida}/celular-animales-sin-conexion.png` });
await m.locator('[href^="/animales/"]').first().click();
await m.waitForURL(/\/animales\/[0-9a-f-]{36}$/);
await m.getByText(/^Sin conexión: datos guardados/).filter({ visible: true }).first().waitFor();
await m.getByText('Registrar pesaje').waitFor();
await m.getByLabel('Peso (kg)').fill('333');
await m.getByRole('button', { name: 'Guardar pesaje' }).click();
await m.getByText('Pesaje guardado en el dispositivo. Se enviará cuando haya conexión.').waitFor();
await m.screenshot({ path: `${salida}/celular-ficha-sin-conexion.png`, fullPage: true });
await m.goto(`http://localhost:8081/fincas/${finca}/lotes`);
await m.getByText(/^Sin conexión: datos guardados/).filter({ visible: true }).first().waitFor();
// Vuelve la conexión: el pesaje se envía
await m.unroute('**/api/v1/**');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('No hay registros pendientes.').waitFor();
if (await m.getByText(/^Sin conexión: datos guardados/).filter({ visible: true }).count()) throw new Error('El aviso sigue con conexión');
// El servidor deja de autorizar la finca: su copia se borra
await m.route('**/api/v1/me', async (r) => {
  const res = await r.fetch(); const j = await res.json();
  j.fincas = j.fincas.filter((f) => f.id !== finca);
  await r.fulfill({ response: res, json: j });
});
await m.reload();
await m.getByText('Sin datos guardados en este dispositivo.').first().waitFor();
const quedan = await m.evaluate((f) => Object.values(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('ganadera.copia.'))) ?? '{}')).filter((e) => e.f === f).length, finca);
if (quedan !== 0) throw new Error(`Quedaron ${quedan} lecturas de la finca revocada`);
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK descarga: lectura sin conexión desde la copia, pesaje en cola y enviado, copia purgada al perder el acceso');
