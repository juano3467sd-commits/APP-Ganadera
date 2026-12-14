import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA, fechaHoraLocal } from '@ganadera/domain';
import { api, ErrorApi } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Cuarentena, Movimiento } from '../../../src/lib/tipos';
import { MOTIVOS, NOMBRE_ESTADO_MOV, describirMovimiento } from '../../../src/potreros-ui';
import { Boton, Campo, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

type Filtro = 'pendientes' | 'ejecutado' | 'cerrados';
const fechaHora = (iso: string) => fechaHoraLocal(iso);

function TarjetaMovimiento({ m, fincaId, alCambiar }: { m: Movimiento; fincaId: string; alCambiar: (t: string, tipo?: 'exito' | 'error' | 'aviso') => void }) {
  const { me } = useSesion();
  const [advertencias, setAdvertencias] = useState<string[]>([]);
  const [cerrando, setCerrando] = useState<'rechazar' | 'cancelar' | null>(null);
  const [motivo, setMotivo] = useState('');
  const esOrigen = m.fincaId === fincaId;
  const puedeAprobar = esOrigen && puede(me, fincaId, 'movimientos:aprobar');
  const puedeEjecutar = esOrigen && puede(me, fincaId, 'movimientos:ejecutar');
  const esMio = m.solicitante.id === me?.usuario.id;
  const accion = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setAdvertencias([]); setCerrando(null); setMotivo(''); alCambiar(ok); }
    catch (e) {
      if (e instanceof ErrorApi && e.codigo === 'requiere_confirmacion') setAdvertencias((e.detalles as { advertencias: string[] }).advertencias);
      else alCambiar((e as Error).message, 'error');
    }
  };
  const motivoTexto = MOTIVOS.find((x) => x.valor === m.motivoTipo)?.texto ?? m.motivoTipo;
  return (
    <Tarjeta>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Etiqueta>{NOMBRE_ESTADO_MOV[m.estado]}</Etiqueta>
        {m.modalidad === 'directa' && <Etiqueta>Directo</Etiqueta>}
        {!esOrigen && <Etiqueta>Llega a esta finca</Etiqueta>}
      </View>
      <Texto negrita>{describirMovimiento(m)}</Texto>
      <Texto suave>{motivoTexto}{m.motivo ? ` · ${m.motivo}` : ''}</Texto>
      {m.animales.length > 0 && m.animales.length <= 12 && <Texto suave>Animales: {m.animales.map((a) => a.ide).join(', ')}</Texto>}
      <Texto suave>Solicitó {m.solicitante.nombre} el {fechaHora(m.registradoEn)}</Texto>
      {m.aprobador && <Texto suave>Aprobó {m.aprobador.nombre}{m.autoaprobacion ? ' (única persona autorizada)' : ''} el {fechaHora(m.aprobadoEn!)}</Texto>}
      {m.ejecutor && <Texto suave>Ejecutó {m.ejecutor.nombre} · fecha real {fechaHora(m.ocurridoEn!)}</Texto>}
      {m.cerradoPor && <Texto suave>{NOMBRE_ESTADO_MOV[m.estado]} por {m.cerradoPor.nombre}: {m.cierreMotivo}</Texto>}
      {m.advertenciasConfirmadas.map((w) => <Texto key={w} suave>⚠ Confirmado: {w}</Texto>)}
      {advertencias.map((w) => <Mensaje key={w} tipo="aviso">{w}</Mensaje>)}
      {cerrando ? (
        <View>
          <Campo etiqueta={cerrando === 'rechazar' ? 'Motivo del rechazo' : 'Motivo de la cancelación'} value={motivo} onChangeText={setMotivo} />
          <Boton texto={cerrando === 'rechazar' ? 'Rechazar' : 'Cancelar movimiento'} variante="peligro" onPress={() => accion(() => api.post(`/movimientos/${m.id}/${cerrando}`, { version: m.version, motivo }), cerrando === 'rechazar' ? 'Movimiento rechazado.' : 'Movimiento cancelado.')} />
          <Boton texto="Volver" variante="secundario" onPress={() => setCerrando(null)} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {m.estado === 'solicitado' && puedeAprobar && (
            advertencias.length
              ? <Boton texto="Aprobar de todos modos" variante="peligro" onPress={() => accion(() => api.post(`/movimientos/${m.id}/aprobar`, { version: m.version, confirmarAdvertencias: true }), 'Movimiento aprobado.')} />
              : <Boton texto="Aprobar" onPress={() => accion(() => api.post(`/movimientos/${m.id}/aprobar`, { version: m.version }), 'Movimiento aprobado.')} />
          )}
          {m.estado === 'solicitado' && puedeAprobar && <Boton texto="Rechazar" variante="secundario" onPress={() => setCerrando('rechazar')} />}
          {m.estado === 'aprobado' && puedeEjecutar && <Boton texto="Marcar ejecutado" onPress={() => accion(() => api.post(`/movimientos/${m.id}/ejecutar`, { version: m.version, ocurridoEn: new Date().toISOString() }), 'Movimiento ejecutado: la ubicación oficial se actualizó.')} />}
          {(m.estado === 'solicitado' || m.estado === 'aprobado') && (esMio || puedeAprobar) && <Boton texto="Cancelar" variante="secundario" onPress={() => setCerrando('cancelar')} />}
        </View>
      )}
    </Tarjeta>
  );
}

