/** Tareas (§16): las propias (o todas, para quien las gestiona) en las fincas autorizadas; iniciar, resolver con nota y descartar. */
import { useCallback, useEffect, useState } from 'react';
import { Link, router, useFocusEffect } from 'expo-router';
import { View } from 'react-native';
import { NOMBRE_CATEGORIA_ALERTA, NOMBRE_PRIORIDAD, fechaDDMMAAAA, uuidv7, type CategoriaAlerta, type Prioridad } from '@ganadera/domain';
import { api } from '../src/lib/api';
import { puede, useSesion } from '../src/lib/sesion';
import { hoyLocal } from '../src/AlimentacionAnimal';
import { fechaIso } from '../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../src/ui';
import { enviarOGuardar, MENSAJE_GUARDADO } from '../src/lib/cola';

interface Tarea {
  id: string; fincaId: string; titulo: string; descripcion: string | null; categoria: CategoriaAlerta; prioridad: Prioridad; responsable: string; fechaLimite: string; vencida: boolean;
  alertaId: string | null; animalId: string | null; estado: string; creadaPor: string; cerradaPor: string | null; notaCierre: string | null; puedeCambiar: boolean; puedeDescartar: boolean;
}
interface Persona { id: string; nombre: string }
const ESTADO: Record<string, string> = { pendiente: 'Pendiente', en_proceso: 'En proceso', resuelta: 'Resuelta', descartada: 'Descartada' };

