/** Inventario de insumos por finca (§14): movimientos con costo promedio ponderado; consumo desde alimentación y sanidad sin duplicar. */
import { ajusteInventario, entradaInventario, salidaInventario, uuidv7, type ResultadoMovimiento, type SaldoInventario } from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import type { ContextoFinca } from '../comun/acceso';

export type TipoMovimiento = 'compra' | 'entrada' | 'consumo_alimentacion' | 'consumo_sanidad' | 'salida' | 'ajuste' | 'reversa';

export async function itemDeFinca(db: Consultor, itemId: string, bloquear = false) {
  const it = (await db.query(`SELECT * FROM item_inventario WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`, [itemId])).rows[0];
  if (!it) throw noEncontrado('Insumo no encontrado.');
  return it;
}

const saldoDe = (it: Record<string, any>): SaldoInventario => ({
  existencia: Number(it.existencia), costoPromedioCentavos: it.costo_promedio_centavos === null ? null : Number(it.costo_promedio_centavos),
});

export interface Movimiento {
  tipo: TipoMovimiento;
  /** entrada: suma; salida: resta; ajuste: lleva la existencia a `contado`. */
  sentido: 'entrada' | 'salida' | 'ajuste';
  cantidad?: number;
  contado?: number;
  costoTotalCentavos?: number | null;
  proveedor?: string | null; documento?: string | null; motivo?: string | null;
  registroAlimentacionId?: string | null; registroMedicamentoId?: string | null; revierteId?: string | null;
  ocurridoEn: string; operationId?: string | null;
}

/** Calcula sin escribir (para conocer el costo antes de insertar el registro de origen). */
export function calcularMovimiento(it: Record<string, any>, m: Movimiento): ResultadoMovimiento & { cantidadFirmada: number } {
  const s = saldoDe(it);
  if (m.sentido === 'entrada') return { ...entradaInventario(s, m.cantidad!, m.costoTotalCentavos ?? null), cantidadFirmada: m.cantidad! };
  if (m.sentido === 'salida') return { ...salidaInventario(s, m.cantidad!), cantidadFirmada: -m.cantidad! };
  const a = ajusteInventario(s, m.contado!);
  if (a.diferencia === 0) throw invalido('sin_diferencia', 'La cantidad contada es igual a la existencia: no hay nada que ajustar.');
  return { ...a, cantidadFirmada: a.diferencia };
}

/** Aplica un movimiento sobre un ítem ya bloqueado (FOR UPDATE) y deja el kardex. */
export async function aplicarMovimiento(tx: Tx, ctx: ContextoFinca, usuarioId: string, it: Record<string, any>, m: Movimiento, calc = calcularMovimiento(it, m)) {
  if (it.finca_id !== ctx.fincaId) throw noEncontrado('Insumo no encontrado.');
  const id = uuidv7();
  await tx.query(
    `INSERT INTO movimiento_inventario (id, cuenta_id, finca_id, item_id, tipo, cantidad, costo_centavos, existencia_resultante, costo_promedio_resultante,
       proveedor, documento, motivo, registro_alimentacion_id, registro_medicamento_id, revierte_id, ocurrido_en, autor_id, operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [id, ctx.cuentaId, ctx.fincaId, it.id, m.tipo, calc.cantidadFirmada, calc.costoCentavos, calc.saldo.existencia, calc.saldo.costoPromedioCentavos,
      m.proveedor ?? null, m.documento ?? null, m.motivo ?? null, m.registroAlimentacionId ?? null, m.registroMedicamentoId ?? null, m.revierteId ?? null,
      m.ocurridoEn, usuarioId, m.operationId ?? null]);
  await tx.query('UPDATE item_inventario SET existencia = $2, costo_promedio_centavos = $3, version = version + 1 WHERE id = $1',
    [it.id, calc.saldo.existencia, calc.saldo.costoPromedioCentavos]);
  it.existencia = calc.saldo.existencia; it.costo_promedio_centavos = calc.saldo.costoPromedioCentavos;
  return { id, costoCentavos: calc.costoCentavos, advertencias: calc.advertencias.map((a) => `${it.nombre}: ${a}`), existencia: calc.saldo.existencia };
}

/** Ítem activo del inventario de la finca para un alimento del catálogo (si la finca lleva inventario de ese alimento). */
export async function itemDeAlimento(tx: Tx, fincaId: string, alimentoId: string) {
  return (await tx.query('SELECT * FROM item_inventario WHERE finca_id = $1 AND alimento_id = $2 AND activo FOR UPDATE', [fincaId, alimentoId])).rows[0] ?? null;
}

/** Revierte los movimientos de un registro anulado (alimentación o sanidad): entrada por la misma cantidad y costo. */
export async function revertirMovimientosDe(tx: Tx, ctx: ContextoFinca, usuarioId: string, filtro: { registroAlimentacionId?: string; registroMedicamentoIds?: string[] }, motivo: string) {
  const movs = (await tx.query(
    `SELECT m.* FROM movimiento_inventario m WHERE (m.registro_alimentacion_id = $1 OR m.registro_medicamento_id = ANY($2::uuid[]))
       AND NOT EXISTS (SELECT 1 FROM movimiento_inventario r WHERE r.revierte_id = m.id) ORDER BY m.item_id`,
    [filtro.registroAlimentacionId ?? null, filtro.registroMedicamentoIds ?? []])).rows;
  for (const mv of movs) {
    const it = await itemDeFinca(tx, mv.item_id, true);
    const cantidad = -Number(mv.cantidad);
    if (cantidad <= 0) throw conflicto('reversa_invalida', 'Solo se revierten salidas.');
    await aplicarMovimiento(tx, ctx, usuarioId, it, {
      tipo: 'reversa', sentido: 'entrada', cantidad, costoTotalCentavos: mv.costo_centavos === null ? null : Number(mv.costo_centavos),
      motivo, revierteId: mv.id, ocurridoEn: new Date().toISOString(),
    });
  }
  return movs.length;
}
