import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
await p.goto('http://localhost:8081/');
await p.getByLabel('Correo').fill('demo@ganadera.local');
await p.getByLabel('Contraseña').fill('demo-demo-123');
await p.getByRole('button', { name: 'Ingresar' }).click();
await p.getByText('El Recreo (demo)').click();
await p.getByText('Observaciones de campo').waitFor();
// Simula pérdida de conexión SOLO para la sincronización
await p.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await p.getByLabel('Nueva observación').fill('Registro sin conexión: vaca 0123 cojea');
await p.getByRole('button', { name: 'Registrar' }).click();
await p.getByText('Se enviará cuando haya conexión').waitFor();
await p.goto('http://localhost:8081/sincronizacion');
await p.getByText('1 registro(s) pendientes').waitFor({ timeout: 15000 });
await p.getByText('Con error').waitFor();
await p.screenshot({ path: './offline-pendiente.png' });
await p.unroute('**/api/v1/sync/push');
await p.getByRole('button', { name: 'Sincronizar ahora' }).click();
await p.getByText('No hay registros pendientes').waitFor();
await p.getByText('Enviados: 1').waitFor();
await p.screenshot({ path: './offline-sincronizado.png' });
console.log('OFFLINE OK');
await b.close();
