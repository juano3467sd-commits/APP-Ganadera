/** Rentabilidad (§17): resultado del período (ingresos − costos − gastos de venta − compra de los vendidos), margen por lote y por sistema, y costo de oportunidad del capital en ceba con la tasa que defina la finca. Solo dirección (finanzas). */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoMoneda } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { numero } from '../../../src/AlimentacionAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Grupo { id: string | null; nombre: string; ingresosCentavos: number; costosCentavos: number; resultadoCentavos: number; margenPorcentaje: number | null }
interface Rentabilidad {
  desde: string; hasta: string; ingresosCentavos: number; ventasAnimalesCentavos: number; otrosIngresosCentavos: number; costosOperacionCentavos: number; gastosVentaCentavos: number;
  costoCompraVendidosCentavos: number; resultadoCentavos: number; margenPorcentaje: number | null; comprasAnimalesCentavos: number; animalesVendidos: number;
  porLote: Grupo[]; porSistema: Grupo[]; limitaciones: string[];
}
interface Oportunidad {
  corte: string; tasa: { tasa: number; diasPeriodo: number; metodo: string; vigenteDesde: string; autor: string } | null; formula: string; totalCentavos: number | null; capitalCentavos: number;
  ciclos: { cicloId: string; ide: string | null; estado: string; fechaIngreso: string; fechaCorte: string; dias: number; capitalCentavos: number | null; costoCentavos: number | null }[];
  limitaciones: string[];
}
const margen = (m: number | null) => (m === null ? 'sin margen' : `margen ${m.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);
const SISTEMA: Record<string, string> = { cria: 'Cría', levante: 'Levante', ceba: 'Ceba', mixto: 'Mixto', otro: 'Otro' };

export default function RentabilidadPantalla() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [r, setR] = useState<Rentabilidad | null>(null);
  const [op, setOp] = useState<Oportunidad | null>(null);
  const [periodo, setPeriodo] = useState({ desde: '', hasta: '' });
  const [nt, setNt] = useState<{ tasa: string; periodo: 'anual' | 'mensual'; metodo: 'compuesto' | 'simple'; desde: string; motivo: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const finca = me?.fincas.find((x) => x.id === id);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const cargar = useCallback(async (p = periodo) => {
    const d = fechaIso(p.desde), h = fechaIso(p.hasta);
    if (d === 'invalida' || h === 'invalida') return setMsg({ tipo: 'error', t: 'Período: use DD/MM/AAAA.' });
    const q = [d ? `desde=${d}` : '', h ? `hasta=${h}` : ''].filter(Boolean).join('&');
    try {
      setR(await api.get<Rentabilidad>(`/fincas/${id}/rentabilidad${q ? `?${q}` : ''}`));
      setOp(await api.get<Oportunidad>(`/fincas/${id}/costo-oportunidad${h ? `?corte=${h}` : ''}`));
    } catch (e) { fallo(e); }
  }, [id, periodo]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  if (!puede(me, id, 'finanzas:leer')) return <Pantalla titulo="Rentabilidad"><Mensaje tipo="error">Su rol no permite ver la rentabilidad de esta finca.</Mensaje></Pantalla>;
  const editar = puede(me, id, 'finanzas:editar') && !finca?.archivada;

  const grupos = (titulo: string, gs: Grupo[], nombre: (g: Grupo) => string) => gs.length > 0 && <>
    <Texto negrita>{titulo}</Texto>
    {gs.map((g) => <Texto key={g.id ?? 'sin'}>{nombre(g)}: ingresos {formatoMoneda(g.ingresosCentavos)} − costos {formatoMoneda(g.costosCentavos)} = <Texto negrita>{formatoMoneda(g.resultadoCentavos)}</Texto> ({margen(g.margenPorcentaje)})</Texto>)}
  </>;

  const estado = r && (
    <Tarjeta>
      <Texto negrita>Resultado del {fechaDDMMAAAA(r.desde)} al {fechaDDMMAAAA(r.hasta)}</Texto>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Desde (DD/MM/AAAA)" value={periodo.desde} onChangeText={(v) => setPeriodo({ ...periodo, desde: v })} placeholder="1 de enero" /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Campo etiqueta="Hasta (DD/MM/AAAA)" value={periodo.hasta} onChangeText={(v) => setPeriodo({ ...periodo, hasta: v })} placeholder="hoy" /></View>
        <Boton texto="Ver período" variante="secundario" onPress={() => cargar()} />
      </View>
      <Texto>Ingresos: {formatoMoneda(r.ingresosCentavos)} <Texto suave>(ventas de animales {formatoMoneda(r.ventasAnimalesCentavos)}, {r.animalesVendidos} animales · otros {formatoMoneda(r.otrosIngresosCentavos)})</Texto></Texto>
      <Texto>− Costos de operación: {formatoMoneda(r.costosOperacionCentavos)}</Texto>
      <Texto>− Gastos de venta: {formatoMoneda(r.gastosVentaCentavos)}</Texto>
      <Texto>− Compra de los animales vendidos: {formatoMoneda(r.costoCompraVendidosCentavos)}</Texto>
      <Texto>= Resultado: <Texto negrita>{formatoMoneda(r.resultadoCentavos)}</Texto> ({margen(r.margenPorcentaje)})</Texto>
      {r.comprasAnimalesCentavos > 0 && <Texto suave>Compras de animales del período (inversión, no se restan hasta que se venden): {formatoMoneda(r.comprasAnimalesCentavos)}</Texto>}
      {grupos('Por lote', r.porLote, (g) => g.nombre)}
      {grupos('Por sistema productivo', r.porSistema, (g) => (g.id ? SISTEMA[g.id] ?? g.nombre : g.nombre))}
      {r.limitaciones.map((l) => <Texto key={l} suave>ⓘ {l}</Texto>)}
    </Tarjeta>
  );

  const oportunidad = op && (
    <Tarjeta>
      <Texto negrita>Costo de oportunidad del capital en ceba (corte {fechaDDMMAAAA(op.corte)})</Texto>
      {op.tasa
        ? <Texto suave>Tasa {(op.tasa.tasa * 100).toLocaleString('es-CO', { maximumFractionDigits: 4 })} % {op.tasa.diasPeriodo === 365 ? 'anual' : 'mensual'} ({op.tasa.metodo}), vigente desde {fechaDDMMAAAA(op.tasa.vigenteDesde)} · {op.tasa.autor}</Texto>
        : <Texto suave>La finca no tiene tasa de oportunidad definida.</Texto>}
      <Texto suave>{op.formula}</Texto>
      <Texto>Capital: {formatoMoneda(op.capitalCentavos)} · costo de oportunidad: <Texto negrita>{op.totalCentavos === null ? 'sin calcular' : formatoMoneda(op.totalCentavos)}</Texto></Texto>
      {op.ciclos.map((c) => <Texto key={c.cicloId} suave>IDE {c.ide ?? '—'} · {c.dias} días · capital {c.capitalCentavos === null ? 'sin registrar' : formatoMoneda(c.capitalCentavos)} · {c.costoCentavos === null ? '—' : formatoMoneda(c.costoCentavos)}{c.estado !== 'activo' ? ` (${c.estado})` : ''}</Texto>)}
      {op.limitaciones.map((l) => <Texto key={l} suave>ⓘ {l}</Texto>)}
      {editar && !nt && <Boton texto={op.tasa ? 'Cambiar tasa' : 'Definir tasa'} variante="secundario" onPress={() => setNt({ tasa: '', periodo: 'anual', metodo: 'compuesto', desde: '', motivo: '' })} />}
      {nt && <>
        <Campo etiqueta="Tasa (%)" value={nt.tasa} onChangeText={(v) => setNt({ ...nt, tasa: v })} keyboardType="decimal-pad" placeholder="Ej.: 12" />
        <Opciones etiqueta="Período de la tasa" opciones={[{ valor: 'anual', texto: 'Anual' }, { valor: 'mensual', texto: 'Mensual' }]} valor={nt.periodo} onCambio={(v) => setNt({ ...nt, periodo: v })} />
        <Opciones etiqueta="Método" opciones={[{ valor: 'compuesto', texto: 'Compuesto' }, { valor: 'simple', texto: 'Simple' }]} valor={nt.metodo} onCambio={(v) => setNt({ ...nt, metodo: v })} />
        <Campo etiqueta="Tasa vigente desde (DD/MM/AAAA)" value={nt.desde} onChangeText={(v) => setNt({ ...nt, desde: v })} />
        <Campo etiqueta="Motivo (opcional)" value={nt.motivo} onChangeText={(v) => setNt({ ...nt, motivo: v })} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Boton texto="Guardar tasa" onPress={async () => {
            const d = fechaIso(nt.desde), t = numero(nt.tasa);
            if (!d || d === 'invalida') return setMsg({ tipo: 'error', t: 'Indique desde cuándo rige la tasa (DD/MM/AAAA).' });
            if (!t) return setMsg({ tipo: 'error', t: 'Indique la tasa en porcentaje.' });
            try { await api.post(`/fincas/${id}/tasa-oportunidad`, { tasaPorcentaje: t, periodo: nt.periodo, metodo: nt.metodo, vigenteDesde: d, motivo: nt.motivo.trim() || null }); setNt(null); setMsg({ tipo: 'exito', t: 'Tasa guardada.' }); await cargar(); } catch (e) { fallo(e); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setNt(null)} />
        </View>
      </>}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Rentabilidad">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Texto suave>Todo se calcula con lo registrado. Revise las notas ⓘ: indican qué falta para que el resultado sea completo.</Texto>
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start', marginTop: 8 }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{estado}</View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>{oportunidad}</View>
      </View>
    </Pantalla>
  );
}
