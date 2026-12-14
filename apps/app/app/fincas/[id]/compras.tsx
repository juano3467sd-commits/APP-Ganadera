/** Compras de animales (§15): vendedor, precio por kg vivo, arroba o total, transporte y otros gastos repartidos, alta de los animales comprados y anulación controlada. Solo dirección. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import {
  NOMBRE_MODALIDAD_PRECIO, NOMBRE_TIPO_TERCERO, TIPOS_TERCERO, fechaDDMMAAAA, formatoMoneda, formatoNumero, uuidv7, valorarAnimales,
  type ModalidadPrecio, type TipoTercero,
} from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Lote } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Tercero { id: string; tipo: string; nombre: string; telefono: string | null }
interface Compra {
  id: string; fecha: string; vendedor: string; vendedorTipo: string; modalidad: string; precioUnitarioCentavos: number | null; totalAnimalesCentavos: number;
  transporteCentavos: number; otrosGastosCentavos: number; totalCentavos: number; animales: number; pesoTotalKg: number | null; documento: string | null; lote: string | null;
  estado: string; anulacionMotivo: string | null; autor: string;
}
interface DetalleCompra extends Compra {
  otrosGastosDetalle: string | null; observaciones: string | null; puedeAnular: boolean;
  detalle: { animalId: string; ide: string | null; idv: string | null; sexo: string; estado: string; pesoKg: number | null; precioCentavos: number; gastosCentavos: number; costoCentavos: number }[];
}
interface FilaAnimal { ide: string; idv: string; sexo: 'M' | 'H'; peso: string }
/** "1.500.000" o "9.500" (COP) → centavos; vacío → 0 si `cero`. */
const pesos = (t: string, cero = false) => { const s = t.trim(); if (!s) return cero ? 0 : null; const v = Number(s.replace(/\$|\s/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null; };
const filaVacia = (): FilaAnimal => ({ ide: '', idv: '', sexo: 'M', peso: '' });
const formVacio = { fecha: '', terceroId: null as string | null, modalidad: 'kg' as ModalidadPrecio, precio: '', transporte: '', otros: '', otrosDetalle: '', documento: '', loteId: null as string | null, observaciones: '' };

export default function Compras() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Compra[]>([]);
  const [terceros, setTerceros] = useState<Tercero[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [sel, setSel] = useState<DetalleCompra | null>(null);
  const [f, setF] = useState(formVacio);
  const [filas, setFilas] = useState<FilaAnimal[]>([filaVacia()]);
  const [nt, setNt] = useState<{ tipo: TipoTercero; nombre: string; telefono: string } | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [opId, setOpId] = useState(uuidv7());
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargar = useCallback(async () => {
    try {
      setLista(await api.get<Compra[]>(`/fincas/${id}/compras-animales`));
      setTerceros(await api.get<Tercero[]>(`/fincas/${id}/terceros`));
    } catch (e) { fallo(e); }
    try { setLotes((await api.get<Lote[]>(`/fincas/${id}/lotes`)).filter((l) => l.estado === 'activo')); } catch { /* opcional */ }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'compras_ventas:leer')) return <Pantalla titulo="Compras"><Mensaje tipo="error">Su rol no permite ver las compras de esta finca.</Mensaje></Pantalla>;
  const editar = puede(me, id, 'compras_ventas:editar') && puede(me, id, 'animales:editar') && !finca?.archivada;
  const abrir = async (cid: string) => { try { setSel(await api.get<DetalleCompra>(`/compras-animales/${cid}`)); setMotivo(null); } catch (e) { fallo(e); } };

  // Vista previa con la misma regla del servidor (paquete de dominio).
  const unit = f.modalidad === 'total' ? null : pesos(f.precio);
  const total = f.modalidad === 'total' ? pesos(f.precio) : null;
  const gastos = (pesos(f.transporte, true) ?? 0) + (pesos(f.otros, true) ?? 0);
  const previa = f.precio.trim() ? valorarAnimales({ modalidad: f.modalidad, precioUnitarioCentavos: unit, precioTotalCentavos: total, pesosKg: filas.map((x) => numero(x.peso)), gastosCentavos: gastos }) : null;

  const guardar = async () => {
    const fecha = fechaIso(f.fecha);
    if (fecha === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    if (!f.terceroId) return setMsg({ tipo: 'error', t: 'Elija el vendedor.' });
    if (!previa || 'error' in previa) return setMsg({ tipo: 'error', t: previa && 'error' in previa ? previa.error : 'Indique el precio.' });
    const tr = pesos(f.transporte, true), ot = pesos(f.otros, true);
    if (tr === null || ot === null) return setMsg({ tipo: 'error', t: 'Revise los valores de transporte y otros gastos.' });
    setEnviando(true);
    try {
      const r = await api.post<{ id: string; animales: { ide: string | null }[]; totalCentavos: number; advertencias: string[] }>(`/fincas/${id}/compras-animales`, {
        operationId: opId, fecha: fecha ?? hoyLocal(), terceroId: f.terceroId, modalidad: f.modalidad, precioUnitarioCentavos: unit, precioTotalCentavos: total,
        transporteCentavos: tr, otrosGastosCentavos: ot, otrosGastosDetalle: f.otrosDetalle.trim() || null, documento: f.documento.trim() || null,
        loteId: f.loteId, observaciones: f.observaciones.trim() || null,
        animales: filas.map((x) => ({ ide: x.ide.trim() || null, idv: x.idv.trim() || null, sexo: x.sexo, pesoKg: numero(x.peso) })),
      });
      setMsg({ tipo: r.advertencias.length ? 'aviso' : 'exito', t: `Compra registrada: ${r.animales.length} animal${r.animales.length === 1 ? '' : 'es'} por ${formatoMoneda(r.totalCentavos)}.${r.advertencias.length ? ` ${r.advertencias.join(' ')}` : ''}` });
      setF({ ...formVacio, terceroId: f.terceroId }); setFilas([filaVacia()]); setOpId(uuidv7());
      await cargar(); await abrir(r.id);
    } catch (e) { fallo(e); } finally { setEnviando(false); }
  };

  const form = editar && (
    <Tarjeta>
      <Texto negrita>Registrar compra de animales</Texto>
      <Opciones etiqueta="Vendedor" opciones={terceros.map((t) => ({ valor: t.id, texto: `${t.nombre} (${NOMBRE_TIPO_TERCERO[t.tipo as TipoTercero] ?? t.tipo})` }))} valor={f.terceroId} onCambio={(v) => setF({ ...f, terceroId: v })} />
      {!nt && <Boton texto="Nuevo vendedor" variante="secundario" onPress={() => setNt({ tipo: 'persona', nombre: '', telefono: '' })} />}
      {nt && <>
        <Opciones etiqueta="Tipo de vendedor" opciones={TIPOS_TERCERO.map((t) => ({ valor: t, texto: NOMBRE_TIPO_TERCERO[t] }))} valor={nt.tipo} onCambio={(v) => setNt({ ...nt, tipo: v })} />
        <Campo etiqueta="Nombre del vendedor" value={nt.nombre} onChangeText={(v) => setNt({ ...nt, nombre: v })} />
        <Campo etiqueta="Teléfono (opcional)" value={nt.telefono} onChangeText={(v) => setNt({ ...nt, telefono: v })} keyboardType="phone-pad" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Boton texto="Guardar vendedor" variante="secundario" onPress={async () => {
            try { const t = await api.post<Tercero>(`/fincas/${id}/terceros`, { tipo: nt.tipo, nombre: nt.nombre.trim(), telefono: nt.telefono.trim() || null }); setTerceros([...terceros, t]); setF({ ...f, terceroId: t.id }); setNt(null); }
            catch (e) { fallo(e); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setNt(null)} />
        </View>
      </>}
      <Campo etiqueta="Fecha de la compra (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
      <Opciones etiqueta="Forma de precio" opciones={(Object.keys(NOMBRE_MODALIDAD_PRECIO) as ModalidadPrecio[]).map((m) => ({ valor: m, texto: NOMBRE_MODALIDAD_PRECIO[m] }))} valor={f.modalidad} onCambio={(v) => setF({ ...f, modalidad: v })} />
      <Campo etiqueta={f.modalidad === 'kg' ? 'Precio por kilogramo (COP)' : f.modalidad === 'arroba' ? 'Precio por arroba (COP)' : 'Precio total de los animales (COP)'} value={f.precio} onChangeText={(v) => setF({ ...f, precio: v })} keyboardType="number-pad" />
      <Campo etiqueta="Transporte (COP, opcional)" value={f.transporte} onChangeText={(v) => setF({ ...f, transporte: v })} keyboardType="number-pad" />
      <Campo etiqueta="Otros gastos (COP, opcional)" value={f.otros} onChangeText={(v) => setF({ ...f, otros: v })} keyboardType="number-pad" ayuda="Comisión, guía de movilización, etc. Se reparten entre los animales según su precio." />
      {!!f.otros.trim() && <Campo etiqueta="Detalle de otros gastos" value={f.otrosDetalle} onChangeText={(v) => setF({ ...f, otrosDetalle: v })} />}
      <Campo etiqueta="Factura o documento (opcional)" value={f.documento} onChangeText={(v) => setF({ ...f, documento: v })} />
      {lotes.length > 0 && <Opciones etiqueta="Lote de destino (opcional)" opciones={lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} ${l.nombre}` }))} valor={f.loteId} onCambio={(v) => setF({ ...f, loteId: v === f.loteId ? null : v })} />}
      <Texto negrita>Animales ({filas.length})</Texto>
      <Texto suave>El IDE se puede completar después; sin IDE el animal no se pesa ni entra al lote.</Texto>
      {filas.map((x, i) => (
        <View key={i} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6 }}>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 90 }}><Campo etiqueta={`IDE animal ${i + 1}`} value={x.ide} onChangeText={(v) => setFilas(filas.map((y, j) => (j === i ? { ...y, ide: v } : y)))} autoCapitalize="characters" /></View>
            <View style={{ flex: 1, minWidth: 90 }}><Campo etiqueta={`Peso kg animal ${i + 1}`} value={x.peso} onChangeText={(v) => setFilas(filas.map((y, j) => (j === i ? { ...y, peso: v } : y)))} keyboardType="decimal-pad" /></View>
          </View>
          <Opciones opciones={[{ valor: 'M', texto: 'Macho' }, { valor: 'H', texto: 'Hembra' }]} valor={x.sexo} onCambio={(v) => setFilas(filas.map((y, j) => (j === i ? { ...y, sexo: v } : y)))} />
          {filas.length > 1 && <Boton texto={`Quitar animal ${i + 1}`} variante="secundario" onPress={() => setFilas(filas.filter((_, j) => j !== i))} />}
        </View>
      ))}
      <Boton texto="Agregar animal" variante="secundario" onPress={() => setFilas([...filas, { ...filaVacia(), sexo: filas[filas.length - 1]?.sexo ?? 'M' }])} />
      {previa && ('error' in previa
        ? <Texto suave>⚠ {previa.error}</Texto>
        : <Tarjeta>
          <Texto>Animales: <Texto negrita>{formatoMoneda(previa.totalAnimalesCentavos)}</Texto>{previa.gastosCentavos ? ` + gastos ${formatoMoneda(previa.gastosCentavos)}` : ''}</Texto>
          <Texto>Total de la compra: <Texto negrita>{formatoMoneda(previa.totalCentavos)}</Texto></Texto>
          {previa.pesoTotalKg !== null && <Texto suave>{formatoNumero(previa.pesoTotalKg, 1)} kg en total · costo efectivo {formatoMoneda(previa.precioKgEfectivoCentavos ?? 0)} por kg</Texto>}
        </Tarjeta>)}
      <Boton texto="Registrar compra" onPress={guardar} cargando={enviando} />
    </Tarjeta>
  );

  const listado = (
    <Tarjeta>
      <Texto negrita>Compras del último año</Texto>
      {lista.length === 0 && <Texto suave>No hay compras registradas.</Texto>}
      {lista.map((c) => (
        <Pressable key={c.id} accessibilityRole="button" onPress={() => abrir(c.id)}>
          <View style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, backgroundColor: sel?.id === c.id ? '#eef5ef' : undefined, opacity: c.estado === 'anulada' ? 0.6 : 1 }}>
            <Texto negrita>{fechaDDMMAAAA(c.fecha)} · {c.vendedor}: {formatoMoneda(c.totalCentavos)}{c.estado === 'anulada' ? ' (anulada)' : ''}</Texto>
            <Texto suave>{c.animales} animal{c.animales === 1 ? '' : 'es'}{c.pesoTotalKg ? ` · ${formatoNumero(c.pesoTotalKg, 1)} kg` : ''} · {NOMBRE_MODALIDAD_PRECIO[c.modalidad as ModalidadPrecio]}{c.lote ? ` · lote ${c.lote}` : ''}</Texto>
          </View>
        </Pressable>
      ))}
    </Tarjeta>
  );

  const detalle = sel && (
    <Tarjeta>
      <Texto negrita>Compra del {fechaDDMMAAAA(sel.fecha)} a {sel.vendedor}</Texto>
      <Texto>{NOMBRE_MODALIDAD_PRECIO[sel.modalidad as ModalidadPrecio]}{sel.precioUnitarioCentavos ? `: ${formatoMoneda(sel.precioUnitarioCentavos)} por ${sel.modalidad === 'kg' ? 'kg' : 'arroba'}` : ''}</Texto>
      <Texto>Animales {formatoMoneda(sel.totalAnimalesCentavos)} · transporte {formatoMoneda(sel.transporteCentavos)} · otros {formatoMoneda(sel.otrosGastosCentavos)}{sel.otrosGastosDetalle ? ` (${sel.otrosGastosDetalle})` : ''}</Texto>
      <Texto>Total: <Texto negrita>{formatoMoneda(sel.totalCentavos)}</Texto></Texto>
      <Texto suave>{sel.documento ? `Documento ${sel.documento} · ` : ''}Registró {sel.autor}</Texto>
      {sel.anulacionMotivo && <Texto>Anulada: {sel.anulacionMotivo}</Texto>}
      {sel.detalle.map((d) => (
        <View key={d.animalId} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 4, marginTop: 4 }}>
          <Texto>{d.ide ?? `Sin IDE${d.idv ? ` (${d.idv})` : ''}`} · {d.sexo === 'H' ? 'Hembra' : 'Macho'}{d.pesoKg ? ` · ${formatoNumero(d.pesoKg, 1)} kg` : ''}{d.estado !== 'activo' ? ` · ${d.estado}` : ''}</Texto>
          <Texto suave>Precio {formatoMoneda(d.precioCentavos)} + gastos {formatoMoneda(d.gastosCentavos)} = {formatoMoneda(d.costoCentavos)}</Texto>
        </View>
      ))}
      {sel.puedeAnular && (motivo === null
        ? <Boton texto="Anular compra" variante="secundario" onPress={() => setMotivo('')} />
        : <>
          <Texto suave>Solo se anula si los animales no tienen registros después de la compra. Quedan inactivos con el motivo; no se borran.</Texto>
          <Campo etiqueta="Motivo de la anulación" value={motivo} onChangeText={setMotivo} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Boton texto="Confirmar anulación" variante="peligro" onPress={async () => { try { await api.post(`/compras-animales/${sel.id}/anular`, { motivo: motivo.trim() }); setMsg({ tipo: 'exito', t: 'Compra anulada.' }); await cargar(); await abrir(sel.id); } catch (e) { fallo(e); } }} />
            <Boton texto="Cancelar" variante="secundario" onPress={() => setMotivo(null)} />
          </View>
        </>)}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Compras de animales">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{form}</View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {detalle}
          {listado}
        </View>
      </View>
    </Pantalla>
  );
}
