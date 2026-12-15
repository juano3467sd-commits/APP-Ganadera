/** Tablero gerencial (§6): fincas autorizadas consolidadas, período frente al anterior, vista personal y navegación al detalle. */
import { useCallback, useEffect, useState } from 'react';
import { Link, router, useFocusEffect } from 'expo-router';
import { Pressable, View } from 'react-native';
import {
  NOMBRE_PERIODO_TABLERO, PERIODOS_TABLERO, fechaDDMMAAAA, formatoMoneda, formatoNumero, rangoPeriodo,
  type PeriodoTablero, type SeccionTablero,
} from '@ganadera/domain';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { hoyLocal } from '../src/AlimentacionAnimal';
import { fechaIso } from '../src/sanidad-ui';
import { Boton, Campo, Casilla, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../src/ui';

interface Ind {
  clave: string; seccion: SeccionTablero; titulo: string; unidad: string; tipo: 'periodo' | 'actual'; valor: number | null; n: number; fincas: number;
  limitacion: string | null; formula: string | null; ruta: string | null; anterior: number | null; variacion: number | null;
}
interface Tablero { desde: string; hasta: string; anterior: { desde: string; hasta: string } | null; fincas: { id: string; nombre: string }[]; secciones: { seccion: SeccionTablero; nombre: string; fincas: number; indicadores: Ind[] }[] }
interface Filtro { nombre: string; fincas: string[]; periodo: PeriodoTablero }
interface Prefs { secciones?: SeccionTablero[]; ocultos?: string[]; filtros?: Filtro[]; filtroPredeterminado?: string | null }

/** Valor con su unidad; COP viene en centavos. */
function valorIndicador(v: number | null, unidad: string): string {
  if (v === null) return 'Sin datos suficientes';
  if (unidad === 'COP') return formatoMoneda(v);
  if (unidad === '%') return `${formatoNumero(v, 1)} %`;
  if (unidad === 'kg/día') return `${formatoNumero(v, 3)} kg/día`;
  return `${formatoNumero(v, Number.isInteger(v) ? 0 : 1)} ${unidad}`;
}

export default function TableroPantalla() {
  const { me, cargando } = useSesion();
  const ancho = useEsAncho();
  const [t, setT] = useState<Tablero | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({});
  const [sel, setSel] = useState<string[]>([]);
  const [periodo, setPeriodo] = useState<PeriodoTablero | 'otro'>('mes_actual');
  const [rango, setRango] = useState({ desde: '', hasta: '' });
  const [editar, setEditar] = useState(false);
  const [nombreFiltro, setNombreFiltro] = useState('');
  const [formula, setFormula] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [listo, setListo] = useState(false);
  const [verFiltros, setVerFiltros] = useState(false);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  useEffect(() => { if (!cargando && !me) router.replace('/ingresar'); }, [me, cargando]);
  // Preferencias primero: el filtro predeterminado define la primera carga.
  useEffect(() => {
    if (!me) return;
    api.get<Prefs>('/tablero/preferencias').then((p) => {
      setPrefs(p);
      const f = p.filtros?.find((x) => x.nombre === p.filtroPredeterminado);
      if (f) { setSel(f.fincas); setPeriodo(f.periodo); }
      setListo(true);
    }).catch((e) => { fallo(e); setListo(true); });
  }, [me?.usuario.id]);

  const cargar = useCallback(async () => {
    let r: { desde: string; hasta: string };
    if (periodo === 'otro') {
      const d = fechaIso(rango.desde), h = fechaIso(rango.hasta);
      if (!d || !h || d === 'invalida' || h === 'invalida') return setMsg({ tipo: 'error', t: 'Período: indique desde y hasta (DD/MM/AAAA).' });
      r = { desde: d, hasta: h };
    } else r = rangoPeriodo(periodo, hoyLocal());
    try {
      setT(await api.get<Tablero>(`/tablero?desde=${r.desde}&hasta=${r.hasta}${sel.length ? `&fincas=${sel.join(',')}` : ''}`));
      setMsg(null);
    } catch (e) { fallo(e); }
  }, [periodo, rango, sel]);
  useFocusEffect(useCallback(() => { if (listo) cargar(); }, [listo, cargar]));

  if (!me) return null;
  const fincas = me.fincas.filter((f) => !f.archivada);
  const orden = prefs.secciones;
  const secciones = t ? [...t.secciones].filter((s) => !orden || orden.includes(s.seccion)).sort((a, b) => (orden ? orden.indexOf(a.seccion) - orden.indexOf(b.seccion) : 0)) : [];
  const ocultas = t ? t.secciones.filter((s) => orden && !orden.includes(s.seccion)) : [];
  const guardar = async (p: Prefs, aviso: string) => {
    try { setPrefs(await api.put<Prefs>('/tablero/preferencias', p)); setMsg({ tipo: 'exito', t: aviso }); } catch (e) { fallo(e); }
  };
  const ordenActual = () => orden ?? t?.secciones.map((s) => s.seccion) ?? [];
  const mover = (s: SeccionTablero, d: -1 | 1) => {
    const o = [...ordenActual()]; const i = o.indexOf(s); const j = i + d;
    if (i < 0 || j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j]!, o[i]!]; setPrefs({ ...prefs, secciones: o });
  };

  const filtros = (
    <Tarjeta>
      <Texto negrita>Fincas</Texto>
      <Texto suave>Sin marcar ninguna se consolidan todas sus fincas. El tablero no compara fincas entre sí: compara el período con el anterior.</Texto>
      {fincas.map((f) => <Casilla key={f.id} marcada={sel.includes(f.id)} onCambio={(v) => setSel(v ? [...sel, f.id] : sel.filter((x) => x !== f.id))}><Texto>{f.nombre}</Texto></Casilla>)}
      <Opciones etiqueta="Período" opciones={[...PERIODOS_TABLERO.map((p) => ({ valor: p, texto: NOMBRE_PERIODO_TABLERO[p] })), { valor: 'otro' as const, texto: 'Otro' }]} valor={periodo} onCambio={setPeriodo} />
      {periodo === 'otro' && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Desde (DD/MM/AAAA)" value={rango.desde} onChangeText={(v) => setRango({ ...rango, desde: v })} /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Hasta (DD/MM/AAAA)" value={rango.hasta} onChangeText={(v) => setRango({ ...rango, hasta: v })} /></View>
      </View>}
      <Boton texto="Actualizar" onPress={cargar} />
      {(prefs.filtros?.length ?? 0) > 0 && <>
        <Texto negrita>Filtros guardados</Texto>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {prefs.filtros!.map((f) => <Pressable key={f.nombre} accessibilityRole="button" onPress={() => { setSel(f.fincas); setPeriodo(f.periodo); }}><Etiqueta>{f.nombre}{prefs.filtroPredeterminado === f.nombre ? ' ★' : ''}</Etiqueta></Pressable>)}
        </View>
      </>}
      {periodo !== 'otro' && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1, minWidth: 160 }}><Campo etiqueta="Nombre del filtro" value={nombreFiltro} onChangeText={setNombreFiltro} placeholder="Ej.: Fincas de ceba" /></View>
        <Boton texto="Guardar filtro" variante="secundario" onPress={() => {
          const n = nombreFiltro.trim();
          if (!n) return setMsg({ tipo: 'error', t: 'Póngale un nombre al filtro.' });
          const otros = (prefs.filtros ?? []).filter((x) => x.nombre !== n);
          guardar({ ...prefs, filtros: [...otros, { nombre: n, fincas: sel, periodo: periodo as PeriodoTablero }], filtroPredeterminado: n }, `Filtro "${n}" guardado; se usará al abrir el tablero.`);
          setNombreFiltro('');
        }} />
      </View>}
    </Tarjeta>
  );

  const tarjeta = (i: Ind) => (
    <View key={i.clave} style={{ width: ancho ? '32%' : '48%', flexGrow: ancho ? 0 : 1, borderWidth: 1, borderColor: '#e5e5e5', borderRadius: 8, padding: 10, gap: 2 }}>
      <Texto suave>{i.titulo}</Texto>
      <Texto negrita>{valorIndicador(i.valor, i.unidad)}</Texto>
      {i.tipo === 'periodo' && t?.anterior && <Texto suave>
        Período anterior: {i.anterior === null ? 'sin dato' : valorIndicador(i.anterior, i.unidad)}{i.variacion !== null ? ` (${i.variacion > 0 ? '+' : ''}${formatoNumero(i.variacion, 1)}${i.unidad === '%' ? ' puntos' : ' %'})` : ''}
      </Texto>}
      {i.tipo === 'actual' && <Texto suave>Hoy</Texto>}
      {i.limitacion && <Texto suave>ⓘ {i.limitacion}</Texto>}
      {i.formula && (formula === i.clave ? <Texto suave>{i.formula}{i.n ? ` (n = ${i.n})` : ''}</Texto>
        : <Pressable accessibilityRole="button" onPress={() => setFormula(i.clave)}><Texto suave>¿Cómo se calcula?</Texto></Pressable>)}
      {(i.ruta || i.seccion === 'tareas') && <Link href={(i.ruta ?? '/tareas') as never}><Texto negrita>Ver detalle →</Texto></Link>}
      {editar && <Pressable accessibilityRole="button" onPress={() => setPrefs({ ...prefs, ocultos: [...(prefs.ocultos ?? []), i.clave] })}><Texto suave>Ocultar este indicador</Texto></Pressable>}
    </View>
  );

  return (
    <Pantalla titulo="Tablero" acciones={<Pressable accessibilityRole="button" onPress={() => setEditar(!editar)}><Etiqueta>{editar ? 'Terminar' : 'Personalizar'}</Etiqueta></Pressable>}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ width: ancho ? 320 : '100%', gap: 12 }}>
          {ancho || verFiltros ? filtros : null}
          {!ancho && <Boton texto={verFiltros ? 'Ocultar fincas y período' : 'Cambiar fincas y período'} variante="secundario" onPress={() => setVerFiltros(!verFiltros)} />}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {t && <Texto suave>{t.fincas.length === 1 ? t.fincas[0]!.nombre : `${t.fincas.length} fincas consolidadas`} · del {fechaDDMMAAAA(t.desde)} al {fechaDDMMAAAA(t.hasta)}{t.anterior ? ` · comparado con ${fechaDDMMAAAA(t.anterior.desde)} – ${fechaDDMMAAAA(t.anterior.hasta)}` : ''}</Texto>}
          {t && t.fincas.length > 1 && <Texto suave>Para ver el detalle de un indicador elija una sola finca.</Texto>}
          {t && secciones.length === 0 && <Tarjeta><Texto>No hay indicadores para su perfil en estas fincas.</Texto></Tarjeta>}
          {secciones.map((s) => {
            const inds = s.indicadores.filter((i) => !prefs.ocultos?.includes(i.clave));
            return (
              <Tarjeta key={s.seccion}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <Texto negrita>{s.nombre}{t && s.fincas < t.fincas.length ? ` (${s.fincas} de ${t.fincas.length} fincas)` : ''}</Texto>
                  {editar && <View style={{ flexDirection: 'row', gap: 6 }}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Subir ${s.nombre}`} onPress={() => mover(s.seccion, -1)}><Etiqueta>↑</Etiqueta></Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Bajar ${s.nombre}`} onPress={() => mover(s.seccion, 1)}><Etiqueta>↓</Etiqueta></Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${s.nombre}`} onPress={() => setPrefs({ ...prefs, secciones: ordenActual().filter((x) => x !== s.seccion) })}><Etiqueta>Quitar</Etiqueta></Pressable>
                  </View>}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{inds.map(tarjeta)}</View>
              </Tarjeta>
            );
          })}
          {editar && <Tarjeta>
            <Texto negrita>Personalizar su vista</Texto>
            <Texto suave>Solo cambia su tablero, no el de otras personas.</Texto>
            {ocultas.map((s) => <Boton key={s.seccion} texto={`Mostrar ${s.nombre}`} variante="secundario" onPress={() => setPrefs({ ...prefs, secciones: [...ordenActual(), s.seccion] })} />)}
            {(prefs.ocultos?.length ?? 0) > 0 && <Boton texto={`Mostrar los ${prefs.ocultos!.length} indicadores ocultos`} variante="secundario" onPress={() => setPrefs({ ...prefs, ocultos: [] })} />}
            <Boton texto="Guardar mi vista" onPress={() => { guardar(prefs, 'Vista guardada.'); setEditar(false); }} />
          </Tarjeta>}
        </View>
      </View>
    </Pantalla>
  );
}
