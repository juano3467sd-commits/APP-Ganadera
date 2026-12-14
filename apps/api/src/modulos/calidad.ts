/**
 * Calidad e inconsistencias de datos (§24). Las reglas revisan la finca al consultar (sin servidor de tareas, D-015):
 * duplicados, cronologías, valores improbables, registros incompletos e inconsistencias de inventario y financieras.
 * El panel y el indicador son solo para propietario, copropietario y administrador (`calidad_datos:leer`); el informe
 * se genera solo cuando alguien lo pide (tipo de informe "calidad_datos"). Ver D-103 a D-107.
 */
import { z } from 'zod';
import {
  MATRIZ, TIPO_HALLAZGO, UMBRALES_CALIDAD_PREDETERMINADOS, diaLocal, indicadorCalidad, permisosEfectivos,
  periodoAvisoCalidad, uuidv7, validarUmbrales,
  type DimensionCalidad, type Hallazgo, type IndicadorCalidad, type Rol, type UmbralesCalidad,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import type { Consultor, Db } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { invalido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura } from '../comun/acceso';
import { zonaFinca } from './potreros-servicio';

const uuid = z.string().uuid();
const dia = (v: Date | string | null) => (v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));
const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const num = (v: number) => v.toLocaleString('es-CO', { maximumFractionDigits: 2 });
const nombreAnimal = (ide: string | null) => (ide ? `Animal ${ide}` : 'Animal sin IDE');

export async function umbralesFinca(db: Consultor, fincaId: string): Promise<UmbralesCalidad> {
  const r = (await db.query('SELECT umbrales FROM configuracion_calidad WHERE finca_id = $1', [fincaId])).rows[0];
  return { ...UMBRALES_CALIDAD_PREDETERMINADOS, ...(r?.umbrales ?? {}) };
}

export interface ResultadoCalidad { hallazgos: Hallazgo[]; evaluados: Record<DimensionCalidad, number>; indicador: IndicadorCalidad; umbrales: UmbralesCalidad; hoy: string }

