/** Alimentación en la ficha del animal (§12): protocolo vigente, historial de protocolos, consumo de 30 días, registro individual y cambio de protocolo. */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoMoneda, formatoNumero } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import { encolarAlimentacion, sincronizar } from './lib/cola';
import type { Alimento, FichaAlimentacion, ProtocoloAlimentario } from './lib/tipos';
import { fechaIso } from './sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Tarjeta, Texto } from './ui';

export const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const numero = (t: string) => (t.trim() ? Number(t.replace(',', '.')) : null);

export function AlimentacionAnimal({ animalId, fincaId, activo, alCambiar }: { animalId: string; fincaId: string; activo: boolean; alCambiar: () => void }) {
  const { me } = useSesion();
  const [ficha, setFicha] = useState<FichaAlimentacion | null>(null);
  const [alimentos, setAlimentos] = useState<Alimento[]>([]);
  const [protocolos, setProtocolos] = useState<ProtocoloAlimentario[]>([]);
  const [modo, setModo] = useState<'ver' | 'consumo' | 'asignar' | 'finalizar'>('ver');
  const [f, setF] = useState({ alimento: null as string | null, cantidad: '', fecha: '', protocolo: null as string | null, motivo: '' });
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setFicha(await api.get<FichaAlimentacion>(`/animales/${animalId}/alimentacion`)); } catch { setFicha(null); }
  }, [animalId]);
  useEffect(() => { cargar(); }, [cargar]);

  if (!me || !puede(me, fincaId, 'alimentacion:leer') || !ficha) return null;
  const registrar = activo && puede(me, fincaId, 'alimentacion:editar');
  const gestionar = activo && puede(me, fincaId, 'protocolos:editar');
  const err = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  const abrir = async (m: typeof modo) => {
    setMsg(null); setModo(m); setF({ alimento: null, cantidad: '', fecha: '', protocolo: null, motivo: '' });
    try {
      if (m === 'consumo') setAlimentos(await api.get<Alimento[]>(`/fincas/${fincaId}/alimentos`));
      if (m === 'asignar') setProtocolos((await api.get<{ protocolos: ProtocoloAlimentario[] }>(`/fincas/${fincaId}/protocolos-alimentarios`)).protocolos);
    } catch (e) { err(e); }
  };

  const guardarConsumo = async () => {
    const dia = fechaIso(f.fecha);
    const cant = numero(f.cantidad);
    const al = alimentos.find((a) => a.id === f.alimento);
    if (dia === 'invalida' || !al || !(cant && cant > 0)) return setMsg({ tipo: 'error', t: 'Elija el alimento, la cantidad y una fecha válida (DD/MM/AAAA).' });
    const ocurrido = dia ? new Date(`${dia}T12:00:00`) : new Date();
    await encolarAlimentacion(me.usuario.id, fincaId, { alcance: 'individual', animalIds: [animalId], alimentoId: al.id, protocoloId: ficha.actual?.protocoloId ?? null, cantidadTotal: cant },
      `${formatoNumero(cant, 2)} ${al.unidad} de ${al.nombre} a un animal`, ocurrido);
    const s = await sincronizar(api, me.usuario.id);
    if (s.errores) setMsg({ tipo: 'aviso', t: 'Guardado en el dispositivo. Se enviará cuando haya conexión.' });
    else if (s.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó el registro. Revise el motivo en Sincronización.' });
    else { setMsg({ tipo: 'exito', t: 'Consumo registrado.' }); await cargar(); }
    setModo('ver');
  };

  return (
    <Tarjeta>
      <Texto negrita>Alimentación</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {modo === 'ver' && <>
        {ficha.actual
          ? <Texto>Protocolo: <Texto negrita>{ficha.actual.protocolo}</Texto> desde el {fechaDDMMAAAA(ficha.actual.desde)}</Texto>
          : <Texto suave>Sin protocolo alimentario asignado.</Texto>}
        {ficha.consumo30.length > 0
          ? <>
            <Texto suave>Consumo de los últimos 30 días (su parte de cada registro):</Texto>
            {ficha.consumo30.map((c) => <Texto key={c.alimento}>• {c.alimento}: {formatoNumero(c.cantidad, 2)} {c.unidad} en {c.registros} registros{c.costoCentavos !== null ? ` · ${formatoMoneda(c.costoCentavos)}` : ''}</Texto>)}
          </>
          : <Texto suave>Sin consumo registrado en los últimos 30 días.</Texto>}
        {(registrar || gestionar) && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {registrar && <Boton texto="Registrar consumo" variante="secundario" onPress={() => abrir('consumo')} />}
          {gestionar && <Boton texto={ficha.actual ? 'Cambiar protocolo' : 'Asignar protocolo'} variante="secundario" onPress={() => abrir('asignar')} />}
          {gestionar && ficha.actual && <Boton texto="Finalizar protocolo" variante="secundario" onPress={() => abrir('finalizar')} />}
        </View>}
        {ficha.historial.filter((h) => h.hasta).map((h) => (
          <Texto key={`${h.protocolo}-${h.desde}`} suave>Antes: {h.protocolo} del {fechaDDMMAAAA(h.desde)} al {fechaDDMMAAAA(h.hasta!)} · {h.motivo}</Texto>
        ))}
      </>}
      {modo === 'consumo' && <>
        <Opciones etiqueta="Alimento" opciones={alimentos.map((a) => ({ valor: a.id, texto: `${a.nombre} (${a.unidad})` }))} valor={f.alimento} onCambio={(v) => setF({ ...f, alimento: v })} />
        {alimentos.length === 0 && <Texto suave>No hay alimentos en el catálogo. La dirección o el veterinario los crean en Alimentación.</Texto>}
        <Campo etiqueta="Cantidad suministrada" value={f.cantidad} onChangeText={(v) => setF({ ...f, cantidad: v })} keyboardType="decimal-pad" />
        <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Boton texto="Guardar consumo" onPress={guardarConsumo} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
      {modo === 'asignar' && <>
        <Opciones etiqueta="Protocolo" opciones={protocolos.filter((p) => p.activo && p.id !== ficha.actual?.protocoloId).map((p) => ({ valor: p.id, texto: p.nombre }))} valor={f.protocolo} onCambio={(v) => setF({ ...f, protocolo: v })} />
        <Campo etiqueta="Desde (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Campo etiqueta="Motivo del cambio" value={f.motivo} onChangeText={(v) => setF({ ...f, motivo: v })} />
        <Boton texto="Guardar asignación" onPress={async () => {
          const dia = fechaIso(f.fecha);
          if (dia === 'invalida' || !f.protocolo || !f.motivo.trim()) return setMsg({ tipo: 'error', t: 'Elija el protocolo, el motivo y una fecha válida.' });
          try {
            await api.post(`/protocolos-alimentarios/${f.protocolo}/asignar`, { alcance: 'individual', animalIds: [animalId], desde: dia ?? hoyLocal(), motivo: f.motivo.trim() });
            setMsg({ tipo: 'exito', t: 'Protocolo asignado. El cambio queda en el historial.' }); setModo('ver'); await cargar(); alCambiar();
          } catch (e) { err(e); }
        }} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
      {modo === 'finalizar' && <>
        <Campo etiqueta="Fecha de fin (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Campo etiqueta="Motivo" value={f.motivo} onChangeText={(v) => setF({ ...f, motivo: v })} />
        <Boton texto="Finalizar protocolo" variante="peligro" onPress={async () => {
          const dia = fechaIso(f.fecha);
          if (dia === 'invalida' || !f.motivo.trim()) return setMsg({ tipo: 'error', t: 'Indique el motivo y una fecha válida.' });
          try {
            await api.post(`/animales/${animalId}/alimentacion/finalizar`, { fecha: dia ?? hoyLocal(), motivo: f.motivo.trim() });
            setMsg({ tipo: 'exito', t: 'Protocolo finalizado. Se conserva en el historial.' }); setModo('ver'); await cargar(); alCambiar();
          } catch (e) { err(e); }
        }} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
    </Tarjeta>
  );
}
