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
