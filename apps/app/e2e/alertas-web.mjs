import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§16): un animal con enfermedad confirmada genera una alerta crítica; la propietaria la ve en el computador, crea
// una tarea desde ella y se la asigna al operario. El operario, en el celular, ve la tarea para hoy, la inicia y la resuelve
// con una nota; la alerta queda resuelta. La configuración no deja desactivar una alerta crítica.
// Requiere la API de desarrollo y el operario de demostración (e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
const base = Math.floor(1000 + Math.random() * 8980);
const IDE = String(base);
const animal = (await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: IDE, sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
const enf = await llamar('POST', `/animales/${animal}/enfermedades`, dueno, { nombre: `Neumonía ${base}`, estado: 'confirmada', detectadaEn: new Date().toISOString() });
if (enf.status !== 201) throw new Error(JSON.stringify(enf.body));
await llamar('POST', `/fincas/${finca.id}/alertas/evaluar`, dueno);
const TITULO = `Animal ${IDE}: Neumonía ${base} (confirmada)`;
console.log('Preparado: animal', IDE, 'con enfermedad confirmada');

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
await c.getByText('La Esperanza (demo)').first().click();
await c.getByText('Alertas', { exact: true }).last().click();
await c.getByText(TITULO).waitFor();
const fila = c.locator('div').filter({ has: c.getByText(TITULO, { exact: true }) }).filter({ has: c.getByRole('button', { name: 'Crear tarea' }) }).last();
await fila.getByText(/^Crítica · Sanidad · Pendiente/).waitFor();
// Configuración: la crítica no se puede desactivar
await c.getByRole('button', { name: 'Configurar alertas' }).click();
await c.getByText('Las alertas críticas son obligatorias y no se pueden desactivar. Por ahora se avisan dentro de la aplicación.').waitFor();
await c.screenshot({ path: `${salida}/computador-alertas.png`, fullPage: true });
// Tarea desde la alerta para el operario
await fila.getByRole('button', { name: 'Crear tarea' }).click();
await c.getByLabel('Tarea', { exact: true }).fill(`Aislar y vigilar a ${IDE}`);
await c.getByRole('radio', { name: 'Operario Demo', exact: true }).click();
await c.getByRole('button', { name: 'Asignar tarea' }).click();
await c.getByText('Tarea asignada.').waitFor();
await c.getByText(TITULO).waitFor();
await c.getByText('Tiene una tarea abierta →').first().waitFor();

// Operario en el celular: la tarea para hoy, la inicia y la resuelve con nota
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('Tareas', { exact: true }).click();
await o.getByText(`Aislar y vigilar a ${IDE}`).waitFor();
await o.getByText(/^Para hoy \(/).waitFor();
const t = o.locator('div').filter({ has: o.getByText(`Aislar y vigilar a ${IDE}`, { exact: true }) }).filter({ has: o.getByRole('button', { name: 'Marcar resuelta' }) }).last();
if (await t.getByRole('button', { name: 'Descartar' }).count()) throw new Error('El operario puede descartar tareas');
await t.getByRole('button', { name: 'Iniciar' }).click();
await o.getByText('Tarea: en proceso.').waitFor();
await o.screenshot({ path: `${salida}/movil-tarea-operario.png`, fullPage: true });
await t.getByRole('button', { name: 'Marcar resuelta' }).click();
await o.getByLabel('Nota de cierre').fill('Aislada en el corral 2; avisé a la veterinaria');
await o.getByRole('button', { name: 'Confirmar' }).click();
await o.getByText('Tarea: resuelta.').waitFor();
// La alerta del animal quedó resuelta por la tarea
const cerradas = (await llamar('GET', `/fincas/${finca.id}/alertas?estado=cerradas`, dueno)).body;
const a = cerradas.find((x) => x.titulo === TITULO);
if (!a || a.estado !== 'resuelta' || !/Aislada en el corral 2/.test(a.cierreMotivo)) throw new Error(`La alerta no quedó resuelta: ${JSON.stringify(a)}`);
await c.getByRole('radio', { name: 'Cerradas', exact: true }).click();
await c.getByText(/Cerrada por Operario Demo: Tarea resuelta: Aislada en el corral 2/).first().waitFor();
await c.screenshot({ path: `${salida}/computador-alerta-resuelta.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|404|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK alertas: alerta crítica por enfermedad, crítica no desactivable, tarea desde la alerta asignada al operario, operario la inicia y la resuelve con nota, alerta resuelta. Errores de consola esperados:', errores.length);
