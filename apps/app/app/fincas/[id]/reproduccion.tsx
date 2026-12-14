import { useCallback, useEffect, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero, sumarDias } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { AgendaRepro, Animal, DetalleLote, IndicadorRepro, IndicadoresRepro, ItemAgenda, Lote, MontaGrupal, ProtocoloReproductivo, ReproductorExterno } from '../../../src/lib/tipos';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const NOMBRES_IND: [keyof IndicadoresRepro, string][] = [
  ['tasaPrenez', 'Tasa de preñez'], ['tasaNatalidad', 'Tasa de natalidad'], ['abortos', 'Abortos'], ['intervaloEntrePartos', 'Intervalo entre partos'],
  ['diasAbiertos', 'Días abiertos'], ['serviciosPorConcepcion', 'Servicios por concepción'], ['edadPrimerServicio', 'Edad al primer servicio'],
  ['edadPrimerParto', 'Edad al primer parto'], ['pesoAlNacer', 'Peso al nacer'], ['pesoAlDestete', 'Peso al destete'],
  ['mortalidadPredestete', 'Mortalidad predestete'], ['kgDestetadosPorHembra', 'Kg destetados por hembra'],
];

function Lista({ titulo, items, vacio }: { titulo: string; items: ItemAgenda[]; vacio: string }) {
  return (
    <View style={{ marginTop: 8 }}>
      <Texto negrita>{titulo} ({items.length})</Texto>
      {items.length === 0 && <Texto suave>{vacio}</Texto>}
      {items.map((x, i) => (
        <Link key={`${x.animalId}-${i}`} href={`/animales/${x.animalId}`}>
          <Texto>{x.vencido ? '⚠ ' : ''}{x.ide} · {x.fecha ? fechaDDMMAAAA(x.fecha) : ''} · {x.detalle}</Texto>
        </Link>
      ))}
    </View>
  );
}

