/** Rutas de cría y reproducción (§9). Permisos por finca: reproduccion (leer, editar); protocolos (editar) para protocolos reproductivos. */
import { z } from 'zod';
import {
  ROLES_DIRECCION, diaLocal, diasEntre, indicadoresReproductivos, resumenReproductivo, sumarDias, uuidv7, type DatosCria, type DatosHembra,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca, configCuenta } from './animales-servicio';
import { loteEnFinca, zonaFinca } from './potreros-servicio';
import { eventosRepro, registrarReproductivo } from './reproduccion-servicio';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const fechaHora = z.string().datetime({ offset: true });
const texto = (max: number) => z.string().trim().max(max).nullish();
const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);

export const ReproductivoEntrada = z.object({
  id: uuid.optional(),
  operationId: uuid.optional(),
  tipo: z.enum(['servicio', 'diagnostico', 'parto', 'aborto', 'destete', 'secado', 'condicion_corporal', 'produccion_leche']),
  ocurridoEn: fechaHora,
  temporadaId: uuid.nullish(),
  tecnico: texto(120),
  observaciones: texto(2000),
  metodo: z.enum(['monta_natural', 'inseminacion', 'transferencia_embrion']).nullish(),
  toroId: uuid.nullish(),
  reproductorExternoId: uuid.nullish(),
  montaGrupalId: uuid.nullish(),
  loteSemen: texto(60),
  proveedor: texto(120),
  resultado: z.enum(['prenada', 'vacia', 'dudosa']).nullish(),
  metodoDiagnostico: z.enum(['palpacion', 'ecografia', 'laboratorio', 'otro']).nullish(),
  diasGestacion: z.number().int().min(1).max(300).nullish(),
  servicioId: uuid.nullish(),
  tipoParto: z.enum(['normal', 'asistido', 'distocico', 'cesarea']).nullish(),
  dificultad: z.number().int().min(1).max(5).nullish(),
  causa: texto(500),
  crias: z.array(z.object({
    id: uuid.optional(), sexo: z.enum(['M', 'H']), vivo: z.boolean(), pesoNacerKg: z.number().positive().max(99).nullish(),
    ide: z.string().trim().max(7).nullish(), idv: texto(120), rfid: texto(20), nombre: texto(80),
  })).max(4).optional(),
  pesoKg: z.number().positive().max(2000).nullish(),
  valor: z.number().positive().max(99).nullish(),
});

const EventoSalida = z.object({
  id: z.string(), animalId: z.string(), tipo: z.string(), ocurridoEn: z.string(), dia: z.string(), registradoEn: z.string(), autor: z.string(),
  estado: z.string(), anulacionMotivo: z.string().nullable(), tecnico: z.string().nullable(), observaciones: z.string().nullable(),
  metodo: z.string().nullable(), toro: z.object({ id: z.string(), nombre: z.string(), externo: z.boolean() }).nullable(), loteSemen: z.string().nullable(),
  resultado: z.string().nullable(), metodoDiagnostico: z.string().nullable(), diasGestacion: z.number().nullable(), fechaProbableParto: z.string().nullable(),
  tipoParto: z.string().nullable(), dificultad: z.number().nullable(), causa: z.string().nullable(), pesoKg: z.number().nullable(), valor: z.number().nullable(),
  crias: z.array(z.object({ numero: z.number(), sexo: z.string(), vivo: z.boolean(), pesoNacerKg: z.number().nullable(), criaId: z.string().nullable(), ide: z.string().nullable() })),
});

