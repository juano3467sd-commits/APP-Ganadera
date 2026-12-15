import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§23): la propietaria abre la auditoría de la finca en el computador, filtra por módulo, ve el detalle de un
// registro y exporta a CSV con esos filtros; la exportación aparece en la auditoría. El operario, en el celular, no tiene
// acceso a la auditoría. Requiere la API de desarrollo, el operario de demostración y haber corrido e2e/informes-web.mjs.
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
await c.getByText('Auditoría', { exact: true }).click();
await c.getByText(/^Registros \(\d+\+?\)$/).waitFor();
await c.getByRole('radio', { name: 'Informes', exact: true }).click();
await c.getByText('Informes · generar informe').first().waitFor();
if (await c.getByText(/^Animales · /).count()) throw new Error('El filtro por módulo no se aplicó');
await c.getByText('Informes · generar informe').first().click();
await c.getByText(/^Después: tipo: indicadores_productivos/).first().waitFor();
const [d] = await Promise.all([c.waitForEvent('download'), c.getByRole('button', { name: 'CSV', exact: true }).click()]);
const ruta = `${salida}/${d.suggestedFilename()}`;
await d.saveAs(ruta);
const csv = readFileSync(ruta, 'utf8');
if (!csv.includes('Fecha y hora;Persona;Módulo;Acción') || !csv.includes(';Informes;generar_informe;')) throw new Error('CSV de auditoría inesperado');
if (csv.includes(';Animales;')) throw new Error('El CSV no respeta el filtro');
await c.getByText(/^Exportados \d+ registros\. La exportación queda registrada en la auditoría\.$/).waitFor();
await c.getByRole('radio', { name: 'Todos', exact: true }).click();
await c.getByText('Auditoría · exportar auditoria').first().waitFor();
await c.screenshot({ path: `${salida}/computador-auditoria.png`, fullPage: true });
// Operario en el celular: sin enlace ni acceso
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error' && !x.text().includes('403')) errores.push(`celular: ${x.text()}`); });
await entrar(m, 'operario.demo@ganadera.local');
await m.getByText('La Esperanza (demo)').first().click();
await m.getByText('Animales', { exact: true }).waitFor();
if (await m.getByText('Auditoría', { exact: true }).count()) throw new Error('El operario ve la auditoría');
await b.close();
if (errores.length) { console.error(errores); process.exit(1); }
writeFileSync(`${salida}/ok.txt`, 'ok');
console.log('OK auditoría');