/** Revisa la finca. `incluirFinancieros` = false omite los hallazgos con cifras financieras (quien no tiene finanzas). */
export async function revisarCalidad(db: Consultor, fincaId: string, incluirFinancieros = true): Promise<ResultadoCalidad> {
  const u = await umbralesFinca(db, fincaId);
  const zona = await zonaFinca(db, fincaId);
  const hoy = diaLocal(new Date(), zona);
  const out: Hallazgo[] = [];
  const add = (tipo: string, entidad: string, entidadId: string, titulo: string, detalle: string, ruta: string | null) => out.push({ tipo, entidad, entidadId, titulo, detalle, ruta });
  const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, [fincaId, ...p])).rows;
  const animal = (id: string) => `/animales/${id}`;

  // Integridad
  for (const r of await q(`SELECT a.id, a.ide, o.ide AS otro FROM animal a JOIN animal o ON o.cuenta_id = a.cuenta_id AND o.id <> a.id AND o.ide_normalizado = a.ide_normalizado
                           WHERE a.finca_id = $1 AND a.ide_normalizado IS NOT NULL`)) {
    add('ide_duplicado', 'animal', r.id, `${nombreAnimal(r.ide)}: el IDE también lo tiene otro animal de la cuenta`, 'Dos animales con el mismo IDE confunden el historial.', animal(r.id));
  }
  for (const r of await q(`SELECT a.id, a.ide, a.rfid FROM animal a WHERE a.finca_id = $1 AND a.estado = 'activo' AND a.rfid IS NOT NULL
                             AND EXISTS (SELECT 1 FROM animal o WHERE o.cuenta_id = a.cuenta_id AND o.id <> a.id AND o.estado = 'activo' AND o.rfid = a.rfid)`)) {
    add('rfid_duplicado', 'animal', r.id, `${nombreAnimal(r.ide)}: RFID ${r.rfid} repetido`, 'Otro animal activo tiene el mismo chip.', animal(r.id));
  }
  for (const r of await q(`SELECT e.animal_id, a.ide, (e.ocurrido_en AT TIME ZONE $2)::date AS d, count(*) AS n, min(e.id::text) AS evento
                             FROM evento_vigente e JOIN pesaje p ON p.evento_id = e.id JOIN animal a ON a.id = e.animal_id
                            WHERE e.finca_id = $1 GROUP BY e.animal_id, a.ide, d HAVING count(*) > 1`, [zona])) {
    add('pesaje_duplicado', 'pesaje', `${r.animal_id}:${dia(r.d)}`, `${nombreAnimal(r.ide)}: ${r.n} pesajes el ${ddmm(dia(r.d)!)}`, 'Puede ser un pesaje repetido por error o por sincronización.', animal(r.animal_id));
  }
  for (const r of await q(`SELECT ra.animal_id, a.ide, s.tipo, s.dia_aplicacion AS d, count(*) AS n FROM registro_sanitario s JOIN registro_animal ra ON ra.registro_id = s.id JOIN animal a ON a.id = ra.animal_id
                            WHERE s.finca_id = $1 AND s.estado = 'vigente' GROUP BY ra.animal_id, a.ide, s.tipo, s.dia_aplicacion HAVING count(*) > 1`)) {
    add('sanitario_duplicado', 'registro_sanitario', `${r.animal_id}:${r.tipo}:${dia(r.d)}`, `${nombreAnimal(r.ide)}: ${r.n} registros de ${String(r.tipo).replace(/_/g, ' ')} el ${ddmm(dia(r.d)!)}`, 'Revise si es el mismo registro repetido.', animal(r.animal_id));
  }
  for (const r of await q(`SELECT o.operation_id, o.tipo, o.ocurrido_en FROM operacion_sync o WHERE o.finca_id = $1 AND o.estado = 'en_revision' AND NOT EXISTS (SELECT 1 FROM resolucion_sync r WHERE r.operation_id = o.operation_id)`)) {
    add('conflicto_sincronizacion', 'operacion_sync', r.operation_id, `Operación "${String(r.tipo).replace(/_/g, ' ')}" en revisión`, `Registrada el ${ddmm(dia(r.ocurrido_en)!)} sin conexión; quedó en conflicto con otro cambio.`, `/fincas/${fincaId}/conflictos`);
  }

  // Completitud (animales activos)
  // "Pesado" en una sola pasada (no una subconsulta por animal): con 50.000 animales la diferencia es de segundos.
  const activos = await q(`WITH act AS (SELECT a.id, a.ide, a.fecha_nacimiento, a.fecha_ingreso, a.raza_id, a.cruce FROM animal a WHERE a.finca_id = $1 AND a.estado = 'activo'),
                                pesados AS (SELECT DISTINCT p.animal_id FROM pesaje p JOIN act ON act.id = p.animal_id
                                             WHERE NOT EXISTS (SELECT 1 FROM evento_animal c WHERE c.corrige_evento_id = p.evento_id))
                           SELECT act.*, (pz.animal_id IS NOT NULL) AS pesado FROM act LEFT JOIN pesados pz ON pz.animal_id = act.id`);
  for (const a of activos) {
    if (!a.ide) add('sin_ide', 'animal', a.id, 'Animal activo sin IDE', `Ingresó el ${ddmm(dia(a.fecha_ingreso)!)}.`, animal(a.id));
    if (!a.fecha_nacimiento) add('sin_fecha_nacimiento', 'animal', a.id, `${nombreAnimal(a.ide)}: sin fecha de nacimiento`, 'Sin ella no se calcula la categoría por edad.', animal(a.id));
    if (!a.raza_id && !a.cruce) add('sin_raza', 'animal', a.id, `${nombreAnimal(a.ide)}: sin raza ni cruce`, 'Complete la ficha.', animal(a.id));
    if (!a.pesado) add('sin_pesaje', 'animal', a.id, `${nombreAnimal(a.ide)}: sin pesajes`, 'Sin pesajes no hay peso, UGG ni GDP.', animal(a.id));
  }

  // Validez
  const pesajes = await q(`SELECT e.id, e.animal_id, a.ide, a.fecha_nacimiento, (e.ocurrido_en AT TIME ZONE $2)::date AS d, p.kg,
                                  lag(p.kg) OVER w AS kg_ant, lag((e.ocurrido_en AT TIME ZONE $2)::date) OVER w AS d_ant
                             FROM evento_vigente e JOIN pesaje p ON p.evento_id = e.id JOIN animal a ON a.id = e.animal_id
                            WHERE e.finca_id = $1 WINDOW w AS (PARTITION BY e.animal_id ORDER BY e.ocurrido_en, e.registrado_en)`, [zona]);
  for (const p of pesajes) {
    const kg = Number(p.kg);
    const d = dia(p.d)!;
    if (kg < u.pesoMinKg || kg > u.pesoMaxKg) add('peso_improbable', 'pesaje', p.id, `${nombreAnimal(p.ide)}: ${num(kg)} kg el ${ddmm(d)}`, `Umbral de la finca: ${num(u.pesoMinKg)} a ${num(u.pesoMaxKg)} kg.`, animal(p.animal_id));
    if (p.kg_ant !== null && p.d_ant !== null) {
      const dias = (Date.parse(d) - Date.parse(dia(p.d_ant)!)) / 86_400_000;
      if (dias >= 1) {
        const gdp = (kg - Number(p.kg_ant)) / dias;
        if (gdp > u.gdpMaxKgDia || gdp < u.gdpMinKgDia) add('gdp_improbable', 'pesaje', p.id, `${nombreAnimal(p.ide)}: ${num(gdp)} kg/día entre el ${ddmm(dia(p.d_ant)!)} y el ${ddmm(d)}`, `De ${num(Number(p.kg_ant))} a ${num(kg)} kg. Umbral: ${num(u.gdpMinKgDia)} a ${num(u.gdpMaxKgDia)} kg/día.`, animal(p.animal_id));
      }
    }
    if (p.fecha_nacimiento && d < dia(p.fecha_nacimiento)!) add('cronologia_invalida', 'pesaje', p.id, `${nombreAnimal(p.ide)}: pesaje del ${ddmm(d)} antes de nacer (${ddmm(dia(p.fecha_nacimiento)!)})`, 'Una de las dos fechas está mal.', animal(p.animal_id));
  }
  const limiteEdad = `${Number(hoy.slice(0, 4)) - u.edadMaxAnios}${hoy.slice(4)}`;
  for (const a of activos.filter((x) => x.fecha_nacimiento)) {
    const fn = dia(a.fecha_nacimiento)!;
    if (fn < limiteEdad) add('edad_improbable', 'animal', a.id, `${nombreAnimal(a.ide)}: nacido el ${ddmm(fn)}`, `Más de ${u.edadMaxAnios} años.`, animal(a.id));
    if (fn > hoy) add('cronologia_invalida', 'animal', a.id, `${nombreAnimal(a.ide)}: fecha de nacimiento futura (${ddmm(fn)})`, 'Corrija la fecha de nacimiento.', animal(a.id));
    else if (fn > dia(a.fecha_ingreso)!) add('cronologia_invalida', 'animal', a.id, `${nombreAnimal(a.ide)}: ingresó (${ddmm(dia(a.fecha_ingreso)!)}) antes de nacer (${ddmm(fn)})`, 'Una de las dos fechas está mal.', animal(a.id));
  }

  // Consistencia: inventario de animales e insumos
  for (const r of await q(`SELECT a.id, a.ide, count(*) AS n FROM pertenencia_lote pl JOIN animal a ON a.id = pl.animal_id WHERE a.finca_id = $1 AND pl.hasta IS NULL GROUP BY a.id, a.ide HAVING count(*) > 1`)) {
    add('animal_en_dos_lotes', 'animal', r.id, `${nombreAnimal(r.ide)}: está en ${r.n} lotes a la vez`, 'Un animal pertenece a un solo lote.', animal(r.id));
  }
  for (const r of await q(`SELECT DISTINCT a.id, a.ide FROM animal a JOIN venta_animal va ON va.animal_id = a.id JOIN venta v ON v.id = va.venta_id
                            WHERE a.finca_id = $1 AND a.estado = 'activo' AND v.estado = 'confirmada'`)) {
    add('vendido_activo', 'animal', r.id, `${nombreAnimal(r.ide)}: sigue activo con una venta confirmada`, 'El inventario cuenta un animal que ya salió.', animal(r.id));
  }
  for (const r of await q(`SELECT id, nombre, existencia, unidad FROM item_inventario WHERE finca_id = $1 AND activo AND existencia < 0`)) {
    add('existencia_negativa', 'item_inventario', r.id, `${r.nombre}: existencia ${num(Number(r.existencia))} ${r.unidad ?? ''}`.trim(), 'Se registraron más consumos o salidas que entradas.', `/fincas/${fincaId}/inventario`);
  }
  let financieros = 0;
  if (incluirFinancieros) {
    for (const r of await q(`SELECT v.id, v.fecha FROM venta v WHERE v.finca_id = $1 AND v.estado = 'confirmada'
                               AND (coalesce(v.total_animales_centavos, 0) <= 0 OR EXISTS (SELECT 1 FROM venta_animal va WHERE va.venta_id = v.id AND coalesce(va.precio_centavos, 0) <= 0))`)) {
      add('venta_sin_valor', 'venta', r.id, `Venta del ${ddmm(dia(r.fecha)!)} con valor cero o vacío`, 'Una venta confirmada debe tener valor.', `/fincas/${fincaId}/ventas`);
    }
    for (const r of await q(`SELECT c.id, c.fecha, c.descripcion FROM costo c JOIN costo_distribucion d ON d.costo_id = c.id
                              WHERE c.finca_id = $1 AND c.estado = 'vigente' GROUP BY c.id HAVING sum(d.monto_centavos) <> c.monto_centavos`)) {
      add('reparto_descuadrado', 'costo', r.id, `Costo "${r.descripcion}" del ${ddmm(dia(r.fecha)!)}: el reparto no suma el total`, 'El costo por animal o lote queda mal.', `/fincas/${fincaId}/costos`);
    }
    financieros = Number((await q(`SELECT (SELECT count(*) FROM venta WHERE finca_id = $1 AND estado = 'confirmada') + (SELECT count(*) FROM costo WHERE finca_id = $1 AND estado = 'vigente') AS n`))[0].n);
  }

  // Registros revisados por dimensión
  const c = (await q(`SELECT (SELECT count(*) FROM animal WHERE finca_id = $1) AS animales,
                             (SELECT count(*) FROM evento_vigente e JOIN pesaje p ON p.evento_id = e.id WHERE e.finca_id = $1) AS pesajes,
                             (SELECT count(*) FROM registro_sanitario WHERE finca_id = $1 AND estado = 'vigente') AS sanitarios,
                             (SELECT count(*) FROM operacion_sync WHERE finca_id = $1) AS sync,
                             (SELECT count(*) FROM item_inventario WHERE finca_id = $1 AND activo) AS items`))[0];
  const n = (k: string) => Number(c[k]);
  const evaluados: Record<DimensionCalidad, number> = {
    integridad: n('animales') + n('pesajes') + n('sanitarios') + n('sync'),
    completitud: activos.length,
    validez: n('pesajes') + activos.filter((a) => a.fecha_nacimiento).length,
    consistencia: activos.length + n('pesajes') + n('items') + financieros,
  };
  const hallazgos = out.filter((x) => incluirFinancieros || !TIPO_HALLAZGO[x.tipo]?.financiero);
  return { hallazgos, evaluados, indicador: indicadorCalidad(hallazgos, evaluados), umbrales: u, hoy };
}

