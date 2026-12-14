import { useCallback, useEffect, useState } from 'react';
import { Link, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api, ErrorApi } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { encolarObservacion, sincronizar } from '../../../src/lib/cola';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Finca { id: string; nombre: string; codigo: string; municipio: string | null; departamento: string | null; areaHa: number | null; tipoPropiedad: string; telefono: string | null; observaciones: string | null; archivada: boolean; version: number }
interface Observacion { id: string; texto: string; ocurridoEn: string; sincronizadoEn: string }

export default function DetalleFinca() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me, refrescar } = useSesion();
  const ancho = useEsAncho();
  const [finca, setFinca] = useState<Finca | null>(null);
  const [obs, setObs] = useState<Observacion[]>([]);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({ nombre: '', telefono: '', observaciones: '' });
  const [nota, setNota] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const f = await api.get<Finca>(`/fincas/${id}`);
      setFinca(f);
      setForm({ nombre: f.nombre, telefono: f.telefono ?? '', observaciones: f.observaciones ?? '' });
      setObs(await api.get<Observacion[]>(`/fincas/${id}/observaciones`));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);

  if (!finca || !me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const puedeEditar = puede(me, id, 'finca:editar') && !finca.archivada;

  return (
    <Pantalla titulo={finca.nombre}>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto suave>Código {finca.codigo} · {finca.tipoPropiedad}{finca.archivada ? ' · ARCHIVADA (solo consulta)' : ''}</Texto>
            <Texto>{[finca.municipio, finca.departamento].filter(Boolean).join(', ') || 'Ubicación sin registrar'}</Texto>
            <Texto>Área: {finca.areaHa !== null ? `${formatoNumero(finca.areaHa)} ha` : 'sin registrar'}</Texto>
            {finca.telefono ? <Texto>Teléfono: {finca.telefono}</Texto> : null}
            {finca.observaciones ? <Texto suave>{finca.observaciones}</Texto> : null}
            {puedeEditar && !editando && <Boton texto="Editar" variante="secundario" onPress={() => setEditando(true)} />}
          </Tarjeta>
          {editando && (
            <Tarjeta>
              <Campo etiqueta="Nombre" value={form.nombre} onChangeText={(v) => setForm({ ...form, nombre: v })} />
              <Campo etiqueta="Teléfono" value={form.telefono} onChangeText={(v) => setForm({ ...form, telefono: v })} keyboardType="phone-pad" />
              <Campo etiqueta="Observaciones" value={form.observaciones} onChangeText={(v) => setForm({ ...form, observaciones: v })} multiline />
              <Boton texto="Guardar" onPress={async () => {
                try {
                  await api.patch(`/fincas/${id}`, { version: finca.version, nombre: form.nombre, telefono: form.telefono || null, observaciones: form.observaciones || null });
                  setEditando(false); setMsg({ tipo: 'exito', t: 'Cambios guardados.' }); await cargar(); await refrescar();
                } catch (e) {
                  if (e instanceof ErrorApi && e.codigo === 'conflicto_version') { setMsg({ tipo: 'aviso', t: 'Otra persona modificó la finca. Se cargaron los datos actuales; revise y vuelva a guardar.' }); await cargar(); }
                  else setMsg({ tipo: 'error', t: (e as Error).message });
                }
              }} />
              <Boton texto="Cancelar" variante="secundario" onPress={() => setEditando(false)} />
            </Tarjeta>
          )}
          {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
          {puede(me, id, 'alertas_tareas:leer') && <Link href={`/fincas/${id}/alertas`}><Texto negrita>Ver alertas →</Texto></Link>}
          {puede(me, id, 'auditoria:leer') && <Link href={`/fincas/${id}/auditoria`}><Texto negrita>Ver auditoría →</Texto></Link>}
          {puede(me, id, 'calidad_datos:leer') && <Link href={`/fincas/${id}/calidad`}><Texto negrita>Calidad de datos →</Texto></Link>}
          {puede(me, id, 'animales:editar') && <Link href={`/fincas/${id}/conflictos`}><Texto negrita>Conflictos de sincronización →</Texto></Link>}
          {(puede(me, id, 'informes_productivos:leer') || puede(me, id, 'informes_financieros:leer')) && <Link href="/informes"><Texto negrita>Informes y exportaciones →</Texto></Link>}
          {puede(me, id, 'animales:leer') && <Link href={`/fincas/${id}/animales`}><Texto negrita>Ver animales →</Texto></Link>}
          {puede(me, id, 'potreros_lotes:leer') && <Link href={`/fincas/${id}/lotes`}><Texto negrita>Ver lotes →</Texto></Link>}
          {puede(me, id, 'potreros_lotes:leer') && <Link href={`/fincas/${id}/potreros`}><Texto negrita>Ver potreros →</Texto></Link>}
          {puede(me, id, 'movimientos:leer') && <Link href={`/fincas/${id}/movimientos`}><Texto negrita>Ver movimientos →</Texto></Link>}
          {puede(me, id, 'sanidad:leer') && <Link href={`/fincas/${id}/sanidad`}><Texto negrita>Ver sanidad →</Texto></Link>}
          {puede(me, id, 'ceba:leer') && <Link href={`/fincas/${id}/ceba`}><Texto negrita>Ver ceba →</Texto></Link>}
          {puede(me, id, 'alimentacion:leer') && <Link href={`/fincas/${id}/alimentacion`}><Texto negrita>Ver alimentación →</Texto></Link>}
          {puede(me, id, 'inventario_cantidades:leer') && <Link href={`/fincas/${id}/inventario`}><Texto negrita>Ver inventario →</Texto></Link>}
          {puede(me, id, 'animales:editar') && !finca.archivada && <Link href={`/fincas/${id}/importar`}><Texto negrita>Importar desde Excel →</Texto></Link>}
          {puede(me, id, 'finanzas:leer') && <Link href={`/fincas/${id}/costos`}><Texto negrita>Ver costos →</Texto></Link>}
          {puede(me, id, 'compras_ventas:leer') && <Link href={`/fincas/${id}/compras`}><Texto negrita>Ver compras de animales →</Texto></Link>}
          {puede(me, id, 'compras_ventas:leer') && <Link href={`/fincas/${id}/ventas`}><Texto negrita>Ver ventas de animales →</Texto></Link>}
          {puede(me, id, 'finanzas:leer') && <Link href={`/fincas/${id}/ingresos`}><Texto negrita>Ver ingresos →</Texto></Link>}
          {puede(me, id, 'finanzas:leer') && <Link href={`/fincas/${id}/rentabilidad`}><Texto negrita>Ver rentabilidad →</Texto></Link>}
          {puede(me, id, 'reproduccion:leer') && <Link href={`/fincas/${id}/reproduccion`}><Texto negrita>Ver reproducción →</Texto></Link>}
          {puede(me, id, 'personal:leer') && <Link href={`/fincas/${id}/personal`}><Texto negrita>Ver personal y permisos →</Texto></Link>}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Observaciones de campo</Texto>
            <Texto suave>Se guardan en el dispositivo y se sincronizan cuando hay conexión.</Texto>
            {!finca.archivada && <>
              <Campo etiqueta="Nueva observación" value={nota} onChangeText={setNota} multiline />
              <Boton texto="Registrar" onPress={async () => {
                if (!nota.trim()) return;
                await encolarObservacion(me.usuario.id, id, nota.trim());
                setNota('');
                const r = await sincronizar(api, me.usuario.id);
                setMsg(r.errores ? { tipo: 'aviso', t: 'Guardada en el dispositivo. Se enviará cuando haya conexión.' } : { tipo: 'exito', t: 'Observación registrada.' });
                await cargar();
              }} />
            </>}
            {obs.map((o) => (
              <View key={o.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 8, marginTop: 8 }}>
                <Texto>{o.texto}</Texto>
                <Texto suave>{fechaDDMMAAAA(o.ocurridoEn)}</Texto>
              </View>
            ))}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
