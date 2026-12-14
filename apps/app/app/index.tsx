import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useSesion } from '../src/lib/sesion';

export default function Inicio() {
  const { cargando, me } = useSesion();
  if (cargando) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator size="large" /></View>;
  return <Redirect href={me ? '/fincas' : '/ingresar'} />;
}