async function nombresToros(db: Consultor, ids: string[]) {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return new Map<string, { id: string; nombre: string; externo: boolean }>();
  const internos = (await db.query('SELECT id, ide FROM animal WHERE id = ANY($1::uuid[])', [u])).rows.map((r) => [r.id, { id: r.id, nombre: `Toro ${r.ide ?? 'sin IDE'}`, externo: false }] as const);
  const externos = (await db.query('SELECT id, nombre, tipo FROM reproductor_externo WHERE id = ANY($1::uuid[])', [u])).rows.map((r) => [r.id, { id: r.id, nombre: r.tipo === 'semen' ? `Semen ${r.nombre}` : r.nombre, externo: true }] as const);
  return new Map<string, { id: string; nombre: string; externo: boolean }>([...internos, ...externos]);
}

async function salidaEventos(db: Consultor, filas: Record<string, any>[]) {
  if (!filas.length) return [];
  const toros = await nombresToros(db, filas.flatMap((f) => [f.toro_id, f.reproductor_externo_id]));
  const autores = new Map((await db.query('SELECT id, nombre FROM usuario WHERE id = ANY($1::uuid[])', [[...new Set(filas.map((f) => f.autor_id))]])).rows.map((u) => [u.id, u.nombre]));
  const crias = (await db.query(
    `SELECT pc.*, a.ide FROM parto_cria pc LEFT JOIN animal a ON a.id = pc.cria_id WHERE pc.parto_id = ANY($1::uuid[]) ORDER BY pc.numero`, [filas.map((f) => f.id)])).rows;
  return filas.map((f) => ({
    id: f.id, animalId: f.animal_id, tipo: f.tipo, ocurridoEn: f.ocurrido_en.toISOString(), dia: dia(f.dia)!, registradoEn: f.registrado_en.toISOString(),
    autor: autores.get(f.autor_id) ?? '—', estado: f.estado, anulacionMotivo: f.anulacion_motivo, tecnico: f.tecnico, observaciones: f.observaciones,
    metodo: f.metodo, toro: toros.get(f.toro_id ?? f.reproductor_externo_id) ?? null, loteSemen: f.lote_semen,
    resultado: f.resultado, metodoDiagnostico: f.metodo_diagnostico, diasGestacion: f.dias_gestacion, fechaProbableParto: dia(f.fecha_probable_parto),
    tipoParto: f.tipo_parto, dificultad: f.dificultad, causa: f.causa, pesoKg: f.peso_kg === null ? null : Number(f.peso_kg), valor: f.valor === null ? null : Number(f.valor),
    crias: crias.filter((c) => c.parto_id === f.id).map((c) => ({ numero: c.numero, sexo: c.sexo, vivo: c.vivo, pesoNacerKg: c.peso_nacer_kg === null ? null : Number(c.peso_nacer_kg), criaId: c.cria_id, ide: c.ide ?? null })),
  }));
}

const ResumenSalida = z.object({
  estado: z.string(), partos: z.number(), abortos: z.number(), ultimoParto: z.string().nullable(), serviciosCiclo: z.number(), ultimoServicio: z.string().nullable(),
  servicioConcepcion: z.string().nullable(), fechaProbableParto: z.string().nullable(), diasAbiertos: z.number().nullable(), diasAbiertosCerrados: z.boolean(), enLactancia: z.boolean(),
});

