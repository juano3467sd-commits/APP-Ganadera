/** Reglas del módulo de ceba (§10) compartidas entre rutas directas y sincronización offline. */
import {
  analizarCeba, clasesDesdeLimites, diaLocal, frenteAlLote, kgAArrobas, puede, redondear, resumenLoteCeba, uuidv7,
  type AnalisisCeba, type ClaseGdp, type Pesaje,
} from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { exigir, exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca, configCuenta, exigirApto, registrarPesaje } from './animales-servicio';
import { zonaFinca } from './potreros-servicio';

const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const num = (v: string | null) => (v === null ? null : Number(v));

export interface DatosCeba {
  id?: string;
  animalId: string;
  ocurridoEn: string;                 // fecha real del ingreso a ceba
  registradoEn?: string;
  origen: 'compra' | 'nacido_finca' | 'traslado' | 'otro';
  sistemaAlimentacion: 'pastoreo' | 'pastoreo_suplementado' | 'semiestabulado' | 'estabulado';
  pesoEntradaKg?: number | null;
  precioCompraCentavos?: number | null;
  pesoObjetivoKg?: number | null;
  fechaObjetivo?: string | null;
  pesoMinimoVentaKg?: number | null;
  observaciones?: string | null;
  operationId?: string | null;
  dispositivo?: string | null;
}

export async function clasesCuenta(db: Consultor, cuentaId: string): Promise<ClaseGdp[]> {
  const c = await configCuenta(db, cuentaId);
  return clasesDesdeLimites(c.gdpBajaMax, c.gdpMediaMax);
}

/** Pesajes vigentes por animal, con el día en la zona de la finca donde se pesó (§22). */
export async function pesajesDe(db: Consultor, animalIds: string[]): Promise<Map<string, Pesaje[]>> {
  const m = new Map<string, Pesaje[]>(animalIds.map((id) => [id, []]));
  if (!animalIds.length) return m;
  const { rows } = await db.query<{ animal_id: string; kg: string; dia: string }>(
    `SELECT p.animal_id, p.kg, to_char(e.ocurrido_en AT TIME ZONE f.zona_horaria, 'YYYY-MM-DD') AS dia
       FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id JOIN finca f ON f.id = e.finca_id
      WHERE p.animal_id = ANY($1::uuid[]) ORDER BY e.ocurrido_en, e.registrado_en`, [animalIds]);
  for (const r of rows) m.get(r.animal_id)!.push({ fecha: r.dia, kg: Number(r.kg) });
  return m;
}

