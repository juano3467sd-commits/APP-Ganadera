/** Rutas de potreros, lotes, mantenimientos y aforos (§7). Permiso: potreros_lotes (leer / editar) por finca. */
import { z } from 'zod';
import {
  AFORO_NOTA, calcularAforo, calcularCarga, gdpHistorial, redondear, uuidv7,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura } from '../comun/acceso';
import { exigirSinPendientes, movimientoDirecto } from './movimientos-servicio';
import {
  animalesDeLote, asignarPotrero, cargaDeLote, cerrarLote, crearLote, exigirFechaValida, kgPorUgg, loteEnFinca, num,
  potreroEnFinca, resumenPotrero, retirarDeLote, sacarDePotrero, ubicarEnLote, ultimosPesos,
} from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const fechaHora = z.string().datetime({ offset: true });
const codigo = z.string().trim().min(1).max(20);
const nombre = z.string().trim().min(1).max(80);
const sistema = z.enum(['cria', 'levante', 'ceba', 'mixto', 'otro']);
export const MotivoTipo = z.enum(['rotacion', 'separacion_desempeno', 'cuarentena', 'parto', 'preparto', 'destete', 'sanitario', 'reproductivo', 'alimentario', 'salida_temporal', 'entrada_temporal', 'transferencia', 'manejo', 'otro']);

const CapacidadSalida = z.object({
  maximo: z.number(), unidad: z.enum(['ugg', 'animales']), actual: z.number().nullable(), porcentaje: z.number().nullable(), excede: z.boolean(), limitacion: z.string().nullable(),
}).nullable();
const CargaSalida = z.object({ animales: z.number(), animalesConPeso: z.number(), ugg: z.number().nullable(), uggParcial: z.boolean() });
const PotreroSalida = z.object({
  id: z.string(), fincaId: z.string(), codigo: z.string(), nombre: z.string(), areaHa: z.number().nullable(), tipoPasto: z.string().nullable(),
  metodoCapacidad: z.string().nullable(), capacidadValor: z.number().nullable(), diasOcupacion: z.number().nullable(), diasDescanso: z.number().nullable(),
  estado: z.string(), observaciones: z.string().nullable(), version: z.number(),
  loteActual: z.object({ id: z.string(), codigo: z.string(), nombre: z.string(), entrada: z.string() }).nullable(),
  carga: CargaSalida, capacidad: CapacidadSalida, capacidadLimitacion: z.string().nullable(),
  rotacion: z.object({
    situacion: z.string(), salidaSugerida: z.string().nullable(), disponibleDesde: z.string().nullable(), diasEnSituacion: z.number().nullable(), vencida: z.boolean(), explicacion: z.string(),
  }),
  ultimoAforo: z.object({ id: z.string(), fecha: z.string(), resultados: z.unknown() }).nullable(),
});

const PotreroEntrada = z.object({
  codigo, nombre,
  areaHa: z.number().positive().max(100000).nullish(),
  tipoPasto: z.string().trim().max(120).nullish(),
  metodoCapacidad: z.enum(['ugg_ha', 'ha_animal', 'animales']).nullish(),
  capacidadValor: z.number().positive().max(100000).nullish(),
  diasOcupacion: z.number().int().min(1).max(365).nullish(),
  diasDescanso: z.number().int().min(1).max(365).nullish(),
  observaciones: z.string().max(2000).nullish(),
});

function validarCapacidad(b: { metodoCapacidad?: string | null; capacidadValor?: number | null }) {
  if ((b.metodoCapacidad == null) !== (b.capacidadValor == null)) {
    throw invalido('capacidad_incompleta', 'Indique el método de capacidad y su valor, o ninguno de los dos.');
  }
}