export async function rutasReproduccion(app: App, { db }: Contexto) {
  app.post('/animales/:id/reproduccion', {
    schema: {
      tags: ['reproduccion'], params: z.object({ id: uuid }), body: ReproductivoEntrada,
      response: { 201: z.object({ id: z.string(), advertencias: z.array(z.string()), criaIds: z.array(z.string()), fechaProbableParto: z.string().nullable(), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    try {
      const r = await enTransaccion(db, async (tx) => {
        const a = await animalDeFinca(tx, req.params.id);
        const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
        return registrarReproductivo(tx, ctx, usuarioId, { ...req.body, animalId: a.id });
      });
      return reply.status(201).send({ ...r, repetida: false });
    } catch (e) {
      // Reintento (§19): mismo operationId del mismo autor → se devuelve el evento ya creado.
      if (req.body.operationId) {
        const p = (await db.query('SELECT id, fecha_probable_parto FROM evento_reproductivo WHERE operation_id = $1 AND autor_id = $2', [req.body.operationId, usuarioId])).rows[0];
        if (p) {
          const crias = (await db.query('SELECT cria_id FROM parto_cria WHERE parto_id = $1 AND cria_id IS NOT NULL ORDER BY numero', [p.id])).rows.map((c) => c.cria_id);
          return reply.status(201).send({ id: p.id, advertencias: [], criaIds: crias, fechaProbableParto: dia(p.fecha_probable_parto), repetida: true });
        }
      }
      throw e;
    }
  });

  app.get('/animales/:id/reproduccion', {
    schema: {
      tags: ['reproduccion'], params: z.object({ id: uuid }),
      response: { 200: z.object({ resumen: ResumenSalida.nullable(), eventos: z.array(EventoSalida), crias: z.array(z.object({ id: z.string(), ide: z.string().nullable(), sexo: z.string(), fechaNacimiento: z.string().nullable(), estado: z.string() })) }) },
    },
  }, async (req) => {
    const a = await animalDeFinca(db, req.params.id);
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, a.finca_id).catch(() => { throw noEncontrado('Animal no encontrado.'); });
    exigir(ctx, 'reproduccion', 'leer');
    const cfg = await configCuenta(db, ctx.cuentaId);
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    const filas = (await db.query('SELECT * FROM evento_reproductivo WHERE animal_id = $1 ORDER BY dia DESC, registrado_en DESC', [a.id])).rows;
    const ev = (await eventosRepro(db, [a.id])).get(a.id) ?? [];
    const crias = (await db.query('SELECT id, ide, sexo, fecha_nacimiento, estado FROM animal WHERE madre_id = $1 ORDER BY fecha_nacimiento DESC NULLS LAST', [a.id])).rows;
    return {
      resumen: a.sexo === 'H' ? resumenReproductivo(ev, hoy, cfg.gestacionDias) : null,
      eventos: await salidaEventos(db, filas),
      crias: crias.map((c) => ({ id: c.id, ide: c.ide, sexo: c.sexo, fechaNacimiento: dia(c.fecha_nacimiento), estado: c.estado })),
    };
  });

  /** Anular con motivo: el autor o la dirección. Un parto con crías vivas no se anula (las crías ya tienen historia propia). */
  app.post('/reproduccion/:id/anular', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().trim().min(3).max(500) }), response: { 200: z.object({ id: z.string(), estado: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const r = (await tx.query('SELECT * FROM evento_reproductivo WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!r) throw noEncontrado('Registro no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, r.finca_id).catch(() => { throw noEncontrado('Registro no encontrado.'); });
      exigirEscritura(ctx, 'reproduccion', 'editar');
      const direccion = ctx.esTitular || ctx.roles.some((x) => ROLES_DIRECCION.includes(x));
      if (r.autor_id !== usuarioId && !direccion) throw prohibido('Solo quien hizo el registro o la dirección de la finca pueden anularlo.');
      if (r.estado === 'anulado') throw conflicto('registro_anulado', 'El registro ya está anulado.');
      if (r.tipo === 'parto' && (await tx.query('SELECT 1 FROM parto_cria WHERE parto_id = $1 AND vivo', [r.id])).rowCount) {
        throw conflicto('parto_con_crias', 'El parto tiene crías registradas como animales: corrija las crías desde su ficha (no se borran animales con historia).');
      }
      await tx.query(`UPDATE evento_reproductivo SET estado = 'anulado', anulado_por = $2, anulado_en = now(), anulacion_motivo = $3 WHERE id = $1`, [r.id, usuarioId, req.body.motivo]);
      const ahora = new Date().toISOString();
      await tx.query(
        `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, corrige_evento_id, motivo) VALUES ($1,$2,$3,$4,'correccion',$5,$5,$6,$7,$8,$9)`,
        [uuidv7(), r.cuenta_id, r.finca_id, r.animal_id, ahora, JSON.stringify({ anulado: true, registroId: r.id }), usuarioId, r.evento_id, req.body.motivo]);
      await auditar(tx, { cuentaId: r.cuenta_id, fincaId: r.finca_id, usuarioId, modulo: 'reproduccion', accion: 'anular', entidad: 'evento_reproductivo', entidadId: r.id, anteriores: { estado: 'vigente' }, nuevos: { estado: 'anulado' }, motivo: req.body.motivo });
      return { id: r.id as string, estado: 'anulado' };
    });
  });

  // ------------------------------------------------------------ Temporadas y montas grupales
  app.get('/fincas/:id/temporadas-reproductivas', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), response: { 200: z.array(z.object({ id: z.string(), nombre: z.string(), inicio: z.string(), fin: z.string(), observaciones: z.string().nullable() })) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'reproduccion', 'leer');
    return (await db.query('SELECT * FROM temporada_reproductiva WHERE finca_id = $1 ORDER BY inicio DESC', [ctx.fincaId])).rows
      .map((t) => ({ id: t.id, nombre: t.nombre, inicio: dia(t.inicio)!, fin: dia(t.fin)!, observaciones: t.observaciones }));
  });

  app.post('/fincas/:id/temporadas-reproductivas', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ nombre: z.string().trim().min(3).max(120), inicio: fecha, fin: fecha, observaciones: texto(2000) }), response: { 201: z.object({ id: z.string() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos', 'editar');
      const b = req.body;
      if (b.fin < b.inicio) throw invalido('cronologia_invalida', 'El fin de la temporada no puede ser anterior al inicio.');
      const solapa = await tx.query('SELECT nombre FROM temporada_reproductiva WHERE finca_id = $1 AND inicio <= $3 AND fin >= $2', [ctx.fincaId, b.inicio, b.fin]);
      if (solapa.rowCount) throw conflicto('temporada_solapada', `Se cruza con la temporada ${solapa.rows[0].nombre}.`);
      await tx.query('INSERT INTO temporada_reproductiva (id, cuenta_id, finca_id, nombre, inicio, fin, observaciones, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, ctx.cuentaId, ctx.fincaId, b.nombre, b.inicio, b.fin, b.observaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'reproduccion', accion: 'crear_temporada', entidad: 'temporada_reproductiva', entidadId: id, nuevos: b });
    });
    return reply.status(201).send({ id });
  });

  const MontaSalida = z.object({ id: z.string(), lote: z.object({ id: z.string(), codigo: z.string() }), toro: z.object({ id: z.string(), nombre: z.string(), externo: z.boolean() }).nullable(), desde: z.string(), hasta: z.string().nullable(), version: z.number() });
  app.get('/fincas/:id/montas-grupales', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), response: { 200: z.array(MontaSalida) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'reproduccion', 'leer');
    const filas = (await db.query('SELECT mg.*, l.codigo FROM monta_grupal mg JOIN lote l ON l.id = mg.lote_id WHERE mg.finca_id = $1 ORDER BY mg.desde DESC', [ctx.fincaId])).rows;
    const toros = await nombresToros(db, filas.flatMap((f) => [f.toro_id, f.reproductor_externo_id]));
    return filas.map((f) => ({ id: f.id, lote: { id: f.lote_id, codigo: f.codigo }, toro: toros.get(f.toro_id ?? f.reproductor_externo_id) ?? null, desde: dia(f.desde)!, hasta: dia(f.hasta), version: f.version }));
  });

  app.post('/fincas/:id/montas-grupales', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ loteId: uuid, toroId: uuid.nullish(), reproductorExternoId: uuid.nullish(), desde: fecha, hasta: fecha.nullish(), temporadaId: uuid.nullish() }), response: { 201: z.object({ id: z.string() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'reproduccion', 'editar');
      const b = req.body;
      if (!!b.toroId === !!b.reproductorExternoId) throw invalido('toro_obligatorio', 'Indique un toro propio o uno externo.');
      const l = await loteEnFinca(tx, b.loteId);
      if (l.finca_id !== ctx.fincaId) throw noEncontrado('Lote no encontrado.');
      if (b.toroId) {
        const t = (await tx.query('SELECT sexo, cuenta_id FROM animal WHERE id = $1', [b.toroId])).rows[0];
        if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Toro no encontrado.');
        if (t.sexo !== 'M') throw invalido('toro_invalido', 'El reproductor debe ser macho.');
      } else {
        const t = (await tx.query('SELECT tipo, cuenta_id FROM reproductor_externo WHERE id = $1', [b.reproductorExternoId])).rows[0];
        if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Reproductor externo no encontrado.');
        if (t.tipo !== 'toro') throw invalido('toro_invalido', 'La monta grupal requiere un toro.');
      }
      if (b.hasta && b.hasta < b.desde) throw invalido('cronologia_invalida', 'La salida del toro no puede ser anterior a la entrada.');
      await tx.query('INSERT INTO monta_grupal (id, cuenta_id, finca_id, lote_id, toro_id, reproductor_externo_id, desde, hasta, temporada_id, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [id, ctx.cuentaId, ctx.fincaId, l.id, b.toroId ?? null, b.reproductorExternoId ?? null, b.desde, b.hasta ?? null, b.temporadaId ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'reproduccion', accion: 'crear_monta_grupal', entidad: 'monta_grupal', entidadId: id, nuevos: b });
    });
    return reply.status(201).send({ id });
  });

  app.post('/montas-grupales/:id/cerrar', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ version: z.number().int(), hasta: fecha }), response: { 200: z.object({ id: z.string() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const m = (await tx.query('SELECT * FROM monta_grupal WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!m) throw noEncontrado('Monta no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, m.finca_id).catch(() => { throw noEncontrado('Monta no encontrada.'); });
      exigirEscritura(ctx, 'reproduccion', 'editar');
      if (m.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona actualizó la monta.');
      if (m.hasta) throw conflicto('monta_cerrada', 'La monta ya tiene fecha de salida.');
      if (req.body.hasta < dia(m.desde)!) throw invalido('cronologia_invalida', 'La salida del toro no puede ser anterior a la entrada.');
      await tx.query('UPDATE monta_grupal SET hasta = $2, version = version + 1 WHERE id = $1', [m.id, req.body.hasta]);
      await auditar(tx, { cuentaId: m.cuenta_id, fincaId: m.finca_id, usuarioId, modulo: 'reproduccion', accion: 'cerrar_monta_grupal', entidad: 'monta_grupal', entidadId: m.id, nuevos: req.body });
      return { id: m.id as string };
    });
  });

  // ------------------------------------------------------------ Protocolos reproductivos (veterinario y dirección)
  const Paso = z.object({ dia: z.number().int().min(0).max(120), accion: z.string().trim().min(2).max(200) });
  app.get('/fincas/:id/protocolos-reproductivos', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), response: { 200: z.array(z.object({ id: z.string(), nombre: z.string(), pasos: z.array(Paso), indicaciones: z.string().nullable(), activo: z.boolean() })) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'reproduccion', 'leer');
    return (await db.query('SELECT * FROM protocolo_reproductivo WHERE finca_id = $1 AND activo ORDER BY nombre', [ctx.fincaId])).rows
      .map((p) => ({ id: p.id, nombre: p.nombre, pasos: p.pasos, indicaciones: p.indicaciones, activo: p.activo }));
  });

  app.post('/fincas/:id/protocolos-reproductivos', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ nombre: z.string().trim().min(3).max(120), pasos: z.array(Paso).min(1).max(20), indicaciones: texto(2000) }), response: { 201: z.object({ id: z.string() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const id = uuidv7();
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'protocolos', 'editar');
      const pasos = [...req.body.pasos].sort((a, b) => a.dia - b.dia);
      await tx.query('INSERT INTO protocolo_reproductivo (id, cuenta_id, finca_id, nombre, pasos, indicaciones, autor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [id, ctx.cuentaId, ctx.fincaId, req.body.nombre, JSON.stringify(pasos), req.body.indicaciones ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'reproduccion', accion: 'crear_protocolo', entidad: 'protocolo_reproductivo', entidadId: id, nuevos: req.body });
    });
    return reply.status(201).send({ id });
  });

  /** Iniciar un protocolo en hembras: solo agenda los pasos; cada aplicación real se registra aparte. */
  app.post('/protocolos-reproductivos/:id/aplicar', {
    schema: { tags: ['reproduccion'], params: z.object({ id: uuid }), body: z.object({ animalIds: z.array(uuid).min(1).max(500), inicio: fecha }), response: { 201: z.object({ aplicaciones: z.number() }) } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const n = await enTransaccion(db, async (tx) => {
      const p = (await tx.query('SELECT * FROM protocolo_reproductivo WHERE id = $1', [req.params.id])).rows[0];
      if (!p) throw noEncontrado('Protocolo no encontrado.');
      const ctx = await contextoFinca(tx, usuarioId, p.finca_id).catch(() => { throw noEncontrado('Protocolo no encontrado.'); });
      exigirEscritura(ctx, 'reproduccion', 'editar');
      const ids = [...new Set(req.body.animalIds)];
      const an = (await tx.query("SELECT id, sexo, finca_id, estado, ide FROM animal WHERE id = ANY($1::uuid[])", [ids])).rows;
      if (an.length !== ids.length || an.some((x) => x.finca_id !== ctx.fincaId)) throw noEncontrado('Animal no encontrado en esta finca.');
      if (an.some((x) => x.sexo !== 'H' || x.estado !== 'activo' || !x.ide)) throw invalido('animales_invalidos', 'El protocolo se aplica a hembras activas con IDE.');
      for (const x of an) {
        await tx.query('INSERT INTO protocolo_reproductivo_aplicacion (id, protocolo_id, animal_id, inicio, autor_id) VALUES ($1,$2,$3,$4,$5)', [uuidv7(), p.id, x.id, req.body.inicio, usuarioId]);
      }
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'reproduccion', accion: 'iniciar_protocolo', entidad: 'protocolo_reproductivo', entidadId: p.id, nuevos: req.body });
      return an.length;
    });
    return reply.status(201).send({ aplicaciones: n });
  });

  // ------------------------------------------------------------ Agenda reproductiva (sugerencias, nada se ejecuta solo)
  const Item = z.object({ animalId: z.string(), ide: z.string().nullable(), fecha: z.string().nullable(), detalle: z.string(), vencido: z.boolean() });
  app.get('/fincas/:id/reproduccion/agenda', {
    schema: {
      tags: ['reproduccion'], params: z.object({ id: uuid }), querystring: z.object({ dias: z.coerce.number().int().min(1).max(300).default(30) }),
      response: { 200: z.object({ hoy: z.string(), partos: z.array(Item), diagnosticos: z.array(Item), destetes: z.array(Item), vaciasLargo: z.array(Item), protocolo: z.array(Item) }) },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    return agendaReproductiva(db, ctx, req.query.dias);
  });

  // ------------------------------------------------------------ Indicadores (§9)
  const Ind = z.object({ valor: z.number().nullable(), n: z.number(), unidad: z.string(), limitacion: z.string().nullable(), formula: z.string() });
  app.get('/fincas/:id/reproduccion/indicadores', {
    schema: {
      tags: ['reproduccion'], params: z.object({ id: uuid }), querystring: z.object({ desde: fecha, hasta: fecha }),
      response: {
        200: z.object({
          periodo: z.object({ desde: z.string(), hasta: z.string() }), gestacionDias: z.number(),
          tasaPrenez: Ind, tasaNatalidad: Ind, abortos: Ind, intervaloEntrePartos: Ind, diasAbiertos: Ind, serviciosPorConcepcion: Ind,
          edadPrimerServicio: Ind, edadPrimerParto: Ind, pesoAlNacer: Ind, pesoAlDestete: Ind, mortalidadPredestete: Ind, kgDestetadosPorHembra: Ind,
          toros: z.array(z.object({ toro: z.string(), nombre: z.string(), servicios: z.number(), prenadas: z.number(), crias: z.number(), tasaPrenez: z.number().nullable() })),
        }),
      },
    },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    return indicadoresFinca(db, ctx, req.query.desde, req.query.hasta);
  });
}

