/** Cuarentena del animal (§13): ingreso, seguimiento y autorización de salida. */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { fechaDDMMAAAA } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import type { Cuarentena } from './lib/tipos';
import { Boton, Campo, Mensaje, Tarjeta, Texto } from './ui';

export function CuarentenaAnimal({ animalId, fincaId, activo, alCambiar }: { animalId: string; fincaId: string; activo: boolean; alCambiar: () => void }) {
  const { me } = useSesion();
  const [lista, setLista] = useState<Cuarentena[]>([]);
  const [abriendo, setAbriendo] = useState(false);
  const [f, setF] = useState({ motivo: '', ubicacion: '', responsable: '', salidaPrevista: '' });
  const [nota, setNota] = useState('');
  const [obsSalida, setObsSalida] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setLista(await api.get<Cuarentena[]>(`/animales/${animalId}/cuarentenas`)); } catch { setLista([]); }
  }, [animalId]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!puede(me, fincaId, 'movimientos:leer')) return null;
  const activa = lista.find((c) => c.estado === 'activa');
  const editar = puede(me, fincaId, 'movimientos:editar');
  const hecho = async (t: string) => { setMsg({ tipo: 'exito', t }); await cargar(); alCambiar(); };
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  if (!activa && !(editar && activo) && lista.length === 0) return null;
  return (
    <Tarjeta>
      <Texto negrita>Cuarentena</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {activa ? (
        <View>
          <Mensaje tipo="aviso">En cuarentena desde el {fechaDDMMAAAA(activa.ingreso)}: {activa.motivo}. No se puede mover hasta autorizar la salida.</Mensaje>
          {activa.ubicacion && <Texto>Ubicación: {activa.ubicacion}</Texto>}
          {activa.responsable && <Texto>Responsable: {activa.responsable}</Texto>}
          {activa.salidaPrevista && <Texto>Salida prevista: {fechaDDMMAAAA(activa.salidaPrevista)}</Texto>}
          {activa.seguimiento.map((s) => <Texto key={s.id} suave>{fechaDDMMAAAA(s.fecha)} · {s.nota}</Texto>)}
          {editar && <>
            <Campo etiqueta="Nota de seguimiento" value={nota} onChangeText={setNota} />
            <Boton texto="Agregar seguimiento" variante="secundario" onPress={async () => {
              try { await api.post(`/cuarentenas/${activa.id}/seguimiento`, { nota }); setNota(''); await hecho('Seguimiento registrado.'); } catch (e) { fallo(e); }
            }} />
          </>}
          {puede(me, fincaId, 'movimientos:aprobar') && <>
            <Campo etiqueta="Observaciones de salida" value={obsSalida} onChangeText={setObsSalida} />
            <Boton texto="Autorizar salida" onPress={async () => {
              try { await api.post(`/cuarentenas/${activa.id}/autorizar-salida`, { version: activa.version, salidaEn: new Date().toISOString(), observaciones: obsSalida }); setObsSalida(''); await hecho('Salida de cuarentena autorizada.'); } catch (e) { fallo(e); }
            }} />
          </>}
        </View>
      ) : editar && activo && (abriendo ? (
        <View>
          <Campo etiqueta="Motivo de la cuarentena" value={f.motivo} onChangeText={(v) => setF({ ...f, motivo: v })} />
          <Campo etiqueta="Ubicación (corral, potrero…)" value={f.ubicacion} onChangeText={(v) => setF({ ...f, ubicacion: v })} />
          <Campo etiqueta="Responsable" value={f.responsable} onChangeText={(v) => setF({ ...f, responsable: v })} />
          <Campo etiqueta="Salida prevista (AAAA-MM-DD)" value={f.salidaPrevista} onChangeText={(v) => setF({ ...f, salidaPrevista: v })} />
          <Boton texto="Ingresar a cuarentena" onPress={async () => {
            try {
              await api.post(`/animales/${animalId}/cuarentena`, { motivo: f.motivo, ingreso: new Date().toISOString(), ubicacion: f.ubicacion || null, responsable: f.responsable || null, salidaPrevista: f.salidaPrevista || null });
              setAbriendo(false); setF({ motivo: '', ubicacion: '', responsable: '', salidaPrevista: '' }); await hecho('Animal ingresado a cuarentena.');
            } catch (e) { fallo(e); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setAbriendo(false)} />
        </View>
      ) : <Boton texto="Poner en cuarentena" variante="secundario" onPress={() => setAbriendo(true)} />)}
      {lista.filter((c) => c.estado === 'cerrada').map((c) => (
        <Texto key={c.id} suave>Cuarentena {fechaDDMMAAAA(c.ingreso)} → {c.salidaEn ? fechaDDMMAAAA(c.salidaEn) : ''}: {c.motivo}</Texto>
      ))}
    </Tarjeta>
  );
}
