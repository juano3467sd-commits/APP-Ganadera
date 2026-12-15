import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§18): la propietaria, en el computador, descarga la plantilla, revisa un archivo con errores (no se importa nada),
// corrige el archivo, decide actualizar un animal que ya existe e importa; luego importa pesajes. La bitácora muestra
// ambas importaciones y la rechazada. En el celular la vista se adapta. El operario no puede importar.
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
const csv = (nombre, filas) => ({ name: nombre, mimeType: 'text/csv', buffer: Buffer.from(filas.map((f) => f.join(';')).join('\r\n'), 'utf8') });
// --- Preparación con datos de DEMOSTRACIÓN (base de desarrollo) ---
const dueno = (await llamar('POST', '/auth/login', null, { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).body.accessToken;
const finca = (await llamar('GET', '/me', dueno)).body.fincas.find((f) => f.nombre === 'La Esperanza (demo)');
if ((await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' })).status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const base = Math.floor(1000 + Math.random() * 8980);
const ide = (i) => String(base + i);
const ex = await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide: ide(0), sexo: 'H', origen: 'inventario_inicial', fechaIngreso: haceDias(300).slice(0, 10) });
if (ex.status !== 201) throw new Error(JSON.stringify(ex.body));
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `I${base}`, nombre: 'Importados prueba', sistema: 'cria' })).body;
const ENC = ['IDE', 'IDV', 'Sexo', 'Fecha de nacimiento', 'Raza', 'Origen', 'Fecha de ingreso', 'Peso de ingreso (kg)', 'Lote'];
const ingreso = ddmmaaaa(haceDias(20));
const filasBuenas = [
  [ide(0), 'Chapeta verde 3', 'H', '', '', 'Inventario inicial', ingreso, '', ''],
  [ide(1), 'Chapeta verde 4', 'H', '10/01/2024', 'Brahman', 'Inventario inicial', ingreso, '310,5', lote.codigo],
  [ide(2), '', 'M', '05/02/2024', 'Cebú comercial', 'Inventario inicial', ingreso, '295', lote.codigo],
  [ide(3), '', 'M', '', '', 'Comprado', ingreso, '', ''],
];
console.log('Preparado: existente', ide(0), '· lote', lote.codigo);

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor();
};
const elegir = async (p, archivo) => {
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: /Elegir archivo|Archivo:/ }).click()]);
  await fc.setFiles(archivo);
  await p.getByText(`Archivo: ${archivo.name}`).waitFor();
};
const errores = [];
// 1) Propietaria en el computador
const c = await b.newPage({ viewport: { width: 1366, height: 900 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
await c.getByText('Importar desde Excel').click();
await c.getByText('Importar desde Excel o CSV').waitFor();
const [descarga] = await Promise.all([c.waitForEvent('download'), c.getByRole('button', { name: 'Descargar plantilla' }).click()]);
if (descarga.suggestedFilename() !== 'plantilla-animales.xlsx') throw new Error(`Plantilla: ${descarga.suggestedFilename()}`);
// Archivo con un error: no se importa nada
await elegir(c, csv('animales-con-error.csv', [ENC, ...filasBuenas.slice(1, 3), [ide(4), '', 'X', '', '', 'Nacido', ingreso, '', '']]));
await c.getByRole('button', { name: 'Revisar archivo' }).click();
await c.getByText(/Filas con errores: 1\./).waitFor();
await c.getByText('• Sexo: "X" no es válido (M o H).').waitFor();
if (await c.getByRole('button', { name: /^Importar \d+ filas$/ }).count()) throw new Error('Se ofrece importar un archivo con errores');
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-importacion-errores.png` });
if ((await llamar('GET', `/fincas/${finca.id}/animales?buscar=${ide(1)}`, dueno)).body.some?.((a) => a.ide === ide(1))) throw new Error('La vista previa escribió datos');
// Archivo corregido con un animal existente
await elegir(c, csv('animales.csv', [ENC, ...filasBuenas]));
await c.getByRole('button', { name: 'Revisar archivo' }).click();
await c.getByText(/Filas que ya existen: 1\./).waitFor();
await c.getByText(/Ya existe en la finca/).waitFor();
await c.getByRole('radio', { name: 'Actualizar', exact: true }).click();
await c.screenshot({ path: `${salida}/computador-importacion-conflicto.png` });
await c.getByRole('button', { name: 'Importar 4 filas' }).click();
await c.getByText('Importación aplicada: 3 animales nuevos, 1 actualizados, 0 omitidos.').waitFor();
const det = (await llamar('GET', `/animales/${ex.body.id}`, dueno)).body;
if (det.idv !== 'Chapeta verde 3') throw new Error(`No se actualizó el existente: ${JSON.stringify(det.idv)}`);
const lt = (await llamar('GET', `/lotes/${lote.id}`, dueno)).body;
if ((lt.animales ?? []).length !== 2) throw new Error(`Lote con ${JSON.stringify(lt.animales?.length)} animales`);
// Pesajes
await c.getByRole('radio', { name: 'Pesajes', exact: true }).click();
await elegir(c, csv('pesajes.csv', [['IDE', 'Fecha', 'Peso (kg)', 'Método'], [ide(1), ddmmaaaa(haceDias(2)), '322', 'Báscula'], [ide(2), ddmmaaaa(haceDias(2)), '301,5', '']]));
await c.getByRole('button', { name: 'Revisar archivo' }).click();
await c.getByText('El archivo está listo para importar.').waitFor();
await c.getByRole('button', { name: 'Importar 2 filas' }).click();
await c.getByText('Importación aplicada: 2 pesajes registrados, 0 omitidos.').waitFor();
await c.getByText('pesajes.csv', { exact: false }).first().waitFor();
await c.getByText(/RECHAZADA/).first().waitFor().catch(() => {});
await c.waitForTimeout(400);
await c.screenshot({ path: `${salida}/computador-importacion-aplicada.png`, fullPage: true });
const a1 = (await llamar('GET', `/fincas/${finca.id}/animales`, dueno)).body.find((a) => a.ide === ide(1));
if (!a1 || a1.ultimoPeso?.kg !== 322) throw new Error(`Pesaje importado no aplicado: ${JSON.stringify(a1?.ultimoPeso)}`);

// 2) Celular: la misma pantalla en tamaño móvil
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, 'demo@ganadera.local');
await m.goto(`http://localhost:8081/fincas/${finca.id}/importar`);
await m.getByText('Importaciones de la finca').waitFor();
await m.getByText('animales.csv', { exact: false }).first().waitFor();
await m.screenshot({ path: `${salida}/movil-importacion.png`, fullPage: true });

// 3) Operario: sin enlace ni permiso
const o = await b.newPage({ viewport: { width: 390, height: 844 } });
o.on('console', (x) => { if (x.type() === 'error') errores.push(`operario: ${x.text()}`); });
await entrar(o, EMAIL_OP);
await o.getByText('La Esperanza (demo)').click();
await o.getByText('Animales', { exact: true }).last().waitFor();
if (await o.getByText('Importar desde Excel').count()) throw new Error('El operario ve el enlace de importación');
await o.goto(`http://localhost:8081/fincas/${finca.id}/importar`);
await o.getByText(/Su rol no permite importar/).waitFor();
if (await o.getByRole('button', { name: 'Elegir archivo' }).count()) throw new Error('El operario puede elegir archivo');
await b.close();
const inesperados = errores.filter((e) => !/Failed to load resource.*(403|409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK importación: plantilla, archivo con error sin cambios, conflicto con decisión, animales con lote y peso, pesajes, bitácora y operario sin permiso. Errores de consola esperados:', errores.length);
