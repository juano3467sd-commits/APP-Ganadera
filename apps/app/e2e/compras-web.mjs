import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§15): la propietaria, en el computador, crea un vendedor y registra la compra de 2 novillos por kilogramo con
// transporte, al lote de destino; revisa el detalle con el costo por animal, anula una compra registrada por error y ve
// la compra en la ficha del animal. El operario, en el celular, no ve compras.
// Requiere la API de desarrollo y el operario de demostración (lo crea e2e/movimientos-web.mjs).
const API = 'http://localhost:3000/api/v1';
const salida = process.env.SALIDA ?? '.';
const llamar = async (m, ruta, token, cuerpo) => {
  const r = await fetch(`${API}${ruta}`, { method: m, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const EMAIL_OP = 'operario.demo@ganadera.local';
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo) ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `P${base}`, nombre: 'Compras prueba', sistema: 'ceba' })).body;
const VENDEDOR = `Ganados ${base}`;
// Una compra registrada por error (se anulará desde la pantalla)
const t2 = (await llamar('POST', `/fincas/${finca.id}/terceros`, dueno, { tipo: 'persona', nombre: `Vecino ${base}` })).body;
const errada = await llamar('POST', `/fincas/${finca.id}/compras-animales`, dueno, { operationId: crypto.randomUUID(), fecha: new Date().toISOString().slice(0, 10), terceroId: t2.id, modalidad: 'total', precioTotalCentavos: 100_000_000, animales: [{ ide: String(base + 5), sexo: 'H' }] });
if (errada.status !== 201) throw new Error(JSON.stringify(errada.body));
console.log('Preparado: lote', lote.codigo, '· vendedor', VENDEDOR);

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
await c.getByText('Compras de animales', { exact: true }).last().click();
await c.getByText('Registrar compra de animales').waitFor();
await c.waitForTimeout(800);
await c.getByRole('button', { name: 'Nuevo vendedor' }).click();
await c.getByRole('radio', { name: 'Intermediario', exact: true }).click();
await c.getByLabel('Nombre del vendedor').fill(VENDEDOR);
await c.getByLabel('Teléfono (opcional)').fill('3001112233');
await c.getByRole('button', { name: 'Guardar vendedor' }).click();
await c.getByRole('radio', { name: `${VENDEDOR} (Intermediario)`, exact: true }).waitFor();
await c.getByLabel('Precio por kilogramo (COP)').fill('9.500');
await c.getByLabel('Transporte (COP, opcional)').fill('300.000');
await c.getByRole('radio', { name: `${lote.codigo} Compras prueba`, exact: true }).click();
await c.getByLabel('IDE animal 1').fill(String(base));
await c.getByLabel('Peso kg animal 1').fill('250');
await c.getByRole('button', { name: 'Agregar animal' }).click();
await c.getByLabel('IDE animal 2').fill(String(base + 1));
await c.getByLabel('Peso kg animal 2').fill('300');
await c.getByText(/Total de la compra: \$\s?5\.525\.000/).waitFor(); // 550 kg × $9.500 + $300.000
await c.getByText(/costo efectivo \$\s?10\.045 por kg/).waitFor();
await c.getByRole('button', { name: 'Registrar compra' }).click();
await c.getByText(/Compra registrada: 2 animales por \$\s?5\.525\.000\./).waitFor();
await c.getByText(`Compra del ${new Date().toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' })} a ${VENDEDOR}`).waitFor();
await c.getByText(/Precio \$\s?2\.375\.000 \+ gastos \$\s?136\.364 = \$\s?2\.511\.364/).waitFor();
await c.getByText(/^Compra del /).scrollIntoViewIfNeeded();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-compras.png`, fullPage: true });
// Anular la compra errada
await c.getByText(new RegExp(`Vecino ${base}: `)).click();
await c.getByRole('button', { name: 'Anular compra' }).click();
await c.getByLabel('Motivo de la anulación').fill('Se registró por error');
await c.getByRole('button', { name: 'Confirmar anulación' }).click();
await c.getByText('Compra anulada.').waitFor();
await c.getByText('Anulada: Se registró por error').waitFor();
const animalErrado = errada.body.animales[0].id;
if ((await llamar('GET', `/animales/${animalErrado}`, dueno)).body.estado !== 'otro') throw new Error('El animal de la compra anulada sigue activo');
// Ficha del animal comprado
const compra = (await llamar('GET', `/fincas/${finca.id}/compras-animales`, dueno)).body.find((x) => x.vendedor === VENDEDOR);
const det = (await llamar('GET', `/compras-animales/${compra.id}`, dueno)).body;
await c.goto(`http://localhost:8081/animales/${det.detalle[0].animalId}`);
await c.getByText(/Compra: \$\s?2\.511\.364/).waitFor();
await c.getByText(new RegExp(`Lote ${lote.codigo}`)).first().waitFor();
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-ficha-comprado.png`, fullPage: true });

// 2) Operario en el celular: sin compras
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText(/^(Inventario|Alimentación)$/).first().waitFor();
if (await o.getByText('Compras de animales', { exact: true }).last().count()) throw new Error('El operario ve el enlace de compras');
await o.goto(`http://localhost:8081/fincas/${finca.id}/compras`);
await o.getByText('Su rol no permite ver las compras de esta finca.').waitFor();
await o.goto(`http://localhost:8081/animales/${det.detalle[0].animalId}`);
await o.getByText('Historial').waitFor();
await o.waitForTimeout(800);
if (await o.getByText(/Compra: \$|Costos acumulados/).count()) throw new Error('El operario ve el valor de la compra');
await o.screenshot({ path: `${salida}/movil-comprado-operario.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK compras: vendedor nuevo, compra por kg con transporte repartido ($5.525.000, 2 animales al lote), compra errada anulada, compra en la ficha; operario sin compras. Errores de consola esperados:', errores.length);
