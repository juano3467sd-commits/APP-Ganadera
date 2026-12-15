import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§15, §11.1): la propietaria, en el computador, elige 3 animales de un lote para un frigorífico; la verificación
// bloquea uno con retiro de carne; vende los otros 2 por kg con despacho y ve el margen. Programa la venta del tercero a
// otra finca y la confirma con autorización sanitaria excepcional. El operario, en el celular, no ve ventas.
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
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo) ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `S${base}`, nombre: 'Ventas prueba', sistema: 'ceba' })).body;
const FRIGO = `Frigo ${base}`, VECINO = `Hacienda ${base}`;
await llamar('POST', `/fincas/${finca.id}/terceros`, dueno, { tipo: 'frigorifico', nombre: FRIGO });
await llamar('POST', `/fincas/${finca.id}/terceros`, dueno, { tipo: 'finca', nombre: VECINO });
const vend = (await llamar('POST', `/fincas/${finca.id}/terceros`, dueno, { tipo: 'persona', nombre: `Vendedor ${base}` })).body.id;
const compra = await llamar('POST', `/fincas/${finca.id}/compras-animales`, dueno, { operationId: crypto.randomUUID(), fecha: diaBogota(-60), terceroId: vend, modalidad: 'kg', precioUnitarioCentavos: 900000, loteId: lote.id, animales: [{ ide: String(base), sexo: 'M', pesoKg: 250 }, { ide: String(base + 1), sexo: 'M', pesoKg: 300 }] });
if (compra.status !== 201) throw new Error(JSON.stringify(compra.body));
const a3 = (await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: String(base + 2), sexo: 'H', origen: 'inventario_inicial', fechaIngreso: diaBogota(-100) })).body.id;
await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: [a3], ocurridoEn: new Date(Date.now() - 50 * 86_400_000).toISOString() });
const prod = (await llamar('POST', `/fincas/${finca.id}/productos-veterinarios`, dueno, { nombreComercial: `Antibiótico ${base}`, principioActivo: 'Oxitetraciclina', via: 'intramuscular', retiroCarneDias: 28 })).body.id;
const s = await llamar('POST', `/fincas/${finca.id}/sanidad`, dueno, { tipo: 'tratamiento', alcance: 'individual', animalIds: [a3], ocurridoEn: new Date().toISOString(), medicamentos: [{ productoId: prod, dosis: '10 ml' }] });
if (s.status !== 201) throw new Error(JSON.stringify(s.body));
console.log('Preparado: lote', lote.codigo, '· animales', base, base + 1, base + 2, '(con retiro)');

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
await c.getByText('Ventas de animales', { exact: true }).last().click();
await c.getByText('Nueva venta').waitFor();
await c.waitForTimeout(800);
// 1) Tres animales a un frigorífico: la verificación bloquea el que está en retiro
await c.getByRole('radio', { name: `${FRIGO} (Frigorífico)`, exact: true }).click();
await c.getByRole('radio', { name: `${lote.codigo} Ventas prueba`, exact: true }).click();
for (const i of [0, 1, 2]) await c.getByRole('checkbox').filter({ hasText: new RegExp(`(^|✓)${base + i}( |$)`) }).click();
await c.getByRole('button', { name: 'Verificar restricciones' }).click();
await c.getByText(new RegExp(`${base + 2}: Retiro de carne vigente .* No se puede vender a un frigorífico`)).waitFor();
await c.getByRole('checkbox').filter({ hasText: new RegExp(`(^|✓)${base + 2}( |$)`) }).click();
await c.getByRole('button', { name: 'Verificar restricciones' }).click();
await c.getByText('Sin restricciones sanitarias ni movimientos pendientes.').waitFor();
await c.getByLabel('Precio por kilogramo (COP)').fill('9.800');
await c.getByLabel(`Peso de venta ${base} (kg)`).fill('280');
await c.getByLabel(`Peso de venta ${base + 1} (kg)`).fill('320');
await c.getByLabel('Conductor', { exact: true }).fill('Luis Pérez');
await c.getByLabel('Placa del vehículo').fill('tkz123');
await c.getByLabel('Destino', { exact: true }).fill('Frigorífico de prueba');
await c.getByRole('button', { name: 'Confirmar venta', exact: true }).click();
await c.getByText(/Venta confirmada: 2 animales por \$\s?5\.880\.000\./).waitFor(); // 600 kg × $9.800
await c.getByText(/^Margen: /).waitFor();
await c.getByText('Despacho: Luis Pérez · placa TKZ123 · Frigorífico de prueba').waitFor();
const vendido = (await llamar('GET', `/animales/${compra.body.animales[0].id}`, dueno)).body;
if (vendido.estado !== 'vendido' || vendido.ubicacion) throw new Error('El animal vendido sigue activo o en el lote');
await c.getByText(/^Margen: /).scrollIntoViewIfNeeded();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-venta-margen.png`, fullPage: true });
// 2) Programar la venta del animal en retiro a otra finca y confirmarla con autorización excepcional
await c.getByRole('radio', { name: `${VECINO} (Finca)`, exact: true }).click();
await c.getByLabel('Agregar por IDE').fill(String(base + 2));
await c.getByRole('button', { name: 'Agregar', exact: true }).click();
await c.getByRole('radio', { name: 'Programar para después', exact: true }).click();
await c.getByLabel('Fecha prevista (DD/MM/AAAA)').fill(ddmm(diaBogota(1)));
await c.getByRole('button', { name: 'Programar venta' }).click();
await c.getByText(/Venta programada: 1 animal\./).waitFor();
await c.getByRole('button', { name: 'Confirmar esta venta' }).click();
await c.getByText('Confirmar venta programada').waitFor();
await c.getByRole('button', { name: 'Verificar restricciones' }).click();
await c.getByText(new RegExp(`${base + 2}: Retiro de carne vigente`)).waitFor();
await c.getByRole('radio', { name: 'Precio total', exact: true }).click();
await c.getByLabel('Precio total de los animales (COP)').fill('3.000.000');
await c.getByRole('radio', { name: 'Entrega en la finca', exact: true }).click();
await c.getByLabel('Motivo de la autorización excepcional').fill('Va para cría en otra finca, no para sacrificio');
await c.screenshot({ path: `${salida}/computador-venta-autorizacion.png`, fullPage: true });
await c.getByRole('button', { name: 'Confirmar venta', exact: true }).click();
await c.getByText(/Venta confirmada: 1 animal por \$\s?3\.000\.000\./).waitFor();
await c.getByText(/Autorización sanitaria de .*: Va para cría en otra finca, no para sacrificio/).waitFor();

// 3) Operario en el celular: sin ventas
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText(/^(Inventario|Alimentación)$/).first().waitFor();
if (await o.getByText('Ventas de animales', { exact: true }).last().count()) throw new Error('El operario ve el enlace de ventas');
await o.goto(`http://localhost:8081/fincas/${finca.id}/ventas`);
await o.getByText('Su rol no permite ver las ventas de esta finca.').waitFor();
await o.goto(`http://localhost:8081/animales/${compra.body.animales[0].id}`);
await o.getByText('Historial').waitFor();
await o.getByText('vendido', { exact: true }).first().waitFor();
await o.waitForTimeout(600);
if (await o.getByText(/\$/).filter({ visible: true }).count()) throw new Error('El operario ve valores en la ficha del animal vendido');
await o.screenshot({ path: `${salida}/movil-vendido-operario.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK ventas: retiro bloquea venta a frigorífico, 2 animales vendidos por kg con despacho ($5.880.000) y margen, venta programada confirmada con autorización sanitaria; operario sin ventas. Errores de consola esperados:', errores.length);
