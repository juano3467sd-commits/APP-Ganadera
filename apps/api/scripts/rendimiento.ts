/**
 * Prueba de rendimiento y concurrencia con una finca de 50.000 animales (§ aceptación 10, 12 y 19).
 * Usa una base de datos AISLADA y temporal (se borra al terminar): nunca toca datos reales ni la base de desarrollo.
 * Carga los animales por la misma importación que usa la app (lotes de 5.000 filas) y mide las consultas principales.
 *   pnpm rendimiento            → 50.000 animales
 *   ANIMALES=5000 pnpm rendimiento
 */
import { performance } from 'node:perf_hooks';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, registrar } from '../test/helpers';

const N = Number(process.env.ANIMALES ?? 50_000);
const LOTES = 10;
const e = await crearEntorno();
// LENTAS=1: al final de cada medición muestra las consultas que más tiempo sumaron (incluye la espera por una conexión libre).
const consultas = new Map<string, { n: number; ms: number }>();
if (process.env.LENTAS) {
  const orig = e.db.query.bind(e.db) as (...a: unknown[]) => Promise<unknown>;
  (e.db as unknown as { query: unknown }).query = async (...a: unknown[]) => {
    const t = performance.now(); const r = await orig(...a);
    const k = String(typeof a[0] === 'string' ? a[0] : (a[0] as { text: string }).text).replace(/\s+/g, ' ').slice(0, 110);
    const c = consultas.get(k) ?? { n: 0, ms: 0 }; c.n++; c.ms += performance.now() - t; consultas.set(k, c); return r;
  };
}
const mostrarConsultas = () => {
  if (!process.env.LENTAS) return;
  for (const [k, c] of [...consultas].sort((x, y) => y[1].ms - x[1].ms).slice(0, 5)) console.log(`    ${Math.round(c.ms)} ms en ${c.n}×: ${k}`);
  consultas.clear();
};
const resultados: { prueba: string; ms: number[]; nota?: string }[] = [];
const medir = async <T>(prueba: string, f: () => Promise<T>, veces = 3, nota?: (r: T) => string) => {
  const ms: number[] = []; let r!: T;
  for (let i = 0; i < veces; i++) { const t = performance.now(); r = await f(); ms.push(Math.round(performance.now() - t)); }
  resultados.push({ prueba, ms, nota: nota?.(r) });
  console.log(`${prueba}: ${ms.join(' / ')} ms${nota ? ` · ${nota(r)}` : ''}`);
  mostrarConsultas();
  return r;
};
const ok = (r: { status: number; body: unknown }, esperado = 200) => { if (r.status !== esperado) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body as any; };
const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const csv = (filas: (string | number)[][]) => ({ nombre: 'datos.csv', base64: Buffer.from(filas.map((f) => f.join(';')).join('\r\n'), 'utf8').toString('base64') });

