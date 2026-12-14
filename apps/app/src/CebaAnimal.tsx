/** Ceba en la ficha del animal (§10): ciclo activo con GDP, clase, comparación con el lote y proyección; inicio, ajustes y cierre. */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { NOMBRE_ORIGEN_CEBA, NOMBRE_SISTEMA_ALIMENTACION, fechaDDMMAAAA, formatoMoneda, formatoNumero } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import { encolarCeba, sincronizar } from './lib/cola';
import type { CicloCeba, FichaCeba } from './lib/tipos';
import { fechaIso } from './sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Tarjeta, Texto } from './ui';

export const OPCIONES_SISTEMA = Object.entries(NOMBRE_SISTEMA_ALIMENTACION).map(([valor, texto]) => ({ valor, texto }));
const OPCIONES_ORIGEN = Object.entries(NOMBRE_ORIGEN_CEBA).map(([valor, texto]) => ({ valor, texto }));
const MOTIVOS_CIERRE: Record<string, string> = { muerte: 'Muerte', descarte: 'Descarte', cambio_sistema: 'Pasa a otro sistema (cría, levante)', otro: 'Otro' };
const kg = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '—' : `${formatoNumero(v, d)} kg`);
const num = (t: string) => (t.trim() ? Number(t.replace(/\./g, '').replace(',', '.')) : null);
const numKg = (t: string) => (t.trim() ? Number(t.replace(',', '.')) : null);

export function textoGdp(c: CicloCeba): string {
  const g = c.analisis.gdp;
  if (!g) return c.analisis.gdpLimitacion ?? 'Sin datos suficientes';
  return `${formatoNumero(g.acumulada, 3)} kg/día acumulada${g.periodo !== null ? ` · ${formatoNumero(g.periodo, 3)} último período` : ''}`;
}

export function textoProyeccion(c: CicloCeba): string | null {
  const p = c.analisis.proyeccion;
  if (p.estado === 'sin_objetivo') return null;
  if (p.estado === 'alcanzado') return `Peso objetivo alcanzado (${kg(c.pesoObjetivoKg, 0)}).`;
  if (p.estado === 'sin_datos') return p.limitacion;
  return `Estimación: llegaría a ${kg(c.pesoObjetivoKg, 0)} hacia el ${fechaDDMMAAAA(p.fechaProyectada!)} (${p.diasParaObjetivo} días)${p.aTiempo === false ? ', después de la fecha objetivo' : p.aTiempo ? ', antes de la fecha objetivo' : ''}.${p.pesoEnFechaObjetivo !== null ? ` En la fecha objetivo pesaría unos ${kg(p.pesoEnFechaObjetivo, 0)}.` : ''}`;
}

export function textoFrenteAlLote(c: CicloCeba): string | null {
  const f = c.frenteAlLote;
  if (!f) return null;
  const signo = f.kgDia > 0 ? '+' : '';
  return `Frente al promedio del lote: ${signo}${formatoNumero(f.kgDia, 3)} kg/día${f.porcentaje !== null ? ` (${signo}${formatoNumero(f.porcentaje, 1)} %)` : ''}`;
}

