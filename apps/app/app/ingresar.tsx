import { useState } from 'react';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSesion } from '../src/lib/sesion';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

export default function Ingresar() {
  const { ingresar } = useSesion();
  const { invitacion } = useLocalSearchParams<{ invitacion?: string }>();
  const [email, setEmail] = useState('');
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  return (
    <Pantalla titulo="Aplicación Ganadera">
      <View style={{ maxWidth: 440, width: '100%', alignSelf: 'center' }}>
        <Tarjeta>
          <Campo etiqueta="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          <Campo etiqueta="Contraseña" value={clave} onChangeText={setClave} secureTextEntry autoComplete="password" />
          <Mensaje>{error}</Mensaje>
          <Boton texto="Ingresar" cargando={cargando} onPress={async () => {
            setCargando(true); setError('');
            try { await ingresar(email, clave); router.replace(invitacion ? { pathname: '/invitacion', params: { token: invitacion } } : '/fincas'); } catch (e) { setError((e as Error).message); }
            setCargando(false);
          }} />
          <Link href="/registro"><Texto>Crear una cuenta</Texto></Link>
          <Link href="/recuperar"><Texto suave>¿Olvidó su contraseña?</Texto></Link>
        </Tarjeta>
      </View>
    </Pantalla>
  );
}
