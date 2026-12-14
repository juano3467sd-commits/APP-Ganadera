/** Inventario de insumos de la finca (§14): existencias, stock mínimo, compras con costo promedio, entradas, salidas, ajustes por conteo y kardex. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA, formatoMoneda, formatoNumero, uuidv7 } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Alimento, ProductoVeterinario } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';
import { enviarOGuardar, MENSAJE_GUARDADO } from '../../../src/lib/cola';

interface Item {
  id: string; tipo: string; nombre: string; unidad: string; alimentoId: string | null; productoId: string | null; stockMinimo: number | null;
  existencia: number; bajoMinimo: boolean; activo: boolean; version: number; costoPromedioCentavos: number | null; valorCentavos: number | null;
}
interface Mov {
  id: string; tipo: string; cantidad: number; existenciaResultante: number; costoCentavos: number | null; costoPromedioResultante: number | null;
  proveedor: string | null; documento: string | null; motivo: string | null; ocurridoEn: string; autor: string; origen: string | null;
}
const NOMBRE_TIPO_ITEM: Record<string, string> = { alimento: 'Alimento', medicamento: 'Medicamento', insumo: 'Otro insumo' };
const NOMBRE_MOV: Record<string, string> = { compra: 'Compra', entrada: 'Entrada', consumo_alimentacion: 'Consumo (alimentación)', consumo_sanidad: 'Consumo (sanidad)', salida: 'Salida', ajuste: 'Ajuste por conteo', reversa: 'Reversa por anulación' };
const UNIDADES = ['ml', 'l', 'kg', 'g', 'dosis', 'unidad'].map((u) => ({ valor: u, texto: u }));
const cant = (v: number, u: string) => `${formatoNumero(v, 2)} ${u}`;

export default function Inventario() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [items, setItems] = useState<Item[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [kardex, setKardex] = useState<Mov[]>([]);
  const [alimentos, setAlimentos] = useState<Alimento[]>([]);
  const [productos, setProductos] = useState<ProductoVeterinario[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [nuevo, setNuevo] = useState({ tipo: 'alimento', ref: null as string | null, nombre: '', unidad: 'ml', minimo: '' });
  const [accion, setAccion] = useState<'compra' | 'entrada' | 'salida' | 'ajuste' | null>(null);
  const [mv, setMv] = useState({ cantidad: '', costo: '', proveedor: '', documento: '', fecha: '', motivo: '', minimo: '' });
  const [opId, setOpId] = useState(uuidv7());
  const finca = me?.fincas.find((f) => f.id === id);

  const cargar = useCallback(async () => {
    try {
      setItems(await api.get<Item[]>(`/fincas/${id}/inventario?todos=true`));
      if (sel) setKardex((await api.get<{ movimientos: Mov[] }>(`/inventario/${sel}/movimientos`)).movimientos);
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
    try { setAlimentos(await api.get<Alimento[]>(`/fincas/${id}/alimentos`)); setProductos(await api.get<ProductoVeterinario[]>(`/fincas/${id}/productos-veterinarios`)); } catch { /* catálogos opcionales */ }
  }, [id, sel]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editar = puede(me, id, 'inventario_cantidades:editar') && !finca?.archivada;
  const costos = puede(me, id, 'inventario_costos:leer');
  const comprar = puede(me, id, 'inventario_costos:editar') && editar;
  const item = items.find((i) => i.id === sel) ?? null;
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  const valorTotal = items.reduce((s, i) => s + (i.valorCentavos ?? 0), 0);

  const ejecutar = async () => {
    if (!item || !accion) return;
    const f = fechaIso(mv.fecha);
    if (f === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    const q = numero(mv.cantidad);
    if (q === null || !(q >= 0) || (accion !== 'ajuste' && !(q > 0))) return setMsg({ tipo: 'error', t: accion === 'ajuste' ? 'Indique la cantidad contada.' : 'Indique la cantidad.' });
    const fecha = f ?? hoyLocal();
    try {
      type R = { existencia: number; advertencias: string[] };
      let ruta: string; let cuerpo: Record<string, unknown>;
      if (accion === 'compra' || accion === 'entrada') {
        const costo = mv.costo.trim() ? Math.round(Number(mv.costo.replace(/\./g, '').replace(',', '.')) * 100) : null;
        if (accion === 'compra' && !(costo !== null && costo >= 0)) return setMsg({ tipo: 'error', t: 'Indique el costo total de la compra.' });
        ruta = `/inventario/${item.id}/entradas`; cuerpo = { operationId: opId, tipo: accion, cantidad: q, costoTotalCentavos: accion === 'compra' ? costo : null, proveedor: mv.proveedor.trim() || null, documento: mv.documento.trim() || null, fecha, motivo: mv.motivo.trim() || null };
      } else if (accion === 'salida') {
        ruta = `/inventario/${item.id}/salidas`; cuerpo = { operationId: opId, cantidad: q, fecha, motivo: mv.motivo.trim() };
      } else {
        ruta = `/inventario/${item.id}/ajustes`; cuerpo = { operationId: opId, contado: q, fecha, motivo: mv.motivo.trim() };
      }
      const env = await enviarOGuardar<R>(api, me!.usuario.id, id, ruta, cuerpo, `Inventario, ${accion} de ${cant(q, item.unidad)} de ${item.nombre}`);
      if (!env.enviado) {
        setMsg({ tipo: 'aviso', t: `${item.nombre}: ${accion} de ${cant(q, item.unidad)}. ${MENSAJE_GUARDADO}` });
        setAccion(null); setMv({ cantidad: '', costo: '', proveedor: '', documento: '', fecha: '', motivo: '', minimo: '' }); setOpId(uuidv7());
        return;
      }
      const r = env.r;
      setMsg({ tipo: r.advertencias.length ? 'aviso' : 'exito', t: `Existencia: ${cant(r.existencia, item.unidad)}.${r.advertencias.length ? ` ${r.advertencias.join(' ')}` : ''}` });
      setAccion(null); setMv({ cantidad: '', costo: '', proveedor: '', documento: '', fecha: '', motivo: '', minimo: '' }); setOpId(uuidv7());
      await cargar();
    } catch (e) { fallo(e); }
  };

  const lista = (
    <Tarjeta>
      <Texto negrita>Insumos de la finca</Texto>
      {costos && items.length > 0 && <Texto>Valor del inventario: <Texto negrita>{formatoMoneda(valorTotal)}</Texto> (al costo promedio)</Texto>}
      {items.length === 0 && <Texto suave>No hay insumos en el inventario.{editar ? ' Agregue alimentos, medicamentos u otros insumos.' : ''}</Texto>}
      {items.map((i) => (
        <Pressable key={i.id} accessibilityRole="button" onPress={async () => { setSel(i.id); setAccion(null); setMsg(null); try { setKardex((await api.get<{ movimientos: Mov[] }>(`/inventario/${i.id}/movimientos`)).movimientos); } catch (e) { fallo(e); } }}>
          <View style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, backgroundColor: sel === i.id ? '#eef5ef' : undefined }}>
            <Texto negrita>{i.nombre}{i.activo ? '' : ' (desactivado)'}</Texto>
            <Texto>{NOMBRE_TIPO_ITEM[i.tipo]} · existencia <Texto negrita>{cant(i.existencia, i.unidad)}</Texto>{i.stockMinimo !== null ? ` · mínimo ${cant(i.stockMinimo, i.unidad)}` : ''}</Texto>
            {i.bajoMinimo && <Texto>⚠ Bajo el stock mínimo</Texto>}
            {i.existencia < 0 && <Texto>⚠ Existencia negativa: haga un conteo físico</Texto>}
            {i.costoPromedioCentavos !== null && <Texto suave>Costo promedio {formatoMoneda(Math.round(i.costoPromedioCentavos))} por {i.unidad} · valor {formatoMoneda(i.valorCentavos ?? 0)}</Texto>}
          </View>
        </Pressable>
      ))}
    </Tarjeta>
  );

  const crear = editar && (
    <Tarjeta>
      <Texto negrita>Agregar al inventario</Texto>
      <Opciones etiqueta="Tipo" opciones={Object.entries(NOMBRE_TIPO_ITEM).map(([valor, texto]) => ({ valor, texto }))} valor={nuevo.tipo} onCambio={(v) => setNuevo({ ...nuevo, tipo: v, ref: null })} />
      {nuevo.tipo === 'alimento' && <>
        <Opciones etiqueta="Alimento del catálogo" opciones={alimentos.filter((a) => !items.some((i) => i.alimentoId === a.id)).map((a) => ({ valor: a.id, texto: `${a.nombre} (${a.unidad})` }))} valor={nuevo.ref} onCambio={(v) => setNuevo({ ...nuevo, ref: v })} />
      </>}
      {nuevo.tipo === 'medicamento' && <>
        <Opciones etiqueta="Producto veterinario" opciones={productos.filter((p) => !items.some((i) => i.productoId === p.id)).map((p) => ({ valor: p.id, texto: p.nombreComercial }))} valor={nuevo.ref} onCambio={(v) => setNuevo({ ...nuevo, ref: v })} />
      </>}
      {nuevo.tipo === 'insumo' && <Campo etiqueta="Nombre del insumo" value={nuevo.nombre} onChangeText={(v) => setNuevo({ ...nuevo, nombre: v })} />}
      {nuevo.tipo !== 'alimento' && <Opciones etiqueta="Unidad del inventario" opciones={UNIDADES} valor={nuevo.unidad} onCambio={(v) => setNuevo({ ...nuevo, unidad: v })} />}
      <Campo etiqueta="Stock mínimo (opcional)" value={nuevo.minimo} onChangeText={(v) => setNuevo({ ...nuevo, minimo: v })} keyboardType="decimal-pad" />
      <Boton texto="Agregar insumo" variante="secundario" onPress={async () => {
        try {
          const r = await api.post<Item>(`/fincas/${id}/inventario`, {
            tipo: nuevo.tipo, alimentoId: nuevo.tipo === 'alimento' ? nuevo.ref : null, productoId: nuevo.tipo === 'medicamento' ? nuevo.ref : null,
            nombre: nuevo.tipo === 'insumo' ? nuevo.nombre.trim() : null, unidad: nuevo.tipo === 'alimento' ? null : nuevo.unidad, stockMinimo: numero(nuevo.minimo),
          });
          setNuevo({ tipo: nuevo.tipo, ref: null, nombre: '', unidad: 'ml', minimo: '' });
          setMsg({ tipo: 'exito', t: `${r.nombre} agregado al inventario.` }); await cargar();
        } catch (e) { fallo(e); }
      }} />
    </Tarjeta>
  );

  const detalle = item && (
    <Tarjeta>
      <Texto negrita>{item.nombre}</Texto>
      <Texto>Existencia: <Texto negrita>{cant(item.existencia, item.unidad)}</Texto></Texto>
      {editar && item.activo && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {comprar && <Boton texto="Registrar compra" variante="secundario" onPress={() => setAccion('compra')} />}
        <Boton texto="Entrada sin compra" variante="secundario" onPress={() => setAccion('entrada')} />
        <Boton texto="Salida" variante="secundario" onPress={() => setAccion('salida')} />
        <Boton texto="Ajuste por conteo" variante="secundario" onPress={() => setAccion('ajuste')} />
      </View>}
      {accion && <>
        <Campo etiqueta={accion === 'ajuste' ? `Cantidad contada (${item.unidad})` : `Cantidad (${item.unidad})`} value={mv.cantidad} onChangeText={(v) => setMv({ ...mv, cantidad: v })} keyboardType="decimal-pad" />
        {accion === 'compra' && <>
          <Campo etiqueta="Costo total de la compra (COP)" value={mv.costo} onChangeText={(v) => setMv({ ...mv, costo: v })} keyboardType="number-pad" />
          <Campo etiqueta="Proveedor (opcional)" value={mv.proveedor} onChangeText={(v) => setMv({ ...mv, proveedor: v })} />
          <Campo etiqueta="Factura o documento (opcional)" value={mv.documento} onChangeText={(v) => setMv({ ...mv, documento: v })} />
        </>}
        {accion !== 'compra' && <Campo etiqueta="Motivo" value={mv.motivo} onChangeText={(v) => setMv({ ...mv, motivo: v })} />}
        <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={mv.fecha} onChangeText={(v) => setMv({ ...mv, fecha: v })} />
        <Boton texto="Guardar movimiento" onPress={ejecutar} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setAccion(null)} />
      </>}
      {editar && !accion && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1, minWidth: 160 }}><Campo etiqueta={`Stock mínimo (${item.unidad})`} value={mv.minimo} onChangeText={(v) => setMv({ ...mv, minimo: v })} keyboardType="decimal-pad" placeholder={item.stockMinimo?.toString() ?? ''} /></View>
        <Boton texto="Guardar mínimo" variante="secundario" onPress={async () => { try { await api.patch(`/inventario/${item.id}`, { version: item.version, stockMinimo: numero(mv.minimo) }); setMv({ ...mv, minimo: '' }); setMsg({ tipo: 'exito', t: 'Stock mínimo actualizado.' }); await cargar(); } catch (e) { fallo(e); } }} />
        <Boton texto={item.activo ? 'Desactivar' : 'Activar'} variante="secundario" onPress={async () => { try { await api.patch(`/inventario/${item.id}`, { version: item.version, activo: !item.activo }); await cargar(); } catch (e) { fallo(e); } }} />
      </View>}
      <Texto negrita>Movimientos</Texto>
      {kardex.length === 0 && <Texto suave>Sin movimientos.</Texto>}
      {kardex.map((m) => (
        <View key={m.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 4, marginTop: 4 }}>
          <Texto>{fechaDDMMAAAA(m.ocurridoEn)} · {NOMBRE_MOV[m.tipo] ?? m.tipo}: {m.cantidad > 0 ? '+' : ''}{cant(m.cantidad, item.unidad)} → {cant(m.existenciaResultante, item.unidad)}</Texto>
          <Texto suave>{m.autor}{m.costoCentavos !== null ? ` · ${formatoMoneda(m.costoCentavos)}` : ''}{m.proveedor ? ` · ${m.proveedor}` : ''}{m.documento ? ` · ${m.documento}` : ''}{m.motivo ? ` · ${m.motivo}` : ''}</Texto>
        </View>
      ))}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Inventario">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Texto suave>Los consumos registrados en alimentación y sanidad descuentan el inventario automáticamente; al anularlos, la cantidad vuelve.</Texto>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {lista}
          {crear}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {detalle ?? <Tarjeta><Texto suave>Elija un insumo para ver sus movimientos.</Texto></Tarjeta>}
        </View>
      </View>
    </Pantalla>
  );
}