export default function Movimientos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [filtro, setFiltro] = useState<Filtro>('pendientes');
  const [lista, setLista] = useState<Movimiento[]>([]);
  const [cuarentenas, setCuarentenas] = useState<Cuarentena[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try {
      setLista(await api.get<Movimiento[]>(`/fincas/${id}/movimientos?estado=${filtro}`));
      setCuarentenas(await api.get<Cuarentena[]>(`/fincas/${id}/cuarentenas`));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id, filtro]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  return (
    <Pantalla titulo="Movimientos" acciones={puede(me, id, 'movimientos:editar') ? <Link href={`/fincas/${id}/solicitar-movimiento`} asChild><Pressable><Etiqueta>+ Solicitar movimiento</Etiqueta></Pressable></Link> : null}>
      <Texto suave>La ubicación oficial de los animales solo cambia cuando un movimiento aprobado se marca como ejecutado.</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Opciones opciones={[{ valor: 'pendientes', texto: 'Pendientes' }, { valor: 'ejecutado', texto: 'Ejecutados' }, { valor: 'cerrados', texto: 'Rechazados y cancelados' }] as const} valor={filtro} onCambio={setFiltro} />
      <View style={{ flexDirection: ancho ? 'row' : 'column', flexWrap: 'wrap', gap: 10 }}>
        {lista.map((m) => (
          <View key={m.id} style={{ width: ancho ? '49%' : '100%' }}>
            <TarjetaMovimiento m={m} fincaId={id} alCambiar={async (t, tipo = 'exito') => { setMsg({ tipo, t }); await cargar(); }} />
          </View>
        ))}
      </View>
      {lista.length === 0 && <Tarjeta><Texto>No hay movimientos en esta vista.</Texto></Tarjeta>}
      {cuarentenas.length > 0 && (
        <Tarjeta>
          <Texto negrita>En cuarentena ({cuarentenas.length})</Texto>
          {cuarentenas.map((c) => (
            <Link key={c.id} href={`/animales/${c.animalId}`}>
              <Texto>{c.ide} · {c.motivo} · desde {fechaDDMMAAAA(c.ingreso)}{c.salidaPrevista ? ` · salida prevista ${fechaDDMMAAAA(c.salidaPrevista)}` : ''} →</Texto>
            </Link>
          ))}
        </Tarjeta>
      )}
    </Pantalla>
  );
}
