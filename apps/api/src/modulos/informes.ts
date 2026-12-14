/**
 * Informes y exportaciones (§17, §18). Los informes de indicadores usan el mismo cálculo del tablero (aceptación 13);
 * los de detalle leen los mismos registros que las pantallas. Cada generación queda en el historial con su versión;
 * volver a descargar exige los permisos vigentes (aceptación 14). Ver D-097–D-100.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  DESCRIPCION_DIMENSION, FORMULA_CALIDAD, NOMBRE_DIMENSION, NOMBRE_NIVEL, NOMBRE_SEVERIDAD, TIPO_HALLAZGO,
  FORMATOS_INFORME, NOMBRE_CATEGORIA_COSTO, NOMBRE_TIPO_TERCERO, TIPOS_INFORME, TIPO_INFORME, TIPO_MIME, aCsv, fechaDDMMAAAA, nombreArchivoInforme, permisosEfectivos,
  puedeInforme, textoCelda, uuidv7, type CategoriaCosto, type FormatoInforme, type ModeloInforme, type SeccionTablero, type TablaInforme, type TipoTercero,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Db } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca } from '../comun/acceso';
import { calcularTablero, fincasAutorizadas, periodoPorDefecto, type TableroCalculado } from './tablero';
import { configCuenta, resumenAnimal, resumenesAnimales } from './animales-servicio';
import { revisarCalidad } from './calidad';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const dia = (v: Date | string | null) => (v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));
const MAX_FILAS = 20_000;

const SECCIONES_PRODUCTIVAS: SeccionTablero[] = ['inventario', 'reproduccion', 'ceba', 'sanidad', 'alimentacion', 'movimientos', 'insumos'];

/** Tablas de indicadores a partir del cálculo del tablero (mismas cifras). Moneda en centavos como en el tablero. */
function tablasIndicadores(t: TableroCalculado): { tablas: TablaInforme[]; notas: string[] } {
  const notas: string[] = [];
  const tablas = t.secciones.map((s) => ({
    titulo: s.nombre + (s.fincas < t.fincas.length ? ` (${s.fincas} de ${t.fincas.length} fincas)` : ''),
    columnas: [
      { titulo: 'Indicador', tipo: 'texto' as const }, { titulo: 'Valor', tipo: 'numero' as const }, { titulo: 'Unidad', tipo: 'texto' as const },
      { titulo: 'Período anterior', tipo: 'numero' as const }, { titulo: 'Variación %', tipo: 'porcentaje' as const }, { titulo: 'Casos (n)', tipo: 'numero' as const },
      { titulo: 'Limitación', tipo: 'texto' as const }, { titulo: 'Cómo se calcula', tipo: 'texto' as const },
    ],
    filas: s.indicadores.map((i) => {
      const cop = i.unidad === 'COP';
      const v = (x: number | null) => (x === null ? null : cop ? Math.round(x) / 100 : x);
      return [i.titulo, v(i.valor), cop ? 'COP' : i.unidad, i.tipo === 'periodo' ? v(i.anterior) : null, i.variacion, i.n, i.limitacion ?? (i.valor === null ? 'Sin datos suficientes' : null), i.formula];
    }),
  }));
  if (t.secciones.some((s) => s.indicadores.some((i) => i.tipo === 'actual'))) notas.push('Los indicadores sin período anterior son la situación de hoy (no se comparan).');
  notas.push('Los valores en COP están en pesos. Un valor vacío indica que no hay datos suficientes: no se presenta como resultado.');
  return { tablas, notas };
}

