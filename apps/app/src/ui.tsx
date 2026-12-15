/** Componentes de interfaz para uso en campo: controles grandes, alto contraste, formularios cortos. */
import { useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { api } from './lib/api';

export const colores = {
  primario: '#2E6B3F', primarioTexto: '#FFFFFF', fondo: '#F6F7F4', tarjeta: '#FFFFFF', texto: '#1C2321',
  suave: '#5B6660', borde: '#D5DAD3', error: '#B3261E', aviso: '#8A5A00', exito: '#2E6B3F',
};

export function useEsAncho() { return useWindowDimensions().width >= 900; }

/** Aviso cuando lo que se ve viene de la copia guardada en el dispositivo (sin conexión). */
function AvisoCopia() {
  const desde = useSyncExternalStore(api.suscribir, () => api.copiaDesde, () => null);
  if (!desde) return null;
  const f = new Date(desde).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return <View style={s.avisoCopia} accessibilityRole="alert"><Text style={s.avisoCopiaTexto}>Sin conexión: datos guardados en este dispositivo el {f}; lo que registre se enviará al volver la conexión.</Text></View>;
}

export function Pantalla({ children, titulo, acciones }: { children: ReactNode; titulo?: string; acciones?: ReactNode }) {
  const ancho = useEsAncho();
  const angosta = useWindowDimensions().width < 480;
  return (
    <ScrollView style={{ backgroundColor: colores.fondo }} contentContainerStyle={[s.pantalla, angosta && s.pantallaAngosta, ancho && s.pantallaAncha]} keyboardShouldPersistTaps="handled">
      <AvisoCopia />
      {(titulo || acciones) && (
        <View style={s.encabezado}>
          {titulo ? <Text style={[s.titulo, angosta && { fontSize: 21 }]} accessibilityRole="header">{titulo}</Text> : <View />}
          {acciones}
        </View>
      )}
      {children}
    </ScrollView>
  );
}

export function Tarjeta({ children }: { children: ReactNode }) { return <View style={s.tarjeta}>{children}</View>; }

export function Campo({ etiqueta, ayuda, ...props }: TextInputProps & { etiqueta: string; ayuda?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.etiqueta}>{etiqueta}</Text>
      <TextInput style={s.entrada} placeholderTextColor={colores.suave} accessibilityLabel={etiqueta} {...props} />
      {ayuda ? <Text style={s.ayuda}>{ayuda}</Text> : null}
    </View>
  );
}

export function Boton({ texto, onPress, variante = 'primario', cargando, deshabilitado }: { texto: string; onPress: () => void; variante?: 'primario' | 'secundario' | 'peligro'; cargando?: boolean; deshabilitado?: boolean }) {
  const estilo = variante === 'primario' ? s.botonPrimario : variante === 'peligro' ? s.botonPeligro : s.botonSecundario;
  const colorTexto = variante === 'secundario' ? colores.primario : colores.primarioTexto;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={cargando || deshabilitado}
      style={({ pressed }) => [s.boton, estilo, (pressed || deshabilitado) && { opacity: 0.6 }]}>
      {cargando ? <ActivityIndicator color={colorTexto} /> : <Text style={[s.botonTexto, { color: colorTexto }]}>{texto}</Text>}
    </Pressable>
  );
}

export function Mensaje({ tipo = 'error', children }: { tipo?: 'error' | 'aviso' | 'exito'; children: ReactNode }) {
  if (!children) return null;
  return <Text style={[s.mensaje, { color: colores[tipo], borderColor: colores[tipo] }]} accessibilityLiveRegion="polite">{children}</Text>;
}

export function Texto({ children, suave, negrita }: { children: ReactNode; suave?: boolean; negrita?: boolean }) {
  return <Text style={{ color: suave ? colores.suave : colores.texto, fontWeight: negrita ? '700' : '400', fontSize: 15, marginBottom: 4 }}>{children}</Text>;
}

