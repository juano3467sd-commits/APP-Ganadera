/** Ceba de la finca (§10): animales en ceba por lote, GDP y clases, comparación con el promedio, proyecciones, sugerencias y precio de mercado manual. */
import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoMoneda, formatoNumero } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { CebaFinca, CicloCeba, Lote } from '../../../src/lib/tipos';
import { OPCIONES_SISTEMA, textoFrenteAlLote, textoProyeccion } from '../../../src/CebaAnimal';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const DIRECCION = ['propietario', 'copropietario', 'gerente', 'administrador'];

function FilaAnimal({ c, ancho }: { c: CicloCeba; ancho: boolean }) {
  const g = c.analisis.gdp;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6, flexDirection: ancho ? 'row' : 'column', gap: ancho ? 16 : 2 }}>
      <View style={{ width: ancho ? 90 : undefined }}>
        <Link href={`/animales/${c.animalId}`}><Texto negrita>{c.ide ?? '—'}</Texto></Link>
      </View>
      <View style={{ flex: 1 }}>
        <Texto>
          {c.analisis.ultimoPeso ? `${formatoNumero(c.analisis.ultimoPeso.kg, 1)} kg` : 'sin peso'} · {g ? `GDP ${formatoNumero(g.acumulada, 3)} kg/día` : 'GDP sin datos suficientes'}{c.analisis.clase ? ` · clase ${c.analisis.clase.nombre.toLowerCase()}` : ''}
        </Texto>
        {textoFrenteAlLote(c) && <Texto suave>{textoFrenteAlLote(c)}</Texto>}
        {textoProyeccion(c) && <Texto suave>{textoProyeccion(c)}</Texto>}
        {c.valorEstimadoCentavos !== null && <Texto suave>Valor estimado: {formatoMoneda(c.valorEstimadoCentavos)}</Texto>}
        {c.analisis.sugerencias.map((s) => <Texto key={s} suave>• {s}</Texto>)}
      </View>
    </View>
  );
}

