/** Ingresos adicionales (§16): leche, genética, semen, estiércol, arrendamiento, servicios; atribución opcional a lote, animal o potrero; anulación con motivo. Solo dirección (finanzas). Las ventas de animales vienen de Ventas. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { CONCEPTOS_INGRESO, NOMBRE_CONCEPTO_INGRESO, fechaDDMMAAAA, formatoMoneda, uuidv7, type ConceptoIngreso } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Animal, Lote, Potrero } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';
import { enviarOGuardar, MENSAJE_GUARDADO } from '../../../src/lib/cola';

interface Ingreso {
  id: string; fecha: string; concepto: string; descripcion: string; montoCentavos: number; cantidad: number | null; unidad: string | null; tercero: string | null;
  documento: string | null; atribucion: string | null; estado: string; anulacionMotivo: string | null; autor: string;
}
interface Resumen {
  desde: string; hasta: string; totalCentavos: number; ventasAnimalesCentavos: number; gastosVentaCentavos: number; animalesVendidos: number; otrosCentavos: number;
  porConcepto: { concepto: string; centavos: number; registros: number }[];
}
interface Tercero { id: string; tipo: string; nombre: string }
const UNIDADES = [{ valor: 'l', texto: 'Litros' }, { valor: 'kg', texto: 'Kg' }, { valor: 'dosis', texto: 'Dosis' }, { valor: 'unidad', texto: 'Unidades' }, { valor: 'ha', texto: 'Hectáreas' }, { valor: 'mes', texto: 'Meses' }, { valor: 'dia', texto: 'Días' }];
const UNIDAD_SUGERIDA: Partial<Record<ConceptoIngreso, string>> = { leche: 'l', semen: 'dosis', estiercol: 'kg', arrendamiento: 'mes', genetica: 'unidad' };
const pesos = (t: string) => { const v = Number(t.trim().replace(/\$|\s/g, '').replace(/\./g, '').replace(',', '.')); return t.trim() && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null; };
const vacio = { fecha: '', concepto: 'leche' as ConceptoIngreso, descripcion: '', monto: '', cantidad: '', unidad: 'l' as string | null, terceroId: null as string | null, documento: '',
  atribuir: 'ninguna' as 'ninguna' | 'lote' | 'animal' | 'potrero', loteId: null as string | null, potreroId: null as string | null, ide: '' };

export default function Ingresos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Ingreso[]>([]);
  const [res, setRes] = useState<Resumen | null>(null);
  const [terceros, setTerceros] = useState<Tercero[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [potreros, setPotreros] = useState<Potrero[]>([]);
  const [animales, setAnimales] = useState<Animal[]>([]);
  const [periodo, setPeriodo] = useState({ desde: '', hasta: '' });
  const [f, setF] = useState(vacio);
  const [opId, setOpId] = useState(uuidv7());
  const [anular, setAnular] = useState<{ id: string; motivo: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargarResumen = useCallback(async (p = periodo) => {
    const d = fechaIso(p.desde), h = fechaIso(p.hasta);
    if (d === 'invalida' || h === 'invalida') return setMsg({ tipo: 'error', t: 'Período: use DD/MM/AAAA.' });
    const q = [d ? `desde=${d}` : '', h ? `hasta=${h}` : ''].filter(Boolean).join('&');
    setRes(await api.get<Resumen>(`/fincas/${id}/ingresos/resumen${q ? `?${q}` : ''}`));
  }, [id, periodo]);
  const cargar = useCallback(async () => {
    try { setLista(await api.get<Ingreso[]>(`/fincas/${id}/ingresos`)); await cargarResumen(); } catch (e) { fallo(e); }
    try {
      setLotes((await api.get<Lote[]>(`/fincas/${id}/lotes`)).filter((l) => l.estado === 'activo'));
      setPotreros(await api.get<Potrero[]>(`/fincas/${id}/potreros`));
      setAnimales(await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`));
      setTerceros(await api.get<Tercero[]>(`/fincas/${id}/terceros`));
    } catch { /* catálogos opcionales */ }
  }, [id, cargarResumen]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'finanzas:leer')) return <Pantalla titulo="Ingresos"><Mensaje tipo="error">Su rol no permite ver los ingresos de esta finca.</Mensaje></Pantalla>;
  const editar = puede(me, id, 'finanzas:editar') && !finca?.archivada;

  const guardar = async () => {
    const fecha = fechaIso(f.fecha);
    if (fecha === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    const monto = pesos(f.monto);
    if (monto === null) return setMsg({ tipo: 'error', t: 'Indique el valor del ingreso en pesos.' });
    const cantidad = f.cantidad.trim() ? numero(f.cantidad) : null;
    if (f.cantidad.trim() && !cantidad) return setMsg({ tipo: 'error', t: 'La cantidad debe ser un número mayor que cero.' });
    let animalId: string | null = null;
    if (f.atribuir === 'animal') {
      const a = animales.find((x) => x.ide === f.ide.trim());
      if (!a) return setMsg({ tipo: 'error', t: `No hay un animal activo con IDE ${f.ide.trim() || '(vacío)'}.` });
      animalId = a.id;
    }
    try {
      const env = await enviarOGuardar(api, me.usuario.id, id, `/fincas/${id}/ingresos`, {
        operationId: opId, fecha: fecha ?? hoyLocal(), concepto: f.concepto, descripcion: f.descripcion.trim(), montoCentavos: monto,
        cantidad, unidad: cantidad ? f.unidad : null, terceroId: f.terceroId, documento: f.documento.trim() || null,
        loteId: f.atribuir === 'lote' ? f.loteId : null, potreroId: f.atribuir === 'potrero' ? f.potreroId : null, animalId,
      }, `Ingreso de ${formatoMoneda(monto)}: ${f.descripcion.trim()}`);
      setMsg(env.enviado ? { tipo: 'exito', t: `Ingreso de ${formatoMoneda(monto)} registrado.` } : { tipo: 'aviso', t: `Ingreso de ${formatoMoneda(monto)}. ${MENSAJE_GUARDADO}` });
      setF({ ...vacio, fecha: f.fecha, concepto: f.concepto, unidad: f.unidad }); setOpId(uuidv7());
      await cargar();
    } catch (e) { fallo(e); }
  };

  const resumen = res && (
    <Tarjeta>
      <Texto negrita>Ingresos del {fechaDDMMAAAA(res.desde)} al {fechaDDMMAAAA(res.hasta)}</Texto>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Desde (DD/MM/AAAA)" value={periodo.desde} onChangeText={(v) => setPeriodo({ ...periodo, desde: v })} placeholder="inicio del mes" /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Hasta (DD/MM/AAAA)" value={periodo.hasta} onChangeText={(v) => setPeriodo({ ...periodo, hasta: v })} placeholder="hoy" /></View>
        <Boton texto="Ver período" variante="secundario" onPress={() => cargarResumen().catch(fallo)} />
      </View>
      <Texto>Total: <Texto negrita>{formatoMoneda(res.totalCentavos)}</Texto></Texto>
      <Texto suave>Ventas de animales {formatoMoneda(res.ventasAnimalesCentavos)} ({res.animalesVendidos} animales) · otros ingresos {formatoMoneda(res.otrosCentavos)}</Texto>
      {res.gastosVentaCentavos > 0 && <Texto suave>Gastos de venta (se restan en la rentabilidad): {formatoMoneda(res.gastosVentaCentavos)}</Texto>}
      {res.porConcepto.map((c) => <Texto key={c.concepto}>{NOMBRE_CONCEPTO_INGRESO[c.concepto as ConceptoIngreso] ?? c.concepto}: {formatoMoneda(c.centavos)} ({c.registros})</Texto>)}
    </Tarjeta>
  );

  const form = editar && (
    <Tarjeta>
      <Texto negrita>Registrar ingreso</Texto>
      <Texto suave>Las ventas de animales se registran en Ventas; aquí van los demás ingresos.</Texto>
      <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
      <Opciones etiqueta="Concepto" opciones={CONCEPTOS_INGRESO.map((c) => ({ valor: c, texto: NOMBRE_CONCEPTO_INGRESO[c] }))} valor={f.concepto} onCambio={(v) => setF({ ...f, concepto: v, unidad: UNIDAD_SUGERIDA[v] ?? f.unidad })} />
      <Campo etiqueta="Descripción" value={f.descripcion} onChangeText={(v) => setF({ ...f, descripcion: v })} />
      <Campo etiqueta="Valor (COP)" value={f.monto} onChangeText={(v) => setF({ ...f, monto: v })} keyboardType="number-pad" />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 120 }}><Campo etiqueta="Cantidad (opcional)" value={f.cantidad} onChangeText={(v) => setF({ ...f, cantidad: v })} keyboardType="decimal-pad" /></View>
      </View>
      {f.cantidad.trim() !== '' && <Opciones etiqueta="Unidad" opciones={UNIDADES} valor={f.unidad} onCambio={(v) => setF({ ...f, unidad: v })} />}
      {terceros.length > 0 && <Opciones etiqueta="Cliente (opcional)" opciones={terceros.map((t) => ({ valor: t.id, texto: t.nombre }))} valor={f.terceroId} onCambio={(v) => setF({ ...f, terceroId: v === f.terceroId ? null : v })} />}
      <Campo etiqueta="Factura o documento (opcional)" value={f.documento} onChangeText={(v) => setF({ ...f, documento: v })} />
      <Opciones etiqueta="¿A qué se atribuye?" opciones={[{ valor: 'ninguna', texto: 'A la finca' }, { valor: 'lote', texto: 'Lote' }, { valor: 'animal', texto: 'Animal' }, { valor: 'potrero', texto: 'Potrero' }]} valor={f.atribuir} onCambio={(v) => setF({ ...f, atribuir: v })} />
      {f.atribuir === 'lote' && <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} ${l.nombre}` }))} valor={f.loteId} onCambio={(v) => setF({ ...f, loteId: v })} />}
      {f.atribuir === 'potrero' && <Opciones etiqueta="Potrero" opciones={potreros.map((p) => ({ valor: p.id, texto: `${p.codigo} ${p.nombre}` }))} valor={f.potreroId} onCambio={(v) => setF({ ...f, potreroId: v })} />}
      {f.atribuir === 'animal' && <Campo etiqueta="IDE del animal" value={f.ide} onChangeText={(v) => setF({ ...f, ide: v })} keyboardType="number-pad" />}
      <Boton texto="Registrar ingreso" onPress={guardar} />
    </Tarjeta>
  );

  const ingresos = (
    <Tarjeta>
      <Texto negrita>Ingresos de los últimos 365 días</Texto>
      {lista.length === 0 && <Texto suave>No hay ingresos registrados.</Texto>}
      {lista.map((c) => (
        <View key={c.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, opacity: c.estado === 'anulado' ? 0.6 : 1 }}>
          <Texto negrita>{fechaDDMMAAAA(c.fecha)} · {c.descripcion}: {formatoMoneda(c.montoCentavos)}{c.estado === 'anulado' ? ' (anulado)' : ''}</Texto>
          <Texto suave>{NOMBRE_CONCEPTO_INGRESO[c.concepto as ConceptoIngreso] ?? c.concepto}{c.cantidad ? ` · ${c.cantidad} ${c.unidad ?? ''}` : ''}{c.atribucion ? ` · ${c.atribucion}` : ''}{c.tercero ? ` · ${c.tercero}` : ''} · {c.autor}</Texto>
          {c.anulacionMotivo && <Texto suave>Motivo de anulación: {c.anulacionMotivo}</Texto>}
          {editar && c.estado === 'vigente' && (anular?.id === c.id
            ? <>
              <Campo etiqueta="Motivo de la anulación" value={anular.motivo} onChangeText={(v) => setAnular({ ...anular, motivo: v })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Boton texto="Confirmar anulación" variante="peligro" onPress={async () => { try { await api.post(`/ingresos/${c.id}/anular`, { motivo: anular.motivo.trim() }); setAnular(null); setMsg({ tipo: 'exito', t: 'Ingreso anulado.' }); await cargar(); } catch (e) { fallo(e); } }} />
                <Boton texto="Cancelar" variante="secundario" onPress={() => setAnular(null)} />
              </View>
            </>
            : <Boton texto="Anular" variante="secundario" onPress={() => setAnular({ id: c.id, motivo: '' })} />)}
        </View>
      ))}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Ingresos">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{resumen}{form}</View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{ingresos}</View>
      </View>
    </Pantalla>
  );
}