/** Guarda la foto del día (evolución). */
async function guardarEvaluacion(db: Consultor, fincaId: string, r: ResultadoCalidad) {
  await db.query(
    `INSERT INTO evaluacion_calidad (finca_id, dia, puntaje, dimensiones, conteos) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (finca_id, dia) DO UPDATE SET puntaje = EXCLUDED.puntaje, dimensiones = EXCLUDED.dimensiones, conteos = EXCLUDED.conteos, evaluado_en = now()`,
    [fincaId, r.hoy, r.indicador.puntaje, JSON.stringify(r.indicador.dimensiones), JSON.stringify(r.indicador.conteos)]);
}

const ROLES_CALIDAD = (Object.entries(MATRIZ.calidad_datos) as [Rol, readonly string[]][]).filter(([, a]) => a.includes('leer')).map(([r]) => r);

/**
 * Alertas de calidad para el evaluador de alertas: una crítica por cada error crítico (inmediata, se cierra sola cuando
 * se corrige) y un aviso informativo cada 14 días de que el informe está disponible. El aviso se registra con sus
 * destinatarios; el informe NO se genera: solo cuando alguien elige "Generar informe" (§24.1).
 */
export async function alertasCalidad(db: Consultor, fincaId: string) {
  const r = await revisarCalidad(db, fincaId);
  await guardarEvaluacion(db, fincaId, r);
  const out: { tipo: string; clave: string; instancia: string; titulo: string; detalle: string | null; ruta: string | null; animalId?: string | null }[] = [];
  for (const x of r.hallazgos.filter((h) => TIPO_HALLAZGO[h.tipo]?.severidad === 'critica')) {
    const t = TIPO_HALLAZGO[x.tipo]!;
    const animalId = x.ruta?.startsWith('/animales/') ? x.ruta.slice('/animales/'.length) : null;
    out.push({ tipo: 'calidad_error_critico', clave: `calidad:${x.tipo}:${x.entidadId}`, instancia: `calidad:${x.tipo}:${x.entidadId}`, titulo: `${t.nombre}: ${x.titulo}`, detalle: t.comoCorregir, ruta: `/fincas/${fincaId}/calidad`, animalId });
  }
  const periodo = periodoAvisoCalidad(r.hoy);
  const destinatarios = (await db.query(
    `SELECT DISTINCT a.usuario_id FROM asignacion_rol a JOIN finca f ON f.id = a.finca_id JOIN membresia_cuenta m ON m.usuario_id = a.usuario_id AND m.cuenta_id = f.cuenta_id AND m.estado = 'activo'
      WHERE a.finca_id = $1 AND a.revocado_en IS NULL AND a.rol = ANY($2)`, [fincaId, ROLES_CALIDAD])).rows.map((x) => x.usuario_id);
  await db.query('INSERT INTO notificacion_calidad (id, finca_id, periodo, destinatarios) VALUES ($1,$2,$3,$4) ON CONFLICT (finca_id, periodo) DO NOTHING', [uuidv7(), fincaId, periodo, destinatarios]);
  const { critica, advertencia, incompleto } = r.indicador.conteos;
  out.push({ tipo: 'calidad_informe_disponible', clave: `calidad_aviso:${periodo}`, instancia: `calidad_aviso:${periodo}`, titulo: 'Hay un informe de calidad de datos disponible',
    detalle: `Hoy: ${critica} errores críticos, ${advertencia} advertencias y ${incompleto} registros incompletos. Ábralo en Calidad de datos y elija "Generar informe".`, ruta: `/fincas/${fincaId}/calidad` });
  return out;
}

