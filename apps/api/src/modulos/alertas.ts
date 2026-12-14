/**
 * Alertas y tareas (§16, §21.3). Las reglas se evalúan por finca al consultar (como máximo cada 5 minutos, o a pedido):
 * crean alertas nuevas sin duplicar (una abierta por clave; una situación ya cerrada no se repite) y cierran solas las
 * que dejaron de cumplirse. Nada se ejecuta solo: las alertas no mueven animales ni aprueban operaciones (D-093–D-096).
 */
import { z } from 'zod';
import {
  CATEGORIAS_ALERTA, ESTADOS_ABIERTOS, PRIORIDADES, TIPOS_ALERTA, TIPO_ALERTA, diaLocal, permisosEfectivos, puede, puedeVerAlerta, sumarDias,
  transicionAlerta, transicionTarea, uuidv7, validarConfiguracionAlerta,
  type EstadoAlerta, type EstadoTarea, type FuncionAlerta,
} from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion, type Consultor, type Db } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado, prohibido } from '../comun/errores';
import { contextoFinca, exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { kgPorUgg, resumenPotrero, zonaFinca } from './potreros-servicio';
import { agendaReproductiva } from './reproduccion';
import { cebaFinca } from './ceba-servicio';
import { alertasCalidad } from './calidad';

const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');
const dia = (v: Date | string | null) => (v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));
const ddmm = (iso: string) => iso.split('-').reverse().join('/');

/** Acciones de auditoría que generan una alerta de cambio sensible (§23). */
const ACCIONES_SENSIBLES: Record<string, string> = {
  anular: 'Anulación de un registro', anular_compra: 'Anulación de una compra', anular_costo: 'Anulación de un costo', anular_ingreso: 'Anulación de un ingreso',
  anular_consumo: 'Anulación de un consumo', cancelar_venta: 'Cancelación de una venta', revocar_rol: 'Revocación de un rol', asignar_rol: 'Asignación de un rol',
  archivar_finca: 'Finca archivada', editar_animal: 'Cambio en la identidad o datos de un animal', definir_participacion: 'Cambio en la participación de propietarios',
  definir_tasa_oportunidad: 'Cambio de la tasa de oportunidad',
};

interface Candidata {
  tipo: string; clave: string; instancia: string; titulo: string; detalle: string | null; ruta: string | null;
  animalId?: string | null; loteId?: string | null; destinatarioId?: string | null; autocierre?: boolean;
}

/** Contexto con permisos completos para evaluar reglas (las alertas se filtran después por persona). */
async function contextoSistema(db: Consultor, fincaId: string): Promise<ContextoFinca> {
  const f = (await db.query('SELECT cuenta_id, archivado_en FROM finca WHERE id = $1', [fincaId])).rows[0];
  return { fincaId, cuentaId: f.cuenta_id, archivada: !!f.archivado_en, soloLectura: false, esTitular: false, roles: ['propietario'], permisos: { roles: ['propietario'], estadoMembresia: 'activo' } };
}

export async function configuracionAlertas(db: Consultor, fincaId: string) {
  const filas = (await db.query('SELECT tipo, activa, anticipacion FROM configuracion_alerta WHERE finca_id = $1', [fincaId])).rows;
  const m = new Map(filas.map((r) => [r.tipo as string, r]));
  return TIPOS_ALERTA.map((t) => {
    const c = m.get(t.tipo);
    return { ...t, activa: t.obligatoria ? true : (c?.activa ?? true), anticipacionDias: c?.anticipacion ?? t.anticipacion };
  });
}

