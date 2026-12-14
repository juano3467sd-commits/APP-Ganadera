/**
 * Importación de animales y pesajes desde Excel (.xlsx) o CSV (§18).
 * - Vista previa: valida el archivo completo sin escribir nada y muestra errores y conflictos por fila.
 * - Confirmación: vuelve a validar; con cualquier error no aplica nada (todo o nada) y deja la importación como rechazada.
 * - IDE existente en la finca: la persona decide actualizar u omitir; actualizar no toca el historial.
 * - Bitácora: usuario, fecha, archivo (nombre y SHA-256), resultado, cantidades y errores.
 */
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  COLUMNAS_IMPORTACION, MAX_FILAS_IMPORTACION, diaLocal, normalizarIde, mapearEncabezados, normalizarClave, parsearCsv, uuidv7, validarFilaAnimal, validarFilaPesaje,
  type AnimalImportado, type PesajeImportado, type TipoImportacion,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { ErrorApp, invalido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { configCuenta, registrarPesaje } from './animales-servicio';
import { crearAnimal } from './animales';
import { ubicarEnLote, zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const TIPO = z.enum(['animales', 'pesajes']);
const Archivo = z.object({ nombre: z.string().trim().min(1).max(200), base64: z.string().min(1).max(10_000_000) });
const Decision = z.object({ fila: z.number().int().min(2), accion: z.enum(['actualizar', 'omitir', 'registrar']) });
const LIMITE_CUERPO = 12 * 1024 * 1024;

const FilaSalida = z.object({
  fila: z.number(), ide: z.string().nullable(), estado: z.enum(['nuevo', 'conflicto', 'error']), errores: z.array(z.string()), advertencias: z.array(z.string()),
  existente: z.object({ id: z.string(), descripcion: z.string() }).nullable(),
});
const AnalisisSalida = z.object({
  tipo: TIPO, archivo: z.string(), filas: z.number(), nuevos: z.number(), conflictos: z.number(), conErrores: z.number(),
  columnasIgnoradas: z.array(z.string()), detalle: z.array(FilaSalida),
});
type FilaAnalizada = z.infer<typeof FilaSalida> & { datos: AnimalImportado | PesajeImportado | null; animalId?: string; loteId?: string | null; razaId?: string | null };

/** Rechazo completo de una importación (se registra en la bitácora fuera de la transacción revertida). */
class RechazoImportacion extends Error { constructor(public errores: { fila: number; errores: string[] }[], public filas: number) { super('rechazo'); } }

// ---------- Lectura del archivo ----------
function celda(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v !== 'object') return v;
  const o = v as Record<string, any>;
  if ('result' in o) return celda(o.result);
  if (Array.isArray(o.richText)) return o.richText.map((t: { text: string }) => t.text).join('');
  if ('text' in o) return o.text;
  return null;
}

export async function leerArchivo(nombre: string, base64: string): Promise<unknown[][]> {
  const buf = Buffer.from(base64, 'base64');
  if (!buf.length) throw invalido('archivo_vacio', 'El archivo está vacío.');
  const ext = nombre.toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'txt') return parsearCsv(buf.toString('utf8'));
  if (ext !== 'xlsx') throw invalido('formato_no_soportado', 'Use la plantilla en Excel (.xlsx) o un archivo CSV.');
  const libro = new ExcelJS.Workbook();
  try { await libro.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw invalido('archivo_ilegible', 'No se pudo leer el archivo de Excel. Guárdelo de nuevo como .xlsx.'); }
  const hoja = libro.getWorksheet('Datos') ?? libro.worksheets.find((h) => normalizarClave(h.name) !== 'instrucciones');
  if (!hoja) throw invalido('archivo_vacio', 'El archivo no tiene una hoja de datos.');
  const filas: unknown[][] = [];
  hoja.eachRow({ includeEmpty: true }, (fila) => {
    const vals = (fila.values as unknown[]).slice(1).map(celda);
    filas.push(vals);
  });
  return filas;
}

