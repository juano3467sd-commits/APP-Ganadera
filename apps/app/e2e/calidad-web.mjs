import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§24): la propietaria abre Calidad de datos en el computador, ve el indicador con sus dimensiones y "¿Cómo se
// calcula?", filtra los registros incompletos, va a corregir uno y genera el informe a pedido (Excel). En las alertas
// aparece el aviso de informe disponible. El operario, en el celular, no ve la calidad de datos.
// Requiere la API de desarrollo y el operario de demostración (e2e/movimientos-web.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
const salida = process.env.SALIDA ?? '.';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').first().waitFor();
};
const errores = [];
const c = await b.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').first().click();
await c.getByText('Calidad de datos', { exact: true }).click();
await c.getByText('Indicador de calidad', { exact: true }).waitFor();
await c.getByText(/^\d+(,\d)? \/ 100$/).waitFor();
for (const d of ['Integridad', 'Completitud', 'Validez', 'Consistencia']) await c.getByText(new RegExp(`^${d}: `)).waitFor();
await c.getByRole('button', { name: '¿Cómo se calcula?' }).click();
await c.getByText(/no pasa de 59/).waitFor();
await c.getByRole('button', { name: /^Incompletos \(\d+\)$/ }).click();
await c.getByText(/^Registro incompleto · Completitud · /).first().waitFor();
if (await c.getByText(/^Advertencia · /).count()) throw new Error('El filtro por severidad no se aplicó');
await c.screenshot({ path: `${salida}/computador-calidad.png`, fullPage: true });
// Informe a pedido
const [d] = await Promise.all([c.waitForEvent('download'), c.getByRole('button', { name: 'Excel', exact: true }).click()]);
const nombre = d.suggestedFilename();
if (!/^calidad_datos_v\d+\.xlsx$/.test(nombre)) throw new Error(`Nombre inesperado: ${nombre}`);
await d.saveAs(`${salida}/${nombre}`);
if (readFileSync(`${salida}/${nombre}`).subarray(0, 2).toString() !== 'PK') throw new Error('No es un xlsx');
await c.getByText(`Informe generado: ${nombre}.`).waitFor();
await c.getByText(/ · Propietario Demo · XLSX · versión \d+$/).first().waitFor();
// Ir a corregir un registro
await c.getByText('Ir a corregir →').first().click();
await c.waitForURL(/\/animales\//);
// Aviso de informe disponible en las alertas
await c.goto('http://localhost:8081/');
await c.getByText('La Esperanza (demo)').first().click();
await c.getByText('Alertas', { exact: true }).last().click();
await c.getByText('Hay un informe de calidad de datos disponible').waitFor();
// Operario en el celular: sin enlace
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error' && !x.text().includes('403')) errores.push(`celular: ${x.text()}`); });
await entrar(m, 'operario.demo@ganadera.local');
await m.getByText('La Esperanza (demo)').first().click();
await m.getByText('Animales', { exact: true }).waitFor();
if (await m.getByText('Calidad de datos', { exact: true }).count()) throw new Error('El operario ve la calidad de datos');
await m.goto(`http://localhost:8081${new URL(c.url()).pathname.replace('/alertas', '/calidad')}`);
await m.getByText('No tiene permiso para esta acción.').waitFor();
await m.screenshot({ path: `${salida}/celular-calidad-operario.png`, fullPage: true });
if (await m.getByText('Indicador de calidad', { exact: true }).count()) throw new Error('El operario abre el panel');
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK calidad');
