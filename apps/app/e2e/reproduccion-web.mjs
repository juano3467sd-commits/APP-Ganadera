import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo (§9, aceptación 23): el operario en el celular registra SIN CONEXIÓN una inseminación → sincroniza;
// registra el parto de una hembra preñada con una cría viva → la cría queda creada como animal con su madre y en el lote de la madre;
// la propietaria en el computador ve la agenda (diagnóstico pendiente), los indicadores con su fórmula y la ficha de la cría.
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
const op = await llamar('POST', '/auth/login', null, { email: EMAIL_OP, contrasena: 'demo-demo-123' });
if (op.status !== 200) throw new Error('Ejecute primero e2e/movimientos-web.mjs (crea el operario de demostración).');
const sufijo = String(Math.floor(1000 + Math.random() * 8990));
const semen = `Prueba ${sufijo}`;
const ext = await llamar('POST', `/cuentas/${finca.cuentaId}/reproductores-externos`, dueno, { tipo: 'semen', nombre: semen, proveedor: 'Proveedor de prueba' });
if (ext.status !== 201) throw new Error(JSON.stringify(ext.body));
// Dos hembras adultas nuevas (datos de prueba marcados con el sufijo) en un lote nuevo.
const crearHembra = async (ide) => {
  const r = await llamar('POST', `/fincas/${finca.id}/animales`, dueno, { ide, sexo: 'H', fechaNacimiento: haceDias(1300).slice(0, 10), origen: 'inventario_inicial', fechaIngreso: haceDias(400).slice(0, 10) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { id: r.body.id, ide };
};
const libres = [await crearHembra(sufijo), await crearHembra(String(Number(sufijo) + 1))];
const lote = (await llamar('POST', `/fincas/${finca.id}/lotes`, dueno, { codigo: `R${sufijo}`, nombre: 'Cría prueba', sistema: 'cria' })).body;
const ub = await llamar('POST', `/lotes/${lote.id}/animales`, dueno, { animalIds: libres.map((x) => x.id), ocurridoEn: haceDias(350) });
if (ub.status >= 300) throw new Error(JSON.stringify(ub.body));
const [vacia, preñada] = libres;
// La segunda hembra: inseminada hace 290 días y diagnosticada preñada hace 250 (registrado por la propietaria).
for (const cuerpo of [
  { tipo: 'servicio', metodo: 'inseminacion', reproductorExternoId: ext.body.id, ocurridoEn: haceDias(290) },
  { tipo: 'diagnostico', resultado: 'prenada', metodoDiagnostico: 'ecografia', ocurridoEn: haceDias(250) },
]) {
  const r = await llamar('POST', `/animales/${preñada.id}/reproduccion`, dueno, cuerpo);
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
}
const ideCria = String(Number(sufijo) + 2);
console.log('Preparado: vacía', vacia.ide, '· preñada', preñada.ide, '· cría', ideCria);

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const entrar = async (p, email) => {
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill(email);
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').waitFor();
};
const errores = [];
// 1) Operario en el celular
const m = await b.newPage({ viewport: { width: 390, height: 844 } });
m.on('console', (x) => { if (x.type() === 'error') errores.push(`movil: ${x.text()}`); });
await entrar(m, EMAIL_OP);
await m.goto(`http://localhost:8081/animales/${vacia.id}`);
await m.getByText('Reproducción', { exact: true }).filter({ visible: true }).first().waitFor();
await m.getByRole('radio', { name: 'Servicio' }).filter({ visible: true }).click();
await m.getByRole('radio', { name: 'Inseminación' }).filter({ visible: true }).click();
await m.getByRole('radio', { name: `Semen ${semen}` }).filter({ visible: true }).click();
await m.getByLabel('Lote del semen (opcional)').fill('L-2026-07');
await m.getByLabel('Técnico o responsable (opcional)').fill('Inseminador de la finca');
await m.screenshot({ path: `${salida}/movil-repro-servicio.png`, fullPage: true });
await m.route('**/api/v1/sync/push', (r) => r.abort('internetdisconnected'));
await m.getByRole('button', { name: 'Guardar', exact: true }).filter({ visible: true }).click();
await m.getByText('Guardado en el dispositivo. Se enviará cuando haya conexión.').waitFor();
await m.screenshot({ path: `${salida}/movil-repro-offline.png`, fullPage: true });
await m.unroute('**/api/v1/sync/push');
await m.goto('http://localhost:8081/sincronizacion');
await m.getByText(`Reproducción: Servicio · ${vacia.ide}`).waitFor();
await m.getByRole('button', { name: 'Sincronizar ahora' }).click();
await m.getByText('Enviados: 1').waitFor();
const fv = (await llamar('GET', `/animales/${vacia.id}/reproduccion`, dueno)).body;
if (fv.resumen.estado !== 'servida' || fv.eventos[0]?.loteSemen !== 'L-2026-07') throw new Error(`Servicio no sincronizado: ${JSON.stringify(fv.resumen)}`);
// Parto con cría viva (en línea)
await m.goto(`http://localhost:8081/animales/${preñada.id}`);
await m.getByText(/Preñada · parto probable/).waitFor();
await m.getByRole('radio', { name: 'Parto' }).filter({ visible: true }).click();
await m.getByRole('radio', { name: 'Normal' }).filter({ visible: true }).click();
await m.getByRole('radio', { name: 'Macho' }).filter({ visible: true }).click();
await m.getByLabel('IDE de la cría 1').fill(ideCria);
await m.getByLabel('Peso al nacer (kg, opcional)').fill('32');
await m.screenshot({ path: `${salida}/movil-repro-parto.png`, fullPage: true });
await m.getByRole('button', { name: 'Guardar', exact: true }).filter({ visible: true }).click();
await m.getByText('Parto registrado.').waitFor();
await m.getByText(ideCria, { exact: true }).waitFor();
await m.screenshot({ path: `${salida}/movil-repro-parto-registrado.png`, fullPage: true });
// Comprobado contra la API: la cría existe, con su madre, en el lote de la madre y con su pesaje al nacer.
const fp = (await llamar('GET', `/animales/${preñada.id}/reproduccion`, dueno)).body;
if (fp.crias.length !== 1 || fp.crias[0].ide !== ideCria) throw new Error('La cría no quedó vinculada a la madre');
const cria = (await llamar('GET', `/animales/${fp.crias[0].id}`, dueno)).body;
const madre = (await llamar('GET', `/animales/${preñada.id}`, dueno)).body;
if (cria.madre?.id !== preñada.id || cria.sexo !== 'M') throw new Error(`Cría mal registrada: ${JSON.stringify({ madre: cria.madre, sexo: cria.sexo })}`);
if ((cria.ubicacion?.loteId ?? null) !== (madre.ubicacion?.loteId ?? null)) throw new Error('La cría no quedó en el lote de la madre');
if (!cria.historial.some((h) => h.tipo === 'pesaje')) throw new Error('La cría no tiene el pesaje al nacer');
if (madre.categoria !== 'vaca') console.warn('Categoría de la madre tras el parto:', madre.categoria);

// 2) Propietaria en el computador
const c = await b.newPage({ viewport: { width: 1366, height: 860 } });
c.on('console', (x) => { if (x.type() === 'error') errores.push(`computador: ${x.text()}`); });
await entrar(c, 'demo@ganadera.local');
await c.getByText('La Esperanza (demo)').click();
await c.getByText('Reproducción', { exact: true }).last().click();
await c.getByText('Agenda (próximos 60 días)').waitFor();
await c.getByText('Diagnósticos de preñez pendientes').waitFor();
await c.getByText(vacia.ide, { exact: false }).filter({ visible: true }).first().waitFor();
await c.getByText('Tasa de preñez', { exact: false }).filter({ visible: true }).first().waitFor();
await c.waitForTimeout(500);
if (await c.getByRole('radio', { name: `Toro ${ideCria}` }).count()) throw new Error('Una cría recién nacida aparece como toro reproductor');
await c.screenshot({ path: `${salida}/computador-repro-agenda-indicadores.png`, fullPage: true });
await c.goto(`http://localhost:8081/animales/${cria.id}`);
await c.getByText(ideCria, { exact: false }).filter({ visible: true }).first().waitFor();
await c.getByText(preñada.ide, { exact: false }).filter({ visible: true }).first().waitFor();
await c.screenshot({ path: `${salida}/computador-ficha-cria.png`, fullPage: true });
await b.close();
const inesperados = errores.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource.*(409|422)/.test(e));
if (inesperados.length) { console.error(inesperados); process.exit(1); }
console.log('OK reproducción: servicio offline sincronizado, parto con cría creada (madre, lote, peso), agenda e indicadores. Errores de consola esperados:', errores.length);
