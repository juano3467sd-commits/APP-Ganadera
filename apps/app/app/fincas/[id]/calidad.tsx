/** Calidad de datos (§24): indicador transparente, hallazgos por severidad, umbrales, evolución e informe a pedido. */
import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { NOMBRE_DIMENSION, NOMBRE_NIVEL, NOMBRE_SEVERIDAD, fechaDDMMAAAA, type DimensionCalidad, type FormatoInforme, type IndicadorCalidad, type SeveridadCalidad, type UmbralesCalidad } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { useSesion } from '../../../src/lib/sesion';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface HallazgoV { tipo: string; nombre: string; dimension: DimensionCalidad; severidad: SeveridadCalidad; entidadId: string; titulo: string; detalle: string; comoCorregir: string; ruta: string | null }
interface Panel {
  indicador: IndicadorCalidad; hallazgos: HallazgoV[]; umbrales: UmbralesCalidad; puedeConfigurar: boolean;
  evolucion: { dia: string; puntaje: number | null; conteos: Record<SeveridadCalidad, number> }[];
  avisos: { creadoEn: string; destinatarios: number }[];
  informes: { id: string; generadoEn: string; formato: string; version: number; usuario: string }[];
}
const COLOR_NIVEL: Record<string, string> = { bueno: '#2e7d32', aceptable: '#7cb342', bajo: '#f9a825', critico: '#c62828', sin_datos: '#9e9e9e' };
const PLURAL_SEV: Record<SeveridadCalidad, string> = { critica: 'Errores críticos', advertencia: 'Advertencias', incompleto: 'Incompletos' };
const COLOR_SEV: Record<SeveridadCalidad, string> = { critica: '#c62828', advertencia: '#f9a825', incompleto: '#607d8b' };
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const coma = (n: number | null) => (n === null ? '—' : String(n).replace('.', ','));
const CAMPOS: { k: keyof UmbralesCalidad; t: string }[] = [
  { k: 'pesoMinKg', t: 'Peso mínimo (kg)' }, { k: 'pesoMaxKg', t: 'Peso máximo (kg)' }, { k: 'gdpMinKgDia', t: 'GDP mínima (kg/día)' },
  { k: 'gdpMaxKgDia', t: 'GDP máxima (kg/día)' }, { k: 'edadMaxAnios', t: 'Edad máxima (años)' },
];

