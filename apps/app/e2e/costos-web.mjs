import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§14): la propietaria, en el computador, define la participación de los socios, registra un jornal del lote
// repartido entre sus animales y pagado por una socia, anula un costo mal registrado con motivo, revisa el resumen y
// el costo acumulado en la ficha del animal. El operario, en el celular, no ve costos en ninguna parte.
// Requiere la API de desarrollo y el operario de demostración (lo crea e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
const haceDias = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo) ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const ids = [];
for (const i of [0, 1]) ids.push((await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: String(base + i), sexo: 'M', origen: 'inventario_inicial', fechaIngreso: haceDias(100).slice(0, 10) })).body.id);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `K${base}`, nombre: 'Costos prueba', sistema: 'ceba' })).body;
await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: ids, ocurridoEn: haceDias(30) });
const antes = (await llamar('GET', `/fincas/${finca.id}/costos/resumen`, dueno)).body;
console.log('Preparado: lote', lote.codigo, '· animales', base, base + 1);
const JORNAL = `Jornal prueba ${base}`;
const ERROR = `Costo errado ${base}`;

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor();
};
const errores = [];
// 1) Propietaria en el computador
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
await c.getByText('Costos', { exact: true }).last().click();
await c.getByText('Participación de propietarios', { exact: true }).waitFor();
await c.waitForTimeout(800);
// Participación: Ana 60 %, Beto 40 %
await c.getByRole('button', { name: /(Definir|Cambiar) participación/ }).click();
await c.getByLabel('Participante 1').fill('Ana');
await c.getByLabel('%').first().fill('60');
await c.getByLabel('Participante 2').fill('Beto');
await c.getByLabel('%').nth(1).fill('40');
await c.getByLabel('Vigente desde (DD/MM/AAAA)').fill('01/01/2026');
await c.getByRole('button', { name: 'Guardar participación' }).click();
await c.getByText('Participación guardada.').waitFor();
await c.getByText('Ana: 60 %').waitFor();
// Jornal del lote repartido por número de animales, pagado por Ana
await c.getByLabel('Descripción').fill(JORNAL);
await c.getByLabel('Valor (COP)').fill('100.000');
await c.getByRole('radio', { name: 'Lote', exact: true }).click();
await c.getByRole('radio', { name: `${lote.codigo} Costos prueba`, exact: true }).click();
await c.getByRole('radio', { name: 'Por número de animales', exact: true }).click();
await c.getByRole('radio', { name: 'Ana', exact: true }).click();
await c.getByRole('button', { name: 'Registrar costo' }).click();
await c.getByText(/registrado, repartido entre 2 animales\./).waitFor();
await c.getByText(new RegExp(`${JORNAL}:`)).waitFor();
// Un costo mal registrado se anula con motivo
await c.getByLabel('Descripción').fill(ERROR);
await c.getByLabel('Valor (COP)').fill('55.000');
await c.getByRole('radio', { name: 'Finca', exact: true }).click();
await c.getByRole('button', { name: 'Registrar costo' }).click();
await c.getByText(/Costo de .* registrado\./).waitFor();
const fila = c.getByText(new RegExp(`${ERROR}:`)).locator('xpath=..');
await fila.getByRole('button', { name: 'Anular' }).click();
await c.getByLabel('Motivo de la anulación').fill('Se registró dos veces');
await c.getByRole('button', { name: 'Confirmar anulación' }).click();
await c.getByText('Costo anulado.').waitFor();
await c.getByText(new RegExp(`${ERROR}: .*\\(anulado\\)`)).waitFor();
await c.getByText('Motivo de anulación: Se registró dos veces').first().waitFor();
const despues = (await llamar('GET', `/fincas/${finca.id}/costos/resumen`, dueno)).body;
if (despues.manualCentavos - antes.manualCentavos !== 10_000_000) throw new Error(`El resumen no suma solo el jornal: ${despues.manualCentavos - antes.manualCentavos}`);
await c.getByText(/Ana \(60 %\): le corresponde/).waitFor();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-costos.png`, fullPage: true });
// Ficha del animal: su parte del jornal
await c.goto(`http://localhost:8081/animales/${ids[0]}`);
await c.getByText(/Costos acumulados: /).waitFor();
await c.getByText(new RegExp(`Costo: ${JORNAL}`)).waitFor();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-costos-animal.png`, fullPage: true });

// 2) Operario en el celular: sin costos
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText(/^(Inventario|Alimentación)$/).first().waitFor();
if (await o.getByText('Costos', { exact: true }).last().count()) throw new Error('El operario ve el enlace de costos');
await o.goto(`http://localhost:8081/fincas/${finca.id}/costos`);
await o.getByText('Su rol no permite ver los costos de esta finca.').waitFor();
await o.goto(`http://localhost:8081/animales/${ids[0]}`);
await o.getByText('Historial').waitFor();
await o.waitForTimeout(800);
if (await o.getByText(/Costos acumulados/).count()) throw new Error('El operario ve costos en la ficha');
await o.screenshot({ path: `${salida}/movil-costos-operario.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK costos: participación 60/40, jornal repartido entre 2 animales y pagado por Ana, costo errado anulado con motivo, resumen y ficha del animal; operario sin costos. Errores de consola esperados:', errores.length);
