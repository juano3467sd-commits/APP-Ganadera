/** Rutas de ceba (§10). Permisos por finca: ceba (leer, editar); finanzas para precios de compra y de mercado. */
import { z } from 'zod';
import { diaLocal, puede, uuidv7, validarLimitesGdp } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { invalido, noEncontrado } from '../comun/errores';
import { contextoCuenta, contextoFinca, exigir, exigirDirectivoCuenta, exigirEscritura } from '../comun/acceso';
import { animalDeFinca, configCuenta } from './animales-servicio';
import { animalesDeLote, loteEnFinca, zonaFinca } from './potreros-servicio';
import {
  SELECT_CICLO, actualizarCeba, cebaFinca, cicloDeFinca, cerrarCeba, clasesCuenta, iniciarCeba, precioMercadoVigente, vistasCiclos,
} from './ceba-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const texto = (max: number) => z.string().trim().max(max).nullish();
const peso = z.number().min(15).max(1300);
const SISTEMA = z.enum(['pastoreo', 'pastoreo_suplementado', 'semiestabulado', 'estabulado']);

export const CebaEntrada = z.object({
  id: uuid.optional(),
  operationId: uuid.optional(),
  ocurridoEn: z.string().datetime({ offset: true }).describe('Fecha real de ingreso a ceba'),
  origen: z.enum(['compra', 'nacido_finca', 'traslado', 'otro']),
  sistemaAlimentacion: SISTEMA,
  pesoEntradaKg: peso.nullish(),
  precioCompraCentavos: z.number().int().min(0).max(1e13).nullish().describe('Requiere permiso de finanzas'),
  pesoObjetivoKg: peso.nullish(),
  fechaObjetivo: fecha.nullish(),
  pesoMinimoVentaKg: peso.nullish(),
  observaciones: texto(2000),
});

const Pesaje = z.object({ fecha: z.string(), kg: z.number() });
const CicloSalida = z.object({
  id: z.string(), animalId: z.string(), ide: z.string().nullable(), sexo: z.string(), estadoAnimal: z.string(),
  fechaIngreso: z.string(), origen: z.string(), sistemaAlimentacion: z.string(), pesoObjetivoKg: z.number().nullable(), fechaObjetivo: z.string().nullable(),
  pesoMinimoVentaKg: z.number().nullable(), observaciones: z.string().nullable(), estado: z.string(), cerradoEn: z.string().nullable(),
  motivoCierre: z.string().nullable(), detalleCierre: z.string().nullable(), version: z.number(),
  analisis: z.object({
    diasEnCeba: z.number(), pesoEntrada: Pesaje.nullable(), ultimoPeso: Pesaje.nullable(), ultimoPesoArrobas: z.number().nullable(), gananciaKg: z.number().nullable(),
    gdp: z.object({ acumulada: z.number(), periodo: z.number().nullable() }).nullable(), gdpLimitacion: z.string().nullable(),
    clase: z.object({ codigo: z.string(), nombre: z.string() }).nullable(),
    proyeccion: z.object({ estado: z.string(), diasParaObjetivo: z.number().nullable(), fechaProyectada: z.string().nullable(), pesoEnFechaObjetivo: z.number().nullable(), aTiempo: z.boolean().nullable(), limitacion: z.string().nullable() }),
    alcanzaPesoMinimoVenta: z.boolean().nullable(), diasDesdeUltimoPesaje: z.number().nullable(), sugerencias: z.array(z.string()),
  }),
  frenteAlLote: z.object({ kgDia: z.number(), porcentaje: z.number().nullable() }).nullable(),
  precioCompraCentavos: z.number().nullable(),
  valorEstimadoCentavos: z.number().nullable(),
});
const Clase = z.object({ codigo: z.string(), nombre: z.string(), minExclusivo: z.number().nullable(), maxInclusivo: z.number().nullable() });
const PrecioSalida = z.object({ id: z.string(), fecha: z.string(), precioKgCentavos: z.number(), moneda: z.string(), fuente: z.string(), categoria: z.string().nullable() });

