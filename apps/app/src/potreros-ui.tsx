import { View } from 'react-native';
import { formatoNumero } from '@ganadera/domain';
import type { Potrero } from './lib/tipos';
import { Barra, Mensaje, Texto } from './ui';

export const NOMBRE_SITUACION: Record<string, string> = { ocupado: 'Ocupado', descanso: 'En descanso', disponible: 'Disponible', mantenimiento: 'Mantenimiento', inactivo: 'Inactivo' };

export function ResumenCapacidad({ p }: { p: Potrero }) {
  if (!p.capacidad) return <Texto suave>Capacidad: {p.capacidadLimitacion}</Texto>;
  const c = p.capacidad;
  const u = c.unidad === 'ugg' ? 'UGG' : 'animales';
  return (
    <View>
      <Texto>Carga: {c.actual === null ? '—' : formatoNumero(c.actual, 2)} de {formatoNumero(c.maximo, 2)} {u}{c.porcentaje !== null ? ` (${formatoNumero(c.porcentaje, 0)} %)` : ''}</Texto>
      {c.porcentaje !== null && <Barra porcentaje={c.porcentaje} />}
      {c.excede && <Mensaje tipo="aviso">Supera la capacidad configurada.</Mensaje>}
      {c.limitacion && <Texto suave>⚠ {c.limitacion}</Texto>}
    </View>
  );
}

export const SISTEMAS = [
  { valor: 'cria', texto: 'Cría' }, { valor: 'levante', texto: 'Levante' }, { valor: 'ceba', texto: 'Ceba' }, { valor: 'mixto', texto: 'Mixto' }, { valor: 'otro', texto: 'Otro' },
] as const;
export type Sistema = (typeof SISTEMAS)[number]['valor'];

export const MOTIVOS = [
  { valor: 'rotacion', texto: 'Rotación' }, { valor: 'separacion_desempeno', texto: 'Separación por desempeño' }, { valor: 'cuarentena', texto: 'Cuarentena' },
  { valor: 'preparto', texto: 'Preparto' }, { valor: 'parto', texto: 'Parto' }, { valor: 'destete', texto: 'Destete' }, { valor: 'sanitario', texto: 'Sanitario' },
  { valor: 'reproductivo', texto: 'Reproductivo' }, { valor: 'alimentario', texto: 'Alimentario' }, { valor: 'salida_temporal', texto: 'Salida temporal' },
  { valor: 'entrada_temporal', texto: 'Entrada temporal' }, { valor: 'transferencia', texto: 'Transferencia' }, { valor: 'manejo', texto: 'Manejo' }, { valor: 'otro', texto: 'Otro' },
] as const;
export type MotivoTipo = (typeof MOTIVOS)[number]['valor'];

export const TIPOS_MOVIMIENTO = [
  { valor: 'cambio_lote', texto: 'Cambiar de lote' }, { valor: 'cambio_potrero', texto: 'Llevar lote a potrero' }, { valor: 'salida_potrero', texto: 'Sacar lote del potrero' },
  { valor: 'retiro_lote', texto: 'Retirar del lote' }, { valor: 'traslado_finca', texto: 'Trasladar a otra finca' },
] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number]['valor'];

export const NOMBRE_ESTADO_MOV: Record<string, string> = { solicitado: 'Solicitado', aprobado: 'Aprobado', ejecutado: 'Ejecutado', rechazado: 'Rechazado', cancelado: 'Cancelado' };

/** Frase corta que describe un movimiento ("3 animales de L1 → lote L2"). */
export function describirMovimiento(m: { tipo: string; loteOrigen: { codigo: string } | null; loteCompleto: boolean; loteDestino: { codigo: string } | null; potreroDestino: { codigo: string } | null; fincaDestino: { nombre: string } | null; animales: unknown[] }): string {
  const quien = m.loteCompleto && m.loteOrigen ? `Lote ${m.loteOrigen.codigo}` : `${m.animales.length} animal${m.animales.length === 1 ? '' : 'es'}${m.loteOrigen ? ` de ${m.loteOrigen.codigo}` : ''}`;
  switch (m.tipo) {
    case 'cambio_lote': return `${quien} → lote ${m.loteDestino?.codigo}`;
    case 'cambio_potrero': return `Lote ${m.loteOrigen?.codigo} → potrero ${m.potreroDestino?.codigo}`;
    case 'salida_potrero': return `Lote ${m.loteOrigen?.codigo} sale del potrero`;
    case 'retiro_lote': return `${quien} sale del lote`;
    case 'traslado_finca': return `${quien} → finca ${m.fincaDestino?.nombre}${m.loteDestino ? ` (lote ${m.loteDestino.codigo})` : ''}`;
    default: return m.tipo;
  }
}