export default function Tareas() {
  const { me, cargando } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<(Tarea & { finca: string })[]>([]);
  const [ver, setVer] = useState<'abiertas' | 'cerradas'>('abiertas');
  const [cierre, setCierre] = useState<{ id: string; estado: 'resuelta' | 'descartada'; nota: string } | null>(null);
  const [nueva, setNueva] = useState<{ fincaId: string | null; titulo: string; responsable: string | null; fecha: string; prioridad: Prioridad }>({ fincaId: null, titulo: '', responsable: null, fecha: '', prioridad: 'importante' });
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  useEffect(() => { if (!cargando && !me) router.replace('/ingresar'); }, [me, cargando]);
  const fincas = me?.fincas.filter((f) => !f.archivada && puede(me, f.id, 'alertas_tareas:leer')) ?? [];
  const gestionables = fincas.filter((f) => me && puede(me, f.id, 'alertas_tareas:editar'));

  const cargar = useCallback(async () => {
    if (!me) return;
    try {
      const todas = await Promise.all(fincas.map(async (f) => (await api.get<Tarea[]>(`/fincas/${f.id}/tareas?estado=${ver}`)).map((t) => ({ ...t, finca: f.nombre }))));
      setLista(todas.flat().sort((a, b) => a.fechaLimite.localeCompare(b.fechaLimite)));
    } catch (e) { fallo(e); }
  }, [me?.usuario.id, ver]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  useEffect(() => { if (nueva.fincaId) api.get<Persona[]>(`/fincas/${nueva.fincaId}/tareas/responsables`).then(setPersonas).catch(fallo); }, [nueva.fincaId]);
  if (!me) return null;
  const hoy = hoyLocal();
  const cambiar = async (t: Tarea, estado: string, nota?: string) => {
    try {
      const env = await enviarOGuardar(api, me.usuario.id, t.fincaId, `/tareas/${t.id}/estado`, { estado, nota: nota ?? null }, `Tarea «${t.titulo}»: ${ESTADO[estado]!.toLowerCase()}`);
      setCierre(null);
      if (!env.enviado) return setMsg({ tipo: 'aviso', t: `Tarea «${t.titulo}»: ${ESTADO[estado]!.toLowerCase()}. ${MENSAJE_GUARDADO}` });
      setMsg({ tipo: 'exito', t: `Tarea: ${ESTADO[estado]!.toLowerCase()}.` }); await cargar();
    } catch (e) { fallo(e); }
  };

  const grupo = (titulo: string, ts: typeof lista) => ts.length > 0 && <>
    <Texto negrita>{titulo} ({ts.length})</Texto>
    {ts.map((t) => (
      <View key={t.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, gap: 2 }}>
        <Texto negrita>{t.titulo}</Texto>
        <Texto suave>{t.finca} · vence {fechaDDMMAAAA(t.fechaLimite)}{t.vencida ? ' (vencida)' : ''} · {NOMBRE_PRIORIDAD[t.prioridad]} · {NOMBRE_CATEGORIA_ALERTA[t.categoria] ?? t.categoria} · {ESTADO[t.estado]} · responsable {t.responsable}</Texto>
        {t.descripcion && <Texto suave>{t.descripcion}</Texto>}
        {t.notaCierre && <Texto suave>Cierre ({t.cerradaPor}): {t.notaCierre}</Texto>}
        {t.animalId && <Link href={`/animales/${t.animalId}`}><Texto negrita>Ver animal →</Texto></Link>}
        {t.alertaId && <Link href={`/fincas/${t.fincaId}/alertas`}><Texto suave>Viene de una alerta →</Texto></Link>}
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {t.puedeCambiar && t.estado === 'pendiente' && <Boton texto="Iniciar" variante="secundario" onPress={() => cambiar(t, 'en_proceso')} />}
          {t.puedeCambiar && <Boton texto="Marcar resuelta" variante="secundario" onPress={() => setCierre({ id: t.id, estado: 'resuelta', nota: '' })} />}
          {t.puedeDescartar && <Boton texto="Descartar" variante="secundario" onPress={() => setCierre({ id: t.id, estado: 'descartada', nota: '' })} />}
        </View>
        {cierre?.id === t.id && <>
          <Campo etiqueta="Nota de cierre" value={cierre.nota} onChangeText={(v) => setCierre({ ...cierre, nota: v })} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Boton texto="Confirmar" onPress={() => cambiar(t, cierre.estado, cierre.nota.trim())} />
            <Boton texto="Cancelar" variante="secundario" onPress={() => setCierre(null)} />
          </View>
        </>}
      </View>
    ))}
  </>;

  return (
    <Pantalla titulo="Tareas">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Opciones opciones={[{ valor: 'abiertas', texto: 'Abiertas' }, { valor: 'cerradas', texto: 'Cerradas' }]} valor={ver} onCambio={setVer} />
            {lista.length === 0 && <Texto suave>{ver === 'abiertas' ? 'No tiene tareas abiertas.' : 'No hay tareas cerradas.'}</Texto>}
            {ver === 'abiertas' ? <>
              {grupo('Vencidas', lista.filter((t) => t.fechaLimite < hoy))}
              {grupo('Para hoy', lista.filter((t) => t.fechaLimite === hoy))}
              {grupo('Próximas', lista.filter((t) => t.fechaLimite > hoy))}
            </> : grupo('Cerradas', lista)}
          </Tarjeta>
        </View>
        {gestionables.length > 0 && <View style={{ flex: ancho ? 1 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Nueva tarea</Texto>
            <Opciones etiqueta="Finca" opciones={gestionables.map((f) => ({ valor: f.id, texto: f.nombre }))} valor={nueva.fincaId} onCambio={(v) => setNueva({ ...nueva, fincaId: v, responsable: null })} />
            <Campo etiqueta="Tarea" value={nueva.titulo} onChangeText={(v) => setNueva({ ...nueva, titulo: v })} placeholder="Ej.: Pesar el lote de ceba" />
            {nueva.fincaId && <Opciones etiqueta="Responsable" opciones={personas.map((p) => ({ valor: p.id, texto: p.nombre }))} valor={nueva.responsable} onCambio={(v) => setNueva({ ...nueva, responsable: v })} />}
            <Opciones etiqueta="Prioridad" opciones={(['critica', 'importante', 'informativa'] as const).map((p) => ({ valor: p, texto: NOMBRE_PRIORIDAD[p] }))} valor={nueva.prioridad} onCambio={(v) => setNueva({ ...nueva, prioridad: v })} />
            <Campo etiqueta="Fecha límite (DD/MM/AAAA, vacío = hoy)" value={nueva.fecha} onChangeText={(v) => setNueva({ ...nueva, fecha: v })} />
            <Boton texto="Asignar tarea" onPress={async () => {
              const f = fechaIso(nueva.fecha);
              if (!nueva.fincaId || !nueva.responsable) return setMsg({ tipo: 'error', t: 'Elija la finca y el responsable.' });
              if (f === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha límite: use DD/MM/AAAA.' });
              try {
                await api.post(`/fincas/${nueva.fincaId}/tareas`, { operationId: uuidv7(), titulo: nueva.titulo.trim(), responsableId: nueva.responsable, fechaLimite: f ?? hoyLocal(), prioridad: nueva.prioridad });
                setNueva({ ...nueva, titulo: '', fecha: '' }); setMsg({ tipo: 'exito', t: 'Tarea asignada.' }); await cargar();
              } catch (e) { fallo(e); }
            }} />
          </Tarjeta>
        </View>}
      </View>
    </Pantalla>
  );
}
