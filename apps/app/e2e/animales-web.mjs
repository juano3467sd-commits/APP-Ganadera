import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo: registrar animal con peso → pesaje en línea → pesaje sin conexión → sincronizar → ficha con GDP.
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const ide = String(Math.floor(1000 + Math.random() * 8999));
for (const [nombre, vp] of [['movil', { width: 390, height: 844 }], ['computador', { width: 1366, height: 860 }]]) {
  const p = await b.newPage({ viewport: vp });
  const errores = [];
  p.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill('demo@ganadera.local');
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').click();
  await p.getByText('Animales', { exact: true }).last().click();
  if (nombre === 'movil') {
    await p.getByText('+ Nuevo animal').click();
    await p.getByLabel('IDE (número corto del chip)').fill(ide);
    await p.getByLabel('IDV (identificación visual)').fill('Chapeta amarilla, marca JA');
    await p.getByText('Macho', { exact: true }).click();
    await p.getByText('Sí', { exact: true }).click();
    await p.getByLabel('Fecha de nacimiento (DD/MM/AAAA)').fill('10/01/2025');
    await p.getByLabel('Fecha de ingreso (DD/MM/AAAA)').fill('01/09/2026');
    await p.getByLabel('Peso de ingreso (kg)').fill('300');
    await p.getByLabel('Raza (buscar)').fill('brah');
    await p.getByText('Brahman', { exact: true }).click();
    await p.getByRole('button', { name: 'Registrar animal' }).click();
    await p.getByText('Registrar pesaje').waitFor({ timeout: 15000 });
    await p.getByText(/300 kg · 24 @/).waitFor();
    // Pesaje en línea
    await p.getByLabel('Peso (kg)').fill('345');
    await p.getByRole('button', { name: 'Guardar pesaje' }).click();
    await p.getByText('Pesaje registrado.').waitFor();
    // Pesaje sin conexión
    await p.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
    await p.getByLabel('Peso (kg)').fill('351');
    await p.getByRole('button', { name: 'Guardar pesaje' }).click();
    await p.getByText('Se enviará cuando haya conexión').waitFor();
    await p.unroute('**/api/v1/sync/push');
    await p.screenshot({ path: './animal-offline.png', fullPage: true });
    const url = p.url();
    await p.goto('http://localhost:8081/sincronizacion');
    await p.getByText('Pesaje: 351 kg').waitFor();
    await p.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await p.getByText('Enviados: 1').waitFor();
    await p.goto(url);
    await p.getByText(/351 kg · 28,08 @/).waitFor({ timeout: 15000 });
    await p.screenshot({ path: './movil-ficha-animal.png', fullPage: true });
  } else {
    await p.getByText(ide, { exact: false }).first().waitFor();
    await p.screenshot({ path: './computador-animales.png' });
    await p.getByText(ide, { exact: false }).first().click();
    await p.getByText('Historial').waitFor();
    await p.screenshot({ path: './computador-ficha-animal.png' });
  }
  if (errores.length) console.log(nombre, 'errores de consola:', errores);
  await p.close();
}
console.log('ANIMALES OK', ide);
await b.close();
