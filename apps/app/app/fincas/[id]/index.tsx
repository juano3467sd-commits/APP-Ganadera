import { useCallback, useEffect, useState } from 'react';
import { Link, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api, ErrorApi } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { encolarObservacion, sincronizar } from '../../../src/lib/cola';
import { Boton, Campo, Mensaje, Pantalla, Tarjeta, Texto, colores, useEsAncho } from '../../../src/ui';
import { MODULOS_FINCA } from '../../../src/MenuLateral';

interface Finca { id: string; nombre: string; codigo: string; municipio: string | null; departamento: string | null; areaHa: number | null; tipoPropiedad: string; telefono: string | null; observaciones: string | null; archivada: boolean; version: number }
interface Observacion { id: string; texto: string; ocurridoEn: string; sincronizadoEn: string }

const mosaico = { minHeight: 64, backgroundColor: '#fff', borderWidth: 1, borderColor: colores.borde, borderRadius: 12, padding: 12, justifyContent: 'center' as const, flexGrow: 1 };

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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {MODULOS_FINCA.filter((m) => m.ruta && m.permisos.every((p) => puede(me, id, p)) && !(m.ruta === 'importar' && finca.archivada)).map((m) => (
              <Link key={m.ruta} href={`/fincas/${id}/${m.ruta}` as never} asChild>
                <Pressable accessibilityRole="link" style={{ ...mosaico, width: ancho ? '31.5%' : '48%' }}>
                  <Texto negrita>{m.texto}</Texto>
                </Pressable>
              </Link>
            ))}
            {(puede(me, id, 'informes_productivos:leer') || puede(me, id, 'informes_financieros:leer')) && (
              <Link href="/informes" asChild>
                <Pressable accessibilityRole="link" style={{ ...mosaico, width: ancho ? '31.5%' : '48%' }}>
                  <Texto negrita>Informes</Texto>
                </Pressable>
              </Link>
            )}
          </View>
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