export function Etiqueta({ children }: { children: ReactNode }) {
  return <Text style={s.chip}>{children}</Text>;
}

/** Selector de una opción entre varias (chips grandes, aptos para el dedo). */
export function Opciones<T extends string>({ etiqueta, opciones, valor, onCambio }: { etiqueta?: string; opciones: readonly { valor: T; texto: string }[]; valor: T | null; onCambio: (v: T) => void }) {
  return (
    <View style={{ marginBottom: 12 }}>
      {etiqueta ? <Text style={s.etiqueta}>{etiqueta}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup">
        {opciones.map((o) => (
          <Pressable key={o.valor} onPress={() => onCambio(o.valor)} accessibilityRole="radio" accessibilityState={{ selected: valor === o.valor }}
            style={[s.opcion, valor === o.valor && s.opcionActiva]}>
            <Text style={{ color: valor === o.valor ? colores.primarioTexto : colores.primario, fontWeight: '600' }}>{o.texto}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Casilla de selección para listas (p. ej. animales de un lote). */
export function Casilla({ marcada, onCambio, children }: { marcada: boolean; onCambio: (v: boolean) => void; children: ReactNode }) {
  return (
    <Pressable onPress={() => onCambio(!marcada)} accessibilityRole="checkbox" accessibilityState={{ checked: marcada }} style={s.casillaFila}>
      <View style={[s.casilla, marcada && s.casillaMarcada]}>{marcada ? <Text style={{ color: '#fff', fontWeight: '700' }}>✓</Text> : null}</View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** Barra de uso (capacidad): verde hasta 100 %, ámbar al exceder. */
export function Barra({ porcentaje }: { porcentaje: number }) {
  const p = Math.max(0, Math.min(100, porcentaje));
  return (
    <View style={s.barra} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(porcentaje) }}>
      <View style={{ width: `${p}%`, height: '100%', borderRadius: 4, backgroundColor: porcentaje > 100 ? colores.aviso : colores.primario }} />
    </View>
  );
}

const s = StyleSheet.create({
  avisoCopia: { backgroundColor: '#FFF4D6', borderColor: '#E0B84C', borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 12 },
  avisoCopiaTexto: { color: '#5C4300', fontSize: 14 },
  pantalla: { padding: 16, paddingBottom: 48, gap: 12 },
  pantallaAngosta: { padding: 12, paddingBottom: 40, gap: 10 },
  pantallaAncha: { paddingHorizontal: 48, maxWidth: 1200, width: '100%', alignSelf: 'center' },
  encabezado: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  titulo: { fontSize: 24, fontWeight: '700', color: colores.texto },
  tarjeta: { backgroundColor: colores.tarjeta, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colores.borde },
  etiqueta: { fontSize: 14, fontWeight: '600', color: colores.texto, marginBottom: 6 },
  ayuda: { fontSize: 12, color: colores.suave, marginTop: 4 },
  entrada: { borderWidth: 1, borderColor: colores.borde, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, backgroundColor: '#fff', color: colores.texto, minHeight: 48 },
  boton: { minHeight: 48, borderRadius: 10, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', marginVertical: 4 },
  botonPrimario: { backgroundColor: colores.primario },
  botonSecundario: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colores.primario },
  botonPeligro: { backgroundColor: colores.error },
  botonTexto: { fontSize: 16, fontWeight: '700' },
  mensaje: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14 },
  opcion: { borderWidth: 1.5, borderColor: colores.primario, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
  opcionActiva: { backgroundColor: colores.primario },
  casillaFila: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#eee', minHeight: 48 },
  casilla: { width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colores.primario, alignItems: 'center', justifyContent: 'center' },
  casillaMarcada: { backgroundColor: colores.primario },
  barra: { height: 8, backgroundColor: '#E6E9E4', borderRadius: 4, overflow: 'hidden', marginVertical: 6 },
  chip: { backgroundColor: '#E3EFE5', color: colores.primario, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: '600', overflow: 'hidden', marginRight: 6, marginBottom: 4 },
});
