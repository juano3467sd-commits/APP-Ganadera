import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSesion } from '../src/lib/sesion';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

export default function Registro() {
  const { registrarse } = useSesion();
  const { invitacion } = useLocalSearchParams<{ invitacion?: string }>();
  const [d, setD] = useState({ email: '', nombre: '', contrasena: '', nombreCuenta: '' });
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  useEffect(() => { if (invitacion) router.replace({ pathname: '/invitacion', params: { token: invitacion } }); }, [invitacion]);
  const cambiar = (k: keyof typeof d) => (v: string) => setD({ ...d, [k]: v });
  return (
    <Pantalla titulo="Crear cuenta">
      <View style={{ maxWidth: 520, width: '100%', alignSelf: 'center' }}>
        <Tarjeta>
          {invitacion ? <Texto suave>Se registra para aceptar una invitación: no se creará una cuenta propia.</Texto> : null}
          <Campo etiqueta="Nombre completo" value={d.nombre} onChangeText={cambiar('nombre')} />
          <Campo etiqueta="Correo" value={d.email} onChangeText={cambiar('email')} autoCapitalize="none" keyboardType="email-address" />
          <Campo etiqueta="Contraseña" value={d.contrasena} onChangeText={cambiar('contrasena')} secureTextEntry ayuda="Mínimo 10 caracteres." />
          {!invitacion && <Campo etiqueta="Nombre de la ganadería (opcional)" value={d.nombreCuenta} onChangeText={cambiar('nombreCuenta')} ayuda="Puede operar como propietario individual, sin empresa formal." />}
          <Mensaje>{error}</Mensaje>
          <Boton texto="Crear cuenta" cargando={cargando} onPress={async () => {
            setCargando(true); setError('');
            try {
              await registrarse({ ...d, nombreCuenta: d.nombreCuenta || undefined, crearCuenta: !invitacion });
              router.replace(invitacion ? { pathname: '/invitacion', params: { token: invitacion } } : '/fincas');
            } catch (e) { setError((e as Error).message); }
            setCargando(false);
          }} />
        </Tarjeta>
      </View>
    </Pantalla>
  );
}
