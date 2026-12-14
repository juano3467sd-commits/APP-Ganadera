/** Ventas de animales (§15): programar o confirmar, verificación sanitaria y de movimientos, autorización excepcional, transporte, peso y precio por animal, margen. Solo dirección. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import {
  NOMBRE_MODALIDAD_PRECIO, NOMBRE_TIPO_TERCERO, TIPOS_TERCERO, fechaDDMMAAAA, formatoMoneda, formatoNumero, uuidv7, valorarAnimales,
  type ModalidadPrecio, type TipoTercero,
} from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Animal, Lote } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Casilla, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Tercero { id: string; tipo: string; nombre: string }
interface Venta {
  id: string; estado: string; comprador: string; compradorTipo: string; fechaPrevista: string | null; fecha: string | null; animales: number; pesoTotalKg: number | null;
  modalidad: string | null; totalCentavos: number | null; gastosCentavos: number | null; excepcionSanitaria: boolean; autor: string; version: number;
}
interface DetalleVenta extends Venta {
  documento: string | null; gastosDetalle: string | null; precioUnitarioCentavos: number | null; cancelacionMotivo: string | null; puedeConfirmar: boolean;
  transporte: { entrega: string | null; transportador: string | null; conductor: string | null; conductorTelefono: string | null; vehiculo: string | null; placa: string | null; destino: string | null };
  excepcion: { motivo: string; aprobadaPor: string } | null;
  resultado: { ingresoCentavos: number; gastosCentavos: number; costoCompraCentavos: number; costoOperacionCentavos: number; margenCentavos: number; animalesSinCompra: number } | null;
  detalle: { animalId: string; ide: string | null; lote: string | null; pesoKg: number | null; ultimoPesoKg: number | null; precioCentavos: number | null; gastosCentavos: number | null; costoCompraCentavos: number | null; costoOperacionCentavos: number | null; margenCentavos: number | null }[];
}
interface Verificacion { animalId: string; ide: string | null; bloqueos: string[]; autorizables: string[]; advertencias: string[] }
interface Elegido { id: string; ide: string; ultimoPesoKg: number | null }
const ESTADO: Record<string, string> = { programada: 'Programada', confirmada: 'Vendida', cancelada: 'Cancelada' };
const pesos = (t: string, cero = false) => { const s = t.trim(); if (!s) return cero ? 0 : null; const v = Number(s.replace(/\$|\s/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null; };
const confVacia = { fecha: '', modalidad: 'kg' as ModalidadPrecio, precio: '', gastos: '', gastosDetalle: '', entrega: 'despacho' as 'despacho' | 'en_finca', conductor: '', placa: '', destino: '', transportador: '', vehiculo: '', telefono: '', excepcion: '', documento: '' };

export default function Ventas() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [lista, setLista] = useState<Venta[]>([]);
  const [terceros, setTerceros] = useState<Tercero[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [activos, setActivos] = useState<Animal[]>([]);
  const [sel, setSel] = useState<DetalleVenta | null>(null);
  // Formulario: nueva venta o confirmación de una programada (`programadaId`).
  const [programadaId, setProgramadaId] = useState<string | null>(null);
  const [compradorId, setCompradorId] = useState<string | null>(null);
  const [nt, setNt] = useState<{ tipo: TipoTercero; nombre: string } | null>(null);
  const [loteId, setLoteId] = useState<string | null>(null);
  const [delLote, setDelLote] = useState<Elegido[]>([]);
  const [elegidos, setElegidos] = useState<Elegido[]>([]);
  const [ide, setIde] = useState('');
  const [ver, setVer] = useState<Verificacion[] | null>(null);
  const [accion, setAccion] = useState<'confirmar' | 'programar'>('confirmar');
  const [fechaPrevista, setFechaPrevista] = useState('');
  const [c, setC] = useState(confVacia);
  const [pesosAnimal, setPesosAnimal] = useState<Record<string, string>>({});
  const [cancelar, setCancelar] = useState<string | null>(null);
  const [opId, setOpId] = useState(uuidv7());
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargar = useCallback(async () => {
    try {
      setLista(await api.get<Venta[]>(`/fincas/${id}/ventas`));
      setTerceros(await api.get<Tercero[]>(`/fincas/${id}/terceros`));
    } catch (e) { fallo(e); }
    try {
      setLotes((await api.get<Lote[]>(`/fincas/${id}/lotes`)).filter((l) => l.estado === 'activo'));
      setActivos((await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`)).filter((a) => a.ide));
    } catch { /* opcional */ }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'compras_ventas:leer')) return <Pantalla titulo="Ventas"><Mensaje tipo="error">Su rol no permite ver las ventas de esta finca.</Mensaje></Pantalla>;
  const editar = puede(me, id, 'compras_ventas:editar') && !finca?.archivada;
  const aprueba = puede(me, id, 'compras_ventas:aprobar');
  const abrir = async (vid: string) => { try { setSel(await api.get<DetalleVenta>(`/ventas/${vid}`)); setCancelar(null); } catch (e) { fallo(e); } };
  const limpiar = () => { setProgramadaId(null); setElegidos([]); setVer(null); setC(confVacia); setPesosAnimal({}); setFechaPrevista(''); setOpId(uuidv7()); setAccion('confirmar'); };
  const alternar = (a: Elegido) => { setVer(null); setElegidos(elegidos.some((x) => x.id === a.id) ? elegidos.filter((x) => x.id !== a.id) : [...elegidos, a]); };
  const comprador = terceros.find((t) => t.id === compradorId);

  const verificar = async () => {
    if (!elegidos.length) return setMsg({ tipo: 'error', t: 'Elija los animales.' });
    try { setVer(await api.post<Verificacion[]>(`/fincas/${id}/ventas/verificar`, { animalIds: elegidos.map((a) => a.id), terceroId: compradorId })); } catch (e) { fallo(e); }
  };
  const hayAutorizables = !!ver?.some((v) => v.autorizables.length);
  const hayBloqueos = !!ver?.some((v) => v.bloqueos.length);
  const unit = c.modalidad === 'total' ? null : pesos(c.precio);
  const total = c.modalidad === 'total' ? pesos(c.precio) : null;
  const previa = c.precio.trim() && elegidos.length ? valorarAnimales({ modalidad: c.modalidad, precioUnitarioCentavos: unit, precioTotalCentavos: total, pesosKg: elegidos.map((a) => numero(pesosAnimal[a.id] ?? '')), gastosCentavos: pesos(c.gastos, true) ?? 0 }) : null;

  const enviar = async () => {
    if (!compradorId) return setMsg({ tipo: 'error', t: 'Elija el comprador.' });
    if (!elegidos.length) return setMsg({ tipo: 'error', t: 'Elija los animales.' });
    setEnviando(true);
    try {
      let r: { id: string; estado: string; totalCentavos: number | null; animales: number; advertencias: string[] };
      if (accion === 'programar') {
        const fp = fechaIso(fechaPrevista);
        if (!fp || fp === 'invalida') { setEnviando(false); return setMsg({ tipo: 'error', t: 'Indique la fecha prevista (DD/MM/AAAA).' }); }
        r = await api.post(`/fincas/${id}/ventas`, { operationId: opId, accion: 'programar', terceroId: compradorId, fechaPrevista: fp, animales: elegidos.map((a) => ({ animalId: a.id })), documento: c.documento.trim() || null });
      } else {
        const f = fechaIso(c.fecha);
        if (f === 'invalida') { setEnviando(false); return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' }); }
        const conf = {
          fecha: f ?? hoyLocal(), modalidad: c.modalidad, precioUnitarioCentavos: unit, precioTotalCentavos: total, gastosCentavos: pesos(c.gastos, true) ?? 0, gastosDetalle: c.gastosDetalle.trim() || null,
          transporte: { entrega: c.entrega, conductor: c.conductor.trim() || null, placa: c.placa.trim() || null, destino: c.destino.trim() || null, transportador: c.transportador.trim() || null, vehiculo: c.vehiculo.trim() || null, conductorTelefono: c.telefono.trim() || null },
          excepcion: c.excepcion.trim() ? { motivo: c.excepcion.trim() } : null,
        };
        const animales = elegidos.map((a) => ({ animalId: a.id, pesoKg: numero(pesosAnimal[a.id] ?? '') }));
        if (programadaId) {
          const v = lista.find((x) => x.id === programadaId)!;
          r = await api.post(`/ventas/${programadaId}/confirmar`, { operationId: opId, version: v.version, animales, documento: c.documento.trim() || null, ...conf });
        } else {
          r = await api.post(`/fincas/${id}/ventas`, { operationId: opId, accion: 'confirmar', terceroId: compradorId, animales, documento: c.documento.trim() || null, confirmacion: conf });
        }
      }
      setMsg({ tipo: r.advertencias.length ? 'aviso' : 'exito', t: `${r.estado === 'programada' ? 'Venta programada' : 'Venta confirmada'}: ${r.animales} animal${r.animales === 1 ? '' : 'es'}${r.totalCentavos !== null ? ` por ${formatoMoneda(r.totalCentavos)}` : ''}.${r.advertencias.length ? ` ${r.advertencias.join(' ')}` : ''}` });
      limpiar(); await cargar(); await abrir(r.id);
    } catch (e) {
      const err = e as { codigo?: string; message: string };
      if (err.codigo === 'requiere_autorizacion' || err.codigo === 'venta_bloqueada') await verificar();
      fallo(e);
    } finally { setEnviando(false); }
  };

  const form = editar && (
    <Tarjeta>
      <Texto negrita>{programadaId ? 'Confirmar venta programada' : 'Nueva venta'}</Texto>
      {!programadaId && <>
        <Opciones etiqueta="Comprador" opciones={terceros.map((t) => ({ valor: t.id, texto: `${t.nombre} (${NOMBRE_TIPO_TERCERO[t.tipo as TipoTercero] ?? t.tipo})` }))} valor={compradorId} onCambio={(v) => { setCompradorId(v); setVer(null); }} />
        {!nt && <Boton texto="Nuevo comprador" variante="secundario" onPress={() => setNt({ tipo: 'frigorifico', nombre: '' })} />}
        {nt && <>
          <Opciones etiqueta="Tipo de comprador" opciones={TIPOS_TERCERO.map((t) => ({ valor: t, texto: NOMBRE_TIPO_TERCERO[t] }))} valor={nt.tipo} onCambio={(v) => setNt({ ...nt, tipo: v })} />
          <Campo etiqueta="Nombre del comprador" value={nt.nombre} onChangeText={(v) => setNt({ ...nt, nombre: v })} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Boton texto="Guardar comprador" variante="secundario" onPress={async () => { try { const t = await api.post<Tercero>(`/fincas/${id}/terceros`, { tipo: nt.tipo, nombre: nt.nombre.trim() }); setTerceros([...terceros, t]); setCompradorId(t.id); setNt(null); } catch (e) { fallo(e); } }} />
            <Boton texto="Cancelar" variante="secundario" onPress={() => setNt(null)} />
          </View>
        </>}
        <Opciones etiqueta="Animales del lote" opciones={lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} ${l.nombre}` }))} valor={loteId} onCambio={async (v) => {
          setLoteId(v);
          try { const l = await api.get<{ animales: { id: string; ide: string | null; ultimoPesoKg: number | null }[] }>(`/lotes/${v}`); setDelLote(l.animales.filter((a) => a.ide).map((a) => ({ id: a.id, ide: a.ide!, ultimoPesoKg: a.ultimoPesoKg }))); } catch (e) { fallo(e); }
        }} />
        {delLote.map((a) => (
          <Casilla key={a.id} marcada={elegidos.some((x) => x.id === a.id)} onCambio={() => alternar(a)}>
            <Texto>{a.ide}{a.ultimoPesoKg ? ` · último peso ${formatoNumero(a.ultimoPesoKg, 1)} kg` : ''}</Texto>
          </Casilla>
        ))}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}><Campo etiqueta="Agregar por IDE" value={ide} onChangeText={setIde} autoCapitalize="characters" /></View>
          <Boton texto="Agregar" variante="secundario" onPress={() => {
            const a = activos.find((x) => x.ide?.toUpperCase() === ide.trim().toUpperCase());
            if (!a) return setMsg({ tipo: 'error', t: `No hay un animal activo con IDE ${ide.trim()}.` });
            if (!elegidos.some((x) => x.id === a.id)) alternar({ id: a.id, ide: a.ide!, ultimoPesoKg: a.ultimoPeso?.kg ?? null });
            setIde('');
          }} />
        </View>
      </>}
      <Texto negrita>Animales elegidos: {elegidos.length}{elegidos.length ? ` (${elegidos.map((a) => a.ide).join(', ')})` : ''}</Texto>
      {elegidos.length > 0 && <Boton texto="Verificar restricciones" variante="secundario" onPress={verificar} />}
      {ver && (ver.every((v) => !v.bloqueos.length && !v.autorizables.length && !v.advertencias.length)
        ? <Mensaje tipo="exito">Sin restricciones sanitarias ni movimientos pendientes.</Mensaje>
        : ver.filter((v) => v.bloqueos.length || v.autorizables.length || v.advertencias.length).map((v) => (
          <Mensaje key={v.animalId} tipo={v.bloqueos.length ? 'error' : 'aviso'}>{v.ide}: {[...v.bloqueos, ...v.autorizables, ...v.advertencias].join(' ')}</Mensaje>
        )))}
      {!programadaId && <Opciones etiqueta="¿Qué desea hacer?" opciones={[{ valor: 'confirmar', texto: 'Confirmar venta' }, { valor: 'programar', texto: 'Programar para después' }]} valor={accion} onCambio={setAccion} />}
      {accion === 'programar'
        ? <Campo etiqueta="Fecha prevista (DD/MM/AAAA)" value={fechaPrevista} onChangeText={setFechaPrevista} />
        : <>
          <Campo etiqueta="Fecha de la venta (DD/MM/AAAA, vacío = hoy)" value={c.fecha} onChangeText={(v) => setC({ ...c, fecha: v })} />
          <Opciones etiqueta="Forma de precio" opciones={(Object.keys(NOMBRE_MODALIDAD_PRECIO) as ModalidadPrecio[]).map((m) => ({ valor: m, texto: NOMBRE_MODALIDAD_PRECIO[m] }))} valor={c.modalidad} onCambio={(v) => setC({ ...c, modalidad: v })} />
          <Campo etiqueta={c.modalidad === 'kg' ? 'Precio por kilogramo (COP)' : c.modalidad === 'arroba' ? 'Precio por arroba (COP)' : 'Precio total de los animales (COP)'} value={c.precio} onChangeText={(v) => setC({ ...c, precio: v })} keyboardType="number-pad" />
          {elegidos.map((a) => (
            <Campo key={a.id} etiqueta={`Peso de venta ${a.ide} (kg)`} value={pesosAnimal[a.id] ?? ''} onChangeText={(v) => setPesosAnimal({ ...pesosAnimal, [a.id]: v })} keyboardType="decimal-pad" placeholder={a.ultimoPesoKg ? `último ${formatoNumero(a.ultimoPesoKg, 1)}` : ''} />
          ))}
          <Campo etiqueta="Gastos de la venta (COP, opcional)" value={c.gastos} onChangeText={(v) => setC({ ...c, gastos: v })} keyboardType="number-pad" ayuda="Comisión, flete a cargo de la finca, guía, etc." />
          <Opciones etiqueta="Entrega" opciones={[{ valor: 'despacho', texto: 'Despacho en vehículo' }, { valor: 'en_finca', texto: 'Entrega en la finca' }]} valor={c.entrega} onCambio={(v) => setC({ ...c, entrega: v })} />
          {c.entrega === 'despacho' && <>
            <Campo etiqueta="Conductor" value={c.conductor} onChangeText={(v) => setC({ ...c, conductor: v })} />
            <Campo etiqueta="Placa del vehículo" value={c.placa} onChangeText={(v) => setC({ ...c, placa: v })} autoCapitalize="characters" />
            <Campo etiqueta="Destino" value={c.destino} onChangeText={(v) => setC({ ...c, destino: v })} />
            <Campo etiqueta="Transportador (opcional)" value={c.transportador} onChangeText={(v) => setC({ ...c, transportador: v })} />
            <Campo etiqueta="Teléfono del conductor (opcional)" value={c.telefono} onChangeText={(v) => setC({ ...c, telefono: v })} keyboardType="phone-pad" />
          </>}
          {hayAutorizables && (aprueba
            ? <Campo etiqueta="Motivo de la autorización excepcional" value={c.excepcion} onChangeText={(v) => setC({ ...c, excepcion: v })} ayuda="Hay restricciones sanitarias vigentes. Solo confirme si la venta no pone en riesgo la salud ni la inocuidad (por ejemplo, no va a sacrificio)." />
            : <Mensaje tipo="aviso">Hay restricciones sanitarias: solo el propietario, copropietario o gerente puede autorizar esta venta.</Mensaje>)}
          {previa && ('error' in previa ? <Texto suave>⚠ {previa.error}</Texto> : <Texto>Valor de los animales: <Texto negrita>{formatoMoneda(previa.totalAnimalesCentavos)}</Texto>{previa.pesoTotalKg ? ` · ${formatoNumero(previa.pesoTotalKg, 1)} kg` : ''}</Texto>)}
        </>}
      <Campo etiqueta="Documento (opcional)" value={c.documento} onChangeText={(v) => setC({ ...c, documento: v })} />
      <Boton texto={accion === 'programar' ? 'Programar venta' : 'Confirmar venta'} onPress={enviar} cargando={enviando} deshabilitado={hayBloqueos} />
      {(programadaId || elegidos.length > 0) && <Boton texto="Limpiar" variante="secundario" onPress={limpiar} />}
    </Tarjeta>
  );

  const listado = (
    <Tarjeta>
      <Texto negrita>Ventas</Texto>
      {lista.length === 0 && <Texto suave>No hay ventas registradas.</Texto>}
      {lista.map((v) => (
        <Pressable key={v.id} accessibilityRole="button" onPress={() => abrir(v.id)}>
          <View style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, backgroundColor: sel?.id === v.id ? '#eef5ef' : undefined, opacity: v.estado === 'cancelada' ? 0.6 : 1 }}>
            <Texto negrita>{ESTADO[v.estado]} · {fechaDDMMAAAA(v.fecha ?? v.fechaPrevista!)} · {v.comprador}{v.totalCentavos !== null ? `: ${formatoMoneda(v.totalCentavos)}` : ''}</Texto>
            <Texto suave>{v.animales} animal{v.animales === 1 ? '' : 'es'}{v.pesoTotalKg ? ` · ${formatoNumero(v.pesoTotalKg, 1)} kg` : ''}{v.excepcionSanitaria ? ' · con autorización sanitaria' : ''}</Texto>
          </View>
        </Pressable>
      ))}
    </Tarjeta>
  );

  const detalle = sel && (
    <Tarjeta>
      <Texto negrita>{ESTADO[sel.estado]}: {sel.comprador} · {fechaDDMMAAAA(sel.fecha ?? sel.fechaPrevista!)}</Texto>
      {sel.resultado && <>
        <Texto>Ingreso {formatoMoneda(sel.resultado.ingresoCentavos)} · gastos {formatoMoneda(sel.resultado.gastosCentavos)}</Texto>
        <Texto>Costo de compra {formatoMoneda(sel.resultado.costoCompraCentavos)} · costos de operación {formatoMoneda(sel.resultado.costoOperacionCentavos)}</Texto>
        <Texto>Margen: <Texto negrita>{formatoMoneda(sel.resultado.margenCentavos)}</Texto></Texto>
        {sel.resultado.animalesSinCompra > 0 && <Texto suave>ⓘ {sel.resultado.animalesSinCompra} animal{sel.resultado.animalesSinCompra === 1 ? '' : 'es'} sin compra registrada (nacidos o del inventario inicial): su margen no descuenta un valor de adquisición.</Texto>}
      </>}
      {sel.transporte.entrega === 'despacho' && <Texto suave>Despacho: {sel.transporte.conductor} · placa {sel.transporte.placa} · {sel.transporte.destino}</Texto>}
      {sel.excepcion && <Texto>Autorización sanitaria de {sel.excepcion.aprobadaPor}: {sel.excepcion.motivo}</Texto>}
      {sel.cancelacionMotivo && <Texto>Cancelada: {sel.cancelacionMotivo}</Texto>}
      {sel.detalle.map((d) => (
        <View key={d.animalId} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 4, marginTop: 4 }}>
          <Texto>{d.ide}{d.lote ? ` · lote ${d.lote}` : ''}{d.pesoKg ? ` · ${formatoNumero(d.pesoKg, 1)} kg` : ''}</Texto>
          {d.precioCentavos !== null && <Texto suave>Precio {formatoMoneda(d.precioCentavos)} · compra {d.costoCompraCentavos !== null ? formatoMoneda(d.costoCompraCentavos) : '—'} · operación {formatoMoneda(d.costoOperacionCentavos ?? 0)} · margen {formatoMoneda(d.margenCentavos ?? 0)}</Texto>}
        </View>
      ))}
      {sel.puedeConfirmar && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Boton texto="Confirmar esta venta" onPress={() => {
          limpiar(); setProgramadaId(sel.id); setCompradorId(terceros.find((t) => t.nombre === sel.comprador)?.id ?? null);
          setElegidos(sel.detalle.map((d) => ({ id: d.animalId, ide: d.ide ?? '', ultimoPesoKg: d.ultimoPesoKg })));
        }} />
        {cancelar === null
          ? <Boton texto="Cancelar venta" variante="secundario" onPress={() => setCancelar('')} />
          : <>
            <Campo etiqueta="Motivo de la cancelación" value={cancelar} onChangeText={setCancelar} />
            <Boton texto="Confirmar cancelación" variante="peligro" onPress={async () => { try { await api.post(`/ventas/${sel.id}/cancelar`, { version: sel.version, motivo: cancelar.trim() }); setMsg({ tipo: 'exito', t: 'Venta cancelada.' }); await cargar(); await abrir(sel.id); } catch (e) { fallo(e); } }} />
          </>}
      </View>}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Ventas de animales">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Texto suave>Antes de confirmar se revisan estado, retiro, tratamientos, enfermedades, cuarentena y movimientos pendientes de cada animal.</Texto>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{form}</View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {detalle}
          {listado}
        </View>
      </View>
    </Pantalla>
  );
}
