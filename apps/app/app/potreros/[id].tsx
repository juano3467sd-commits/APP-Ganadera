import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { EXPLICACION_METODOS, fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api, ErrorApi } from '../../src/lib/api';
import { puede, useSesion } from '../../src/lib/sesion';
import type { DetallePotrero, ResultadoAforo } from '../../src/lib/tipos';
import { NOMBRE_SITUACION, ResumenCapacidad } from '../../src/potreros-ui';
import { Boton, Campo, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../src/ui';

const TIPOS_MANT = [
  { valor: 'fumigacion', texto: 'Fumigación' }, { valor: 'limpieza', texto: 'Limpieza' }, { valor: 'corte', texto: 'Corte' },
  { valor: 'fertilizacion', texto: 'Fertilización' }, { valor: 'aplicacion', texto: 'Aplicación' }, { valor: 'otro', texto: 'Otro' },
] as const;
const ESTADOS = [{ valor: 'activo', texto: 'Activo' }, { valor: 'mantenimiento', texto: 'En mantenimiento' }, { valor: 'inactivo', texto: 'Inactivo' }] as const;
const hoy = () => new Date().toISOString().slice(0, 10);
const num = (v: string) => Number(v.replace(',', '.'));

function Aforo({ r }: { r: ResultadoAforo }) {
  return (
    <View>
      <Texto>Materia seca: {formatoNumero(r.materiaSecaKgHa, 0)} kg/ha · Forraje aprovechable: {formatoNumero(r.ofertaKgMs, 0)} kg MS</Texto>
      <Texto>Alcanza para {formatoNumero(r.uggDia, 1)} UGG-día{r.capacidadUgg !== null ? ` · ${formatoNumero(r.capacidadUgg, 2)} UGG en los días de ocupación` : ''}</Texto>
      {r.duracionDias !== null && r.duracionDias !== undefined && <Texto>Duración estimada para el lote actual: {r.duracionDias} días{r.uggLoteParcial ? ' (lote con pesajes incompletos)' : ''}</Texto>}
      {r.advertencias.map((w) => <Texto key={w} suave>⚠ {w}</Texto>)}
    </View>
  );
}

export default function DetallePotreroPantalla() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [p, setP] = useState<DetallePotrero | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [mant, setMant] = useState<{ tipo: (typeof TIPOS_MANT)[number]['valor'] | null; fecha: string; responsable: string; descripcion: string }>({ tipo: null, fecha: hoy(), responsable: '', descripcion: '' });
  const [af, setAf] = useState({ muestras: '', marco: '1', ms: '20', util: '50' });
  const cargar = useCallback(async () => {
    try { setP(await api.get<DetallePotrero>(`/potreros/${id}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  if (!p || !me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editor = puede(me, p.fincaId, 'potreros_lotes:editar');
  const error = (e: unknown) => setMsg({ tipo: e instanceof ErrorApi && e.codigo === 'conflicto_version' ? 'aviso' : 'error', t: (e as Error).message });

  return (
    <Pantalla titulo={`${p.codigo} · ${p.nombre}`}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Etiqueta>{NOMBRE_SITUACION[p.rotacion.situacion]}</Etiqueta>
              {p.areaHa !== null && <Etiqueta>{formatoNumero(p.areaHa, 2)} ha</Etiqueta>}
              {p.tipoPasto && <Etiqueta>{p.tipoPasto}</Etiqueta>}
            </View>
            <Texto>Capacidad: {p.metodoCapacidad ? `${formatoNumero(p.capacidadValor ?? 0, 3)} ${EXPLICACION_METODOS[p.metodoCapacidad].unidad}` : 'sin configurar'}</Texto>
            <Texto>Ocupación {p.diasOcupacion ?? '—'} días · Descanso {p.diasDescanso ?? '—'} días</Texto>
            {p.loteActual
              ? <Link href={`/lotes/${p.loteActual.id}`}><Texto negrita>Lote {p.loteActual.codigo} desde {fechaDDMMAAAA(p.loteActual.entrada)} →</Texto></Link>
              : <Texto suave>Sin lote asignado.</Texto>}
            <ResumenCapacidad p={p} />
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Rotación sugerida</Texto>
            {p.rotacion.salidaSugerida && <Texto>{p.rotacion.vencida ? '⚠ Vencida · ' : ''}Salida sugerida: {fechaDDMMAAAA(p.rotacion.salidaSugerida)}</Texto>}
            {p.rotacion.disponibleDesde && <Texto>Descanso completo: {fechaDDMMAAAA(p.rotacion.disponibleDesde)}</Texto>}
            <Texto suave>{p.rotacion.explicacion}</Texto>
          </Tarjeta>
          {editor && (
            <Tarjeta>
              <Opciones etiqueta="Estado del potrero" opciones={ESTADOS} valor={p.estado} onCambio={async (estado) => {
                try { await api.patch(`/potreros/${p.id}`, { version: p.version, estado }); setMsg({ tipo: 'exito', t: 'Estado actualizado.' }); await cargar(); } catch (e) { error(e); await cargar(); }
              }} />
            </Tarjeta>
          )}
          <Tarjeta>
            <Texto negrita>Historial de ocupación y descanso</Texto>
            {p.ocupaciones.length === 0 && <Texto suave>Sin ocupaciones registradas.</Texto>}
            {p.ocupaciones.map((o) => (
              <View key={o.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 8, marginTop: 8 }}>
                <Texto>Lote {o.loteCodigo}: {fechaDDMMAAAA(o.entrada)} → {o.salida ? fechaDDMMAAAA(o.salida) : 'actual'} · {o.dias} días · {o.animalesEntrada} animales</Texto>
                {o.descansoPrevioDias !== null && <Texto suave>Descanso previo: {o.descansoPrevioDias} días</Texto>}
              </View>
            ))}
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Aforo</Texto>
            <Texto suave>Lance el marco en varios puntos del potrero, corte el pasto a la altura de pastoreo y pese cada muestra.</Texto>
            {p.ultimoAforo && <View style={{ marginVertical: 6 }}><Texto>Último aforo: {fechaDDMMAAAA(p.ultimoAforo.fecha)}</Texto><Aforo r={p.ultimoAforo.resultados} /></View>}
            {editor && <>
              <Campo etiqueta="Peso de cada muestra (kg), separados por espacio" value={af.muestras} onChangeText={(v) => setAf({ ...af, muestras: v })} ayuda="Mínimo 3 muestras; se recomiendan 5 o más." />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Campo etiqueta="Marco (m²)" value={af.marco} onChangeText={(v) => setAf({ ...af, marco: v })} keyboardType="decimal-pad" /></View>
                <View style={{ flex: 1 }}><Campo etiqueta="% mat. seca" value={af.ms} onChangeText={(v) => setAf({ ...af, ms: v })} keyboardType="decimal-pad" /></View>
                <View style={{ flex: 1 }}><Campo etiqueta="% uso" value={af.util} onChangeText={(v) => setAf({ ...af, util: v })} keyboardType="decimal-pad" /></View>
              </View>
              <Boton texto="Calcular y guardar aforo" onPress={async () => {
                try {
                  const muestrasKg = af.muestras.split(/[\s;]+/).filter(Boolean).map(num);
                  await api.post(`/potreros/${p.id}/aforos`, { fecha: hoy(), muestrasKg, areaMarcoM2: num(af.marco), porcentajeMateriaSeca: num(af.ms), porcentajeUtilizacion: num(af.util) });
                  setAf({ ...af, muestras: '' }); setMsg({ tipo: 'exito', t: 'Aforo guardado. Los resultados son estimaciones.' }); await cargar();
                } catch (e) { error(e); }
              }} />
            </>}
            <Texto suave>Resultados estimados: orientan la decisión y no sustituyen una evaluación técnica.</Texto>
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Mantenimiento</Texto>
            {editor && <>
              <Opciones opciones={TIPOS_MANT} valor={mant.tipo} onCambio={(tipo) => setMant({ ...mant, tipo })} />
              <Campo etiqueta="Fecha programada (AAAA-MM-DD)" value={mant.fecha} onChangeText={(v) => setMant({ ...mant, fecha: v })} />
              <Campo etiqueta="Responsable" value={mant.responsable} onChangeText={(v) => setMant({ ...mant, responsable: v })} />
              <Campo etiqueta="Descripción" value={mant.descripcion} onChangeText={(v) => setMant({ ...mant, descripcion: v })} />
              <Boton texto="Programar" variante="secundario" onPress={async () => {
                if (!mant.tipo) { setMsg({ tipo: 'error', t: 'Elija el tipo de mantenimiento.' }); return; }
                try {
                  await api.post(`/potreros/${p.id}/mantenimientos`, { tipo: mant.tipo, fechaProgramada: mant.fecha, responsable: mant.responsable || null, descripcion: mant.descripcion || null });
                  setMant({ tipo: null, fecha: hoy(), responsable: '', descripcion: '' }); setMsg({ tipo: 'exito', t: 'Mantenimiento programado.' }); await cargar();
                } catch (e) { error(e); }
              }} />
            </>}
            {p.mantenimientos.map((m) => (
              <View key={m.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 8, marginTop: 8 }}>
                <Texto>{TIPOS_MANT.find((t) => t.valor === m.tipo)?.texto ?? m.tipo} · {m.estado.replace('_', ' ')}{m.responsable ? ` · ${m.responsable}` : ''}</Texto>
                <Texto suave>Programado {fechaDDMMAAAA(m.fechaProgramada)}{m.fechaRealizada ? ` · realizado ${fechaDDMMAAAA(m.fechaRealizada)}` : ''}{m.descripcion ? ` · ${m.descripcion}` : ''}</Texto>
                {editor && (m.estado === 'programado' || m.estado === 'en_proceso') && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Boton texto="Marcar realizado" variante="secundario" onPress={async () => {
                      try { await api.patch(`/mantenimientos/${m.id}`, { version: m.version, estado: 'realizado', fechaRealizada: hoy() }); await cargar(); } catch (e) { error(e); }
                    }} />
                    <Boton texto="Cancelar" variante="secundario" onPress={async () => {
                      try { await api.patch(`/mantenimientos/${m.id}`, { version: m.version, estado: 'cancelado' }); await cargar(); } catch (e) { error(e); }
                    }} />
                  </View>
                )}
              </View>
            ))}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
