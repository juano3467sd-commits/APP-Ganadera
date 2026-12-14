import { z } from 'zod';
import { uuidv7 } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import type { Tx } from '../db/pool';
import type { ContextoFinca } from '../comun/acceso';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoCuenta, contextoFinca, exigir, exigirDirectivoCuenta, exigirEscritura } from '../comun/acceso';
import { puede } from '@ganadera/domain';
import {
  animalDeFinca, configCuenta, exigirApto, registrarPesaje, resumenAnimal, validarIdeDisponible, validarRfidDisponible,
} from './animales-servicio';
import { cerrarPertenencia } from './potreros-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const fechaHora = z.string().datetime({ offset: true });

const AnimalSalida = z.object({
  id: z.string(), fincaId: z.string(), ide: z.string().nullable(), idv: z.string().nullable(), rfid: z.string().nullable(),
  nombre: z.string().nullable(), sexo: z.string(), fechaNacimiento: z.string().nullable(), fechaNacimientoEstimada: z.boolean(),
  razaId: z.string().nullable(), cruce: z.string().nullable(), castrado: z.boolean(), madreId: z.string().nullable(),
  padreId: z.string().nullable(), padreExternoId: z.string().nullable(), origen: z.string(), fechaIngreso: z.string(),
  estado: z.string(), estadoMotivo: z.string().nullable(), version: z.number(),
  categoria: z.string(), categoriaNombre: z.string(),
  ultimoPeso: z.object({ kg: z.number(), arrobas: z.number(), fecha: z.string() }).nullable(),
  gdp: z.object({ acumulada: z.number(), periodo: z.number().nullable() }).nullable(), gdpLimitacion: z.string().nullable(),
});
const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
function animal(a: Record<string, any>, r: Awaited<ReturnType<typeof resumenAnimal>>) {
  return {
    id: a.id, fincaId: a.finca_id, ide: a.ide, idv: a.idv, rfid: a.rfid, nombre: a.nombre, sexo: a.sexo,
    fechaNacimiento: d(a.fecha_nacimiento), fechaNacimientoEstimada: a.fecha_nacimiento_estimada, razaId: a.raza_id, cruce: a.cruce,
    castrado: a.castrado, madreId: a.madre_id, padreId: a.padre_id, padreExternoId: a.padre_externo_id, origen: a.origen,
    fechaIngreso: d(a.fecha_ingreso)!, estado: a.estado, estadoMotivo: a.estado_motivo, version: a.version,
    categoria: r.categoria, categoriaNombre: r.categoriaNombre, ultimoPeso: r.ultimoPeso, gdp: r.gdp, gdpLimitacion: r.gdpLimitacion,
  };
}

/** Valida genealogía: misma cuenta, sexo correcto y sin ciclos directos. */
async function validarGenealogia(tx: Parameters<Parameters<typeof enTransaccion>[1]>[0], cuentaId: string, g: { madreId?: string | null; padreId?: string | null; padreExternoId?: string | null }) {
  if (g.madreId) {
    const m = (await tx.query('SELECT sexo FROM animal WHERE id = $1 AND cuenta_id = $2', [g.madreId, cuentaId])).rows[0];
    if (!m) throw invalido('madre_invalida', 'La madre no existe en la cuenta.');
    if (m.sexo !== 'H') throw invalido('madre_invalida', 'La madre debe ser hembra.');
  }
  if (g.padreId) {
    const p = (await tx.query('SELECT sexo FROM animal WHERE id = $1 AND cuenta_id = $2', [g.padreId, cuentaId])).rows[0];
    if (!p) throw invalido('padre_invalido', 'El padre no existe en la cuenta.');
    if (p.sexo !== 'M') throw invalido('padre_invalido', 'El padre debe ser macho.');
  }
  if (g.padreExternoId) {
    const p = (await tx.query('SELECT 1 FROM reproductor_externo WHERE id = $1 AND cuenta_id = $2', [g.padreExternoId, cuentaId])).rows[0];
    if (!p) throw invalido('padre_invalido', 'El toro o semen externo no existe en la cuenta.');
  }
}


