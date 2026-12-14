import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { parseDDMMAAAA, fechaDDMMAAAA } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { useSesion } from '../../../src/lib/sesion';
import { Boton, Campo, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto } from '../../../src/ui';

interface Raza { id: string; nombre: string }
const hoy = () => fechaDDMMAAAA(new Date().toISOString());

function Opciones<T extends string>({ valores, valor, onCambio, nombres }: { valores: readonly T[]; valor: T; onCambio: (v: T) => void; nombres?: Record<string, string> }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 }}>
      {valores.map((v) => (
        <Pressable key={v} onPress={() => onCambio(v)} accessibilityRole="radio" accessibilityState={{ selected: valor === v }}>
          <View style={{ opacity: valor === v ? 1 : 0.45 }}><Etiqueta>{nombres?.[v] ?? v}</Etiqueta></View>
        </Pressable>
      ))}
    </View>
  );
}

export default function NuevoAnimal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const finca = me?.fincas.find((f) => f.id === id);
  const [razas, setRazas] = useState<Raza[]>([]);
  const [f, setF] = useState({ ide: '', idv: '', rfid: '', nombre: '', nacimiento: '', ingreso: hoy(), peso: '', razaFiltro: '' });
  const [sexo, setSexo] = useState<'M' | 'H'>('H');
  const [origen, setOrigen] = useState<'inventario_inicial' | 'nacido' | 'comprado'>('inventario_inicial');
  const [castrado, setCastrado] = useState<'no' | 'si'>('no');
  const [razaId, setRazaId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  useEffect(() => { if (finca) api.get<Raza[]>(`/cuentas/${finca.cuentaId}/razas`).then(setRazas).catch(() => {}); }, [finca]);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const razasVisibles = razas.filter((r) => r.nombre.toLowerCase().includes(f.razaFiltro.toLowerCase())).slice(0, 8);

  return (
    <Pantalla titulo="Nuevo animal">
      <Tarjeta>
        <Campo etiqueta="IDE (número corto del chip)" value={f.ide} onChangeText={set('ide')} autoCapitalize="characters" ayuda="Obligatorio para registrar actividades. Solo un animal comprado puede quedar sin IDE temporalmente." />
        <Campo etiqueta="IDV (identificación visual)" value={f.idv} onChangeText={set('idv')} ayuda="Color de chapeta, marca, señas. Opcional." />
        <Campo etiqueta="Código completo del chip (RFID, 15 dígitos)" value={f.rfid} onChangeText={set('rfid')} keyboardType="number-pad" />
        <Campo etiqueta="Nombre (opcional)" value={f.nombre} onChangeText={set('nombre')} />
        <Texto negrita>Sexo</Texto>
        <Opciones valores={['H', 'M'] as const} valor={sexo} onCambio={setSexo} nombres={{ H: 'Hembra', M: 'Macho' }} />
        {sexo === 'M' && <><Texto negrita>Castrado</Texto><Opciones valores={['no', 'si'] as const} valor={castrado} onCambio={setCastrado} nombres={{ no: 'No', si: 'Sí' }} /></>}
        <Texto negrita>Origen</Texto>
        <Opciones valores={['inventario_inicial', 'nacido', 'comprado'] as const} valor={origen} onCambio={setOrigen} nombres={{ inventario_inicial: 'Inventario inicial', nacido: 'Nacido en la finca', comprado: 'Comprado' }} />
        <Campo etiqueta="Fecha de nacimiento (DD/MM/AAAA)" value={f.nacimiento} onChangeText={set('nacimiento')} placeholder="Opcional" />
        <Campo etiqueta="Fecha de ingreso (DD/MM/AAAA)" value={f.ingreso} onChangeText={set('ingreso')} />
        <Campo etiqueta="Peso de ingreso (kg)" value={f.peso} onChangeText={set('peso')} keyboardType="decimal-pad" ayuda="Se muestra también en arrobas (1 @ = 12,5 kg)." />
        <Campo etiqueta="Raza (buscar)" value={f.razaFiltro} onChangeText={set('razaFiltro')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 }}>
          {razasVisibles.map((r) => (
            <Pressable key={r.id} onPress={() => setRazaId(r.id)}><View style={{ opacity: razaId === r.id ? 1 : 0.45 }}><Etiqueta>{r.nombre}</Etiqueta></View></Pressable>
          ))}
        </View>
        <Mensaje>{error}</Mensaje>
        <Boton texto="Registrar animal" cargando={cargando} onPress={async () => {
          setError('');
          const fechaIngreso = parseDDMMAAAA(f.ingreso);
          const fechaNacimiento = f.nacimiento ? parseDDMMAAAA(f.nacimiento) : null;
          if (!fechaIngreso || (f.nacimiento && !fechaNacimiento)) { setError('Revise las fechas: formato DD/MM/AAAA.'); return; }
          const peso = f.peso ? Number(f.peso.replace(',', '.')) : null;
          if (peso !== null && (Number.isNaN(peso) || peso <= 0)) { setError('El peso debe ser un número mayor que cero.'); return; }
          setCargando(true);
          try {
            const a = await api.post<{ id: string; advertencias: string[] }>(`/fincas/${id}/animales`, {
              ide: f.ide || null, idv: f.idv || null, rfid: f.rfid || null, nombre: f.nombre || null, sexo, castrado: sexo === 'M' && castrado === 'si',
              origen, fechaIngreso, fechaNacimiento, razaId, pesoIngresoKg: peso,
            });
            router.replace(`/animales/${a.id}`);
          } catch (e) { setError((e as Error).message); }
          setCargando(false);
        }} />
      </Tarjeta>
    </Pantalla>
  );
}