// ---------- Análisis (sin escribir) ----------
export async function analizar(tx: Tx, ctx: ContextoFinca, tipo: TipoImportacion, crudas: unknown[][]) {
  const inicio = crudas.findIndex((f) => f.some((v) => v !== null && String(v).trim() !== ''));
  if (inicio < 0) throw invalido('archivo_vacio', 'El archivo no tiene datos.');
  const { indices, faltantes, desconocidas } = mapearEncabezados(crudas[inicio]!, tipo);
  if (faltantes.length) throw invalido('plantilla_invalida', `Faltan columnas obligatorias: ${faltantes.join(', ')}. Use la plantilla de ${tipo}.`);
  const datos = crudas.slice(inicio + 1).map((f, i) => ({ numero: inicio + i + 2, f })).filter(({ f }) => f.some((v) => v !== null && String(v).trim() !== ''));
  if (!datos.length) throw invalido('archivo_vacio', 'El archivo no tiene filas de datos debajo de los encabezados.');
  if (datos.length > MAX_FILAS_IMPORTACION) throw invalido('archivo_grande', `Máximo ${MAX_FILAS_IMPORTACION} filas por importación.`);
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  const celdas = (f: unknown[]) => Object.fromEntries(Object.entries(indices).map(([k, i]) => [k, f[i] ?? null]));
  const filas: FilaAnalizada[] = [];

  if (tipo === 'animales') {
    const cfg = await configCuenta(tx, ctx.cuentaId);
    const razas = new Map((await tx.query('SELECT id, nombre FROM raza WHERE cuenta_id IS NULL OR cuenta_id = $1', [ctx.cuentaId])).rows.map((r) => [normalizarClave(r.nombre), r.id as string]));
    const lotes = new Map((await tx.query(`SELECT id, codigo FROM lote WHERE finca_id = $1 AND estado = 'activo'`, [ctx.fincaId])).rows.map((r) => [normalizarClave(r.codigo), r.id as string]));
    for (const { numero, f } of datos) {
      const v = validarFilaAnimal(celdas(f), { hoy, ide: { longitudMinima: cfg.ideLongMin, longitudMaxima: cfg.ideLongMax } });
      const d = v.datos;
      const fa: FilaAnalizada = { fila: numero, ide: d?.ide ?? (celdas(f).ide ? String(celdas(f).ide).trim() : null), estado: 'nuevo', errores: [...v.errores], advertencias: [], existente: null, datos: d };
      if (d?.raza) { fa.razaId = razas.get(normalizarClave(d.raza)) ?? null; if (!fa.razaId) fa.errores.push(`Raza: "${d.raza}" no está en el catálogo. Créela primero o deje la celda vacía.`); }
      if (d?.lote) { fa.loteId = lotes.get(normalizarClave(d.lote)) ?? null; if (!fa.loteId) fa.errores.push(`Lote: no hay un lote activo con código "${d.lote}" en esta finca.`); else if (!d.ide) fa.errores.push('Lote: requiere IDE.'); }
      filas.push(fa);
    }
    // Repetidos dentro del archivo
    for (const campo of ['ide', 'rfid'] as const) {
      const grupos = new Map<string, FilaAnalizada[]>();
      for (const fa of filas) { const k = (fa.datos as AnimalImportado | null)?.[campo]; if (k) grupos.set(k, [...(grupos.get(k) ?? []), fa]); }
      for (const [k, g] of grupos) if (g.length > 1) for (const fa of g) fa.errores.push(`${campo === 'ide' ? 'IDE' : 'RFID'} ${k} repetido en el archivo (filas ${g.map((x) => x.fila).join(', ')}).`);
    }
    // Contra la base
    const ides = filas.map((fa) => (fa.datos as AnimalImportado | null)?.ide).filter((x): x is string => !!x);
    const existentes = new Map((await tx.query('SELECT id, finca_id, ide_normalizado, sexo, estado, idv FROM animal WHERE cuenta_id = $1 AND ide_normalizado = ANY($2::text[])', [ctx.cuentaId, ides])).rows.map((r) => [r.ide_normalizado as string, r]));
    const rfids = filas.map((fa) => (fa.datos as AnimalImportado | null)?.rfid).filter((x): x is string => !!x);
    const rfidUsados = new Map((await tx.query(`SELECT rfid, id FROM animal WHERE rfid = ANY($1::text[]) AND estado = 'activo'`, [rfids])).rows.map((r) => [r.rfid as string, r.id as string]));
    for (const fa of filas) {
      const d = fa.datos as AnimalImportado | null;
      if (!d) continue;
      const ex = d.ide ? existentes.get(d.ide) : undefined;
      if (ex) {
        if (ex.finca_id !== ctx.fincaId) fa.errores.push(`IDE ${d.ide}: ya pertenece a un animal de otra finca de la cuenta. Trasládelo con movimientos.`);
        else if (ex.sexo !== d.sexo) fa.errores.push(`IDE ${d.ide}: el animal existente es ${ex.sexo === 'M' ? 'macho' : 'hembra'}; corrija la identidad desde su ficha.`);
        else {
          fa.estado = 'conflicto'; fa.animalId = ex.id;
          fa.existente = { id: ex.id, descripcion: `Ya existe en la finca (${ex.sexo === 'M' ? 'macho' : 'hembra'}, ${ex.estado}${ex.idv ? `, ${ex.idv}` : ''}).` };
          if (d.pesoKg) fa.advertencias.push('Al actualizar no se registra el peso de ingreso: use la importación de pesajes.');
          if (d.lote) fa.advertencias.push('Al actualizar no se cambia el lote: use movimientos.');
        }
      }
      const otro = d.rfid ? rfidUsados.get(d.rfid) : undefined;
      if (otro && otro !== ex?.id) fa.errores.push('RFID: ya está asignado a otro animal activo.');
    }
  } else {
    const ides = [...new Set(datos.map(({ f }) => { const v = celdas(f).ide; return v ? normalizarIde(String(v)) : ''; }).filter(Boolean))];
    const animales = new Map((await tx.query(
      `SELECT id, ide_normalizado, finca_id, estado, fecha_nacimiento FROM animal WHERE cuenta_id = $1 AND ide_normalizado = ANY($2::text[])`, [ctx.cuentaId, ides])).rows.map((r) => [r.ide_normalizado as string, r]));
    const zona = await zonaFinca(tx, ctx.fincaId);
    const previos = (await tx.query(
      `SELECT p.animal_id, p.kg, e.ocurrido_en FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id WHERE p.animal_id = ANY($1::uuid[])`,
      [[...animales.values()].map((a) => a.id)])).rows;
    const previoDe = new Map<string, number>(previos.map((p) => [`${p.animal_id}|${diaLocal(p.ocurrido_en, zona)}`, Number(p.kg)]));
    for (const { numero, f } of datos) {
      const v = validarFilaPesaje(celdas(f), { hoy });
      const d = v.datos;
      const fa: FilaAnalizada = { fila: numero, ide: d?.ide ?? null, estado: 'nuevo', errores: [...v.errores], advertencias: [], existente: null, datos: d };
      if (d) {
        const a = animales.get(d.ide);
        if (!a || a.finca_id !== ctx.fincaId) fa.errores.push(`IDE ${d.ide}: no hay un animal con ese IDE en esta finca.`);
        else if (a.estado !== 'activo') fa.errores.push(`IDE ${d.ide}: el animal está ${a.estado}.`);
        else if (a.fecha_nacimiento && d.fecha < a.fecha_nacimiento.toISOString().slice(0, 10)) fa.errores.push('Fecha: anterior al nacimiento del animal.');
        else {
          fa.animalId = a.id;
          const prev = previoDe.get(`${a.id}|${d.fecha}`);
          if (prev !== undefined) { fa.estado = 'conflicto'; fa.existente = { id: a.id, descripcion: `Ya tiene un pesaje ese día (${prev} kg).` }; }
        }
      }
      filas.push(fa);
    }
    const grupos = new Map<string, FilaAnalizada[]>();
    for (const fa of filas) { const d = fa.datos as PesajeImportado | null; if (d) grupos.set(`${d.ide}|${d.fecha}`, [...(grupos.get(`${d.ide}|${d.fecha}`) ?? []), fa]); }
    for (const g of grupos.values()) if (g.length > 1) for (const fa of g) fa.errores.push(`Pesaje repetido en el archivo para el mismo animal y día (filas ${g.map((x) => x.fila).join(', ')}).`);
  }
  for (const fa of filas) if (fa.errores.length) fa.estado = 'error';
  return { filas, desconocidas };
}

