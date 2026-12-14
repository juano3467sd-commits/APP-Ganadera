/** Costos de la finca (§14): registro con destino, clase y reparto; resumen del período sin duplicar consumos; participación de propietarios; anulación con motivo. Solo dirección (finanzas). */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import {
  CATEGORIAS_COSTO, DESTINOS_COSTO, NOMBRE_CATEGORIA_COSTO, NOMBRE_DESTINO_COSTO, NOMBRE_METODO_DISTRIBUCION, fechaDDMMAAAA, formatoMoneda, uuidv7,
  type CategoriaCosto, type DestinoCosto, type MetodoDistribucion,
} from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Animal, Lote, Potrero } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';
import { enviarOGuardar, MENSAJE_GUARDADO } from '../../../src/lib/cola';

interface Costo {
  id: string; fecha: string; categoria: string; clase: string; descripcion: string; montoCentavos: number; proveedor: string | null; documento: string | null;
  destino: string; destinoTexto: string; metodoDistribucion: string; animalesRepartidos: number; pagadoPor: string | null; estado: string; anulacionMotivo: string | null; autor: string;
}
interface Resumen {
  desde: string; hasta: string; totalCentavos: number; manualCentavos: number; alimentacionCentavos: number; sanidadCentavos: number; directoCentavos: number; indirectoCentavos: number;
  sinRepartirCentavos: number; comprasAnimalesCentavos: number; porCategoria: { categoria: string; centavos: number }[]; porLote: { loteId: string; codigo: string; nombre: string; centavos: number }[];
  propietarios: { id: string; nombre: string; porcentaje: number; parteCentavos: number; pagadoCentavos: number; saldoCentavos: number }[] | null; limitaciones: string[];
}
interface Participacion {
  vigente: { id: string; metodo: string; vigenteDesde: string; participantes: { id: string; nombre: string; porcentaje: number; montoCentavos: number | null }[] } | null;
  historial: { id: string; vigenteDesde: string; metodo: string; motivo: string | null; autor: string; participantes: string }[];
}
const SISTEMAS = [{ valor: 'cria', texto: 'Cría' }, { valor: 'levante', texto: 'Levante' }, { valor: 'ceba', texto: 'Ceba' }, { valor: 'mixto', texto: 'Mixto' }, { valor: 'otro', texto: 'Otro' }];
/** "1.500.000" o "1500000,50" (COP) → centavos. */
const pesos = (t: string) => { const v = Number(t.trim().replace(/\$|\s/g, '').replace(/\./g, '').replace(',', '.')); return t.trim() && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null; };
const metodosPara = (d: DestinoCosto): MetodoDistribucion[] =>
  d === 'animal' || d === 'potrero' || d === 'actividad' ? ['ninguno'] : d === 'lote' ? ['ninguno', 'animales', 'peso'] : ['ninguno', 'animales', 'peso', 'manual'];
const vacio = { fecha: '', categoria: 'mano_obra' as CategoriaCosto, clase: 'directo', descripcion: '', monto: '', proveedor: '', documento: '', destino: 'finca' as DestinoCosto,
  ide: '', loteId: null as string | null, potreroId: null as string | null, sistema: 'ceba', actividad: '', metodo: 'ninguno' as MetodoDistribucion, pagadoPorId: null as string | null,
  reparto: {} as Record<string, string> };

