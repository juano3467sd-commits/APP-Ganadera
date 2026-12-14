import { useState } from 'react';
import { api } from '../src/lib/api';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta } from '../src/ui';

export default function Recuperar() {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  return (
    <Pantalla titulo="Recuperar contraseña">
      <Tarjeta>
        <Campo etiqueta="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
        <Mensaje tipo="exito">{msg}</Mensaje>
        <Mensaje>{error}</Mensaje>
        <Boton texto="Enviar enlace" onPress={async () => {
          setError('');
          try { const r = await api.post<{ mensaje: string }>('/auth/recuperar', { email }); setMsg(r.mensaje); } catch (e) { setError((e as Error).message); }
        }} />
      </Tarjeta>
    </Pantalla>
  );
}
