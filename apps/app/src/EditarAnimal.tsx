/**
 * Cambios en la ficha del animal que funcionan sin conexión (§19): datos descriptivos, fecha de nacimiento y RFID
 * (identidad, con motivo) y registro de muerte o descarte. Todo va por la cola: el servidor combina, rechaza o deja en
 * revisión si otra persona cambió lo mismo mientras tanto (D-108). Nunca se sobrescribe en silencio.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { api } from './lib/api';
import { encolarCambioAnimal, sincronizar } from './lib/cola';
import { puede, useSesion } from './lib/sesion';
import type { FichaAnimal } from './lib/tipos';
import { hoyLocal } from './AlimentacionAnimal';
import { fechaIso } from './sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Tarjeta, Texto } from './ui';

type Modo = null | 'datos' | 'identidad' | 'estado';

export function EditarAnimal({ animal: a, alCambiar }: { animal: FichaAnimal; alCambiar: () => void }) {
  const { me } = useSesion();
  const [modo, setModo] = useState<Modo>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [castrado, setCastrado] = useState(a.castrado);
  const [estado, setEstado] = useState<'muerto' | 'descartado'>('muerto');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'aviso' | 'exito'; t: string } | null>(null);
  if (!me) return null;
  const editar = puede(me, a.fincaId, 'animales:editar');
  const mortalidad = puede(me, a.fincaId, 'mortalidad:editar');
  if (a.estado !== 'activo' || (!editar && !mortalidad)) return null;
  const v = (k: string) => f[k] ?? '';
  const abrir = (m: Modo) => {
    setMsg(null); setModo(m); setCastrado(a.castrado);
    setF({ idv: a.idv ?? '', nombre: a.nombre ?? '', cruce: a.cruce ?? '', rfid: a.rfid ?? '', fechaNacimiento: a.fechaNacimiento ? a.fechaNacimiento.split('-').reverse().join('/') : '', motivo: '', fecha: '' });
  };

  const enviar = async (tipo: 'animal.editar' | 'animal.identidad' | 'animal.estado', payload: Record<string, unknown>, descripcion: string) => {
    await encolarCambioAnimal(me.usuario.id, a.fincaId, tipo, { animalId: a.id, versionBase: a.version, ...payload }, descripcion);
    const r = await sincronizar(api, me.usuario.id);
    setModo(null);
    setMsg(r.errores ? { tipo: 'aviso', t: 'Cambio guardado en el dispositivo. Se enviará cuando haya conexión.' }
      : r.revision ? { tipo: 'aviso', t: 'Otra persona cambió estos datos mientras tanto. Su cambio quedó en revisión: un responsable decidirá qué valor queda. No se perdió nada.' }
      : r.rechazadas ? { tipo: 'error', t: 'El servidor rechazó el cambio. Revise Sincronización para ver el motivo.' }
      : { tipo: r.advertencias.length ? 'aviso' : 'exito', t: r.advertencias[0] ?? 'Cambio registrado.' });
    alCambiar();
  };

  const guardarDatos = async () => {
    const base = { idv: a.idv, nombre: a.nombre, cruce: a.cruce, castrado: a.castrado };
    const nuevos: Record<string, unknown> = { idv: v('idv').trim() || null, nombre: v('nombre').trim() || null, cruce: v('cruce').trim() || null, ...(a.sexo === 'M' ? { castrado } : {}) };
    const cambios = Object.fromEntries(Object.entries(nuevos).filter(([k, x]) => x !== (base as Record<string, unknown>)[k]));
    if (!Object.keys(cambios).length) return setMsg({ tipo: 'aviso', t: 'No hay cambios.' });
    await enviar('animal.editar', { base, cambios }, `Datos de ${a.ide ?? 'animal'}`);
  };
  const guardarIdentidad = async () => {
    const fn = fechaIso(v('fechaNacimiento'));
    if (fn === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha de nacimiento: use DD/MM/AAAA.' });
    if (v('motivo').trim().length < 3) return setMsg({ tipo: 'error', t: 'Escriba el motivo de la corrección.' });
    const base = { fechaNacimiento: a.fechaNacimiento, rfid: a.rfid };
    const nuevos = { fechaNacimiento: fn, rfid: v('rfid').trim() || null };
    const cambios = Object.fromEntries(Object.entries(nuevos).filter(([k, x]) => x !== (base as Record<string, unknown>)[k]));
    if (!Object.keys(cambios).length) return setMsg({ tipo: 'aviso', t: 'No hay cambios.' });
    await enviar('animal.identidad', { base, cambios, motivo: v('motivo').trim() }, `Identidad de ${a.ide ?? 'animal'}`);
  };
  const guardarEstado = async () => {
    const fecha = fechaIso(v('fecha'));
    if (fecha === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    if (v('motivo').trim().length < 3) return setMsg({ tipo: 'error', t: 'Escriba el motivo.' });
    await enviar('animal.estado', { estado, fecha: fecha ?? hoyLocal(), motivo: v('motivo').trim() }, `${estado === 'muerto' ? 'Muerte' : 'Descarte'} de ${a.ide ?? 'animal'}`);
  };

  return (
    <Tarjeta>
      <Texto negrita>Cambiar la ficha</Texto>
      <Texto suave>Funciona sin conexión. Si otra persona cambió lo mismo mientras tanto, el cambio queda en revisión en lugar de sobrescribir.</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {!modo && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {editar && <Boton texto="Editar datos" variante="secundario" onPress={() => abrir('datos')} />}
        {editar && <Boton texto="Corregir identidad" variante="secundario" onPress={() => abrir('identidad')} />}
        {(mortalidad || editar) && <Boton texto="Registrar muerte o descarte" variante="secundario" onPress={() => abrir('estado')} />}
      </View>}
      {modo === 'datos' && <>
        <Campo etiqueta="IDV (identificación visual)" value={v('idv')} onChangeText={(x) => setF({ ...f, idv: x })} />
        <Campo etiqueta="Nombre" value={v('nombre')} onChangeText={(x) => setF({ ...f, nombre: x })} />
        <Campo etiqueta="Cruce" value={v('cruce')} onChangeText={(x) => setF({ ...f, cruce: x })} />
        {a.sexo === 'M' && <Opciones etiqueta="Castrado" opciones={[{ valor: 'no', texto: 'No' }, { valor: 'si', texto: 'Sí' }]} valor={castrado ? 'si' : 'no'} onCambio={(x) => setCastrado(x === 'si')} />}
        <View style={{ flexDirection: 'row', gap: 8 }}><Boton texto="Guardar datos" onPress={guardarDatos} /><Boton texto="Cancelar" variante="secundario" onPress={() => setModo(null)} /></View>
      </>}
      {modo === 'identidad' && <>
        <Texto suave>Corregir la identidad requiere autorización de propietario o gerente; si usted no la tiene, el servidor la rechazará.</Texto>
        <Campo etiqueta="Fecha de nacimiento (DD/MM/AAAA)" value={v('fechaNacimiento')} onChangeText={(x) => setF({ ...f, fechaNacimiento: x })} />
        <Campo etiqueta="RFID (15 dígitos)" value={v('rfid')} onChangeText={(x) => setF({ ...f, rfid: x })} keyboardType="numeric" />
        <Campo etiqueta="Motivo de la corrección" value={v('motivo')} onChangeText={(x) => setF({ ...f, motivo: x })} />
        <View style={{ flexDirection: 'row', gap: 8 }}><Boton texto="Guardar corrección" onPress={guardarIdentidad} /><Boton texto="Cancelar" variante="secundario" onPress={() => setModo(null)} /></View>
      </>}
      {modo === 'estado' && <>
        <Opciones etiqueta="Estado" opciones={[...(mortalidad ? [{ valor: 'muerto' as const, texto: 'Muerte' }] : []), ...(editar ? [{ valor: 'descartado' as const, texto: 'Descarte' }] : [])]} valor={estado} onCambio={setEstado} />
        <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={v('fecha')} onChangeText={(x) => setF({ ...f, fecha: x })} />
        <Campo etiqueta="Motivo" value={v('motivo')} onChangeText={(x) => setF({ ...f, motivo: x })} />
        <View style={{ flexDirection: 'row', gap: 8 }}><Boton texto="Registrar" variante="peligro" onPress={guardarEstado} /><Boton texto="Cancelar" variante="secundario" onPress={() => setModo(null)} /></View>
      </>}
    </Tarjeta>
  );
}