export function rutasCeba(app: App, { db }: Contexto) {
  const ctxAnimal = async (animalId: string, usuarioId: string) => {
    const a = await animalDeFinca(db, animalId);
    const ctx = await contextoFinca(db, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    return { a, ctx };
  };
  const ctxCiclo = async (cicloId: string, usuarioId: string) => {
    const c = await cicloDeFinca(db, cicloId);
    const ctx = await contextoFinca(db, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Ciclo de ceba no encontrado.'); });
    return { c, ctx };
  };

  app.post('/animales/:id/ceba', {
    schema: { tags: ['ceba'], params: z.object({ id: uuid }), body: CebaEntrada, response: { 201: z.object({ id: z.string(), advertencias: z.array(z.string()), repetida: z.boolean() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    try {
      const r = await enTransaccion(db, async (tx) => {
        const a = await animalDeFinca(tx, req.params.id);
        const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
        return iniciarCeba(tx, ctx, usuarioId, { ...req.body, animalId: a.id });
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      if (req.body.operationId) {
        const p = (await db.query('SELECT id FROM ceba_ciclo WHERE operation_id = $1 AND autor_id = $2', [req.body.operationId, usuarioId])).rows[0];
        if (p) return reply.status(201).send({ id: p.id, advertencias: [], repetida: true });
      }
      throw e;
    }
  });

  app.get('/animales/:id/ceba', {
    schema: { tags: ['ceba'], params: z.object({ id: uuid }), response: { 200: z.object({ activo: CicloSalida.nullable(), anteriores: z.array(CicloSalida), clases: z.array(Clase) }) } },
  }, async (req) => {
    const { a, ctx } = await ctxAnimal(req.params.id, usuarioDe(req).usuarioId);
    exigir(ctx, 'ceba', 'leer');
    const filas = (await db.query(`${SELECT_CICLO} WHERE c.animal_id = $1 ORDER BY c.fecha_ingreso DESC, c.creado_en DESC`, [a.id])).rows;
    // Comparación con el lote: se toma del resumen de la finca para el ciclo activo.
    let gdpLote: Map<string, number | null> | undefined;
    const activo = filas.find((f) => f.estado === 'activo');
    if (activo && activo.finca_id === ctx.fincaId) {
      const fin = await cebaFinca(db, ctx);
      const g = fin.lotes.find((l) => l.animales.some((x) => x.id === activo.id));
      if (g?.lote) gdpLote = new Map([[activo.id, g.resumen.gdpPromedio]]);
    }
    const vistas = await vistasCiclos(db, ctx, filas, { gdpLote });
    return { activo: vistas.find((v) => v.estado === 'activo') ?? null, anteriores: vistas.filter((v) => v.estado !== 'activo'), clases: await clasesCuenta(db, ctx.cuentaId) };
  });

  app.patch('/ceba/:id', {
    schema: {
      tags: ['ceba'], params: z.object({ id: uuid }),
      body: z.object({ version: z.number().int(), sistemaAlimentacion: SISTEMA.optional(), pesoObjetivoKg: peso.nullish(), fechaObjetivo: fecha.nullish(), pesoMinimoVentaKg: peso.nullish(), observaciones: texto(2000) }),
      response: { 200: z.object({ version: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const c = await cicloDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Ciclo de ceba no encontrado.'); });
      return actualizarCeba(tx, ctx, usuarioId, c, req.body);
    });
  });

  app.post('/ceba/:id/cerrar', {
    schema: {
      tags: ['ceba'], params: z.object({ id: uuid }),
      body: z.object({ fecha, motivo: z.enum(['venta', 'muerte', 'descarte', 'cambio_sistema', 'otro']), detalle: texto(500) }),
      response: { 200: z.object({ ok: z.boolean() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const c = await cicloDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, c.finca_id).catch(() => { throw noEncontrado('Ciclo de ceba no encontrado.'); });
      await cerrarCeba(tx, ctx, usuarioId, c, req.body);
    });
    return { ok: true };
  });

  // Iniciar ceba para los animales activos de un lote que no tengan un ciclo activo (sin pesaje nuevo: se usan los pesajes existentes).
  app.post('/lotes/:id/ceba', {
    schema: {
      tags: ['ceba'], params: z.object({ id: uuid }),
      body: CebaEntrada.omit({ id: true, operationId: true, pesoEntradaKg: true, precioCompraCentavos: true }),
      response: { 201: z.object({ iniciados: z.number(), omitidos: z.array(z.object({ ide: z.string().nullable(), motivo: z.string() })) }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const l = await loteEnFinca(tx, req.params.id);
      const ctx = await contextoFinca(tx, usuarioId, l.finca_id).catch(() => { throw noEncontrado('Lote no encontrado.'); });
      exigirEscritura(ctx, 'ceba');
      const ids = await animalesDeLote(tx, l.id);
      const animales = ids.length ? (await tx.query('SELECT id, ide, estado FROM animal WHERE id = ANY($1::uuid[]) ORDER BY ide', [ids])).rows : [];
      const activos = new Set((await tx.query(`SELECT animal_id FROM ceba_ciclo WHERE animal_id = ANY($1::uuid[]) AND estado = 'activo'`, [ids])).rows.map((x) => x.animal_id));
      const omitidos: { ide: string | null; motivo: string }[] = [];
      let iniciados = 0;
      for (const a of animales) {
        if (activos.has(a.id)) { omitidos.push({ ide: a.ide, motivo: 'Ya tiene un ciclo de ceba activo.' }); continue; }
        if (!a.ide) { omitidos.push({ ide: null, motivo: 'Sin IDE.' }); continue; }
        if (a.estado !== 'activo') { omitidos.push({ ide: a.ide, motivo: `Está ${a.estado}.` }); continue; }
        await iniciarCeba(tx, ctx, usuarioId, { ...req.body, animalId: a.id });
        iniciados++;
      }
      if (!iniciados && !omitidos.length) throw invalido('lote_vacio', 'El lote no tiene animales.');
      return { iniciados, omitidos };
    });
    return reply.status(201).send(r);
  });

  app.get('/fincas/:fincaId/ceba', {
    schema: {
      tags: ['ceba'], params: z.object({ fincaId: uuid }),
      response: { 200: z.object({
        clases: z.array(Clase), hoy: z.string(), precioMercado: PrecioSalida.nullable(), verFinanzas: z.boolean(),
        lotes: z.array(z.object({
          lote: z.object({ id: z.string(), codigo: z.string(), nombre: z.string() }).nullable(),
          resumen: z.object({ n: z.number(), nConGdp: z.number(), gdpPromedio: z.number().nullable(), pesoPromedio: z.number().nullable(), porClase: z.record(z.string(), z.number()), limitacion: z.string().nullable(), sugerencia: z.string().nullable() }),
          animales: z.array(CicloSalida),
        })),
      }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.fincaId);
    const r = await cebaFinca(db, ctx);
    const verFinanzas = puede(ctx.permisos, 'finanzas', 'leer');
    return { ...r, hoy: diaLocal(new Date(), await zonaFinca(db, ctx.fincaId)), verFinanzas, precioMercado: verFinanzas ? await precioMercadoVigente(db, ctx.fincaId) : null };
  });

  // ---------- Precio de mercado manual (finanzas) ----------
  app.get('/fincas/:fincaId/precios-mercado', {
    schema: { tags: ['ceba'], params: z.object({ fincaId: uuid }), response: { 200: z.array(PrecioSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.fincaId);
    exigir(ctx, 'finanzas', 'leer');
    const { rows } = await db.query('SELECT * FROM precio_mercado WHERE finca_id = $1 ORDER BY fecha DESC, creado_en DESC LIMIT 50', [ctx.fincaId]);
    return rows.map((r) => ({ id: r.id, fecha: r.fecha.toISOString().slice(0, 10), precioKgCentavos: Number(r.precio_kg_centavos), moneda: r.moneda, fuente: r.fuente, categoria: r.categoria }));
  });

  app.post('/fincas/:fincaId/precios-mercado', {
    schema: {
      tags: ['ceba'], params: z.object({ fincaId: uuid }),
      body: z.object({ fecha, precioKgCentavos: z.number().int().positive().max(1e10), fuente: z.string().trim().min(1).max(120), categoria: texto(60), region: texto(120) }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.fincaId);
      exigirEscritura(ctx, 'finanzas');
      const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
      if (req.body.fecha > hoy) throw invalido('fecha_futura', 'La fecha del precio no puede estar en el futuro.');
      await tx.query('INSERT INTO precio_mercado (id, cuenta_id, finca_id, fecha, precio_kg_centavos, categoria, fuente, region, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [id, ctx.cuentaId, ctx.fincaId, req.body.fecha, req.body.precioKgCentavos, req.body.categoria ?? null, req.body.fuente, req.body.region ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ceba', accion: 'registrar_precio_mercado', entidad: 'precio_mercado', entidadId: id, nuevos: req.body });
    });
    return reply.status(201).send({ id });
  });

  // ---------- Clases de GDP de la cuenta ----------
  app.get('/cuentas/:cuentaId/clases-gdp', {
    schema: { tags: ['ceba'], params: z.object({ cuentaId: uuid }), response: { 200: z.object({ bajaMax: z.number(), mediaMax: z.number(), clases: z.array(Clase) }) } },
  }, async (req) => {
    const c = await contextoCuenta(db, usuarioDe(req).usuarioId, req.params.cuentaId);
    const cfg = await configCuenta(db, c.cuentaId);
    return { bajaMax: cfg.gdpBajaMax, mediaMax: cfg.gdpMediaMax, clases: await clasesCuenta(db, c.cuentaId) };
  });

  app.put('/cuentas/:cuentaId/clases-gdp', {
    schema: { tags: ['ceba'], params: z.object({ cuentaId: uuid }), body: z.object({ bajaMax: z.number(), mediaMax: z.number() }), response: { 200: z.object({ bajaMax: z.number(), mediaMax: z.number() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    exigirDirectivoCuenta(c);
    const err = validarLimitesGdp(req.body.bajaMax, req.body.mediaMax);
    if (err) throw invalido('clases_invalidas', err);
    await enTransaccion(db, async (tx) => {
      const actual = await configCuenta(tx, c.cuentaId);
      await tx.query(
        `INSERT INTO configuracion_cuenta (cuenta_id, gdp_baja_max, gdp_media_max) VALUES ($1,$2,$3)
         ON CONFLICT (cuenta_id) DO UPDATE SET gdp_baja_max = $2, gdp_media_max = $3, actualizado_en = now()`, [c.cuentaId, req.body.bajaMax, req.body.mediaMax]);
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'configuracion', accion: 'editar_clases_gdp', entidad: 'configuracion_cuenta', entidadId: c.cuentaId, anteriores: { bajaMax: actual.gdpBajaMax, mediaMax: actual.gdpMediaMax }, nuevos: req.body });
    });
    return req.body;
  });
}
