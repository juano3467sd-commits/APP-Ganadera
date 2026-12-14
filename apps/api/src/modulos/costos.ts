/**
 * Costos y participación de propietarios (§14). Todo es información financiera: `finanzas` (solo dirección).
 * - Un costo se registra una vez, con destino y clase; si se reparte, el reparto por animal queda congelado al registrar.
 * - No se edita: se anula con motivo. Repetir el registro con el mismo identificador no lo duplica.
 * - Los consumos de alimentación y sanidad ya tienen su costo (inventario o referencia) y entran al resumen sin duplicarse.
 */
import { z } from 'zod';
import {
  CATEGORIAS_COSTO, diaLocal, repartirCentavos, saldosParticipantes, sumarDias, uuidv7, validarParticipacion,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca } from './animales-servicio';
import { animalesDeLote, loteEnFinca, potreroEnFinca, ultimosPesos, zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const SISTEMA = z.enum(['cria', 'levante', 'ceba', 'mixto', 'otro']);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);

const CostoEntrada = z.object({
  operationId: uuid, fecha, categoria: z.enum(CATEGORIAS_COSTO), clase: z.enum(['directo', 'indirecto']),
  descripcion: z.string().trim().min(2).max(300), montoCentavos: z.number().int().positive().max(1e13),
  proveedor: z.string().trim().max(120).nullish(), documento: z.string().trim().max(60).nullish(),
  destino: z.enum(['animal', 'lote', 'potrero', 'finca', 'sistema', 'actividad', 'empresa']),
  animalId: uuid.nullish(), loteId: uuid.nullish(), potreroId: uuid.nullish(), sistema: SISTEMA.nullish(), actividad: z.string().trim().min(2).max(120).nullish(),
  metodoDistribucion: z.enum(['ninguno', 'animales', 'peso', 'manual']).default('ninguno'),
  repartoLotes: z.array(z.object({ loteId: uuid, porcentaje: z.number().positive().max(100) })).max(100).nullish(),
  pagadoPorId: uuid.nullish(),
});
type DatosCosto = z.infer<typeof CostoEntrada>;
const CostoSalida = z.object({
  id: z.string(), fecha: z.string(), categoria: z.string(), clase: z.string(), descripcion: z.string(), montoCentavos: z.number(), proveedor: z.string().nullable(),
  documento: z.string().nullable(), destino: z.string(), destinoTexto: z.string(), metodoDistribucion: z.string(), animalesRepartidos: z.number(),
  pagadoPor: z.string().nullable(), estado: z.string(), anulacionMotivo: z.string().nullable(), autor: z.string(), registradoEn: z.string(),
});

/** Participación vigente de la finca a una fecha (la última definida con vigencia hasta ese día). */
export async function participacionVigente(db: Consultor, fincaId: string, hasta: string) {
  const c = (await db.query(
    `SELECT * FROM participacion_conjunto WHERE finca_id = $1 AND vigente_desde <= $2 ORDER BY vigente_desde DESC, creado_en DESC LIMIT 1`, [fincaId, hasta])).rows[0];
  if (!c) return null;
  const ps = (await db.query('SELECT * FROM participacion_propietario WHERE conjunto_id = $1 ORDER BY porcentaje DESC, nombre', [c.id])).rows;
  return { id: c.id as string, metodo: c.metodo as string, vigenteDesde: dia(c.vigente_desde)!, participantes: ps.map((p) => ({ id: p.id as string, nombre: p.nombre as string, porcentaje: Number(p.porcentaje), montoCentavos: n(p.monto_centavos) })) };
}

/** Animales que reciben el reparto, con el lote al que pertenecen al registrar. */
async function animalesDestino(tx: Tx, ctx: ContextoFinca, d: DatosCosto): Promise<{ id: string; loteId: string | null }[]> {
  if (d.destino === 'lote') return (await animalesDeLote(tx, d.loteId!)).map((id) => ({ id, loteId: d.loteId! }));
  const { rows } = await tx.query(
    `SELECT a.id, pl.lote_id FROM animal a
       LEFT JOIN pertenencia_lote pl ON pl.animal_id = a.id AND pl.hasta IS NULL
       LEFT JOIN lote l ON l.id = pl.lote_id
      WHERE a.finca_id = $1 AND a.estado = 'activo' AND ($2::text IS NULL OR l.sistema = $2) ORDER BY a.id`,
    [ctx.fincaId, d.destino === 'sistema' ? d.sistema : null]);
  return rows.map((r) => ({ id: r.id, loteId: r.lote_id }));
}

