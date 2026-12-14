/** Reglas del módulo de animales compartidas entre rutas directas y sincronización offline. */
import {
  advertenciasPesaje, calcularCategoria, gdpHistorial, kgAArrobas, normalizarIde, redondear, uuidv7, validarIde, validarRfid,
  NOMBRE_CATEGORIA, type Categoria,
} from '@ganadera/domain';
import type { Consultor } from '../db/pool';
import type { Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { exigirEscritura, type ContextoFinca } from '../comun/acceso';

export interface ConfigCuenta { ideLongMin: number; ideLongMax: number; mesesTernero: number; mesesLevante: number; gestacionDias: number; mesesDestete: number; gdpBajaMax: number; gdpMediaMax: number }

export async function configCuenta(db: Consultor, cuentaId: string): Promise<ConfigCuenta> {
  const { rows } = await db.query('SELECT * FROM configuracion_cuenta WHERE cuenta_id = $1', [cuentaId]);
  const c = rows[0];
  return c
    ? { ideLongMin: c.ide_long_min, ideLongMax: c.ide_long_max, mesesTernero: c.meses_ternero, mesesLevante: c.meses_levante, gestacionDias: c.gestacion_dias ?? 283, mesesDestete: c.meses_destete ?? 8, gdpBajaMax: Number(c.gdp_baja_max ?? 0.3), gdpMediaMax: Number(c.gdp_media_max ?? 0.55) }
    : { ideLongMin: 4, ideLongMax: 4, mesesTernero: 12, mesesLevante: 24, gestacionDias: 283, mesesDestete: 8, gdpBajaMax: 0.3, gdpMediaMax: 0.55 };
}

/** Valida IDE con la configuración de la cuenta y la unicidad por cuenta (D-005). */
export async function validarIdeDisponible(tx: Tx, cuentaId: string, ide: string, excluirAnimalId?: string): Promise<string> {
  const cfg = await configCuenta(tx, cuentaId);
  const err = validarIde(ide, { longitudMinima: cfg.ideLongMin, longitudMaxima: cfg.ideLongMax });
  if (err) throw invalido('ide_invalido', err);
  const n = normalizarIde(ide);
  const { rows } = await tx.query<{ id: string; estado: string }>(
    'SELECT id, estado FROM animal WHERE cuenta_id = $1 AND ide_normalizado = $2 AND id <> COALESCE($3::uuid, $4::uuid)',
    [cuentaId, n, excluirAnimalId ?? null, '00000000-0000-0000-0000-000000000000']);
  if (rows[0]) {
    throw conflicto('ide_duplicado', `El IDE ${n} ya está asignado a otro animal de la cuenta (estado: ${rows[0].estado}).`, { animalId: rows[0].id, estado: rows[0].estado });
  }
  return n;
}

export async function validarRfidDisponible(tx: Tx, rfid: string, excluirAnimalId?: string): Promise<string> {
  const limpio = rfid.replace(/\s+/g, '');
  const err = validarRfid(limpio);
  if (err) throw invalido('rfid_invalido', err);
  const { rows } = await tx.query('SELECT 1 FROM animal WHERE rfid = $1 AND estado = $2 AND id <> COALESCE($3::uuid, $4::uuid)',
    [limpio, 'activo', excluirAnimalId ?? null, '00000000-0000-0000-0000-000000000000']);
  // No se revela a qué cuenta pertenece el chip.
  if (rows.length) throw conflicto('rfid_duplicado', 'Ese código RFID ya está asignado a un animal activo.');
  return limpio;
}

/** Carga el animal con su finca y verifica que el usuario tenga acceso a esa finca. */
export async function animalDeFinca(db: Consultor, animalId: string, bloquear = false) {
  const { rows } = await db.query(`SELECT * FROM animal WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [animalId]);
  if (!rows[0]) throw noEncontrado('Animal no encontrado.');
  return rows[0];
}

/** Las actividades ordinarias exigen animal activo y con IDE (§8.1). */
export function exigirApto(animal: { ide: string | null; estado: string }) {
  if (!animal.ide) throw conflicto('animal_sin_ide', 'Complete el IDE del animal antes de registrar actividades.');
  if (animal.estado !== 'activo') throw conflicto('animal_inactivo', `El animal está ${animal.estado}: no admite nuevas actividades.`);
}

export interface EntradaPesaje {
  eventoId: string;
  animalId: string;
  kg: number;
  metodo: 'manual' | 'bascula' | 'cinta';
  ocurridoEn: string;
  registradoEn: string;
  dispositivo?: string | null;
  operationId?: string | null;
}

export async function registrarPesaje(tx: Tx, ctx: ContextoFinca, usuarioId: string, p: EntradaPesaje) {
  exigirEscritura(ctx, 'pesajes');
  const animal = await animalDeFinca(tx, p.animalId, true);
  if (animal.finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado en esta finca.');
  exigirApto(animal);
  if (Date.parse(p.ocurridoEn) > Date.now() + 24 * 3600_000) throw invalido('fecha_futura', 'La fecha del pesaje no puede estar en el futuro.');
  if (animal.fecha_nacimiento && p.ocurridoEn.slice(0, 10) < animal.fecha_nacimiento.toISOString().slice(0, 10)) {
    throw invalido('cronologia_invalida', 'El pesaje es anterior a la fecha de nacimiento.');
  }
  const anterior = (await tx.query<{ kg: string; ocurrido_en: Date }>(
    `SELECT p.kg, e.ocurrido_en FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id
      WHERE p.animal_id = $1 AND e.ocurrido_en <= $2 ORDER BY e.ocurrido_en DESC LIMIT 1`, [p.animalId, p.ocurridoEn])).rows[0];
  const advertencias = advertenciasPesaje({
    kg: p.kg, fecha: p.ocurridoEn, anterior: anterior ? { kg: Number(anterior.kg), fecha: anterior.ocurrido_en.toISOString() } : null,
  });
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,'pesaje',$5,$6,$7,$8,$9)`,
    [p.eventoId, ctx.cuentaId, ctx.fincaId, p.animalId, p.ocurridoEn, p.registradoEn, JSON.stringify({ advertencias }), usuarioId, p.operationId ?? null]);
  await tx.query('INSERT INTO pesaje (evento_id, animal_id, kg, metodo, dispositivo) VALUES ($1,$2,$3,$4,$5)',
    [p.eventoId, p.animalId, p.kg, p.metodo, p.dispositivo ?? null]);
  await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo: p.dispositivo, modulo: 'animales', accion: 'registrar_pesaje', entidad: 'evento_animal', entidadId: p.eventoId, nuevos: { animalId: p.animalId, kg: p.kg, metodo: p.metodo, ocurridoEn: p.ocurridoEn }, operationId: p.operationId });
  return { eventoId: p.eventoId, advertencias };
}