export async function iniciarCeba(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosCeba) {
  exigirEscritura(ctx, 'ceba');
  // El precio de compra es información financiera (§5.1): solo con permiso de finanzas.
  if (d.precioCompraCentavos !== undefined && d.precioCompraCentavos !== null) exigir(ctx, 'finanzas', 'editar');
  if (Date.parse(d.ocurridoEn) > Date.now() + 60_000) throw invalido('fecha_futura', 'La fecha de ingreso no puede estar en el futuro.');
  const a = await animalDeFinca(tx, d.animalId, true);
  if (a.finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado en esta finca.');
  exigirApto(a);
  const zona = await zonaFinca(tx, ctx.fincaId);
  const fechaIngreso = diaLocal(d.ocurridoEn, zona);
  if (a.fecha_nacimiento && fechaIngreso < dia(a.fecha_nacimiento)!) throw invalido('cronologia_invalida', 'La fecha de ingreso es anterior al nacimiento del animal.');
  if (d.fechaObjetivo && d.fechaObjetivo <= fechaIngreso) throw invalido('fecha_objetivo_invalida', 'La fecha objetivo debe ser posterior al ingreso.');
  const activo = (await tx.query('SELECT id FROM ceba_ciclo WHERE animal_id = $1 AND estado = $2', [a.id, 'activo'])).rows[0];
  if (activo) throw conflicto('ceba_activa', `El animal ${a.ide} ya tiene un ciclo de ceba activo.`, { cicloId: activo.id });
  const advertencias: string[] = [];
  if (d.pesoObjetivoKg && d.pesoEntradaKg && d.pesoObjetivoKg <= d.pesoEntradaKg) advertencias.push('El peso objetivo no supera el peso de entrada.');
  if (d.pesoMinimoVentaKg && d.pesoObjetivoKg && d.pesoMinimoVentaKg > d.pesoObjetivoKg) advertencias.push('El peso mínimo de venta es mayor que el peso objetivo.');

  const id = d.id ?? uuidv7();
  let pesajeId: string | null = null;
  if (d.pesoEntradaKg) {
    pesajeId = uuidv7();
    const p = await registrarPesaje(tx, ctx, usuarioId, {
      eventoId: pesajeId, animalId: a.id, kg: d.pesoEntradaKg, metodo: 'manual', ocurridoEn: d.ocurridoEn,
      registradoEn: d.registradoEn ?? new Date().toISOString(), dispositivo: d.dispositivo ?? null,
    });
    advertencias.push(...p.advertencias);
  } else if (!(await tx.query(`SELECT 1 FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id
      WHERE p.animal_id = $1 AND (e.ocurrido_en AT TIME ZONE $2)::date >= $3::date LIMIT 1`, [a.id, zona, fechaIngreso])).rowCount) {
    advertencias.push('Sin peso de entrada: la GDP del ciclo se calculará desde el primer pesaje posterior al ingreso.');
  }
  await tx.query(
    `INSERT INTO ceba_ciclo (id, cuenta_id, finca_id, animal_id, fecha_ingreso, origen, pesaje_entrada_id, precio_compra_centavos, sistema_alimentacion,
       peso_objetivo_kg, fecha_objetivo, peso_minimo_venta_kg, observaciones, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, ctx.cuentaId, ctx.fincaId, a.id, fechaIngreso, d.origen, pesajeId, d.precioCompraCentavos ?? null, d.sistemaAlimentacion,
      d.pesoObjetivoKg ?? null, d.fechaObjetivo ?? null, d.pesoMinimoVentaKg ?? null, d.observaciones ?? null, usuarioId, d.operationId ?? null]);
  // El historial del animal no lleva datos financieros: lo consultan también veterinario y operario.
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id)
     VALUES ($1,$2,$3,$4,'ceba',$5,$6,$7,$8)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, a.id, d.ocurridoEn, d.registradoEn ?? new Date().toISOString(),
      JSON.stringify({ accion: 'inicio', cicloId: id, origen: d.origen, sistemaAlimentacion: d.sistemaAlimentacion, pesoEntradaKg: d.pesoEntradaKg ?? null, pesoObjetivoKg: d.pesoObjetivoKg ?? null }), usuarioId]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo: d.dispositivo, modulo: 'ceba', accion: 'iniciar_ceba', entidad: 'ceba_ciclo', entidadId: id, nuevos: { ...d, fechaIngreso }, operationId: d.operationId });
  return { id, advertencias };
}

export async function cicloDeFinca(db: Consultor, cicloId: string, bloquear = false) {
  const c = (await db.query(`SELECT * FROM ceba_ciclo WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [cicloId])).rows[0];
  if (!c) throw noEncontrado('Ciclo de ceba no encontrado.');
  return c;
}

export interface CambiosCeba {
  version: number;
  sistemaAlimentacion?: DatosCeba['sistemaAlimentacion'];
  pesoObjetivoKg?: number | null;
  fechaObjetivo?: string | null;
  pesoMinimoVentaKg?: number | null;
  observaciones?: string | null;
}