function salidaAnalisis(tipo: TipoImportacion, archivo: string, r: Awaited<ReturnType<typeof analizar>>) {
  return {
    tipo, archivo, filas: r.filas.length, nuevos: r.filas.filter((f) => f.estado === 'nuevo').length,
    conflictos: r.filas.filter((f) => f.estado === 'conflicto').length, conErrores: r.filas.filter((f) => f.estado === 'error').length,
    columnasIgnoradas: r.desconocidas,
    detalle: r.filas.map(({ fila, ide, estado, errores, advertencias, existente }) => ({ fila, ide, estado, errores, advertencias, existente })),
  };
}

function exigirPermisoImportar(ctx: ContextoFinca, tipo: TipoImportacion) {
  // Importación masiva: solo quien edita animales (dirección), y para pesajes además quien puede pesar (D-062).
  exigirEscritura(ctx, 'animales');
  if (tipo === 'pesajes') exigirEscritura(ctx, 'pesajes');
}

// ---------- Aplicación ----------
async function aplicar(tx: Tx, ctx: ContextoFinca, usuarioId: string, tipo: TipoImportacion, filas: FilaAnalizada[], decisiones: Map<number, string>, archivo: string) {
  const motivo = `Importación ${archivo}`;
  let creados = 0, actualizados = 0, omitidos = 0;
  if (tipo === 'animales') {
    const aLote = new Map<string, string[]>();
    for (const fa of filas) {
      const d = fa.datos as AnimalImportado;
      if (fa.estado === 'conflicto') {
        if (decisiones.get(fa.fila) !== 'actualizar') { omitidos++; continue; }
        const a = (await tx.query('SELECT * FROM animal WHERE id = $1 FOR UPDATE', [fa.animalId])).rows[0];
        const cambios: Record<string, unknown> = {};
        if (d.idv !== null) cambios.idv = d.idv;
        if (d.nombre !== null) cambios.nombre = d.nombre;
        if (fa.razaId) cambios.raza_id = fa.razaId;
        if (d.cruce !== null) cambios.cruce = d.cruce;
        if (d.castrado !== null && a.sexo === 'M') cambios.castrado = d.castrado;
        if (d.rfid && !a.rfid) cambios.rfid = d.rfid;
        if (d.fechaNacimiento && !a.fecha_nacimiento) { cambios.fecha_nacimiento = d.fechaNacimiento; cambios.fecha_nacimiento_estimada = d.fechaNacimientoEstimada; }
        const reales = Object.entries(cambios).filter(([k, v]) => String(a[k] instanceof Date ? a[k].toISOString().slice(0, 10) : a[k]) !== String(v));
        if (!reales.length) { omitidos++; continue; }
        const vals: unknown[] = [a.id];
        const sets = reales.map(([k, v]) => { vals.push(v); return `${k} = $${vals.length}`; });
        const { rows } = await tx.query(`UPDATE animal SET ${[...sets, 'version = version + 1', 'actualizado_en = now()'].join(', ')} WHERE id = $1 RETURNING *`, vals);
        await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: 'editar_animal', entidad: 'animal', entidadId: a.id, anteriores: a, nuevos: rows[0], motivo });
        actualizados++;
      } else {
        const id = uuidv7();
        await crearAnimal(tx, ctx, usuarioId, {
          id, ide: d.ide, idv: d.idv, rfid: d.rfid, nombre: d.nombre, sexo: d.sexo, fechaNacimiento: d.fechaNacimiento, fechaNacimientoEstimada: d.fechaNacimientoEstimada,
          razaId: fa.razaId ?? null, cruce: d.cruce, castrado: d.castrado ?? false, origen: d.origen, fechaIngreso: d.fechaIngreso, pesoIngresoKg: d.pesoKg,
        }, motivo);
        if (fa.loteId) { const k = `${fa.loteId}|${d.fechaIngreso}`; aLote.set(k, [...(aLote.get(k) ?? []), id]); }
        creados++;
      }
    }
    for (const [k, ids] of aLote) {
      const [loteId, fecha] = k.split('|') as [string, string];
      await ubicarEnLote(tx, ctx, usuarioId, { loteId, animalIds: ids, ocurridoEn: `${fecha}T12:00:00Z`, motivo });
    }
  } else {
    const ahora = new Date().toISOString();
    for (const fa of filas) {
      const d = fa.datos as PesajeImportado;
      if (fa.estado === 'conflicto' && decisiones.get(fa.fila) !== 'registrar') { omitidos++; continue; }
      await registrarPesaje(tx, ctx, usuarioId, { eventoId: uuidv7(), animalId: fa.animalId!, kg: d.kg, metodo: d.metodo, ocurridoEn: `${d.fecha}T12:00:00Z`, registradoEn: ahora });
      creados++;
    }
  }
  return { creados, actualizados, omitidos };
}