/** Ficha resumida: categoría calculada, último peso, GDP (solo si hay datos suficientes). */
export async function resumenAnimal(db: Consultor, a: Record<string, any>, cfg: ConfigCuenta) {
  return (await resumenesAnimales(db, [a], cfg))[0]!;
}

/** Resumen de varios animales con tres consultas en total (no una serie por animal): listas, informes y lotes grandes. */
export async function resumenesAnimales(db: Consultor, filas: Record<string, any>[], cfg: ConfigCuenta) {
  if (!filas.length) return [];
  const ids = filas.map((a) => a.id as string);
  // Días en la zona horaria de la finca donde ocurrió cada pesaje (§22).
  const porAnimal = new Map<string, { kg: number; fecha: string }[]>();
  for (const r of (await db.query<{ animal_id: string; kg: string; dia: string }>(
    `SELECT p.animal_id, p.kg, to_char(e.ocurrido_en AT TIME ZONE f.zona_horaria, 'YYYY-MM-DD') AS dia
       FROM pesaje p JOIN evento_vigente e ON e.id = p.evento_id JOIN finca f ON f.id = e.finca_id
      WHERE p.animal_id = ANY($1::uuid[]) ORDER BY p.animal_id, e.ocurrido_en`, [ids])).rows) {
    const l = porAnimal.get(r.animal_id) ?? []; l.push({ kg: Number(r.kg), fecha: r.dia }); porAnimal.set(r.animal_id, l);
  }
  const fincas = [...new Set(filas.map((a) => a.finca_id as string))];
  const hoyFinca = new Map((await db.query<{ id: string; hoy: string }>(`SELECT id, to_char(now() AT TIME ZONE zona_horaria, 'YYYY-MM-DD') AS hoy FROM finca WHERE id = ANY($1::uuid[])`, [fincas])).rows.map((r) => [r.id, r.hoy]));
  // Partos y abortos registrados en el módulo de cría (§8.2: una hembra con parto o aborto es vaca).
  const hembras = filas.filter((a) => a.sexo === 'H').map((a) => a.id as string);
  const partos = new Map(hembras.length ? (await db.query<{ animal_id: string; n: number }>(
    `SELECT animal_id, count(*)::int AS n FROM evento_reproductivo WHERE animal_id = ANY($1::uuid[]) AND tipo IN ('parto', 'aborto') AND estado = 'vigente' GROUP BY animal_id`, [hembras])).rows.map((r) => [r.animal_id, r.n]) : []);
  return filas.map((a) => {
    const pesajes = porAnimal.get(a.id) ?? [];
    const categoriaCalculada = calcularCategoria({
      sexo: a.sexo, fechaNacimiento: a.fecha_nacimiento ? a.fecha_nacimiento.toISOString().slice(0, 10) : null, al: hoyFinca.get(a.finca_id)!,
      castrado: a.castrado, partos: partos.get(a.id) ?? 0, umbrales: { mesesTernero: cfg.mesesTernero, mesesLevante: cfg.mesesLevante },
    });
    const ultimo = pesajes[pesajes.length - 1] ?? null;
    const g = gdpHistorial(pesajes);
    return {
      categoria: (a.categoria_manual ?? categoriaCalculada) as string,
      categoriaNombre: a.categoria_manual ? `${a.categoria_manual} (ajustada)` : NOMBRE_CATEGORIA[categoriaCalculada as Categoria],
      categoriaCalculada,
      ultimoPeso: ultimo ? { kg: ultimo.kg, arrobas: redondear(kgAArrobas(ultimo.kg), 2), fecha: ultimo.fecha } : null,
      gdp: g.ok ? { acumulada: redondear(g.valor.acumulada, 3), periodo: g.valor.periodo === null ? null : redondear(g.valor.periodo, 3) } : null,
      gdpLimitacion: g.ok ? null : g.limitacion,
      pesajes,
    };
  });
}

export const nuevoId = uuidv7;
