import { useCallback, useEffect, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { formatoNumero } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Animal } from '../../../src/lib/tipos';
import { Boton, Campo, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const ESTADOS = ['activo', 'muerto', 'descartado', 'vendido', 'todos'] as const;

export default function Animales() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Animal[]>([]);
  const [buscar, setBuscar] = useState('');
  const [estado, setEstado] = useState<(typeof ESTADOS)[number]>('activo');
  const [error, setError] = useState('');
  const cargar = useCallback(async () => {
    try {
      setLista(await api.get<Animal[]>(`/fincas/${id}/animales?estado=${estado}${buscar ? `&buscar=${encodeURIComponent(buscar)}` : ''}`));
      setError('');
    } catch (e) { setError((e as Error).message); }
  }, [id, estado, buscar]);
  useEffect(() => { cargar(); }, [cargar]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  return (
    <Pantalla titulo={`Animales (${lista.length})`} acciones={puede(me, id, 'animales:editar') ? <Link href={`/fincas/${id}/nuevo-animal`} asChild><Pressable><Etiqueta>+ Nuevo animal</Etiqueta></Pressable></Link> : null}>
      <Campo etiqueta="Buscar por IDE, IDV, chip o nombre" value={buscar} onChangeText={setBuscar} autoCapitalize="characters" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {ESTADOS.map((e) => (
          <Pressable key={e} onPress={() => setEstado(e)} accessibilityRole="radio" accessibilityState={{ selected: estado === e }}>
            <View style={{ opacity: estado === e ? 1 : 0.45 }}><Etiqueta>{e}</Etiqueta></View>
          </Pressable>
        ))}
      </View>
      <Mensaje>{error}</Mensaje>
      <View style={{ flexDirection: ancho ? 'row' : 'column', flexWrap: 'wrap', gap: 10 }}>
        {lista.map((a) => (
          <Link key={a.id} href={`/animales/${a.id}`} asChild>
            <Pressable style={{ width: ancho ? '32%' : '100%' }}>
              <Tarjeta>
                <Texto negrita>{a.ide ?? 'SIN IDE'}{a.nombre ? ` · ${a.nombre}` : ''}</Texto>
                <Texto suave>{a.sexo === 'H' ? 'Hembra' : 'Macho'} · {a.categoriaNombre}{a.idv ? ` · ${a.idv}` : ''}</Texto>
                <Texto>{a.ultimoPeso ? `${formatoNumero(a.ultimoPeso.kg, 1)} kg (${formatoNumero(a.ultimoPeso.arrobas, 2)} @)` : 'Sin pesajes'}{a.gdp ? ` · GDP ${formatoNumero(a.gdp.acumulada, 3)} kg/día` : ''}</Texto>
                {!a.ide && <Mensaje tipo="aviso">Complete el IDE para registrar actividades.</Mensaje>}
              </Tarjeta>
            </Pressable>
          </Link>
        ))}
      </View>
      {lista.length === 0 && !error && <Tarjeta><Texto>No hay animales con este filtro.</Texto></Tarjeta>}
      <Boton texto="Actualizar" variante="secundario" onPress={cargar} />
    </Pantalla>
  );
}
