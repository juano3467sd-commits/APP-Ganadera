import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§6): la propietaria abre el tablero en el computador, ve los indicadores del mes frente al anterior (iguales a la API),
// navega al detalle, personaliza su vista (quita una sección, se conserva al volver) y guarda un filtro. El operario, en el
// celular, no ve indicadores gerenciales. Requiere la API de desarrollo y el operario de demostración (e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
await llamar('PUT', '/tablero/preferencias', dueno, {}); // vista limpia
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const api = (await llamar('GET', `/tablero?desde=${hoy.slice(0, 8)}01&hasta=${hoy}`, dueno)).body;
const ind = (k) => api.secciones.flatMap((s) => s.indicadores).find((i) => i.clave === k);
const fmt = (n) => n.toLocaleString('es-CO');

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').first().waitFor();
};
const errores = [];
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('Tablero', { exact: true }).click();
await c.getByText('Animales activos', { exact: true }).waitFor();
await c.getByText('Inventario de animales', { exact: true }).waitFor();
await c.getByText(`${fmt(ind('inv_activos').valor)} animales`).first().waitFor();
await c.getByText(/^Período anterior: /).first().waitFor();
await c.getByText('Finanzas y rentabilidad', { exact: true }).waitFor();
await c.getByText('Resultado del período', { exact: true }).waitFor();
await c.getByText(/Tasa de preñez/).waitFor();
await c.locator('div').filter({ has: c.getByText('Animales activos', { exact: true }) }).filter({ has: c.getByText('¿Cómo se calcula?') }).last().getByText('¿Cómo se calcula?').click();
await c.getByText(/Animales en estado activo en la finca\./).waitFor();
await c.waitForTimeout(500);
await c.screenshot({ path: `${salida}/computador-tablero.png`, fullPage: true });
// Detalle: con una sola finca elegida, del indicador a la pantalla del módulo
if (api.fincas.length > 1) await c.getByText('Para ver el detalle de un indicador elija una sola finca.').waitFor();
await c.getByRole('checkbox').filter({ hasText: 'La Esperanza (demo)' }).click();
await c.getByRole('button', { name: 'Actualizar' }).click();
await c.getByText(/^La Esperanza \(demo\) · del /).waitFor();
await c.locator('div').filter({ has: c.getByText('Animales activos', { exact: true }) }).filter({ has: c.getByText('Ver detalle →') }).last().getByText('Ver detalle →').click();
await c.waitForURL(new RegExp(`/fincas/${finca.id}/animales`));
await c.goBack();
await c.getByText('Animales activos', { exact: true }).waitFor();
// Personalizar: quitar Alimentación y guardar; se conserva al volver
await c.getByRole('button', { name: 'Personalizar' }).click();
await c.getByRole('button', { name: 'Quitar Alimentación' }).click();
await c.getByRole('button', { name: 'Subir Finanzas y rentabilidad' }).click();
await c.getByRole('button', { name: 'Guardar mi vista' }).click();
await c.getByText('Vista guardada.').waitFor();
await c.reload();
await c.getByText('Animales activos', { exact: true }).waitFor();
await c.waitForTimeout(600);
if (await c.getByText('Registros de consumo').count()) throw new Error('La sección quitada sigue visible');
const pref = (await llamar('GET', '/tablero/preferencias', dueno)).body;
if (pref.secciones.includes('alimentacion')) throw new Error('La preferencia no se guardó');
// Filtro guardado con la finca marcada (tras recargar, la selección vuelve a estar vacía)
await c.getByRole('checkbox').filter({ hasText: 'La Esperanza (demo)' }).click();
await c.getByRole('radio', { name: 'Mes anterior', exact: true }).click();
await c.getByRole('button', { name: 'Actualizar' }).click();
await c.getByText(/^La Esperanza \(demo\) · del 01\//).waitFor();
await c.getByLabel('Nombre del filtro').fill('Esperanza mes anterior');
await c.getByRole('button', { name: 'Guardar filtro' }).click();
await c.getByText('Filtro "Esperanza mes anterior" guardado; se usará al abrir el tablero.').waitFor();
await c.getByText('Esperanza mes anterior ★').waitFor();
await c.screenshot({ path: `${salida}/computador-tablero-personalizado.png`, fullPage: true });
await llamar('PUT', '/tablero/preferencias', dueno, {}); // deja la demostración como estaba

// Operario en el celular: solo sus tareas y alertas, sin indicadores gerenciales
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('Tablero', { exact: true }).click();
await o.getByText('Tareas abiertas', { exact: true }).waitFor();
if (await o.getByText(/Resultado del período|Animales activos|Inventario de animales|\$/).count()) throw new Error('El operario ve indicadores gerenciales');
await o.screenshot({ path: `${salida}/movil-tablero-operario.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|404|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK tablero: indicadores del mes iguales a la API con comparación, fórmula, detalle, vista personal guardada, filtro guardado; operario solo con tareas y alertas. Errores de consola esperados:', errores.length);