try {
  const dueno = await registrar(e, 'Propietaria rendimiento');
  const finca = await crearFinca(e, dueno, 'REND-1');
  ok(await api(e, 'PATCH', `/cuentas/${dueno.cuentaId}/configuracion`, dueno.token, { ideLongMin: 4, ideLongMax: 6 }));
  const codigos: string[] = [];
  for (let l = 0; l < LOTES; l++) { codigos.push(`R${l}`); ok(await api(e, 'POST', `/fincas/${finca}/lotes`, dueno.token, { codigo: `R${l}`, nombre: `Lote ${l}`, sistema: l < 5 ? 'cria' : 'ceba' }), 201); }
  const hoy = new Date(); const hace90 = new Date(hoy.getTime() - 90 * 86400e3); const hace400 = new Date(hoy.getTime() - 400 * 86400e3);
  console.log(`Cargando ${N} animales por importación…`);
  const tCarga = performance.now(); const tiemposCarga: number[] = [];
  for (let i = 0; i < N; i += 5000) {
    const filas: (string | number)[][] = [['IDE', 'Sexo', 'Origen', 'Fecha de nacimiento', 'Fecha de ingreso', 'Peso de ingreso (kg)', 'Lote']];
    for (let k = i; k < Math.min(N, i + 5000); k++) filas.push([100000 + k, k % 2 ? 'M' : 'H', 'Inventario inicial', ddmm(hace400), ddmm(hace90), 180 + (k % 120), codigos[k % LOTES]!]);
    const t = performance.now();
    const r = ok(await api(e, 'POST', `/fincas/${finca}/importaciones`, dueno.token, { operationId: uuidv7(), tipo: 'animales', archivo: csv(filas) }), 201);
    tiemposCarga.push(Math.round(performance.now() - t));
    if (r.creados !== filas.length - 1) throw new Error(`Importación incompleta: ${JSON.stringify(r)}`);
  }
  for (let i = 0; i < N; i += 5000) {
    const filas: (string | number)[][] = [['IDE', 'Fecha', 'Peso (kg)']];
    for (let k = i; k < Math.min(N, i + 5000); k++) filas.push([100000 + k, ddmm(hoy), 240 + (k % 120)]);
    const t = performance.now();
    ok(await api(e, 'POST', `/fincas/${finca}/importaciones`, dueno.token, { operationId: uuidv7(), tipo: 'pesajes', archivo: csv(filas) }), 201);
    tiemposCarga.push(Math.round(performance.now() - t));
  }
  resultados.push({ prueba: `Importar ${N} animales y ${N} pesajes (archivos de 5.000 filas)`, ms: [Math.round(performance.now() - tCarga)], nota: `por archivo: ${Math.min(...tiemposCarga)}–${Math.max(...tiemposCarga)} ms` });
  console.log(`Carga: ${Math.round((performance.now() - tCarga) / 1000)} s`);
  consultas.clear();

  const g = (ruta: string) => async () => ok(await api(e, 'GET', ruta, dueno.token));
  const largo = (r: unknown) => Array.isArray(r) ? `${r.length} filas` : '';
  await medir('Lista de animales activos', g(`/fincas/${finca}/animales?estado=activo`), 3, largo);
  await medir('Conteo de animales activos', g(`/fincas/${finca}/animales/conteo?estado=activo`), 3, (r: any) => `${r.total} animales`);
  await medir(`Recorrer la lista completa por páginas de 1.000`, async () => {
    let vistos = 0; let cursor: string | null = null; const ides = new Set<string>();
    do {
      const pag: { ide: string }[] = await g(`/fincas/${finca}/animales?estado=activo${cursor ? `&despuesDe=${cursor}` : ''}`)();
      for (const a of pag) ides.add(a.ide);
      vistos += pag.length; cursor = pag.length === 1000 ? pag[pag.length - 1]!.ide : null;
    } while (cursor);
    if (vistos !== N || ides.size !== N) throw new Error(`Paginación: ${vistos} vistos, ${ides.size} distintos, se esperaban ${N}`);
    return vistos;
  }, 1, (r) => `${r} animales sin repetir ni saltar`);
  await medir('Búsqueda de un animal por IDE', g(`/fincas/${finca}/animales?estado=activo&buscar=${100000 + Math.floor(N / 2)}`), 3, largo);
  const lotes = (await medir('Lotes con resumen', g(`/fincas/${finca}/lotes`), 3, largo)) as unknown[];
  await medir('Ficha de un animal', async () => { const l = (await g(`/fincas/${finca}/animales?estado=activo&buscar=${100000 + Math.floor(N / 2)}`)())[0]; return ok(await api(e, 'GET', `/animales/${l.id}`, dueno.token)); });
  await medir('Tablero gerencial', g(`/tablero?fincas=${finca}`));
  await medir('Alertas (evaluación incluida)', g(`/fincas/${finca}/alertas`), 3, largo);
  await medir('Calidad de datos', g(`/fincas/${finca}/calidad`));
  await medir('Rentabilidad', g(`/fincas/${finca}/rentabilidad`));
  await medir('Indicadores reproductivos', g(`/fincas/${finca}/reproduccion/indicadores?desde=${new Date(hoy.getTime() - 365 * 86400e3).toISOString().slice(0, 10)}&hasta=${hoy.toISOString().slice(0, 10)}`));
  await medir('Auditoría (primera página)', g(`/fincas/${finca}/auditoria`));
  await medir('Costo de finca repartido entre todos los animales', async () => ok(await api(e, 'POST', `/fincas/${finca}/costos`, dueno.token, {
    operationId: uuidv7(), fecha: hoy.toISOString().slice(0, 10), categoria: 'mano_obra', clase: 'indirecto', descripcion: 'Nómina del mes', montoCentavos: 5_000_000_00, destino: 'finca', metodoDistribucion: 'animales',
  }), 201), 1, (r: any) => `${r.animalesRepartidos} animales`);
  await medir('Informe de indicadores productivos (Excel)', async () => ok(await api(e, 'POST', '/informes', dueno.token, { tipo: 'indicadores_productivos', fincas: [finca], formato: 'xlsx' }), 201), 1);

  // Sincronización: 50 pesajes de campo en un envío, y el mismo envío repetido 10 veces a la vez
  const animalesLote = (await g(`/fincas/${finca}/animales?estado=activo&buscar=1000`)()).slice(0, 50);
  const operaciones = animalesLote.map((a: { id: string }) => ({ operationId: uuidv7(), tipo: 'pesaje.registrar', fincaId: finca, ocurridoEn: hoy.toISOString(), registradoEn: hoy.toISOString(), payload: { eventoId: uuidv7(), animalId: a.id, kg: 300, metodo: 'manual' } }));
  await medir('Sincronizar 50 pesajes de campo (1 envío)', async () => ok(await api(e, 'POST', '/sync/push', dueno.token, { dispositivo: 'rend', operaciones })), 1);
  const rep = await Promise.all(Array.from({ length: 10 }, () => api(e, 'POST', '/sync/push', dueno.token, { dispositivo: 'rend', operaciones })));
  const pesajesDobles = (await e.admin.query(`SELECT count(*)::int n FROM pesaje WHERE animal_id = ANY($1) GROUP BY animal_id, kg HAVING count(*) > 1 AND kg = 300`, [animalesLote.map((a: { id: string }) => a.id)])).rowCount;
  if (rep.some((r) => r.status !== 200) || pesajesDobles) throw new Error(`Reenvío concurrente duplicó: ${pesajesDobles}`);
  resultados.push({ prueba: 'El mismo envío de 50 pesajes repetido 10 veces a la vez', ms: [], nota: 'ningún pesaje duplicado' });
  // Un mismo costo enviado 10 veces a la vez desde dos dispositivos
  const opCosto = uuidv7();
  const costos = await Promise.all(Array.from({ length: 10 }, () => api(e, 'POST', `/fincas/${finca}/costos`, dueno.token, { operationId: opCosto, fecha: hoy.toISOString().slice(0, 10), categoria: 'otro', clase: 'indirecto', descripcion: 'Concurrente', montoCentavos: 100_00, destino: 'finca', metodoDistribucion: 'ninguno' })));
  const nCostos = (await e.admin.query(`SELECT count(*)::int n FROM costo WHERE operation_id = $1`, [opCosto])).rows[0].n;
  if (nCostos !== 1 || costos.some((r) => r.status >= 500)) throw new Error(`Costo concurrente: ${nCostos} filas, estados ${costos.map((r) => r.status)}`);
  resultados.push({ prueba: 'El mismo costo enviado 10 veces a la vez', ms: [], nota: `1 registro; respuestas ${[...new Set(costos.map((r) => r.status))].join(', ')}` });
  console.log(`\nLotes: ${lotes.length}. Resumen JSON:`);
  console.log(JSON.stringify({ animales: N, resultados }, null, 1));
} finally {
  await e.cerrar();
}
