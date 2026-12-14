/** Informes y exportaciones (§17, §18): elegir tipo, fincas, período y formato; historial con versiones y descarga verificada. */
import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, type FormatoInforme } from '@ganadera/domain';
import { api } from '../src/lib/api';
import { useSesion } from '../src/lib/sesion';
import { fechaIso } from '../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../src/ui';

interface Tipo { tipo: string; nombre: string; clase: string; descripcion: string; usaPeriodo: boolean; fincas: string[] }
interface Informe {
  id: string; tipo: string; nombre: string; fincas: string[]; desde: string | null; hasta: string | null; formato: FormatoInforme; version: number;
  nombreArchivo: string; tamanoBytes: number; generadoEn: string; disponible: boolean;
}
interface Persona { id: string; nombre: string }
const FORMATOS: { valor: FormatoInforme; texto: string }[] = [{ valor: 'xlsx', texto: 'Excel' }, { valor: 'csv', texto: 'CSV' }, { valor: 'pdf', texto: 'PDF' }];
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const tamano = (b: number) => (b < 1024 ? `${b} B` : `${(b / 1024).toLocaleString('es-CO', { maximumFractionDigits: 1 })} KB`);

/** Descarga en el navegador un archivo que llega en base64. */
function descargar(nombre: string, tipoMime: string, base64: string) {
  const a = document.createElement('a');
  a.href = `data:${tipoMime.split(';')[0]};base64,${base64}`;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function Informes() {
  const { me, cargando } = useSesion();
  const ancho = useEsAncho();
  const [tipos, setTipos] = useState<Tipo[]>([]);
  const [tipo, setTipo] = useState<string | null>(null);
  const [finca, setFinca] = useState<string>('todas');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [formato, setFormato] = useState<FormatoInforme>('xlsx');
  const [historial, setHistorial] = useState<Informe[]>([]);
  const [envio, setEnvio] = useState<{ id: string; personas: Persona[]; elegidas: string[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  useEffect(() => { if (!cargando && !me) router.replace('/ingresar'); }, [me, cargando]);

  const cargar = useCallback(async () => {
    if (!me) return;
    try {
      const [t, h] = await Promise.all([api.get<Tipo[]>('/informes/tipos'), api.get<Informe[]>('/informes')]);
      setTipos(t); setHistorial(h);
    } catch (e) { fallo(e); }
  }, [me?.usuario.id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  if (!me) return null;

  const nombreFinca = (id: string) => me.fincas.find((f) => f.id === id)?.nombre ?? 'Finca';
  const elegido = tipos.find((t) => t.tipo === tipo) ?? null;
  const fincasTipo = elegido ? elegido.fincas : [];

  const generar = async () => {
    if (!elegido) return setMsg({ tipo: 'error', t: 'Elija el tipo de informe.' });
    const d = fechaIso(desde); const h = fechaIso(hasta);
    if (d === 'invalida' || h === 'invalida') return setMsg({ tipo: 'error', t: 'Fechas: use DD/MM/AAAA.' });
    setOcupado(true); setMsg(null);
    try {
      const r = await api.post<Informe>('/informes', {
        tipo: elegido.tipo, formato, ...(finca !== 'todas' ? { fincas: [finca] } : {}),
        ...(elegido.usaPeriodo && d ? { desde: d } : {}), ...(h ? { hasta: h } : {}),
      });
      const a = await api.get<{ nombre: string; tipoMime: string; base64: string }>(`/informes/${r.id}/archivo`);
      descargar(a.nombre, a.tipoMime, a.base64);
      setMsg({ tipo: 'exito', t: `Informe generado: ${r.nombreArchivo}.` });
      await cargar();
    } catch (e) { fallo(e); }
    setOcupado(false);
  };

  const bajar = async (i: Informe) => {
    try {
      const a = await api.get<{ nombre: string; tipoMime: string; base64: string }>(`/informes/${i.id}/archivo`);
      descargar(a.nombre, a.tipoMime, a.base64);
    } catch (e) { fallo(e); await cargar(); }
  };

  const abrirEnvio = async (i: Informe) => {
    try { setEnvio({ id: i.id, personas: await api.get<Persona[]>(`/informes/${i.id}/destinatarios`), elegidas: [] }); } catch (e) { fallo(e); }
  };
  const enviar = async () => {
    if (!envio?.elegidas.length) return setMsg({ tipo: 'error', t: 'Elija al menos una persona.' });
    try {
      const r = await api.post<{ enviados: number }>(`/informes/${envio.id}/enviar`, { destinatarios: envio.elegidas });
      setEnvio(null);
      setMsg({ tipo: 'exito', t: `Aviso enviado a ${r.enviados} ${r.enviados === 1 ? 'persona' : 'personas'}. El correo no lleva el archivo: cada quien lo genera con sus permisos.` });
    } catch (e) { fallo(e); }
  };

  return (
    <Pantalla titulo="Informes">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {tipos.length === 0 && <Tarjeta><Texto suave>Su rol no tiene informes disponibles. Los informes son para la dirección de la finca.</Texto></Tarjeta>}
      {tipos.length > 0 && <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Nuevo informe</Texto>
            <Opciones etiqueta="Tipo" opciones={tipos.map((t) => ({ valor: t.tipo, texto: t.nombre }))} valor={tipo} onCambio={(v) => { setTipo(v); setFinca('todas'); }} />
            {elegido && <Texto suave>{elegido.descripcion}</Texto>}
            {elegido && <Opciones etiqueta="Fincas" opciones={[{ valor: 'todas', texto: fincasTipo.length > 1 ? 'Todas (consolidado)' : 'Todas' }, ...fincasTipo.map((f) => ({ valor: f, texto: nombreFinca(f) }))]} valor={finca} onCambio={setFinca} />}
            {elegido?.usaPeriodo && <Campo etiqueta="Desde (DD/MM/AAAA, vacío = período del tablero)" value={desde} onChangeText={setDesde} />}
            {elegido && <Campo etiqueta={elegido.usaPeriodo ? 'Hasta (DD/MM/AAAA, vacío = período del tablero)' : 'Fecha de corte (DD/MM/AAAA, vacío = hoy)'} value={hasta} onChangeText={setHasta} />}
            <Opciones etiqueta="Formato" opciones={FORMATOS} valor={formato} onCambio={setFormato} />
            <Boton texto="Generar y descargar" onPress={generar} cargando={ocupado} deshabilitado={!elegido} />
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Historial</Texto>
            {historial.length === 0 && <Texto suave>Aún no ha generado informes.</Texto>}
            {historial.map((i) => (
              <View key={i.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, gap: 2 }}>
                <Texto negrita>{i.nombre} · versión {i.version}</Texto>
                <Texto suave>
                  {i.fincas.map(nombreFinca).join(', ')} · {i.desde ? `${fechaDDMMAAAA(i.desde)} a ${fechaDDMMAAAA(i.hasta!)}` : `corte ${fechaDDMMAAAA(i.hasta!)}`} · {FORMATOS.find((f) => f.valor === i.formato)?.texto} · {tamano(i.tamanoBytes)} · {fechaHora(i.generadoEn)}
                </Texto>
                {i.disponible ? <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  <Boton texto="Descargar" variante="secundario" onPress={() => bajar(i)} />
                  <Boton texto="Avisar a alguien" variante="secundario" onPress={() => abrirEnvio(i)} />
                </View> : <Texto suave>Sin acceso: sus permisos cambiaron y ya no puede descargar este informe.</Texto>}
                {envio?.id === i.id && <View style={{ gap: 6 }}>
                  {envio.personas.length === 0 ? <Texto suave>No hay otras personas con permiso para este informe.</Texto> : <>
                    <Texto suave>Elija a quién avisar (solo aparecen personas con permiso para este informe en todas sus fincas):</Texto>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                      {envio.personas.map((p) => {
                        const si = envio.elegidas.includes(p.id);
                        return <Boton key={p.id} texto={`${si ? '✓ ' : ''}${p.nombre}`} variante={si ? 'primario' : 'secundario'}
                          onPress={() => setEnvio({ ...envio, elegidas: si ? envio.elegidas.filter((x) => x !== p.id) : [...envio.elegidas, p.id] })} />;
                      })}
                    </View>
                    <Boton texto="Enviar aviso" onPress={enviar} />
                  </>}
                  <Boton texto="Cancelar" variante="secundario" onPress={() => setEnvio(null)} />
                </View>}
              </View>
            ))}
          </Tarjeta>
        </View>
      </View>}
    </Pantalla>
  );
}