/** Agenda reproductiva de la finca (sugerencias; nada se ejecuta solo). La usan la ruta, el tablero y las alertas. */
export async function agendaReproductiva(db: Consultor, ctx: ContextoFinca, dias = 30) {
  exigir(ctx, 'reproduccion', 'leer');
  const cfg = await configCuenta(db, ctx.cuentaId);
  const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
  const limite = sumarDias(hoy, dias);
  const hembras = (await db.query("SELECT id, ide FROM animal WHERE finca_id = $1 AND sexo = 'H' AND estado = 'activo' AND ide IS NOT NULL ORDER BY ide_normalizado", [ctx.fincaId])).rows;
  const ev = await eventosRepro(db, hembras.map((h) => h.id));
  const partos = [], diagnosticos = [], vaciasLargo = [];
  for (const h of hembras) {
    const r = resumenReproductivo(ev.get(h.id) ?? [], hoy, cfg.gestacionDias);
    if (r.estado === 'prenada' && r.fechaProbableParto && r.fechaProbableParto <= limite) {
      partos.push({ animalId: h.id, ide: h.ide, fecha: r.fechaProbableParto, detalle: `Parto probable ${r.fechaProbableParto < hoy ? '(fecha pasada: confirme el parto)' : ''}`.trim(), vencido: r.fechaProbableParto < hoy });
    }
    if (r.estado === 'servida' && r.ultimoServicio) {
      const desde = sumarDias(r.ultimoServicio, 35);
      if (desde <= limite) diagnosticos.push({ animalId: h.id, ide: h.ide, fecha: desde, detalle: `Diagnóstico de preñez (servida el ${r.ultimoServicio})`, vencido: desde <= hoy });
    }
    if ((r.estado === 'vacia' || r.estado === 'sin_registros') && r.diasAbiertos != null && r.diasAbiertos > 90 && r.serviciosCiclo === 0) {
      vaciasLargo.push({ animalId: h.id, ide: h.ide, fecha: r.ultimoParto, detalle: `${r.diasAbiertos} días desde el parto sin servicio`, vencido: true });
    }
  }
  const crias = (await db.query(
    `SELECT a.id, a.ide, a.fecha_nacimiento FROM animal a WHERE a.finca_id = $1 AND a.estado = 'activo' AND a.madre_id IS NOT NULL AND a.fecha_nacimiento IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM evento_reproductivo d WHERE d.animal_id = a.id AND d.tipo = 'destete' AND d.estado = 'vigente') ORDER BY a.fecha_nacimiento`, [ctx.fincaId])).rows;
  const destetes = crias.map((c) => {
    const f = sumarDias(dia(c.fecha_nacimiento)!, Math.round(cfg.mesesDestete * 30.4375));
    return { animalId: c.id, ide: c.ide, fecha: f, detalle: `Destete sugerido (${cfg.mesesDestete} meses)`, vencido: f <= hoy };
  }).filter((x) => x.fecha <= limite);
  const aplic = (await db.query(
    `SELECT pa.inicio, pr.nombre, pr.pasos, a.id, a.ide FROM protocolo_reproductivo_aplicacion pa JOIN protocolo_reproductivo pr ON pr.id = pa.protocolo_id JOIN animal a ON a.id = pa.animal_id
      WHERE pr.finca_id = $1 AND pa.cancelado_en IS NULL AND a.estado = 'activo'`, [ctx.fincaId])).rows;
  const protocolo = aplic.flatMap((x) => (x.pasos as { dia: number; accion: string }[]).map((p) => ({ animalId: x.id, ide: x.ide, fecha: sumarDias(dia(x.inicio)!, p.dia), detalle: `${x.nombre}: día ${p.dia} · ${p.accion}`, vencido: false })))
    .filter((p) => p.fecha >= sumarDias(hoy, -2) && p.fecha <= limite).map((p) => ({ ...p, vencido: p.fecha < hoy }));
  const ord = <T extends { fecha: string | null }>(xs: T[]) => xs.sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? ''));
  return { hoy, partos: ord(partos), diagnosticos: ord(diagnosticos), destetes: ord(destetes), vaciasLargo: ord(vaciasLargo), protocolo: ord(protocolo) };
}

