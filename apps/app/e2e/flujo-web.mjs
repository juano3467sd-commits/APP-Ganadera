import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const errores = [];
for (const [nombre, vp] of [['movil', { width: 390, height: 844 }], ['computador', { width: 1366, height: 860 }]]) {
  const p = await b.newPage({ viewport: vp });
  p.on('console', (m) => { if (m.type() === 'error') errores.push(`${nombre}: ${m.text()}`); });
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill('demo@ganadera.local');
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor({ timeout: 15000 });
  await p.screenshot({ path: `./${nombre}-fincas.png` });
  await p.getByText('La Esperanza (demo)').click();
  await p.getByText('Observaciones de campo').waitFor();
  await p.getByLabel('Nueva observación').fill(`Prueba ${nombre}: bebedero del potrero 2 con fuga`);
  await p.getByRole('button', { name: 'Registrar' }).click();
  await p.getByText(`Prueba ${nombre}: bebedero`).first().waitFor({ timeout: 10000 });
  await p.screenshot({ path: `./${nombre}-finca.png` });
  await p.getByText('Personal y permisos', { exact: true }).last().click();
  await p.getByText('Invitar persona').waitFor();
  await p.screenshot({ path: `./${nombre}-personal.png` });
  await p.close();
}
console.log('OK', errores.length ? errores : 'sin errores de consola');
await b.close();