/** Reglas: situaciones que hoy merecen una alerta en la finca. */
async function candidatas(db: Consultor, fincaId: string, cfg: Map<string, { anticipacionDias: number | null }>): Promise<Candidata[]> {
  const ctx = await contextoSistema(db, fincaId);
  const hoy = diaLocal(new Date(), await zonaFinca(db, fincaId));
  const ant = (tipo: string) => cfg.get(tipo)?.anticipacionDias ?? TIPO_ALERTA[tipo]!.anticipacion ?? 0;
  const out: Candidata[] = [];
  const r = (sub: string) => `/fincas/${fincaId}/${sub}`;

  // Reproducción (agenda: mismas reglas que la pantalla de reproducción)
  const ag = await agendaReproductiva(db, ctx, Math.max(30, ant('parto_proximo')));
  for (const p of ag.partos) {
    if (p.fecha! < hoy) out.push({ tipo: 'parto_vencido', clave: `parto_vencido:${p.animalId}:${p.fecha}`, instancia: `parto_vencido:${p.animalId}:${p.fecha}`, titulo: `Hembra ${p.ide}: la fecha probable de parto (${ddmm(p.fecha!)}) pasó sin parto registrado`, detalle: 'Confirme el parto, el aborto o corrija el diagnóstico.', ruta: `/animales/${p.animalId}`, animalId: p.animalId });
    else if (p.fecha! <= sumarDias(hoy, ant('parto_proximo'))) out.push({ tipo: 'parto_proximo', clave: `parto_proximo:${p.animalId}`, instancia: `parto_proximo:${p.animalId}:${p.fecha}`, titulo: `Hembra ${p.ide}: parto probable el ${ddmm(p.fecha!)}`, detalle: 'Considere moverla al corral de parto (la aplicación no la mueve).', ruta: `/animales/${p.animalId}`, animalId: p.animalId });
  }
  for (const d of ag.diagnosticos.filter((x) => x.vencido)) out.push({ tipo: 'diagnostico_pendiente', clave: `diagnostico:${d.animalId}`, instancia: `diagnostico:${d.animalId}:${d.fecha}`, titulo: `Hembra ${d.ide}: diagnóstico de preñez pendiente`, detalle: d.detalle, ruta: `/animales/${d.animalId}`, animalId: d.animalId });
  for (const d of ag.destetes.filter((x) => x.vencido)) out.push({ tipo: 'destete_vencido', clave: `destete:${d.animalId}`, instancia: `destete:${d.animalId}`, titulo: `Cría ${d.ide ?? 'sin IDE'}: destete sugerido desde el ${ddmm(d.fecha!)}`, detalle: d.detalle, ruta: `/animales/${d.animalId}`, animalId: d.animalId });

  // Ceba
  const ceba = await cebaFinca(db, ctx);
  for (const l of ceba.lotes) for (const a of l.animales) {
    const clase = a.analisis.clase;
    if (clase && clase.codigo === ceba.clases[0]?.codigo) out.push({ tipo: 'gdp_baja', clave: `gdp_baja:${a.animalId}`, instancia: `gdp_baja:${a.animalId}:${a.analisis.ultimoPeso?.fecha}`, titulo: `Animal ${a.ide}: GDP baja (${String(a.analisis.gdp?.acumulada).replace(".", ",")} kg/día)`, detalle: 'Revise el protocolo alimentario con el veterinario o el administrador. La aplicación no cambia la alimentación.', ruta: `/animales/${a.animalId}`, animalId: a.animalId, loteId: l.lote?.id ?? null });
    const ult = a.analisis.ultimoPeso?.fecha ?? a.fechaIngreso;
    if (ult <= sumarDias(hoy, -ant('ceba_sin_pesaje'))) out.push({ tipo: 'ceba_sin_pesaje', clave: `ceba_sin_pesaje:${a.animalId}`, instancia: `ceba_sin_pesaje:${a.animalId}:${ult}`, titulo: `Animal ${a.ide}: sin pesaje desde el ${ddmm(ult)}`, detalle: 'Sin pesajes recientes la GDP queda desactualizada.', ruta: `/animales/${a.animalId}`, animalId: a.animalId, loteId: l.lote?.id ?? null });
  }

  // Sanidad
  for (const e of (await db.query(`SELECT e.id, e.nombre, e.estado, a.id AS animal_id, a.ide FROM enfermedad_animal e JOIN animal a ON a.id = e.animal_id WHERE a.finca_id = $1 AND a.estado = 'activo' AND e.estado IN ('sospechada', 'confirmada')`, [fincaId])).rows) {
    out.push({ tipo: 'enfermedad_activa', clave: `enfermedad:${e.id}`, instancia: `enfermedad:${e.id}`, titulo: `Animal ${e.ide ?? 'sin IDE'}: ${e.nombre} (${e.estado})`, detalle: 'Consulte al veterinario. La aplicación no diagnostica ni prescribe.', ruta: `/animales/${e.animal_id}`, animalId: e.animal_id });
  }
  for (const t of (await db.query(`SELECT id, tipo, fecha_fin_tratamiento, diagnostico FROM registro_sanitario WHERE finca_id = $1 AND estado = 'vigente' AND finalizado_en IS NULL AND fecha_fin_tratamiento BETWEEN $2 AND $3`, [fincaId, hoy, sumarDias(hoy, ant('tratamiento_termina'))])).rows) {
    out.push({ tipo: 'tratamiento_termina', clave: `tratamiento:${t.id}`, instancia: `tratamiento:${t.id}:${dia(t.fecha_fin_tratamiento)}`, titulo: `Tratamiento${t.diagnostico ? ` (${t.diagnostico})` : ''} termina el ${ddmm(dia(t.fecha_fin_tratamiento)!)}`, detalle: 'Registre la finalización o su seguimiento.', ruta: `/sanidad/${t.id}` });
  }
  for (const c of (await db.query(`SELECT c.id, c.motivo, c.salida_prevista, a.id AS animal_id, a.ide FROM cuarentena c JOIN animal a ON a.id = c.animal_id WHERE c.finca_id = $1 AND c.estado = 'activa' AND c.salida_prevista < $2`, [fincaId, hoy])).rows) {
    out.push({ tipo: 'cuarentena_vencida', clave: `cuarentena:${c.id}`, instancia: `cuarentena:${c.id}:${dia(c.salida_prevista)}`, titulo: `Animal ${c.ide ?? 'sin IDE'}: la salida prevista de cuarentena era el ${ddmm(dia(c.salida_prevista)!)}`, detalle: `Motivo: ${c.motivo}. La salida exige autorización.`, ruta: `/animales/${c.animal_id}`, animalId: c.animal_id });
  }

  // Inventario de insumos (la "situación" cambia con cada nueva compra o entrada)
  for (const i of (await db.query(
    `SELECT i.id, i.nombre, i.unidad, i.existencia, i.stock_minimo, i.alimento_id,
            (SELECT m.id FROM movimiento_inventario m WHERE m.item_id = i.id AND m.tipo IN ('compra', 'entrada', 'ajuste') ORDER BY m.registrado_en DESC LIMIT 1) AS ultima_entrada
       FROM item_inventario i WHERE i.finca_id = $1 AND (i.existencia <= 0 OR (i.stock_minimo IS NOT NULL AND i.existencia <= i.stock_minimo))
        AND EXISTS (SELECT 1 FROM movimiento_inventario m WHERE m.item_id = i.id)`, [fincaId])).rows) {
    const agotado = Number(i.existencia) <= 0;
    const tipo = agotado ? (i.alimento_id ? 'alimento_agotado' : 'insumo_agotado') : 'stock_bajo';
    out.push({ tipo, clave: `${agotado ? 'agotado' : 'stock_bajo'}:${i.id}`, instancia: `${agotado ? 'agotado' : 'stock_bajo'}:${i.id}:${i.ultima_entrada ?? 'inicial'}`,
      titulo: agotado ? `${i.nombre}: agotado` : `${i.nombre}: quedan ${Number(i.existencia)} ${i.unidad} (mínimo ${Number(i.stock_minimo)})`, detalle: agotado ? 'Sin existencia no se pueden registrar consumos de este insumo.' : 'Considere reponerlo.', ruta: r('inventario') });
  }
  for (const v of (await db.query(`SELECT v.id, v.fecha_prevista, t.nombre FROM venta v LEFT JOIN tercero t ON t.id = v.tercero_id WHERE v.finca_id = $1 AND v.estado = 'programada' AND v.fecha_prevista < $2`, [fincaId, hoy])).rows) {
    out.push({ tipo: 'venta_programada_vencida', clave: `venta:${v.id}`, instancia: `venta:${v.id}:${dia(v.fecha_prevista)}`, titulo: `Venta programada para el ${ddmm(dia(v.fecha_prevista)!)}${v.nombre ? ` (${v.nombre})` : ''} sin confirmar`, detalle: 'Confírmela o cancélela con motivo.', ruta: r('ventas') });
  }

  // Potreros
  const kg = await kgPorUgg(db, ctx.cuentaId);
  for (const p of (await db.query(`SELECT * FROM potrero WHERE finca_id = $1 AND estado <> 'inactivo'`, [fincaId])).rows) {
    const s = await resumenPotrero(db, p, kg);
    if (s.capacidad?.excede && s.loteActual) out.push({ tipo: 'potrero_sobrecarga', clave: `sobrecarga:${p.id}`, instancia: `sobrecarga:${p.id}:${s.loteActual.entrada}`, titulo: `Potrero ${s.codigo}: ${s.capacidad.actual} de ${s.capacidad.maximo} ${s.capacidad.unidad === 'ugg' ? 'UGG' : 'animales'}`, detalle: 'Está por encima de su capacidad. Evalúe mover parte del lote (la aplicación no lo mueve).', ruta: `/potreros/${p.id}`, loteId: s.loteActual.id });
    if (s.rotacion.vencida && s.loteActual) out.push({ tipo: 'rotacion_vencida', clave: `rotacion:${p.id}:${s.loteActual.entrada}`, instancia: `rotacion:${p.id}:${s.loteActual.entrada}`, titulo: `Potrero ${s.codigo}: rotación sugerida vencida`, detalle: s.rotacion.explicacion, ruta: `/potreros/${p.id}`, loteId: s.loteActual.id });
  }

  // Movimientos
  for (const m of (await db.query(`SELECT id, estado, solicitante_id, registrado_en, aprobado_en FROM movimiento WHERE finca_id = $1 AND ((estado = 'solicitado' AND registrado_en < now() - make_interval(days => $2)) OR (estado = 'aprobado' AND aprobado_en < now() - make_interval(days => $3)))`, [fincaId, ant('movimiento_por_aprobar'), ant('movimiento_por_ejecutar')])).rows) {
    const aprobar = m.estado === 'solicitado';
    out.push({ tipo: aprobar ? 'movimiento_por_aprobar' : 'movimiento_por_ejecutar', clave: `${aprobar ? 'mov_aprobar' : 'mov_ejecutar'}:${m.id}`, instancia: `${aprobar ? 'mov_aprobar' : 'mov_ejecutar'}:${m.id}`,
      titulo: aprobar ? `Solicitud de movimiento del ${ddmm(dia(m.registrado_en)!)} sin aprobar` : `Movimiento aprobado el ${ddmm(dia(m.aprobado_en)!)} sin ejecutar`, detalle: null, ruta: `/fincas/${fincaId}/movimientos`, destinatarioId: aprobar ? null : m.solicitante_id });
  }

  // Tareas vencidas: escalamiento a la dirección
  for (const t of (await db.query(`SELECT t.id, t.titulo, t.fecha_limite, u.nombre FROM tarea t JOIN usuario u ON u.id = t.responsable_id WHERE t.finca_id = $1 AND t.estado IN ('pendiente', 'en_proceso') AND t.fecha_limite < $2`, [fincaId, hoy])).rows) {
    out.push({ tipo: 'tarea_vencida', clave: `tarea:${t.id}`, instancia: `tarea:${t.id}`, titulo: `Tarea vencida: ${t.titulo}`, detalle: `Responsable: ${t.nombre}. Vencía el ${ddmm(dia(t.fecha_limite)!)}.`, ruta: '/tareas' });
  }

  // Cambios sensibles (auditoría): informativos, no se cierran solos
  const acciones = Object.keys(ACCIONES_SENSIBLES);
  for (const a of (await db.query(`SELECT a.id, a.accion, a.entidad, a.motivo, a.ocurrido_en, u.nombre FROM auditoria a LEFT JOIN usuario u ON u.id = a.usuario_id WHERE a.finca_id = $1 AND (a.accion = ANY($2) OR (a.accion = 'confirmar_venta' AND a.valores_nuevos->'excepcion' IS NOT NULL AND a.valores_nuevos->'excepcion' <> 'null'::jsonb) OR (a.accion = 'aprobar_movimiento' AND a.valores_nuevos->>'autoaprobacion' = 'true')) AND a.ocurrido_en >= now() - make_interval(days => $3) ORDER BY a.ocurrido_en`, [fincaId, acciones, ant('cambio_sensible')])).rows) {
    const nombre = ACCIONES_SENSIBLES[a.accion] ?? (a.accion === 'confirmar_venta' ? 'Venta con autorización sanitaria excepcional' : 'Movimiento autoaprobado');
    out.push({ tipo: 'cambio_sensible', clave: `audit:${a.id}`, instancia: `audit:${a.id}`, titulo: `${nombre} por ${a.nombre ?? 'el sistema'}`, detalle: a.motivo ? `Motivo: ${a.motivo}` : null, ruta: null, autocierre: false });
  }

  // Calidad de datos (§24): errores críticos inmediatos y aviso de informe disponible cada 14 días
  out.push(...await alertasCalidad(db, fincaId));
  return out;
}