/** Indicadores reproductivos del período (§9). Los usan la ruta, el tablero y los informes: mismas definiciones. */
export async function indicadoresFinca(db: Consultor, ctx: ContextoFinca, desde: string, hasta: string) {
  exigir(ctx, 'reproduccion', 'leer');
  if (hasta < desde || diasEntre(desde, hasta) > 3 * 366) throw invalido('periodo_invalido', 'Elija un período válido de hasta 3 años.');
  const cfg = await configCuenta(db, ctx.cuentaId);
  // Hembras con eventos registrados en esta finca (también las que ya salieron: sus datos del período cuentan).
  const hs = (await db.query(`SELECT DISTINCT a.id, a.fecha_nacimiento FROM animal a JOIN evento_reproductivo e ON e.animal_id = a.id WHERE e.finca_id = $1 AND a.sexo = 'H'`, [ctx.fincaId])).rows;
  const ev = await eventosRepro(db, hs.map((h) => h.id));
  const hembras: DatosHembra[] = hs.map((h) => ({ id: h.id, fechaNacimiento: dia(h.fecha_nacimiento), eventos: ev.get(h.id) ?? [] }));
  const cr = (await db.query(
    `SELECT pc.*, p.animal_id AS madre_id, p.dia, COALESCE(s.toro_id, s.reproductor_externo_id)::text AS toro, a.estado, a.estado_fecha,
            d.dia AS destete_dia, d.peso_kg AS destete_kg
       FROM parto_cria pc JOIN evento_reproductivo p ON p.id = pc.parto_id AND p.estado = 'vigente'
       LEFT JOIN evento_reproductivo s ON s.id = p.servicio_id
       LEFT JOIN animal a ON a.id = pc.cria_id
       LEFT JOIN evento_reproductivo d ON d.animal_id = pc.cria_id AND d.tipo = 'destete' AND d.estado = 'vigente'
      WHERE p.finca_id = $1`, [ctx.fincaId])).rows;
  const crias: DatosCria[] = cr.map((c) => ({
    id: `${c.parto_id}:${c.numero}`, madreId: c.madre_id, nacimiento: dia(c.dia)!, vivo: c.vivo, pesoNacerKg: c.peso_nacer_kg === null ? null : Number(c.peso_nacer_kg),
    destete: c.destete_dia ? { dia: dia(c.destete_dia)!, kg: c.destete_kg === null ? null : Number(c.destete_kg) } : null,
    muerte: c.estado === 'muerto' ? dia(c.estado_fecha) : null, toro: c.toro,
  }));
  const r = indicadoresReproductivos(hembras, crias, desde, hasta, cfg.gestacionDias);
  const nombres = await nombresToros(db, r.toros.map((t) => t.toro));
  return { ...r, toros: r.toros.map((t) => ({ ...t, nombre: nombres.get(t.toro)?.nombre ?? '—' })) };
}
