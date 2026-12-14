/** Alertas de la finca (§16): por prioridad y categoría; ver no autoriza a atender; una alerta puede generar una tarea; configuración por finca. */
import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { CATEGORIAS_ALERTA, NOMBRE_CATEGORIA_ALERTA, NOMBRE_PRIORIDAD, fechaHoraLocal, uuidv7, type CategoriaAlerta, type Prioridad } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { hoyLocal } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Alerta {
  id: string; tipo: string; categoria: CategoriaAlerta; prioridad: Prioridad; titulo: string; detalle: string | null; ruta: string | null; destinatario: string | null; estado: string;
  creadaEn: string; vistaPor: string | null; atendidaPor: string | null; cerradaPor: string | null; cerradaEn: string | null; cierreMotivo: string | null; cierreAutomatico: boolean;
  puedeGestionar: boolean; tareaAbierta: string | null;
}
interface Config { tipo: string; nombre: string; categoria: string; prioridad: Prioridad; obligatoria: boolean; activa: boolean; anticipacionDias: number | null; anticipacionTexto: string | null }
interface Persona { id: string; nombre: string; roles: string[] }
const ESTADO: Record<string, string> = { pendiente: 'Pendiente', vista: 'Vista', en_proceso: 'En proceso', resuelta: 'Resuelta', descartada: 'Descartada' };
const COLOR: Record<Prioridad, string> = { critica: '#b3261e', importante: '#9a6700', informativa: '#3b6e9c' };

