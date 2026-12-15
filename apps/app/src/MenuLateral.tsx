/**
 * Menú de opciones en un panel lateral izquierdo que se oculta (botón de 3 rayas en el encabezado).
 * Muestra lo general y, si se está trabajando en una finca, sus módulos según los permisos de la persona.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { router, usePathname } from 'expo-router';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { puede, useSesion } from './lib/sesion';
import { colores } from './ui';

interface ValorMenu { abierto: boolean; abrir(): void; cerrar(): void; fincaId: string | null }
const Ctx = createContext<ValorMenu>({ abierto: false, abrir() {}, cerrar() {}, fincaId: null });
export const useMenu = () => useContext(Ctx);

/** Módulos de una finca: ruta, nombre y permiso que se necesita para verlo. */
export const MODULOS_FINCA: { ruta: string; texto: string; permisos: string[] }[] = [
  { ruta: '', texto: 'Resumen de la finca', permisos: [] },
  { ruta: 'animales', texto: 'Animales', permisos: ['animales:leer'] },
  { ruta: 'lotes', texto: 'Lotes', permisos: ['potreros_lotes:leer'] },
  { ruta: 'potreros', texto: 'Potreros', permisos: ['potreros_lotes:leer'] },
  { ruta: 'movimientos', texto: 'Movimientos', permisos: ['movimientos:leer'] },
  { ruta: 'sanidad', texto: 'Sanidad', permisos: ['sanidad:leer'] },
  { ruta: 'reproduccion', texto: 'Reproducción', permisos: ['reproduccion:leer'] },
  { ruta: 'ceba', texto: 'Ceba', permisos: ['ceba:leer'] },
  { ruta: 'alimentacion', texto: 'Alimentación', permisos: ['alimentacion:leer'] },
  { ruta: 'inventario', texto: 'Inventario', permisos: ['inventario_cantidades:leer'] },
  { ruta: 'costos', texto: 'Costos', permisos: ['finanzas:leer'] },
  { ruta: 'ingresos', texto: 'Ingresos', permisos: ['finanzas:leer'] },
  { ruta: 'compras', texto: 'Compras de animales', permisos: ['compras_ventas:leer'] },
  { ruta: 'ventas', texto: 'Ventas de animales', permisos: ['compras_ventas:leer'] },
  { ruta: 'rentabilidad', texto: 'Rentabilidad', permisos: ['finanzas:leer'] },
  { ruta: 'alertas', texto: 'Alertas', permisos: ['alertas_tareas:leer'] },
  { ruta: 'importar', texto: 'Importar desde Excel', permisos: ['animales:editar'] },
  { ruta: 'calidad', texto: 'Calidad de datos', permisos: ['calidad_datos:leer'] },
  { ruta: 'conflictos', texto: 'Conflictos de sincronización', permisos: ['animales:editar'] },
  { ruta: 'personal', texto: 'Personal y permisos', permisos: ['personal:leer'] },
  { ruta: 'auditoria', texto: 'Auditoría', permisos: ['auditoria:leer'] },
];

const GENERALES = [
  { ruta: '/fincas', texto: 'Mis fincas' },
  { ruta: '/tablero', texto: 'Tablero' },
  { ruta: '/tareas', texto: 'Tareas' },
  { ruta: '/informes', texto: 'Informes' },
  { ruta: '/sincronizacion', texto: 'Sincronización' },
];

export function ProveedorMenu({ children }: { children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const ruta = usePathname();
  const [fincaId, setFincaId] = useState<string | null>(null);
  // La finca "actual" es la última abierta: así el menú sigue mostrando sus módulos dentro de una ficha de animal o de lote.
  useEffect(() => {
    const m = /^\/fincas\/([0-9a-f-]{36})/.exec(ruta);
    if (m) setFincaId(m[1]!);
  }, [ruta]);
  useEffect(() => { setAbierto(false); }, [ruta]);
  return <Ctx.Provider value={{ abierto, abrir: () => setAbierto(true), cerrar: () => setAbierto(false), fincaId }}>{children}</Ctx.Provider>;
}

/** Botón de 3 rayas (y flecha para volver cuando hay a dónde) para el lado izquierdo del encabezado. */
export function BotonMenu() {
  const { me } = useSesion();
  const { abrir } = useMenu();
  if (!me) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {router.canGoBack() && (
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={s.botonEncabezado}>
          <Text style={{ color: '#fff', fontSize: 28, lineHeight: 30 }}>‹</Text>
        </Pressable>
      )}
      <Pressable onPress={abrir} accessibilityRole="button" accessibilityLabel="Abrir menú" hitSlop={8} style={s.botonEncabezado}>
        <View style={s.raya} /><View style={s.raya} /><View style={s.raya} />
      </Pressable>
    </View>
  );
}