/** Evalúa las reglas de la finca: crea las alertas nuevas y cierra las que ya no se cumplen. */
export async function evaluarAlertas(db: Db, fincaId: string, forzar = false): Promise<{ creadas: number; cerradas: number }> {
  if (!forzar) {
    const u = (await db.query(`SELECT 1 FROM evaluacion_alertas WHERE finca_id = $1 AND evaluado_en > now() - interval '5 minutes'`, [fincaId])).rows[0];
    if (u) return { creadas: 0, cerradas: 0 };
  }
  const conf = await configuracionAlertas(db, fincaId);
  const cfg = new Map(conf.map((c) => [c.tipo, c]));
  const todas = await candidatas(db, fincaId, cfg);
  const activas = todas.filter((c) => cfg.get(c.tipo)?.activa);
  return enTransaccion(db, async (tx) => {
    // Serializa evaluaciones concurrentes de la misma finca.
    await tx.query(`INSERT INTO evaluacion_alertas (finca_id, evaluado_en) VALUES ($1, now()) ON CONFLICT (finca_id) DO UPDATE SET evaluado_en = now()`, [fincaId]);
    await tx.query('SELECT 1 FROM evaluacion_alertas WHERE finca_id = $1 FOR UPDATE', [fincaId]);
    const f = (await tx.query('SELECT cuenta_id FROM finca WHERE id = $1', [fincaId])).rows[0];
    const abiertas = (await tx.query(`SELECT id, clave, tipo, autocierre FROM alerta WHERE finca_id = $1 AND estado IN ('pendiente', 'vista', 'en_proceso')`, [fincaId])).rows;
    const clavesAbiertas = new Set(abiertas.map((a) => a.clave));
    const vistas = new Set((await tx.query('SELECT instancia FROM alerta WHERE finca_id = $1 AND instancia = ANY($2)', [fincaId, activas.map((c) => c.instancia)])).rows.map((r) => r.instancia));
    let creadas = 0;
    for (const c of activas) {
      if (clavesAbiertas.has(c.clave) || vistas.has(c.instancia)) continue;
      const t = TIPO_ALERTA[c.tipo]!;
      await tx.query(
        `INSERT INTO alerta (id, cuenta_id, finca_id, tipo, categoria, prioridad, funcion, clave, instancia, titulo, detalle, ruta, animal_id, lote_id, destinatario_id, autocierre)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [uuidv7(), f.cuenta_id, fincaId, c.tipo, t.categoria, t.prioridad, t.funcion, c.clave, c.instancia, c.titulo, c.detalle, c.ruta, c.animalId ?? null, c.loteId ?? null, c.destinatarioId ?? null, c.autocierre ?? true]);
      clavesAbiertas.add(c.clave); vistas.add(c.instancia); creadas++;
    }
    // Cierre automático: la condición dejó de cumplirse o el tipo se desactivó.
    const vigentes = new Set(activas.map((c) => c.clave));
    let cerradas = 0;
    for (const a of abiertas) {
      if (!a.autocierre || vigentes.has(a.clave)) continue;
      const motivo = cfg.get(a.tipo)?.activa === false ? 'Tipo de alerta desactivado en la configuración de la finca.' : 'La condición ya no se cumple.';
      await tx.query(`UPDATE alerta SET estado = 'resuelta', cerrada_en = now(), cierre_motivo = $2, cierre_automatico = true WHERE id = $1`, [a.id, motivo]);
      cerradas++;
    }
    return { creadas, cerradas };
  });
}

const AlertaSalida = z.object({
  id: z.string(), fincaId: z.string(), tipo: z.string(), categoria: z.string(), prioridad: z.string(), titulo: z.string(), detalle: z.string().nullable(), ruta: z.string().nullable(),
  animalId: z.string().nullable(), loteId: z.string().nullable(), destinatario: z.string().nullable(), estado: z.string(), creadaEn: z.string(),
  vistaPor: z.string().nullable(), atendidaPor: z.string().nullable(), cerradaPor: z.string().nullable(), cerradaEn: z.string().nullable(), cierreMotivo: z.string().nullable(),
  cierreAutomatico: z.boolean(), puedeGestionar: z.boolean(), tareaAbierta: z.string().nullable(),
});
const TareaSalida = z.object({
  id: z.string(), fincaId: z.string(), titulo: z.string(), descripcion: z.string().nullable(), categoria: z.string(), prioridad: z.string(), responsableId: z.string(), responsable: z.string(),
  fechaLimite: z.string(), vencida: z.boolean(), alertaId: z.string().nullable(), animalId: z.string().nullable(), loteId: z.string().nullable(), estado: z.string(),
  creadaPor: z.string(), creadaEn: z.string(), cerradaPor: z.string().nullable(), cerradaEn: z.string().nullable(), notaCierre: z.string().nullable(), puedeCambiar: z.boolean(), puedeDescartar: z.boolean(),
});

const SELECT_ALERTA = `SELECT a.*, d.nombre AS destinatario, v.nombre AS vista_nombre, t.nombre AS atendida_nombre, c.nombre AS cerrada_nombre,
  (SELECT k.id FROM tarea k WHERE k.alerta_id = a.id AND k.estado IN ('pendiente', 'en_proceso')) AS tarea_abierta
  FROM alerta a LEFT JOIN usuario d ON d.id = a.destinatario_id LEFT JOIN usuario v ON v.id = a.vista_por LEFT JOIN usuario t ON t.id = a.atendida_por LEFT JOIN usuario c ON c.id = a.cerrada_por`;
const gestiona = (ctx: ContextoFinca, usuarioId: string, destinatarioId: string | null) => puede(ctx.permisos, 'alertas_tareas', 'editar') || destinatarioId === usuarioId;
function salidaAlerta(a: Record<string, any>, ctx: ContextoFinca, usuarioId: string) {
  return {
    id: a.id, fincaId: a.finca_id, tipo: a.tipo, categoria: a.categoria, prioridad: a.prioridad, titulo: a.titulo, detalle: a.detalle, ruta: a.ruta, animalId: a.animal_id, loteId: a.lote_id,
    destinatario: a.destinatario, estado: a.estado, creadaEn: a.creada_en.toISOString(), vistaPor: a.vista_nombre, atendidaPor: a.atendida_nombre, cerradaPor: a.cerrada_nombre,
    cerradaEn: a.cerrada_en ? a.cerrada_en.toISOString() : null, cierreMotivo: a.cierre_motivo, cierreAutomatico: a.cierre_automatico,
    puedeGestionar: gestiona(ctx, usuarioId, a.destinatario_id), tareaAbierta: a.tarea_abierta,
  };
}
const SELECT_TAREA = `SELECT t.*, r.nombre AS responsable, c.nombre AS creada_nombre, x.nombre AS cerrada_nombre FROM tarea t JOIN usuario r ON r.id = t.responsable_id JOIN usuario c ON c.id = t.creada_por LEFT JOIN usuario x ON x.id = t.cerrada_por`;
function salidaTarea(t: Record<string, any>, ctx: ContextoFinca, usuarioId: string, hoy: string) {
  const gestor = puede(ctx.permisos, 'alertas_tareas', 'editar');
  const abierta = t.estado === 'pendiente' || t.estado === 'en_proceso';
  return {
    id: t.id, fincaId: t.finca_id, titulo: t.titulo, descripcion: t.descripcion, categoria: t.categoria, prioridad: t.prioridad, responsableId: t.responsable_id, responsable: t.responsable,
    fechaLimite: dia(t.fecha_limite)!, vencida: abierta && dia(t.fecha_limite)! < hoy, alertaId: t.alerta_id, animalId: t.animal_id, loteId: t.lote_id, estado: t.estado,
    creadaPor: t.creada_nombre, creadaEn: t.creada_en.toISOString(), cerradaPor: t.cerrada_nombre, cerradaEn: t.cerrada_en ? t.cerrada_en.toISOString() : null, notaCierre: t.nota_cierre,
    puedeCambiar: abierta && (gestor || t.responsable_id === usuarioId), puedeDescartar: abierta && gestor,
  };
}

/** Alertas abiertas visibles para la persona en una finca (las reglas se evalúan antes). Las usa también el tablero. */
export async function alertasVisibles(db: Db, ctx: ContextoFinca, usuarioId: string, abiertas = true) {
  exigir(ctx, 'alertas_tareas', 'leer');
  await evaluarAlertas(db, ctx.fincaId);
  const filas = (await db.query(`${SELECT_ALERTA} WHERE a.finca_id = $1 AND (a.estado IN ('pendiente', 'vista', 'en_proceso')) = $2 ORDER BY CASE a.prioridad WHEN 'critica' THEN 0 WHEN 'importante' THEN 1 ELSE 2 END, a.creada_en DESC LIMIT 500`, [ctx.fincaId, abiertas])).rows;
  const permisos = permisosEfectivos(ctx.permisos);
  return filas.filter((a) => puedeVerAlerta(permisos, usuarioId, { funcion: a.funcion as FuncionAlerta, destinatarioId: a.destinatario_id }));
}

/** Tareas de la finca: quien gestiona ve todas; los demás, solo las suyas. */
export async function tareasVisibles(db: Consultor, ctx: ContextoFinca, usuarioId: string, abiertas = true) {
  exigir(ctx, 'alertas_tareas', 'leer');
  const todas = puede(ctx.permisos, 'alertas_tareas', 'editar');
  return (await db.query(`${SELECT_TAREA} WHERE t.finca_id = $1 AND (t.estado IN ('pendiente', 'en_proceso')) = $2 AND ($3 OR t.responsable_id = $4) ORDER BY t.fecha_limite, t.creada_en LIMIT 500`, [ctx.fincaId, abiertas, todas, usuarioId])).rows;
}

export function rutasAlertas(app: App, { db }: Contexto) {
  app.get('/fincas/:id/alertas', {
    schema: { tags: ['alertas'], params: z.object({ id: uuid }), querystring: z.object({ estado: z.enum(['abiertas', 'cerradas']).default('abiertas'), categoria: z.enum(CATEGORIAS_ALERTA).optional() }), response: { 200: z.array(AlertaSalida) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    const filas = await alertasVisibles(db, ctx, usuarioId, req.query.estado === 'abiertas');
    return filas.filter((a) => !req.query.categoria || a.categoria === req.query.categoria).map((a) => salidaAlerta(a, ctx, usuarioId));
  });

  app.post('/fincas/:id/alertas/evaluar', {
    schema: { tags: ['alertas'], params: z.object({ id: uuid }), response: { 200: z.object({ creadas: z.number(), cerradas: z.number() }) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'alertas_tareas', 'editar');
    return evaluarAlertas(db, ctx.fincaId, true);
  });

  app.post('/alertas/:id/estado', {
    schema: { tags: ['alertas'], params: z.object({ id: uuid }), body: z.object({ estado: z.enum(['vista', 'en_proceso', 'resuelta', 'descartada']), motivo: z.string().trim().max(500).nullish() }), response: { 200: AlertaSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const a = (await tx.query('SELECT * FROM alerta WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!a) throw noEncontrado('Alerta no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id).catch(() => { throw noEncontrado('Alerta no encontrada.'); });
      if (!puedeVerAlerta(permisosEfectivos(ctx.permisos), usuarioId, { funcion: a.funcion, destinatarioId: a.destinatario_id })) throw noEncontrado('Alerta no encontrada.');
      const nuevo = req.body.estado as EstadoAlerta;
      const error = transicionAlerta(a.estado, nuevo, { puedeGestionar: gestiona(ctx, usuarioId, a.destinatario_id), motivo: req.body.motivo });
      if (error) throw (error.includes('autorización') ? prohibido(error) : conflicto('transicion_invalida', error));
      if (nuevo !== 'vista' && (ctx.archivada || ctx.soloLectura)) throw prohibido('La finca no admite cambios.');
      if (nuevo === 'vista') await tx.query(`UPDATE alerta SET estado = 'vista', vista_por = $2, vista_en = now() WHERE id = $1`, [a.id, usuarioId]);
      else if (nuevo === 'en_proceso') await tx.query(`UPDATE alerta SET estado = 'en_proceso', atendida_por = $2, atendida_en = now() WHERE id = $1`, [a.id, usuarioId]);
      else await tx.query(`UPDATE alerta SET estado = $3, cerrada_por = $2, cerrada_en = now(), cierre_motivo = $4 WHERE id = $1`, [a.id, usuarioId, nuevo, req.body.motivo!.trim()]);
      if (nuevo !== 'vista') await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alertas', accion: `alerta_${nuevo}`, entidad: 'alerta', entidadId: a.id, anteriores: { estado: a.estado }, nuevos: { estado: nuevo }, motivo: req.body.motivo ?? null });
      return salidaAlerta((await tx.query(`${SELECT_ALERTA} WHERE a.id = $1`, [a.id])).rows[0], ctx, usuarioId);
    });
  });

  app.get('/fincas/:id/alertas/configuracion', {
    schema: { tags: ['alertas'], params: z.object({ id: uuid }), response: { 200: z.array(z.object({ tipo: z.string(), nombre: z.string(), categoria: z.string(), prioridad: z.string(), obligatoria: z.boolean(), activa: z.boolean(), anticipacionDias: z.number().nullable(), anticipacionTexto: z.string().nullable() })) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'alertas_tareas', 'editar');
    return (await configuracionAlertas(db, ctx.fincaId)).map((c) => ({ tipo: c.tipo, nombre: c.nombre, categoria: c.categoria, prioridad: c.prioridad, obligatoria: c.obligatoria, activa: c.activa, anticipacionDias: c.anticipacionDias, anticipacionTexto: c.anticipacionTexto }));
  });

  app.put('/fincas/:id/alertas/configuracion/:tipo', {
    schema: { tags: ['alertas'], params: z.object({ id: uuid, tipo: z.string().max(60) }), body: z.object({ activa: z.boolean(), anticipacionDias: z.number().int().nullish() }), response: { 200: z.object({ ok: z.boolean() }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'alertas_tareas');
      const error = validarConfiguracionAlerta(req.params.tipo, req.body.activa, req.body.anticipacionDias ?? null);
      if (error) throw invalido('configuracion_invalida', error);
      await tx.query(
        `INSERT INTO configuracion_alerta (finca_id, tipo, activa, anticipacion, actualizado_por) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (finca_id, tipo) DO UPDATE SET activa = EXCLUDED.activa, anticipacion = EXCLUDED.anticipacion, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
        [ctx.fincaId, req.params.tipo, req.body.activa, req.body.anticipacionDias ?? null, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'alertas', accion: 'configurar_alerta', entidad: 'configuracion_alerta', entidadId: req.params.tipo, nuevos: req.body });
    });
    await db.query(`UPDATE evaluacion_alertas SET evaluado_en = 'epoch' WHERE finca_id = $1`, [req.params.id]);
    return { ok: true };
  });

  // ------------------------------------------------------------ Tareas
  app.get('/fincas/:id/tareas', {
    schema: { tags: ['tareas'], params: z.object({ id: uuid }), querystring: z.object({ estado: z.enum(['abiertas', 'cerradas']).default('abiertas') }), response: { 200: z.array(TareaSalida) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    const hoy = diaLocal(new Date(), await zonaFinca(db, ctx.fincaId));
    return (await tareasVisibles(db, ctx, usuarioId, req.query.estado === 'abiertas')).map((t) => salidaTarea(t, ctx, usuarioId, hoy));
  });

  app.get('/fincas/:id/tareas/responsables', {
    schema: { tags: ['tareas'], params: z.object({ id: uuid }), response: { 200: z.array(z.object({ id: z.string(), nombre: z.string(), roles: z.array(z.string()) })) } },
  }, async (req) => {
    const ctx = await contextoFinca(db, usuarioDe(req).usuarioId, req.params.id);
    exigir(ctx, 'alertas_tareas', 'editar');
    return (await db.query(
      `SELECT u.id, u.nombre, array_agg(DISTINCT a.rol) AS roles FROM asignacion_rol a JOIN usuario u ON u.id = a.usuario_id
         JOIN membresia_cuenta m ON m.usuario_id = u.id AND m.cuenta_id = $2 AND m.estado = 'activo'
        WHERE a.finca_id = $1 AND a.revocado_en IS NULL GROUP BY u.id ORDER BY u.nombre`, [ctx.fincaId, ctx.cuentaId])).rows;
  });

  app.post('/fincas/:id/tareas', {
    schema: {
      tags: ['tareas'], params: z.object({ id: uuid }),
      body: z.object({
        operationId: uuid, titulo: z.string().trim().min(3).max(200), descripcion: z.string().trim().max(2000).nullish(), prioridad: z.enum(PRIORIDADES).default('importante'),
        categoria: z.enum(CATEGORIAS_ALERTA).nullish(), responsableId: uuid, fechaLimite: fecha, alertaId: uuid.nullish(), animalId: uuid.nullish(), loteId: uuid.nullish(),
      }),
      response: { 201: z.object({ id: z.string(), repetida: z.boolean() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const previa = async () => (await db.query('SELECT id, creada_por FROM tarea WHERE operation_id = $1', [b.operationId])).rows[0];
    const p0 = await previa();
    if (p0) { if (p0.creada_por !== usuarioId) throw conflicto('operacion_ajena', 'El identificador de operación ya fue usado por otra persona.'); return reply.status(201).send({ id: p0.id, repetida: true }); }
    try {
      const id = await enTransaccion(db, async (tx) => {
        const ctx = await contextoFinca(tx, usuarioId, req.params.id);
        exigirEscritura(ctx, 'alertas_tareas');
        const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
        if (b.fechaLimite < hoy) throw invalido('fecha_pasada', 'La fecha límite no puede estar en el pasado.');
        const resp = (await tx.query(
          `SELECT 1 FROM asignacion_rol a JOIN membresia_cuenta m ON m.usuario_id = a.usuario_id AND m.cuenta_id = $3 AND m.estado = 'activo'
            WHERE a.finca_id = $1 AND a.usuario_id = $2 AND a.revocado_en IS NULL LIMIT 1`, [ctx.fincaId, b.responsableId, ctx.cuentaId])).rows[0];
        if (!resp) throw invalido('responsable_invalido', 'El responsable debe tener un rol activo en esta finca.');
        let categoria = b.categoria ?? 'tareas';
        let animalId = b.animalId ?? null, loteId = b.loteId ?? null;
        if (b.alertaId) {
          const a = (await tx.query('SELECT * FROM alerta WHERE id = $1 AND finca_id = $2 FOR UPDATE', [b.alertaId, ctx.fincaId])).rows[0];
          if (!a) throw noEncontrado('Alerta no encontrada.');
          if (!ESTADOS_ABIERTOS.includes(a.estado)) throw conflicto('alerta_cerrada', 'La alerta ya está cerrada.');
          categoria = a.categoria; animalId = animalId ?? a.animal_id; loteId = loteId ?? a.lote_id;
          if (a.estado !== 'en_proceso') await tx.query(`UPDATE alerta SET estado = 'en_proceso', atendida_por = $2, atendida_en = now() WHERE id = $1`, [a.id, usuarioId]);
        }
        if (animalId && !(await tx.query('SELECT 1 FROM animal WHERE id = $1 AND finca_id = $2', [animalId, ctx.fincaId])).rows[0]) throw noEncontrado('Animal no encontrado.');
        if (loteId && !(await tx.query('SELECT 1 FROM lote WHERE id = $1 AND finca_id = $2', [loteId, ctx.fincaId])).rows[0]) throw noEncontrado('Lote no encontrado.');
        const nid = uuidv7();
        await tx.query(
          `INSERT INTO tarea (id, cuenta_id, finca_id, titulo, descripcion, categoria, prioridad, responsable_id, fecha_limite, alerta_id, animal_id, lote_id, creada_por, operation_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [nid, ctx.cuentaId, ctx.fincaId, b.titulo, b.descripcion ?? null, categoria, b.prioridad, b.responsableId, b.fechaLimite, b.alertaId ?? null, animalId, loteId, usuarioId, b.operationId]);
        await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'tareas', accion: 'crear_tarea', entidad: 'tarea', entidadId: nid, nuevos: b, operationId: b.operationId });
        return nid;
      });
      return reply.status(201).send({ id, repetida: false });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        const p = await previa();
        if (p) { if (p.creada_por !== usuarioId) throw conflicto('operacion_ajena', 'El identificador de operación ya fue usado por otra persona.'); return reply.status(201).send({ id: p.id, repetida: true }); }
        throw conflicto('tarea_duplicada', 'Esta alerta ya tiene una tarea abierta.');
      }
      throw e;
    }
  });

  app.post('/tareas/:id/estado', {
    schema: { tags: ['tareas'], params: z.object({ id: uuid }), body: z.object({ estado: z.enum(['en_proceso', 'resuelta', 'descartada']), nota: z.string().trim().max(1000).nullish() }), response: { 200: TareaSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    return enTransaccion(db, async (tx) => {
      const t = (await tx.query('SELECT * FROM tarea WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!t) throw noEncontrado('Tarea no encontrada.');
      const ctx = await contextoFinca(tx, usuarioId, t.finca_id).catch(() => { throw noEncontrado('Tarea no encontrada.'); });
      const gestor = puede(ctx.permisos, 'alertas_tareas', 'editar');
      if (!gestor && t.responsable_id !== usuarioId) throw noEncontrado('Tarea no encontrada.');
      if (ctx.archivada || ctx.soloLectura) throw prohibido('La finca no admite cambios.');
      const nuevo = req.body.estado as EstadoTarea;
      // Reintento desde un dispositivo sin conexión (§19): si la tarea ya quedó en ese estado por esta misma persona, se responde igual sin repetir nada.
      if (t.estado === nuevo && (nuevo === 'en_proceso' || t.cerrada_por === usuarioId)) {
        const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
        return salidaTarea((await tx.query(`${SELECT_TAREA} WHERE t.id = $1`, [t.id])).rows[0], ctx, usuarioId, hoy);
      }
      const error = transicionTarea(t.estado, nuevo, { esResponsable: t.responsable_id === usuarioId, puedeGestionar: gestor, nota: req.body.nota });
      if (error) throw (error.startsWith('Solo') ? prohibido(error) : conflicto('transicion_invalida', error));
      if (nuevo === 'en_proceso') await tx.query(`UPDATE tarea SET estado = 'en_proceso', iniciada_en = now() WHERE id = $1`, [t.id]);
      else await tx.query(`UPDATE tarea SET estado = $2, cerrada_por = $3, cerrada_en = now(), nota_cierre = $4 WHERE id = $1`, [t.id, nuevo, usuarioId, req.body.nota!.trim()]);
      // Resolver la tarea resuelve la alerta que la originó (queda el motivo).
      if (nuevo === 'resuelta' && t.alerta_id) {
        await tx.query(`UPDATE alerta SET estado = 'resuelta', cerrada_por = $2, cerrada_en = now(), cierre_motivo = $3 WHERE id = $1 AND estado IN ('pendiente', 'vista', 'en_proceso')`, [t.alerta_id, usuarioId, `Tarea resuelta: ${req.body.nota!.trim()}`]);
      }
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'tareas', accion: `tarea_${nuevo}`, entidad: 'tarea', entidadId: t.id, anteriores: { estado: t.estado }, nuevos: { estado: nuevo }, motivo: req.body.nota ?? null });
      const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
      return salidaTarea((await tx.query(`${SELECT_TAREA} WHERE t.id = $1`, [t.id])).rows[0], ctx, usuarioId, hoy);
    });
  });
}
