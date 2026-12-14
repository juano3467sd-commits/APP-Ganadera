import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { fechaDDMMAAAA } from '@ganadera/domain';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { actualizarRevisiones, descartar, listarCola, sincronizar } from '../src/lib/cola';
import { almacenCopia } from '../src/lib/copia-almacen';
import type { ResumenCopia } from '../src/lib/copia-tipos';
import { descargarFinca } from '../src/lib/descarga';
import type { OperacionLocal } from '../src/lib/cola-tipos';
import { Boton, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto } from '../src/ui';

const NOMBRE: Record<string, string> = { en_cola: 'En cola', sincronizando: 'Sincronizando', con_error: 'Con error', en_revision: 'En revisión', rechazada: 'Rechazada', sincronizado: 'Sincronizado' };

export default function Sincronizacion() {
  const { me } = useSesion();
  const [cola, setCola] = useState<OperacionLocal[]>([]);
  const [msg, setMsg] = useState('');
  const [cargando, setCargando] = useState(false);
  const [copia, setCopia] = useState<ResumenCopia[]>([]);
  const [bajando, setBajando] = useState<{ fincaId: string; hechas: number; total: number } | null>(null);
  const cargar = useCallback(async () => {
    if (!me) return;
    try {
      const r = await actualizarRevisiones(api, me.usuario.id);
      if (r.length) setMsg(r.map((x) => `Un conflicto se resolvió: ${x.decision === 'aplicar' ? 'se aplicó su cambio' : 'se descartó su cambio'} (${x.motivo}).`).join(' '));
    } catch { /* sin conexión: se consulta después */ }
    setCola(await listarCola(me.usuario.id));
    setCopia(await almacenCopia.resumen(me.usuario.id));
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
      <Tarjeta>
        <Texto negrita>Datos en este dispositivo</Texto>
        <Texto suave>Descargue las fincas donde trabajará sin señal: animales, lotes, potreros, productos, protocolos, tareas y fichas, según sus permisos. Si pierde el acceso a una finca, su copia se borra al conectarse.</Texto>
        {me.fincas.filter((f) => !f.archivada).map((f) => {
          const r = copia.find((x) => x.fincaId === f.id);
          return (
            <View key={f.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, gap: 4 }}>
              <Texto negrita>{f.nombre}</Texto>
              <Texto suave>{r ? `${r.registros} lecturas guardadas (${Math.max(1, Math.round(r.bytes / 1024))} KB) · última ${fechaDDMMAAAA(r.ultima)}` : 'Sin datos guardados en este dispositivo.'}</Texto>
              {bajando?.fincaId === f.id ? <Texto suave>Descargando… {bajando.hechas} de {bajando.total}</Texto>
                : <Boton texto={r ? 'Actualizar descarga' : 'Descargar para trabajar sin conexión'} variante="secundario" onPress={async () => {
                  setBajando({ fincaId: f.id, hechas: 0, total: 1 });
                  try {
                    const x = await descargarFinca(api, me, f.id, (hechas, total) => setBajando({ fincaId: f.id, hechas, total }));
                    setMsg(`${f.nombre}: ${x.leidas} lecturas guardadas, incluidas ${x.fichas} fichas de animales${x.fichasOmitidas ? ` (${x.fichasOmitidas} fichas no se descargaron por espacio; se guardan al abrirlas)` : ''}${x.fallidas ? `. ${x.fallidas} no se pudieron leer.` : '.'}`);
                  } catch (e) { setMsg((e as Error).message); }
                  setBajando(null); await cargar();
                }} />}
            </View>
          );
        })}
        {copia.length > 0 && <Boton texto="Borrar los datos guardados en este dispositivo" variante="peligro" onPress={async () => { await almacenCopia.purgar(me.usuario.id, null); setMsg('Datos guardados borrados. Los registros pendientes de enviar se conservan.'); await cargar(); }} />}
      </Tarjeta>
      {cola.map((o) => (
        <Tarjeta key={o.operationId}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Texto negrita>{o.tipo === 'pesaje.registrar' ? `Pesaje: ${String(o.payload.kg)} kg` : o.tipo === 'movimiento.solicitar' ? `Solicitud de movimiento: ${String(o.payload.descripcion ?? '')}`
              : o.tipo === 'sanidad.registrar' ? `Sanidad: ${String(o.payload.descripcion ?? '')}`
              : o.tipo === 'reproduccion.registrar' ? `Reproducción: ${String(o.payload.descripcion ?? '')}` : o.tipo === 'ceba.iniciar' ? `Ceba: ${String(o.payload.descripcion ?? '')}`: o.tipo === 'alimentacion.registrar' ? `Alimentación: ${String(o.payload.descripcion ?? '')}` : o.tipo.startsWith('animal.') ? `Ficha: ${String(o.payload.descripcion ?? '')}` : o.tipo === 'http.post' ? String(o.payload.descripcion ?? '') : String(o.payload.texto ?? o.tipo)}</Texto>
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