function Opcion({ texto, ruta, actual }: { texto: string; ruta: string; actual: boolean }) {
  const { cerrar } = useMenu();
  return (
    <Pressable onPress={() => { cerrar(); router.navigate(ruta as never); }} accessibilityRole="link"
      style={({ pressed }) => [s.opcion, actual && s.opcionActual, pressed && { opacity: 0.7 }]}>
      <Text style={[s.opcionTexto, actual && { color: colores.primario, fontWeight: '700' }]}>{texto}</Text>
    </Pressable>
  );
}

/** Panel lateral: va encima de todo, a la izquierda; se cierra tocando afuera, con Escape o al elegir una opción. */
export function PanelMenu() {
  const { me, salir } = useSesion();
  const { abierto, cerrar, fincaId } = useMenu();
  const ruta = usePathname();
  const { width } = useWindowDimensions();
  const anchoPanel = Math.min(300, Math.round(width * 0.84));
  const x = useRef(new Animated.Value(-anchoPanel)).current;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (abierto) setVisible(true);
    Animated.timing(x, { toValue: abierto ? 0 : -anchoPanel, duration: 180, useNativeDriver: Platform.OS !== 'web' })
      .start(() => { if (!abierto) setVisible(false); });
  }, [abierto, anchoPanel, x]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !abierto) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [abierto, cerrar]);

  if (!me || !visible) return null;
  const finca = fincaId ? me.fincas.find((f) => f.id === fincaId) : null;
  const modulos = finca ? MODULOS_FINCA.filter((m) => m.permisos.every((p) => puede(me, finca.id, p))) : [];

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable style={[StyleSheet.absoluteFill, s.fondo]} onPress={cerrar} accessibilityLabel="Cerrar menú" />
      <Animated.View style={[s.panel, { width: anchoPanel, transform: [{ translateX: x }] }]} accessibilityRole="menu">
        <View style={s.cabeza}>
          <Text style={s.cabezaTitulo} numberOfLines={1}>{me.usuario.nombre}</Text>
          <Text style={s.cabezaSub} numberOfLines={1}>{me.usuario.email}</Text>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          {GENERALES.map((g) => <Opcion key={g.ruta} texto={g.texto} ruta={g.ruta} actual={ruta === g.ruta} />)}
          {finca && (
            <>
              <Text style={s.seccion} numberOfLines={1}>{finca.nombre}</Text>
              {modulos.map((m) => {
                const r = `/fincas/${finca.id}${m.ruta ? `/${m.ruta}` : ''}`;
                return <Opcion key={m.ruta || 'inicio'} texto={m.texto} ruta={r} actual={ruta === r} />;
              })}
            </>
          )}
          <Pressable onPress={() => { cerrar(); void salir().then(() => router.replace('/ingresar')); }} accessibilityRole="button" style={s.opcion}>
            <Text style={[s.opcionTexto, { color: colores.error }]}>Salir</Text>
          </Pressable>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  botonEncabezado: { paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  raya: { width: 22, height: 2.5, backgroundColor: '#fff', borderRadius: 2, marginVertical: 2.5 },
  fondo: { backgroundColor: 'rgba(0,0,0,0.35)' },
  panel: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, elevation: 12 },
  cabeza: { backgroundColor: colores.primario, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 14 },
  cabezaTitulo: { color: '#fff', fontSize: 17, fontWeight: '700' },
  cabezaSub: { color: '#E3EFE6', fontSize: 13, marginTop: 2 },
  seccion: { marginTop: 14, marginBottom: 4, paddingHorizontal: 16, fontSize: 12, fontWeight: '700', color: colores.suave, textTransform: 'uppercase', letterSpacing: 0.5 },
  opcion: { paddingHorizontal: 16, paddingVertical: 12, minHeight: 46, justifyContent: 'center' },
  opcionActual: { backgroundColor: '#EAF2EC' },
  opcionTexto: { fontSize: 16, color: colores.texto },
});