async function modeloInforme(db: Db, usuarioId: string, tipo: string, fincaIds: string[], desde: string, hasta: string): Promise<ModeloInforme> {
  const t = TIPO_INFORME[tipo]!;
  const nombres = new Map((await fincasAutorizadas(db, usuarioId)).map((f) => [f.id, f.nombre]));
  const emp = (await db.query(
    `SELECT DISTINCT e.nombre, e.razon_social, e.nit FROM finca f JOIN empresa e ON e.id = f.empresa_id WHERE f.id = ANY($1::uuid[])`, [fincaIds])).rows;
  const encabezado = [
    ...emp.map((e) => [e.razon_social ?? e.nombre, e.nit ? `NIT ${e.nit}` : null].filter(Boolean).join(' · ')),
    `Fincas: ${fincaIds.map((id) => nombres.get(id) ?? id).join(', ')}`,
  ];
  const subtitulo = t.usaPeriodo ? `Del ${fechaDDMMAAAA(desde)} al ${fechaDDMMAAAA(hasta)}` : `Situación al ${fechaDDMMAAAA(hasta)}`;
  const base = { titulo: t.nombre, subtitulo, encabezado };
  const finca = (id: string) => nombres.get(id) ?? '';

  if (tipo === 'indicadores_productivos' || tipo === 'indicadores_financieros') {
    const tab = await calcularTablero(db, usuarioId, fincaIds, desde, hasta, true, tipo === 'indicadores_financieros' ? ['finanzas'] : SECCIONES_PRODUCTIVAS);
    const r = tablasIndicadores(tab);
    if (tab.anterior) r.notas.unshift(`Comparado con el período del ${fechaDDMMAAAA(tab.anterior.desde)} al ${fechaDDMMAAAA(tab.anterior.hasta)}.`);
    return { ...base, ...r };
  }

  if (tipo === 'calidad_datos') {
    const tablas: TablaInforme[] = [];
    const notas: string[] = [];
    for (const id of fincaIds) {
      const ctx = await contextoFinca(db, usuarioId, id);
      const c = await revisarCalidad(db, id, permisosEfectivos(ctx.permisos).has('finanzas:leer'));
      const pre = fincaIds.length > 1 ? `${finca(id)} · ` : '';
      tablas.push({
        titulo: `${pre}Indicador: ${c.indicador.puntaje === null ? 'sin datos' : String(c.indicador.puntaje).replace('.', ',')} (${NOMBRE_NIVEL[c.indicador.nivel]})`,
        columnas: [{ titulo: 'Dimensión', tipo: 'texto' }, { titulo: 'Registros revisados', tipo: 'numero' }, { titulo: 'Con hallazgos', tipo: 'numero' }, { titulo: 'Puntaje', tipo: 'numero', decimales: 1 }, { titulo: 'Qué mide', tipo: 'texto' }],
        filas: c.indicador.dimensiones.map((d) => [NOMBRE_DIMENSION[d.dimension], d.evaluados, d.afectados, d.puntaje, DESCRIPCION_DIMENSION[d.dimension]]),
      });
      const orden = { critica: 0, advertencia: 1, incompleto: 2 } as const;
      tablas.push({
        titulo: `${pre}Hallazgos (${c.indicador.conteos.critica} críticos, ${c.indicador.conteos.advertencia} advertencias, ${c.indicador.conteos.incompleto} incompletos)`,
        columnas: [{ titulo: 'Severidad', tipo: 'texto' }, { titulo: 'Dimensión', tipo: 'texto' }, { titulo: 'Tipo', tipo: 'texto' }, { titulo: 'Hallazgo', tipo: 'texto' }, { titulo: 'Detalle', tipo: 'texto' }, { titulo: 'Cómo corregir', tipo: 'texto' }],
        filas: c.hallazgos.map((h) => ({ h, t: TIPO_HALLAZGO[h.tipo]! })).sort((a, b) => orden[a.t.severidad] - orden[b.t.severidad])
          .slice(0, MAX_FILAS).map(({ h, t }) => [NOMBRE_SEVERIDAD[t.severidad], NOMBRE_DIMENSION[t.dimension], t.nombre, h.titulo, h.detalle, t.comoCorregir]),
      });
      if (c.indicador.limitadoPorCriticos) notas.push(`${pre}El puntaje quedó limitado a 59 por errores críticos abiertos.`);
      notas.push(`${pre}Umbrales: peso ${c.umbrales.pesoMinKg} a ${c.umbrales.pesoMaxKg} kg; GDP ${c.umbrales.gdpMinKgDia} a ${c.umbrales.gdpMaxKgDia} kg/día; edad máxima ${c.umbrales.edadMaxAnios} años.`);
    }
    notas.push(FORMULA_CALIDAD, 'Un dato inusual no es automáticamente un error: las advertencias piden revisión, no corrección.');
    return { ...base, tablas, notas };
  }

  if (tipo === 'animales') {
    const filas = (await db.query(
      `SELECT a.*, l.codigo AS lote, r.nombre AS raza FROM animal a LEFT JOIN pertenencia_lote pl ON pl.animal_id = a.id AND pl.hasta IS NULL LEFT JOIN lote l ON l.id = pl.lote_id
         LEFT JOIN raza r ON r.id = a.raza_id WHERE a.finca_id = ANY($1::uuid[]) AND a.estado = 'activo' ORDER BY a.finca_id, a.ide_normalizado NULLS LAST LIMIT $2`, [fincaIds, MAX_FILAS + 1])).rows;
    const cfgs = new Map<string, Awaited<ReturnType<typeof configCuenta>>>();
    const out: (string | number | null)[][] = [];
    const visibles = filas.slice(0, MAX_FILAS);
    for (const c of new Set(visibles.map((a) => a.cuenta_id as string))) cfgs.set(c, await configCuenta(db, c));
    const resumenes = new Map<string, Awaited<ReturnType<typeof resumenAnimal>>>();
    for (const [c, cfg] of cfgs) {
      const deCuenta = visibles.filter((a) => a.cuenta_id === c);
      (await resumenesAnimales(db, deCuenta, cfg)).forEach((r, i) => resumenes.set(deCuenta[i]!.id, r));
    }
    for (const a of visibles) {
      const r = resumenes.get(a.id)!;
      out.push([finca(a.finca_id), a.ide, a.idv, a.sexo === 'H' ? 'Hembra' : 'Macho', r.categoriaNombre, a.raza ?? a.cruce, dia(a.fecha_nacimiento), a.lote, r.ultimoPeso?.kg ?? null, r.ultimoPeso?.arrobas ?? null, r.ultimoPeso?.fecha ?? null, r.gdp?.acumulada ?? null]);
    }
    return { ...base, tablas: [{ titulo: 'Animales activos', columnas: [
      { titulo: 'Finca', tipo: 'texto' }, { titulo: 'IDE', tipo: 'texto' }, { titulo: 'IDV', tipo: 'texto' }, { titulo: 'Sexo', tipo: 'texto' }, { titulo: 'Categoría', tipo: 'texto' },
      { titulo: 'Raza o cruce', tipo: 'texto' }, { titulo: 'Nacimiento', tipo: 'fecha' }, { titulo: 'Lote', tipo: 'texto' }, { titulo: 'Último peso (kg)', tipo: 'numero', decimales: 1 },
      { titulo: 'Arrobas', tipo: 'numero', decimales: 2 }, { titulo: 'Fecha del pesaje', tipo: 'fecha' }, { titulo: 'GDP acumulada (kg/día)', tipo: 'numero', decimales: 3 },
    ], filas: out }], notas: [`${out.length} animal${out.length === 1 ? "" : "es"} activo${out.length === 1 ? "" : "s"}.${filas.length > MAX_FILAS ? ` Se muestran los primeros ${MAX_FILAS}: use filtros por finca.` : ''}`, '1 arroba = 12,5 kg.'] };
  }

  if (tipo === 'sanitario') {
    const filas = (await db.query(
      `SELECT rs.finca_id, rs.dia_aplicacion, rs.tipo, rs.alcance, rs.diagnostico, rs.responsable, rs.profesional, l.codigo AS lote,
              (SELECT count(*) FROM registro_animal ra WHERE ra.registro_id = rs.id)::int AS animales,
              (SELECT string_agg(coalesce(p.nombre_comercial, '') || coalesce(' ' || m.dosis, ''), ', ') FROM registro_medicamento m LEFT JOIN producto_veterinario p ON p.id = m.producto_id WHERE m.registro_id = rs.id) AS productos
         FROM registro_sanitario rs LEFT JOIN lote l ON l.id = rs.lote_id
        WHERE rs.finca_id = ANY($1::uuid[]) AND rs.estado = 'vigente' AND rs.dia_aplicacion BETWEEN $2 AND $3 ORDER BY rs.dia_aplicacion, rs.registrado_en LIMIT $4`, [fincaIds, desde, hasta, MAX_FILAS])).rows;
    return { ...base, tablas: [{ titulo: 'Registros sanitarios', columnas: [
      { titulo: 'Finca', tipo: 'texto' }, { titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Tipo', tipo: 'texto' }, { titulo: 'Alcance', tipo: 'texto' }, { titulo: 'Lote', tipo: 'texto' },
      { titulo: 'Animales', tipo: 'numero' }, { titulo: 'Productos y dosis', tipo: 'texto' }, { titulo: 'Diagnóstico', tipo: 'texto' }, { titulo: 'Responsable', tipo: 'texto' }, { titulo: 'Profesional', tipo: 'texto' },
    ], filas: filas.map((r) => [finca(r.finca_id), dia(r.dia_aplicacion), r.tipo, r.alcance, r.lote, r.animales, r.productos, r.diagnostico, r.responsable, r.profesional]) }],
    notas: ['Solo registros vigentes (los anulados no se incluyen). Un registro de lote genera un evento por animal.'] };
  }

  if (tipo === 'movimientos') {
    const filas = (await db.query(
      `SELECT m.finca_id, m.tipo, m.estado, m.motivo_tipo, m.motivo, m.registrado_en, m.ocurrido_en, (SELECT count(*) FROM movimiento_animal x WHERE x.movimiento_id = m.id)::int AS animales,
              s.nombre AS solicitante, a.nombre AS aprobador, e.nombre AS ejecutor, lo.codigo AS origen, ld.codigo AS destino, p.codigo AS potrero
         FROM movimiento m JOIN usuario s ON s.id = m.solicitante_id LEFT JOIN usuario a ON a.id = m.aprobador_id LEFT JOIN usuario e ON e.id = m.ejecutor_id
         LEFT JOIN lote lo ON lo.id = m.lote_origen_id LEFT JOIN lote ld ON ld.id = m.lote_destino_id LEFT JOIN potrero p ON p.id = m.potrero_destino_id
        WHERE m.finca_id = ANY($1::uuid[]) AND (m.registrado_en AT TIME ZONE 'America/Bogota')::date BETWEEN $2 AND $3 ORDER BY m.registrado_en LIMIT $4`, [fincaIds, desde, hasta, MAX_FILAS])).rows;
    return { ...base, tablas: [{ titulo: 'Movimientos', columnas: [
      { titulo: 'Finca', tipo: 'texto' }, { titulo: 'Registrado', tipo: 'fecha' }, { titulo: 'Ocurrido', tipo: 'fecha' }, { titulo: 'Tipo', tipo: 'texto' }, { titulo: 'Estado', tipo: 'texto' },
      { titulo: 'Animales', tipo: 'numero' }, { titulo: 'Lote origen', tipo: 'texto' }, { titulo: 'Lote destino', tipo: 'texto' }, { titulo: 'Potrero destino', tipo: 'texto' },
      { titulo: 'Motivo', tipo: 'texto' }, { titulo: 'Solicitante', tipo: 'texto' }, { titulo: 'Aprobador', tipo: 'texto' }, { titulo: 'Ejecutor', tipo: 'texto' },
    ], filas: filas.map((r) => [finca(r.finca_id), dia(r.registrado_en), dia(r.ocurrido_en), r.tipo, r.estado, r.animales, r.origen, r.destino, r.potrero, r.motivo ?? r.motivo_tipo, r.solicitante, r.aprobador, r.ejecutor]) }],
    notas: ['Incluye solicitudes pendientes, rechazadas y canceladas: el estado lo indica.'] };
  }

  if (tipo === 'costos') {
    const filas = (await db.query(
      `SELECT c.finca_id, c.fecha, c.categoria, c.clase, c.descripcion, c.monto_centavos, c.proveedor, c.documento, c.destino FROM costo c
        WHERE c.finca_id = ANY($1::uuid[]) AND c.estado = 'vigente' AND c.fecha BETWEEN $2 AND $3 ORDER BY c.fecha, c.registrado_en LIMIT $4`, [fincaIds, desde, hasta, MAX_FILAS])).rows;
    const total = filas.reduce((s, r) => s + Number(r.monto_centavos), 0);
    return { ...base, tablas: [{ titulo: 'Costos registrados', columnas: [
      { titulo: 'Finca', tipo: 'texto' }, { titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Categoría', tipo: 'texto' }, { titulo: 'Clase', tipo: 'texto' }, { titulo: 'Descripción', tipo: 'texto' },
      { titulo: 'Valor', tipo: 'moneda' }, { titulo: 'Proveedor', tipo: 'texto' }, { titulo: 'Documento', tipo: 'texto' }, { titulo: 'Cargado a', tipo: 'texto' },
    ], filas: [...filas.map((r) => [finca(r.finca_id), dia(r.fecha), NOMBRE_CATEGORIA_COSTO[r.categoria as CategoriaCosto] ?? r.categoria, r.clase, r.descripcion, Number(r.monto_centavos), r.proveedor, r.documento, r.destino]),
      ['Total', null, null, null, null, total, null, null, null]] }],
    notas: ['Solo los costos registrados en el módulo de costos. Los consumos de alimentación y sanidad ya tienen su costo y se ven en "Indicadores financieros".'] };
  }

  if (tipo === 'compras') {
    const filas = (await db.query(
      `SELECT k.finca_id, k.fecha, t.nombre, t.tipo AS tipo_tercero, k.modalidad, k.total_animales_centavos, k.transporte_centavos, k.otros_gastos_centavos, k.peso_total_kg,
              (SELECT count(*) FROM compra_animal_detalle d WHERE d.compra_id = k.id)::int AS animales
         FROM compra_animales k JOIN tercero t ON t.id = k.tercero_id
        WHERE k.finca_id = ANY($1::uuid[]) AND k.estado = 'vigente' AND k.fecha BETWEEN $2 AND $3 ORDER BY k.fecha LIMIT $4`, [fincaIds, desde, hasta, MAX_FILAS])).rows;
    return { ...base, tablas: [{ titulo: 'Compras de animales', columnas: [
      { titulo: 'Finca', tipo: 'texto' }, { titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Vendedor', tipo: 'texto' }, { titulo: 'Tipo de vendedor', tipo: 'texto' }, { titulo: 'Modalidad', tipo: 'texto' },
      { titulo: 'Animales', tipo: 'numero' }, { titulo: 'Peso total (kg)', tipo: 'numero', decimales: 1 }, { titulo: 'Valor de los animales', tipo: 'moneda' }, { titulo: 'Transporte', tipo: 'moneda' },
      { titulo: 'Otros gastos', tipo: 'moneda' }, { titulo: 'Costo total', tipo: 'moneda' },
    ], filas: filas.map((r) => [finca(r.finca_id), dia(r.fecha), r.nombre, NOMBRE_TIPO_TERCERO[r.tipo_tercero as TipoTercero] ?? r.tipo_tercero, r.modalidad, r.animales, r.peso_total_kg === null ? null : Number(r.peso_total_kg),
      Number(r.total_animales_centavos), Number(r.transporte_centavos), Number(r.otros_gastos_centavos), Number(r.total_animales_centavos) + Number(r.transporte_centavos) + Number(r.otros_gastos_centavos)]) }],
    notas: ['Solo compras vigentes (las anuladas no se incluyen). Las compras son inversión: se restan del resultado cuando el animal se vende.'] };
  }

  // ventas
  const filas = (await db.query(
    `SELECT v.finca_id, v.fecha, t.nombre, a.ide, va.peso_kg, va.precio_centavos, va.gastos_centavos, va.costo_compra_centavos, va.costo_operacion_centavos
       FROM venta v JOIN tercero t ON t.id = v.tercero_id JOIN venta_animal va ON va.venta_id = v.id JOIN animal a ON a.id = va.animal_id
      WHERE v.finca_id = ANY($1::uuid[]) AND v.estado = 'confirmada' AND v.fecha BETWEEN $2 AND $3 ORDER BY v.fecha, a.ide_normalizado LIMIT $4`, [fincaIds, desde, hasta, MAX_FILAS])).rows;
  const sinCompra = filas.filter((r) => r.costo_compra_centavos === null).length;
  return { ...base, tablas: [{ titulo: 'Animales vendidos', columnas: [
    { titulo: 'Finca', tipo: 'texto' }, { titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Comprador', tipo: 'texto' }, { titulo: 'IDE', tipo: 'texto' }, { titulo: 'Peso de venta (kg)', tipo: 'numero', decimales: 1 },
    { titulo: 'Precio', tipo: 'moneda' }, { titulo: 'Gastos de venta', tipo: 'moneda' }, { titulo: 'Costo de compra', tipo: 'moneda' }, { titulo: 'Costos de operación', tipo: 'moneda' }, { titulo: 'Margen', tipo: 'moneda' },
  ], filas: filas.map((r) => {
    const n = (x: unknown) => (x === null ? 0 : Number(x));
    return [finca(r.finca_id), dia(r.fecha), r.nombre, r.ide, r.peso_kg === null ? null : Number(r.peso_kg), n(r.precio_centavos), n(r.gastos_centavos), r.costo_compra_centavos === null ? null : n(r.costo_compra_centavos),
      n(r.costo_operacion_centavos), n(r.precio_centavos) - n(r.gastos_centavos) - n(r.costo_compra_centavos) - n(r.costo_operacion_centavos)];
  }) }], notas: ['Margen = precio − gastos de venta − costo de compra − costos de operación, congelados al confirmar la venta.',
    ...(sinCompra ? [`${sinCompra} animal(es) sin compra registrada (nacidos o del inventario inicial): su margen no descuenta adquisición.`] : [])] };
}

async function aXlsx(m: ModeloInforme): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Aplicación Ganadera';
  for (const [k, t] of m.tablas.entries()) {
    const nombre = t.titulo.replace(/[\\/*?:[\]]/g, ' ').slice(0, 28) || `Hoja ${k + 1}`;
    const h = libro.addWorksheet(m.tablas.filter((x) => x.titulo.slice(0, 28) === t.titulo.slice(0, 28)).length > 1 ? `${nombre.slice(0, 26)} ${k + 1}` : nombre);
    h.addRow([m.titulo]).font = { bold: true, size: 14 };
    h.addRow([m.subtitulo]);
    for (const e of m.encabezado) h.addRow([e]);
    h.addRow([]);
    const cab = h.addRow(t.columnas.map((c) => c.titulo));
    cab.font = { bold: true };
    for (const f of t.filas) {
      h.addRow(f.map((v, i) => {
        const c = t.columnas[i]!;
        if (v === null) return null;
        if (c.tipo === 'moneda' && typeof v === 'number') return v / 100;
        if (c.tipo === 'fecha' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T12:00:00Z`);
        return v;
      }));
    }
    t.columnas.forEach((c, i) => {
      const col = h.getColumn(i + 1);
      col.width = Math.min(50, Math.max(12, c.titulo.length + 2));
      if (c.tipo === 'moneda') col.numFmt = '#,##0.00';
      if (c.tipo === 'fecha') col.numFmt = 'dd/mm/yyyy';
      if (c.tipo === 'numero' && c.decimales) col.numFmt = `0.${'0'.repeat(c.decimales)}`;
    });
    h.addRow([]);
    for (const n of m.notas) h.addRow([`Nota: ${n}`]);
  }
  return Buffer.from(await libro.xlsx.writeBuffer());
}

/** PDF tabular sencillo (fuente estándar Helvetica; texto en Latin-1). */
function aPdf(m: ModeloInforme): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 36, info: { Title: m.titulo, Creator: 'Aplicación Ganadera' } });
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const latin = (s: string) => s.replace(/[−–—]/g, '-').replace(/[≤]/g, '<=').replace(/[÷]/g, '/').replace(/[×]/g, 'x').replace(/[ⓘ]/g, '');
    doc.font('Helvetica-Bold').fontSize(16).text(latin(m.titulo));
    doc.font('Helvetica').fontSize(10).text(latin(m.subtitulo));
    for (const e of m.encabezado) doc.text(latin(e));
    doc.moveDown();
    const ancho = doc.page.width - 72;
    for (const t of m.tablas) {
      doc.font('Helvetica-Bold').fontSize(12).text(latin(t.titulo));
      doc.moveDown(0.3);
      const pesos = t.columnas.map((c) => (c.tipo === 'texto' ? 2 : 1));
      const suma = pesos.reduce((a, b) => a + b, 0);
      const anchos = pesos.map((p) => (p / suma) * ancho);
      const fila = (celdas: string[], negrita: boolean) => {
        doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
        const alto = Math.max(...celdas.map((c, i) => doc.heightOfString(c || ' ', { width: anchos[i]! - 4 }))) + 4;
        if (doc.y + alto > doc.page.height - 36) doc.addPage();
        const y = doc.y;
        let x = 36;
        celdas.forEach((c, i) => {
          const der = !negrita && t.columnas[i]!.tipo !== 'texto' && t.columnas[i]!.tipo !== 'fecha';
          doc.text(c, x + 2, y + 2, { width: anchos[i]! - 4, align: der ? 'right' : 'left' });
          x += anchos[i]!;
        });
        doc.moveTo(36, y + alto).lineTo(36 + ancho, y + alto).strokeColor('#dddddd').lineWidth(0.5).stroke();
        doc.x = 36; doc.y = y + alto;
      };
      fila(t.columnas.map((c) => latin(c.titulo)), true);
      for (const f of t.filas) fila(f.map((v, i) => latin(textoCelda(v, t.columnas[i]!, true))), false);
      if (!t.filas.length) { doc.font('Helvetica').fontSize(9).text('Sin registros en el período.', 36); }
      doc.moveDown();
    }
    doc.font('Helvetica').fontSize(8);
    for (const n of m.notas) doc.text(latin(`Nota: ${n}`), 36);
    doc.text(`Generado el ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })} con la Aplicación Ganadera.`, 36);
    doc.end();
  });
}

export async function renderizar(m: ModeloInforme, formato: FormatoInforme): Promise<Buffer> {
  if (formato === 'csv') return Buffer.from(aCsv(m), 'utf8');
  if (formato === 'xlsx') return aXlsx(m);
  return aPdf(m);
}

/** ¿La persona conserva hoy el permiso para este informe en todas sus fincas? (revocación, §17). */
async function accesoVigente(db: Db, usuarioId: string, tipo: string, fincas: string[]): Promise<boolean> {
  for (const f of fincas) {
    try {
      const ctx = await contextoFinca(db, usuarioId, f);
      if (!puedeInforme(permisosEfectivos(ctx.permisos), tipo)) return false;
    } catch { return false; }
  }
  return true;
}

const InformeSalida = z.object({
  id: z.string(), tipo: z.string(), nombre: z.string(), fincas: z.array(z.string()), desde: z.string().nullable(), hasta: z.string().nullable(), formato: z.string(), version: z.number(),
  nombreArchivo: z.string(), tamanoBytes: z.number(), generadoEn: z.string(), disponible: z.boolean(),
});

export function rutasInformes(app: App, { db, correo, config }: Contexto) {
  app.get('/informes/tipos', {
    schema: { tags: ['informes'], response: { 200: z.array(z.object({ tipo: z.string(), nombre: z.string(), clase: z.string(), descripcion: z.string(), usaPeriodo: z.boolean(), fincas: z.array(z.string()) })) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const fincas = await fincasAutorizadas(db, usuarioId);
    const perms = await Promise.all(fincas.map(async (f) => ({ id: f.id, p: permisosEfectivos((await contextoFinca(db, usuarioId, f.id)).permisos) })));
    return TIPOS_INFORME.map((t) => ({ ...t, fincas: perms.filter((x) => puedeInforme(x.p, t.tipo)).map((x) => x.id) })).filter((t) => t.fincas.length > 0);
  });

  app.post('/informes', {
    schema: {
      tags: ['informes'],
      body: z.object({ tipo: z.string().max(60), fincas: z.array(uuid).max(200).optional(), desde: fecha.optional(), hasta: fecha.optional(), formato: z.enum(FORMATOS_INFORME) }),
      response: { 201: InformeSalida },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const t = TIPO_INFORME[b.tipo];
    if (!t) throw invalido('tipo_invalido', 'Tipo de informe desconocido.');
    const p = await periodoPorDefecto(db, usuarioId, b.desde, b.hasta);
    if (p.hasta < p.desde) throw invalido('periodo_invalido', 'La fecha final es anterior a la inicial.');
    const autorizadas = await fincasAutorizadas(db, usuarioId);
    let fincas: string[];
    if (b.fincas?.length) {
      for (const f of b.fincas) if (!autorizadas.some((x) => x.id === f)) throw noEncontrado('Finca no encontrada.');
      if (!(await accesoVigente(db, usuarioId, b.tipo, b.fincas))) throw prohibido('Su rol no permite generar este informe en todas las fincas elegidas.');
      fincas = b.fincas;
    } else {
      fincas = [];
      for (const f of autorizadas) if (await accesoVigente(db, usuarioId, b.tipo, [f.id])) fincas.push(f.id);
      if (!fincas.length) throw prohibido('Su rol no permite generar este informe.');
    }
    fincas.sort();
    const modelo = await modeloInforme(db, usuarioId, b.tipo, fincas, p.desde, p.hasta);
    const archivo = await renderizar(modelo, b.formato);
    const fila = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, fincas[0]!);
      // Versión: cuántas veces generó esta persona el mismo informe (tipo, fincas, período y formato).
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${usuarioId}:${b.tipo}`]);
      const desde = t.usaPeriodo ? p.desde : null;
      const version = Number((await tx.query(
        `SELECT count(*) AS n FROM informe_generado WHERE usuario_id = $1 AND tipo = $2 AND fincas = $3::uuid[] AND desde IS NOT DISTINCT FROM $4::date AND hasta = $5 AND formato = $6`,
        [usuarioId, b.tipo, fincas, desde, p.hasta, b.formato])).rows[0].n) + 1;
      const id = uuidv7();
      const nombre = nombreArchivoInforme(b.tipo, desde, p.hasta, version, b.formato);
      const r = (await tx.query(
        `INSERT INTO informe_generado (id, cuenta_id, usuario_id, tipo, fincas, desde, hasta, formato, version, filtros, nombre_archivo, tamano_bytes, sha256, archivo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [id, ctx.cuentaId, usuarioId, b.tipo, fincas, desde, p.hasta, b.formato, version, JSON.stringify({ fincas: b.fincas ?? 'todas' }), nombre, archivo.length, createHash('sha256').update(archivo).digest('hex'), archivo])).rows[0];
      for (const f of fincas) {
        await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: f, usuarioId, modulo: 'informes', accion: 'generar_informe', entidad: 'informe_generado', entidadId: id, nuevos: { tipo: b.tipo, desde, hasta: p.hasta, formato: b.formato, version, fincas } });
      }
      return r;
    });
    return reply.status(201).send({ id: fila.id, tipo: fila.tipo, nombre: t.nombre, fincas, desde: dia(fila.desde), hasta: dia(fila.hasta), formato: fila.formato, version: fila.version, nombreArchivo: fila.nombre_archivo, tamanoBytes: fila.tamano_bytes, generadoEn: fila.generado_en.toISOString(), disponible: true });
  });

  app.get('/informes', {
    schema: { tags: ['informes'], response: { 200: z.array(InformeSalida) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const filas = (await db.query('SELECT id, tipo, fincas, desde, hasta, formato, version, nombre_archivo, tamano_bytes, generado_en FROM informe_generado WHERE usuario_id = $1 ORDER BY generado_en DESC LIMIT 200', [usuarioId])).rows;
    return Promise.all(filas.map(async (f) => ({
      id: f.id, tipo: f.tipo, nombre: TIPO_INFORME[f.tipo]?.nombre ?? f.tipo, fincas: f.fincas, desde: dia(f.desde), hasta: dia(f.hasta), formato: f.formato, version: f.version,
      nombreArchivo: f.nombre_archivo, tamanoBytes: f.tamano_bytes, generadoEn: f.generado_en.toISOString(), disponible: await accesoVigente(db, usuarioId, f.tipo, f.fincas),
    })));
  });

  app.get('/informes/:id/archivo', {
    schema: { tags: ['informes'], params: z.object({ id: uuid }), response: { 200: z.object({ nombre: z.string(), tipoMime: z.string(), base64: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const f = (await db.query('SELECT * FROM informe_generado WHERE id = $1', [req.params.id])).rows[0];
    if (!f || f.usuario_id !== usuarioId) throw noEncontrado('Informe no encontrado.');
    if (!(await accesoVigente(db, usuarioId, f.tipo, f.fincas))) throw prohibido('Ya no tiene permiso para este informe: su acceso fue revocado o cambió.');
    await auditar(db as never, { cuentaId: f.cuenta_id, fincaId: f.fincas[0], usuarioId, modulo: 'informes', accion: 'descargar_informe', entidad: 'informe_generado', entidadId: f.id });
    return { nombre: f.nombre_archivo, tipoMime: TIPO_MIME[f.formato as FormatoInforme], base64: Buffer.from(f.archivo).toString('base64') };
  });

  app.get('/informes/:id/destinatarios', {
    schema: { tags: ['informes'], params: z.object({ id: uuid }), response: { 200: z.array(z.object({ id: z.string(), nombre: z.string() })) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const f = (await db.query('SELECT * FROM informe_generado WHERE id = $1', [req.params.id])).rows[0];
    if (!f || f.usuario_id !== usuarioId) throw noEncontrado('Informe no encontrado.');
    const personas = (await db.query(`SELECT u.id, u.nombre FROM membresia_cuenta m JOIN usuario u ON u.id = m.usuario_id WHERE m.cuenta_id = $1 AND m.estado = 'activo' AND u.id <> $2 ORDER BY u.nombre`, [f.cuenta_id, usuarioId])).rows;
    const out = [];
    for (const p of personas) if (await accesoVigente(db, p.id, f.tipo, f.fincas)) out.push({ id: p.id, nombre: p.nombre });
    return out;
  });

  /** Aviso por correo a personas autorizadas: el correo no lleva el archivo ni cifras; cada quien lo genera con sus permisos. */
  app.post('/informes/:id/enviar', {
    schema: { tags: ['informes'], params: z.object({ id: uuid }), body: z.object({ destinatarios: z.array(uuid).min(1).max(20) }), response: { 200: z.object({ enviados: z.number() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const f = (await db.query('SELECT * FROM informe_generado WHERE id = $1', [req.params.id])).rows[0];
    if (!f || f.usuario_id !== usuarioId) throw noEncontrado('Informe no encontrado.');
    if (!(await accesoVigente(db, usuarioId, f.tipo, f.fincas))) throw prohibido('Ya no tiene permiso para este informe.');
    const quien = (await db.query('SELECT nombre FROM usuario WHERE id = $1', [usuarioId])).rows[0].nombre;
    let enviados = 0;
    for (const d of [...new Set(req.body.destinatarios)]) {
      if (!(await accesoVigente(db, d, f.tipo, f.fincas))) throw invalido('destinatario_no_autorizado', 'Una de las personas elegidas no tiene permiso para este informe en todas sus fincas.');
    }
    for (const d of [...new Set(req.body.destinatarios)]) {
      const u = (await db.query('SELECT email, nombre FROM usuario WHERE id = $1', [d])).rows[0];
      let estado: 'enviado' | 'error' = 'enviado';
      try {
        await correo.enviar({ para: u.email, asunto: `Informe disponible: ${TIPO_INFORME[f.tipo]?.nombre ?? f.tipo}`,
          texto: `Hola, ${u.nombre}.\n\n${quien} le comparte el informe "${TIPO_INFORME[f.tipo]?.nombre}"${f.desde ? ` del ${fechaDDMMAAAA(dia(f.desde)!)} al ${fechaDDMMAAAA(dia(f.hasta)!)}` : ''}.\nPara verlo, entre a ${config.APP_URL}/informes y genérelo con los mismos filtros; la aplicación verifica sus permisos.\n` });
        enviados++;
      } catch { estado = 'error'; }
      await db.query('INSERT INTO informe_envio (id, informe_id, enviado_por, destinatario_id, estado) VALUES ($1,$2,$3,$4,$5)', [uuidv7(), f.id, usuarioId, d, estado]);
    }
    return { enviados };
  });
}
