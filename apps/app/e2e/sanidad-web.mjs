import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§11, aceptación 6): el operario registra SIN CONEXIÓN una desparasitación de un lote completo → sincroniza →
// cada animal del lote tiene su evento y su retiro → la propietaria ve el registro, la ficha con la restricción y los protocolos.
// Requiere la API de desarrollo y que el operario de demostración exista (lo crea e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo): un lote nuevo con dos animales libres ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
const op = await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' });
if (op.status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const sufijo = String(Math.floor(100 + Math.random() * 899));
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `S${sufijo}`, nombre: 'Sanidad prueba', sistema: 'ceba' })).body;
const pendientes = new Set((await llamar('GET', `/fincas/${finca.id}/movimientos`, dueno)).body.flatMap((m) => m.animales.map((x) => x.id)));
const libres = (await llamar('GET', `/fincas/${finca.id}/animales?estado=activo`, dueno)).body.filter((a) => a.ide && !pendientes.has(a.id)).slice(0, 2);
const ub = await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: libres.map((a) => a.id), ocurridoEn: new Date().toISOString() });
if (ub.status >= 300) throw new Error(JSON.stringify(ub.body));
console.log('Preparado: lote', lote.codigo, 'animales', libres.map((a) => a.ide).join(', '));

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').click();
  await p.getByText('Sanidad', { exact: true }).last().click();
};
const errores = [];
// 1) Operario en el celular, sin conexión
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, EMAIL_OP);
await m.getByText('+ Registrar vacuna, tratamiento u otro evento sanitario').click();
await m.getByText('¿Qué se registra?').waitFor();
await m.waitForTimeout(800); // fin de la animación de entrada de la pantalla
await m.getByRole('radio', { name: 'Desparasitación' }).filter({ visible: true }).click();
await m.getByRole('radio', { name: 'Lote completo' }).click();
await m.getByRole('radio', { name: new RegExp(`^${lote.codigo} \\(`) }).click();
await m.getByText(`Se registrará un evento individual para cada uno de los 2 animales del lote ${lote.codigo}.`).waitFor();
await m.getByRole('button', { name: '+ Agregar medicamento' }).click();
await m.getByLabel('Nombre comercial').fill('Ivermectina 1 %');
await m.getByLabel('Dosis indicada por el profesional').fill('1 ml por 50 kg');
await m.getByRole('radio', { name: 'Subcutánea' }).click();
await m.getByLabel('Retiro carne (días)').fill('35');
await m.getByLabel('Profesional que lo indicó (opcional)').fill('Médica veterinaria de la finca');
await m.screenshot({ path: `${salida}/movil-sanidad-formulario.png`, fullPage: true });
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await m.getByRole('button', { name: 'Registrar (2 animales)' }).click();
await m.getByText('Registro guardado en el dispositivo').last().waitFor();
await m.screenshot({ path: `${salida}/movil-sanidad-offline.png`, fullPage: true });
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText(`Sanidad: Desparasitación · lote ${lote.codigo} (2)`).waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('Enviados: 1').waitFor();
// Aceptación 6 comprobada contra la API: un evento por animal y su retiro.
for (const a of libres) {
  const f = (await llamar('GET', `/animales/${a.id}`, dueno)).body;
  const ev = f.historial.filter((h) => h.tipo === 'sanidad' && h.datos.loteCodigo === lote.codigo);
  if (ev.length !== 1) throw new Error(`El animal ${a.ide} tiene ${ev.length} eventos del registro`);
  const r = (await llamar('GET', `/animales/${a.id}/restricciones`, dueno)).body;
  if (!r.restricciones.some((x) => x.tipo === 'retiro_carne')) throw new Error(`El animal ${a.ide} no tiene retiro vigente`);
}
// 2) Propietaria en el computador
const c = await b.newPage({ viewport: { width: 1366, height: 860 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText(`Desparasitación · Lote ${lote.codigo} (2)`).filter({ visible: true }).first().click();
await c.getByText('Cada animal tiene su propio evento en el historial.').waitFor();
await c.screenshot({ path: `${salida}/computador-sanidad-detalle.png`, fullPage: true });
await c.getByText(libres[0].ide, { exact: true }).click();
await c.getByText('Restricciones sanitarias vigentes:', { exact: false }).waitFor();
await c.screenshot({ path: `${salida}/computador-ficha-restriccion.png`, fullPage: true });
await c.goBack(); await c.goBack();
await c.getByText('Protocolos y productos →').click();
await c.getByRole('button', { name: '+ Nuevo protocolo' }).click();
await c.getByLabel('Nombre', { exact: true }).fill(`Aftosa ciclo ${sufijo}`);
await c.getByRole('radio', { name: 'Vacuna' }).filter({ visible: true }).click();
await c.getByLabel('Repetir cada (días, vacío = una sola vez)').fill('180');
await c.getByRole('button', { name: 'Guardar protocolo' }).click();
await c.getByText('Protocolo creado.').waitFor();
await c.getByText(`Aftosa ciclo ${sufijo}`).waitFor();
const tarjeta = c.locator('div').filter({ hasText: `Aftosa ciclo ${sufijo}` }).filter({ has: c.getByRole('button', { name: 'Ver animales pendientes' }) }).last();
await tarjeta.getByRole('button', { name: 'Ver animales pendientes' }).click();
await c.getByText(/pendientes de \d+ que cumplen los criterios/).waitFor();
await c.screenshot({ path: `${salida}/computador-protocolos.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource.*(409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK sanidad: registro offline de lote, un evento por animal, retiro visible, detalle y protocolos. Errores de consola esperados:', errores.length);
