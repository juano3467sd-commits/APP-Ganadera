import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { fechaDDMMAAAA } from '@ganadera/domain';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { actualizarRevisiones, descartar, listarCola, sincronizar } from '../src/lib/cola';
import type { OperacionLocal } from '../src/lib/cola-tipos';
import { Boton, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

const NOMBRE: Record<string, string> = { en_cola: 'En cola', sincronizando: 'Sincronizando', con_error: 'Con error', en_revision: 'En revisión', rechazada: 'Rechazada', sincronizado: 'Sincronizado' };

export default function Sincronizacion() {
  const { me } = useSesion();
  const [cola, setCola] = useState<OperacionLocal[]>([]);
  const [msg, setMsg] = useState('');
  const [cargando, setCargando] = useState(false);
  const cargar = useCallback(async () => {
    if (!me) return;
    try {
      const r = await actualizarRevisiones(api, me.usuario.id);
      if (r.length) setMsg(r.map((x) => `Un conflicto se resolvió: ${x.decision === 'aplicar' ? 'se aplicó su cambio' : 'se descartó su cambio'} (${x.motivo}).`).join(' '));
    } catch { /* sin conexión: se consulta después */ }
    setCola(await listarCola(me.usuario.id));
  }, [me]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!me) return null;
  return (
    <Pantalla titulo="Sincronización">
      <Tarjeta>
        <Texto>{cola.length ? `${cola.length} registro(s) pendientes en este dispositivo.` : 'No hay registros pendientes.'}</Texto>
        <Boton texto="Sincronizar ahora" cargando={cargando} onPress={async () => {
          setCargando(true);
          const r = await sincronizar(api, me.usuario.id);
          setMsg(r.errores ? 'Sin conexión: los registros siguen guardados en el dispositivo.' : `Enviados: ${r.aplicadas}. Rechazados: ${r.rechazadas}.${r.revision ? ` En revisión: ${r.revision}.` : ''}`);
          await cargar(); setCargando(false);
        }} />
        <Mensaje tipo="aviso">{msg}</Mensaje>
      </Tarjeta>
      {cola.map((o) => (
        <Tarjeta key={o.operationId}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Texto negrita>{o.tipo === 'pesaje.registrar' ? `Pesaje: ${String(o.payload.kg)} kg` : o.tipo === 'movimiento.solicitar' ? `Solicitud de movimiento: ${String(o.payload.descripcion ?? '')}`
              : o.tipo === 'sanidad.registrar' ? `Sanidad: ${String(o.payload.descripcion ?? '')}`
              : o.tipo === 'reproduccion.registrar' ? `Reproducción: ${String(o.payload.descripcion ?? '')}` : o.tipo === 'ceba.iniciar' ? `Ceba: ${String(o.payload.descripcion ?? '')}`: o.tipo === 'alimentacion.registrar' ? `Alimentación: ${String(o.payload.descripcion ?? '')}` : o.tipo.startsWith('animal.') ? `Ficha: ${String(o.payload.descripcion ?? '')}` : String(o.payload.texto ?? o.tipo)}</Texto>
            <Etiqueta>{NOMBRE[o.estado]}</Etiqueta>
          </View>
          <Texto suave>Registrado {fechaDDMMAAAA(o.registradoEn)} · intentos {o.intentos}</Texto>
          {o.ultimoError ? <Texto suave>{o.ultimoError}</Texto> : null}
          {o.estado === 'en_revision' && <Texto suave>Queda guardado aquí hasta que un responsable lo revise. No se perdió nada.</Texto>}
          {o.estado === 'rechazada' && <Boton texto="Descartar" variante="peligro" onPress={async () => { await descartar(o.operationId); await cargar(); }} />}
        </Tarjeta>
      ))}
    </Pantalla>
  );
}