const HallazgoSalida = z.object({
  tipo: z.string(), nombre: z.string(), dimension: z.string(), severidad: z.string(), entidad: z.string(), entidadId: z.string(),
  titulo: z.string(), detalle: z.string(), comoCorregir: z.string(), ruta: z.string().nullable(),
});
const UmbralesEsquema = z.object({ pesoMinKg: z.number(), pesoMaxKg: z.number(), gdpMinKgDia: z.number(), gdpMaxKgDia: z.number(), edadMaxAnios: z.number() });

export function rutasCalidad(app: App, { db }: Contexto) {
  app.get('/fincas/:id/calidad', {
    schema: {
      tags: ['calidad'], params: z.object({ id: uuid }),
      response: { 200: z.object({
        indicador: z.object({
          puntaje: z.number().nullable(), nivel: z.string(), limitadoPorCriticos: z.boolean(), formula: z.string(),
          dimensiones: z.array(z.object({ dimension: z.string(), evaluados: z.number(), afectados: z.number(), puntaje: z.number().nullable() })),
          conteos: z.object({ critica: z.number(), advertencia: z.number(), incompleto: z.number() }),
        }),
        hallazgos: z.array(HallazgoSalida), umbrales: UmbralesEsquema, puedeConfigurar: z.boolean(),
        evolucion: z.array(z.object({ dia: z.string(), puntaje: z.number().nullable(), conteos: z.object({ critica: z.number(), advertencia: z.number(), incompleto: z.number() }) })),
        avisos: z.array(z.object({ creadoEn: z.string(), destinatarios: z.number() })),
        informes: z.array(z.object({ id: z.string(), generadoEn: z.string(), formato: z.string(), version: z.number(), usuario: z.string() })),
      }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'calidad_datos', 'leer');
    const permisos = permisosEfectivos(ctx.permisos);
    const r = await revisarCalidad(db, ctx.fincaId, permisos.has('finanzas:leer'));
    await guardarEvaluacion(db, ctx.fincaId, r);
    const orden = { critica: 0, advertencia: 1, incompleto: 2 } as const;
    const hallazgos = r.hallazgos.map((x) => {
      const t = TIPO_HALLAZGO[x.tipo]!;
      return { ...x, nombre: t.nombre, dimension: t.dimension, severidad: t.severidad, comoCorregir: t.comoCorregir };
    }).sort((a, b) => orden[a.severidad] - orden[b.severidad] || a.tipo.localeCompare(b.tipo));
    const evolucion = (await db.query('SELECT dia, puntaje, conteos FROM evaluacion_calidad WHERE finca_id = $1 ORDER BY dia DESC LIMIT 30', [ctx.fincaId])).rows
      .reverse().map((e) => ({ dia: dia(e.dia)!, puntaje: e.puntaje === null ? null : Number(e.puntaje), conteos: e.conteos }));
    const avisos = (await db.query('SELECT creada_en, cardinality(destinatarios) AS n FROM notificacion_calidad WHERE finca_id = $1 ORDER BY creada_en DESC LIMIT 10', [ctx.fincaId])).rows
      .map((a) => ({ creadoEn: a.creada_en.toISOString(), destinatarios: Number(a.n) }));
    const informes = (await db.query(
      `SELECT i.id, i.generado_en, i.formato, i.version, u.nombre FROM informe_generado i JOIN usuario u ON u.id = i.usuario_id
        WHERE i.tipo = 'calidad_datos' AND $1 = ANY(i.fincas) ORDER BY i.generado_en DESC LIMIT 10`, [ctx.fincaId])).rows
      .map((i) => ({ id: i.id, generadoEn: i.generado_en.toISOString(), formato: i.formato, version: i.version, usuario: i.nombre }));
    return { indicador: r.indicador, hallazgos, umbrales: r.umbrales, puedeConfigurar: !ctx.archivada && !ctx.soloLectura, evolucion, avisos, informes };
  });

  /** Umbrales de la finca (quien ve la calidad de datos: propietario, copropietario y administrador). Un dato fuera del umbral es una advertencia, no un error. */
  app.put('/fincas/:id/calidad/umbrales', {
    schema: { tags: ['calidad'], params: z.object({ id: uuid }), body: UmbralesEsquema, response: { 200: UmbralesEsquema } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigirEscritura(ctx, 'calidad_datos', 'leer');
    const error = validarUmbrales(req.body);
    if (error) throw invalido('umbrales_invalidos', error);
    const antes = await umbralesFinca(db, ctx.fincaId);
    await db.query(
      `INSERT INTO configuracion_calidad (finca_id, umbrales, actualizado_por) VALUES ($1,$2,$3)
       ON CONFLICT (finca_id) DO UPDATE SET umbrales = EXCLUDED.umbrales, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
      [ctx.fincaId, JSON.stringify(req.body), usuarioId]);
    await auditar(db as never, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'calidad_datos', accion: 'configurar_umbrales', entidad: 'configuracion_calidad', entidadId: ctx.fincaId, anteriores: antes, nuevos: req.body });
    return req.body;
  });
}

