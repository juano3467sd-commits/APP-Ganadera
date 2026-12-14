/** Alimentación y suplementación de la finca (§12): registro de consumo por lote, protocolos con plan frente a real, asignación, catálogo y registros recientes. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { NOMBRE_FRECUENCIA, NOMBRE_METODO_SUMINISTRO, NOMBRE_TIPO_ALIMENTO, fechaDDMMAAAA, formatoMoneda, formatoNumero } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { encolarAlimentacion, sincronizar } from '../../../src/lib/cola';
import type { Alimento, Lote, ProtocoloAlimentario, RegistroAlimentacion } from '../../../src/lib/tipos';
import { hoyLocal, numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const DIRECCION = ['propietario', 'copropietario', 'gerente', 'administrador'];
const op = (r: Record<string, string>) => Object.entries(r).map(([valor, texto]) => ({ valor, texto }));
const OP_TIPO = op(NOMBRE_TIPO_ALIMENTO);
const OP_FRECUENCIA = op(NOMBRE_FRECUENCIA);
const OP_METODO = op(NOMBRE_METODO_SUMINISTRO);
const OP_SISTEMA = op({ cria: 'Cría', levante: 'Levante', ceba: 'Ceba', mixto: 'Mixto', otro: 'Otro' });
const OP_UNIDAD = [{ valor: 'kg', texto: 'kg' }, { valor: 'g', texto: 'g' }, { valor: 'l', texto: 'litros' }];
const n = (v: number | null, d = 2) => (v === null ? '—' : formatoNumero(v, d));
type Item = { alimento: string | null; cantidad: string; frecuencia: string; metodo: string };
const itemVacio = (): Item => ({ alimento: null, cantidad: '', frecuencia: 'diaria', metodo: 'comedero' });

function TarjetaProtocolo({ p, alimentos }: { p: ProtocoloAlimentario; alimentos: Alimento[] }) {
  const c = p.comparacion;
  const nombre = (id: string) => p.items.find((i) => i.alimentoId === id)?.alimento ?? alimentos.find((a) => a.id === id)?.nombre ?? 'Alimento';
  const unidad = (id: string) => p.items.find((i) => i.alimentoId === id)?.unidad ?? alimentos.find((a) => a.id === id)?.unidad ?? '';
  return (
    <Tarjeta>
      <Texto negrita>{p.nombre}{p.activo ? '' : ' (archivado)'}</Texto>
      <Texto suave>{[p.sistema && `Sistema ${OP_SISTEMA.find((s) => s.valor === p.sistema)?.texto.toLowerCase()}`, p.objetivo, p.duracionDias && `${p.duracionDias} días`, (p.pesoMinKg || p.pesoMaxKg) && `peso ${p.pesoMinKg ?? '…'} a ${p.pesoMaxKg ?? '…'} kg`].filter(Boolean).join(' · ')}</Texto>
      {p.items.map((i) => (
        <Texto key={i.numero}>• {i.alimento}: {formatoNumero(i.cantidad, 2)} {i.unidad} por animal, {NOMBRE_FRECUENCIA[i.frecuencia as keyof typeof NOMBRE_FRECUENCIA]?.toLowerCase() ?? i.frecuencia} ({NOMBRE_METODO_SUMINISTRO[i.metodo as keyof typeof NOMBRE_METODO_SUMINISTRO]?.toLowerCase() ?? i.metodo})</Texto>
      ))}
      {p.condicionesCambio && <Texto suave>Cambio: {p.condicionesCambio}</Texto>}
      <Texto suave>Animales con este protocolo hoy: {p.animalesVigentes.length}{p.animalesVigentes.length ? ` (${p.animalesVigentes.slice(0, 12).map((a) => a.ide ?? 'sin IDE').join(', ')}${p.animalesVigentes.length > 12 ? '…' : ''})` : ''}</Texto>
      <View style={{ borderTopWidth: 1, borderTopColor: '#eee', marginTop: 6, paddingTop: 6 }}>
        <Texto negrita>Plan frente a real, {fechaDDMMAAAA(c.desde)} a {fechaDDMMAAAA(c.hasta)} ({formatoNumero(c.diasAnimal, 0)} días-animal)</Texto>
        {c.filas.length === 0 && <Texto suave>Sin animales asignados ni consumo en el período.</Texto>}
        {c.filas.map((r) => (
          <Texto key={r.alimentoId}>
            {nombre(r.alimentoId)}: plan {n(r.planificado)} · real {n(r.real)} {unidad(r.alimentoId)}
            {r.diferencia !== null ? ` · diferencia ${r.diferencia > 0 ? '+' : ''}${n(r.diferencia)}` : ''}{r.porcentaje !== null ? ` · ${formatoNumero(r.porcentaje, 1)} % de lo planificado` : ''}
            {r.costoRealCentavos !== null ? ` · costo ${formatoMoneda(r.costoRealCentavos)}` : ''}
            {r.limitacion ? ` · ${r.limitacion}` : ''}
          </Texto>
        ))}
        <Texto>GDP del grupo en el período: <Texto negrita>{c.gdp.valor !== null ? `${formatoNumero(c.gdp.valor, 3)} kg/día` : 'sin datos suficientes'}</Texto>{c.gdp.total ? ` (${c.gdp.n} de ${c.gdp.total} animales con pesajes)` : ''}</Texto>
        {c.gdp.limitacion && <Texto suave>{c.gdp.limitacion}</Texto>}
      </View>
    </Tarjeta>
  );
}

export default function AlimentacionFinca() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [alimentos, setAlimentos] = useState<Alimento[]>([]);
  const [protocolos, setProtocolos] = useState<ProtocoloAlimentario[]>([]);
  const [registros, setRegistros] = useState<RegistroAlimentacion[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [rc, setRc] = useState({ lote: null as string | null, alimento: null as string | null, modo: 'total', cantidad: '', fecha: '', obs: '' });
  const [al, setAl] = useState({ nombre: '', tipo: 'concentrado', unidad: 'kg', costo: '' });
  const [pr, setPr] = useState({ nombre: '', sistema: 'ceba', objetivo: '', duracion: '', condiciones: '', items: [itemVacio()] });
  const [as, setAs] = useState({ protocolo: null as string | null, lote: null as string | null, fecha: '', motivo: '' });
  const [anulando, setAnulando] = useState<{ id: string; motivo: string } | null>(null);
  const finca = me?.fincas.find((f) => f.id === id);

  const cargar = useCallback(async () => {
    try {
      const [a, p, r, l] = await Promise.all([
        api.get<Alimento[]>(`/fincas/${id}/alimentos?todos=true`),
        api.get<{ protocolos: ProtocoloAlimentario[] }>(`/fincas/${id}/protocolos-alimentarios`),
        api.get<RegistroAlimentacion[]>(`/fincas/${id}/alimentacion`),
        api.get<Lote[]>(`/fincas/${id}/lotes`),
      ]);
      setAlimentos(a); setProtocolos(p.protocolos); setRegistros(r); setLotes(l.filter((x) => x.estado === 'activo'));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const registrar = puede(me, id, 'alimentacion:editar') && !finca?.archivada;
  const gestionar = puede(me, id, 'protocolos:editar') && !finca?.archivada;
  const finanzas = puede(me, id, 'finanzas:leer');
  const finanzasEditar = puede(me, id, 'finanzas:editar');
  const direccion = finca?.roles.some((r) => DIRECCION.includes(r)) ?? false;
  const activos = alimentos.filter((a) => a.activo);
  const ok = async (t: string, tipo: 'exito' | 'aviso' = 'exito') => { setMsg({ tipo, t }); await cargar(); };
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const guardarConsumo = async () => {
    const dia = fechaIso(rc.fecha);
    const cant = numero(rc.cantidad);
    const a = activos.find((x) => x.id === rc.alimento);
    const lote = lotes.find((l) => l.id === rc.lote);
    if (dia === 'invalida' || !a || !lote || !(cant && cant > 0)) return setMsg({ tipo: 'error', t: 'Elija lote, alimento, cantidad y una fecha válida (DD/MM/AAAA).' });
    const ocurrido = dia ? new Date(`${dia}T12:00:00`) : new Date();
    await encolarAlimentacion(me.usuario.id, id, {
      alcance: 'lote', loteId: lote.id, alimentoId: a.id, observaciones: rc.obs.trim() || null,
      ...(rc.modo === 'total' ? { cantidadTotal: cant } : { cantidadPorAnimal: cant }),
    }, `${formatoNumero(cant, 2)} ${a.unidad}${rc.modo === 'total' ? '' : ' por animal'} de ${a.nombre} al lote ${lote.codigo}`, ocurrido);
    const s = await sincronizar(api, me.usuario.id);
    setRc({ ...rc, cantidad: '', obs: '' });
    if (s.errores) setMsg({ tipo: 'aviso', t: 'Guardado en el dispositivo. Se enviará cuando haya conexión.' });
    else if (s.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó el registro. Revise el motivo en Sincronización.' });
    else await ok('Consumo registrado y repartido entre los animales del lote.');
  };

  const consumo = registrar && (
    <Tarjeta>
      <Texto negrita>Registrar consumo</Texto>
      <Texto suave>Funciona sin conexión. La cantidad total se reparte por partes iguales entre los animales del lote ese día.</Texto>
      <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={rc.lote} onCambio={(v) => setRc({ ...rc, lote: v })} />
      <Opciones etiqueta="Alimento" opciones={activos.map((a) => ({ valor: a.id, texto: `${a.nombre} (${a.unidad})` }))} valor={rc.alimento} onCambio={(v) => setRc({ ...rc, alimento: v })} />
      <Opciones etiqueta="La cantidad es" opciones={[{ valor: 'total', texto: 'Total del lote' }, { valor: 'animal', texto: 'Por animal' }]} valor={rc.modo} onCambio={(v) => setRc({ ...rc, modo: v })} />
      <Campo etiqueta="Cantidad" value={rc.cantidad} onChangeText={(v) => setRc({ ...rc, cantidad: v })} keyboardType="decimal-pad" />
      <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={rc.fecha} onChangeText={(v) => setRc({ ...rc, fecha: v })} />
      <Campo etiqueta="Observaciones (opcional)" value={rc.obs} onChangeText={(v) => setRc({ ...rc, obs: v })} />
      <Boton texto="Guardar consumo" onPress={guardarConsumo} />
    </Tarjeta>
  );

  const recientes = (
    <Tarjeta>
      <Texto negrita>Registros recientes (30 días)</Texto>
      {registros.length === 0 && <Texto suave>Sin registros de consumo.</Texto>}
      {registros.map((r) => (
        <View key={r.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
          <Texto>{fechaDDMMAAAA(r.dia)} · {r.alimento}: {formatoNumero(r.cantidadTotal, 2)} {r.unidad} · {r.lote ? `lote ${r.lote}` : r.alcance === 'individual' ? 'individual' : 'selección'} ({r.animales} animales){r.costoCentavos !== null ? ` · ${formatoMoneda(r.costoCentavos)}` : ''}{r.estado === 'anulado' ? ' · ANULADO' : ''}</Texto>
          <Texto suave>{r.autor}{r.protocolo ? ` · protocolo ${r.protocolo}` : ''}{r.observaciones ? ` · ${r.observaciones}` : ''}{r.anulacionMotivo ? ` · anulado: ${r.anulacionMotivo}` : ''}</Texto>
          {r.estado === 'vigente' && registrar && (r.autorId === me.usuario.id || direccion) && (anulando?.id === r.id
            ? <>
              <Campo etiqueta="Motivo de la anulación" value={anulando.motivo} onChangeText={(v) => setAnulando({ id: r.id, motivo: v })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Boton texto="Confirmar anulación" variante="peligro" onPress={async () => {
                  try { await api.post(`/alimentacion/${r.id}/anular`, { motivo: anulando.motivo.trim() }); setAnulando(null); await ok('Registro anulado. Se conserva en el historial.'); } catch (e) { fallo(e); }
                }} />
                <Boton texto="Cancelar" variante="secundario" onPress={() => setAnulando(null)} />
              </View>
            </>
            : <Boton texto="Anular" variante="secundario" onPress={() => setAnulando({ id: r.id, motivo: '' })} />)}
        </View>
      ))}
    </Tarjeta>
  );

  const crearProtocolo = gestionar && (
    <Tarjeta>
      <Texto negrita>Nuevo protocolo alimentario</Texto>
      <Texto suave>Un protocolo no se edita: para cambiarlo, cree uno nuevo y archive el anterior. Así el historial conserva lo que se planificó.</Texto>
      <Campo etiqueta="Nombre" value={pr.nombre} onChangeText={(v) => setPr({ ...pr, nombre: v })} />
      <Opciones etiqueta="Sistema" opciones={OP_SISTEMA} valor={pr.sistema} onCambio={(v) => setPr({ ...pr, sistema: v })} />
      <Campo etiqueta="Objetivo (opcional)" value={pr.objetivo} onChangeText={(v) => setPr({ ...pr, objetivo: v })} />
      <Campo etiqueta="Duración (días, opcional)" value={pr.duracion} onChangeText={(v) => setPr({ ...pr, duracion: v })} keyboardType="number-pad" />
      <Campo etiqueta="Condiciones para cambiar de protocolo (opcional)" value={pr.condiciones} onChangeText={(v) => setPr({ ...pr, condiciones: v })} />
      {pr.items.map((it, i) => {
        const set = (c: Partial<Item>) => setPr({ ...pr, items: pr.items.map((x, j) => (j === i ? { ...x, ...c } : x)) });
        return (
          <View key={i} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6 }}>
            <Texto negrita>Alimento {i + 1}</Texto>
            <Opciones opciones={activos.map((a) => ({ valor: a.id, texto: a.nombre }))} valor={it.alimento} onCambio={(v) => set({ alimento: v })} />
            <Campo etiqueta={`Cantidad por animal por toma (${activos.find((a) => a.id === it.alimento)?.unidad ?? 'unidad'})`} value={it.cantidad} onChangeText={(v) => set({ cantidad: v })} keyboardType="decimal-pad" />
            <Opciones etiqueta="Frecuencia" opciones={OP_FRECUENCIA} valor={it.frecuencia} onCambio={(v) => set({ frecuencia: v })} />
            <Opciones etiqueta="Método" opciones={OP_METODO} valor={it.metodo} onCambio={(v) => set({ metodo: v })} />
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Boton texto="Agregar alimento" variante="secundario" onPress={() => setPr({ ...pr, items: [...pr.items, itemVacio()] })} />
        {pr.items.length > 1 && <Boton texto="Quitar el último" variante="secundario" onPress={() => setPr({ ...pr, items: pr.items.slice(0, -1) })} />}
      </View>
      <Boton texto="Crear protocolo" onPress={async () => {
        const items = pr.items.map((i) => ({ alimentoId: i.alimento, cantidad: numero(i.cantidad), frecuencia: i.frecuencia, metodo: i.metodo }));
        if (!pr.nombre.trim() || items.some((i) => !i.alimentoId || !(i.cantidad && i.cantidad > 0))) return setMsg({ tipo: 'error', t: 'Indique el nombre y, para cada alimento, la cantidad.' });
        try {
          await api.post(`/fincas/${id}/protocolos-alimentarios`, {
            nombre: pr.nombre.trim(), sistema: pr.sistema, objetivo: pr.objetivo.trim() || null, duracionDias: pr.duracion.trim() ? Number(pr.duracion) : null,
            condicionesCambio: pr.condiciones.trim() || null, items,
          });
          setPr({ nombre: '', sistema: 'ceba', objetivo: '', duracion: '', condiciones: '', items: [itemVacio()] });
          await ok('Protocolo creado.');
        } catch (e) { fallo(e); }
      }} />
    </Tarjeta>
  );

  const asignar = gestionar && (
    <Tarjeta>
      <Texto negrita>Asignar protocolo a un lote</Texto>
      <Texto suave>El protocolo anterior de cada animal se cierra el día anterior y el cambio queda en su historial con el motivo.</Texto>
      <Opciones etiqueta="Protocolo" opciones={protocolos.filter((p) => p.activo).map((p) => ({ valor: p.id, texto: p.nombre }))} valor={as.protocolo} onCambio={(v) => setAs({ ...as, protocolo: v })} />
      <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={as.lote} onCambio={(v) => setAs({ ...as, lote: v })} />
      <Campo etiqueta="Desde (DD/MM/AAAA, vacío = hoy)" value={as.fecha} onChangeText={(v) => setAs({ ...as, fecha: v })} />
      <Campo etiqueta="Motivo" value={as.motivo} onChangeText={(v) => setAs({ ...as, motivo: v })} />
      <Boton texto="Asignar" variante="secundario" onPress={async () => {
        const dia = fechaIso(as.fecha);
        if (dia === 'invalida' || !as.protocolo || !as.lote || !as.motivo.trim()) return setMsg({ tipo: 'error', t: 'Elija protocolo y lote, e indique el motivo y una fecha válida.' });
        try {
          const r = await api.post<{ asignados: number; omitidos: { ide: string; motivo: string }[] }>(`/protocolos-alimentarios/${as.protocolo}/asignar`, { alcance: 'lote', loteId: as.lote, desde: dia ?? hoyLocal(), motivo: as.motivo.trim() });
          setAs({ protocolo: null, lote: null, fecha: '', motivo: '' });
          await ok(`Protocolo asignado a ${r.asignados} animales.${r.omitidos.length ? ` Omitidos: ${r.omitidos.map((o) => `${o.ide} (${o.motivo.toLowerCase()})`).join(', ')}` : ''}`);
        } catch (e) { fallo(e); }
      }} />
      {protocolos.filter((p) => p.activo).map((p) => (
        <Boton key={p.id} texto={`Archivar ${p.nombre}`} variante="secundario" onPress={async () => {
          try { await api.post(`/protocolos-alimentarios/${p.id}/archivar`, {}); await ok('Protocolo archivado.'); } catch (e) { fallo(e); }
        }} />
      ))}
    </Tarjeta>
  );

  const catalogo = (
    <Tarjeta>
      <Texto negrita>Catálogo de alimentos</Texto>
      <Texto suave>Compartido por las fincas de la cuenta.{finanzas ? ' El costo es una referencia por unidad; cada registro guarda el costo vigente ese día.' : ''}</Texto>
      {alimentos.length === 0 && <Texto suave>Sin alimentos registrados.</Texto>}
      {alimentos.map((a) => (
        <View key={a.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Texto>{a.nombre} · {NOMBRE_TIPO_ALIMENTO[a.tipo as keyof typeof NOMBRE_TIPO_ALIMENTO]?.toLowerCase() ?? a.tipo} · {a.unidad}{a.costoUnitarioCentavos !== null ? ` · ${formatoMoneda(a.costoUnitarioCentavos)} por ${a.unidad}` : ''}{a.activo ? '' : ' (desactivado)'}</Texto>
          {gestionar && <Boton texto={a.activo ? 'Desactivar' : 'Activar'} variante="secundario" onPress={async () => {
            try { await api.patch(`/fincas/${id}/alimentos/${a.id}`, { version: a.version, activo: !a.activo }); await ok(a.activo ? 'Alimento desactivado.' : 'Alimento activado.'); } catch (e) { fallo(e); }
          }} />}
        </View>
      ))}
      {gestionar && <>
        <Campo etiqueta="Nombre del alimento" value={al.nombre} onChangeText={(v) => setAl({ ...al, nombre: v })} />
        <Opciones etiqueta="Tipo" opciones={OP_TIPO} valor={al.tipo} onCambio={(v) => setAl({ ...al, tipo: v })} />
        <Opciones etiqueta="Unidad" opciones={OP_UNIDAD} valor={al.unidad} onCambio={(v) => setAl({ ...al, unidad: v })} />
        {finanzasEditar && <Campo etiqueta="Costo por unidad (COP, opcional)" value={al.costo} onChangeText={(v) => setAl({ ...al, costo: v })} keyboardType="number-pad" />}
        <Boton texto="Agregar al catálogo" variante="secundario" onPress={async () => {
          if (!al.nombre.trim()) return setMsg({ tipo: 'error', t: 'Indique el nombre del alimento.' });
          const costo = al.costo.trim() ? Number(al.costo.replace(/\./g, '').replace(',', '.')) : null;
          if (costo !== null && !(costo >= 0)) return setMsg({ tipo: 'error', t: 'Costo inválido.' });
          try {
            await api.post(`/fincas/${id}/alimentos`, { nombre: al.nombre.trim(), tipo: al.tipo, unidad: al.unidad, ...(finanzasEditar && costo !== null ? { costoUnitarioCentavos: Math.round(costo * 100) } : {}) });
            setAl({ nombre: '', tipo: 'concentrado', unidad: 'kg', costo: '' }); await ok('Alimento agregado.');
          } catch (e) { fallo(e); }
        }} />
      </>}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Alimentación">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          {consumo}
          {protocolos.length === 0 && <Tarjeta><Texto>No hay protocolos alimentarios en esta finca.</Texto>{gestionar && <Texto suave>Cree uno con los alimentos del catálogo y asígnelo a un lote.</Texto>}</Tarjeta>}
          {protocolos.map((p) => <TarjetaProtocolo key={p.id} p={p} alimentos={alimentos} />)}
          <Texto suave>El plan se calcula con los días que cada animal estuvo en el protocolo. La app compara y advierte; no cambia raciones ni protocolos por su cuenta.</Texto>
          {recientes}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {asignar}
          {crearProtocolo}
          {catalogo}
        </View>
      </View>
    </Pantalla>
  );
}
