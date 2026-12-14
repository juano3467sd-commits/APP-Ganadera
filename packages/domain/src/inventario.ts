/**
 * Inventario de insumos por finca (§14): existencias y costo promedio ponderado.
 * - Entrada con costo (compra): nuevo promedio = (existencia × promedio + cantidad × costo unitario) ÷ (existencia + cantidad).
 *   Si la existencia era cero o negativa, el promedio pasa a ser el costo de la entrada.
 * - Salida (consumo): se valora al promedio vigente y no lo cambia. Puede dejar la existencia negativa con advertencia:
 *   un registro de campo no se bloquea por un inventario desactualizado (se corrige con un ajuste).
 * - Ajuste por conteo físico: lleva la existencia al valor contado, valorado al promedio vigente.
 * Los costos se manejan en centavos; el promedio guarda 4 decimales para no acumular redondeos.
 */

export interface SaldoInventario { existencia: number; costoPromedioCentavos: number | null }
export interface ResultadoMovimiento { saldo: SaldoInventario; costoCentavos: number | null; advertencias: string[] }

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

export function entradaInventario(s: SaldoInventario, cantidad: number, costoTotalCentavos: number | null): ResultadoMovimiento {
  if (!(cantidad > 0)) throw new Error('La cantidad de una entrada debe ser positiva.');
  const existencia = r3(s.existencia + cantidad);
  if (costoTotalCentavos === null) {
    // Entrada sin costo (donación, hallazgo): no cambia el promedio salvo que no hubiera ninguno.
    return { saldo: { existencia, costoPromedioCentavos: s.costoPromedioCentavos }, costoCentavos: null, advertencias: s.costoPromedioCentavos === null ? ['Entrada sin costo: el insumo todavía no tiene costo promedio.'] : [] };
  }
  const unitario = costoTotalCentavos / cantidad;
  const promedio = s.existencia <= 0 || s.costoPromedioCentavos === null
    ? unitario
    : (s.existencia * s.costoPromedioCentavos + costoTotalCentavos) / (s.existencia + cantidad);
  return { saldo: { existencia, costoPromedioCentavos: r4(promedio) }, costoCentavos: Math.round(costoTotalCentavos), advertencias: [] };
}

export function salidaInventario(s: SaldoInventario, cantidad: number): ResultadoMovimiento {
  if (!(cantidad > 0)) throw new Error('La cantidad de una salida debe ser positiva.');
  const existencia = r3(s.existencia - cantidad);
  const advertencias: string[] = [];
  if (existencia < 0) advertencias.push(`La existencia queda negativa (${existencia}). Revise el inventario con un conteo físico.`);
  return {
    saldo: { existencia, costoPromedioCentavos: s.costoPromedioCentavos },
    costoCentavos: s.costoPromedioCentavos === null ? null : Math.round(cantidad * s.costoPromedioCentavos),
    advertencias,
  };
}

/** Ajuste a la cantidad contada; devuelve la diferencia (positiva o negativa) y su valor al promedio. */
export function ajusteInventario(s: SaldoInventario, contado: number): ResultadoMovimiento & { diferencia: number } {
  if (!(contado >= 0)) throw new Error('La cantidad contada no puede ser negativa.');
  const diferencia = r3(contado - s.existencia);
  return {
    diferencia,
    saldo: { existencia: r3(contado), costoPromedioCentavos: s.costoPromedioCentavos },
    costoCentavos: s.costoPromedioCentavos === null ? null : Math.round(Math.abs(diferencia) * s.costoPromedioCentavos),
    advertencias: [],
  };
}

export const bajoMinimo = (existencia: number, minimo: number | null) => minimo !== null && existencia <= minimo;
