import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§10): la propietaria, en el computador, inicia la ceba de un lote, registra el precio de mercado y ve GDP, clases,
// promedio del lote, sugerencia de separar y valor estimado. En el celular inicia SIN CONEXIÓN la ceba de otro animal con su
// peso de entrada y sincroniza. El operario ve la ceba sin precios ni valores (§5.1) y sin opción de iniciarla.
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
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo): un lote nuevo con 4 novillos pesados hace 90 días y hoy ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const crear = async (i) => {
  const r = await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: String(base + i), sexo: 'M', castrado: true, fechaNacimiento: haceDias(700).slice(0, 10), origen: 'inventario_inicial', fechaIngreso: haceDias(200).slice(0, 10) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { id: r.body.id, ide: String(base + i) };
};
const novillos = [await crear(0), await crear(1), await crear(2), await crear(3)];
const extra = await crear(4);
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `C${base}`, nombre: 'Ceba prueba', sistema: 'ceba' })).body;
await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: novillos.map((x) => x.id), ocurridoEn: haceDias(120) });
const pesos = [[300, 345], [290, 308], [310, 382], [305, 352]]; // GDP 0,50 · 0,20 · 0,80 · 0,522 → promedio 0,506
for (const [i, [a, b]] of pesos.entries()) {
  await llamar('POST', `/animales/${novillos[i].id}/pesajes`, dueno, { kg: a, ocurridoEn: haceDias(90) });
  await llamar('POST', `/animales/${novillos[i].id}/pesajes`, dueno, { kg: b, ocurridoEn: haceDias(0) });
}
console.log('Preparado: lote', lote.codigo, 'novillos', novillos.map((x) => x.ide).join(', '), '· extra', extra.ide);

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
const c = await b.newPage({ viewport: { width: 1366, height: 860 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
await c.getByText('Ceba', { exact: true }).last().click();
await c.getByText('Iniciar ceba de un lote').waitFor();
await c.waitForTimeout(800);
await c.getByRole('radio', { name: lote.codigo, exact: true }).filter({ visible: true }).click();
await c.getByRole('radio', { name: 'Pastoreo con suplemento' }).filter({ visible: true }).click();
await c.getByLabel('Peso objetivo (kg, opcional)').fill('450');
await c.getByLabel('Fecha de ingreso (DD/MM/AAAA, vacío = hoy)').fill(ddmmaaaa(haceDias(90)));
await c.getByRole('button', { name: 'Iniciar ceba del lote' }).click();
await c.getByText('Ceba iniciada para 4 animales.').waitFor();
await c.getByLabel('Precio por kg en pie (COP)').fill('9800');
await c.getByLabel('Fuente (subasta, frigorífico, comprador)').fill('Subasta de prueba');
await c.getByRole('button', { name: 'Registrar precio' }).click();
await c.getByText('Precio registrado.').waitFor();
await c.getByText(`Lote ${lote.codigo} · Ceba prueba (4 en ceba)`).waitFor();
await c.getByText(/puede separarlos por desempeño solicitando un movimiento/).first().waitFor();
await c.getByText(/Valor estimado:/).first().waitFor();
await c.waitForTimeout(500);
await c.screenshot({ path: `${salida}/computador-ceba-lote.png`, fullPage: true });
const fc = (await llamar('GET', `/fincas/${finca.id}/ceba`, dueno)).body.lotes.find((l) => l.lote?.codigo === lote.codigo);
if (fc.resumen.gdpPromedio !== 0.506) throw new Error(`Promedio del lote inesperado: ${fc.resumen.gdpPromedio}`);
if (JSON.stringify(fc.resumen.porClase) !== JSON.stringify({ baja: 1, media: 2, alta: 1 })) throw new Error(`Clases: ${JSON.stringify(fc.resumen.porClase)}`);
await c.goto(`http://localhost:8081/animales/${novillos[1].id}`);
await c.getByText(/GDP baja: revise el protocolo alimentario/).waitFor();
await c.screenshot({ path: `${salida}/computador-ficha-ceba.png`, fullPage: true });

// 2) Propietaria en el celular: ceba sin conexión de otro animal, con peso de entrada
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, 'demo@ganadera.local');
await m.goto(`http://localhost:8081/animales/${extra.id}`);
await m.getByText('El animal no está en ceba.').waitFor();
await m.getByRole('button', { name: 'Iniciar ceba' }).click();
await m.getByLabel('Peso de entrada (kg, opcional)').fill('276');
await m.getByRole('radio', { name: 'Estabulado (confinamiento)' }).filter({ visible: true }).click();
await m.getByLabel('Precio de compra (COP, opcional)').fill('2500000');
await m.screenshot({ path: `${salida}/movil-ceba-iniciar.png`, fullPage: true });
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await m.getByRole('button', { name: 'Iniciar ceba' }).click();
await m.getByText('Guardado en el dispositivo. Se enviará cuando haya conexión.').waitFor();
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText(`Ceba: inicio con 276 kg`).waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('Enviados: 1').waitFor();
const fe = (await llamar('GET', `/animales/${extra.id}/ceba`, dueno)).body.activo;
if (!fe || fe.analisis.pesoEntrada?.kg !== 276 || fe.precioCompraCentavos !== 250_000_000) throw new Error(`Ceba sin conexión no aplicada: ${JSON.stringify(fe)}`);

// 3) Operario en el celular: ve la ceba sin información financiera y sin iniciar
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText('Ceba', { exact: true }).last().click();
await o.getByText(`Lote ${lote.codigo} · Ceba prueba (4 en ceba)`).waitFor();
await o.waitForTimeout(800);
for (const t of ['Valor estimado', 'Precio de mercado', 'Iniciar ceba de un lote']) {
  if (await o.getByText(t).filter({ visible: true }).count()) throw new Error(`El operario ve "${t}"`);
}
await o.screenshot({ path: `${salida}/movil-ceba-operario.png`, fullPage: true });
await o.goto(`http://localhost:8081/animales/${extra.id}`);
await o.getByText(/En ceba desde el/).waitFor();
if (await o.getByText(/Precio de compra|Valor estimado/).count()) throw new Error('El operario ve precios en la ficha');
if (await o.getByRole('button', { name: 'Ajustar objetivos' }).count()) throw new Error('El operario puede ajustar la ceba');
await b.close();
const inesperados = errores.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK ceba: lote iniciado, clases y promedio, sugerencias, precio de mercado, ceba sin conexión y operario sin finanzas. Errores de consola esperados:', errores.length);