export default function ReproduccionFinca() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [agenda, setAgenda] = useState<AgendaRepro | null>(null);
  const [ind, setInd] = useState<IndicadoresRepro | null>(null);
  const [periodo, setPeriodo] = useState<'12m' | 'anio' | 'anterior'>('12m');
  const [montas, setMontas] = useState<MontaGrupal[]>([]);
  const [externos, setExternos] = useState<ReproductorExterno[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [toros, setToros] = useState<Animal[]>([]);
  const [protos, setProtos] = useState<ProtocoloReproductivo[]>([]);
  const [nm, setNm] = useState({ lote: null as string | null, toro: null as string | null, desde: '' });
  const [ne, setNe] = useState({ tipo: 'semen' as 'semen' | 'toro', nombre: '', proveedor: '' });
  const [np, setNp] = useState({ nombre: '', pasos: '' });
  const [ap, setAp] = useState({ protocolo: null as string | null, lote: null as string | null, inicio: '' });
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const cuentaId = me?.fincas.find((f) => f.id === id)?.cuentaId;

  const rango = useCallback(() => {
    const hoy = agenda?.hoy ?? new Date().toISOString().slice(0, 10);
    if (periodo === 'anio') return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy };
    if (periodo === 'anterior') { const a = Number(hoy.slice(0, 4)) - 1; return { desde: `${a}-01-01`, hasta: `${a}-12-31` }; }
    return { desde: sumarDias(hoy, -365), hasta: hoy };
  }, [periodo, agenda?.hoy]);

  const cargar = useCallback(async () => {
    try {
      setAgenda(await api.get<AgendaRepro>(`/fincas/${id}/reproduccion/agenda?dias=60`));
      setMontas(await api.get<MontaGrupal[]>(`/fincas/${id}/montas-grupales`));
      setProtos(await api.get<ProtocoloReproductivo[]>(`/fincas/${id}/protocolos-reproductivos`));
      setLotes(await api.get<Lote[]>(`/fincas/${id}/lotes`));
      setToros((await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`)).filter((a) => a.sexo === 'M' && a.ide && (a.categoria === 'toro' || a.categoria === 'sin_edad')));
      if (cuentaId) setExternos(await api.get<ReproductorExterno[]>(`/cuentas/${cuentaId}/reproductores-externos`));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id, cuentaId]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  useEffect(() => {
    const r = rango();
    api.get<IndicadoresRepro>(`/fincas/${id}/reproduccion/indicadores?desde=${r.desde}&hasta=${r.hasta}`).then(setInd).catch((e) => setMsg({ tipo: 'error', t: (e as Error).message }));
  }, [id, rango]);

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editar = puede(me, id, 'reproduccion:editar');
  const veterinarioODireccion = puede(me, id, 'protocolos:editar');
  const ok = async (t: string) => { setMsg({ tipo: 'exito', t }); await cargar(); };
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  const mostrar = (x: IndicadorRepro) => (x.valor === null ? 'sin datos suficientes' : `${formatoNumero(x.valor, x.unidad === '%' ? 1 : x.unidad === 'servicios' ? 2 : 0)} ${x.unidad}`);

  return (
    <Pantalla titulo="Reproducción">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Agenda (próximos 60 días)</Texto>
            <Texto suave>Sugerencias: nada se registra ni se mueve automáticamente. Toque un animal para registrar en su ficha.</Texto>
            {agenda && <>
              <Lista titulo="Partos probables" items={agenda.partos} vacio="Sin partos próximos." />
              <Lista titulo="Diagnósticos de preñez pendientes" items={agenda.diagnosticos} vacio="Sin diagnósticos pendientes." />
              <Lista titulo="Destetes" items={agenda.destetes} vacio="Sin destetes próximos." />
              <Lista titulo="Vacías más de 90 días sin servicio" items={agenda.vaciasLargo} vacio="Ninguna." />
              {agenda.protocolo.length > 0 && <Lista titulo="Pasos de protocolos" items={agenda.protocolo} vacio="" />}
            </>}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Indicadores</Texto>
            <Opciones opciones={[{ valor: '12m', texto: 'Últimos 12 meses' }, { valor: 'anio', texto: 'Este año' }, { valor: 'anterior', texto: 'Año anterior' }]} valor={periodo} onCambio={setPeriodo} />
            {ind && <>
              <Texto suave>{fechaDDMMAAAA(ind.periodo.desde)} a {fechaDDMMAAAA(ind.periodo.hasta)} · gestación de referencia {ind.gestacionDias} días</Texto>
              {NOMBRES_IND.map(([k, t]) => {
                const x = ind[k] as IndicadorRepro;
                return (
                  <View key={k} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 4, marginTop: 4 }}>
                    <Texto>{t}: <Texto negrita>{mostrar(x)}</Texto>{x.valor !== null ? ` (n = ${x.n})` : ''}</Texto>
                    {x.limitacion && <Texto suave>{x.limitacion}</Texto>}
                    <Texto suave>{x.formula}</Texto>
                  </View>
                );
              })}
              <Texto negrita>Desempeño por toro o semen</Texto>
              {ind.toros.length === 0 && <Texto suave>Sin servicios con toro registrado en el período.</Texto>}
              {ind.toros.map((t) => <Texto key={t.toro}>{t.nombre}: {t.servicios} servicios · {t.prenadas} preñeces{t.tasaPrenez !== null ? ` (${formatoNumero(t.tasaPrenez, 1)} %)` : ''} · {t.crias} crías</Texto>)}
            </>}
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Monta natural por grupo</Texto>
            {montas.map((m) => (
              <View key={m.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 4, marginTop: 4 }}>
                <Texto>{m.toro?.nombre} con el lote {m.lote.codigo} · desde {fechaDDMMAAAA(m.desde)}{m.hasta ? ` hasta ${fechaDDMMAAAA(m.hasta)}` : ' (en curso)'}</Texto>
                {editar && !m.hasta && <Boton texto="Registrar salida del toro hoy" variante="secundario" onPress={async () => {
                  try { await api.post(`/montas-grupales/${m.id}/cerrar`, { version: m.version, hasta: agenda?.hoy ?? new Date().toISOString().slice(0, 10) }); await ok('Salida del toro registrada.'); } catch (e) { fallo(e); }
                }} />}
              </View>
            ))}
            {editar && <>
              <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={nm.lote} onCambio={(v) => setNm({ ...nm, lote: v })} />
              <Opciones etiqueta="Toro" opciones={[...toros.map((t) => ({ valor: `int:${t.id}`, texto: `Toro ${t.ide}` })), ...externos.filter((x) => x.tipo === 'toro').map((x) => ({ valor: `ext:${x.id}`, texto: x.nombre }))]} valor={nm.toro} onCambio={(v) => setNm({ ...nm, toro: v })} />
              <Campo etiqueta="Entrada del toro (DD/MM/AAAA, vacío = hoy)" value={nm.desde} onChangeText={(v) => setNm({ ...nm, desde: v })} />
              <Boton texto="Registrar monta grupal" variante="secundario" onPress={async () => {
                const desde = fechaIso(nm.desde);
                if (desde === 'invalida' || !nm.lote || !nm.toro) return setMsg({ tipo: 'error', t: 'Elija lote, toro y una fecha válida.' });
                const [c, tid] = nm.toro.split(':');
                try { await api.post(`/fincas/${id}/montas-grupales`, { loteId: nm.lote, [c === 'int' ? 'toroId' : 'reproductorExternoId']: tid, desde: desde ?? agenda?.hoy }); setNm({ lote: null, toro: null, desde: '' }); await ok('Monta grupal registrada.'); } catch (e) { fallo(e); }
              }} />
            </>}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Toros externos y dosis de semen</Texto>
            {externos.map((x) => <Texto key={x.id}>{x.tipo === 'semen' ? 'Semen' : 'Toro'} {x.nombre}{x.proveedor ? ` · ${x.proveedor}` : ''}</Texto>)}
            <Texto suave>Se vinculan a la genealogía sin entrar al inventario de la finca.</Texto>
            {veterinarioODireccion && <>
              <Opciones opciones={[{ valor: 'semen', texto: 'Semen' }, { valor: 'toro', texto: 'Toro externo' }]} valor={ne.tipo} onCambio={(v) => setNe({ ...ne, tipo: v })} />
              <Campo etiqueta="Nombre o código" value={ne.nombre} onChangeText={(v) => setNe({ ...ne, nombre: v })} />
              <Campo etiqueta="Proveedor (opcional)" value={ne.proveedor} onChangeText={(v) => setNe({ ...ne, proveedor: v })} />
              <Boton texto="Agregar" variante="secundario" onPress={async () => {
                try { await api.post(`/cuentas/${cuentaId}/reproductores-externos`, { tipo: ne.tipo, nombre: ne.nombre, proveedor: ne.proveedor.trim() || null }); setNe({ ...ne, nombre: '', proveedor: '' }); await ok('Reproductor agregado.'); } catch (e) { fallo(e); }
              }} />
            </>}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Protocolos reproductivos</Texto>
            {protos.map((p) => <View key={p.id}><Texto>{p.nombre}</Texto><Texto suave>{p.pasos.map((x) => `día ${x.dia}: ${x.accion}`).join(' · ')}</Texto></View>)}
            {veterinarioODireccion && <>
              <Campo etiqueta="Nombre del protocolo" value={np.nombre} onChangeText={(v) => setNp({ ...np, nombre: v })} />
              <Campo etiqueta="Pasos, uno por línea: día: acción" value={np.pasos} onChangeText={(v) => setNp({ ...np, pasos: v })} multiline placeholder={'0: dispositivo y estradiol\n8: retiro del dispositivo\n10: inseminación'} />
              <Boton texto="Crear protocolo" variante="secundario" onPress={async () => {
                const pasos = np.pasos.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^(\d+)\s*:\s*(.+)$/.exec(l); return m ? { dia: Number(m[1]), accion: m[2]!.trim() } : null; });
                if (!pasos.length || pasos.some((x) => !x)) return setMsg({ tipo: 'error', t: 'Escriba cada paso como "día: acción", por ejemplo "8: retiro del dispositivo".' });
                try { await api.post(`/fincas/${id}/protocolos-reproductivos`, { nombre: np.nombre, pasos }); setNp({ nombre: '', pasos: '' }); await ok('Protocolo creado.'); } catch (e) { fallo(e); }
              }} />
            </>}
            {editar && protos.length > 0 && <>
              <Opciones etiqueta="Iniciar protocolo" opciones={protos.map((p) => ({ valor: p.id, texto: p.nombre }))} valor={ap.protocolo} onCambio={(v) => setAp({ ...ap, protocolo: v })} />
              <Opciones etiqueta="En las hembras del lote" opciones={lotes.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={ap.lote} onCambio={(v) => setAp({ ...ap, lote: v })} />
              <Campo etiqueta="Día 0 (DD/MM/AAAA, vacío = hoy)" value={ap.inicio} onChangeText={(v) => setAp({ ...ap, inicio: v })} />
              <Boton texto="Iniciar" variante="secundario" onPress={async () => {
                const inicio = fechaIso(ap.inicio);
                if (inicio === 'invalida' || !ap.protocolo || !ap.lote) return setMsg({ tipo: 'error', t: 'Elija protocolo, lote y una fecha válida.' });
                try {
                  const l = await api.get<DetalleLote>(`/lotes/${ap.lote}`);
                  const hembras = l.animales.filter((a) => a.sexo === 'H').map((a) => a.id);
                  if (!hembras.length) return setMsg({ tipo: 'error', t: 'El lote no tiene hembras.' });
                  await api.post(`/protocolos-reproductivos/${ap.protocolo}/aplicar`, { animalIds: hembras, inicio: inicio ?? agenda?.hoy });
                  setAp({ protocolo: null, lote: null, inicio: '' }); await ok(`Protocolo iniciado en ${hembras.length} hembras: sus pasos aparecen en la agenda.`);
                } catch (e) { fallo(e); }
              }} />
            </>}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
