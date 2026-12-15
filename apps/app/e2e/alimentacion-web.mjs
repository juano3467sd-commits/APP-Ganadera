import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§12): la propietaria, en el computador, crea un alimento con costo, un protocolo y lo asigna a un lote con motivo;
// registra el consumo total del lote y ve plan frente a real, GDP y costo. En el celular registra SIN CONEXIÓN el consumo
// por animal y sincroniza; la ficha del animal muestra protocolo, historial y consumo. El operario registra consumo desde
// la ficha, no ve costos (§5.1) y no puede crear ni asignar protocolos.
// Requiere la API de desarrollo y el operario de demostración (lo crea e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
const haceDias = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
const ddmmaaaa = (iso) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo): un lote nuevo con 3 novillos pesados hace 25 días y hoy ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const crear = async (i) => {
  const r = await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: String(base + i), sexo: 'M', castrado: true, fechaNacimiento: haceDias(700).slice(0, 10), origen: 'inventario_inicial', fechaIngreso: haceDias(200).slice(0, 10) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { id: r.body.id, ide: String(base + i) };
};
const novillos = [await crear(0), await crear(1), await crear(2)];
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `A${base}`, nombre: 'Suplementación prueba', sistema: 'ceba' })).body;
await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: novillos.map((x) => x.id), ocurridoEn: haceDias(60) });
for (const [i, [a, b]] of [[300, 318], [310, 322], [290, 314]].entries()) {
  await llamar('POST', `/animales/${novillos[i].id}/pesajes`, dueno, { kg: a, ocurridoEn: haceDias(25) });
  await llamar('POST', `/animales/${novillos[i].id}/pesajes`, dueno, { kg: b, ocurridoEn: haceDias(0) });
}
const ALIMENTO = `Concentrado ${base}`;
const PROTOCOLO = `Suplemento ${base}`;
console.log('Preparado: lote', lote.codigo, 'novillos', novillos.map((x) => x.ide).join(', '));

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor();
};
const radio = (p, name, i = 0) => p.getByRole('radio', { name, exact: true }).filter({ visible: true }).nth(i).click();
const errores = [];
// 1) Propietaria en el computador: catálogo, protocolo, asignación y consumo del lote
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
await c.getByText('Alimentación', { exact: true }).last().click();
await c.getByText('Catálogo de alimentos').waitFor();
await c.waitForTimeout(800);
await c.getByLabel('Nombre del alimento').fill(ALIMENTO);
await radio(c, 'Concentrado');
await c.getByLabel('Costo por unidad (COP, opcional)').fill('1800');
await c.getByRole('button', { name: 'Agregar al catálogo' }).click();
await c.getByText('Alimento agregado.').waitFor();
await c.getByLabel('Nombre', { exact: true }).fill(PROTOCOLO);
await c.getByLabel('Objetivo (opcional)').fill('Ganancia de 0,7 kg/día');
await radio(c, ALIMENTO);
await c.getByLabel('Cantidad por animal por toma (kg)').fill('2');
await c.getByRole('button', { name: 'Crear protocolo' }).click();
await c.getByText('Protocolo creado.').waitFor();
await c.waitForTimeout(500);
await radio(c, PROTOCOLO);
await radio(c, lote.codigo, 1);
await c.getByLabel('Desde (DD/MM/AAAA, vacío = hoy)').fill(ddmmaaaa(haceDias(10)));
await c.getByLabel('Motivo', { exact: true }).fill('Inicio de suplementación en verano');
await c.getByRole('button', { name: 'Asignar', exact: true }).click();
await c.getByText('Protocolo asignado a 3 animales.').waitFor();
await radio(c, lote.codigo, 0);
await radio(c, `${ALIMENTO} (kg)`);
await c.getByLabel('Cantidad', { exact: true }).fill('60');
await c.getByLabel('Fecha (DD/MM/AAAA, vacío = hoy)').fill(ddmmaaaa(haceDias(5)));
await c.getByRole('button', { name: 'Guardar consumo' }).click();
await c.getByText('Consumo registrado y repartido entre los animales del lote.').waitFor();
await c.getByText(/Plan frente a real/).first().waitFor();
await c.getByText(/costo \$\s?108\.000/).first().waitFor();
await c.waitForTimeout(500);
await c.screenshot({ path: `${salida}/computador-alimentacion.png`, fullPage: true });
let pr = (await llamar('GET', `/fincas/${finca.id}/protocolos-alimentarios`, dueno)).body.protocolos.find((p) => p.nombre === PROTOCOLO);
let fila = pr.comparacion.filas[0];
if (pr.animalesVigentes.length !== 3 || fila.real !== 60 || fila.costoRealCentavos !== 10_800_000 || !(fila.planificado > 0)) throw new Error(`Comparación inesperada: ${JSON.stringify(pr.comparacion)}`);
if (pr.comparacion.gdp.n !== 3) throw new Error(`GDP: ${JSON.stringify(pr.comparacion.gdp)}`);

