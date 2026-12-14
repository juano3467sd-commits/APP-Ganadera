import { useCallback, useEffect, useState } from 'react';
import { Link, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, fechaHoraLocal } from '@ganadera/domain';
import { api } from '../../src/lib/api';
import { puede, useSesion } from '../../src/lib/sesion';
import type { RegistroSanitario } from '../../src/lib/tipos';
import { NOMBRE_VIA, ResumenRegistro } from '../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto } from '../../src/ui';

const DIRECCION = ['propietario', 'copropietario', 'gerente', 'administrador'];

export default function DetalleSanidad() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const [r, setR] = useState<RegistroSanitario | null>(null);
  const [motivo, setMotivo] = useState('');
  const [anulando, setAnulando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setR(await api.get<RegistroSanitario>(`/sanidad/${id}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!r || !me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editar = puede(me, r.fincaId, 'sanidad:editar') && r.estado === 'vigente';
  const direccion = me.fincas.find((f) => f.id === r.fincaId)?.roles.some((x) => DIRECCION.includes(x)) ?? false;
  const puedeAnular = editar && (r.autor.id === me.usuario.id || direccion);

  return (
    <Pantalla titulo="Registro sanitario">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Tarjeta>
        <ResumenRegistro r={r} />
        {r.estado === 'anulado' && <Mensaje tipo="aviso">Anulado: {r.anulacionMotivo}. Se conserva como evidencia; el retiro ya no aplica.</Mensaje>}
      </Tarjeta>
      <Tarjeta>
        <Texto negrita>Detalle</Texto>
        <Texto>Aplicado: {fechaHoraLocal(r.ocurridoEn)}</Texto>
        <Texto suave>Registrado: {fechaHoraLocal(r.registradoEn)} · sincronizado: {fechaHoraLocal(r.sincronizadoEn)}</Texto>
        {r.profesional ? <Texto>Profesional: {r.profesional}</Texto> : null}
        {r.responsable ? <Texto>Responsable: {r.responsable}</Texto> : null}
        {r.observaciones ? <Texto>Observaciones: {r.observaciones}</Texto> : null}
        {r.medicamentos.map((m, i) => (
          <View key={i} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
            <Texto negrita>{m.nombreComercial}{m.presentacion ? ` (${m.presentacion})` : ''}</Texto>
            {m.principioActivo ? <Texto>Principio activo: {m.principioActivo}</Texto> : null}
            <Texto>Dosis: {m.dosis ?? '—'} · vía: {m.via ? NOMBRE_VIA[m.via] ?? m.via : '—'}</Texto>
            {(m.loteProducto || m.vencimiento) && <Texto suave>Lote {m.loteProducto ?? '—'} · vence {m.vencimiento ? fechaDDMMAAAA(m.vencimiento) : '—'}</Texto>}
            <Texto suave>Retiro: carne {m.retiroCarneDias} días · leche {m.retiroLecheDias} días</Texto>
          </View>
        ))}
      </Tarjeta>
      <Tarjeta>
        <Texto negrita>Animales ({r.totalAnimales})</Texto>
        <Texto suave>Cada animal tiene su propio evento en el historial.</Texto>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {r.animales.map((a) => <Link key={a.id} href={`/animales/${a.id}`}><Texto negrita>{a.ide ?? '—'}</Texto></Link>)}
        </View>
      </Tarjeta>
      {editar && r.fechaFinTratamiento && !r.finalizadoEn && (
        <Boton texto="Finalizar tratamiento" variante="secundario" onPress={async () => {
          try { await api.post(`/sanidad/${r.id}/finalizar`, { version: r.version }); setMsg({ tipo: 'exito', t: 'Tratamiento finalizado.' }); await cargar(); }
          catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
        }} />
      )}
      {puedeAnular && (anulando ? (
        <Tarjeta>
          <Campo etiqueta="Motivo de la anulación" value={motivo} onChangeText={setMotivo} />
          <Boton texto="Confirmar anulación" variante="peligro" onPress={async () => {
            try { await api.post(`/sanidad/${r.id}/anular`, { version: r.version, motivo }); setAnulando(false); setMsg({ tipo: 'exito', t: 'Registro anulado. Se conserva como evidencia.' }); await cargar(); }
            catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setAnulando(false)} />
        </Tarjeta>
      ) : <Boton texto="Anular registro…" variante="secundario" onPress={() => setAnulando(true)} />)}
    </Pantalla>
  );
}