export default function CebaFincaPantalla() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [datos, setDatos] = useState<CebaFinca | null>(null);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const [cl, setCl] = useState({ baja: '', media: '' });
  const [pm, setPm] = useState({ precio: '', fuente: '', fecha: '' });
  const [il, setIl] = useState({ lote: null as string | null, sistema: 'pastoreo', fecha: '', objetivo: '' });
  const finca = me?.fincas.find((f) => f.id === id);

  const cargar = useCallback(async () => {
    try {
      const d = await api.get<CebaFinca>(`/fincas/${id}/ceba`);
      setDatos(d);
      setCl({ baja: String(d.clases[0]?.maxInclusivo ?? ''), media: String(d.clases[1]?.maxInclusivo ?? '') });
      setLotes((await api.get<Lote[]>(`/fincas/${id}/lotes`)).filter((l) => l.estado === 'activo'));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editar = puede(me, id, 'ceba:editar');
  const finanzasEditar = puede(me, id, 'finanzas:editar');
  const direccion = finca?.roles.some((r) => DIRECCION.includes(r)) ?? false;
  const ok = async (t: string) => { setMsg({ tipo: 'exito', t }); await cargar(); };
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  const total = datos?.lotes.reduce((s, l) => s + l.animales.length, 0) ?? 0;

  const clases = datos && (
    <Tarjeta>
      <Texto negrita>Clases de GDP</Texto>
      {datos.clases.map((c) => (
        <Texto key={c.codigo}>{c.nombre}: {c.minExclusivo === null ? `hasta ${formatoNumero(c.maxInclusivo!, 2)}` : c.maxInclusivo === null ? `más de ${formatoNumero(c.minExclusivo, 2)}` : `más de ${formatoNumero(c.minExclusivo, 2)} y hasta ${formatoNumero(c.maxInclusivo, 2)}`} kg/día</Texto>
      ))}
      {direccion && <>
        <Campo etiqueta="Límite de la clase baja (kg/día)" value={cl.baja} onChangeText={(v) => setCl({ ...cl, baja: v })} keyboardType="decimal-pad" />
        <Campo etiqueta="Límite de la clase media (kg/día)" value={cl.media} onChangeText={(v) => setCl({ ...cl, media: v })} keyboardType="decimal-pad" />
        <Boton texto="Guardar clases" variante="secundario" onPress={async () => {
          try { await api.put(`/cuentas/${finca!.cuentaId}/clases-gdp`, { bajaMax: Number(cl.baja.replace(',', '.')), mediaMax: Number(cl.media.replace(',', '.')) }); await ok('Clases actualizadas para toda la cuenta.'); } catch (e) { fallo(e); }
        }} />
      </>}
    </Tarjeta>
  );

  const precio = datos?.verFinanzas && (
    <Tarjeta>
      <Texto negrita>Precio de mercado (manual)</Texto>
      {datos.precioMercado
        ? <Texto>{formatoMoneda(datos.precioMercado.precioKgCentavos)} por kg · {datos.precioMercado.fuente} · {fechaDDMMAAAA(datos.precioMercado.fecha)}</Texto>
        : <Texto suave>Sin precio registrado: no se calcula el valor estimado.</Texto>}
      <Texto suave>Es una referencia para estimar el valor del ganado; no modifica compras ni ventas.</Texto>
      {finanzasEditar && <>
        <Campo etiqueta="Precio por kg en pie (COP)" value={pm.precio} onChangeText={(v) => setPm({ ...pm, precio: v })} keyboardType="number-pad" />
        <Campo etiqueta="Fuente (subasta, frigorífico, comprador)" value={pm.fuente} onChangeText={(v) => setPm({ ...pm, fuente: v })} />
        <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={pm.fecha} onChangeText={(v) => setPm({ ...pm, fecha: v })} />
        <Boton texto="Registrar precio" variante="secundario" onPress={async () => {
          const f = fechaIso(pm.fecha);
          const p = Number(pm.precio.replace(/\./g, '').replace(',', '.'));
          if (f === 'invalida' || !(p > 0) || !pm.fuente.trim()) return setMsg({ tipo: 'error', t: 'Indique precio, fuente y una fecha válida.' });
          try { await api.post(`/fincas/${id}/precios-mercado`, { fecha: f ?? datos.hoy, precioKgCentavos: Math.round(p * 100), fuente: pm.fuente.trim() }); setPm({ precio: '', fuente: '', fecha: '' }); await ok('Precio registrado.'); } catch (e) { fallo(e); }
        }} />
      </>}
    </Tarjeta>
  );

  const iniciarLote = editar && (
    <Tarjeta>
      <Texto negrita>Iniciar ceba de un lote</Texto>
      <Texto suave>Inicia el ciclo para los animales del lote que no estén en ceba. Usa los pesajes que ya tienen; registre un pesaje si falta el peso de entrada.</Texto>
      <Opciones etiqueta="Lote" opciones={lotes.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={il.lote} onCambio={(v) => setIl({ ...il, lote: v })} />
      <Opciones etiqueta="Sistema de alimentación" opciones={OPCIONES_SISTEMA} valor={il.sistema} onCambio={(v) => setIl({ ...il, sistema: v })} />
      <Campo etiqueta="Peso objetivo (kg, opcional)" value={il.objetivo} onChangeText={(v) => setIl({ ...il, objetivo: v })} keyboardType="decimal-pad" />
      <Campo etiqueta="Fecha de ingreso (DD/MM/AAAA, vacío = hoy)" value={il.fecha} onChangeText={(v) => setIl({ ...il, fecha: v })} />
      <Boton texto="Iniciar ceba del lote" variante="secundario" onPress={async () => {
        const f = fechaIso(il.fecha);
        if (f === 'invalida' || !il.lote) return setMsg({ tipo: 'error', t: 'Elija el lote y una fecha válida.' });
        try {
          const r = await api.post<{ iniciados: number; omitidos: { ide: string | null; motivo: string }[] }>(`/lotes/${il.lote}/ceba`, {
            ocurridoEn: (f ? new Date(`${f}T12:00:00`) : new Date()).toISOString(), origen: 'otro', sistemaAlimentacion: il.sistema,
            pesoObjetivoKg: il.objetivo.trim() ? Number(il.objetivo.replace(',', '.')) : null,
          });
          setIl({ lote: null, sistema: 'pastoreo', fecha: '', objetivo: '' });
          await ok(`Ceba iniciada para ${r.iniciados} animales.${r.omitidos.length ? ` Omitidos: ${r.omitidos.map((o) => `${o.ide ?? 'sin IDE'} (${o.motivo.toLowerCase()})`).join(', ')}` : ''}`);
        } catch (e) { fallo(e); }
      }} />
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Ceba">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          {datos && total === 0 && <Tarjeta><Texto>No hay animales en ceba en esta finca.</Texto>{editar && <Texto suave>Inicie el ciclo desde la ficha del animal o para un lote completo.</Texto>}</Tarjeta>}
          {datos?.lotes.map((g) => {
            const r = g.resumen;
            const orden = [...g.animales].sort((a, b) => (b.analisis.gdp?.acumulada ?? -99) - (a.analisis.gdp?.acumulada ?? -99));
            return (
              <Tarjeta key={g.lote?.id ?? 'sin-lote'}>
                <Texto negrita>{g.lote ? `Lote ${g.lote.codigo} · ${g.lote.nombre}` : 'Sin lote'} ({r.n} en ceba)</Texto>
                <Texto>GDP promedio: <Texto negrita>{r.gdpPromedio !== null ? `${formatoNumero(r.gdpPromedio, 3)} kg/día` : 'sin datos suficientes'}</Texto>{r.pesoPromedio !== null ? ` · peso promedio ${formatoNumero(r.pesoPromedio, 1)} kg` : ''}</Texto>
                <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
                  {datos.clases.map((c) => <Texto key={c.codigo}><Texto negrita>{r.porClase[c.codigo] ?? 0}</Texto> {c.nombre.toLowerCase()}</Texto>)}
                </View>
                {r.limitacion && <Texto suave>{r.limitacion}</Texto>}
                {r.sugerencia && <Mensaje tipo="aviso">{r.sugerencia}</Mensaje>}
                {orden.map((c) => <FilaAnimal key={c.id} c={c} ancho={ancho} />)}
              </Tarjeta>
            );
          })}
          <Texto suave>Las proyecciones son estimaciones con la GDP del ciclo. La app sugiere; no mueve animales ni define cantidades de alimento.</Texto>
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {clases}
          {precio}
          {iniciarLote}
        </View>
      </View>
    </Pantalla>
  );
}