function descargar(nombre: string, tipoMime: string, base64: string) {
  const a = document.createElement('a');
  a.href = `data:${tipoMime.split(';')[0]};base64,${base64}`;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function Barra({ valor, color }: { valor: number | null; color: string }) {
  return <View style={{ height: 8, backgroundColor: '#eee', borderRadius: 4, overflow: 'hidden', flex: 1 }}>
    <View style={{ width: `${Math.max(0, Math.min(100, valor ?? 0))}%`, height: 8, backgroundColor: color }} />
  </View>;
}

export default function Calidad() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [p, setP] = useState<Panel | null>(null);
  const [ver, setVer] = useState<SeveridadCalidad | 'todas'>('todas');
  const [formula, setFormula] = useState(false);
  const [umb, setUmb] = useState<Record<string, string> | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargar = useCallback(async () => {
    try { setP(await api.get<Panel>(`/fincas/${id}/calidad`)); } catch (e) { fallo(e); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  if (!me) return null;
  if (!p) return <Pantalla titulo="Calidad de datos">{msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}</Pantalla>;
  const ind = p.indicador;

  const generar = async (formato: FormatoInforme) => {
    setOcupado(true); setMsg(null);
    try {
      const r = await api.post<{ id: string; nombreArchivo: string }>('/informes', { tipo: 'calidad_datos', fincas: [id], formato });
      const a = await api.get<{ nombre: string; tipoMime: string; base64: string }>(`/informes/${r.id}/archivo`);
      descargar(a.nombre, a.tipoMime, a.base64);
      await cargar();
      setMsg({ tipo: 'exito', t: `Informe generado: ${r.nombreArchivo}.` });
    } catch (e) { fallo(e); }
    setOcupado(false);
  };
  const guardarUmbrales = async () => {
    if (!umb) return;
    const cuerpo = Object.fromEntries(CAMPOS.map(({ k }) => [k, Number(String(umb[k]).replace(',', '.'))]));
    try {
      await api.put(`/fincas/${id}/calidad/umbrales`, cuerpo);
      setUmb(null); await cargar();
      setMsg({ tipo: 'exito', t: 'Umbrales guardados. El cambio queda en la auditoría.' });
    } catch (e) { fallo(e); }
  };
  const lista = p.hallazgos.filter((h) => ver === 'todas' || h.severidad === ver);

  return (
    <Pantalla titulo="Calidad de datos">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto suave>Indicador de calidad</Texto>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Texto negrita>{coma(ind.puntaje)} / 100</Texto>
              <Texto negrita>{NOMBRE_NIVEL[ind.nivel]}</Texto>
            </View>
            <Barra valor={ind.puntaje} color={COLOR_NIVEL[ind.nivel]!} />
            {ind.limitadoPorCriticos && <Mensaje tipo="error">{`Limitado a 59 por ${ind.conteos.critica} ${ind.conteos.critica === 1 ? 'error crítico abierto' : 'errores críticos abiertos'}.`}</Mensaje>}
            {ind.dimensiones.map((d) => (
              <View key={d.dimension} style={{ gap: 2, marginTop: 6 }}>
                <Texto>{NOMBRE_DIMENSION[d.dimension]}: {coma(d.puntaje)} · {d.afectados} de {d.evaluados} registros con hallazgos</Texto>
                <Barra valor={d.puntaje} color="#2e7d32" />
              </View>
            ))}
            <Boton texto={formula ? 'Ocultar cálculo' : '¿Cómo se calcula?'} variante="secundario" onPress={() => setFormula(!formula)} />
            {formula && <Texto suave>{ind.formula}</Texto>}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Generar informe</Texto>
            <Texto suave>El informe no se genera solo: se crea cuando usted lo pide y queda en el historial de informes.</Texto>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Boton texto="Excel" onPress={() => generar('xlsx')} cargando={ocupado} />
              <Boton texto="PDF" variante="secundario" onPress={() => generar('pdf')} />
              <Boton texto="CSV" variante="secundario" onPress={() => generar('csv')} />
            </View>
            {p.informes.map((i) => <Texto key={i.id} suave>{fechaHora(i.generadoEn)} · {i.usuario} · {i.formato.toUpperCase()} · versión {i.version}</Texto>)}
            {p.avisos.length > 0 && <Texto suave>Último aviso de informe disponible: {fechaHora(p.avisos[0]!.creadoEn)} ({p.avisos[0]!.destinatarios} personas). Se avisa cada 14 días.</Texto>}
          </Tarjeta>
          {p.evolucion.length > 0 && <Tarjeta>
            <Texto negrita>Evolución</Texto>
            {p.evolucion.slice(-10).map((e) => (
              <View key={e.dia} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Texto suave>{fechaDDMMAAAA(e.dia)}</Texto>
                <Barra valor={e.puntaje} color="#2e7d32" />
                <Texto suave>{coma(e.puntaje)} · {e.conteos.critica} críticos</Texto>
              </View>
            ))}
          </Tarjeta>}
          <Tarjeta>
            <Texto negrita>Umbrales de la finca</Texto>
            <Texto suave>Un dato fuera de estos límites se marca como advertencia para revisarlo; un dato inusual no es automáticamente un error.</Texto>
            {!umb ? <>
              <Texto>Peso: {coma(p.umbrales.pesoMinKg)} a {coma(p.umbrales.pesoMaxKg)} kg · GDP: {coma(p.umbrales.gdpMinKgDia)} a {coma(p.umbrales.gdpMaxKgDia)} kg/día · Edad máxima: {p.umbrales.edadMaxAnios} años</Texto>
              {p.puedeConfigurar && <Boton texto="Cambiar umbrales" variante="secundario" onPress={() => setUmb(Object.fromEntries(CAMPOS.map(({ k }) => [k, String(p.umbrales[k]).replace('.', ',')])))} />}
            </> : <>
              {CAMPOS.map(({ k, t }) => <Campo key={k} etiqueta={t} value={umb[k]} onChangeText={(v) => setUmb({ ...umb, [k]: v })} keyboardType="numeric" />)}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Boton texto="Guardar umbrales" onPress={guardarUmbrales} />
                <Boton texto="Cancelar" variante="secundario" onPress={() => setUmb(null)} />
              </View>
            </>}
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%' }}>
          <Tarjeta>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Boton texto={`Todos (${p.hallazgos.length})`} variante={ver === 'todas' ? 'primario' : 'secundario'} onPress={() => setVer('todas')} />
              {(['critica', 'advertencia', 'incompleto'] as const).map((s) => (
                <Boton key={s} texto={`${PLURAL_SEV[s]} (${ind.conteos[s]})`}
                  variante={ver === s ? 'primario' : 'secundario'} onPress={() => setVer(s)} />
              ))}
            </View>
            {lista.length === 0 && <Texto suave>{p.hallazgos.length === 0 ? 'No se encontraron problemas en los datos de la finca.' : 'No hay hallazgos de este tipo.'}</Texto>}
            {lista.slice(0, 200).map((h) => (
              <View key={`${h.tipo}:${h.entidadId}`} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, gap: 2, borderLeftWidth: 4, borderLeftColor: COLOR_SEV[h.severidad], paddingLeft: 8 }}>
                <Texto negrita>{h.titulo}</Texto>
                <Texto suave>{NOMBRE_SEVERIDAD[h.severidad]} · {NOMBRE_DIMENSION[h.dimension]} · {h.nombre}</Texto>
                <Texto suave>{h.detalle}</Texto>
                <Texto suave>Cómo corregir: {h.comoCorregir}</Texto>
                {h.ruta && <Link href={h.ruta as never}><Texto negrita>Ir a corregir →</Texto></Link>}
              </View>
            ))}
            {lista.length > 200 && <Texto suave>Se muestran 200 de {lista.length}. El informe los incluye todos.</Texto>}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
