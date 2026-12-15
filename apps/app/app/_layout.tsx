import * as Crypto from 'expo-crypto';
// UUIDv7 offline requiere crypto.getRandomValues: se usa el generador seguro del sistema si falta.
if (!globalThis.crypto?.getRandomValues) {
  (globalThis as { crypto: unknown }).crypto = { ...(globalThis.crypto ?? {}), getRandomValues: Crypto.getRandomValues };
}
import { Stack } from 'expo-router';
import { Pressable, View } from 'react-native';
import { ProveedorSesion, useSesion } from '../src/lib/sesion';
import Bloqueo from '../src/Bloqueo';
import { colores } from '../src/ui';
import { BotonMenu, PanelMenu, ProveedorMenu } from '../src/MenuLateral';

function Raiz() {
  const { bloqueada, me, actividad } = useSesion();
  return (
    <View style={{ flex: 1 }} onTouchStart={actividad} onPointerDown={actividad as never}>
      <Stack screenOptions={{ headerStyle: { backgroundColor: colores.primario }, headerTintColor: '#fff', headerTitleStyle: { fontWeight: '700' }, headerLeft: () => <BotonMenu />, headerBackVisible: false }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="ingresar" options={{ title: 'Ingresar' }} />
        <Stack.Screen name="registro" options={{ title: 'Crear cuenta' }} />
        <Stack.Screen name="recuperar" options={{ title: 'Recuperar contraseña' }} />
        <Stack.Screen name="restablecer" options={{ title: 'Nueva contraseña' }} />
        <Stack.Screen name="invitacion" options={{ title: 'Invitación' }} />
        <Stack.Screen name="fincas/index" options={{ title: 'Mis fincas' }} />
        <Stack.Screen name="tablero" options={{ title: 'Tablero' }} />
        <Stack.Screen name="tareas" options={{ title: 'Tareas' }} />
        <Stack.Screen name="informes" options={{ title: 'Informes' }} />
        <Stack.Screen name="fincas/[id]/alertas" options={{ title: 'Alertas' }} />
        <Stack.Screen name="fincas/[id]/auditoria" options={{ title: 'Auditoría' }} />
        <Stack.Screen name="fincas/[id]/calidad" options={{ title: 'Calidad de datos' }} />
        <Stack.Screen name="fincas/[id]/conflictos" options={{ title: 'Conflictos' }} />
        <Stack.Screen name="fincas/[id]/index" options={{ title: 'Finca' }} />
        <Stack.Screen name="fincas/[id]/personal" options={{ title: 'Personal' }} />
        <Stack.Screen name="sincronizacion" options={{ title: 'Sincronización' }} />
        <Stack.Screen name="fincas/[id]/animales" options={{ title: 'Animales' }} />
        <Stack.Screen name="fincas/[id]/nuevo-animal" options={{ title: 'Nuevo animal' }} />
        <Stack.Screen name="animales/[id]" options={{ title: 'Ficha del animal' }} />
        <Stack.Screen name="fincas/[id]/potreros" options={{ title: 'Potreros' }} />
        <Stack.Screen name="fincas/[id]/lotes" options={{ title: 'Lotes' }} />
        <Stack.Screen name="potreros/[id]" options={{ title: 'Potrero' }} />
        <Stack.Screen name="lotes/[id]" options={{ title: 'Lote' }} />
        <Stack.Screen name="fincas/[id]/movimientos" options={{ title: 'Movimientos' }} />
        <Stack.Screen name="fincas/[id]/solicitar-movimiento" options={{ title: 'Solicitar movimiento' }} />
        <Stack.Screen name="fincas/[id]/sanidad" options={{ title: 'Sanidad' }} />
        <Stack.Screen name="fincas/[id]/registrar-sanidad" options={{ title: 'Registro sanitario' }} />
        <Stack.Screen name="fincas/[id]/protocolos" options={{ title: 'Protocolos sanitarios' }} />
        <Stack.Screen name="sanidad/[id]" options={{ title: 'Registro sanitario' }} />
        <Stack.Screen name="fincas/[id]/reproduccion" options={{ title: 'Reproducción' }} />
        <Stack.Screen name="fincas/[id]/ceba" options={{ title: 'Ceba' }} />
        <Stack.Screen name="fincas/[id]/alimentacion" options={{ title: 'Alimentación' }} />
        <Stack.Screen name="fincas/[id]/importar" options={{ title: 'Importar' }} />
        <Stack.Screen name="fincas/[id]/inventario" options={{ title: 'Inventario' }} />
        <Stack.Screen name="fincas/[id]/costos" options={{ title: 'Costos' }} />
        <Stack.Screen name="fincas/[id]/compras" options={{ title: 'Compras' }} />
        <Stack.Screen name="fincas/[id]/ventas" options={{ title: 'Ventas' }} />
        <Stack.Screen name="fincas/[id]/ingresos" options={{ title: 'Ingresos' }} />
        <Stack.Screen name="fincas/[id]/rentabilidad" options={{ title: 'Rentabilidad' }} />
      </Stack>
      <PanelMenu />
      {me && bloqueada ? <Bloqueo /> : null}
    </View>
  );
}

export default function Layout() {
  return <ProveedorSesion><ProveedorMenu><Raiz /></ProveedorMenu></ProveedorSesion>;
}
