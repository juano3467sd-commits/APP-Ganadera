/** Conflictos de sincronización por revisar (§19.1): qué vio el dispositivo, qué hay hoy y qué se propuso; aplicar o descartar con motivo. */
import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { api } from '../../../src/lib/api';
import { useSesion } from '../../../src/lib/sesion';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto } from '../../../src/ui';

interface Revision {
  operationId: string; tipo: string; autor: string; ocurridoEn: string; registradoEn: string; recibidoEn: string; animalId: string; ide: string | null;
  motivo: string | null; mensaje: string | null; campos: { campo: string; nombre: string; base: unknown; actual: unknown; propuesto: unknown }[];
  puedeAplicar: boolean; puedeDescartar: boolean; resolucion: { decision: string; motivo: string; por: string; en: string } | null;
}
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const valor = (v: unknown) => (v === null || v === undefined || v === '' ? '(vacío)' : v === true ? 'Sí' : v === false ? 'No' : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v).split('-').reverse().join('/') : String(v));
const TIPO: Record<string, string> = { 'animal.editar': 'Datos del animal', 'animal.identidad': 'Identidad del animal' };

export default function Conflictos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const [ver, setVer] = useState<'pendientes' | 'resueltas'>('pendientes');
  const [lista, setLista] = useState<Revision[]>([]);
  const [decidiendo, setDecidiendo] = useState<{ id: string; decision: 'aplicar' | 'descartar'; motivo: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setLista(await api.get<Revision[]>(`/fincas/${id}/sync/revisiones?estado=${ver}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id, ver]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  if (!me) return null;

  const resolver = async () => {
    if (!decidiendo) return;
    try {
      await api.post(`/sync/revisiones/${decidiendo.id}/resolver`, { decision: decidiendo.decision, motivo: decidiendo.motivo.trim() });
      setMsg({ tipo: 'exito', t: decidiendo.decision === 'aplicar' ? 'Cambio aplicado. Queda en la auditoría con quien lo pidió y quien lo aprobó.' : 'Cambio descartado. Queda en la auditoría.' });
      setDecidiendo(null); await cargar();
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  };

  return (
    <Pantalla titulo="Conflictos de sincronización">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Tarjeta>
        <Texto suave>Cuando dos personas cambian lo mismo sin conexión, la aplicación no elige por usted: el cambio que llegó después espera aquí.</Texto>
        <Opciones opciones={[{ valor: 'pendientes', texto: 'Por revisar' }, { valor: 'resueltas', texto: 'Resueltos' }]} valor={ver} onCambio={setVer} />
        {lista.length === 0 && <Texto suave>{ver === 'pendientes' ? 'No hay conflictos por revisar.' : 'No hay conflictos resueltos.'}</Texto>}
      </Tarjeta>
      {lista.map((r) => (
        <Tarjeta key={r.operationId}>
          <Texto negrita>{TIPO[r.tipo] ?? r.tipo}: animal {r.ide ?? 'sin IDE'}</Texto>
          <Texto suave>Pedido por {r.autor} · hecho el {fechaHora(r.ocurridoEn)} sin conexión · llegó el {fechaHora(r.recibidoEn)}</Texto>
          {r.motivo && <Texto suave>Motivo: {r.motivo}</Texto>}
          {r.campos.map((c) => (
            <View key={c.campo} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 4 }}>
              <Texto negrita>{c.nombre}</Texto>
              <Texto suave>Cuando lo cambió veía: {valor(c.base)}</Texto>
              <Texto>{ver === 'pendientes' ? 'Hoy' : 'En ese momento'}: {valor(c.actual)}</Texto>
              <Texto>Propone: {valor(c.propuesto)}</Texto>
            </View>
          ))}
          <Link href={`/animales/${r.animalId}`}><Texto negrita>Ver ficha →</Texto></Link>
          {r.resolucion && <Texto suave>{r.resolucion.decision === 'aplicar' ? 'Aplicado' : 'Descartado'} por {r.resolucion.por} el {fechaHora(r.resolucion.en)}: {r.resolucion.motivo}</Texto>}
          {(r.puedeAplicar || r.puedeDescartar) && decidiendo?.id !== r.operationId && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {r.puedeAplicar && <Boton texto="Aplicar el cambio" onPress={() => setDecidiendo({ id: r.operationId, decision: 'aplicar', motivo: '' })} />}
            {r.puedeDescartar && <Boton texto="Descartar" variante="secundario" onPress={() => setDecidiendo({ id: r.operationId, decision: 'descartar', motivo: '' })} />}
          </View>}
          {decidiendo?.id === r.operationId && <>
            <Campo etiqueta={decidiendo.decision === 'aplicar' ? 'Motivo para aplicarlo' : 'Motivo para descartarlo'} value={decidiendo.motivo} onChangeText={(v) => setDecidiendo({ ...decidiendo, motivo: v })} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Boton texto="Confirmar" onPress={resolver} />
              <Boton texto="Cancelar" variante="secundario" onPress={() => setDecidiendo(null)} />
            </View>
          </>}
        </Tarjeta>
      ))}
    </Pantalla>
  );
}
