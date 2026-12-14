import { useCallback, useEffect, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { RegistroSanitario } from '../../../src/lib/tipos';
import { OPCIONES_TIPO, ResumenRegistro } from '../../../src/sanidad-ui';
import { Casilla, Mensaje, Opciones, Pantalla, Tarjeta, Texto } from '../../../src/ui';

const TODOS = '__todos__';

export default function SanidadFinca() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const [lista, setLista] = useState<RegistroSanitario[]>([]);
  const [tipo, setTipo] = useState<string>(TODOS);
  const [anulados, setAnulados] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const q = new URLSearchParams({ incluirAnulados: String(anulados), ...(tipo !== TODOS ? { tipo } : {}) });
      setLista(await api.get<RegistroSanitario[]>(`/fincas/${id}/sanidad?${q}`));
      setMsg(null);
    } catch (e) { setMsg((e as Error).message); }
  }, [id, tipo, anulados]);
  useEffect(() => { cargar(); }, [cargar]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg}</Mensaje></Pantalla>;
  return (
    <Pantalla titulo="Sanidad">
      {msg && <Mensaje>{msg}</Mensaje>}
      <View style={{ gap: 8 }}>
        {puede(me, id, 'sanidad:editar') && <Link href={`/fincas/${id}/registrar-sanidad`}><Texto negrita>+ Registrar vacuna, tratamiento u otro evento sanitario</Texto></Link>}
        {puede(me, id, 'protocolos:leer') && <Link href={`/fincas/${id}/protocolos`}><Texto negrita>Protocolos y productos →</Texto></Link>}
      </View>
      <Tarjeta>
        <Opciones etiqueta="Tipo" opciones={[{ valor: TODOS, texto: 'Todos' }, ...OPCIONES_TIPO]} valor={tipo} onCambio={setTipo} />
        <Casilla marcada={anulados} onCambio={setAnulados}><Texto>Mostrar anulados</Texto></Casilla>
      </Tarjeta>
      {lista.length === 0 && <Texto suave>No hay registros sanitarios con estos filtros.</Texto>}
      {lista.map((r) => (
        <Link key={r.id} href={`/sanidad/${r.id}`} asChild>
          <Pressable><Tarjeta><ResumenRegistro r={r} /></Tarjeta></Pressable>
        </Link>
      ))}
    </Pantalla>
  );
}
