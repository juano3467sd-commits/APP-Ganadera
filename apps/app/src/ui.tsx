/** Componentes de interfaz para uso en campo: controles grandes, alto contraste, formularios cortos. */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';

export const colores = {
  primario: '#2E6B3F', primarioTexto: '#FFFFFF', fondo: '#F6F7F4', tarjeta: '#FFFFFF', texto: '#1C2321',
  suave: '#5B6660', borde: '#D5DAD3', error: '#B3261E', aviso: '#8A5A00', exito: '#2E6B3F',
};

export function useEsAncho() { return useWindowDimensions().width >= 900; }

export function Pantalla({ children, titulo, acciones }: { children: ReactNode; titulo?: string; acciones?: ReactNode }) {
  const ancho = useEsAncho();
  return (
    <ScrollView style={{ backgroundColor: colores.fondo }} contentContainerStyle={[s.pantalla, ancho && s.pantallaAncha]} keyboardShouldPersistTaps="handled">
      {(titulo || acciones) && (
        <View style={s.encabezado}>
          {titulo ? <Text style={s.titulo} accessibilityRole="header">{titulo}</Text> : <View />}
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

const s = StyleSheet.create({
  pantalla: { padding: 16, paddingBottom: 48, gap: 12 },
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
  chip: { backgroundColor: '#E3EFE5', color: colores.primario, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: '600', overflow: 'hidden', marginRight: 6, marginBottom: 4 },
});