export async function actualizarCeba(tx: Tx, ctx: ContextoFinca, usuarioId: string, c: Record<string, any>, b: CambiosCeba) {
  exigirEscritura(ctx, 'ceba');
  if (c.estado !== 'activo') throw conflicto('ceba_cerrada', 'El ciclo de ceba está cerrado.');
  if (c.version !== b.version) throw conflicto('version_desactualizada', 'Otra persona cambió este ciclo. Recargue y vuelva a intentarlo.');
  const actual = { sistemaAlimentacion: c.sistema_alimentacion, pesoObjetivoKg: num(c.peso_objetivo_kg), fechaObjetivo: dia(c.fecha_objetivo), pesoMinimoVentaKg: num(c.peso_minimo_venta_kg), observaciones: c.observaciones };
  const n = { ...actual, ...Object.fromEntries(Object.entries(b).filter(([k, v]) => k !== 'version' && v !== undefined)) } as typeof actual;
  if (n.fechaObjetivo && n.fechaObjetivo <= dia(c.fecha_ingreso)!) throw invalido('fecha_objetivo_invalida', 'La fecha objetivo debe ser posterior al ingreso.');
  await tx.query(
    `UPDATE ceba_ciclo SET sistema_alimentacion = $2, peso_objetivo_kg = $3, fecha_objetivo = $4, peso_minimo_venta_kg = $5, observaciones = $6,
       version = version + 1, actualizado_en = now() WHERE id = $1`,
    [c.id, n.sistemaAlimentacion, n.pesoObjetivoKg, n.fechaObjetivo, n.pesoMinimoVentaKg, n.observaciones]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ceba', accion: 'actualizar_ceba', entidad: 'ceba_ciclo', entidadId: c.id, anteriores: actual, nuevos: n });
  if (n.sistemaAlimentacion !== actual.sistemaAlimentacion) {
    await tx.query(
      `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id)
       VALUES ($1,$2,$3,$4,'ceba',now(),now(),$5,$6)`,
      [uuidv7(), ctx.cuentaId, ctx.fincaId, c.animal_id, JSON.stringify({ accion: 'cambio_sistema', cicloId: c.id, anterior: actual.sistemaAlimentacion, nuevo: n.sistemaAlimentacion }), usuarioId]);
  }
  return { version: c.version + 1 };
}

export async function cerrarCeba(tx: Tx, ctx: ContextoFinca, usuarioId: string, c: Record<string, any>, b: { fecha: string; motivo: string; detalle?: string | null }) {
  exigirEscritura(ctx, 'ceba');
  if (c.estado !== 'activo') throw conflicto('ceba_cerrada', 'El ciclo de ceba ya está cerrado.');
  // La venta (fecha, peso y precio) se registra en el módulo de ventas, que cerrará el ciclo sin duplicar datos (D-051).
  if (b.motivo === 'venta') throw invalido('venta_en_ventas', 'La venta se registra en el módulo de ventas, que cierra el ciclo con su fecha, peso y precio.');
  const hoy = diaLocal(new Date(), await zonaFinca(tx, ctx.fincaId));
  if (b.fecha > hoy) throw invalido('fecha_futura', 'La fecha de cierre no puede estar en el futuro.');
  if (b.fecha < dia(c.fecha_ingreso)!) throw invalido('cronologia_invalida', 'La fecha de cierre es anterior al ingreso.');
  await tx.query(`UPDATE ceba_ciclo SET estado = 'cerrado', cerrado_en = $2, motivo_cierre = $3, detalle_cierre = $4, version = version + 1, actualizado_en = now() WHERE id = $1`,
    [c.id, b.fecha, b.motivo, b.detalle ?? null]);
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id)
     VALUES ($1,$2,$3,$4,'ceba',$5,now(),$6,$7)`,
    [uuidv7(), ctx.cuentaId, ctx.fincaId, c.animal_id, `${b.fecha}T12:00:00Z`, JSON.stringify({ accion: 'cierre', cicloId: c.id, motivo: b.motivo, detalle: b.detalle ?? null }), usuarioId]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'ceba', accion: 'cerrar_ceba', entidad: 'ceba_ciclo', entidadId: c.id, anteriores: { estado: 'activo' }, nuevos: b, motivo: b.detalle ?? b.motivo });
}

export async function precioMercadoVigente(db: Consultor, fincaId: string) {
  const r = (await db.query('SELECT * FROM precio_mercado WHERE finca_id = $1 ORDER BY fecha DESC, creado_en DESC LIMIT 1', [fincaId])).rows[0];
  return r ? { id: r.id as string, fecha: dia(r.fecha)!, precioKgCentavos: Number(r.precio_kg_centavos), moneda: r.moneda as string, fuente: r.fuente as string, categoria: r.categoria as string | null } : null;
}

export interface VistaCiclo {
  id: string; animalId: string; ide: string | null; sexo: string; estadoAnimal: string;
  fechaIngreso: string; origen: string; sistemaAlimentacion: string; pesoObjetivoKg: number | null; fechaObjetivo: string | null;
  pesoMinimoVentaKg: number | null; observaciones: string | null; estado: string; cerradoEn: string | null; motivoCierre: string | null;
  detalleCierre: string | null; version: number;
  analisis: AnalisisCeba & { ultimoPesoArrobas: number | null };
  frenteAlLote: { kgDia: number; porcentaje: number | null } | null;
  // Solo con permiso de finanzas (§5.1); null en caso contrario.
  precioCompraCentavos: number | null;
  valorEstimadoCentavos: number | null;
}

/** Arma la vista de ciclos con su análisis. `finanzas` decide si se incluyen precios y valor estimado. */
export async function vistasCiclos(db: Consultor, ctx: ContextoFinca, filas: Record<string, any>[], opts: { gdpLote?: Map<string, number | null> } = {}) {
  const clases = await clasesCuenta(db, ctx.cuentaId);
  const zona = await zonaFinca(db, ctx.fincaId);
  const hoy = diaLocal(new Date(), zona);
  const pesajes = await pesajesDe(db, [...new Set(filas.map((f) => f.animal_id as string))]);
  const finanzas = puede(ctx.permisos, 'finanzas', 'leer');
  const precio = finanzas ? await precioMercadoVigente(db, ctx.fincaId) : null;
  return filas.map((f): VistaCiclo => {
    const hasta = f.cerrado_en ? dia(f.cerrado_en)! : hoy;
    const an = analizarCeba(
      { fechaIngreso: dia(f.fecha_ingreso)!, pesoObjetivoKg: num(f.peso_objetivo_kg), fechaObjetivo: dia(f.fecha_objetivo), pesoMinimoVentaKg: num(f.peso_minimo_venta_kg) },
      (pesajes.get(f.animal_id) ?? []).filter((p) => p.fecha <= hasta), hasta, clases);
    const promedio = opts.gdpLote?.get(f.id) ?? null;
    return {
      id: f.id, animalId: f.animal_id, ide: f.ide ?? null, sexo: f.sexo, estadoAnimal: f.estado_animal,
      fechaIngreso: dia(f.fecha_ingreso)!, origen: f.origen, sistemaAlimentacion: f.sistema_alimentacion,
      pesoObjetivoKg: num(f.peso_objetivo_kg), fechaObjetivo: dia(f.fecha_objetivo), pesoMinimoVentaKg: num(f.peso_minimo_venta_kg),
      observaciones: f.observaciones, estado: f.estado, cerradoEn: dia(f.cerrado_en), motivoCierre: f.motivo_cierre, detalleCierre: f.detalle_cierre, version: f.version,
      analisis: { ...an, ultimoPesoArrobas: an.ultimoPeso ? redondear(kgAArrobas(an.ultimoPeso.kg), 2) : null },
      frenteAlLote: frenteAlLote(an.gdp?.acumulada ?? null, promedio),
      precioCompraCentavos: !finanzas ? null : f.precio_compra_centavos !== null ? Number(f.precio_compra_centavos) : f.costo_compra_centavos != null ? Number(f.costo_compra_centavos) : null,
      valorEstimadoCentavos: precio && an.ultimoPeso && f.estado === 'activo' ? Math.round(an.ultimoPeso.kg * precio.precioKgCentavos) : null,
    };
  });
}

// El precio de compra del ciclo, si no se indicó, sale de la compra del animal (§15, D-052: sin duplicar el dato).
export const SELECT_CICLO = `SELECT c.*, a.ide, a.sexo, a.estado AS estado_animal,
  (SELECT d.precio_centavos + d.gastos_centavos FROM compra_animal_detalle d JOIN compra_animales k ON k.id = d.compra_id WHERE d.animal_id = c.animal_id AND k.estado = 'vigente') AS costo_compra_centavos
  FROM ceba_ciclo c JOIN animal a ON a.id = c.animal_id`;

/** Ciclos activos de la finca agrupados por lote vigente, con promedios del lote. */
export async function cebaFinca(db: Consultor, ctx: ContextoFinca) {
  exigir(ctx, 'ceba', 'leer');
  const clases = await clasesCuenta(db, ctx.cuentaId);
  const filas = (await db.query(
    `${SELECT_CICLO.replace('FROM ceba_ciclo c', ', l.id AS lote_id, l.codigo AS lote_codigo, l.nombre AS lote_nombre FROM ceba_ciclo c')}
      LEFT JOIN pertenencia_lote pl ON pl.animal_id = c.animal_id AND pl.hasta IS NULL
      LEFT JOIN lote l ON l.id = pl.lote_id
     WHERE c.finca_id = $1 AND c.estado = 'activo' AND a.estado = 'activo'
     ORDER BY l.codigo NULLS LAST, a.ide`, [ctx.fincaId])).rows;
  // Primera pasada sin promedio para calcular el promedio de cada lote; segunda con la comparación.
  const base = await vistasCiclos(db, ctx, filas);
  const grupos = new Map<string, { lote: { id: string; codigo: string; nombre: string } | null; idx: number[] }>();
  filas.forEach((f, i) => {
    const k = f.lote_id ?? '';
    if (!grupos.has(k)) grupos.set(k, { lote: f.lote_id ? { id: f.lote_id, codigo: f.lote_codigo, nombre: f.lote_nombre } : null, idx: [] });
    grupos.get(k)!.idx.push(i);
  });
  const gdpLote = new Map<string, number | null>();
  const resumenes = new Map<string, ReturnType<typeof resumenLoteCeba>>();
  for (const [k, g] of grupos) {
    const r = resumenLoteCeba(g.idx.map((i) => base[i]!.analisis), clases);
    resumenes.set(k, r);
    for (const i of g.idx) gdpLote.set(filas[i]!.id, r.gdpPromedio);
  }
  const vistas = await vistasCiclos(db, ctx, filas, { gdpLote });
  return {
    clases,
    lotes: [...grupos].map(([k, g]) => ({ lote: g.lote, resumen: resumenes.get(k)!, animales: g.idx.map((i) => vistas[i]!) })),
  };
}