export default function Alertas() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Alerta[]>([]);
  const [ver, setVer] = useState<'abiertas' | 'cerradas'>('abiertas');
  const [cat, setCat] = useState<CategoriaAlerta | 'todas'>('todas');
  const [accion, setAccion] = useState<{ id: string; tipo: 'resuelta' | 'descartada' | 'tarea'; motivo: string; titulo: string; responsable: string | null; fecha: string } | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [cfg, setCfg] = useState<Config[] | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const gestor = !!me && puede(me, id, 'alertas_tareas:editar') && !finca?.archivada;
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargar = useCallback(async () => {
    try { setLista(await api.get<Alerta[]>(`/fincas/${id}/alertas?estado=${ver}`)); } catch (e) { fallo(e); }
    if (gestor) api.get<Persona[]>(`/fincas/${id}/tareas/responsables`).then(setPersonas).catch(() => undefined);
  }, [id, ver, gestor]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'alertas_tareas:leer')) return <Pantalla titulo="Alertas"><Mensaje tipo="error">Su rol no permite ver alertas en esta finca.</Mensaje></Pantalla>;
  const estado = async (a: Alerta, estado: string, motivo?: string) => {
    try { await api.post(`/alertas/${a.id}/estado`, { estado, motivo: motivo ?? null }); setAccion(null); setMsg({ tipo: 'exito', t: `Alerta: ${ESTADO[estado]!.toLowerCase()}.` }); await cargar(); } catch (e) { fallo(e); }
  };
  const visibles = lista.filter((a) => cat === 'todas' || a.categoria === cat);
  const presentes = CATEGORIAS_ALERTA.filter((c) => lista.some((a) => a.categoria === c));

  const fila = (a: Alerta) => (
    <View key={a.id} style={{ borderLeftWidth: 4, borderLeftColor: COLOR[a.prioridad], paddingLeft: 10, paddingVertical: 6, gap: 2, borderTopWidth: 1, borderTopColor: '#eee' }}>
      <Texto negrita>{a.titulo}</Texto>
      <Texto suave>{NOMBRE_PRIORIDAD[a.prioridad]} · {NOMBRE_CATEGORIA_ALERTA[a.categoria]} · {ESTADO[a.estado]} · {fechaHoraLocal(a.creadaEn)}{a.destinatario ? ` · para ${a.destinatario}` : ''}</Texto>
      {a.detalle && <Texto suave>{a.detalle}</Texto>}
      {a.vistaPor && <Texto suave>Vista por {a.vistaPor}{a.atendidaPor ? ` · atendida por ${a.atendidaPor}` : ''}</Texto>}
      {a.cierreMotivo && <Texto suave>{a.cierreAutomatico ? 'Cerrada automáticamente' : `Cerrada por ${a.cerradaPor}`}: {a.cierreMotivo}</Texto>}
      {a.tareaAbierta && <Link href="/tareas"><Texto suave>Tiene una tarea abierta →</Texto></Link>}
      {a.ruta && <Link href={a.ruta as never}><Texto negrita>Ver →</Texto></Link>}
      {ver === 'abiertas' && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {a.estado === 'pendiente' && <Boton texto="Marcar vista" variante="secundario" onPress={() => estado(a, 'vista')} />}
        {a.puedeGestionar && a.estado !== 'en_proceso' && <Boton texto="Atender" variante="secundario" onPress={() => estado(a, 'en_proceso')} />}
        {a.puedeGestionar && <Boton texto="Resolver" variante="secundario" onPress={() => setAccion({ id: a.id, tipo: 'resuelta', motivo: '', titulo: '', responsable: null, fecha: '' })} />}
        {a.puedeGestionar && <Boton texto="Descartar" variante="secundario" onPress={() => setAccion({ id: a.id, tipo: 'descartada', motivo: '', titulo: '', responsable: null, fecha: '' })} />}
        {gestor && !a.tareaAbierta && <Boton texto="Crear tarea" variante="secundario" onPress={() => setAccion({ id: a.id, tipo: 'tarea', motivo: '', titulo: a.titulo, responsable: null, fecha: '' })} />}
      </View>}
      {!a.puedeGestionar && ver === 'abiertas' && <Texto suave>Puede verla; atenderla o cerrarla corresponde a la dirección.</Texto>}
      {accion?.id === a.id && accion.tipo !== 'tarea' && <>
        <Campo etiqueta={accion.tipo === 'resuelta' ? '¿Cómo se resolvió?' : '¿Por qué se descarta?'} value={accion.motivo} onChangeText={(v) => setAccion({ ...accion, motivo: v })} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Boton texto={accion.tipo === 'resuelta' ? 'Confirmar resolución' : 'Confirmar descarte'} onPress={() => estado(a, accion.tipo, accion.motivo.trim())} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setAccion(null)} />
        </View>
      </>}
      {accion?.id === a.id && accion.tipo === 'tarea' && <>
        <Campo etiqueta="Tarea" value={accion.titulo} onChangeText={(v) => setAccion({ ...accion, titulo: v })} />
        <Opciones etiqueta="Responsable" opciones={personas.map((p) => ({ valor: p.id, texto: p.nombre }))} valor={accion.responsable} onCambio={(v) => setAccion({ ...accion, responsable: v })} />
        <Campo etiqueta="Fecha límite (DD/MM/AAAA, vacío = hoy)" value={accion.fecha} onChangeText={(v) => setAccion({ ...accion, fecha: v })} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Boton texto="Asignar tarea" onPress={async () => {
            const f = fechaIso(accion.fecha);
            if (f === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha límite: use DD/MM/AAAA.' });
            if (!accion.responsable) return setMsg({ tipo: 'error', t: 'Elija el responsable.' });
            try {
              await api.post(`/fincas/${id}/tareas`, { operationId: uuidv7(), titulo: accion.titulo.trim(), responsableId: accion.responsable, fechaLimite: f ?? hoyLocal(), alertaId: a.id, prioridad: a.prioridad });
              setAccion(null); setMsg({ tipo: 'exito', t: 'Tarea asignada.' }); await cargar();
            } catch (e) { fallo(e); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setAccion(null)} />
        </View>
      </>}
    </View>
  );

  const configuracion = gestor && (
    <Tarjeta>
      <Texto negrita>Configuración de alertas de la finca</Texto>
      {!cfg && <Boton texto="Configurar alertas" variante="secundario" onPress={() => api.get<Config[]>(`/fincas/${id}/alertas/configuracion`).then(setCfg).catch(fallo)} />}
      {cfg && <Texto suave>Las alertas críticas son obligatorias y no se pueden desactivar. Por ahora se avisan dentro de la aplicación.</Texto>}
      {cfg?.map((c) => (
        <View key={c.tipo} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 4, gap: 4 }}>
          <Texto>{c.nombre} <Texto suave>({NOMBRE_PRIORIDAD[c.prioridad]})</Texto></Texto>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {c.obligatoria ? <Etiqueta>Obligatoria</Etiqueta>
              : <Opciones opciones={[{ valor: 'si', texto: 'Activa' }, { valor: 'no', texto: 'Inactiva' }]} valor={c.activa ? 'si' : 'no'} onCambio={(v) => setCfg(cfg.map((x) => (x.tipo === c.tipo ? { ...x, activa: v === 'si' } : x)))} />}
            {c.anticipacionTexto && <View style={{ width: 150 }}><Campo etiqueta={c.anticipacionTexto} value={String(c.anticipacionDias ?? '')} onChangeText={(v) => setCfg(cfg.map((x) => (x.tipo === c.tipo ? { ...x, anticipacionDias: v.trim() === '' ? null : Number(v) } : x)))} keyboardType="number-pad" /></View>}
            {!c.obligatoria || c.anticipacionTexto ? <Boton texto="Guardar" variante="secundario" onPress={async () => {
              try { await api.put(`/fincas/${id}/alertas/configuracion/${c.tipo}`, { activa: c.activa, anticipacionDias: c.anticipacionTexto ? c.anticipacionDias : null }); setMsg({ tipo: 'exito', t: `"${c.nombre}" guardada.` }); await cargar(); } catch (e) { fallo(e); }
            }} /> : null}
          </View>
        </View>
      ))}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Alertas" acciones={<Link href="/tareas"><Etiqueta>Tareas</Etiqueta></Link>}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Texto suave>Las alertas avisan; ninguna mueve animales ni aprueba operaciones por sí sola.</Texto>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Opciones opciones={[{ valor: 'abiertas', texto: 'Abiertas' }, { valor: 'cerradas', texto: 'Cerradas' }]} valor={ver} onCambio={(v) => { setVer(v); setAccion(null); }} />
            {presentes.length > 1 && <Opciones etiqueta="Categoría" opciones={[{ valor: 'todas' as const, texto: 'Todas' }, ...presentes.map((c) => ({ valor: c, texto: NOMBRE_CATEGORIA_ALERTA[c] }))]} valor={cat} onCambio={setCat} />}
            {visibles.length === 0 && <Texto suave>{ver === 'abiertas' ? 'No hay alertas abiertas.' : 'No hay alertas cerradas.'}</Texto>}
            {visibles.map(fila)}
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{configuracion}</View>
      </View>
    </Pantalla>
  );
}