export interface EntradaAnimal {
  id?: string; ide?: string | null; idv?: string | null; rfid?: string | null; nombre?: string | null; sexo: 'M' | 'H';
  fechaNacimiento?: string | null; fechaNacimientoEstimada: boolean; razaId?: string | null; cruce?: string | null; castrado: boolean;
  madreId?: string | null; padreId?: string | null; padreExternoId?: string | null; origen: 'nacido' | 'comprado' | 'inventario_inicial';
  fechaIngreso: string; pesoIngresoKg?: number | null;
  /** Compra que originó el alta (§15): queda en el historial sin precios. */
  compraId?: string | null;
}

/** Alta de un animal con su evento de ingreso, auditoría y pesaje de ingreso (también la usa la importación, §18). */
export async function crearAnimal(tx: Tx, ctx: ContextoFinca, usuarioId: string, b: EntradaAnimal, motivo?: string) {
  exigirEscritura(ctx, 'animales');
  if (!b.ide && b.origen !== 'comprado') throw invalido('ide_obligatorio', 'El IDE es obligatorio. Solo los animales comprados pueden registrarse sin IDE temporalmente.');
  if (b.sexo === 'H' && b.castrado) throw invalido('castrado_invalido', 'Solo los machos pueden marcarse como castrados.');
  if (b.fechaNacimiento && b.fechaNacimiento > b.fechaIngreso) throw invalido('cronologia_invalida', 'La fecha de nacimiento no puede ser posterior al ingreso.');
  if (b.fechaIngreso > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw invalido('fecha_futura', 'La fecha de ingreso no puede estar en el futuro.');
  const ideN = b.ide ? await validarIdeDisponible(tx, ctx.cuentaId, b.ide) : null;
  const rfid = b.rfid ? await validarRfidDisponible(tx, b.rfid) : null;
  await validarGenealogia(tx, ctx.cuentaId, b);
  const id = b.id ?? uuidv7();
  const { rows } = await tx.query(
    `INSERT INTO animal (id, cuenta_id, finca_id, ide, ide_normalizado, idv, rfid, nombre, sexo, fecha_nacimiento, fecha_nacimiento_estimada,
       raza_id, cruce, castrado, madre_id, padre_id, padre_externo_id, origen, fecha_ingreso, creado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [id, ctx.cuentaId, ctx.fincaId, ideN, ideN, b.idv ?? null, rfid, b.nombre ?? null, b.sexo, b.fechaNacimiento ?? null, b.fechaNacimientoEstimada,
      b.razaId ?? null, b.cruce ?? null, b.castrado, b.madreId ?? null, b.padreId ?? null, b.padreExternoId ?? null, b.origen, b.fechaIngreso, usuarioId]);
  const ahora = new Date().toISOString();
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id)
     VALUES ($1,$2,$3,$4,'alta',$5,$6,$7,$8)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, id, `${b.fechaIngreso}T12:00:00Z`, ahora, JSON.stringify({ origen: b.origen, ...(b.compraId ? { compraId: b.compraId } : {}) }), usuarioId]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: 'registrar_animal', entidad: 'animal', entidadId: id, nuevos: rows[0], motivo });
  let advertencias: string[] = [];
  if (b.pesoIngresoKg && ideN) {
    advertencias = (await registrarPesaje(tx, ctx, usuarioId, { eventoId: uuidv7(), animalId: id, kg: b.pesoIngresoKg, metodo: 'manual', ocurridoEn: `${b.fechaIngreso}T12:00:00Z`, registradoEn: ahora })).advertencias;
  } else if (b.pesoIngresoKg) {
    advertencias = ['El peso de ingreso no se registró: complete primero el IDE del animal.'];
  }
  return { fila: rows[0], advertencias };
}

export async function rutasAnimales(app: App, { db }: Contexto) {
  // ---------- Catálogos ----------
  app.get('/cuentas/:cuentaId/razas', {
    schema: { tags: ['animales'], params: z.object({ cuentaId: uuid }), response: { 200: z.array(z.object({ id: z.string(), nombre: z.string(), tipo: z.string(), personalizada: z.boolean() })) } },
  }, async (req) => {
    const c = await contextoCuenta(db, usuarioDe(req).usuarioId, req.params.cuentaId);
    const { rows } = await db.query('SELECT id, nombre, tipo, cuenta_id FROM raza WHERE cuenta_id IS NULL OR cuenta_id = $1 ORDER BY nombre', [c.cuentaId]);
    return rows.map((r) => ({ id: r.id, nombre: r.nombre, tipo: r.tipo, personalizada: !!r.cuenta_id }));
  });

  app.post('/cuentas/:cuentaId/razas', {
    schema: { tags: ['animales'], params: z.object({ cuentaId: uuid }), body: z.object({ nombre: z.string().trim().min(2).max(80), tipo: z.enum(['pura', 'cruce', 'criolla']).default('cruce') }), response: { 201: z.object({ id: z.string() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    exigirDirectivoCuenta(c);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const dup = await tx.query('SELECT 1 FROM raza WHERE lower(nombre) = lower($1) AND (cuenta_id IS NULL OR cuenta_id = $2)', [req.body.nombre, c.cuentaId]);
      if (dup.rowCount) throw conflicto('raza_duplicada', 'Esa raza ya existe.');
      await tx.query('INSERT INTO raza (id, cuenta_id, nombre, tipo) VALUES ($1,$2,$3,$4)', [id, c.cuentaId, req.body.nombre, req.body.tipo]);
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'animales', accion: 'crear_raza', entidad: 'raza', entidadId: id, nuevos: req.body });
    });
    return reply.status(201).send({ id });
  });

  app.get('/cuentas/:cuentaId/reproductores-externos', {
    schema: { tags: ['animales'], params: z.object({ cuentaId: uuid }), response: { 200: z.array(z.object({ id: z.string(), tipo: z.string(), nombre: z.string(), codigo: z.string().nullable(), proveedor: z.string().nullable() })) } },
  }, async (req) => {
    const c = await contextoCuenta(db, usuarioDe(req).usuarioId, req.params.cuentaId);
    const { rows } = await db.query('SELECT id, tipo, nombre, codigo, proveedor FROM reproductor_externo WHERE cuenta_id = $1 ORDER BY nombre', [c.cuentaId]);
    return rows;
  });

  app.post('/cuentas/:cuentaId/reproductores-externos', {
    schema: {
      tags: ['animales'], params: z.object({ cuentaId: uuid }),
      body: z.object({ id: uuid.optional(), tipo: z.enum(['toro', 'semen']), nombre: z.string().trim().min(1).max(120), codigo: z.string().max(60).nullish(), razaId: uuid.nullish(), proveedor: z.string().max(120).nullish(), observaciones: z.string().max(2000).nullish() }),
      response: { 201: z.object({ id: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    // Pueden registrarlos quienes dirigen la cuenta o un veterinario (funciones reproductivas).
    if (!(c.esTitular || c.rolesEnCuenta.some((r) => ['propietario', 'copropietario', 'gerente', 'administrador', 'veterinario'].includes(r)))) throw prohibido();
    const b = req.body;
    const id = b.id ?? uuidv7();
    await enTransaccion(db, async (tx) => {
      await tx.query('INSERT INTO reproductor_externo (id, cuenta_id, tipo, nombre, codigo, raza_id, proveedor, observaciones) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, c.cuentaId, b.tipo, b.nombre, b.codigo ?? null, b.razaId ?? null, b.proveedor ?? null, b.observaciones ?? null]);
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'animales', accion: 'crear_reproductor_externo', entidad: 'reproductor_externo', entidadId: id, nuevos: b });
    });
    return reply.status(201).send({ id });
  });

  // ---------- Animales ----------
  app.get('/fincas/:id/animales', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      querystring: z.object({ estado: z.enum(['activo', 'vendido', 'muerto', 'descartado', 'trasladado', 'otro', 'todos']).default('activo'), buscar: z.string().max(40).optional() }),
      response: { 200: z.array(AnimalSalida) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'animales', 'leer');
    const cfg = await configCuenta(db, ctx.cuentaId);
    const b = req.query.buscar ? `%${req.query.buscar.replace(/\s+/g, '').toUpperCase()}%` : null;
    const { rows } = await db.query(
      `SELECT * FROM animal WHERE finca_id = $1 AND ($2 = 'todos' OR estado = $2)
         AND ($3::text IS NULL OR ide_normalizado LIKE $3 OR upper(idv) LIKE $3 OR rfid LIKE $3 OR upper(nombre) LIKE $3)
       ORDER BY ide_normalizado NULLS FIRST LIMIT 1000`, [ctx.fincaId, req.query.estado, b]);
    return Promise.all(rows.map(async (a) => animal(a, await resumenAnimal(db, a, cfg))));
  });

  app.post('/fincas/:id/animales', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({
        id: uuid.optional(),
        ide: z.string().trim().max(7).nullish().describe('Número corto del chip (4–7 caracteres según configuración). Obligatorio salvo animales comprados.'),
        idv: z.string().trim().max(120).nullish().describe('Identificación visual: color de chapeta, marca, etc.'),
        rfid: z.string().trim().max(20).nullish().describe('Código electrónico completo del chip (15 dígitos)'),
        nombre: z.string().trim().max(80).nullish(),
        sexo: z.enum(['M', 'H']),
        fechaNacimiento: fecha.nullish(),
        fechaNacimientoEstimada: z.boolean().default(false),
        razaId: uuid.nullish(), cruce: z.string().max(120).nullish(), castrado: z.boolean().default(false),
        madreId: uuid.nullish(), padreId: uuid.nullish(), padreExternoId: uuid.nullish(),
        origen: z.enum(['nacido', 'comprado', 'inventario_inicial']),
        fechaIngreso: fecha,
        pesoIngresoKg: z.number().positive().max(2000).nullish(),
      }),
      response: { 201: AnimalSalida.extend({ advertencias: z.array(z.string()) }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      const { fila, advertencias } = await crearAnimal(tx, ctx, usuarioId, b);
      return { fila, advertencias, cfg: await configCuenta(tx, ctx.cuentaId) };
    });
    const resumen = await resumenAnimal(db, r.fila, r.cfg);
    return reply.status(201).send({ ...animal(r.fila, resumen), advertencias: r.advertencias });
  });

  app.get('/animales/:id', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      response: {
        200: AnimalSalida.extend({
          madre: z.object({ id: z.string(), ide: z.string().nullable() }).nullable(),
          padre: z.object({ id: z.string(), ide: z.string().nullable() }).nullable(),
          padreExterno: z.object({ id: z.string(), nombre: z.string(), tipo: z.string() }).nullable(),
          ubicacion: z.object({ loteId: z.string(), loteCodigo: z.string(), loteNombre: z.string(), desde: z.string(), potreroId: z.string().nullable(), potreroCodigo: z.string().nullable(), potreroNombre: z.string().nullable() }).nullable(),
          historial: z.array(z.object({
            id: z.string(), tipo: z.string(), ocurridoEn: z.string(), registradoEn: z.string(), sincronizadoEn: z.string(),
            datos: z.unknown(), kg: z.number().nullable(), corregido: z.boolean(), corrigeEventoId: z.string().nullable(), motivo: z.string().nullable(), autorId: z.string(),
          })),
        }),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const a = await animalDeFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    exigir(ctx, 'animales', 'leer');
    const cfg = await configCuenta(db, ctx.cuentaId);
    const ev = await db.query(
      `SELECT e.*, p.kg, EXISTS (SELECT 1 FROM evento_animal c WHERE c.corrige_evento_id = e.id) AS corregido
         FROM evento_animal e LEFT JOIN pesaje p ON p.evento_id = e.id WHERE e.animal_id = $1 ORDER BY e.ocurrido_en DESC, e.id DESC`, [a.id]);
    const ref = async (id: string | null) => id ? (await db.query('SELECT id, ide FROM animal WHERE id = $1', [id])).rows[0] ?? null : null;
    const ext = a.padre_externo_id ? (await db.query('SELECT id, nombre, tipo FROM reproductor_externo WHERE id = $1', [a.padre_externo_id])).rows[0] : null;
    const u = (await db.query(
      `SELECT pl.lote_id, pl.desde, l.codigo AS lote_codigo, l.nombre AS lote_nombre, p.id AS potrero_id, p.codigo AS potrero_codigo, p.nombre AS potrero_nombre
         FROM pertenencia_lote pl JOIN lote l ON l.id = pl.lote_id
         LEFT JOIN ocupacion_potrero o ON o.lote_id = l.id AND o.salida IS NULL LEFT JOIN potrero p ON p.id = o.potrero_id
        WHERE pl.animal_id = $1 AND pl.hasta IS NULL`, [a.id])).rows[0];
    const ubicacion = u ? { loteId: u.lote_id, loteCodigo: u.lote_codigo, loteNombre: u.lote_nombre, desde: u.desde.toISOString(), potreroId: u.potrero_id, potreroCodigo: u.potrero_codigo, potreroNombre: u.potrero_nombre } : null;
    return {
      ...animal(a, await resumenAnimal(db, a, cfg)),
      madre: await ref(a.madre_id), padre: await ref(a.padre_id), padreExterno: ext, ubicacion,
      historial: ev.rows.map((e) => ({
        id: e.id, tipo: e.tipo, ocurridoEn: e.ocurrido_en.toISOString(), registradoEn: e.registrado_en.toISOString(), sincronizadoEn: e.sincronizado_en.toISOString(),
        datos: e.datos, kg: e.kg === null ? null : Number(e.kg), corregido: e.corregido, corrigeEventoId: e.corrige_evento_id, motivo: e.motivo, autorId: e.autor_id,
      })),
    };
  });

  /** Datos descriptivos (no identidad). */
  app.patch('/animales/:id', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({ version: z.number().int(), idv: z.string().trim().max(120).nullish(), nombre: z.string().trim().max(80).nullish(), razaId: uuid.nullish(), cruce: z.string().max(120).nullish(), castrado: z.boolean().optional() }),
      response: { 200: z.object({ id: z.string(), version: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      exigirEscritura(ctx, 'animales');
      if (a.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona modificó el animal. Revise los datos actuales.');
      if (req.body.castrado !== undefined && a.sexo === 'H' && req.body.castrado) throw invalido('castrado_invalido', 'Solo los machos pueden marcarse como castrados.');
      const campos: Record<string, string> = { idv: 'idv', nombre: 'nombre', razaId: 'raza_id', cruce: 'cruce', castrado: 'castrado' };
      const sets: string[] = []; const vals: unknown[] = [a.id];
      for (const [k, col] of Object.entries(campos)) {
        const v = (req.body as Record<string, unknown>)[k];
        if (v === undefined) continue;
        vals.push(v); sets.push(`${col} = $${vals.length}`);
      }
      const { rows } = await tx.query(`UPDATE animal SET ${[...sets, 'version = version + 1', 'actualizado_en = now()'].join(', ')} WHERE id = $1 RETURNING *`, vals);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: 'editar_animal', entidad: 'animal', entidadId: a.id, anteriores: a, nuevos: rows[0] });
      return { id: a.id, version: rows[0].version };
    });
  });

  /**
   * Identidad y genealogía (operación sensible, §23).
   * - Completar un IDE faltante: permiso de editar animales.
   * - Cambiar identidad existente: requiere autoridad de corrección (propietario, copropietario, gerente) y motivo.
   */
  app.post('/animales/:id/identidad', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({
        version: z.number().int(), motivo: z.string().trim().min(3).max(500),
        ide: z.string().trim().max(7).optional(), rfid: z.string().trim().max(20).nullable().optional(),
        sexo: z.enum(['M', 'H']).optional(), fechaNacimiento: fecha.nullable().optional(), fechaNacimientoEstimada: z.boolean().optional(),
        madreId: uuid.nullable().optional(), padreId: uuid.nullable().optional(), padreExternoId: uuid.nullable().optional(),
      }),
      response: { 200: z.object({ id: z.string(), version: z.number(), ide: z.string().nullable() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      exigirEscritura(ctx, 'animales');
      if (a.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó el animal. Revise los datos actuales.');
      const soloCompletaIde = !a.ide && b.ide !== undefined && Object.keys(b).every((k) => ['version', 'motivo', 'ide', 'rfid'].includes(k)) && (b.rfid === undefined || !a.rfid);
      if (!soloCompletaIde && !puede(ctx.permisos, 'correccion_identidad', 'aprobar')) {
        throw prohibido('Corregir la identidad o genealogía requiere autorización de propietario o gerente.');
      }
      const cambios: Record<string, unknown> = {};
      if (b.ide !== undefined) { const n = await validarIdeDisponible(tx, ctx.cuentaId, b.ide, a.id); cambios.ide = n; cambios.ide_normalizado = n; }
      if (b.rfid !== undefined) cambios.rfid = b.rfid === null ? null : await validarRfidDisponible(tx, b.rfid, a.id);
      if (b.sexo !== undefined) { cambios.sexo = b.sexo; if (b.sexo === 'H') cambios.castrado = false; }
      if (b.fechaNacimiento !== undefined) cambios.fecha_nacimiento = b.fechaNacimiento;
      if (b.fechaNacimientoEstimada !== undefined) cambios.fecha_nacimiento_estimada = b.fechaNacimientoEstimada;
      if (b.madreId !== undefined) cambios.madre_id = b.madreId;
      if (b.padreId !== undefined) cambios.padre_id = b.padreId;
      if (b.padreExternoId !== undefined) cambios.padre_externo_id = b.padreExternoId;
      if (b.madreId === a.id || b.padreId === a.id) throw invalido('genealogia_invalida', 'Un animal no puede ser su propio padre o madre.');
      await validarGenealogia(tx, ctx.cuentaId, { madreId: b.madreId, padreId: b.padreId, padreExternoId: b.padreExternoId });
      if (Object.keys(cambios).length === 0) throw invalido('sin_cambios', 'No se indicaron cambios.');
      const cols = Object.keys(cambios);
      const { rows } = await tx.query(
        `UPDATE animal SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING *`,
        [a.id, ...cols.map((c) => cambios[c])]);
      const anteriores = Object.fromEntries(cols.map((c) => [c, a[c] instanceof Date ? d(a[c]) : a[c]]));
      const ahora = new Date().toISOString();
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
         VALUES ($1,$2,$3,$4,'identificacion',$5,$5,$6,$7,$8)`,
        [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, ahora, JSON.stringify({ anteriores, nuevos: cambios }), usuarioId, b.motivo]);
      await auditar(tx, {
        cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: soloCompletaIde ? 'completar_identificacion' : 'corregir_identidad',
        entidad: 'animal', entidadId: a.id, anteriores, nuevos: cambios, motivo: b.motivo, aprobadorId: soloCompletaIde ? null : usuarioId,
      });
      return { id: a.id, version: rows[0].version, ide: rows[0].ide };
    });
  });

  /** Cambio de estado controlado (sin borrado). Ventas y traslados se registran en sus módulos (Fases 2–3). */
  app.post('/animales/:id/estado', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({ version: z.number().int(), estado: z.enum(['muerto', 'descartado', 'otro']), fecha, motivo: z.string().trim().min(3).max(500) }),
      response: { 200: z.object({ id: z.string(), estado: z.string(), version: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    return enTransaccion(db, async (tx) => {
      const a = await animalDeFinca(tx, req.params.id, true);
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      exigirEscritura(ctx, b.estado === 'muerto' ? 'mortalidad' : 'animales');
      if (a.version !== b.version) throw conflicto('conflicto_version', 'Otra persona modificó el animal. Revise los datos actuales.');
      if (a.estado !== 'activo') throw conflicto('animal_inactivo', `El animal ya está ${a.estado}.`);
      if (b.fecha < d(a.fecha_ingreso)!) throw invalido('cronologia_invalida', 'La fecha es anterior al ingreso del animal.');
      const { rows } = await tx.query(
        `UPDATE animal SET estado = $2, estado_motivo = $3, estado_fecha = $4, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING version`,
        [a.id, b.estado, b.motivo, b.fecha]);
      const ahora = new Date().toISOString();
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo)
         VALUES ($1,$2,$3,$4,'cambio_estado',$5,$6,$7,$8,$9)`,
        [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, `${b.fecha}T12:00:00Z`, ahora, JSON.stringify({ anterior: a.estado, nuevo: b.estado }), usuarioId, b.motivo]);
      // El animal deja su lote: la pertenencia se cierra (la historia se conserva).
      await cerrarPertenencia(tx, ctx, usuarioId, { animalId: a.id, ocurridoEn: `${b.fecha}T12:00:00Z`, motivo: `estado: ${b.estado}` });
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'animales', accion: b.estado === 'muerto' ? 'registrar_mortalidad' : 'cambiar_estado', entidad: 'animal', entidadId: a.id, anteriores: { estado: a.estado }, nuevos: { estado: b.estado, fecha: b.fecha }, motivo: b.motivo });
      return { id: a.id, estado: b.estado, version: rows[0].version };
    });
  });

  // ---------- Pesajes ----------
  app.post('/animales/:id/pesajes', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({ operationId: uuid.optional(), eventoId: uuid.optional(), kg: z.number().positive().max(2000), metodo: z.enum(['manual', 'bascula', 'cinta']).default('manual'), ocurridoEn: fechaHora }),
      response: { 201: z.object({ eventoId: z.string(), advertencias: z.array(z.string()) }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const a = await animalDeFinca(db, req.params.id);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
      return registrarPesaje(tx, ctx, usuarioId, {
        eventoId: req.body.eventoId ?? uuidv7(), animalId: a.id, kg: req.body.kg, metodo: req.body.metodo,
        ocurridoEn: req.body.ocurridoEn, registradoEn: new Date().toISOString(), operationId: req.body.operationId,
      });
    });
    return reply.status(201).send(r);
  });

  /** Corrección de un pesaje: nuevo evento que reemplaza o anula al original, con motivo (§23, aceptación 17). */
  app.post('/eventos/:id/corregir', {
    schema: {
      tags: ['animales'], params: z.object({ id: uuid }),
      body: z.object({ motivo: z.string().trim().min(3).max(500), kg: z.number().positive().max(2000).optional(), anular: z.boolean().default(false) }),
      response: { 201: z.object({ eventoId: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    if (!b.anular && b.kg === undefined) throw invalido('sin_cambios', 'Indique el peso corregido o anule el registro.');
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const ev = (await tx.query(
        `SELECT e.*, p.kg, p.metodo FROM evento_animal e LEFT JOIN pesaje p ON p.evento_id = e.id WHERE e.id = $1`, [req.params.id])).rows[0];
      if (!ev) throw noEncontrado('Registro no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, ev.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
      exigirEscritura(ctx, 'pesajes');
      if (ev.kg === null) throw invalido('no_corregible', 'Por ahora solo se corrigen pesajes desde aquí.');
      const yaCorregido = await tx.query('SELECT 1 FROM evento_animal WHERE corrige_evento_id = $1', [ev.id]);
      if (yaCorregido.rowCount) throw conflicto('ya_corregido', 'Este registro ya fue corregido. Corrija la versión vigente.');
      const ahora = new Date().toISOString();
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, corrige_evento_id, motivo)
         VALUES ($1,$2,$3,$4,'correccion',$5,$6,$7,$8,$9,$10)`,
        [id, ev.cuenta_id, ev.finca_id, ev.animal_id, ev.ocurrido_en, ahora, JSON.stringify({ anulado: b.anular, kgAnterior: Number(ev.kg), kgNuevo: b.anular ? null : b.kg }), usuarioId, ev.id, b.motivo]);
      if (!b.anular) await tx.query('INSERT INTO pesaje (evento_id, animal_id, kg, metodo) VALUES ($1,$2,$3,$4)', [id, ev.animal_id, b.kg, ev.metodo]);
      await auditar(tx, { cuentaId: ev.cuenta_id, fincaId: ev.finca_id, usuarioId, modulo: 'animales', accion: b.anular ? 'anular_pesaje' : 'corregir_pesaje', entidad: 'evento_animal', entidadId: ev.id, anteriores: { kg: Number(ev.kg) }, nuevos: { kg: b.anular ? null : b.kg, eventoCorreccion: id }, motivo: b.motivo });
    });
    return reply.status(201).send({ eventoId: id });
  });

  // ---------- Configuración de identificación ----------
  app.patch('/cuentas/:cuentaId/configuracion', {
    schema: {
      tags: ['animales'], params: z.object({ cuentaId: uuid }),
      body: z.object({ ideLongMin: z.number().int().min(1).max(7).optional(), ideLongMax: z.number().int().min(1).max(7).optional(), mesesTernero: z.number().int().min(1).max(60).optional(), mesesLevante: z.number().int().min(2).max(96).optional() }),
      response: { 200: z.object({ ideLongMin: z.number(), ideLongMax: z.number(), mesesTernero: z.number(), mesesLevante: z.number() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    if (!(c.esTitular || c.rolesEnCuenta.includes('propietario'))) throw prohibido();
    return enTransaccion(db, async (tx) => {
      const actual = await configCuenta(tx, c.cuentaId);
      const n = { ...actual, ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
      if (n.ideLongMin > n.ideLongMax) throw invalido('config_invalida', 'La longitud mínima no puede superar la máxima.');
      if (n.mesesTernero >= n.mesesLevante) throw invalido('config_invalida', 'La edad de ternero debe ser menor que la de levante.');
      await tx.query(
        `INSERT INTO configuracion_cuenta (cuenta_id, ide_long_min, ide_long_max, meses_ternero, meses_levante) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (cuenta_id) DO UPDATE SET ide_long_min = $2, ide_long_max = $3, meses_ternero = $4, meses_levante = $5, actualizado_en = now()`,
        [c.cuentaId, n.ideLongMin, n.ideLongMax, n.mesesTernero, n.mesesLevante]);
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'configuracion', accion: 'editar_configuracion', entidad: 'configuracion_cuenta', entidadId: c.cuentaId, anteriores: actual, nuevos: n });
      return n;
    });
  });
}

export { exigirApto };
