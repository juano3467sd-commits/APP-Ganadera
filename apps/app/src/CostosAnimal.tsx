/** Costo acumulado de un animal (§14): su parte de cada costo repartido, lo cargado directo, su alimentación y su sanidad. Solo dirección (finanzas). */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoMoneda } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import { Boton, Tarjeta, Texto } from './ui';

interface CostosDeAnimal { adquisicion: { fecha: string; vendedor: string; precioCentavos: number; gastosCentavos: number; totalCentavos: number } | null; totalCentavos: number; detalle: { origen: string; fecha: string; descripcion: string; centavos: number }[] }
const ORIGEN: Record<string, string> = { costo: 'Costo', alimentacion: 'Alimentación', sanidad: 'Sanidad' };

export function CostosAnimal({ animalId, fincaId }: { animalId: string; fincaId: string }) {
  const { me } = useSesion();
  const [c, setC] = useState<CostosDeAnimal | null>(null);
  const [todo, setTodo] = useState(false);
  const ver = !!me && puede(me, fincaId, 'finanzas:leer');
  useEffect(() => { if (ver) api.get<CostosDeAnimal>(`/animales/${animalId}/costos`).then(setC).catch(() => setC(null)); }, [animalId, ver]);
  if (!ver || !c) return null;
  // La compra se muestra aparte: es la inversión inicial, no un costo de operación.
  const filas = todo ? c.detalle : c.detalle.slice(0, 5);
  return (
    <Tarjeta>
      {c.adquisicion && <Texto>Compra: <Texto negrita>{formatoMoneda(c.adquisicion.totalCentavos)}</Texto> ({fechaDDMMAAAA(c.adquisicion.fecha)}, {c.adquisicion.vendedor}{c.adquisicion.gastosCentavos ? `; incluye ${formatoMoneda(c.adquisicion.gastosCentavos)} de gastos` : ''})</Texto>}
      <Texto negrita>Costos acumulados: {formatoMoneda(c.totalCentavos)}</Texto>
      {c.detalle.length === 0 && <Texto suave>Sin costos asignados a este animal.</Texto>}
      {filas.map((d, i) => (
        <View key={i}><Texto suave>{fechaDDMMAAAA(d.fecha)} · {ORIGEN[d.origen] ?? d.origen}: {d.descripcion} · {formatoMoneda(d.centavos)}</Texto></View>
      ))}
      {c.detalle.length > 5 && <Boton texto={todo ? 'Ver menos' : `Ver los ${c.detalle.length}`} variante="secundario" onPress={() => setTodo(!todo)} />}
    </Tarjeta>
  );
}
