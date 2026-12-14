/**
 * Auditoría ampliada (§23): consulta con filtros (persona, módulo, acción, registro, texto y fechas), nombres de quien
 * solicitó, aprobó y ejecutó, y exportación a Excel, CSV o PDF solo con `auditoria_exportar` (propietario). Cada
 * exportación queda a su vez en la auditoría. Los valores financieros se ocultan a quien no tiene finanzas.
 */
import { z } from 'zod';
import {
  FORMATOS_INFORME, MAX_FILAS_EXPORTACION, TIPO_MIME, nombreModuloAuditoria, permisosEfectivos, resumenValores, valoresVisibles,
  type FormatoInforme, type ModeloInforme,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { auditar } from '../comun/auditoria';
import { contextoFinca, exigir, type ContextoFinca } from '../comun/acceso';
import { invalido } from '../comun/errores';
import type { Db } from '../db/pool';
import { renderizar } from './informes';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const Filtros = z.object({
  desde: fecha.optional(), hasta: fecha.optional(), usuarioId: uuid.optional(), modulo: z.string().max(60).optional(),
  accion: z.string().max(80).optional(), entidad: z.string().max(80).optional(), entidadId: z.string().max(80).optional(), texto: z.string().max(100).optional(),
});
type Filtros = z.infer<typeof Filtros>;

const Entrada = z.object({
  id: z.string(), ocurridoEn: z.string(), usuarioId: z.string().nullable(), usuario: z.string().nullable(), dispositivo: z.string().nullable(),
  modulo: z.string(), moduloNombre: z.string(), accion: z.string(), entidad: z.string(), entidadId: z.string().nullable(),
  valoresAnteriores: z.unknown(), valoresNuevos: z.unknown(), motivo: z.string().nullable(),
  solicitante: z.string().nullable(), aprobador: z.string().nullable(), ejecutor: z.string().nullable(),
});

/** Consulta filtrada (la zona horaria de las fechas es la de Colombia). */
async function consultar(db: Db, ctx: ContextoFinca, f: Filtros, limite: number, antesDe?: string) {
  if (f.desde && f.hasta && f.hasta < f.desde) throw invalido('periodo_invalido', 'La fecha final es anterior a la inicial.');
  const { rows } = await db.query(
    `SELECT a.*, u.nombre AS usuario, s.nombre AS solicitante, ap.nombre AS aprobador, e.nombre AS ejecutor
       FROM auditoria a
       LEFT JOIN usuario u ON u.id = a.usuario_id LEFT JOIN usuario s ON s.id = a.solicitante_id
       LEFT JOIN usuario ap ON ap.id = a.aprobador_id LEFT JOIN usuario e ON e.id = a.ejecutor_id
      WHERE a.finca_id = $1
        AND ($2::timestamptz IS NULL OR a.ocurrido_en < $2)
        AND ($3::date IS NULL OR a.ocurrido_en >= ($3::date)::timestamp AT TIME ZONE 'America/Bogota')
        AND ($4::date IS NULL OR a.ocurrido_en < ($4::date + 1)::timestamp AT TIME ZONE 'America/Bogota')
        AND ($5::uuid IS NULL OR a.usuario_id = $5 OR a.solicitante_id = $5 OR a.aprobador_id = $5 OR a.ejecutor_id = $5)
        AND ($6::text IS NULL OR a.modulo = $6)
        AND ($7::text IS NULL OR a.accion = $7)
        AND ($8::text IS NULL OR a.entidad = $8)
        AND ($9::text IS NULL OR a.entidad_id = $9)
        AND ($10::text IS NULL OR a.motivo ILIKE '%' || $10 || '%' OR a.accion ILIKE '%' || $10 || '%' OR a.entidad_id ILIKE '%' || $10 || '%')
      ORDER BY a.ocurrido_en DESC, a.id DESC LIMIT $11`,
    [ctx.fincaId, antesDe ?? null, f.desde ?? null, f.hasta ?? null, f.usuarioId ?? null, f.modulo ?? null, f.accion ?? null,
      f.entidad ?? null, f.entidadId ?? null, f.texto?.trim() || null, limite]);
  const permisos = permisosEfectivos(ctx.permisos);
  return rows.map((r) => ({
    id: r.id, ocurridoEn: r.ocurrido_en.toISOString(), usuarioId: r.usuario_id, usuario: r.usuario ?? null, dispositivo: r.dispositivo,
    modulo: r.modulo, moduloNombre: nombreModuloAuditoria(r.modulo), accion: r.accion, entidad: r.entidad, entidadId: r.entidad_id,
    valoresAnteriores: valoresVisibles(permisos, r.modulo, r.valores_anteriores), valoresNuevos: valoresVisibles(permisos, r.modulo, r.valores_nuevos),
    motivo: r.motivo, solicitante: r.solicitante ?? null, aprobador: r.aprobador ?? null, ejecutor: r.ejecutor ?? null,
  }));
}

export async function rutasAuditoria(app: App, { db }: Contexto) {
  app.get('/fincas/:id/auditoria', {
    schema: {
      tags: ['auditoria'], params: z.object({ id: uuid }),
      querystring: Filtros.extend({ limite: z.coerce.number().int().min(1).max(500).default(100), antesDe: z.string().datetime().optional() }),
      response: { 200: z.array(Entrada) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'auditoria', 'leer');
    const { limite, antesDe, ...f } = req.query;
    return consultar(db, ctx, f, limite, antesDe);
  });

  /** Valores para los filtros: módulos y acciones registrados en la finca y las personas que aparecen. */
  app.get('/fincas/:id/auditoria/opciones', {
    schema: {
      tags: ['auditoria'], params: z.object({ id: uuid }),
      response: { 200: z.object({
        modulos: z.array(z.object({ valor: z.string(), nombre: z.string() })), acciones: z.array(z.string()),
        personas: z.array(z.object({ id: z.string(), nombre: z.string() })), puedeExportar: z.boolean(),
      }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'auditoria', 'leer');
    const modulos = (await db.query('SELECT DISTINCT modulo FROM auditoria WHERE finca_id = $1 ORDER BY modulo', [ctx.fincaId])).rows;
    const acciones = (await db.query('SELECT DISTINCT accion FROM auditoria WHERE finca_id = $1 ORDER BY accion', [ctx.fincaId])).rows;
    const personas = (await db.query(
      `SELECT DISTINCT u.id, u.nombre FROM auditoria a JOIN usuario u ON u.id IN (a.usuario_id, a.solicitante_id, a.aprobador_id, a.ejecutor_id)
        WHERE a.finca_id = $1 ORDER BY u.nombre`, [ctx.fincaId])).rows;
    return {
      modulos: modulos.map((m) => ({ valor: m.modulo, nombre: nombreModuloAuditoria(m.modulo) })), acciones: acciones.map((a) => a.accion),
      personas: personas.map((p) => ({ id: p.id, nombre: p.nombre })), puedeExportar: permisosEfectivos(ctx.permisos).has('auditoria_exportar:editar'),
    };
  });

  /** Exportación (solo propietario, §23). La exportación misma queda auditada con sus filtros y el número de filas. */
  app.post('/fincas/:id/auditoria/exportar', {
    schema: {
      tags: ['auditoria'], params: z.object({ id: uuid }), body: Filtros.extend({ formato: z.enum(FORMATOS_INFORME) }),
      response: { 200: z.object({ nombre: z.string(), tipoMime: z.string(), base64: z.string(), filas: z.number(), truncado: z.boolean() }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'auditoria', 'leer');
    exigir(ctx, 'auditoria_exportar', 'editar');
    const { formato, ...f } = req.body;
    const filas = await consultar(db, ctx, f, MAX_FILAS_EXPORTACION + 1);
    const truncado = filas.length > MAX_FILAS_EXPORTACION;
    if (truncado) filas.length = MAX_FILAS_EXPORTACION;
    const finca = (await db.query('SELECT nombre FROM finca WHERE id = $1', [ctx.fincaId])).rows[0].nombre as string;
    const quien = (await db.query('SELECT nombre FROM usuario WHERE id = $1', [usuarioId])).rows[0].nombre as string;
    const filtrosTexto = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(', ') || 'sin filtros';
    const hora = (iso: string) => new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const texto = (v: unknown) => (typeof v === 'string' ? v : resumenValores(v));
    const modelo: ModeloInforme = {
      titulo: 'Auditoría', subtitulo: `Finca: ${finca}`, encabezado: [`Exportado por ${quien}`, `Filtros: ${filtrosTexto}`],
      tablas: [{
        titulo: 'Registros de auditoría',
        columnas: [
          { titulo: 'Fecha y hora', tipo: 'texto' }, { titulo: 'Persona', tipo: 'texto' }, { titulo: 'Módulo', tipo: 'texto' }, { titulo: 'Acción', tipo: 'texto' },
          { titulo: 'Registro', tipo: 'texto' }, { titulo: 'Identificador', tipo: 'texto' }, { titulo: 'Valores anteriores', tipo: 'texto' }, { titulo: 'Valores nuevos', tipo: 'texto' },
          { titulo: 'Motivo', tipo: 'texto' }, { titulo: 'Solicitó', tipo: 'texto' }, { titulo: 'Aprobó', tipo: 'texto' }, { titulo: 'Ejecutó', tipo: 'texto' }, { titulo: 'Dispositivo', tipo: 'texto' },
        ],
        filas: filas.map((r) => [hora(r.ocurridoEn), r.usuario, r.moduloNombre, r.accion, r.entidad, r.entidadId, texto(r.valoresAnteriores), texto(r.valoresNuevos),
          r.motivo, r.solicitante, r.aprobador, r.ejecutor, r.dispositivo]),
      }],
      notas: [`${filas.length} registros, del más reciente al más antiguo.`, ...(truncado ? [`Se exportaron solo los ${MAX_FILAS_EXPORTACION} más recientes: use filtros de fecha para el resto.`] : [])],
    };
    const archivo = await renderizar(modelo, formato as FormatoInforme);
    await auditar(db as never, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'auditoria', accion: 'exportar_auditoria', entidad: 'auditoria', nuevos: { formato, filtros: f, filas: filas.length, truncado } });
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    return { nombre: `auditoria_${hoy}.${formato}`, tipoMime: TIPO_MIME[formato as FormatoInforme], base64: archivo.toString('base64'), filas: filas.length, truncado };
  });
}
