import { useState } from 'react';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { Boton, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

export default function Invitacion() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { me, refrescar } = useSesion();
  const [error, setError] = useState('');
  if (!me) {
    return (
      <Pantalla titulo="Invitación">
        <Tarjeta>
          <Texto>Para aceptar la invitación, ingrese o cree su usuario con el mismo correo al que llegó la invitación.</Texto>
          <Link href={{ pathname: '/registro', params: { invitacion: token } }}><Texto negrita>Crear usuario</Texto></Link>
          <Link href="/ingresar"><Texto>Ya tengo usuario</Texto></Link>
        </Tarjeta>
      </Pantalla>
    );
  }
  return (
    <Pantalla titulo="Invitación">
      <Tarjeta>
        <Texto>Aceptar la invitación como {me.usuario.email}.</Texto>
        <Mensaje>{error}</Mensaje>
        <Boton texto="Aceptar invitación" onPress={async () => {
          try { await api.post('/invitaciones/aceptar', { token }); await refrescar(); router.replace('/fincas'); } catch (e) { setError((e as Error).message); }
        }} />
      </Tarjeta>
    </Pantalla>
  );
}
