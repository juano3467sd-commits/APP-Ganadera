import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { ROLES } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { Boton, Campo, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto } from '../../../src/ui';

interface Personal {
  miembros: { usuarioId: string; nombre: string; email: string; estado: string; asignaciones: { id: string; rol: string }[] }[];
  invitacionesPendientes: { id: string; email: string; roles: string[] }[];
}

export default function PersonalFinca() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const [datos, setDatos] = useState<Personal | null>(null);
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState<string>('operario');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const finca = me?.fincas.find((f) => f.id === id);
  const cargar = useCallback(async () => {
    try { setDatos(await api.get<Personal>(`/fincas/${id}/personal`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);
  const editar = puede(me, id, 'personal:editar');

  return (
    <Pantalla titulo={`Personal · ${finca?.nombre ?? ''}`}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {datos?.miembros.map((m) => (
        <Tarjeta key={m.usuarioId}>
          <Texto negrita>{m.nombre}{m.estado !== 'activo' ? ` (${m.estado})` : ''}</Texto>
          <Texto suave>{m.email}</Texto>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
            {m.asignaciones.map((a) => (
              <Pressable key={a.id} disabled={!editar} accessibilityHint="Mantener presionado para revocar el rol" onLongPress={async () => {
                try { await api.post(`/asignaciones/${a.id}/revocar`, { motivo: 'Revocado desde la app' }); setMsg({ tipo: 'exito', t: `Rol ${a.rol} revocado.` }); await cargar(); }
                catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
              }}><Etiqueta>{a.rol}</Etiqueta></Pressable>
            ))}
          </View>
        </Tarjeta>
      ))}
      {!!datos?.invitacionesPendientes.length && (
        <Tarjeta>
          <Texto negrita>Invitaciones pendientes (reservan cupo)</Texto>
          {datos.invitacionesPendientes.map((i) => <Texto key={i.id}>{i.email} · {i.roles.join(', ')}</Texto>)}
        </Tarjeta>
      )}
      {editar && (
        <Tarjeta>
          <Texto negrita>Invitar persona</Texto>
          <Campo etiqueta="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          <Texto suave>Rol</Texto>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
            {ROLES.map((r) => (
              <Pressable key={r} onPress={() => setRol(r)} accessibilityRole="radio" accessibilityState={{ selected: rol === r }}>
                <View style={{ opacity: rol === r ? 1 : 0.45 }}><Etiqueta>{r}</Etiqueta></View>
              </Pressable>
            ))}
          </View>
          <Boton texto="Enviar invitación" onPress={async () => {
            try {
              await api.post(`/cuentas/${finca!.cuentaId}/invitaciones`, { email, asignaciones: [{ fincaId: id, rol }] });
              setEmail(''); setMsg({ tipo: 'exito', t: 'Invitación enviada.' }); await cargar();
            } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
          }} />
          <Texto suave>Para revocar un rol, mantenga presionada la etiqueta del rol.</Texto>
        </Tarjeta>
      )}
    </Pantalla>
  );
}
