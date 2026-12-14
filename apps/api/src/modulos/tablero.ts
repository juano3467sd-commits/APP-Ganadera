/**
 * Tablero gerencial (§6). Consolida las fincas autorizadas que elija la persona; cada sección se calcula solo en las
 * fincas donde su perfil la permite (D-090). Las definiciones son las mismas de los módulos y de los informes (aceptación 13).
 * No compara fincas entre sí: solo el período elegido frente al anterior, para la misma selección (D-091).
 */
import { z } from 'zod';
import {
  NOMBRE_SECCION_TABLERO, SECCIONES_TABLERO, consolidarTablero, diaLocal, margenConsolidado, periodoAnterior, permisosEfectivos, seccionesPermitidas,
  type IndicadorFinca, type IndicadorTablero, type SeccionTablero,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import type { Consultor, Db } from '../db/pool';
import { invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, type ContextoFinca } from '../comun/acceso';
import { ultimosPesos, zonaFinca } from './potreros-servicio';
import { agendaReproductiva, indicadoresFinca } from './reproduccion';
import { cebaFinca } from './ceba-servicio';
import { costoOportunidadFinca, rentabilidad } from './rentabilidad';
import { alertasVisibles, tareasVisibles } from './alertas';
import { revisarCalidad } from './calidad';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const dia = (v: Date | string | null) => (v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

/** Fincas a las que la persona tiene algún permiso (mismo criterio que /me). */
export async function fincasAutorizadas(db: Consultor, usuarioId: string) {
  const r = await db.query<{ id: string; nombre: string; roles: string[] }>(
    `SELECT f.id, f.nombre, array_agg(DISTINCT a.rol) AS roles FROM asignacion_rol a JOIN finca f ON f.id = a.finca_id
       JOIN membresia_cuenta m ON m.cuenta_id = f.cuenta_id AND m.usuario_id = a.usuario_id AND m.estado = 'activo'
      WHERE a.usuario_id = $1 AND a.revocado_en IS NULL AND f.archivado_en IS NULL GROUP BY f.id ORDER BY f.nombre`, [usuarioId]);
  return r.rows.filter((f) => permisosEfectivos({ roles: f.roles as never, estadoMembresia: 'activo' }).size > 0);
}

type Nuevo = Omit<IndicadorFinca, 'seccion' | 'ruta'> & { ruta?: string | null };

/** Indicadores de una finca para las secciones pedidas. `soloPeriodo`: para el período anterior basta con los del período. */
export async function indicadoresDeFinca(db: Db, ctx: ContextoFinca, usuarioId: string, secciones: readonly SeccionTablero[], desde: string, hasta: string, soloPeriodo = false): Promise<IndicadorFinca[]> {
  const f = ctx.fincaId;
  const hoy = diaLocal(new Date(), await zonaFinca(db, f));
  const out: IndicadorFinca[] = [];
  const add = (seccion: SeccionTablero, ruta: string, xs: Nuevo[]) => {
    for (const x of xs) if (!soloPeriodo || x.tipo === 'periodo') out.push({ ...x, seccion, ruta: x.ruta === undefined ? `/fincas/${f}/${ruta}` : x.ruta });
  };
  const per = (clave: string, titulo: string, unidad: string, valor: number | null, formula: string | null = null, n = valor ?? 0): Nuevo =>
    ({ clave, titulo, unidad, tipo: 'periodo', agregacion: 'suma', valor, n, limitacion: null, formula });
  const act = (clave: string, titulo: string, unidad: string, valor: number | null, formula: string | null = null, n = valor ?? 0): Nuevo =>
    ({ clave, titulo, unidad, tipo: 'actual', agregacion: 'suma', valor, n, limitacion: null, formula });
  const q1 = async (sql: string, p: unknown[]) => Number((await db.query(sql, p)).rows[0]?.n ?? 0);

  if (secciones.includes('tareas') && !soloPeriodo) {
    const ts = await tareasVisibles(db, ctx, usuarioId);
    const fl = (t: Record<string, any>) => dia(t.fecha_limite)!;
    add('tareas', 'tareas', [
      { ...act('tar_vencidas', 'Tareas vencidas', 'tareas', ts.filter((t) => fl(t) < hoy).length, 'Tareas abiertas con fecha límite pasada.'), ruta: '/tareas' },
      { ...act('tar_hoy', 'Tareas para hoy', 'tareas', ts.filter((t) => fl(t) === hoy).length), ruta: '/tareas' },
      { ...act('tar_pendientes', 'Tareas abiertas', 'tareas', ts.length, 'Tareas pendientes o en proceso (las suyas, o todas si gestiona tareas).'), ruta: '/tareas' },
    ]);
  }

  if (secciones.includes('alertas') && !soloPeriodo) {
    const al = await alertasVisibles(db, ctx, usuarioId);
    add('alertas', 'alertas', [
      act('ale_criticas', 'Alertas críticas abiertas', 'alertas', al.filter((a) => a.prioridad === 'critica').length),
      act('ale_importantes', 'Alertas importantes abiertas', 'alertas', al.filter((a) => a.prioridad === 'importante').length),
      act('ale_informativas', 'Alertas informativas abiertas', 'alertas', al.filter((a) => a.prioridad === 'informativa').length),
    ]);
  }

  if (secciones.includes('inventario')) {
    const inv = (await db.query(
      `SELECT count(*) FILTER (WHERE estado = 'activo')::int AS activos, count(*) FILTER (WHERE estado = 'activo' AND sexo = 'H')::int AS hembras,
              count(*) FILTER (WHERE estado = 'activo' AND sexo = 'M')::int AS machos, count(*) FILTER (WHERE estado = 'activo' AND ide IS NULL)::int AS sin_ide,
              count(*) FILTER (WHERE origen = 'nacido' AND fecha_ingreso BETWEEN $2 AND $3)::int AS nacimientos,
              count(*) FILTER (WHERE origen = 'comprado' AND fecha_ingreso BETWEEN $2 AND $3)::int AS compras,
              count(*) FILTER (WHERE estado = 'vendido' AND estado_fecha BETWEEN $2 AND $3)::int AS ventas,
              count(*) FILTER (WHERE estado = 'muerto' AND estado_fecha BETWEEN $2 AND $3)::int AS muertes
         FROM animal WHERE finca_id = $1`, [f, desde, hasta])).rows[0];
    const ids = (await db.query("SELECT id FROM animal WHERE finca_id = $1 AND estado = 'activo'", [f])).rows.map((x) => x.id as string);
    const kg = [...(await ultimosPesos(db, ids)).values()];
    const pesos = { n: kg.length, prom: kg.length ? kg.reduce((a, b) => a + b, 0) / kg.length : 0 };
    const sinPeso = inv.activos - pesos.n;
    add('inventario', 'animales', [
      act('inv_activos', 'Animales activos', 'animales', inv.activos, 'Animales en estado activo en la finca.'),
      act('inv_hembras', 'Hembras', 'animales', inv.hembras), act('inv_machos', 'Machos', 'animales', inv.machos),
      { ...act('inv_sin_ide', 'Sin IDE (no pueden registrar actividades)', 'animales', inv.sin_ide), ruta: undefined },
      { ...act('inv_peso_prom', 'Peso promedio (último pesaje)', 'kg', pesos.n ? Math.round(pesos.prom * 10) / 10 : null, 'Promedio del último pesaje de cada animal activo pesado.', pesos.n),
        agregacion: 'promedio', limitacion: sinPeso > 0 ? `${sinPeso} animal${sinPeso === 1 ? '' : 'es'} sin pesaje: el promedio es parcial.` : null },
      per('inv_nacimientos', 'Nacimientos', 'animales', inv.nacimientos, 'Animales con origen nacido y fecha de ingreso en el período.'),
      per('inv_compras', 'Animales comprados', 'animales', inv.compras, 'Animales con origen comprado y fecha de ingreso en el período.'),
      per('inv_ventas', 'Animales vendidos', 'animales', inv.ventas, 'Animales que pasaron a vendido en el período.'),
      per('inv_muertes', 'Muertes', 'animales', inv.muertes, 'Animales que pasaron a muerto en el período.'),
    ]);
  }

  if (secciones.includes('reproduccion')) {
    const r = await indicadoresFinca(db, ctx, desde, hasta);
    const ri = (clave: string, titulo: string, i: { valor: number | null; n: number; unidad: string; limitacion: string | null; formula: string }): Nuevo =>
      ({ clave, titulo, unidad: i.unidad, tipo: 'periodo', agregacion: 'promedio', valor: i.valor === null ? null : Math.round(i.valor * 100) / 100, n: i.n, limitacion: i.limitacion, formula: i.formula });
    const items: Nuevo[] = [
      ri('rep_prenez', 'Tasa de preñez', r.tasaPrenez), ri('rep_natalidad', 'Tasa de natalidad', r.tasaNatalidad), ri('rep_abortos', 'Abortos', r.abortos),
      ri('rep_iep', 'Intervalo entre partos', r.intervaloEntrePartos), ri('rep_dias_abiertos', 'Días abiertos', r.diasAbiertos),
      ri('rep_mortalidad_predestete', 'Mortalidad predestete', r.mortalidadPredestete),
    ];
    if (!soloPeriodo) {
      const ag = await agendaReproductiva(db, ctx, 30);
      items.push(
        act('rep_partos_30', 'Partos probables en 30 días', 'hembras', ag.partos.length, 'Hembras preñadas con fecha probable de parto en los próximos 30 días (o ya pasada sin parto registrado).'),
        act('rep_diagnosticos', 'Diagnósticos de preñez pendientes', 'hembras', ag.diagnosticos.filter((x) => x.vencido).length, 'Hembras servidas hace 35 días o más sin diagnóstico.'),
        act('rep_destetes', 'Destetes sugeridos vencidos', 'crías', ag.destetes.filter((x) => x.vencido).length),
      );
    }
    add('reproduccion', 'reproduccion', items);
  }

  if (secciones.includes('ceba') && !soloPeriodo) {
    const c = await cebaFinca(db, ctx);
    const n = c.lotes.reduce((s, l) => s + l.resumen.n, 0);
    const nGdp = c.lotes.reduce((s, l) => s + l.resumen.nConGdp, 0);
    const gdp = nGdp ? c.lotes.reduce((s, l) => s + (l.resumen.gdpPromedio ?? 0) * l.resumen.nConGdp, 0) / nGdp : null;
    const clase = (k: string) => c.lotes.reduce((s, l) => s + (l.resumen.porClase[k] ?? 0), 0);
    add('ceba', 'ceba', [
      act('ceba_activos', 'Animales en ceba', 'animales', n),
      { ...act('ceba_gdp', 'GDP promedio acumulada', 'kg/día', gdp === null ? null : Math.round(gdp * 1000) / 1000, 'Promedio de la GDP acumulada (desde el ingreso a ceba) de los animales con al menos dos pesajes.', nGdp),
        agregacion: 'promedio', limitacion: n > nGdp ? `${n - nGdp} de ${n} animales sin pesajes suficientes quedan fuera del promedio.` : null },
      ...c.clases.map((k) => act(`ceba_clase_${k.codigo}`, `GDP ${k.nombre.toLowerCase()}`, 'animales', clase(k.codigo))),
    ]);
  }

  if (secciones.includes('sanidad')) {
    const items: Nuevo[] = [
      per('san_registros', 'Registros sanitarios', 'registros', await q1("SELECT count(*) AS n FROM registro_sanitario WHERE finca_id = $1 AND estado = 'vigente' AND dia_aplicacion BETWEEN $2 AND $3", [f, desde, hasta]),
        'Registros sanitarios vigentes (no anulados) del período; un registro de lote cuenta una vez.'),
      per('san_animales_atendidos', 'Animales atendidos', 'animales', await q1(
        "SELECT count(DISTINCT ra.animal_id) AS n FROM registro_animal ra JOIN registro_sanitario rs ON rs.id = ra.registro_id WHERE rs.finca_id = $1 AND rs.estado = 'vigente' AND rs.dia_aplicacion BETWEEN $2 AND $3", [f, desde, hasta])),
    ];
    if (!soloPeriodo) items.push(
      act('san_retiro', 'Animales en período de retiro', 'animales', await q1(
        `SELECT count(DISTINCT ra.animal_id) AS n FROM registro_animal ra JOIN registro_sanitario rs ON rs.id = ra.registro_id JOIN animal a ON a.id = ra.animal_id
          WHERE rs.finca_id = $1 AND rs.estado = 'vigente' AND a.estado = 'activo' AND (ra.retiro_carne_hasta >= $2 OR ra.retiro_leche_hasta >= $2)`, [f, hoy]), 'Animales activos con retiro de carne o leche vigente hoy.'),
      act('san_enfermedades', 'Enfermedades activas', 'casos', await q1(
        "SELECT count(*) AS n FROM enfermedad_animal e JOIN animal a ON a.id = e.animal_id WHERE a.finca_id = $1 AND a.estado = 'activo' AND e.estado IN ('sospechada', 'confirmada')", [f]), 'Casos sospechados o confirmados sin resolver.'),
      { ...act('san_cuarentenas', 'Animales en cuarentena', 'animales', await q1("SELECT count(*) AS n FROM cuarentena WHERE finca_id = $1 AND estado = 'activa'", [f])), ruta: `/fincas/${f}/movimientos` },
    );
    add('sanidad', 'sanidad', items);
  }

  if (secciones.includes('alimentacion')) {
    add('alimentacion', 'alimentacion', [
      per('ali_registros', 'Registros de consumo', 'registros', await q1("SELECT count(*) AS n FROM registro_alimentacion WHERE finca_id = $1 AND estado = 'vigente' AND dia BETWEEN $2 AND $3", [f, desde, hasta])),
      per('ali_animales', 'Animales alimentados (suplementación)', 'animales', await q1(
        "SELECT count(DISTINCT x.animal_id) AS n FROM registro_alimentacion_animal x JOIN registro_alimentacion r ON r.id = x.registro_id WHERE r.finca_id = $1 AND r.estado = 'vigente' AND r.dia BETWEEN $2 AND $3", [f, desde, hasta])),
    ]);
  }

  if (secciones.includes('movimientos')) {
    const items: Nuevo[] = [
      per('mov_ejecutados', 'Movimientos ejecutados', 'movimientos', await q1(
        "SELECT count(*) AS n FROM movimiento WHERE finca_id = $1 AND estado = 'ejecutado' AND (ocurrido_en AT TIME ZONE (SELECT zona_horaria FROM finca WHERE id = $1))::date BETWEEN $2 AND $3", [f, desde, hasta])),
    ];
    if (!soloPeriodo) items.push(
      act('mov_solicitados', 'Solicitudes por aprobar', 'movimientos', await q1("SELECT count(*) AS n FROM movimiento WHERE finca_id = $1 AND estado = 'solicitado'", [f])),
      act('mov_aprobados', 'Aprobados por ejecutar', 'movimientos', await q1("SELECT count(*) AS n FROM movimiento WHERE finca_id = $1 AND estado = 'aprobado'", [f])),
    );
    add('movimientos', 'movimientos', items);
  }

  if (secciones.includes('insumos') && !soloPeriodo) {
    add('insumos', 'inventario', [
      act('ins_bajo_minimo', 'Insumos en o bajo el mínimo', 'insumos', await q1(
        "SELECT count(*) AS n FROM item_inventario WHERE finca_id = $1 AND stock_minimo IS NOT NULL AND existencia <= stock_minimo", [f]), 'Insumos con existencia igual o menor al stock mínimo definido.'),
      act('ins_sin_minimo', 'Insumos sin stock mínimo definido', 'insumos', await q1("SELECT count(*) AS n FROM item_inventario WHERE finca_id = $1 AND stock_minimo IS NULL", [f])),
    ]);
  }

  if (secciones.includes('calidad') && !soloPeriodo) {
    const c = await revisarCalidad(db, f, permisosEfectivos(ctx.permisos).has('finanzas:leer'));
    const revisados = c.indicador.dimensiones.reduce((s, d) => s + d.evaluados, 0);
    add('calidad', 'calidad', [
      { ...act('cal_puntaje', 'Indicador de calidad de datos', 'puntos', c.indicador.puntaje, c.indicador.formula, revisados), agregacion: 'promedio',
        limitacion: c.indicador.limitadoPorCriticos ? `Limitado a 59 por ${c.indicador.conteos.critica} errores críticos abiertos.` : c.indicador.puntaje === null ? 'Sin registros para revisar.' : null },
      act('cal_criticos', 'Errores críticos', 'hallazgos', c.indicador.conteos.critica),
      act('cal_advertencias', 'Advertencias', 'hallazgos', c.indicador.conteos.advertencia),
      act('cal_incompletos', 'Registros incompletos', 'hallazgos', c.indicador.conteos.incompleto),
    ]);
  }

  if (secciones.includes('finanzas')) {
    const r = await rentabilidad(db, ctx, desde, hasta);
    const lim = r.limitaciones.length ? r.limitaciones.join(' ') : null;
    const cop = (clave: string, titulo: string, v: number, formula: string, ruta: string): Nuevo => ({ ...per(clave, titulo, 'COP', v, formula, 1), ruta: `/fincas/${f}/${ruta}` });
    const items: Nuevo[] = [
      cop('fin_ingresos', 'Ingresos', r.ingresosCentavos, 'Ventas de animales confirmadas + otros ingresos vigentes del período.', 'ingresos'),
      cop('fin_costos', 'Costos de operación', r.costosOperacionCentavos, 'Costos registrados + consumos de alimentación y sanidad, sin duplicar.', 'costos'),
      cop('fin_gastos_venta', 'Gastos de venta', r.gastosVentaCentavos, 'Gastos de las ventas confirmadas del período.', 'ventas'),
      cop('fin_compra_vendidos', 'Compra de los animales vendidos', r.costoCompraVendidosCentavos, 'Costo de compra (precio + gastos) de los animales vendidos en el período.', 'compras'),
      { ...cop('fin_resultado', 'Resultado del período', r.resultadoCentavos, 'Ingresos − costos de operación − gastos de venta − compra de los vendidos.', 'rentabilidad'), limitacion: lim },
      cop('fin_compras_animales', 'Compras de animales (inversión)', r.comprasAnimalesCentavos, 'Compras del período; no se restan hasta que el animal se vende.', 'compras'),
    ];
    if (!soloPeriodo) {
      const o = await costoOportunidadFinca(db, ctx, hasta < hoy ? hasta : hoy);
      items.push({ ...act('fin_costo_oportunidad', 'Costo de oportunidad de la ceba', 'COP', o.totalCentavos, o.formula, o.totalCentavos === null ? 0 : 1), ruta: `/fincas/${f}/rentabilidad`,
        limitacion: o.limitaciones.length ? o.limitaciones.join(' ') : null });
    }
    add('finanzas', 'rentabilidad', items);
  }
  return out;
}

export interface TableroCalculado {
  desde: string; hasta: string; anterior: { desde: string; hasta: string } | null;
  fincas: { id: string; nombre: string }[];
  secciones: { seccion: SeccionTablero; nombre: string; fincas: number; indicadores: IndicadorTablero[] }[];
}

/** Calcula el tablero (o el informe equivalente) para una persona, una selección de fincas y un período. */
export async function calcularTablero(db: Db, usuarioId: string, fincaIds: string[] | null, desde: string, hasta: string, comparar: boolean, soloSecciones?: readonly SeccionTablero[]): Promise<TableroCalculado> {
  if (hasta < desde) throw invalido('periodo_invalido', 'La fecha final es anterior a la inicial.');
  const autorizadas = await fincasAutorizadas(db, usuarioId);
  const sel = fincaIds?.length ? fincaIds.map((id) => autorizadas.find((x) => x.id === id) ?? (() => { throw noEncontrado('Finca no encontrada.'); })()) : autorizadas;
  const ant = comparar ? periodoAnterior(desde, hasta) : null;
  const actual: IndicadorFinca[][] = [], previo: IndicadorFinca[][] = [];
  const fincasPorSeccion = new Map<SeccionTablero, number>();
  for (const fi of sel) {
    const ctx = await contextoFinca(db, usuarioId, fi.id);
    const secs = seccionesPermitidas(permisosEfectivos(ctx.permisos)).filter((s) => !soloSecciones || soloSecciones.includes(s));
    for (const s of secs) fincasPorSeccion.set(s, (fincasPorSeccion.get(s) ?? 0) + 1);
    actual.push(await indicadoresDeFinca(db, ctx, usuarioId, secs, desde, hasta));
    if (ant) previo.push(await indicadoresDeFinca(db, ctx, usuarioId, secs, ant.desde, ant.hasta, true));
  }
  const inds = consolidarTablero(actual, ant ? previo : null);
  // Margen consolidado: con las sumas, nunca promediando márgenes.
  const v = (k: string, l: IndicadorTablero[]) => l.find((x) => x.clave === k)?.valor ?? null;
  if (inds.some((i) => i.clave === 'fin_resultado')) {
    const m = margenConsolidado(v('fin_resultado', inds), v('fin_ingresos', inds));
    const mAnt = ant ? margenConsolidado(consolidarTablero(previo, null).find((x) => x.clave === 'fin_resultado')?.valor ?? null, consolidarTablero(previo, null).find((x) => x.clave === 'fin_ingresos')?.valor ?? null) : null;
    const pos = inds.findIndex((i) => i.clave === 'fin_resultado') + 1;
    inds.splice(pos, 0, {
      clave: 'fin_margen', seccion: 'finanzas', titulo: 'Margen', unidad: '%', tipo: 'periodo', valor: m, n: 1, fincas: fincasPorSeccion.get('finanzas') ?? 0,
      limitacion: m === null ? 'Sin ingresos en el período: el margen no se calcula.' : null, formula: 'Resultado ÷ ingresos, con las sumas de las fincas elegidas.',
      ruta: sel.length === 1 ? `/fincas/${sel[0]!.id}/rentabilidad` : null, anterior: mAnt, variacion: m !== null && mAnt !== null ? Math.round((m - mAnt) * 10) / 10 : null,
    });
  }
  return {
    desde, hasta, anterior: ant, fincas: sel.map((x) => ({ id: x.id, nombre: x.nombre })),
    secciones: SECCIONES_TABLERO.filter((s) => fincasPorSeccion.has(s) && inds.some((i) => i.seccion === s)).map((s) => ({ seccion: s, nombre: NOMBRE_SECCION_TABLERO[s], fincas: fincasPorSeccion.get(s)!, indicadores: inds.filter((i) => i.seccion === s) })),
  };
}

const IndSalida = z.object({
  clave: z.string(), seccion: z.string(), titulo: z.string(), unidad: z.string(), tipo: z.string(), valor: z.number().nullable(), n: z.number(), fincas: z.number(),
  limitacion: z.string().nullable(), formula: z.string().nullable(), ruta: z.string().nullable(), anterior: z.number().nullable(), variacion: z.number().nullable(),
});
export const TableroSalida = z.object({
  desde: z.string(), hasta: z.string(), anterior: z.object({ desde: z.string(), hasta: z.string() }).nullable(),
  fincas: z.array(z.object({ id: z.string(), nombre: z.string() })),
  secciones: z.array(z.object({ seccion: z.string(), nombre: z.string(), fincas: z.number(), indicadores: z.array(IndSalida) })),
});
export const FiltrosTablero = z.object({
  fincas: z.string().optional().describe('Identificadores separados por coma; vacío = todas las autorizadas'),
  desde: fecha.optional(), hasta: fecha.optional(), comparar: z.enum(['si', 'no']).default('si'),
});
export const Preferencias = z.object({
  secciones: z.array(z.enum(SECCIONES_TABLERO)).max(SECCIONES_TABLERO.length).optional().describe('Secciones visibles, en orden'),
  ocultos: z.array(z.string().max(60)).max(200).optional().describe('Claves de indicadores ocultos'),
  filtros: z.array(z.object({ nombre: z.string().trim().min(1).max(60), fincas: z.array(z.string().uuid()).max(200), periodo: z.enum(['mes_actual', 'mes_anterior', 'anio_actual', 'ultimos_30', 'ultimos_90']) })).max(20).optional(),
  filtroPredeterminado: z.string().max(60).nullish(),
});

/** Período por defecto: el mes en curso hasta hoy (zona de la primera finca). */
export async function periodoPorDefecto(db: Consultor, usuarioId: string, desde?: string, hasta?: string) {
  const f = (await fincasAutorizadas(db, usuarioId))[0];
  const hoy = diaLocal(new Date(), f ? await zonaFinca(db, f.id) : 'America/Bogota');
  return { desde: desde ?? `${hoy.slice(0, 8)}01`, hasta: hasta ?? hoy };
}

export function rutasTablero(app: App, { db }: Contexto) {
  app.get('/tablero', {
    schema: { tags: ['tablero'], querystring: FiltrosTablero, response: { 200: TableroSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const p = await periodoPorDefecto(db, usuarioId, req.query.desde, req.query.hasta);
    const ids = req.query.fincas ? req.query.fincas.split(',').map((x) => x.trim()).filter(Boolean) : null;
    if (ids?.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) throw invalido('finca_invalida', 'Identificador de finca inválido.');
    return calcularTablero(db, usuarioId, ids, p.desde, p.hasta, req.query.comparar === 'si');
  });

  app.get('/tablero/preferencias', {
    schema: { tags: ['tablero'], response: { 200: Preferencias } },
  }, async (req) => {
    const r = (await db.query('SELECT config FROM preferencia_tablero WHERE usuario_id = $1', [usuarioDe(req).usuarioId])).rows[0];
    return r?.config ?? {};
  });

  app.put('/tablero/preferencias', {
    schema: { tags: ['tablero'], body: Preferencias, response: { 200: Preferencias } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const autorizadas = new Set((await fincasAutorizadas(db, usuarioId)).map((f) => f.id));
    if (req.body.filtros?.some((x) => x.fincas.some((id) => !autorizadas.has(id)))) throw noEncontrado('Finca no encontrada.');
    await db.query(
      `INSERT INTO preferencia_tablero (usuario_id, config, actualizado_en) VALUES ($1, $2, now())
       ON CONFLICT (usuario_id) DO UPDATE SET config = EXCLUDED.config, actualizado_en = now()`, [usuarioId, JSON.stringify(req.body)]);
    return req.body;
  });
}
