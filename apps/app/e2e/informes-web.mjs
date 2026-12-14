import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§17, §18): la propietaria genera en el computador el informe de indicadores productivos de una finca en Excel,
// CSV y PDF; los tres se descargan con el nombre esperado y el historial muestra las versiones. El operario, en el celular,
// no tiene informes. Requiere la API de desarrollo y el operario de demostración (e2e/movimientos-web.mjs).
import { writeFileSync } from 'node:fs';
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
await c.getByText('Informes', { exact: true }).click();
await c.getByRole('radio', { name: 'Indicadores productivos', exact: true }).click();
await c.getByText('Inventario, cría, ceba, sanidad', { exact: false }).waitFor();
await c.getByRole('radio', { name: 'La Esperanza (demo)', exact: true }).click();
const bajar = async (formato, ext) => {
  await c.getByRole('radio', { name: formato, exact: true }).click();
  const [d] = await Promise.all([c.waitForEvent('download'), c.getByRole('button', { name: 'Generar y descargar' }).click()]);
  const nombre = d.suggestedFilename();
  if (!nombre.endsWith(`.${ext}`) || !nombre.startsWith('indicadores_productivos_')) throw new Error(`Nombre inesperado: ${nombre}`);
  const ruta = `${salida}/${nombre}`;
  await d.saveAs(ruta);
  await c.getByText(`Informe generado: ${nombre}.`).waitFor();
  console.log('Descargado', nombre);
  return ruta;
};
const xlsx = await bajar('Excel', 'xlsx');
const csv = await bajar('CSV', 'csv');
const pdf = await bajar('PDF', 'pdf');
const { readFileSync } = await import('node:fs');
if (readFileSync(xlsx).subarray(0, 2).toString() !== 'PK') throw new Error('El Excel no es un xlsx');
if (readFileSync(pdf).subarray(0, 5).toString() !== '%PDF-') throw new Error('El PDF no es un PDF');
const textoCsv = readFileSync(csv, 'utf8');
if (!textoCsv.startsWith('﻿') || !textoCsv.includes(';')) throw new Error('El CSV no tiene BOM o separador ;');
console.log('CSV:', textoCsv.split('\n').slice(0, 4).join(' | '));
await c.getByText('Historial', { exact: true }).waitFor();
if ((await c.getByText(/^Indicadores productivos · versión \d+$/).count()) < 3) throw new Error('El historial no muestra las tres descargas');
await c.getByRole('button', { name: 'Descargar' }).first().waitFor();
await c.screenshot({ path: `${salida}/computador-informes.png`, fullPage: true });
// Operario en el celular: sin informes
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error' && !x.text().includes('403')) errores.push(`celular: ${x.text()}`); });
await entrar(m, 'operario.demo@ganadera.local');
await m.goto('http://localhost:8081/informes');
await m.getByText('Su rol no tiene informes disponibles. Los informes son para la dirección de la finca.').waitFor();
await m.screenshot({ path: `${salida}/celular-informes-operario.png`, fullPage: true });
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK informes');
