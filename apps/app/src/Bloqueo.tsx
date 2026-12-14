// Pantalla de bloqueo por inactividad. La cola offline se conserva. Biometría/PIN: pendiente (Fase 5, expo-local-authentication).
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSesion } from './lib/sesion';
import { Boton, Campo, Mensaje, Tarjeta, Texto, colores } from './ui';

export default function Bloqueo() {
  const { me, ingresar, salir } = useSesion();
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colores.fondo, justifyContent: 'center', padding: 24 }]}>
      <View style={{ maxWidth: 420, width: '100%', alignSelf: 'center' }}>
        <Tarjeta>
          <Texto negrita>Sesión bloqueada por inactividad</Texto>
          <Texto suave>{me?.usuario.email}. Sus registros pendientes de sincronizar se conservan.</Texto>
          <Campo etiqueta="Contraseña" secureTextEntry value={clave} onChangeText={setClave} autoFocus />
          <Mensaje>{error}</Mensaje>
          <Boton texto="Desbloquear" cargando={cargando} onPress={async () => {
            setCargando(true); setError('');
            try { await ingresar(me!.usuario.email, clave); setClave(''); } catch (e) { setError((e as Error).message); }
            setCargando(false);
          }} />
          <Boton texto="Cerrar sesión" variante="secundario" onPress={salir} />
        </Tarjeta>
      </View>
    </View>
  );
}