export default function Costos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Costo[]>([]);
  const [res, setRes] = useState<Resumen | null>(null);
  const [part, setPart] = useState<Participacion | null>(null);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [potreros, setPotreros] = useState<Potrero[]>([]);
  const [animales, setAnimales] = useState<Animal[]>([]);
  const [periodo, setPeriodo] = useState({ desde: '', hasta: '' });
  const [f, setF] = useState(vacio);
  const [opId, setOpId] = useState(uuidv7());
  const [anular, setAnular] = useState<{ id: string; motivo: string } | null>(null);
  const [np, setNp] = useState<{ desde: string; motivo: string; filas: { nombre: string; valor: string }[]; por: 'porcentaje' | 'monto' } | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargarResumen = useCallback(async (p = periodo) => {
    const d = fechaIso(p.desde), h = fechaIso(p.hasta);
    if (d === 'invalida' || h === 'invalida') return setMsg({ tipo: 'error', t: 'Período: use DD/MM/AAAA.' });
    const q = [d ? `desde=${d}` : '', h ? `hasta=${h}` : ''].filter(Boolean).join('&');
    setRes(await api.get<Resumen>(`/fincas/${id}/costos/resumen${q ? `?${q}` : ''}`));
  }, [id, periodo]);
  const cargar = useCallback(async () => {
    try {
      setLista(await api.get<Costo[]>(`/fincas/${id}/costos`));
      setPart(await api.get<Participacion>(`/fincas/${id}/participacion`));
      await cargarResumen();
    } catch (e) { fallo(e); }
    try {
      setLotes((await api.get<Lote[]>(`/fincas/${id}/lotes`)).filter((l) => l.estado === 'activo'));
      setPotreros(await api.get<Potrero[]>(`/fincas/${id}/potreros`));
      setAnimales(await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`));
    } catch { /* catálogos opcionales */ }
  }, [id, cargarResumen]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'finanzas:leer')) return <Pantalla titulo="Costos"><Mensaje tipo="error">Su rol no permite ver los costos de esta finca.</Mensaje></Pantalla>;
  const editar = puede(me, id, 'finanzas:editar') && !finca?.archivada;
  const participantes = part?.vigente?.participantes ?? [];

  const guardar = async () => {
    const fecha = fechaIso(f.fecha);
    if (fecha === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    const monto = pesos(f.monto);
    if (monto === null) return setMsg({ tipo: 'error', t: 'Indique el valor del costo en pesos.' });
    let animalId: string | null = null;
    if (f.destino === 'animal') {
      const a = animales.find((x) => x.ide === f.ide.trim());
      if (!a) return setMsg({ tipo: 'error', t: `No hay un animal activo con IDE ${f.ide.trim() || '(vacío)'}.` });
      animalId = a.id;
    }
    const repartoLotes = f.metodo === 'manual' ? Object.entries(f.reparto).map(([loteId, v]) => ({ loteId, porcentaje: numero(v) ?? 0 })).filter((x) => x.porcentaje > 0) : null;
    try {
      const env = await enviarOGuardar<{ animalesRepartidos: number; repetida: boolean }>(api, me.usuario.id, id, `/fincas/${id}/costos`, {
        operationId: opId, fecha: fecha ?? hoyLocal(), categoria: f.categoria, clase: f.clase, descripcion: f.descripcion.trim(), montoCentavos: monto,
        proveedor: f.proveedor.trim() || null, documento: f.documento.trim() || null, destino: f.destino, animalId,
        loteId: f.destino === 'lote' ? f.loteId : null, potreroId: f.destino === 'potrero' ? f.potreroId : null,
        sistema: f.destino === 'sistema' ? f.sistema : null, actividad: f.destino === 'actividad' ? f.actividad.trim() : null,
        metodoDistribucion: f.metodo, repartoLotes, pagadoPorId: f.pagadoPorId,
      }, `Costo de ${formatoMoneda(monto)}: ${f.descripcion.trim()}`);
      if (!env.enviado) { setMsg({ tipo: 'aviso', t: `Costo de ${formatoMoneda(monto)}. ${MENSAJE_GUARDADO}` }); setF({ ...vacio, fecha: f.fecha }); setOpId(uuidv7()); return; }
      const r = env.r;
      setMsg({ tipo: 'exito', t: `Costo de ${formatoMoneda(monto)} registrado${r.animalesRepartidos ? `, repartido entre ${r.animalesRepartidos} animales` : ''}.` });
      setF({ ...vacio, fecha: f.fecha }); setOpId(uuidv7());
      await cargar();
    } catch (e) { fallo(e); }
  };

  const resumen = res && (
    <Tarjeta>
      <Texto negrita>Resumen del {fechaDDMMAAAA(res.desde)} al {fechaDDMMAAAA(res.hasta)}</Texto>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Desde (DD/MM/AAAA)" value={periodo.desde} onChangeText={(v) => setPeriodo({ ...periodo, desde: v })} placeholder="inicio del mes" /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Hasta (DD/MM/AAAA)" value={periodo.hasta} onChangeText={(v) => setPeriodo({ ...periodo, hasta: v })} placeholder="hoy" /></View>
        <Boton texto="Ver período" variante="secundario" onPress={() => cargarResumen().catch(fallo)} />
      </View>
      <Texto>Total: <Texto negrita>{formatoMoneda(res.totalCentavos)}</Texto></Texto>
      <Texto suave>Registrados aquí {formatoMoneda(res.manualCentavos)} · alimentación {formatoMoneda(res.alimentacionCentavos)} · sanidad {formatoMoneda(res.sanidadCentavos)}</Texto>
      <Texto suave>Directos {formatoMoneda(res.directoCentavos)} · indirectos {formatoMoneda(res.indirectoCentavos)}{res.sinRepartirCentavos ? ` · sin repartir entre animales ${formatoMoneda(res.sinRepartirCentavos)}` : ''}</Texto>
      {res.comprasAnimalesCentavos > 0 && <Texto suave>Compras de animales del período (aparte, no suman al total): {formatoMoneda(res.comprasAnimalesCentavos)}</Texto>}
      {res.porCategoria.length > 0 && <Texto negrita>Por categoría</Texto>}
      {res.porCategoria.map((c) => <Texto key={c.categoria}>{NOMBRE_CATEGORIA_COSTO[c.categoria as CategoriaCosto] ?? c.categoria}: {formatoMoneda(c.centavos)}</Texto>)}
      {res.porLote.length > 0 && <Texto negrita>Por lote</Texto>}
      {res.porLote.map((l) => <Texto key={l.loteId}>{l.codigo} {l.nombre}: {formatoMoneda(l.centavos)}</Texto>)}
      {res.propietarios && <>
        <Texto negrita>Propietarios (costos registrados aquí)</Texto>
        {res.propietarios.map((p) => (
          <Texto key={p.id}>{p.nombre} ({p.porcentaje} %): le corresponde {formatoMoneda(p.parteCentavos)}, pagó {formatoMoneda(p.pagadoCentavos)} · {p.saldoCentavos >= 0 ? `a favor ${formatoMoneda(p.saldoCentavos)}` : `debe ${formatoMoneda(-p.saldoCentavos)}`}</Texto>
        ))}
      </>}
      {res.limitaciones.map((l) => <Texto key={l} suave>ⓘ {l}</Texto>)}
    </Tarjeta>
  );

  const form = editar && (
    <Tarjeta>
      <Texto negrita>Registrar costo</Texto>
      <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
      <Opciones etiqueta="Categoría" opciones={CATEGORIAS_COSTO.map((c) => ({ valor: c, texto: NOMBRE_CATEGORIA_COSTO[c] }))} valor={f.categoria} onCambio={(v) => setF({ ...f, categoria: v })} />
      <Opciones etiqueta="Clase" opciones={[{ valor: 'directo', texto: 'Directo' }, { valor: 'indirecto', texto: 'Indirecto' }]} valor={f.clase} onCambio={(v) => setF({ ...f, clase: v })} />
      <Campo etiqueta="Descripción" value={f.descripcion} onChangeText={(v) => setF({ ...f, descripcion: v })} />
      <Campo etiqueta="Valor (COP)" value={f.monto} onChangeText={(v) => setF({ ...f, monto: v })} keyboardType="number-pad" />
      <Campo etiqueta="Proveedor (opcional)" value={f.proveedor} onChangeText={(v) => setF({ ...f, proveedor: v })} />
      <Campo etiqueta="Factura o documento (opcional)" value={f.documento} onChangeText={(v) => setF({ ...f, documento: v })} />
      <Opciones etiqueta="¿A qué se carga?" opciones={DESTINOS_COSTO.map((d) => ({ valor: d, texto: NOMBRE_DESTINO_COSTO[d] }))} valor={f.destino} onCambio={(v) => setF({ ...f, destino: v, metodo: 'ninguno' })} />
      {f.destino === 'animal' && <Campo etiqueta="IDE del animal" value={f.ide} onChangeText={(v) => setF({ ...f, ide: v })} keyboardType="number-pad" />}
      {f.destino === 'lote' && <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} ${l.nombre}` }))} valor={f.loteId} onCambio={(v) => setF({ ...f, loteId: v })} />}
      {f.destino === 'potrero' && <Opciones etiqueta="Potrero" opciones={potreros.map((p) => ({ valor: p.id, texto: `${p.codigo} ${p.nombre}` }))} valor={f.potreroId} onCambio={(v) => setF({ ...f, potreroId: v })} />}
      {f.destino === 'sistema' && <Opciones etiqueta="Sistema productivo" opciones={SISTEMAS} valor={f.sistema} onCambio={(v) => setF({ ...f, sistema: v })} />}
      {f.destino === 'actividad' && <Campo etiqueta="Actividad" value={f.actividad} onChangeText={(v) => setF({ ...f, actividad: v })} placeholder="Ej.: arreglo de cercas" />}
      {metodosPara(f.destino).length > 1 && <Opciones etiqueta="Reparto entre animales" opciones={metodosPara(f.destino).map((m) => ({ valor: m, texto: NOMBRE_METODO_DISTRIBUCION[m] }))} valor={f.metodo} onCambio={(v) => setF({ ...f, metodo: v })} />}
      {f.metodo === 'manual' && <>
        <Texto suave>Porcentaje de cada lote (deben sumar 100 %). Dentro de cada lote se reparte por partes iguales.</Texto>
        {lotes.map((l) => <Campo key={l.id} etiqueta={`% lote ${l.codigo}`} value={f.reparto[l.id] ?? ''} onChangeText={(v) => setF({ ...f, reparto: { ...f.reparto, [l.id]: v } })} keyboardType="decimal-pad" />)}
      </>}
      {participantes.length > 0 && <Opciones etiqueta="¿Quién lo pagó? (opcional)" opciones={participantes.map((p) => ({ valor: p.id, texto: p.nombre }))} valor={f.pagadoPorId} onCambio={(v) => setF({ ...f, pagadoPorId: v === f.pagadoPorId ? null : v })} />}
      <Boton texto="Registrar costo" onPress={guardar} />
    </Tarjeta>
  );

  const costos = (
    <Tarjeta>
      <Texto negrita>Costos de los últimos 90 días</Texto>
      {lista.length === 0 && <Texto suave>No hay costos registrados.</Texto>}
      {lista.map((c) => (
        <View key={c.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, opacity: c.estado === 'anulado' ? 0.6 : 1 }}>
          <Texto negrita>{fechaDDMMAAAA(c.fecha)} · {c.descripcion}: {formatoMoneda(c.montoCentavos)}{c.estado === 'anulado' ? ' (anulado)' : ''}</Texto>
          <Texto suave>{NOMBRE_CATEGORIA_COSTO[c.categoria as CategoriaCosto] ?? c.categoria} · {c.clase} · {c.destinoTexto}{c.animalesRepartidos ? ` · repartido entre ${c.animalesRepartidos} animales` : ''}{c.pagadoPor ? ` · pagó ${c.pagadoPor}` : ''}{c.proveedor ? ` · ${c.proveedor}` : ''} · {c.autor}</Texto>
          {c.anulacionMotivo && <Texto suave>Motivo de anulación: {c.anulacionMotivo}</Texto>}
          {editar && c.estado === 'vigente' && (anular?.id === c.id
            ? <>
              <Campo etiqueta="Motivo de la anulación" value={anular.motivo} onChangeText={(v) => setAnular({ ...anular, motivo: v })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Boton texto="Confirmar anulación" variante="peligro" onPress={async () => { try { await api.post(`/costos/${c.id}/anular`, { motivo: anular.motivo.trim() }); setAnular(null); setMsg({ tipo: 'exito', t: 'Costo anulado.' }); await cargar(); } catch (e) { fallo(e); } }} />
                <Boton texto="Cancelar" variante="secundario" onPress={() => setAnular(null)} />
              </View>
            </>
            : <Boton texto="Anular" variante="secundario" onPress={() => setAnular({ id: c.id, motivo: '' })} />)}
        </View>
      ))}
    </Tarjeta>
  );

  const participacion = (
    <Tarjeta>
      <Texto negrita>Participación de propietarios</Texto>
      {!part?.vigente && <Texto suave>No está definida. Sirve para calcular la parte de los gastos que le corresponde a cada socio.</Texto>}
      {part?.vigente && <>
        <Texto suave>Vigente desde {fechaDDMMAAAA(part.vigente.vigenteDesde)}</Texto>
        {part.vigente.participantes.map((p) => <Texto key={p.id}>{p.nombre}: {p.porcentaje} %{p.montoCentavos !== null ? ` (aporte ${formatoMoneda(p.montoCentavos)})` : ''}</Texto>)}
      </>}
      {part && part.historial.length > 1 && <Texto suave>Cambios anteriores: {part.historial.slice(1).map((h) => `${fechaDDMMAAAA(h.vigenteDesde)} (${h.participantes})`).join('; ')}</Texto>}
      {editar && !np && <Boton texto={part?.vigente ? 'Cambiar participación' : 'Definir participación'} variante="secundario" onPress={() => setNp({ desde: '', motivo: '', por: 'porcentaje', filas: [{ nombre: '', valor: '' }, { nombre: '', valor: '' }] })} />}
      {np && <>
        <Opciones etiqueta="Definir por" opciones={[{ valor: 'porcentaje', texto: 'Porcentaje' }, { valor: 'monto', texto: 'Monto aportado' }]} valor={np.por} onCambio={(v) => setNp({ ...np, por: v })} />
        {np.filas.map((r, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <View style={{ flex: 2, minWidth: 140 }}><Campo etiqueta={`Participante ${i + 1}`} value={r.nombre} onChangeText={(v) => setNp({ ...np, filas: np.filas.map((x, j) => (j === i ? { ...x, nombre: v } : x)) })} /></View>
            <View style={{ flex: 1, minWidth: 100 }}><Campo etiqueta={np.por === 'porcentaje' ? '%' : 'Aporte (COP)'} value={r.valor} onChangeText={(v) => setNp({ ...np, filas: np.filas.map((x, j) => (j === i ? { ...x, valor: v } : x)) })} keyboardType="decimal-pad" /></View>
          </View>
        ))}
        <Boton texto="Agregar participante" variante="secundario" onPress={() => setNp({ ...np, filas: [...np.filas, { nombre: '', valor: '' }] })} />
        <Campo etiqueta="Vigente desde (DD/MM/AAAA)" value={np.desde} onChangeText={(v) => setNp({ ...np, desde: v })} />
        <Campo etiqueta="Motivo (opcional)" value={np.motivo} onChangeText={(v) => setNp({ ...np, motivo: v })} />
        <Boton texto="Guardar participación" onPress={async () => {
          const d = fechaIso(np.desde);
          if (!d || d === 'invalida') return setMsg({ tipo: 'error', t: 'Indique desde cuándo rige (DD/MM/AAAA).' });
          const filas = np.filas.filter((r) => r.nombre.trim());
          try {
            await api.post(`/fincas/${id}/participacion`, {
              vigenteDesde: d, motivo: np.motivo.trim() || null,
              participantes: filas.map((r) => (np.por === 'porcentaje' ? { nombre: r.nombre.trim(), porcentaje: numero(r.valor) } : { nombre: r.nombre.trim(), montoCentavos: pesos(r.valor) })),
            });
            setNp(null); setMsg({ tipo: 'exito', t: 'Participación guardada.' }); await cargar();
          } catch (e) { fallo(e); }
        }} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setNp(null)} />
      </>}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Costos">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Texto suave>Los consumos de alimentación y sanidad ya tienen su costo y entran al resumen solos: no los registre otra vez aquí.</Texto>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {resumen}
          {form}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {costos}
          {participacion}
        </View>
      </View>
    </Pantalla>
  );
}
