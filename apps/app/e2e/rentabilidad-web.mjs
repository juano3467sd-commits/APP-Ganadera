import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§16, §17): la propietaria registra en el computador un ingreso de leche atribuido a un lote, lo ve en el resumen,
// revisa la rentabilidad del año (el lote aparece con su resultado y margen), define la tasa de oportunidad y ve el costo
// de oportunidad de la ceba. El operario, en el celular, no ve ingresos ni rentabilidad.
// Requiere la API de desarrollo y el operario de demostración (lo crea e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
const diaBogota = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const ddmm = (iso) => iso.split('-').reverse().join('/');
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `R${base}`, nombre: 'Lechería prueba', sistema: 'cria' })).body;
console.log('Preparado: lote', lote.codigo);

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor();
};
const errores = [];
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
// 1) Ingreso de leche del lote: 1.200 litros por $2.160.000
await c.getByText('Ingresos', { exact: true }).last().click();
await c.getByText('Registrar ingreso').first().waitFor();
await c.waitForTimeout(800);
await c.getByLabel('Fecha (DD/MM/AAAA, vacío = hoy)').fill(ddmm(diaBogota()));
await c.getByRole('radio', { name: 'Leche', exact: true }).click();
await c.getByLabel('Descripción').fill(`Leche quincena ${base}`);
await c.getByLabel('Valor (COP)').fill('2.160.000');
await c.getByLabel('Cantidad (opcional)').fill('1200');
await c.getByRole('radio', { name: 'Litros', exact: true }).waitFor();
await c.getByRole('radio', { name: 'Lote', exact: true }).click();
await c.getByRole('radio', { name: `${lote.codigo} Lechería prueba`, exact: true }).click();
await c.getByRole('button', { name: 'Registrar ingreso' }).click();
await c.getByText(/Ingreso de \$\s?2\.160\.000 registrado\./).waitFor();
await c.getByText(new RegExp(`Leche quincena ${base}: \\$\\s?2\\.160\\.000`)).waitFor();
await c.getByText(new RegExp(`Leche · 1200 l · Lote ${lote.codigo}`)).waitFor();
await c.screenshot({ path: `${salida}/computador-ingresos.png`, fullPage: true });
// Un error de validación: sin valor
await c.getByLabel('Descripción').fill('Sin valor');
await c.getByRole('button', { name: 'Registrar ingreso' }).click();
await c.getByText('Indique el valor del ingreso en pesos.').waitFor();

// 2) Rentabilidad: el lote aparece con su resultado y margen del 100 % (sin costos propios)
await c.goto(`http://localhost:8081/fincas/${finca.id}/rentabilidad`);
await c.getByText(/^Resultado del /).waitFor();
await c.getByText(new RegExp(`${lote.codigo} Lechería prueba: ingresos \\$\\s?2\\.160\\.000 − costos \\$\\s?0 = \\$\\s?2\\.160\\.000 \\(margen 100 %\\)`)).waitFor();
await c.getByText(/^= Resultado: /).waitFor();
await c.getByText('Por sistema productivo').waitFor();
// 3) Tasa de oportunidad: 12 % anual compuesto
await c.getByRole('button', { name: /^(Definir|Cambiar) tasa$/ }).click();
await c.getByLabel('Tasa (%)').fill('12');
await c.getByLabel('Tasa vigente desde (DD/MM/AAAA)').fill(`01/01/${diaBogota().slice(0, 4)}`);
await c.getByLabel('Motivo (opcional)').fill('Rendimiento de un CDT de referencia');
await c.getByRole('button', { name: 'Guardar tasa' }).click();
await c.getByText('Tasa guardada.').waitFor();
await c.getByText(/^Tasa 12 % anual \(compuesto\)/).waitFor();
await c.getByText(/Costo de oportunidad = capital × \(\(1 \+ tasa\)/).waitFor();
if (await c.getByText('La finca no tiene tasa de oportunidad definida.').count()) throw new Error('Sigue sin tasa');
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-rentabilidad.png`, fullPage: true });
// Verificación cruzada con la API
const r = (await llamar('GET', `/fincas/${finca.id}/rentabilidad`, dueno)).body;
const sumaLotes = r.porLote.reduce((s, g) => s + g.resultadoCentavos, 0);
if (sumaLotes !== r.resultadoCentavos) throw new Error(`Los lotes (${sumaLotes}) no suman el resultado (${r.resultadoCentavos})`);

// 4) Operario en el celular: sin ingresos ni rentabilidad
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText(/^(Inventario|Alimentación)$/).first().waitFor();
if (await o.getByText(/Ver ingresos|Ver rentabilidad/).count()) throw new Error('El operario ve enlaces financieros');
await o.goto(`http://localhost:8081/fincas/${finca.id}/rentabilidad`);
await o.getByText('Su rol no permite ver la rentabilidad de esta finca.').waitFor();
await o.goto(`http://localhost:8081/fincas/${finca.id}/ingresos`);
await o.getByText('Su rol no permite ver los ingresos de esta finca.').waitFor();
await o.screenshot({ path: `${salida}/movil-ingresos-operario.png`, fullPage: true });
if ((await llamar('GET', `/fincas/${finca.id}/rentabilidad`, (await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).body.accessToken)).status !== 403) throw new Error('La API no bloquea la rentabilidad al operario');
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK rentabilidad: ingreso de leche por lote ($2.160.000), resultado por lote con margen, tasa de oportunidad definida, lotes suman el resultado; operario sin acceso (UI y API). Errores de consola esperados:', errores.length);