export async function rutasPotrerosLotes(app: App, { db }: Contexto) {
  // ------------------------------------------------------------ Potreros
  app.get('/fincas/:id/potreros', {
    schema: { tags: ['potreros'], params: z.object({ id: uuid }), querystring: z.object({ incluirInactivos: z.coerce.boolean().default(false) }), response: { 200: z.array(PotreroSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'potreros_lotes', 'leer');
    const kg = await kgPorUgg(db, ctx.cuentaId);
    const { rows } = await db.query(`SELECT * FROM potrero WHERE finca_id = $1 AND ($2 OR estado <> 'inactivo') ORDER BY upper(codigo)`, [ctx.fincaId, req.query.incluirInactivos]);
    return Promise.all(rows.map((p) => resumenPotrero(db, p, kg)));
  });

  app.post('/fincas/:id/potreros', {
    schema: { tags: ['potreros'], params: z.object({ id: uuid }), body: PotreroEntrada.extend({ id: uuid.optional() }), response: { 201: PotreroSalida } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    validarCapacidad(b);
    const fila = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'potreros_lotes');
      const dup = await tx.query('SELECT 1 FROM potrero WHERE finca_id = $1 AND upper(codigo) = upper($2)', [ctx.fincaId, b.codigo]);
      if (dup.rowCount) throw conflicto('codigo_duplicado', `Ya existe un potrero con el código ${b.codigo} en esta finca.`);
      const id = b.id ?? uuidv7();
      const { rows } = await tx.query(
        `INSERT INTO potrero (id, cuenta_id, finca_id, codigo, nombre, area_ha, tipo_pasto, metodo_capacidad, capacidad_valor, dias_ocupacion, dias_descanso, observaciones, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [id, ctx.cuentaId, ctx.fincaId, b.codigo, b.nombre, b.areaHa ?? null, b.tipoPasto ?? null, b.metodoCapacidad ?? null, b.capacidadValor ?? null,
          b.diasOcupacion ?? null, b.diasDescanso ?? null, b.observaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'crear_potrero', entidad: 'potrero', entidadId: id, nuevos: rows[0] });
      return rows[0];
    });
    return reply.status(201).send(await resumenPotrero(db, fila, await kgPorUgg(db, fila.cuenta_id)));
  });

  app.patch('/potreros/:id', {
    schema: {
      tags: ['potreros'], params: z.object({ id: uuid }),
      body: PotreroEntrada.partial().extend({ version: z.number().int(), estado: z.enum(['activo', 'mantenimiento', 'inactivo']).optional() }),
      response: { 200: PotreroSalida },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const fila = await enTransaccion(db, async (tx) => {
      const p = await potreroEnFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Potrero no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      if (p.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó el potrero. Revise los datos actuales.');
      const mapa: Record<string, string> = {
        codigo: 'codigo', nombre: 'nombre', areaHa: 'area_ha', tipoPasto: 'tipo_pasto', metodoCapacidad: 'metodo_capacidad', capacidadValor: 'capacidad_valor',
        diasOcupacion: 'dias_ocupacion', diasDescanso: 'dias_descanso', observaciones: 'observaciones', estado: 'estado',
      };
      const final = {
        metodoCapacidad: b.metodoCapacidad !== undefined ? b.metodoCapacidad : p.metodo_capacidad,
        capacidadValor: b.capacidadValor !== undefined ? b.capacidadValor : num(p.capacidad_valor),
      };
      validarCapacidad(final);
      if (b.codigo && b.codigo.toUpperCase() !== p.codigo.toUpperCase()) {
        const dup = await tx.query('SELECT 1 FROM potrero WHERE finca_id = $1 AND upper(codigo) = upper($2) AND id <> $3', [p.finca_id, b.codigo, p.id]);
        if (dup.rowCount) throw conflicto('codigo_duplicado', `Ya existe un potrero con el código ${b.codigo} en esta finca.`);
      }
      if (b.estado === 'inactivo') {
        const ocupado = await tx.query('SELECT 1 FROM ocupacion_potrero WHERE potrero_id = $1 AND salida IS NULL', [p.id]);
        if (ocupado.rowCount) throw conflicto('potrero_ocupado', 'No se puede inactivar un potrero ocupado. Primero saque el lote.');
      }
      const sets: string[] = []; const vals: unknown[] = [p.id];
      for (const [k, col] of Object.entries(mapa)) {
        const v = (b as Record<string, unknown>)[k];
        if (v === undefined) continue;
        vals.push(v); sets.push(`${col} = $${vals.length}`);
      }
      if (!sets.length) throw invalido('sin_cambios', 'No se indicaron cambios.');
      const { rows } = await tx.query(`UPDATE potrero SET ${sets.join(', ')}, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING *`, vals);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'editar_potrero', entidad: 'potrero', entidadId: p.id, anteriores: p, nuevos: rows[0] });
      return rows[0];
    });
    return resumenPotrero(db, fila, await kgPorUgg(db, fila.cuenta_id));
  });

  app.get('/potreros/:id', {
    schema: {
      tags: ['potreros'], params: z.object({ id: uuid }),
      response: {
        200: PotreroSalida.extend({
          ocupaciones: z.array(z.object({ id: z.string(), loteId: z.string(), loteCodigo: z.string(), entrada: z.string(), salida: z.string().nullable(), dias: z.number(), animalesEntrada: z.number(), descansoPrevioDias: z.number().nullable() })),
          mantenimientos: z.array(z.object({ id: z.string(), tipo: z.string(), descripcion: z.string().nullable(), fechaProgramada: z.string(), fechaRealizada: z.string().nullable(), responsable: z.string().nullable(), estado: z.string(), observaciones: z.string().nullable(), version: z.number() })),
          aforos: z.array(z.object({ id: z.string(), fecha: z.string(), muestrasKg: z.array(z.number()), areaMarcoM2: z.number(), porcentajeMs: z.number(), porcentajeUtilizacion: z.number(), resultados: z.unknown(), observaciones: z.string().nullable() })),
        }),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const p = await potreroEnFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Potrero no encontrado.'); });
    exigir(ctx, 'potreros_lotes', 'leer');
    const resumen = await resumenPotrero(db, p, await kgPorUgg(db, ctx.cuentaId));
    const oc = (await db.query(
      `SELECT o.*, l.codigo AS lote_codigo FROM ocupacion_potrero o JOIN lote l ON l.id = o.lote_id WHERE o.potrero_id = $1 ORDER BY o.entrada DESC LIMIT 200`, [p.id])).rows;
    const DIA = 86_400_000;
    const ocupaciones = oc.map((o, i) => {
      const anterior = oc[i + 1];
      const fin = o.salida ?? new Date();
      return {
        id: o.id, loteId: o.lote_id, loteCodigo: o.lote_codigo, entrada: o.entrada.toISOString(), salida: o.salida ? o.salida.toISOString() : null,
        dias: Math.floor((fin.getTime() - o.entrada.getTime()) / DIA), animalesEntrada: o.animales_entrada,
        descansoPrevioDias: anterior?.salida ? Math.floor((o.entrada.getTime() - anterior.salida.getTime()) / DIA) : null,
      };
    });
    const mant = (await db.query('SELECT * FROM mantenimiento_potrero WHERE potrero_id = $1 ORDER BY fecha_programada DESC, creado_en DESC LIMIT 200', [p.id])).rows;
    const af = (await db.query('SELECT * FROM aforo WHERE potrero_id = $1 ORDER BY fecha DESC, creado_en DESC LIMIT 50', [p.id])).rows;
    const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
    return {
      ...resumen, ocupaciones,
      mantenimientos: mant.map((m) => ({ id: m.id, tipo: m.tipo, descripcion: m.descripcion, fechaProgramada: d(m.fecha_programada)!, fechaRealizada: d(m.fecha_realizada), responsable: m.responsable, estado: m.estado, observaciones: m.observaciones, version: m.version })),
      aforos: af.map((a) => ({ id: a.id, fecha: d(a.fecha)!, muestrasKg: a.muestras_kg.map(Number), areaMarcoM2: Number(a.area_marco_m2), porcentajeMs: Number(a.porcentaje_ms), porcentajeUtilizacion: Number(a.porcentaje_utilizacion), resultados: a.resultados, observaciones: a.observaciones })),
    };
  });

  // ------------------------------------------------------------ Mantenimiento
  app.post('/potreros/:id/mantenimientos', {
    schema: {
      tags: ['potreros'], params: z.object({ id: uuid }),
      body: z.object({
        tipo: z.enum(['fumigacion', 'limpieza', 'corte', 'fertilizacion', 'aplicacion', 'otro']), descripcion: z.string().trim().max(500).nullish(),
        fechaProgramada: fecha, responsable: z.string().trim().max(120).nullish(), observaciones: z.string().max(2000).nullish(),
        estado: z.enum(['programado', 'en_proceso', 'realizado']).default('programado'), fechaRealizada: fecha.nullish(),
      }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    if ((b.estado === 'realizado') !== !!b.fechaRealizada) throw invalido('fecha_realizada', 'Un mantenimiento realizado requiere la fecha de realización (y solo ese estado la lleva).');
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const p = await potreroEnFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Potrero no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      await tx.query(
        `INSERT INTO mantenimiento_potrero (id, cuenta_id, finca_id, potrero_id, tipo, descripcion, fecha_programada, fecha_realizada, responsable, estado, observaciones, autor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id, ctx.cuentaId, ctx.fincaId, p.id, b.tipo, b.descripcion ?? null, b.fechaProgramada, b.fechaRealizada ?? null, b.responsable ?? null, b.estado, b.observaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'registrar_mantenimiento', entidad: 'mantenimiento_potrero', entidadId: id, nuevos: b });
    });
    return reply.status(201).send({ id });
  });

  app.patch('/mantenimientos/:id', {
    schema: {
      tags: ['potreros'], params: z.object({ id: uuid }),
      body: z.object({ version: z.number().int(), estado: z.enum(['programado', 'en_proceso', 'realizado', 'cancelado']), fechaRealizada: fecha.nullish(), observaciones: z.string().max(2000).nullish(), responsable: z.string().trim().max(120).nullish() }),
      response: { 200: z.object({ id: z.string(), estado: z.string(), version: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const m = (await tx.query('SELECT * FROM mantenimiento_potrero WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!m) throw noEncontrado('Mantenimiento no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, m.finca_id).catch(() => { throw noEncontrado('Mantenimiento no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      if (m.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó este mantenimiento.');
      if (m.estado === 'realizado' || m.estado === 'cancelado') throw conflicto('mantenimiento_cerrado', `El mantenimiento ya está ${m.estado}.`);
      if (b.estado === 'realizado' && !b.fechaRealizada) throw invalido('fecha_realizada', 'Indique la fecha en que se realizó.');
      const fechaReal = b.estado === 'realizado' ? b.fechaRealizada : null;
      const { rows } = await tx.query(
        `UPDATE mantenimiento_potrero SET estado = $2, fecha_realizada = $3, observaciones = COALESCE($4, observaciones), responsable = COALESCE($5, responsable),
           version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING version`,
        [m.id, b.estado, fechaReal, b.observaciones ?? null, b.responsable ?? null]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'actualizar_mantenimiento', entidad: 'mantenimiento_potrero', entidadId: m.id, anteriores: { estado: m.estado }, nuevos: { estado: b.estado, fechaRealizada: fechaReal } });
      return { id: m.id, estado: b.estado, version: rows[0].version };
    });
  });

  // ------------------------------------------------------------ Aforo
  app.post('/potreros/:id/aforos', {
    schema: {
      tags: ['potreros'], params: z.object({ id: uuid }),
      body: z.object({
        fecha, muestrasKg: z.array(z.number().min(0).max(100)).min(3).max(100), areaMarcoM2: z.number().positive().max(100),
        porcentajeMateriaSeca: z.number().positive().max(100), porcentajeUtilizacion: z.number().positive().max(100),
        consumoPorcentajePv: z.number().positive().max(10).default(3), diasOcupacion: z.number().int().min(1).max(365).nullish(),
        observaciones: z.string().max(2000).nullish(),
      }),
      response: { 201: z.object({ id: z.string(), resultados: z.unknown(), nota: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    if (b.fecha > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw invalido('fecha_futura', 'La fecha del aforo no puede estar en el futuro.');
    const r = await enTransaccion(db, async (tx) => {
      const p = await potreroEnFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Potrero no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      if (!p.area_ha) throw invalido('potrero_sin_area', 'Registre el área del potrero antes de hacer un aforo.');
      const kg = await kgPorUgg(tx, ctx.cuentaId);
      const o = (await tx.query('SELECT lote_id FROM ocupacion_potrero WHERE potrero_id = $1 AND salida IS NULL', [p.id])).rows[0];
      const carga = o ? await cargaDeLote(tx, o.lote_id, kg) : null;
      const dias = b.diasOcupacion ?? p.dias_ocupacion ?? null;
      const calc = calcularAforo({
        muestrasKg: b.muestrasKg, areaMarcoM2: b.areaMarcoM2, porcentajeMateriaSeca: b.porcentajeMateriaSeca, porcentajeUtilizacion: b.porcentajeUtilizacion,
        areaHa: Number(p.area_ha), consumoPorcentajePv: b.consumoPorcentajePv, kgPorUgg: kg, diasOcupacion: dias, uggLote: carga?.ugg ?? null,
      });
      if (!calc.ok) throw invalido('aforo_invalido', calc.limitacion);
      const resultados = { ...calc.valor, uggLote: carga?.ugg ?? null, uggLoteParcial: carga?.uggParcial ?? null, estimacion: true };
      const id = uuidv7();
      await tx.query(
        `INSERT INTO aforo (id, cuenta_id, finca_id, potrero_id, fecha, muestras_kg, area_marco_m2, porcentaje_ms, porcentaje_utilizacion, consumo_porcentaje_pv, dias_ocupacion, area_ha, kg_por_ugg, resultados, observaciones, autor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [id, ctx.cuentaId, ctx.fincaId, p.id, b.fecha, b.muestrasKg, b.areaMarcoM2, b.porcentajeMateriaSeca, b.porcentajeUtilizacion, b.consumoPorcentajePv, dias, p.area_ha, kg, JSON.stringify(resultados), b.observaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'registrar_aforo', entidad: 'aforo', entidadId: id, nuevos: { ...b, resultados } });
      return { id, resultados };
    });
    return reply.status(201).send({ ...r, nota: AFORO_NOTA });
  });

  // ------------------------------------------------------------ Lotes
  const LoteResumen = z.object({
    id: z.string(), fincaId: z.string(), codigo: z.string(), nombre: z.string(), sistema: z.string(), estado: z.string(),
    cerradoEn: z.string().nullable(), cerradoMotivo: z.string().nullable(), observaciones: z.string().nullable(), version: z.number(),
    potrero: z.object({ id: z.string(), codigo: z.string(), nombre: z.string(), entrada: z.string() }).nullable(),
    carga: CargaSalida, pesoPromedioKg: z.number().nullable(),
  });
  async function resumenLote(l: Record<string, any>, kg: number) {
    const o = (await db.query(
      `SELECT o.entrada, p.id, p.codigo, p.nombre FROM ocupacion_potrero o JOIN potrero p ON p.id = o.potrero_id WHERE o.lote_id = $1 AND o.salida IS NULL`, [l.id])).rows[0];
    const carga = l.estado === 'activo' ? await cargaDeLote(db, l.id, kg) : calcularCarga({ animales: 0, pesos: [] }, kg);
    return {
      id: l.id, fincaId: l.finca_id, codigo: l.codigo, nombre: l.nombre, sistema: l.sistema, estado: l.estado,
      cerradoEn: l.cerrado_en ? l.cerrado_en.toISOString() : null, cerradoMotivo: l.cerrado_motivo, observaciones: l.observaciones, version: l.version,
      potrero: o ? { id: o.id, codigo: o.codigo, nombre: o.nombre, entrada: o.entrada.toISOString() } : null,
      carga, pesoPromedioKg: carga.ugg !== null && carga.animalesConPeso ? redondear((carga.ugg * kg) / carga.animalesConPeso, 1) : null,
    };
  }

  app.get('/fincas/:id/lotes', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), querystring: z.object({ estado: z.enum(['activo', 'cerrado', 'todos']).default('activo') }), response: { 200: z.array(LoteResumen) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'potreros_lotes', 'leer');
    const kg = await kgPorUgg(db, ctx.cuentaId);
    const { rows } = await db.query(`SELECT * FROM lote WHERE finca_id = $1 AND ($2 = 'todos' OR estado = $2) ORDER BY estado, upper(codigo)`, [ctx.fincaId, req.query.estado]);
    return Promise.all(rows.map((l) => resumenLote(l, kg)));
  });

  app.post('/fincas/:id/lotes', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ id: uuid.optional(), codigo, nombre, sistema, observaciones: z.string().max(2000).nullish() }), response: { 201: LoteResumen } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const l = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'potreros_lotes');
      return crearLote(tx, ctx, usuarioId, req.body);
    });
    return reply.status(201).send(await resumenLote(l, await kgPorUgg(db, l.cuenta_id)));
  });

  app.get('/lotes/:id', {
    schema: {
      tags: ['lotes'], params: z.object({ id: uuid }),
      response: {
        200: LoteResumen.extend({
          animales: z.array(z.object({ id: z.string(), ide: z.string().nullable(), idv: z.string().nullable(), sexo: z.string(), desde: z.string(), ultimoPesoKg: z.number().nullable(), gdpAcumulada: z.number().nullable() })),
          indicadores: z.object({
            machos: z.number(), hembras: z.number(), conPeso: z.number(), conGdp: z.number(),
            gdpPromedio: z.number().nullable(), gdpLimitacion: z.string().nullable(),
          }),
          origenes: z.array(z.object({ loteId: z.string(), codigo: z.string(), tipo: z.string(), ocurridoEn: z.string() })),
          derivados: z.array(z.object({ loteId: z.string(), codigo: z.string(), tipo: z.string(), ocurridoEn: z.string() })),
          ocupaciones: z.array(z.object({ potreroId: z.string(), potreroCodigo: z.string(), entrada: z.string(), salida: z.string().nullable() })),
        }),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const l = await loteEnFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioId, l.finca_id).catch(() => { throw noEncontrado('Lote no encontrado.'); });
    exigir(ctx, 'potreros_lotes', 'leer');
    const kg = await kgPorUgg(db, ctx.cuentaId);
    const base = await resumenLote(l, kg);
    const filas = (await db.query(
      `SELECT a.id, a.ide, a.idv, a.sexo, pl.desde FROM pertenencia_lote pl JOIN animal a ON a.id = pl.animal_id
        WHERE pl.lote_id = $1 AND pl.hasta IS NULL ORDER BY a.ide_normalizado`, [l.id])).rows;
    const ids = filas.map((f) => f.id);
    const pesos = await ultimosPesos(db, ids);
    const hist = ids.length ? (await db.query<{ animal_id: string; kg: string; dia: string }>(
      `SELECT p.animal_id, p.kg, to_char(e.ocurrido_en AT TIME ZONE f.zona_horaria, 'YYYY-MM-DD') AS dia
         FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id JOIN finca f ON f.id = e.finca_id
        WHERE p.animal_id = ANY($1::uuid[]) ORDER BY e.ocurrido_en`, [ids])).rows : [];
    const porAnimal = new Map<string, { kg: number; fecha: string }[]>();
    for (const h of hist) {
      const arr = porAnimal.get(h.animal_id) ?? [];
      arr.push({ kg: Number(h.kg), fecha: h.dia });
      porAnimal.set(h.animal_id, arr);
    }
    const animales = filas.map((f) => {
      const g = gdpHistorial(porAnimal.get(f.id) ?? []);
      return { id: f.id, ide: f.ide, idv: f.idv, sexo: f.sexo, desde: f.desde.toISOString(), ultimoPesoKg: pesos.get(f.id) ?? null, gdpAcumulada: g.ok ? redondear(g.valor.acumulada, 3) : null };
    });
    const gdps = animales.map((a) => a.gdpAcumulada).filter((x): x is number => x !== null);
    const gdpPromedio = gdps.length ? redondear(gdps.reduce((s, x) => s + x, 0) / gdps.length, 3) : null;
    const gdpLimitacion = !animales.length ? 'El lote no tiene animales.'
      : !gdps.length ? 'Ningún animal tiene dos pesajes en fechas distintas.'
        : gdps.length < animales.length ? `Promedio de ${gdps.length} de ${animales.length} animales: los demás no tienen pesajes suficientes.` : null;
    const rel = async (sql: string) => (await db.query(sql, [l.id])).rows.map((r) => ({ loteId: r.id, codigo: r.codigo, tipo: r.tipo, ocurridoEn: r.ocurrido_en.toISOString() }));
    const origenes = await rel('SELECT lo.tipo, lo.ocurrido_en, x.id, x.codigo FROM lote_origen lo JOIN lote x ON x.id = lo.origen_lote_id WHERE lo.lote_id = $1 ORDER BY x.codigo');
    const derivados = await rel('SELECT lo.tipo, lo.ocurrido_en, x.id, x.codigo FROM lote_origen lo JOIN lote x ON x.id = lo.lote_id WHERE lo.origen_lote_id = $1 ORDER BY x.codigo');
    const oc = (await db.query(
      `SELECT o.potrero_id, p.codigo, o.entrada, o.salida FROM ocupacion_potrero o JOIN potrero p ON p.id = o.potrero_id WHERE o.lote_id = $1 ORDER BY o.entrada DESC LIMIT 100`, [l.id])).rows;
    return {
      ...base, animales,
      indicadores: { machos: animales.filter((a) => a.sexo === 'M').length, hembras: animales.filter((a) => a.sexo === 'H').length, conPeso: pesos.size, conGdp: gdps.length, gdpPromedio, gdpLimitacion },
      origenes, derivados,
      ocupaciones: oc.map((o) => ({ potreroId: o.potrero_id, potreroCodigo: o.codigo, entrada: o.entrada.toISOString(), salida: o.salida ? o.salida.toISOString() : null })),
    };
  });

  app.patch('/lotes/:id', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), nombre: nombre.optional(), sistema: sistema.optional(), observaciones: z.string().max(2000).nullish() }), response: { 200: z.object({ id: z.string(), version: z.number() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const l = await loteEnFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, l.finca_id).catch(() => { throw noEncontrado('Lote no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      if (l.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó el lote.');
      if (l.estado !== 'activo') throw conflicto('lote_cerrado', 'El lote está cerrado.');
      const { rows } = await tx.query(
        `UPDATE lote SET nombre = COALESCE($2, nombre), sistema = COALESCE($3, sistema), observaciones = CASE WHEN $5 THEN $4 ELSE observaciones END, version = version + 1 WHERE id = $1 RETURNING *`,
        [l.id, b.nombre ?? null, b.sistema ?? null, b.observaciones ?? null, b.observaciones !== undefined]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'editar_lote', entidad: 'lote', entidadId: l.id, anteriores: l, nuevos: rows[0] });
      return { id: l.id, version: rows[0].version };
    });
  });

  const conLote = async <T>(loteId: string, usuarioId: string, fn: (tx: Parameters<Parameters<typeof enTransaccion>[1]>[0], ctx: Awaited<ReturnType<typeof contextoFinca>>) => Promise<T>) =>
    enTransaccion(db, async (tx) => {
      const l = await loteEnFinca(tx, loteId);
      const ctx = await contextoFinca(tx, usuarioId, l.finca_id).catch(() => { throw noEncontrado('Lote no encontrado.'); });
      exigirEscritura(ctx, 'potreros_lotes');
      return fn(tx, ctx);
    });

  app.post('/lotes/:id/animales', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ animalIds: z.array(uuid).min(1).max(1000), ocurridoEn: fechaHora, motivoTipo: MotivoTipo.default('manejo'), motivo: z.string().trim().max(500).nullish() }), response: { 200: z.object({ loteId: z.string(), animales: z.number(), movimientoId: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      const r = await movimientoDirecto(tx, ctx, usuarioId, { tipo: 'cambio_lote', animalIds: req.body.animalIds, loteDestinoId: req.params.id, motivoTipo: req.body.motivoTipo, motivo: req.body.motivo, ocurridoEn: req.body.ocurridoEn });
      return { loteId: req.params.id, animales: new Set(req.body.animalIds).size, movimientoId: r.movimientoId };
    });
  });

  app.post('/lotes/:id/retirar', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ animalIds: z.array(uuid).min(1).max(1000), ocurridoEn: fechaHora, motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ loteId: z.string(), animales: z.number(), movimientoId: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      const r = await movimientoDirecto(tx, ctx, usuarioId, { tipo: 'retiro_lote', loteOrigenId: req.params.id, animalIds: req.body.animalIds, motivoTipo: 'otro', motivo: req.body.motivo, ocurridoEn: req.body.ocurridoEn });
      return { loteId: req.params.id, animales: new Set(req.body.animalIds).size, movimientoId: r.movimientoId };
    });
  });

  app.post('/lotes/:id/potrero', {
    schema: {
      tags: ['lotes'], params: z.object({ id: uuid }),
      body: z.object({ potreroId: uuid, ocurridoEn: fechaHora, confirmarAdvertencias: z.boolean().default(false), motivoTipo: MotivoTipo.default('rotacion'), motivo: z.string().trim().max(500).nullish() }),
      response: { 200: z.object({ movimientoId: z.string(), ocupacionId: z.string(), advertencias: z.array(z.string()), capacidad: CapacidadSalida }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      const r = await movimientoDirecto(tx, ctx, usuarioId, { tipo: 'cambio_potrero', loteOrigenId: req.params.id, potreroDestinoId: req.body.potreroId, motivoTipo: req.body.motivoTipo, motivo: req.body.motivo, ocurridoEn: req.body.ocurridoEn, confirmarAdvertencias: req.body.confirmarAdvertencias });
      return r as typeof r & { ocupacionId: string; capacidad: null };
    });
  });

  app.post('/lotes/:id/salida-potrero', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ ocurridoEn: fechaHora, motivoTipo: MotivoTipo.default('rotacion'), motivo: z.string().trim().max(500).nullish() }), response: { 200: z.object({ potreroId: z.string(), movimientoId: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      const potrero = (await tx.query('SELECT potrero_id FROM ocupacion_potrero WHERE lote_id = $1 AND salida IS NULL', [req.params.id])).rows[0];
      const r = await movimientoDirecto(tx, ctx, usuarioId, { tipo: 'salida_potrero', loteOrigenId: req.params.id, motivoTipo: req.body.motivoTipo, motivo: req.body.motivo, ocurridoEn: req.body.ocurridoEn });
      return { potreroId: potrero.potrero_id as string, movimientoId: r.movimientoId };
    });
  });

  app.post('/lotes/:id/cerrar', {
    schema: { tags: ['lotes'], params: z.object({ id: uuid }), body: z.object({ ocurridoEn: fechaHora, motivo: z.enum(['vacio', 'otro']).default('vacio') }), response: { 200: z.object({ id: z.string(), estado: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      exigirFechaValida(req.body.ocurridoEn);
      await cerrarLote(tx, ctx, usuarioId, { loteId: req.params.id, ...req.body });
      return { id: req.params.id, estado: 'cerrado' };
    });
  });

  /** División: crea lotes nuevos con parte de los animales; conserva la genealogía del lote y la historia individual. */
  app.post('/lotes/:id/dividir', {
    schema: {
      tags: ['lotes'], params: z.object({ id: uuid }),
      body: z.object({
        ocurridoEn: fechaHora, motivo: z.string().trim().max(500).nullish(),
        nuevos: z.array(z.object({ codigo, nombre, sistema: sistema.optional(), animalIds: z.array(uuid).min(1) })).min(1).max(20),
      }),
      response: { 200: z.object({ nuevos: z.array(z.object({ id: z.string(), codigo: z.string(), animales: z.number() })), origenCerrado: z.boolean() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return conLote(req.params.id, usuarioId, async (tx, ctx) => {
      exigirFechaValida(b.ocurridoEn);
      const origen = await loteEnFinca(tx, req.params.id, true);
      if (origen.estado !== 'activo') throw conflicto('lote_cerrado', 'El lote está cerrado.');
      const actuales = new Set(await animalesDeLote(tx, origen.id));
      const vistos = new Set<string>();
      for (const n of b.nuevos) for (const a of n.animalIds) {
        if (!actuales.has(a)) throw invalido('animal_fuera_de_lote', 'Algún animal seleccionado no pertenece al lote que se divide.');
        if (vistos.has(a)) throw invalido('animal_repetido', 'Un animal no puede ir a dos lotes nuevos.');
        vistos.add(a);
      }
      await exigirSinPendientes(tx, [...vistos]);
      const codigos = b.nuevos.map((n) => n.codigo.toUpperCase());
      if (new Set(codigos).size !== codigos.length) throw invalido('codigo_duplicado', 'Los lotes nuevos deben tener códigos distintos.');
      const nuevos = [];
      for (const n of b.nuevos) {
        const l = await crearLote(tx, ctx, usuarioId, { codigo: n.codigo, nombre: n.nombre, sistema: n.sistema ?? origen.sistema });
        await tx.query('INSERT INTO lote_origen (lote_id, origen_lote_id, tipo, ocurrido_en, autor_id) VALUES ($1,$2,$3,$4,$5)', [l.id, origen.id, 'division', b.ocurridoEn, usuarioId]);
        await ubicarEnLote(tx, ctx, usuarioId, { loteId: l.id, animalIds: n.animalIds, ocurridoEn: b.ocurridoEn, motivo: b.motivo ?? `división del lote ${origen.codigo}`, origen: 'division' });
        nuevos.push({ id: l.id as string, codigo: l.codigo as string, animales: n.animalIds.length });
      }
      const origenCerrado = vistos.size === actuales.size;
      if (origenCerrado) await cerrarLote(tx, ctx, usuarioId, { loteId: origen.id, ocurridoEn: b.ocurridoEn, motivo: 'division' });
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'dividir_lote', entidad: 'lote', entidadId: origen.id, nuevos: { nuevos, origenCerrado }, motivo: b.motivo });
      return { nuevos, origenCerrado };
    });
  });

  /** Fusión: reúne varios lotes en uno (existente o nuevo). Los lotes absorbidos se cierran y quedan en la genealogía. */
  app.post('/fincas/:id/lotes/fusionar', {
    schema: {
      tags: ['lotes'], params: z.object({ id: uuid }),
      body: z.object({
        ocurridoEn: fechaHora, motivo: z.string().trim().max(500).nullish(),
        origenIds: z.array(uuid).min(2).max(20),
        destinoId: uuid.optional(),
        nuevo: z.object({ codigo, nombre, sistema }).optional(),
      }),
      response: { 200: z.object({ destinoId: z.string(), cerrados: z.array(z.string()), animales: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    if (!!b.destinoId === !!b.nuevo) throw invalido('destino_invalido', 'Indique un lote destino de los seleccionados o los datos de un lote nuevo.');
    const origenIds = [...new Set(b.origenIds)].sort();
    if (origenIds.length < 2) throw invalido('origen_invalido', 'Seleccione al menos dos lotes distintos.');
    if (b.destinoId && !origenIds.includes(b.destinoId)) throw invalido('destino_invalido', 'El lote destino debe ser uno de los lotes seleccionados.');
    return enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'potreros_lotes');
      exigirFechaValida(b.ocurridoEn);
      const lotes = (await tx.query('SELECT * FROM lote WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [origenIds])).rows;
      if (lotes.length !== origenIds.length || lotes.some((l) => l.finca_id !== ctx.fincaId)) throw noEncontrado('Algún lote no existe en esta finca.');
      if (lotes.some((l) => l.estado !== 'activo')) throw conflicto('lote_cerrado', 'Solo se fusionan lotes activos.');
      for (const l of lotes) if (l.id !== b.destinoId) await exigirSinPendientes(tx, await animalesDeLote(tx, l.id));
      const destino = b.destinoId ? lotes.find((l) => l.id === b.destinoId)! : await crearLote(tx, ctx, usuarioId, b.nuevo!);
      const absorbidos = lotes.filter((l) => l.id !== destino.id);
      let total = 0;
      for (const l of absorbidos) {
        const ids = await animalesDeLote(tx, l.id);
        if (ids.length) await ubicarEnLote(tx, ctx, usuarioId, { loteId: destino.id, animalIds: ids, ocurridoEn: b.ocurridoEn, motivo: b.motivo ?? `fusión del lote ${l.codigo}`, origen: 'fusion' });
        total += ids.length;
        await tx.query('INSERT INTO lote_origen (lote_id, origen_lote_id, tipo, ocurrido_en, autor_id) VALUES ($1,$2,$3,$4,$5)', [destino.id, l.id, 'fusion', b.ocurridoEn, usuarioId]);
        await cerrarLote(tx, ctx, usuarioId, { loteId: l.id, ocurridoEn: b.ocurridoEn, motivo: 'fusion' });
      }
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'potreros_lotes', accion: 'fusionar_lotes', entidad: 'lote', entidadId: destino.id, nuevos: { origenIds, destinoId: destino.id, animales: total }, motivo: b.motivo });
      return { destinoId: destino.id as string, cerrados: absorbidos.map((l) => l.id as string), animales: total };
    });
  });
}
