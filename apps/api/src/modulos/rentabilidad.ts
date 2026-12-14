/**
 * Rentabilidad del período y costo de oportunidad de ceba (§14, §6.2). Todo con `finanzas`.
 * Resultado del período = ingresos (ventas de animales + otros) − costos de operación (registrados, alimentación, sanidad)
 *   − gastos de venta − costo de compra de los animales vendidos. Las compras de animales del período son inversión: se informan aparte.
 * El costo de oportunidad se presenta separado de los costos contables y nunca se resta del resultado.
 */
import { z } from 'zod';
import { costoOportunidad, diaLocal, margenPorcentaje, uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { invalido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { resumenCostos } from './costos';
import { resumenIngresos } from './ingresos';
import { zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const SISTEMAS: Record<string, string> = { cria: 'Cría', levante: 'Levante', ceba: 'Ceba', mixto: 'Mixto', otro: 'Otro' };

const Grupo = z.object({ id: z.string().nullable(), nombre: z.string(), ingresosCentavos: z.number(), costosCentavos: z.number(), resultadoCentavos: z.number(), margenPorcentaje: z.number().nullable() });

export async function rentabilidad(db: Consultor, ctx: ContextoFinca, desde: string, hasta: string) {
  const f = ctx.fincaId;
  const ing = await resumenIngresos(db, f, desde, hasta);
  const cos = await resumenCostos(db, ctx, desde, hasta);
  const vend = (await db.query(
    `SELECT va.lote_id, sum(va.precio_centavos)::bigint AS precio, sum(va.gastos_centavos)::bigint AS gastos, sum(COALESCE(va.costo_compra_centavos, 0))::bigint AS compra,
            count(*) FILTER (WHERE va.costo_compra_centavos IS NULL)::int AS sin_compra
       FROM venta_animal va JOIN venta v ON v.id = va.venta_id WHERE v.finca_id = $1 AND v.estado = 'confirmada' AND v.fecha BETWEEN $2 AND $3 GROUP BY va.lote_id`, [f, desde, hasta])).rows;
  const compraVendidos = vend.reduce((s, r) => s + Number(r.compra), 0);
  const sinCompra = vend.reduce((s, r) => s + r.sin_compra, 0);
  const resultado = ing.totalCentavos - cos.totalCentavos - ing.gastosVentaCentavos - compraVendidos;
  // Por lote: ingresos atribuidos (ventas del lote de origen y otros ingresos con lote) frente a sus costos.
  const lotes = new Map<string | null, { ingresos: number; costos: number }>();
  const en = (id: string | null) => { if (!lotes.has(id)) lotes.set(id, { ingresos: 0, costos: 0 }); return lotes.get(id)!; };
  for (const r of vend) { const g = en(r.lote_id); g.ingresos += Number(r.precio); g.costos += Number(r.gastos) + Number(r.compra); }
  for (const r of (await db.query(`SELECT lote_id, sum(monto_centavos)::bigint AS c FROM ingreso WHERE finca_id = $1 AND estado = 'vigente' AND fecha BETWEEN $2 AND $3 GROUP BY lote_id`, [f, desde, hasta])).rows) en(r.lote_id).ingresos += Number(r.c);
  for (const l of cos.porLote) en(l.loteId).costos += l.centavos;
  const atribuidoCostos = cos.porLote.reduce((s, l) => s + l.centavos, 0);
  en(null).costos += cos.totalCentavos - atribuidoCostos; // costos de finca, empresa, potreros o actividades sin reparto
  const info = new Map((await db.query('SELECT id, codigo, nombre, sistema FROM lote WHERE id = ANY($1::uuid[])', [[...lotes.keys()].filter(Boolean)])).rows.map((l) => [l.id, l]));
  const grupo = (id: string | null, nombre: string, g: { ingresos: number; costos: number }) => ({ id, nombre, ingresosCentavos: g.ingresos, costosCentavos: g.costos, resultadoCentavos: g.ingresos - g.costos, margenPorcentaje: margenPorcentaje(g.ingresos - g.costos, g.ingresos) });
  const porLote = [...lotes].filter(([, g]) => g.ingresos || g.costos).map(([id, g]) => grupo(id, id ? `${info.get(id)?.codigo ?? '—'} ${info.get(id)?.nombre ?? ''}`.trim() : 'Sin asignar a un lote', g))
    .sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : b.resultadoCentavos - a.resultadoCentavos));
  const sis = new Map<string, { ingresos: number; costos: number }>();
  for (const [id, g] of lotes) {
    const k = id ? info.get(id)?.sistema ?? 'otro' : 'sin_asignar';
    const s = sis.get(k) ?? { ingresos: 0, costos: 0 };
    s.ingresos += g.ingresos; s.costos += g.costos; sis.set(k, s);
  }
  const porSistema = [...sis].filter(([, g]) => g.ingresos || g.costos).map(([k, g]) => grupo(k, k === 'sin_asignar' ? 'Sin asignar' : SISTEMAS[k] ?? k, g));
  const limitaciones = [
    'El resultado del período compara ingresos y costos registrados; no valora el crecimiento ni el inventario de animales que siguen en la finca.',
    ...cos.limitaciones.filter((l) => !l.startsWith('No hay participación')),
  ];
  if (sinCompra) limitaciones.push(`${sinCompra} animal${sinCompra === 1 ? '' : 'es'} vendido${sinCompra === 1 ? '' : 's'} sin compra registrada (nacidos o del inventario inicial): no se descuenta un valor de adquisición.`);
  if (!ing.totalCentavos) limitaciones.push('Sin ingresos en el período: el margen no se calcula.');
  return {
    desde, hasta, ingresosCentavos: ing.totalCentavos, ventasAnimalesCentavos: ing.ventasAnimalesCentavos, otrosIngresosCentavos: ing.otrosCentavos,
    costosOperacionCentavos: cos.totalCentavos, gastosVentaCentavos: ing.gastosVentaCentavos, costoCompraVendidosCentavos: compraVendidos,
    resultadoCentavos: resultado, margenPorcentaje: margenPorcentaje(resultado, ing.totalCentavos), comprasAnimalesCentavos: cos.comprasAnimalesCentavos, animalesVendidos: ing.animalesVendidos,
    porLote, porSistema, limitaciones,
  };
}

async function tasaVigente(db: Consultor, fincaId: string, hasta: string) {
  const t = (await db.query('SELECT t.*, u.nombre AS autor FROM tasa_oportunidad t JOIN usuario u ON u.id = t.autor_id WHERE finca_id = $1 AND vigente_desde <= $2 ORDER BY vigente_desde DESC, creado_en DESC LIMIT 1', [fincaId, hasta])).rows[0];
  return t ? { tasa: Number(t.tasa), diasPeriodo: t.dias_periodo as number, metodo: t.metodo as 'compuesto' | 'simple', vigenteDesde: dia(t.vigente_desde)!, autor: t.autor as string } : null;
}

export function rutasRentabilidad(app: App, { db }: Contexto) {
  app.get('/fincas/:id/rentabilidad', {
    schema: {
      tags: ['rentabilidad'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha.optional(), hasta: fecha.optional() }),
      response: { 200: z.object({
        desde: z.string(), hasta: z.string(), ingresosCentavos: z.number(), ventasAnimalesCentavos: z.number(), otrosIngresosCentavos: z.number(), costosOperacionCentavos: z.number(),
        gastosVentaCentavos: z.number(), costoCompraVendidosCentavos: z.number(), resultadoCentavos: z.number(), margenPorcentaje: z.number().nullable(), comprasAnimalesCentavos: z.number(),
        animalesVendidos: z.number(), porLote: z.array(Grupo), porSistema: z.array(Grupo), limitaciones: z.array(z.string()),
      }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'finanzas', 'leer');
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const hasta = req.query.hasta ?? hoy, desde = req.query.desde ?? `${hasta.slice(0, 4)}-01-01`;
    if (desde > hasta) throw invalido('periodo_invalido', 'El inicio del período es posterior al final.');
    return rentabilidad(db, ctx, desde, hasta);
  });

  const TasaSalida = z.object({ tasa: z.number(), diasPeriodo: z.number(), metodo: z.string(), vigenteDesde: z.string(), autor: z.string() }).nullable();
  app.post('/fincas/:id/tasa-oportunidad', {
    schema: {
      tags: ['rentabilidad'], params: z.object({ id: uuid }),
      body: z.object({ tasaPorcentaje: z.number().positive().max(500), periodo: z.enum(['anual', 'mensual']), metodo: z.enum(['compuesto', 'simple']).default('compuesto'), vigenteDesde: fecha, motivo: z.string().trim().max(300).nullish() }),
      response: { 201: z.object({ ok: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'finanzas');
      const id = uuidv7();
      await tx.query('INSERT INTO tasa_oportunidad (id, cuenta_id, finca_id, tasa, dias_periodo, metodo, vigente_desde, motivo, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [id, ctx.cuentaId, ctx.fincaId, b.tasaPorcentaje / 100, b.periodo === 'anual' ? 365 : 30, b.metodo, b.vigenteDesde, b.motivo ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'rentabilidad', accion: 'definir_tasa_oportunidad', entidad: 'tasa_oportunidad', entidadId: id, nuevos: b, motivo: b.motivo ?? null });
    });
    return reply.status(201).send({ ok: true });
  });

  app.get('/fincas/:id/costo-oportunidad', {
    schema: {
      tags: ['rentabilidad'], params: z.object({ id: uuid }), querystring: z.object({ corte: fecha.optional() }),
      response: { 200: z.object({
        corte: z.string(), tasa: TasaSalida, formula: z.string(), totalCentavos: z.number().nullable(), capitalCentavos: z.number(),
        ciclos: z.array(z.object({ cicloId: z.string(), animalId: z.string(), ide: z.string().nullable(), estado: z.string(), fechaIngreso: z.string(), fechaCorte: z.string(), dias: z.number(), capitalCentavos: z.number().nullable(), costoCentavos: z.number().nullable() })),
        limitaciones: z.array(z.string()),
      }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    return costoOportunidadFinca(db, ctx, req.query.corte);
  });
}

/** Costo de oportunidad del capital en ceba (§6.2) al corte. Lo usan la ruta, el tablero y los informes. */
export async function costoOportunidadFinca(db: Consultor, ctx: ContextoFinca, corteQ?: string) {
  exigir(ctx, 'finanzas', 'leer');
  const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
  const corte = corteQ ?? hoy;
  const tasa = await tasaVigente(db, ctx.fincaId, corte);
  // Ciclos de ceba activos al corte o cerrados en los 365 días anteriores.
  const filas = (await db.query(
    `SELECT c.id, c.animal_id, c.estado, c.fecha_ingreso, c.cerrado_en, a.ide,
            COALESCE(c.precio_compra_centavos, (SELECT d.precio_centavos + d.gastos_centavos FROM compra_animal_detalle d JOIN compra_animales k ON k.id = d.compra_id WHERE d.animal_id = c.animal_id AND k.estado = 'vigente')) AS capital
       FROM ceba_ciclo c JOIN animal a ON a.id = c.animal_id
      WHERE c.finca_id = $1 AND c.fecha_ingreso <= $2 AND (c.cerrado_en IS NULL OR c.cerrado_en >= ($2::date - 365))
      ORDER BY c.fecha_ingreso, a.ide`, [ctx.fincaId, corte])).rows;
  const limitaciones: string[] = [];
  if (!tasa) limitaciones.push('Defina la tasa de oportunidad de la finca: la aplicación no asume una tasa.');
  let sinCapital = 0;
  const ciclos = filas.map((c) => {
    const fin = c.cerrado_en && dia(c.cerrado_en)! < corte ? dia(c.cerrado_en)! : corte;
    const capital = c.capital === null ? null : Number(c.capital);
    if (capital === null) sinCapital++;
    const r = tasa && capital !== null ? costoOportunidad({ capitalCentavos: capital, fechaEntrada: dia(c.fecha_ingreso)!, fechaCorte: fin, tasaPeriodo: tasa.tasa, diasPeriodo: tasa.diasPeriodo, metodo: tasa.metodo }) : null;
    const dias = Math.round((Date.parse(fin) - Date.parse(dia(c.fecha_ingreso)!)) / 86_400_000);
    return { cicloId: c.id, animalId: c.animal_id, ide: c.ide, estado: c.estado, fechaIngreso: dia(c.fecha_ingreso)!, fechaCorte: fin, dias, capitalCentavos: capital, costoCentavos: r && r.ok ? r.valor.costoCentavos : null };
  });
  if (sinCapital) limitaciones.push(`${sinCapital} ciclo${sinCapital === 1 ? '' : 's'} sin capital registrado (precio de compra en la ceba o compra del animal): no se calcula su costo de oportunidad.`);
  if (!filas.length) limitaciones.push('No hay ciclos de ceba en el período.');
  const conValor = ciclos.filter((c) => c.costoCentavos !== null);
  return {
    corte, tasa,
    formula: tasa?.metodo === 'simple' ? 'Costo de oportunidad = capital × tasa × (días ÷ días del período)' : 'Costo de oportunidad = capital × ((1 + tasa)^(días ÷ días del período) − 1)',
    totalCentavos: tasa ? conValor.reduce((s, c) => s + c.costoCentavos!, 0) : null, capitalCentavos: ciclos.reduce((s, c) => s + (c.capitalCentavos ?? 0), 0), ciclos, limitaciones,
  };
}