async function registrarCosto(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosCosto) {
  exigirEscritura(ctx, 'finanzas');
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (d.fecha > hoy) throw invalido('fecha_futura', 'La fecha del costo no puede estar en el futuro.');
  const advertencias: string[] = [];
  // Destino
  let destinoTexto = '';
  if (d.destino === 'animal') {
    if (!d.animalId) throw invalido('destino_incompleto', 'Elija el animal.');
    const a = await animalDeFinca(tx, d.animalId);
    if (a.finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado en esta finca.');
    destinoTexto = a.ide ?? a.idv ?? 'animal';
    if (d.metodoDistribucion !== 'ninguno') throw invalido('metodo_invalido', 'Un costo de un animal no se reparte.');
  }
  if (d.destino === 'lote') {
    if (!d.loteId) throw invalido('destino_incompleto', 'Elija el lote.');
    const l = await loteEnFinca(tx, d.loteId);
    if (l.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
    destinoTexto = l.codigo;
    if (d.metodoDistribucion === 'manual') throw invalido('metodo_invalido', 'El reparto manual por lotes se usa para costos de la finca, el sistema o la empresa.');
  }
  if (d.destino === 'potrero') {
    if (!d.potreroId) throw invalido('destino_incompleto', 'Elija el potrero.');
    const p = await potreroEnFinca(tx, d.potreroId);
    if (p.finca_id !== ctx.fincaId) throw noEncontrado('Potrero no encontrado.');
    destinoTexto = p.codigo;
  }
  if (d.destino === 'sistema' && !d.sistema) throw invalido('destino_incompleto', 'Elija el sistema productivo.');
  if (d.destino === 'actividad' && !d.actividad) throw invalido('destino_incompleto', 'Indique la actividad.');
  if ((d.destino === 'potrero' || d.destino === 'actividad') && d.metodoDistribucion !== 'ninguno') throw invalido('metodo_invalido', 'Los costos de potreros y actividades quedan en su destino y no se reparten entre animales.');
  if (d.metodoDistribucion !== 'manual' && d.repartoLotes?.length) throw invalido('metodo_invalido', 'El reparto por lotes solo aplica con el método manual.');
  // Responsable de pago: un participante de la participación vigente a la fecha.
  if (d.pagadoPorId) {
    const part = await participacionVigente(tx, ctx.fincaId, d.fecha);
    if (!part?.participantes.some((p) => p.id === d.pagadoPorId)) throw invalido('pagador_invalido', 'Quien pagó debe ser un participante vigente de la finca en esa fecha.');
  }
  // Reparto
  const id = uuidv7();
  let reparto: { animalId: string; loteId: string | null; centavos: number }[] = [];
  if (d.destino === 'animal') reparto = [{ animalId: d.animalId!, loteId: null, centavos: d.montoCentavos }];
  else if (d.metodoDistribucion === 'animales' || d.metodoDistribucion === 'peso') {
    const as = await animalesDestino(tx, ctx, d);
    if (!as.length) throw invalido('sin_animales', 'No hay animales activos en el destino para repartir el costo.');
    let pesos = as.map((a) => ({ id: a.id, peso: 1 }));
    if (d.metodoDistribucion === 'peso') {
      const kg = await ultimosPesos(tx, as.map((a) => a.id));
      const sin = as.filter((a) => !kg.has(a.id)).length;
      // No se inventan pesos (§1.1-10): sin el peso de todos, el reparto por peso no es posible.
      if (sin) throw invalido('pesos_incompletos', `${sin} de ${as.length} animales no tienen pesaje. Repártalo por número de animales o registre los pesos.`);
      pesos = as.map((a) => ({ id: a.id, peso: kg.get(a.id)! }));
    }
    const partes = new Map(repartirCentavos(d.montoCentavos, pesos).map((p) => [p.id, p.centavos]));
    reparto = as.map((a) => ({ animalId: a.id, loteId: a.loteId, centavos: partes.get(a.id) ?? 0 }));
  } else if (d.metodoDistribucion === 'manual') {
    const rl = d.repartoLotes ?? [];
    if (!rl.length) throw invalido('reparto_incompleto', 'Indique el porcentaje de cada lote.');
    if (new Set(rl.map((x) => x.loteId)).size !== rl.length) throw invalido('reparto_invalido', 'Cada lote aparece una sola vez.');
    const suma = Math.round(rl.reduce((s, x) => s + x.porcentaje, 0) * 10000) / 10000;
    if (suma !== 100) throw invalido('reparto_invalido', `Los porcentajes deben sumar 100 % (suman ${suma} %).`);
    const porLote = repartirCentavos(d.montoCentavos, rl.map((x) => ({ id: x.loteId, peso: x.porcentaje })));
    for (const x of rl) {
      const l = await loteEnFinca(tx, x.loteId);
      if (l.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
      const ids = await animalesDeLote(tx, l.id);
      if (!ids.length) throw invalido('lote_vacio', `El lote ${l.codigo} no tiene animales.`);
      const monto = porLote.find((p) => p.id === x.loteId)!.centavos;
      for (const p of repartirCentavos(monto, ids.map((a) => ({ id: a, peso: 1 })))) reparto.push({ animalId: p.id, loteId: l.id, centavos: p.centavos });
    }
  }
  if (new Set(reparto.map((r) => r.animalId)).size !== reparto.length) throw invalido('reparto_invalido', 'Un animal quedó en dos lotes del reparto.');
  await tx.query(
    `INSERT INTO costo (id, cuenta_id, finca_id, fecha, categoria, clase, descripcion, monto_centavos, proveedor, documento, destino, animal_id, lote_id, potrero_id,
       sistema, actividad, metodo_distribucion, pagado_por_id, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
    [id, ctx.cuentaId, ctx.fincaId, d.fecha, d.categoria, d.clase, d.descripcion, d.montoCentavos, d.proveedor ?? null, d.documento ?? null, d.destino,
      d.destino === 'animal' ? d.animalId : null, d.destino === 'lote' ? d.loteId : null, d.destino === 'potrero' ? d.potreroId : null,
      d.destino === 'sistema' ? d.sistema : null, d.destino === 'actividad' ? d.actividad : null, d.metodoDistribucion, d.pagadoPorId ?? null, usuarioId, d.operationId]);
  // Una sola inserción para todo el reparto: con 50.000 animales, insertar fila por fila tardaba varios segundos.
  if (reparto.length) await tx.query(
    'INSERT INTO costo_distribucion (costo_id, animal_id, lote_id, monto_centavos) SELECT $1, x.a, x.l, x.c FROM unnest($2::uuid[], $3::uuid[], $4::bigint[]) AS x(a, l, c)',
    [id, reparto.map((r) => r.animalId), reparto.map((r) => r.loteId), reparto.map((r) => r.centavos)]);
  for (const x of d.metodoDistribucion === 'manual' ? d.repartoLotes ?? [] : []) await tx.query('INSERT INTO costo_reparto_lote (costo_id, lote_id, porcentaje) VALUES ($1,$2,$3)', [id, x.loteId, x.porcentaje]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'costos', accion: 'registrar_costo', entidad: 'costo', entidadId: id, nuevos: { ...d, destinoTexto, animalesRepartidos: reparto.length }, operationId: d.operationId });
  return { id, animalesRepartidos: d.destino === 'animal' ? 0 : reparto.length, advertencias };
}

/** Resumen de costos del período: registrados a mano + consumos de alimentación y sanidad (sin duplicar). */
export async function resumenCostos(db: Consultor, ctx: ContextoFinca, desde: string, hasta: string) {
  const f = ctx.fincaId;
  const manual = (await db.query(`SELECT categoria, clase, destino, lote_id, metodo_distribucion, monto_centavos, pagado_por_id, id FROM costo WHERE finca_id = $1 AND estado = 'vigente' AND fecha BETWEEN $2 AND $3`, [f, desde, hasta])).rows;
  const alim = (await db.query(`SELECT r.lote_id, sum(r.costo_centavos)::bigint AS c, count(*) FILTER (WHERE r.costo_centavos IS NULL)::int AS sin FROM registro_alimentacion r WHERE r.finca_id = $1 AND r.estado = 'vigente' AND r.dia BETWEEN $2 AND $3 GROUP BY r.lote_id`, [f, desde, hasta])).rows;
  const san = (await db.query(
    `SELECT r.lote_id, r.tipo, sum(m.costo_centavos)::bigint AS c FROM registro_medicamento m JOIN registro_sanitario r ON r.id = m.registro_id
      WHERE r.finca_id = $1 AND r.estado = 'vigente' AND r.dia_aplicacion BETWEEN $2 AND $3 AND m.costo_centavos IS NOT NULL GROUP BY r.lote_id, r.tipo`, [f, desde, hasta])).rows;
  const porCategoria = new Map<string, number>();
  const sumar = (k: string, v: number) => porCategoria.set(k, (porCategoria.get(k) ?? 0) + v);
  let directo = 0, indirecto = 0;
  for (const c of manual) { const v = Number(c.monto_centavos); sumar(c.categoria, v); if (c.clase === 'directo') directo += v; else indirecto += v; }
  const alimentacion = alim.reduce((s, r) => s + Number(r.c ?? 0), 0);
  const sanidad = san.reduce((s, r) => s + Number(r.c ?? 0), 0);
  if (alimentacion) sumar('alimento', alimentacion);
  for (const r of san) sumar(r.tipo === 'vacuna' ? 'vacuna' : 'medicamento', Number(r.c));
  directo += alimentacion + sanidad; // los consumos se registran por animal o lote: son directos
  const manualTotal = manual.reduce((s, c) => s + Number(c.monto_centavos), 0);
  // Por lote: costos del lote + reparto a sus animales + consumos de alimentación y sanidad del lote.
  const porLote = new Map<string, number>();
  const sumarLote = (id: string | null, v: number) => { if (id) porLote.set(id, (porLote.get(id) ?? 0) + v); };
  for (const c of manual) if (c.destino === 'lote' && c.metodo_distribucion === 'ninguno') sumarLote(c.lote_id, Number(c.monto_centavos));
  const ids = manual.map((c) => c.id);
  for (const r of (await db.query('SELECT lote_id, sum(monto_centavos)::bigint AS c FROM costo_distribucion WHERE costo_id = ANY($1::uuid[]) GROUP BY lote_id', [ids])).rows) sumarLote(r.lote_id, Number(r.c));
  for (const r of alim) sumarLote(r.lote_id, Number(r.c ?? 0));
  for (const r of san) sumarLote(r.lote_id, Number(r.c));
  const lotes = new Map((await db.query('SELECT id, codigo, nombre FROM lote WHERE id = ANY($1::uuid[])', [[...porLote.keys()]])).rows.map((l) => [l.id, l]));
  const sinRepartir = manual.filter((c) => c.metodo_distribucion === 'ninguno' && c.destino !== 'animal' && c.destino !== 'lote').reduce((s, c) => s + Number(c.monto_centavos), 0);
  const limitaciones: string[] = [];
  const sinCosto = alim.reduce((s, r) => s + r.sin, 0);
  if (sinCosto) limitaciones.push(`${sinCosto} registros de alimentación no tienen costo (alimento sin costo de referencia ni inventario).`);
  // Propietarios: parte de los gastos registrados a mano frente a lo que pagó cada uno.
  const part = await participacionVigente(db, f, hasta);
  const pagado = new Map<string, number>();
  for (const c of manual) if (c.pagado_por_id) pagado.set(c.pagado_por_id, (pagado.get(c.pagado_por_id) ?? 0) + Number(c.monto_centavos));
  const propietarios = part ? saldosParticipantes(manualTotal, part.participantes, pagado).map((s) => ({ ...s, nombre: part.participantes.find((p) => p.id === s.id)!.nombre })) : null;
  if (!part) limitaciones.push('No hay participación de propietarios definida: no se calcula la parte de cada uno.');
  // Compras de animales: inversión del período, se muestran aparte y no se suman a los costos (D-079).
  const compras = Number((await db.query(
    `SELECT COALESCE(sum(total_animales_centavos + transporte_centavos + otros_gastos_centavos), 0)::bigint AS c FROM compra_animales WHERE finca_id = $1 AND estado = 'vigente' AND fecha BETWEEN $2 AND $3`, [f, desde, hasta])).rows[0].c);
  return {
    comprasAnimalesCentavos: compras,
    desde, hasta, totalCentavos: manualTotal + alimentacion + sanidad, manualCentavos: manualTotal, alimentacionCentavos: alimentacion, sanidadCentavos: sanidad,
    directoCentavos: directo, indirectoCentavos: indirecto, sinRepartirCentavos: sinRepartir,
    porCategoria: [...porCategoria].map(([categoria, centavos]) => ({ categoria, centavos })).sort((a, b) => b.centavos - a.centavos),
    porLote: [...porLote].map(([id, centavos]) => ({ loteId: id, codigo: lotes.get(id)?.codigo ?? '—', nombre: lotes.get(id)?.nombre ?? '', centavos })).sort((a, b) => b.centavos - a.centavos),
    propietarios, limitaciones,
  };
}

/** Costo acumulado de un animal: su parte de los costos repartidos, alimentación, sanidad y, aparte, su adquisición (compra). */
export async function costosDeAnimal(db: Consultor, animalId: string) {
  const costos = (await db.query(
    `SELECT c.fecha, c.descripcion, c.categoria, d.monto_centavos FROM costo_distribucion d JOIN costo c ON c.id = d.costo_id WHERE d.animal_id = $1 AND c.estado = 'vigente'`, [animalId])).rows
    .map((r) => ({ origen: 'costo', fecha: dia(r.fecha)!, descripcion: r.descripcion, centavos: Number(r.monto_centavos) }));
  const alim = (await db.query(
    `SELECT r.dia, al.nombre, ra.cantidad, r.unidad, ra.costo_centavos FROM registro_alimentacion_animal ra JOIN registro_alimentacion r ON r.id = ra.registro_id JOIN alimento al ON al.id = r.alimento_id
      WHERE ra.animal_id = $1 AND r.estado = 'vigente' AND ra.costo_centavos IS NOT NULL`, [animalId])).rows
    .map((r) => ({ origen: 'alimentacion', fecha: dia(r.dia)!, descripcion: `${r.nombre} (${Number(r.cantidad)} ${r.unidad})`, centavos: Number(r.costo_centavos) }));
  // Sanidad: el costo de cada medicamento se reparte por partes iguales entre los animales del registro.
  const sanRows = (await db.query(
    `SELECT r.id, r.dia_aplicacion, m.nombre_comercial, m.costo_centavos, (SELECT array_agg(x.animal_id ORDER BY x.animal_id) FROM registro_animal x WHERE x.registro_id = r.id) AS animales
       FROM registro_medicamento m JOIN registro_sanitario r ON r.id = m.registro_id JOIN registro_animal ra ON ra.registro_id = r.id AND ra.animal_id = $1
      WHERE r.estado = 'vigente' AND m.costo_centavos IS NOT NULL`, [animalId])).rows;
  const san = sanRows.map((r) => {
    const partes = repartirCentavos(Number(r.costo_centavos), (r.animales as string[]).map((id) => ({ id, peso: 1 })));
    return { origen: 'sanidad', fecha: dia(r.dia_aplicacion)!, descripcion: r.nombre_comercial, centavos: partes.find((p) => p.id === animalId)?.centavos ?? 0 };
  });
  const detalle = [...costos, ...alim, ...san].sort((x, y) => (x.fecha < y.fecha ? 1 : -1));
  const k = (await db.query(
    `SELECT c.id, c.fecha, t.nombre, d.precio_centavos, d.gastos_centavos FROM compra_animal_detalle d JOIN compra_animales c ON c.id = d.compra_id JOIN tercero t ON t.id = c.tercero_id
      WHERE d.animal_id = $1 AND c.estado = 'vigente'`, [animalId])).rows[0];
  const adquisicion = k ? { compraId: k.id, fecha: dia(k.fecha)!, vendedor: k.nombre, precioCentavos: Number(k.precio_centavos), gastosCentavos: Number(k.gastos_centavos), totalCentavos: Number(k.precio_centavos) + Number(k.gastos_centavos) } : null;
  return { adquisicion, totalCentavos: detalle.reduce((s, x) => s + x.centavos, 0), detalle };
}

export function rutasCostos(app: App, { db }: Contexto) {
  app.get('/fincas/:id/participacion', {
    schema: {
      tags: ['costos'], params: z.object({ id: uuid }),
      response: { 200: z.object({ vigente: z.object({ id: z.string(), metodo: z.string(), vigenteDesde: z.string(), participantes: z.array(z.object({ id: z.string(), nombre: z.string(), porcentaje: z.number(), montoCentavos: z.number().nullable() })) }).nullable(), historial: z.array(z.object({ id: z.string(), vigenteDesde: z.string(), metodo: z.string(), motivo: z.string().nullable(), autor: z.string(), participantes: z.string() })) }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hist = (await db.query(
      `SELECT c.*, u.nombre AS autor, (SELECT string_agg(p.nombre || ' ' || round(p.porcentaje, 2) || ' %', ', ' ORDER BY p.porcentaje DESC) FROM participacion_propietario p WHERE p.conjunto_id = c.id) AS participantes
         FROM participacion_conjunto c JOIN usuario u ON u.id = c.autor_id WHERE c.finca_id = $1 ORDER BY c.vigente_desde DESC, c.creado_en DESC`, [ctx.fincaId])).rows;
    return { vigente: await participacionVigente(db, ctx.fincaId, hoy), historial: hist.map((h) => ({ id: h.id, vigenteDesde: dia(h.vigente_desde)!, metodo: h.metodo, motivo: h.motivo, autor: h.autor, participantes: h.participantes ?? '' })) };
  });

  app.post('/fincas/:id/participacion', {
    schema: {
      tags: ['costos'], params: z.object({ id: uuid }),
      body: z.object({ vigenteDesde: fecha, motivo: z.string().trim().max(500).nullish(), participantes: z.array(z.object({ nombre: z.string().trim().min(1).max(120), usuarioId: uuid.nullish(), porcentaje: z.number().positive().max(100).nullish(), montoCentavos: z.number().int().positive().max(1e14).nullish() })).min(1).max(20) }),
      response: { 201: z.object({ id: z.string(), porcentajes: z.array(z.number()) }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const v = validarParticipacion(b.participantes);
    if ('error' in v) throw invalido('participacion_invalida', v.error);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'finanzas');
      const id = uuidv7();
      const metodo = b.participantes[0]!.montoCentavos != null ? 'monto' : 'porcentaje';
      await tx.query('INSERT INTO participacion_conjunto (id, cuenta_id, finca_id, metodo, vigente_desde, motivo, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, ctx.cuentaId, ctx.fincaId, metodo, b.vigenteDesde, b.motivo ?? null, usuarioId]);
      for (const [i, p] of b.participantes.entries()) {
        await tx.query('INSERT INTO participacion_propietario (id, conjunto_id, nombre, usuario_id, porcentaje, monto_centavos) VALUES ($1,$2,$3,$4,$5,$6)', [uuidv7(), id, p.nombre, p.usuarioId ?? null, v.porcentajes[i], p.montoCentavos ?? null]);
      }
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'costos', accion: 'definir_participacion', entidad: 'participacion_conjunto', entidadId: id, nuevos: { ...b, porcentajes: v.porcentajes }, motivo: b.motivo ?? null });
      return { id, porcentajes: v.porcentajes };
    });
    return reply.status(201).send(r);
  });

  app.post('/fincas/:id/costos', {
    schema: { tags: ['costos'], params: z.object({ id: uuid }), body: CostoEntrada, response: { 201: z.object({ id: z.string(), animalesRepartidos: z.number(), advertencias: z.array(z.string()), repetida: z.boolean() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const previo = async () => (await db.query('SELECT id, autor_id FROM costo WHERE operation_id = $1', [req.body.operationId])).rows[0];
    const repetida = async (p: Record<string, any>) => {
      if (p.autor_id !== usuarioId) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
      const k = (await db.query('SELECT count(*)::int AS n FROM costo_distribucion d JOIN costo c ON c.id = d.costo_id WHERE c.id = $1 AND c.destino <> $2', [p.id, 'animal'])).rows[0].n;
      return reply.status(201).send({ id: p.id, animalesRepartidos: k, advertencias: [], repetida: true });
    };
    const ya = await previo();
    if (ya) return repetida(ya);
    try {
      const r = await enTransaccion(db, async (tx) => registrarCosto(tx, await contextoFinca(tx, usuarioId, req.params.id), usuarioId, req.body));
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      const p = (e as { code?: string }).code === '23505' ? await previo() : null;
      if (p) return repetida(p);
      throw e;
    }
  });

  app.get('/fincas/:id/costos', {
    schema: { tags: ['costos'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }), response: { 200: z.array(CostoSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? sumarDias(hasta, -89);
    const { rows } = await db.query(
      `SELECT c.*, u.nombre AS autor, pp.nombre AS pagador, a.ide, l.codigo AS lote, po.codigo AS potrero,
              (SELECT count(*)::int FROM costo_distribucion d WHERE d.costo_id = c.id) AS repartidos
         FROM costo c JOIN usuario u ON u.id = c.autor_id LEFT JOIN participacion_propietario pp ON pp.id = c.pagado_por_id
         LEFT JOIN animal a ON a.id = c.animal_id LEFT JOIN lote l ON l.id = c.lote_id LEFT JOIN potrero po ON po.id = c.potrero_id
        WHERE c.finca_id = $1 AND c.fecha BETWEEN $2 AND $3 ORDER BY c.fecha DESC, c.registrado_en DESC LIMIT 500`, [ctx.fincaId, desde, hasta]);
    const SIS: Record<string, string> = { cria: 'Cría', levante: 'Levante', ceba: 'Ceba', mixto: 'Mixto', otro: 'Otro' };
    return rows.map((c) => ({
      id: c.id, fecha: dia(c.fecha)!, categoria: c.categoria, clase: c.clase, descripcion: c.descripcion, montoCentavos: Number(c.monto_centavos), proveedor: c.proveedor, documento: c.documento,
      destino: c.destino, destinoTexto: c.destino === 'animal' ? `Animal ${c.ide ?? ''}` : c.destino === 'lote' ? `Lote ${c.lote}` : c.destino === 'potrero' ? `Potrero ${c.potrero}` : c.destino === 'sistema' ? `Sistema ${SIS[c.sistema] ?? c.sistema}` : c.destino === 'actividad' ? `Actividad: ${c.actividad}` : c.destino === 'empresa' ? 'Empresa' : 'Finca',
      metodoDistribucion: c.metodo_distribucion, animalesRepartidos: c.destino === 'animal' ? 0 : c.repartidos, pagadoPor: c.pagador, estado: c.estado, anulacionMotivo: c.anulacion_motivo, autor: c.autor, registradoEn: c.registrado_en.toISOString(),
    }));
  });

  app.post('/costos/:id/anular', {
    schema: { tags: ['costos'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const c = (await tx.query('SELECT * FROM costo WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!c) throw noEncontrado('Costo no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Costo no encontrado.'); });
      exigirEscritura(ctx, 'finanzas');
      if (c.estado === 'anulado') throw conflicto('ya_anulado', 'El costo ya está anulado.');
      await tx.query(`UPDATE costo SET estado = 'anulado', anulacion_motivo = $2, anulado_por = $3, anulado_en = now() WHERE id = $1`, [c.id, req.body.motivo, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'costos', accion: 'anular_costo', entidad: 'costo', entidadId: c.id, anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulado' }, motivo: req.body.motivo });
      return { ok: true };
    });
  });

  app.get('/fincas/:id/costos/resumen', {
    schema: {
      tags: ['costos'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }),
      response: { 200: z.object({
        desde: z.string(), hasta: z.string(), totalCentavos: z.number(), manualCentavos: z.number(), alimentacionCentavos: z.number(), sanidadCentavos: z.number(),
        directoCentavos: z.number(), indirectoCentavos: z.number(), sinRepartirCentavos: z.number(), comprasAnimalesCentavos: z.number().describe('Compras de animales del período (aparte del total)'),
        porCategoria: z.array(z.object({ categoria: z.string(), centavos: z.number() })), porLote: z.array(z.object({ loteId: z.string(), codigo: z.string(), nombre: z.string(), centavos: z.number() })),
        propietarios: z.array(z.object({ id: z.string(), nombre: z.string(), porcentaje: z.number(), parteCentavos: z.number(), pagadoCentavos: z.number(), saldoCentavos: z.number() })).nullable(),
        limitaciones: z.array(z.string()),
      }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? `${hasta.slice(0, 8)}01`;
    if (desde > hasta) throw invalido('periodo_invalido', 'El inicio del período es posterior al final.');
    return resumenCostos(db, ctx, desde, hasta);
  });

  app.get('/animales/:id/costos', {
    schema: {
      tags: ['costos'], params: z.object({ id: uuid }),
      response: { 200: z.object({
        adquisicion: z.object({ compraId: z.string(), fecha: z.string(), vendedor: z.string(), precioCentavos: z.number(), gastosCentavos: z.number(), totalCentavos: z.number() }).nullable(),
        totalCentavos: z.number(), detalle: z.array(z.object({ origen: z.string(), fecha: z.string(), descripcion: z.string(), centavos: z.number() })) }) },
    },
  }, async (req) => {
    const a = await animalDeFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    exigir(ctx, 'finanzas', 'leer');
    return costosDeAnimal(db, a.id);
  });
}
