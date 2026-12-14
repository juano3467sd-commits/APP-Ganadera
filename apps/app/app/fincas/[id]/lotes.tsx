import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Lote } from '../../../src/lib/tipos';
import { SISTEMAS, type Sistema } from '../../../src/potreros-ui';
import { Boton, Campo, Casilla, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';



export default function Lotes() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const router = useRouter();
  const [estado, setEstado] = useState<'activo' | 'cerrado'>('activo');
  const [lista, setLista] = useState<Lote[]>([]);
  const [modo, setModo] = useState<'ver' | 'crear' | 'fusionar'>('ver');
  const [f, setF] = useState<{ codigo: string; nombre: string; sistema: Sistema | null }>({ codigo: '', nombre: '', sistema: null });
  const [sel, setSel] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setLista(await api.get<Lote[]>(`/fincas/${id}/lotes?estado=${estado}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id, estado]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  const editor = !!me && puede(me, id, 'potreros_lotes:editar');
  const reiniciar = () => { setModo('ver'); setSel([]); setF({ codigo: '', nombre: '', sistema: null }); };

  return (
    <Pantalla titulo={`Lotes (${lista.length})`} acciones={<Link href={`/fincas/${id}/potreros`}><Texto negrita>Potreros →</Texto></Link>}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Opciones opciones={[{ valor: 'activo', texto: 'Activos' }, { valor: 'cerrado', texto: 'Cerrados' }] as const} valor={estado} onCambio={(v) => { setEstado(v); reiniciar(); }} />
      {editor && modo === 'ver' && estado === 'activo' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Boton texto="+ Nuevo lote" onPress={() => setModo('crear')} />
          {lista.length >= 2 && <Boton texto="Fusionar lotes" variante="secundario" onPress={() => setModo('fusionar')} />}
        </View>
      )}
      {(modo === 'crear' || modo === 'fusionar') && (
        <Tarjeta>
          <Texto negrita>{modo === 'crear' ? 'Nuevo lote' : `Fusionar ${sel.length} lotes en un lote nuevo`}</Texto>
          {modo === 'fusionar' && <Texto suave>Marque los lotes en la lista. Los lotes fusionados se cierran y quedan como origen del nuevo; la historia de cada animal se conserva.</Texto>}
          <Campo etiqueta="Código" value={f.codigo} onChangeText={(v) => setF({ ...f, codigo: v })} autoCapitalize="characters" />
          <Campo etiqueta="Nombre" value={f.nombre} onChangeText={(v) => setF({ ...f, nombre: v })} />
          <Opciones etiqueta="Sistema productivo" opciones={SISTEMAS} valor={f.sistema} onCambio={(sistema) => setF({ ...f, sistema })} />
          <Boton texto={modo === 'crear' ? 'Crear lote' : 'Fusionar'} onPress={async () => {
            if (!f.sistema) { setMsg({ tipo: 'error', t: 'Elija el sistema productivo.' }); return; }
            try {
              if (modo === 'crear') {
                const l = await api.post<Lote>(`/fincas/${id}/lotes`, { codigo: f.codigo, nombre: f.nombre, sistema: f.sistema });
                reiniciar(); router.push(`/lotes/${l.id}`);
              } else {
                if (sel.length < 2) { setMsg({ tipo: 'error', t: 'Seleccione al menos dos lotes.' }); return; }
                const r = await api.post<{ destinoId: string; animales: number }>(`/fincas/${id}/lotes/fusionar`, { ocurridoEn: new Date().toISOString(), origenIds: sel, nuevo: { codigo: f.codigo, nombre: f.nombre, sistema: f.sistema } });
                setMsg({ tipo: 'exito', t: `Lotes fusionados: ${r.animales} animales en ${f.codigo}.` }); reiniciar(); await cargar();
              }
            } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={reiniciar} />
        </Tarjeta>
      )}
      <View style={{ flexDirection: ancho ? 'row' : 'column', flexWrap: 'wrap', gap: 10 }}>
        {lista.map((l) => {
          const contenido = (
            <Tarjeta>
              <Texto negrita>{l.codigo} · {l.nombre}</Texto>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                <Etiqueta>{SISTEMAS.find((s) => s.valor === l.sistema)?.texto ?? l.sistema}</Etiqueta>
                {l.potrero ? <Etiqueta>Potrero {l.potrero.codigo}</Etiqueta> : l.estado === 'activo' ? <Etiqueta>Sin potrero</Etiqueta> : null}
                {l.estado === 'cerrado' && <Etiqueta>Cerrado {l.cerradoEn ? fechaDDMMAAAA(l.cerradoEn) : ''}{l.cerradoMotivo ? ` · ${l.cerradoMotivo}` : ''}</Etiqueta>}
              </View>
              {l.estado === 'activo' && <>
                <Texto>{l.carga.animales} animales{l.carga.ugg !== null ? ` · ${formatoNumero(l.carga.ugg, 2)} UGG` : ''}{l.pesoPromedioKg !== null ? ` · prom. ${formatoNumero(l.pesoPromedioKg, 1)} kg` : ''}</Texto>
                {l.carga.uggParcial && l.carga.animales > 0 && <Texto suave>⚠ {l.carga.animales - l.carga.animalesConPeso} sin pesaje: UGG y promedio parciales.</Texto>}
              </>}
            </Tarjeta>
          );
          return modo === 'fusionar' ? (
            <View key={l.id} style={{ width: ancho ? '32%' : '100%' }}>
              <Casilla marcada={sel.includes(l.id)} onCambio={(v) => setSel(v ? [...sel, l.id] : sel.filter((x) => x !== l.id))}>{contenido}</Casilla>
            </View>
          ) : (
            <Link key={l.id} href={`/lotes/${l.id}`} asChild><Pressable style={{ width: ancho ? '32%' : '100%' }}>{contenido}</Pressable></Link>
          );
        })}
      </View>
      {lista.length === 0 && <Tarjeta><Texto>No hay lotes {estado === 'activo' ? 'activos' : 'cerrados'}.</Texto></Tarjeta>}
    </Pantalla>
  );
}