// 2) Propietaria en el celular: consumo por animal SIN CONEXIÓN y ficha del animal
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, 'demo@ganadera.local');
await m.goto(`http://localhost:8081/fincas/${finca.id}/alimentacion`);
await m.getByText('Registrar consumo').waitFor();
await m.waitForTimeout(800);
await radio(m, lote.codigo, 0);
await radio(m, `${ALIMENTO} (kg)`);
await radio(m, 'Por animal');
await m.getByLabel('Cantidad', { exact: true }).fill('3');
await m.screenshot({ path: `${salida}/movil-alimentacion-registro.png`, fullPage: false });
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await m.getByRole('button', { name: 'Guardar consumo' }).click();
await m.getByText('Guardado en el dispositivo. Se enviará cuando haya conexión.').waitFor();
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText(/Alimentación: .* por animal de/).waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('Enviados: 1').waitFor();
const regs = (await llamar('GET', `/fincas/${finca.id}/alimentacion`, dueno)).body.filter((r) => r.alimento === ALIMENTO);
if (regs.length !== 2 || !regs.some((r) => r.cantidadTotal === 9 && r.animales === 3)) throw new Error(`Consumo sin conexión no aplicado: ${JSON.stringify(regs)}`);
await m.goto(`http://localhost:8081/animales/${novillos[0].id}`);
await m.getByText(PROTOCOLO).first().waitFor();
await m.getByText(new RegExp(`${ALIMENTO}: 23`)).waitFor(); // 20 kg del lote + 3 kg por animal
await m.getByText(/inicio del protocolo/).waitFor();
await m.screenshot({ path: `${salida}/movil-ficha-alimentacion.png`, fullPage: true });

// 3) Operario en el celular: registra consumo en la ficha, sin costos ni gestión de protocolos
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.goto(`http://localhost:8081/animales/${novillos[1].id}`);
await o.getByText(PROTOCOLO).first().waitFor();
if (await o.getByRole('button', { name: /Cambiar protocolo|Finalizar protocolo/ }).count()) throw new Error('El operario puede cambiar el protocolo');
await o.getByRole('button', { name: 'Registrar consumo' }).click();
await o.waitForTimeout(800);
await radio(o, `${ALIMENTO} (kg)`);
await o.getByLabel('Cantidad suministrada').fill('1,5');
await o.getByRole('button', { name: 'Guardar consumo' }).click();
await o.getByText('Consumo registrado.').waitFor();
await o.getByText(new RegExp(`${ALIMENTO}: 24,5`)).waitFor();
if (await o.getByText(/\$/).count()) throw new Error('El operario ve costos en la ficha');
await o.goto(`http://localhost:8081/fincas/${finca.id}/alimentacion`);
await o.getByText(/Plan frente a real/).first().waitFor();
await o.waitForTimeout(800);
for (const t of ['Nuevo protocolo alimentario', 'Asignar protocolo a un lote', 'Agregar al catálogo']) {
  if (await o.getByText(t).filter({ visible: true }).count()) throw new Error(`El operario ve "${t}"`);
}
if (await o.getByText(/\$/).filter({ visible: true }).count()) throw new Error('El operario ve costos en la finca');
await o.screenshot({ path: `${salida}/movil-alimentacion-operario.png`, fullPage: true });
const r = (await llamar('POST', `/fincas/${finca.id}/protocolos-alimentarios`, (await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).body.accessToken, { nombre: 'X', items: [{ alimentoId: pr.items[0].alimentoId, cantidad: 1, frecuencia: 'diaria', metodo: 'comedero' }] }));
if (r.status !== 403) throw new Error(`El servidor permitió al operario crear un protocolo: ${r.status}`);
await b.close();
const inesperados = errores.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK alimentación: catálogo con costo, protocolo, asignación con motivo, consumo de lote, plan frente a real con GDP y costo, consumo sin conexión, ficha del animal y operario sin costos. Errores de consola esperados:', errores.length);
