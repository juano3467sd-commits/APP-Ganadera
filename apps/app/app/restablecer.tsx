import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '../src/lib/api';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta } from '../src/ui';

export default function Restablecer() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  return (
    <Pantalla titulo="Nueva contraseña">
      <Tarjeta>
        <Campo etiqueta="Nueva contraseña" value={clave} onChangeText={setClave} secureTextEntry ayuda="Mínimo 10 caracteres. Se cerrarán todas sus sesiones." />
        <Mensaje>{error}</Mensaje>
        <Boton texto="Guardar" onPress={async () => {
          setError('');
          try { await api.post('/auth/restablecer', { token, nuevaContrasena: clave }); router.replace('/ingresar'); } catch (e) { setError((e as Error).message); }
        }} />
      </Tarjeta>
    </Pantalla>
  );
}