export function CebaAnimal({ animalId, fincaId, activo, alCambiar }: { animalId: string; fincaId: string; activo: boolean; alCambiar: () => void }) {
  const { me } = useSesion();
  const [ficha, setFicha] = useState<FichaCeba | null>(null);
  const [modo, setModo] = useState<'ver' | 'iniciar' | 'ajustar' | 'cerrar'>('ver');
  const [f, setF] = useState({ fecha: '', origen: 'compra', sistema: 'pastoreo', peso: '', precio: '', objetivo: '', fechaObj: '', minimo: '', obs: '', motivo: 'descarte', detalle: '' });
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setFicha(await api.get<FichaCeba>(`/animales/${animalId}/ceba`)); } catch { setFicha(null); }
  }, [animalId]);
  useEffect(() => { cargar(); }, [cargar]);

  if (!me || !puede(me, fincaId, 'ceba:leer')) return null;
  const editar = puede(me, fincaId, 'ceba:editar') && activo;
  const finanzas = puede(me, fincaId, 'finanzas:editar');
  const c = ficha?.activo ?? null;
  if (!c && !editar && !ficha?.anteriores.length) return null;
  const err = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const iniciar = async () => {
    const dia = fechaIso(f.fecha);
    if (dia === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    const fechaObj = fechaIso(f.fechaObj);
    if (fechaObj === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha objetivo: use DD/MM/AAAA.' });
    const ocurrido = dia ? new Date(`${dia}T12:00:00`) : new Date();
    const precio = num(f.precio);
    const datos: Record<string, unknown> = {
      origen: f.origen, sistemaAlimentacion: f.sistema, pesoEntradaKg: numKg(f.peso), pesoObjetivoKg: numKg(f.objetivo), fechaObjetivo: fechaObj,
      pesoMinimoVentaKg: numKg(f.minimo), observaciones: f.obs.trim() || null, ...(finanzas && precio !== null ? { precioCompraCentavos: Math.round(precio * 100) } : {}),
    };
    await encolarCeba(me.usuario.id, fincaId, animalId, datos, `inicio${datos.pesoEntradaKg ? ` con ${datos.pesoEntradaKg} kg` : ''}`, ocurrido);
    const s = await sincronizar(api, me.usuario.id);
    if (s.errores) setMsg({ tipo: 'aviso', t: 'Guardado en el dispositivo. Se enviará cuando haya conexión.' });
    else if (s.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó el registro. Revise el motivo en Sincronización.' });
    else { setMsg({ tipo: 'exito', t: 'Ciclo de ceba iniciado.' }); await cargar(); alCambiar(); }
    setModo('ver');
  };

  return (
    <Tarjeta>
      <Texto negrita>Ceba</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {c && modo === 'ver' && <>
        <Texto>En ceba desde el {fechaDDMMAAAA(c.fechaIngreso)} ({c.analisis.diasEnCeba} días) · {NOMBRE_SISTEMA_ALIMENTACION[c.sistemaAlimentacion as keyof typeof NOMBRE_SISTEMA_ALIMENTACION] ?? c.sistemaAlimentacion}</Texto>
        <Texto suave>Entrada: {kg(c.analisis.pesoEntrada?.kg)} · actual: {kg(c.analisis.ultimoPeso?.kg)}{c.analisis.ultimoPesoArrobas !== null ? ` (${formatoNumero(c.analisis.ultimoPesoArrobas, 2)} @)` : ''}{c.analisis.gananciaKg !== null ? ` · ganancia ${kg(c.analisis.gananciaKg)}` : ''}</Texto>
        <Texto>GDP: <Texto negrita>{textoGdp(c)}</Texto>{c.analisis.clase ? ` · clase ${c.analisis.clase.nombre.toLowerCase()}` : ''}</Texto>
        {textoFrenteAlLote(c) && <Texto suave>{textoFrenteAlLote(c)}</Texto>}
        <Texto suave>Objetivo: {kg(c.pesoObjetivoKg, 0)}{c.fechaObjetivo ? ` para el ${fechaDDMMAAAA(c.fechaObjetivo)}` : ''} · peso mínimo de venta: {kg(c.pesoMinimoVentaKg, 0)}{c.analisis.alcanzaPesoMinimoVenta ? ' (ya lo alcanza)' : ''}</Texto>
        {textoProyeccion(c) && <Texto suave>{textoProyeccion(c)}</Texto>}
        {c.precioCompraCentavos !== null && <Texto suave>Precio de compra: {formatoMoneda(c.precioCompraCentavos)}</Texto>}
        {c.valorEstimadoCentavos !== null && <Texto suave>Valor estimado al precio de mercado registrado: {formatoMoneda(c.valorEstimadoCentavos)} (estimación, no es un ingreso)</Texto>}
        {c.analisis.sugerencias.map((s) => <Mensaje key={s} tipo="aviso">{s}</Mensaje>)}
        {editar && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Boton texto="Ajustar objetivos" variante="secundario" onPress={() => { setF({ ...f, sistema: c.sistemaAlimentacion, objetivo: c.pesoObjetivoKg?.toString() ?? '', fechaObj: c.fechaObjetivo ? fechaDDMMAAAA(c.fechaObjetivo) : '', minimo: c.pesoMinimoVentaKg?.toString() ?? '' }); setModo('ajustar'); setMsg(null); }} />
          <Boton texto="Cerrar ciclo" variante="secundario" onPress={() => { setModo('cerrar'); setMsg(null); }} />
        </View>}
      </>}
      {!c && modo === 'ver' && editar && <>
        <Texto suave>El animal no está en ceba.</Texto>
        <Boton texto="Iniciar ceba" variante="secundario" onPress={() => { setModo('iniciar'); setMsg(null); }} />
      </>}
      {modo === 'iniciar' && <>
        <Campo etiqueta="Fecha de ingreso (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Opciones etiqueta="Origen" opciones={OPCIONES_ORIGEN} valor={f.origen} onCambio={(v) => setF({ ...f, origen: v })} />
        <Opciones etiqueta="Sistema de alimentación" opciones={OPCIONES_SISTEMA} valor={f.sistema} onCambio={(v) => setF({ ...f, sistema: v })} />
        <Campo etiqueta="Peso de entrada (kg, opcional)" value={f.peso} onChangeText={(v) => setF({ ...f, peso: v })} keyboardType="decimal-pad" ayuda="Queda registrado como pesaje del animal." />
        {finanzas && <Campo etiqueta="Precio de compra (COP, opcional)" value={f.precio} onChangeText={(v) => setF({ ...f, precio: v })} keyboardType="number-pad" />}
        <Campo etiqueta="Peso objetivo (kg, opcional)" value={f.objetivo} onChangeText={(v) => setF({ ...f, objetivo: v })} keyboardType="decimal-pad" />
        <Campo etiqueta="Fecha objetivo (DD/MM/AAAA, opcional)" value={f.fechaObj} onChangeText={(v) => setF({ ...f, fechaObj: v })} />
        <Campo etiqueta="Peso mínimo de venta (kg, opcional)" value={f.minimo} onChangeText={(v) => setF({ ...f, minimo: v })} keyboardType="decimal-pad" />
        <Boton texto="Iniciar ceba" onPress={iniciar} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
      {modo === 'ajustar' && c && <>
        <Opciones etiqueta="Sistema de alimentación" opciones={OPCIONES_SISTEMA} valor={f.sistema} onCambio={(v) => setF({ ...f, sistema: v })} />
        <Campo etiqueta="Peso objetivo (kg)" value={f.objetivo} onChangeText={(v) => setF({ ...f, objetivo: v })} keyboardType="decimal-pad" />
        <Campo etiqueta="Fecha objetivo (DD/MM/AAAA)" value={f.fechaObj} onChangeText={(v) => setF({ ...f, fechaObj: v })} />
        <Campo etiqueta="Peso mínimo de venta (kg)" value={f.minimo} onChangeText={(v) => setF({ ...f, minimo: v })} keyboardType="decimal-pad" />
        <Boton texto="Guardar cambios" onPress={async () => {
          const fechaObj = fechaIso(f.fechaObj);
          if (fechaObj === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha objetivo: use DD/MM/AAAA.' });
          try {
            await api.patch(`/ceba/${c.id}`, { version: c.version, sistemaAlimentacion: f.sistema, pesoObjetivoKg: numKg(f.objetivo), fechaObjetivo: fechaObj, pesoMinimoVentaKg: numKg(f.minimo) });
            setMsg({ tipo: 'exito', t: 'Objetivos actualizados. El cambio queda en la auditoría.' }); setModo('ver'); await cargar();
          } catch (e) { err(e); }
        }} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
      {modo === 'cerrar' && c && <>
        <Texto suave>La venta se registrará en el módulo de ventas, que cierra el ciclo con su fecha, peso y precio. Aquí se cierra por otros motivos.</Texto>
        <Opciones etiqueta="Motivo" opciones={Object.entries(MOTIVOS_CIERRE).map(([valor, texto]) => ({ valor, texto }))} valor={f.motivo} onCambio={(v) => setF({ ...f, motivo: v })} />
        <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = hoy)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Campo etiqueta="Detalle (opcional)" value={f.detalle} onChangeText={(v) => setF({ ...f, detalle: v })} />
        <Boton texto="Cerrar ciclo" variante="peligro" onPress={async () => {
          const dia = fechaIso(f.fecha);
          if (dia === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
          try {
            const hoy = new Date(); const local = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
            await api.post(`/ceba/${c.id}/cerrar`, { fecha: dia ?? local, motivo: f.motivo, detalle: f.detalle.trim() || null });
            setMsg({ tipo: 'exito', t: 'Ciclo cerrado. Se conserva en el historial.' }); setModo('ver'); await cargar(); alCambiar();
          } catch (e) { err(e); }
        }} />
        <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
      </>}
      {modo === 'ver' && ficha?.anteriores.map((x) => (
        <Texto key={x.id} suave>Ciclo anterior: {fechaDDMMAAAA(x.fechaIngreso)} a {x.cerradoEn ? fechaDDMMAAAA(x.cerradoEn) : '—'} · {MOTIVOS_CIERRE[x.motivoCierre ?? ''] ?? x.motivoCierre}{x.analisis.gdp ? ` · GDP ${formatoNumero(x.analisis.gdp.acumulada, 3)} kg/día` : ''}</Texto>
      ))}
    </Tarjeta>
  );
}
