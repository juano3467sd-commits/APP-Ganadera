import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { EXPLICACION_METODOS, fechaDDMMAAAA, formatoNumero, type MetodoCapacidad } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Potrero } from '../../../src/lib/tipos';
import { NOMBRE_SITUACION, ResumenCapacidad } from '../../../src/potreros-ui';
import { Boton, Campo, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const METODOS = (Object.keys(EXPLICACION_METODOS) as MetodoCapacidad[]).map((m) => ({ valor: m, texto: EXPLICACION_METODOS[m].nombre }));
const n = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null);

export default function Potreros() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Potrero[]>([]);
  const [creando, setCreando] = useState(false);
  const [f, setF] = useState({ codigo: '', nombre: '', areaHa: '', tipoPasto: '', capacidadValor: '', diasOcupacion: '', diasDescanso: '' });
  const [metodo, setMetodo] = useState<MetodoCapacidad | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setLista(await api.get<Potrero[]>(`/fincas/${id}/potreros`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  const editor = !!me && puede(me, id, 'potreros_lotes:editar');

  return (
    <Pantalla titulo={`Potreros (${lista.length})`} acciones={<Link href={`/fincas/${id}/lotes`}><Texto negrita>Lotes →</Texto></Link>}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {editor && !creando && <Boton texto="+ Nuevo potrero" onPress={() => setCreando(true)} />}
      {creando && (
        <Tarjeta>
          <Texto negrita>Nuevo potrero</Texto>
          <View style={{ flexDirection: ancho ? 'row' : 'column', gap: ancho ? 12 : 0 }}>
            <View style={{ flex: ancho ? 1 : undefined }}><Campo etiqueta="Código" value={f.codigo} onChangeText={(v) => setF({ ...f, codigo: v })} autoCapitalize="characters" /></View>
            <View style={{ flex: ancho ? 2 : undefined }}><Campo etiqueta="Nombre" value={f.nombre} onChangeText={(v) => setF({ ...f, nombre: v })} /></View>
          </View>
          <View style={{ flexDirection: ancho ? 'row' : 'column', gap: ancho ? 12 : 0 }}>
            <View style={{ flex: ancho ? 1 : undefined }}><Campo etiqueta="Área (ha)" value={f.areaHa} onChangeText={(v) => setF({ ...f, areaHa: v })} keyboardType="decimal-pad" /></View>
            <View style={{ flex: ancho ? 2 : undefined }}><Campo etiqueta="Tipo de pasto" value={f.tipoPasto} onChangeText={(v) => setF({ ...f, tipoPasto: v })} /></View>
          </View>
          <Opciones etiqueta="Método de capacidad de carga" opciones={METODOS} valor={metodo} onCambio={setMetodo} />
          {metodo && <>
            <Texto suave>{EXPLICACION_METODOS[metodo].explicacion}</Texto>
            <Campo etiqueta={`Capacidad (${EXPLICACION_METODOS[metodo].unidad})`} value={f.capacidadValor} onChangeText={(v) => setF({ ...f, capacidadValor: v })} keyboardType="decimal-pad" />
          </>}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}><Campo etiqueta="Días de ocupación" value={f.diasOcupacion} onChangeText={(v) => setF({ ...f, diasOcupacion: v })} keyboardType="number-pad" /></View>
            <View style={{ flex: 1 }}><Campo etiqueta="Días de descanso" value={f.diasDescanso} onChangeText={(v) => setF({ ...f, diasDescanso: v })} keyboardType="number-pad" /></View>
          </View>
          <Texto suave>Los días de ocupación y descanso se usan para sugerir la rotación. La sugerencia nunca mueve animales.</Texto>
          <Boton texto="Guardar potrero" onPress={async () => {
            try {
              await api.post(`/fincas/${id}/potreros`, {
                codigo: f.codigo, nombre: f.nombre, areaHa: n(f.areaHa), tipoPasto: f.tipoPasto || null,
                metodoCapacidad: metodo && n(f.capacidadValor) ? metodo : null, capacidadValor: metodo ? n(f.capacidadValor) : null,
                diasOcupacion: n(f.diasOcupacion), diasDescanso: n(f.diasDescanso),
              });
              setCreando(false); setF({ codigo: '', nombre: '', areaHa: '', tipoPasto: '', capacidadValor: '', diasOcupacion: '', diasDescanso: '' }); setMetodo(null);
              setMsg({ tipo: 'exito', t: 'Potrero creado.' }); await cargar();
            } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setCreando(false)} />
        </Tarjeta>
      )}
      <View style={{ flexDirection: ancho ? 'row' : 'column', flexWrap: 'wrap', gap: 10 }}>
        {lista.map((p) => (
          <Link key={p.id} href={`/potreros/${p.id}`} asChild>
            <Pressable style={{ width: ancho ? '32%' : '100%' }}>
              <Tarjeta>
                <Texto negrita>{p.codigo} · {p.nombre}</Texto>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  <Etiqueta>{NOMBRE_SITUACION[p.rotacion.situacion]}</Etiqueta>
                  {p.areaHa !== null && <Etiqueta>{formatoNumero(p.areaHa, 2)} ha</Etiqueta>}
                  {p.loteActual && <Etiqueta>Lote {p.loteActual.codigo}</Etiqueta>}
                </View>
                <ResumenCapacidad p={p} />
                {p.rotacion.salidaSugerida && <Texto>{p.rotacion.vencida ? '⚠ ' : ''}Salida sugerida: {fechaDDMMAAAA(p.rotacion.salidaSugerida)}</Texto>}
                {p.rotacion.situacion === 'descanso' && p.rotacion.disponibleDesde && <Texto>Disponible desde: {fechaDDMMAAAA(p.rotacion.disponibleDesde)}</Texto>}
              </Tarjeta>
            </Pressable>
          </Link>
        ))}
      </View>
      {lista.length === 0 && <Tarjeta><Texto>No hay potreros registrados.</Texto></Tarjeta>}
    </Pantalla>
  );
}
