/**
 * Datos de DEMOSTRACIÓN ricos (ficticios) para mostrar la app: lotes, potreros, animales con pesajes, sanidad,
 * reproducción, costos, ingresos, inventario, tareas y alertas. Se ejecuta contra una API de desarrollo después de `pnpm seed`.
 *   API_URL=http://localhost:3001 pnpm tsx scripts/poblar-demo.ts
 * Nunca en producción: los datos son inventados.
 */
import { uuidv7 } from '@ganadera/domain';
const base = `${process.env.API_URL ?? 'http://localhost:3000'}/api/v1`;
let token = '';
const pedir = async (metodo: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method: metodo, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) console.warn(`  ✗ ${metodo} ${url}: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
};
const get = (u: string) => pedir('GET', u);
const post = (u: string, b: unknown) => pedir('POST', u, b);
const hoy = new Date();
const dia = (dias: number) => new Date(hoy.getTime() - dias * 86400e3).toISOString().slice(0, 10);
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const csv = (filas: (string | number)[][]) => ({ nombre: 'datos.csv', base64: Buffer.from(filas.map((f) => f.join(';')).join('\r\n'), 'utf8').toString('base64') });
const rnd = (() => { let s = 42; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

token = (await post('/auth/login', { email: 'demo@ganadera.local', contrasena: 'demo-demo-123' })).accessToken;
const me = await get('/me');
const fincas = me.fincas as { id: string; nombre: string }[];

const planes = [
  { finca: fincas.find((f) => f.nombre.startsWith('La Esperanza'))!, prefijo: 1, animales: 64, lotes: [['VC1', 'Vacas de cría 1', 'cria'], ['VC2', 'Vacas de cría 2', 'cria'], ['NOV', 'Novillas de reemplazo', 'cria'], ['TOR', 'Toros', 'cria']],
    potreros: [['P1', 'La Ceiba', 18, 'Angleton'], ['P2', 'El Mango', 22, 'Brachiaria decumbens'], ['P3', 'La Represa', 15, 'Colosoana'], ['P4', 'El Bajo', 25, 'Guinea Mombasa']] },
  { finca: fincas.find((f) => f.nombre.startsWith('El Recreo'))!, prefijo: 2, animales: 42, lotes: [['CB1', 'Ceba novillos 1', 'ceba'], ['CB2', 'Ceba novillos 2', 'ceba']],
    potreros: [['R1', 'Alto', 20, 'Brachiaria brizantha'], ['R2', 'Medio', 20, 'Brachiaria brizantha'], ['R3', 'Rotación 3', 12, 'Pasto estrella']] },
] as const;
const razas = ['Brahman', 'Cebú comercial', 'Gyr', 'Romosinuano', 'Blanco Orejinegro (BON)'];

for (const p of planes) {
  const f = p.finca.id;
  console.log(`· ${p.finca.nombre}`);
  for (const [codigo, nombre, area, pasto] of p.potreros) await post(`/fincas/${f}/potreros`, { codigo, nombre, areaHa: area, tipoPasto: pasto, metodoCapacidad: 'ugg_ha', capacidadValor: 1.5, diasOcupacion: 7, diasDescanso: 35 });
  for (const [codigo, nombre, sistema] of p.lotes) await post(`/fincas/${f}/lotes`, { codigo, nombre, sistema });
  // Animales por la importación (con peso de ingreso y lote)
  const filas: (string | number)[][] = [['IDE', 'IDV', 'Nombre', 'Sexo', 'Fecha de nacimiento', 'Raza', 'Origen', 'Fecha de ingreso', 'Peso de ingreso (kg)', 'Lote']];
  const ceba = p.lotes[0]![2] === 'ceba';
  for (let i = 0; i < p.animales; i++) {
    const lote = p.lotes[ceba ? i % 2 : i < 24 ? 0 : i < 44 ? 1 : i < 60 ? 2 : 3]!;
    const sexo = ceba || lote[0] === 'TOR' ? 'M' : 'H';
    const edadDias = ceba ? 540 + Math.round(rnd() * 200) : lote[0] === 'NOV' ? 600 + Math.round(rnd() * 150) : 1400 + Math.round(rnd() * 1500);
    const peso = ceba ? 300 + Math.round(rnd() * 60) : lote[0] === 'NOV' ? 260 + Math.round(rnd() * 50) : lote[0] === 'TOR' ? 620 + Math.round(rnd() * 80) : 400 + Math.round(rnd() * 80);
    const nombres = ['Lucero', 'Paloma', 'Canela', 'Estrella', 'Mariposa', 'Gitana', 'Princesa', 'Morena', 'Azucena', 'Clavellina'];
    filas.push([`${p.prefijo}${String(101 + i).padStart(3, '0')}`, `Chapeta ${['amarilla', 'blanca', 'naranja'][i % 3]} ${101 + i}`, sexo === 'H' && i % 3 === 0 ? nombres[i % nombres.length]! : '',
      sexo, ddmm(dia(edadDias)), razas[i % razas.length]!, 'Inventario inicial', ddmm(dia(150)), peso, lote[0]]);
  }
  await post(`/fincas/${f}/importaciones`, { operationId: uuidv7(), tipo: 'animales', archivo: csv(filas) });
  // Pesajes cada 30 días
  for (const atras of [120, 90, 60, 30, 3]) {
    const pf: (string | number)[][] = [['IDE', 'Fecha', 'Peso (kg)', 'Método']];
    for (let i = 1; i < filas.length; i++) {
      const inicial = Number(filas[i]![8]); const gdp = ceba ? 0.55 + rnd() * 0.35 : 0.15 + rnd() * 0.2;
      pf.push([filas[i]![0]!, ddmm(dia(atras)), Math.round((inicial + gdp * (150 - atras)) * 10) / 10, 'Báscula']);
    }
    await post(`/fincas/${f}/importaciones`, { operationId: uuidv7(), tipo: 'pesajes', archivo: csv(pf) });
  }
  const lotes = await get(`/fincas/${f}/lotes`) as { id: string; codigo: string }[];
  const animales = await get(`/fincas/${f}/animales`) as { id: string; ide: string; sexo: string }[];
  // Sanidad: vacunación aftosa y desparasitación por lote
  for (const l of lotes) {
    await post(`/fincas/${f}/sanidad`, { operationId: uuidv7(), tipo: 'vacuna', alcance: 'lote', loteId: l.id, ocurridoEn: `${dia(45)}T14:00:00Z`, responsable: 'Jorge (vaquero)', profesional: 'Dra. Martínez (MV)', observaciones: 'Ciclo de vacunación aftosa', medicamentos: [{ nombreComercial: 'Aftosan', principioActivo: 'Virus inactivado de aftosa', dosis: '2 ml', via: 'intramuscular' }] });
    await post(`/fincas/${f}/sanidad`, { operationId: uuidv7(), tipo: 'desparasitacion', alcance: 'lote', loteId: l.id, ocurridoEn: `${dia(20)}T13:00:00Z`, responsable: 'Jorge (vaquero)', medicamentos: [{ nombreComercial: 'Ivermectina 1 %', principioActivo: 'Ivermectina', dosis: '1 ml por 50 kg', via: 'subcutanea', retiroCarneDias: 35 }] });
  }
  if (!ceba) {
    // Enfermedad en una vaca (genera alerta) y reproducción en hembras de cría
    await post(`/fincas/${f}/sanidad`, { operationId: uuidv7(), tipo: 'enfermedad', alcance: 'individual', animalIds: [animales[5]!.id], ocurridoEn: `${dia(2)}T15:00:00Z`, diagnostico: 'Mastitis clínica cuarto posterior derecho', profesional: 'Dra. Martínez (MV)', fechaFinTratamiento: dia(-3) });
    const hembras = animales.filter((a) => a.sexo === 'H').slice(0, 30);
    const toro = animales.find((a) => a.sexo === 'M')!;
    for (const [i, h] of hembras.entries()) {
      await post(`/animales/${h.id}/reproduccion`, { operationId: uuidv7(), tipo: 'servicio', ocurridoEn: `${dia(i < 20 ? 200 - i * 3 : 50)}T12:00:00Z`, metodo: i % 2 ? 'inseminacion' : 'monta_natural', ...(i % 2 ? {} : { toroId: toro.id }), tecnico: 'Carlos (inseminador)' });
      if (i < 20) await post(`/animales/${h.id}/reproduccion`, { operationId: uuidv7(), tipo: 'diagnostico', ocurridoEn: `${dia(150 - i * 3)}T12:00:00Z`, resultado: i % 5 === 4 ? 'vacia' : 'prenada', metodoDiagnostico: 'palpacion', tecnico: 'Dra. Martínez (MV)' });
    }
  }
  // Inventario
  const items = [{ tipo: 'insumo', nombre: 'Sal mineralizada 8 %', unidad: 'kg', stockMinimo: 200, compra: [500, 1_250_000_00 / 100] }, { tipo: 'insumo', nombre: 'Melaza', unidad: 'kg', stockMinimo: 300, compra: [250, 450_000] }, { tipo: 'insumo', nombre: 'Alambre de púas (rollo)', unidad: 'unidad', stockMinimo: 2, compra: [4, 380_000] }];
  for (const it of items) {
    const r = await post(`/fincas/${f}/inventario`, { tipo: it.tipo, nombre: it.nombre, unidad: it.unidad, stockMinimo: it.stockMinimo });
    if (r?.id) {
      await post(`/inventario/${r.id}/entradas`, { operationId: uuidv7(), tipo: 'compra', cantidad: it.compra[0], costoTotalCentavos: it.compra[1]! * 100, proveedor: 'Agropecuaria El Campo', documento: `FV-${Math.round(rnd() * 9000 + 1000)}`, fecha: dia(40) });
      await post(`/inventario/${r.id}/salidas`, { operationId: uuidv7(), cantidad: Math.round(it.compra[0]! * 0.7), fecha: dia(5), motivo: 'Consumo del mes' });
    }
  }
  // Costos e ingresos del último trimestre
  for (const m of [80, 50, 20]) {
    await post(`/fincas/${f}/costos`, { operationId: uuidv7(), fecha: dia(m), categoria: 'mano_obra', clase: 'indirecto', descripcion: 'Nómina vaqueros', montoCentavos: 4_200_000_00, destino: 'finca', metodoDistribucion: 'animales' });
    await post(`/fincas/${f}/costos`, { operationId: uuidv7(), fecha: dia(m - 5), categoria: 'servicios', clase: 'indirecto', descripcion: 'Energía y agua', montoCentavos: 380_000_00, destino: 'finca', metodoDistribucion: 'ninguno' });
  }
  await post(`/fincas/${f}/costos`, { operationId: uuidv7(), fecha: dia(30), categoria: 'mantenimiento', clase: 'directo', descripcion: 'Arreglo de cercas', montoCentavos: 1_150_000_00, destino: 'potrero', potreroId: (await get(`/fincas/${f}/potreros`))[0].id, metodoDistribucion: 'ninguno' });
  await post(`/fincas/${f}/costos`, { operationId: uuidv7(), fecha: dia(25), categoria: 'suplemento', clase: 'directo', descripcion: 'Suplemento proteico', montoCentavos: 2_300_000_00, destino: 'lote', loteId: lotes[0]!.id, metodoDistribucion: 'animales' });
  if (!ceba) for (const m of [75, 45, 15]) await post(`/fincas/${f}/ingresos`, { operationId: uuidv7(), fecha: dia(m), concepto: 'leche', descripcion: 'Venta de leche a la cooperativa', montoCentavos: 3_600_000_00, cantidad: 2400, unidad: 'l' });
  await post(`/fincas/${f}/ingresos`, { operationId: uuidv7(), fecha: dia(35), concepto: 'arrendamiento', descripcion: 'Arriendo de potrero a vecino', montoCentavos: 900_000_00 });
  await post(`/fincas/${f}/precios-mercado`, { fecha: dia(7), precioKgCentavos: 9_200_00, fuente: 'Subasta regional (ficticio)' });
  // Tareas
  for (const [titulo, dias] of [['Revisar bebederos del potrero La Ceiba', 0], ['Pesar el lote completo', 3], ['Reparar la manga de vacunación', 7]] as const) {
    await post(`/fincas/${f}/tareas`, { operationId: uuidv7(), titulo, responsableId: me.usuario.id, fechaLimite: dia(-dias), prioridad: 'importante' });
  }
  await post(`/fincas/${f}/alertas/evaluar`, {});
}
console.log('Listo: datos de demostración cargados.');