const sha256 = (b64: string) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');

export function rutasImportacion(app: App, { db }: Contexto) {
  app.get('/importaciones/plantilla/:tipo', {
    schema: { tags: ['importacion'], params: z.object({ tipo: TIPO }), response: { 200: z.object({ nombre: z.string(), base64: z.string() }) } },
  }, async (req) => {
    usuarioDe(req);
    const tipo = req.params.tipo;
    const cols = COLUMNAS_IMPORTACION[tipo];
    const libro = new ExcelJS.Workbook();
    const ins = libro.addWorksheet('Instrucciones');
    ins.columns = [{ width: 26 }, { width: 12 }, { width: 80 }, { width: 22 }];
    ins.addRow([`Plantilla de importación de ${tipo}`]).font = { bold: true, size: 14 };
    ins.addRow(['Escriba los datos en la hoja "Datos", una fila por ' + (tipo === 'animales' ? 'animal' : 'pesaje') + ', sin cambiar los encabezados.']);
    ins.addRow(['La importación se valida completa antes de aplicar: si una fila tiene errores no se importa nada.']);
    ins.addRow(['Si un IDE ya existe en la finca, la aplicación le pregunta si actualizar ese animal u omitir la fila. Actualizar no borra su historial.']);
    ins.addRow(['Fechas en formato DD/MM/AAAA. Pesos en kilogramos (se acepta coma decimal).']);
    ins.addRow([]);
    ins.addRow(['Columna', 'Obligatoria', 'Descripción', 'Ejemplo']).font = { bold: true };
    for (const c of cols) ins.addRow([c.encabezado, c.obligatorio ? 'Sí' : 'No', c.ayuda, c.ejemplo]);
    const hoja = libro.addWorksheet('Datos');
    hoja.columns = cols.map((c) => ({ header: c.encabezado, key: c.clave, width: Math.max(12, c.encabezado.length + 4) }));
    hoja.getRow(1).font = { bold: true };
    for (const [i, c] of cols.entries()) if (/fecha/i.test(c.clave)) hoja.getColumn(i + 1).numFmt = '@';
    const buf = Buffer.from(await libro.xlsx.writeBuffer());
    return { nombre: `plantilla-${tipo}.xlsx`, base64: buf.toString('base64') };
  });

  app.post('/fincas/:id/importaciones/vista-previa', {
    bodyLimit: LIMITE_CUERPO,
    schema: { tags: ['importacion'], params: z.object({ id: uuid }), body: z.object({ tipo: TIPO, archivo: Archivo }), response: { 200: AnalisisSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const crudas = await leerArchivo(req.body.archivo.nombre, req.body.archivo.base64);
    // Transacción de solo lectura que se revierte: la vista previa nunca escribe.
    const tx = await db.connect();
    try {
      await tx.query('BEGIN READ ONLY');
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirPermisoImportar(ctx, req.body.tipo);
      return salidaAnalisis(req.body.tipo, req.body.archivo.nombre, await analizar(tx, ctx, req.body.tipo, crudas));
    } finally {
      await tx.query('ROLLBACK').catch(() => {});
      tx.release();
    }
  });

  app.post('/fincas/:id/importaciones', {
    bodyLimit: LIMITE_CUERPO,
    schema: {
      tags: ['importacion'], params: z.object({ id: uuid }),
      body: z.object({ operationId: uuid, tipo: TIPO, archivo: Archivo, decisiones: z.array(Decision).max(MAX_FILAS_IMPORTACION).default([]) }),
      response: { 201: z.object({ id: z.string(), creados: z.number(), actualizados: z.number(), omitidos: z.number(), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const previa = async () => (await db.query('SELECT * FROM importacion WHERE operation_id = $1', [b.operationId])).rows[0];
    const ya = await previa();
    if (ya) {
      if (ya.usuario_id !== usuarioId) throw invalido('operacion_ajena', 'Identificador de operación inválido.');
      return reply.status(201).send({ id: ya.id, creados: ya.creados, actualizados: ya.actualizados, omitidos: ya.omitidos, repetida: true });
    }
    const crudas = await leerArchivo(b.archivo.nombre, b.archivo.base64);
    const hash = sha256(b.archivo.base64);
    const decisiones = new Map(b.decisiones.map((d) => [d.fila, d.accion]));
    let ctxRechazo: ContextoFinca | null = null;
    try {
      const r = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        exigirPermisoImportar(ctx, b.tipo);
        ctxRechazo = ctx;
        const { filas } = await analizar(tx, ctx, b.tipo, crudas);
        const errores = filas.filter((f) => f.errores.length).map((f) => ({ fila: f.fila, errores: f.errores }));
        for (const f of filas.filter((x) => x.estado === 'conflicto')) {
          const d = decisiones.get(f.fila);
          const validas = b.tipo === 'animales' ? ['actualizar', 'omitir'] : ['registrar', 'omitir'];
          if (!d || !validas.includes(d)) errores.push({ fila: f.fila, errores: [`Decida si ${b.tipo === 'animales' ? 'actualizar' : 'registrar'} u omitir esta fila.`] });
        }
        if (errores.length) throw new RechazoImportacion(errores, filas.length);
        const res = await aplicar(tx, ctx, usuarioId, b.tipo, filas, decisiones, b.archivo.nombre);
        const id = uuidv7();
        await tx.query(
          `INSERT INTO importacion (id, cuenta_id, finca_id, tipo, archivo_nombre, archivo_sha256, resultado, filas, creados, actualizados, omitidos, operation_id, usuario_id)
           VALUES ($1,$2,$3,$4,$5,$6,'aplicada',$7,$8,$9,$10,$11,$12)`,
          [id, ctx.cuentaId, ctx.fincaId, b.tipo, b.archivo.nombre, hash, filas.length, res.creados, res.actualizados, res.omitidos, b.operationId, usuarioId]);
        await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'importacion', accion: `importar_${b.tipo}`, entidad: 'importacion', entidadId: id, nuevos: { archivo: b.archivo.nombre, sha256: hash, filas: filas.length, ...res }, operationId: b.operationId });
        return { id, ...res };
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      if ((e as { code?: string }).code === '23505' && (await previa())) {
        const p = await previa();
        return reply.status(201).send({ id: p.id, creados: p.creados, actualizados: p.actualizados, omitidos: p.omitidos, repetida: true });
      }
      if (!(e instanceof RechazoImportacion) || !ctxRechazo) throw e;
      const c = ctxRechazo as ContextoFinca;
      const id = uuidv7();
      await db.query(
        `INSERT INTO importacion (id, cuenta_id, finca_id, tipo, archivo_nombre, archivo_sha256, resultado, filas, errores, usuario_id)
         VALUES ($1,$2,$3,$4,$5,$6,'rechazada',$7,$8,$9)`,
        [id, c.cuentaId, c.fincaId, b.tipo, b.archivo.nombre, hash, e.filas, JSON.stringify(e.errores.slice(0, 500)), usuarioId]);
      throw new ErrorApp(422, 'importacion_invalida', `No se importó nada: ${e.errores.length} filas con errores o sin decisión. Corrija el archivo y vuelva a intentarlo.`, { errores: e.errores.slice(0, 500) });
    }
  });

  app.get('/fincas/:id/importaciones', {
    schema: {
      tags: ['importacion'], params: z.object({ id: uuid }),
      response: { 200: z.array(z.object({ id: z.string(), tipo: z.string(), archivo: z.string(), resultado: z.string(), filas: z.number(), creados: z.number(), actualizados: z.number(), omitidos: z.number(), errores: z.number(), usuario: z.string(), creadoEn: z.string() })) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'animales', 'leer');
    const { rows } = await db.query(
      `SELECT i.*, u.nombre AS usuario FROM importacion i JOIN usuario u ON u.id = i.usuario_id WHERE i.finca_id = $1 ORDER BY i.creado_en DESC LIMIT 50`, [ctx.fincaId]);
    return rows.map((r) => ({
      id: r.id, tipo: r.tipo, archivo: r.archivo_nombre, resultado: r.resultado, filas: r.filas, creados: r.creados, actualizados: r.actualizados, omitidos: r.omitidos,
      errores: Array.isArray(r.errores) ? r.errores.length : 0, usuario: r.usuario, creadoEn: r.creado_en.toISOString(),
    }));
  });
}
