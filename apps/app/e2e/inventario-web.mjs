import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§14): la propietaria, en el computador, agrega un alimento y un medicamento al inventario, registra dos compras
// (costo promedio ponderado) y ve el consumo de alimentación descontado. El operario, en el celular, registra una
// desparasitación que descuenta el medicamento del inventario; ve existencias pero no costos ni compras.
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
const ALIM = `Concentrado inv ${base}`;
const MED = `Ivermectina ${base}`;
const al = (await llamar('POST', `/fincas/${finca.id}/alimentos`, dueno, { nombre: ALIM, tipo: 'concentrado', unidad: 'kg', costoUnitarioCentavos: 200000 })).body;
await llamar('POST', `/fincas/${finca.id}/productos-veterinarios`, dueno, { nombreComercial: MED, principioActivo: 'Ivermectina', via: 'subcutanea', retiroCarneDias: 35 });
const ids = [];
for (const i of [0, 1]) ids.push((await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: String(base + i), sexo: 'M', origen: 'inventario_inicial', fechaIngreso: haceDias(100).slice(0, 10) })).body.id);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `V${base}`, nombre: 'Inventario prueba', sistema: 'ceba' })).body;
await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: ids, ocurridoEn: haceDias(30) });
console.log('Preparado:', ALIM, '·', MED, '· lote', lote.codigo);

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
await c.getByText('Inventario', { exact: true }).last().click();
await c.getByText('Agregar al inventario').waitFor();
await c.waitForTimeout(800);
await c.getByRole('radio', { name: `${ALIM} (kg)`, exact: true }).click();
await c.getByLabel('Stock mínimo (opcional)').fill('50');
await c.getByRole('button', { name: 'Agregar insumo' }).click();
await c.getByText(`${ALIM} agregado al inventario.`).waitFor();
const compra = async (cantidad, costo) => {
  await c.getByRole('button', { name: 'Registrar compra' }).click();
  await c.getByLabel('Cantidad (kg)').fill(cantidad);
  await c.getByLabel('Costo total de la compra (COP)').fill(costo);
  await c.getByLabel('Proveedor (opcional)').fill('Agroinsumos de prueba');
  await c.getByRole('button', { name: 'Guardar movimiento' }).click();
};
await c.getByText(ALIM, { exact: true }).first().click();
await c.getByText('Sin movimientos.').waitFor();
await compra('100', '180000');
await c.getByText(/Existencia: 100 kg\./).waitFor();
await compra('50', '105000');
await c.getByText(/Existencia: 150 kg\./).waitFor();
const it = (await llamar('GET', `/fincas/${finca.id}/inventario`, dueno)).body.find((i) => i.alimentoId === al.id);
if (it.costoPromedioCentavos !== 190000) throw new Error(`Costo promedio inesperado: ${it.costoPromedioCentavos}`);
// Consumo de alimentación (por la API) descuenta el inventario
const cons = await llamar('POST', `/fincas/${finca.id}/alimentacion`, dueno, { alcance: 'lote', loteId: lote.id, alimentoId: al.id, cantidadTotal: 30, ocurridoEn: new Date().toISOString() });
if (cons.status !== 201) throw new Error(JSON.stringify(cons.body));
await c.reload();
await c.getByText(ALIM, { exact: true }).first().click();
await c.getByText(/Consumo \(alimentación\): -30 kg → 120 kg/).waitFor();
// Medicamento en ml
await c.getByRole('radio', { name: 'Medicamento', exact: true }).click();
await c.getByRole('radio', { name: MED, exact: true }).click();
await c.getByRole('radio', { name: 'ml', exact: true }).click();
await c.getByRole('button', { name: 'Agregar insumo' }).click();
await c.getByText(`${MED} agregado al inventario.`).waitFor();
await c.getByText(MED, { exact: true }).first().click();
await c.getByRole('button', { name: 'Registrar compra' }).click();
await c.getByLabel('Cantidad (ml)').fill('500');
await c.getByLabel('Costo total de la compra (COP)').fill('250000');
await c.getByRole('button', { name: 'Guardar movimiento' }).click();
await c.getByText(/Existencia: 500 ml\./).waitFor();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-inventario.png`, fullPage: true });

// 2) Operario en el celular: desparasitación que descuenta el medicamento
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.goto(`http://localhost:8081/fincas/${finca.id}/registrar-sanidad`);
await o.getByText('¿Qué se registra?').waitFor();
await o.waitForTimeout(800);
await o.getByRole('radio', { name: 'Desparasitación' }).filter({ visible: true }).click();
await o.getByRole('radio', { name: 'Lote completo' }).click();
await o.getByRole('radio', { name: new RegExp(`^${lote.codigo} \\(`) }).click();
await o.getByRole('radio', { name: MED, exact: true }).click();
await o.getByLabel('Cantidad usada en total (ml)').fill('10');
await o.getByLabel('Dosis indicada por el profesional').fill('1 ml por 50 kg');
if (await o.getByLabel('Costo total (COP, opcional)').count()) throw new Error('El operario ve el campo de costo');
await o.screenshot({ path: `${salida}/movil-sanidad-inventario.png`, fullPage: true });
await o.getByRole('button', { name: 'Registrar (2 animales)' }).click();
await o.waitForURL(/\/sanidad$/);
const med = (await llamar('GET', `/fincas/${finca.id}/inventario`, dueno)).body.find((i) => i.nombre === MED);
if (med.existencia !== 490) throw new Error(`El medicamento no se descontó: ${med.existencia}`);
await o.goto(`http://localhost:8081/fincas/${finca.id}/inventario`);
await o.getByText('Insumos de la finca').waitFor();
await o.getByText(MED, { exact: true }).first().click();
await o.getByText(/Consumo \(sanidad\): -10 ml → 490 ml/).waitFor();
await o.waitForTimeout(400);
for (const t of ['Costo promedio', 'Valor del inventario', 'Agregar al inventario']) if (await o.getByText(t).filter({ visible: true }).count()) throw new Error(`El operario ve "${t}"`);
if (await o.getByRole('button', { name: /Registrar compra|Salida|Ajuste/ }).count()) throw new Error('El operario puede mover el inventario');
if (await o.getByText(/\$/).filter({ visible: true }).count()) throw new Error('El operario ve costos');
await o.screenshot({ path: `${salida}/movil-inventario-operario.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK inventario: ítems, compras con costo promedio ($1.900/kg), consumo de alimentación descontado, medicamento descontado desde sanidad y operario sin costos. Errores de consola esperados:', errores.length);
