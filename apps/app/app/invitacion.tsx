/**
 * Bienvenida desde el enlace del correo de invitación (D-118): muestra quién invita y a qué fincas, deja crear la
 * cuenta con el correo invitado y, al terminar, acepta la invitación sola: la persona queda activa sin otro paso.
 */
import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

interface Info { email: string; cuenta: string; invitador: string; fincas: { nombre: string; rol: string }[]; expiraEn: string; usuarioExiste: boolean }
const ROL: Record<string, string> = {
  propietario: 'Propietario', copropietario: 'Copropietario', gerente: 'Gerente', administrador: 'Administrador',
  veterinario: 'Veterinario', operario: 'Operario', invitado: 'Invitado (solo consulta)',
};
const CAFE = '#5A3E2B';
const DORADO = '#B8975A';

function Bienvenida({ info }: { info: Info }) {
  return (
    <View style={{ backgroundColor: CAFE, borderRadius: 14, padding: 20, borderBottomWidth: 4, borderBottomColor: DORADO, gap: 6 }}>
      <Text style={{ color: DORADO, fontWeight: '700', letterSpacing: 1.2, fontSize: 12 }}>INVITACIÓN</Text>
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700' }}>¡Te damos la bienvenida!</Text>
      <Text style={{ color: '#F3EADB', fontSize: 16 }}>{info.invitador} te invitó a trabajar con {info.cuenta}.</Text>
      {info.fincas.map((f) => <Text key={f.nombre} style={{ color: '#fff', fontSize: 15 }}>• {f.nombre}: {ROL[f.rol] ?? f.rol}</Text>)}
    </View>
  );
}

export default function Invitacion() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { me, cargando, registrarse, refrescar } = useSesion();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [d, setD] = useState({ nombre: '', contrasena: '' });
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState<string | null>(null);
  const aceptando = useRef(false);

  useEffect(() => {
    if (!token) { setError('El enlace de invitación está incompleto.'); return; }
    api.post<Info>('/invitaciones/consultar', { token }).then(setInfo).catch((e) => setError((e as Error).message));
  }, [token]);

  const aceptar = async () => {
    if (aceptando.current) return;
    aceptando.current = true;
    try {
      await api.post('/invitaciones/aceptar', { token });
      await refrescar();
      setListo(info?.cuenta ?? 'la cuenta');
    } catch (e) { setError((e as Error).message); aceptando.current = false; }
  };

  // Con sesión abierta y el mismo correo, se acepta sola.
  useEffect(() => {
    if (me && info && !listo && me.usuario.email.toLowerCase() === info.email) void aceptar();
  }, [me, info]); // eslint-disable-line react-hooks/exhaustive-deps

  if (listo) {
    return (
      <Pantalla titulo="¡Listo!">
        <View style={{ maxWidth: 520, width: '100%', alignSelf: 'center', gap: 12 }}>
          <Mensaje tipo="exito">Ya eres usuario activo de {listo}.</Mensaje>
          <Boton texto="Ir a mis fincas" onPress={() => router.replace('/fincas')} />
        </View>
      </Pantalla>
    );
  }
  if (cargando || (!info && !error)) return <Pantalla titulo="Invitación"><Texto suave>Cargando la invitación…</Texto></Pantalla>;
  if (!info) return <Pantalla titulo="Invitación"><Mensaje>{error}</Mensaje></Pantalla>;

  return (
    <Pantalla titulo="Invitación">
      <View style={{ maxWidth: 520, width: '100%', alignSelf: 'center', gap: 12 }}>
        <Bienvenida info={info} />
        {me && me.usuario.email.toLowerCase() !== info.email ? (
          <Tarjeta>
            <Texto>Esta invitación es para {info.email}, pero entraste como {me.usuario.email}. Sal de la app e ingresa con el correo invitado.</Texto>
          </Tarjeta>
        ) : me ? (
          <Tarjeta><Texto suave>Activando tu acceso…</Texto></Tarjeta>
        ) : info.usuarioExiste ? (
          <Tarjeta>
            <Texto>Ya tienes usuario con {info.email}. Ingresa y la invitación se acepta sola.</Texto>
            <Boton texto="Ingresar" onPress={() => router.push({ pathname: '/ingresar', params: { invitacion: token } })} />
          </Tarjeta>
        ) : (
          <Tarjeta>
            <Texto negrita>Crea tu cuenta</Texto>
            <Campo etiqueta="Correo" value={info.email} editable={false} />
            <Campo etiqueta="Nombre completo" value={d.nombre} onChangeText={(v) => setD({ ...d, nombre: v })} autoComplete="name" />
            <Campo etiqueta="Contraseña" value={d.contrasena} onChangeText={(v) => setD({ ...d, contrasena: v })} secureTextEntry ayuda="Mínimo 10 caracteres." autoComplete="new-password" />
            {error ? <Mensaje>{error}</Mensaje> : null}
            <Boton texto="Crear cuenta y entrar" cargando={enviando} onPress={async () => {
              setEnviando(true); setError('');
              try {
                await registrarse({ email: info.email, nombre: d.nombre.trim(), contrasena: d.contrasena, crearCuenta: false });
                // La aceptación sigue en el efecto de arriba, ya con sesión.
              } catch (e) { setError((e as Error).message); }
              setEnviando(false);
            }} />
          </Tarjeta>
        )}
      </View>
    </Pantalla>
  );
}
