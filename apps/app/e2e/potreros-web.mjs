import { chromium } from 'playwright'; // npm i -g playwright (usa Chrome del sistema)
// Flujo: crear potrero → crear lote → agregar animales → asignar potrero (con advertencias) → aforo → vistas de computador.
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const sufijo = String(Math.floor(100 + Math.random() * 899));
const pt = `PT${sufijo}`, lt = `L${sufijo}`;
const salida = process.env.SALIDA ?? '.';
for (const [nombre, vp] of [['movil', { width: 390, height: 844 }], ['computador', { width: 1366, height: 860 }]]) {
  const p = await b.newPage({ viewport: vp });
  const errores = [];
  p.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
  await p.goto('http://localhost:8081/');
  await p.getByLabel('Correo').fill('demo@ganadera.local');
  await p.getByLabel('Contraseña').fill('demo-demo-123');
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByText('La Esperanza (demo)').click();
  if (nombre === 'movil') {
    await p.getByText('Potreros', { exact: true }).last().click();
    await p.getByText('+ Nuevo potrero').click();
    await p.getByLabel('Código').fill(pt);
    await p.getByLabel('Nombre').fill('La Loma');
    await p.getByLabel('Área (ha)').fill('1,5');
    await p.getByLabel('Tipo de pasto').fill('Brachiaria');
    await p.getByRole('radio', { name: 'UGG por hectárea' }).click();
    await p.getByText(/Unidades de Gran Ganado/).waitFor();
    await p.getByLabel('Capacidad (UGG/ha)').fill('0,2');
    await p.getByLabel('Días de ocupación').fill('5');
    await p.getByLabel('Días de descanso').fill('30');
    await p.getByRole('button', { name: 'Guardar potrero' }).click();
    await p.getByText('Potrero creado.').waitFor();
    await p.getByText(`${pt} · La Loma`).waitFor();
    await p.screenshot({ path: `${salida}/movil-potreros.png`, fullPage: true });
    await p.getByText('Lotes →', { exact: true }).click();
    await p.getByText('+ Nuevo lote').click();
    await p.getByLabel('Código').fill(lt);
    await p.getByLabel('Nombre').fill('Ceba prueba');
    await p.getByRole('radio', { name: 'Ceba' }).click();
    await p.getByRole('button', { name: 'Crear lote' }).click();
    await p.getByText(`Lote ${lt} · Ceba prueba`).waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: 'Agregar animales' }).click();
    const casillas = p.getByRole('checkbox');
    await casillas.first().waitFor();
    await casillas.nth(0).click();
    await casillas.nth(1).click();
    await p.getByText('2 seleccionados').waitFor();
    await p.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await p.getByText('2 animales agregados.').waitFor();
    await p.getByRole('button', { name: 'Asignar potrero' }).click();
    await p.getByRole('radio', { name: new RegExp(`^${pt}`) }).click();
    await p.getByRole('button', { name: 'Asignar', exact: true }).click();
    // 2 animales pesados superan 1,5 ha × 0,2 UGG/ha = 0,3 UGG: debe pedir confirmación.
    await p.getByText(/supera la capacidad/).waitFor();
    await p.screenshot({ path: `${salida}/movil-lote-advertencia.png`, fullPage: true });
    await p.getByRole('button', { name: 'Confirmar de todos modos' }).click();
    await p.getByText(/Lote asignado/).waitFor();
    await p.getByText(new RegExp(`Potrero ${pt} · La Loma desde`)).waitFor();
    await p.screenshot({ path: `${salida}/movil-lote.png`, fullPage: true });
    await p.getByText(new RegExp(`Potrero ${pt} · La Loma desde`)).click();
    await p.getByText('Rotación sugerida').waitFor();
    await p.getByLabel('Peso de cada muestra (kg), separados por espacio').fill('2 2,5 3 2,5 2,5');
    await p.getByRole('button', { name: 'Calcular y guardar aforo' }).click();
    await p.getByText('Aforo guardado. Los resultados son estimaciones.').waitFor();
    await p.getByText(/Materia seca: 5\.000 kg\/ha/).waitFor();
    await p.screenshot({ path: `${salida}/movil-potrero-aforo.png`, fullPage: true });
  } else {
    await p.getByText('Lotes', { exact: true }).last().click();
    await p.getByText(`${lt} · Ceba prueba`).click();
    await p.getByText('Animales (2)').waitFor();
    await p.screenshot({ path: `${salida}/computador-lote.png` });
    await p.getByText(new RegExp(`Potrero ${pt} · La Loma desde`)).click();
    await p.getByText('Historial de ocupación y descanso').waitFor();
    await p.screenshot({ path: `${salida}/computador-potrero.png` });
  }
  if (errores.length) console.log(nombre, 'errores de consola:', errores);
  await p.close();
}
console.log('POTREROS OK', pt, lt);
await b.close();
