import { useCallback, useEffect, useState } from 'react';
import { Link, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero, kgAArrobas, redondear } from '@ganadera/domain';
import { api } from '../../src/lib/api';
import { puede, useSesion } from '../../src/lib/sesion';
import { encolarPesaje, sincronizar } from '../../src/lib/cola';
import type { FichaAnimal } from '../../src/lib/tipos';
import { CuarentenaAnimal } from '../../src/CuarentenaAnimal';
import { SanidadAnimal } from '../../src/SanidadAnimal';
import { NOMBRE_EVENTO_REPRO, ReproduccionAnimal } from '../../src/ReproduccionAnimal';
import { CebaAnimal } from '../../src/CebaAnimal';
import { AlimentacionAnimal } from '../../src/AlimentacionAnimal';
import { NOMBRE_ESTADO_ENFERMEDAD, nombreTipo } from '../../src/sanidad-ui';
import { CostosAnimal } from '../../src/CostosAnimal';
import { EditarAnimal } from '../../src/EditarAnimal';
import { Boton, Campo, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto, useEsAncho } from '../../src/ui';

const NOMBRE_EVENTO: Record<string, string> = { alta: 'Ingreso', pesaje: 'Pesaje', cambio_estado: 'Cambio de estado', identificacion: 'Identificación', correccion: 'Corrección', observacion: 'Observación', ubicacion: 'Ubicación', cuarentena: 'Cuarentena', sanidad: 'Sanidad', enfermedad: 'Enfermedad', reproduccion: 'Reproducción', ceba: 'Ceba', alimentacion: 'Alimentación' };

function detalleSanidad(d: Record<string, any>): string {
  if (d.enfermedadId) return `${d.nombre} · ${(NOMBRE_ESTADO_ENFERMEDAD[d.estado] ?? d.estado).toLowerCase()}`;
  const meds = Array.isArray(d.medicamentos) ? d.medicamentos.map((m: { nombre: string }) => m.nombre).join(', ') : '';
  const grupo = d.alcance === 'lote' ? ` (lote ${d.loteCodigo}, ${d.animalesEnRegistro} animales)` : d.alcance === 'seleccion' ? ` (grupo de ${d.animalesEnRegistro})` : '';
  return `${nombreTipo(d.tipoSanitario)}${meds ? `: ${meds}` : ''}${grupo}`;
}

function detalleRepro(d: Record<string, any>): string {
  const t = NOMBRE_EVENTO_REPRO[d.tipoRepro] ?? d.tipoRepro;
  const extra = d.resultado ? ` ${({ prenada: 'preñada', vacia: 'vacía', dudosa: 'dudosa' } as Record<string, string>)[d.resultado]}${d.fecha_probable_parto ? `, parto probable ${fechaDDMMAAAA(d.fecha_probable_parto)}` : ''}`
    : d.tipo_parto ? ` ${d.tipo_parto}` : d.peso_kg ? ` ${formatoNumero(Number(d.peso_kg), 1)} kg` : d.valor ? ` ${formatoNumero(Number(d.valor), 2)}` : '';
  return `${t}${extra}`;
}

function detalleCeba(d: Record<string, any>): string {
  if (d.accion === 'inicio') return `inicio del ciclo${d.pesoEntradaKg ? ` con ${formatoNumero(Number(d.pesoEntradaKg), 1)} kg` : ''}`;
  if (d.accion === 'cierre') return `cierre del ciclo (${d.motivo})`;
  if (d.accion === 'cambio_sistema') return 'cambio de sistema de alimentación';
  return '';
}

function detalleAlimentacion(d: Record<string, any>): string {
  if (d.accion === 'cambio_protocolo') return d.anterior ? `cambio de protocolo de ${d.anterior.nombre} a ${d.nuevo?.nombre}` : `inicio del protocolo ${d.nuevo?.nombre}`;
  if (d.accion === 'fin_protocolo') return `fin del protocolo ${d.anterior?.nombre ?? ''}`;
  return '';
}

function detalleUbicacion(d: Record<string, unknown>): string {
  switch (d.accion) {
    case 'ingreso_lote': return `ingresó al lote ${d.loteCodigo}${d.loteAnteriorCodigo ? ` (desde ${d.loteAnteriorCodigo})` : ''}${d.origen === 'division' ? ' por división' : d.origen === 'fusion' ? ' por fusión' : ''}`;
    case 'salida_lote': return `salió del lote ${d.loteCodigo}`;
    case 'entrada_potrero': return `entró al potrero ${d.potreroCodigo} con el lote ${d.loteCodigo ?? ''}`.trim();
    case 'salida_potrero': return `salió del potrero ${d.potreroCodigo}`;
    case 'salida_finca': return `salió hacia la finca ${d.fincaDestino}`;
    case 'ingreso_finca': return `llegó desde la finca ${d.fincaOrigen}`;
    case 'ingreso': return 'ingresó';
    case 'salida': return 'salida autorizada';
    default: return '';
  }
}

export default function Ficha() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [a, setA] = useState<FichaAnimal | null>(null);
  const [kg, setKg] = useState('');
  const [ide, setIde] = useState('');
  const [corrigiendo, setCorrigiendo] = useState<string | null>(null);
  const [kgCorr, setKgCorr] = useState('');
  const [motivo, setMotivo] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'aviso' | 'exito'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setA(await api.get<FichaAnimal>(`/animales/${id}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!a || !me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const puedePesar = puede(me, a.fincaId, 'pesajes:editar') && a.estado === 'activo' && !!a.ide;
  const kgNum = Number(kg.replace(',', '.'));

  return (
    <Pantalla titulo={`${a.ide ?? 'SIN IDE'}${a.nombre ? ` · ${a.nombre}` : ''}`}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Etiqueta>{a.estado}</Etiqueta><Etiqueta>{a.categoriaNombre}</Etiqueta><Etiqueta>{a.sexo === 'H' ? 'Hembra' : a.castrado ? 'Macho castrado' : 'Macho'}</Etiqueta>
            </View>
            {a.idv ? <Texto>IDV: {a.idv}</Texto> : null}
            {a.rfid ? <Texto>Chip: {a.rfid}</Texto> : null}
            <Texto>Nacimiento: {a.fechaNacimiento ? `${fechaDDMMAAAA(a.fechaNacimiento)}${a.fechaNacimientoEstimada ? ' (estimada)' : ''}` : 'sin registrar'}</Texto>
            <Texto>Ingreso: {fechaDDMMAAAA(a.fechaIngreso)} · {a.origen.replace('_', ' ')}</Texto>
            <Texto>Madre: {a.madre?.ide ?? '—'} · Padre: {a.padre?.ide ?? a.padreExterno?.nombre ?? '—'}</Texto>
            {a.ubicacion
              ? <Link href={`/lotes/${a.ubicacion.loteId}`}><Texto negrita>Lote {a.ubicacion.loteCodigo}{a.ubicacion.potreroCodigo ? ` · potrero ${a.ubicacion.potreroCodigo}` : ' · sin potrero'} →</Texto></Link>
              : <Texto suave>Sin lote asignado.</Texto>}
            {a.estadoMotivo ? <Texto suave>Motivo de estado: {a.estadoMotivo}</Texto> : null}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Peso</Texto>
            <Texto>{a.ultimoPeso ? `${formatoNumero(a.ultimoPeso.kg, 1)} kg · ${formatoNumero(a.ultimoPeso.arrobas, 2)} @ · ${fechaDDMMAAAA(a.ultimoPeso.fecha)}` : 'Sin pesajes'}</Texto>
            <Texto>{a.gdp ? `GDP acumulada ${formatoNumero(a.gdp.acumulada, 3)} kg/día${a.gdp.periodo !== null ? ` · último período ${formatoNumero(a.gdp.periodo, 3)} kg/día` : ""}` : `GDP: ${a.gdpLimitacion}`}</Texto>
          </Tarjeta>
          {!a.ide && puede(me, a.fincaId, 'animales:editar') && (
            <Tarjeta>
              <Texto negrita>Completar IDE</Texto>
              <Campo etiqueta="IDE (número corto del chip)" value={ide} onChangeText={setIde} autoCapitalize="characters" />
              <Boton texto="Guardar IDE" onPress={async () => {
                try { await api.post(`/animales/${a.id}/identidad`, { version: a.version, ide, motivo: 'Identificación completada' }); setMsg({ tipo: 'exito', t: 'IDE registrado.' }); await cargar(); }
                catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
              }} />
            </Tarjeta>
          )}
          <EditarAnimal animal={a} alCambiar={cargar} />
          <CebaAnimal animalId={a.id} fincaId={a.fincaId} activo={a.estado === 'activo' && !!a.ide} alCambiar={cargar} />
          <AlimentacionAnimal animalId={a.id} fincaId={a.fincaId} activo={a.estado === 'activo'} alCambiar={cargar} />
          <CostosAnimal animalId={a.id} fincaId={a.fincaId} />
          <ReproduccionAnimal animal={a} alCambiar={cargar} />
          <SanidadAnimal animalId={a.id} fincaId={a.fincaId} activo={a.estado === 'activo' && !!a.ide} alCambiar={cargar} />
          <CuarentenaAnimal animalId={a.id} fincaId={a.fincaId} activo={a.estado === 'activo' && !!a.ide} alCambiar={cargar} />
          {puedePesar && (
            <Tarjeta>
              <Texto negrita>Registrar pesaje</Texto>
              <Campo etiqueta="Peso (kg)" value={kg} onChangeText={setKg} keyboardType="decimal-pad" ayuda={kgNum > 0 ? `= ${formatoNumero(redondear(kgAArrobas(kgNum), 2), 2)} arrobas` : 'Se guarda en el dispositivo si no hay conexión.'} />
              <Boton texto="Guardar pesaje" onPress={async () => {
                if (!(kgNum > 0)) { setMsg({ tipo: 'error', t: 'Ingrese un peso válido.' }); return; }
                await encolarPesaje(me.usuario.id, a.fincaId, a.id, kgNum);
                setKg('');
                const r = await sincronizar(api, me.usuario.id);
                setMsg(r.errores ? { tipo: 'aviso', t: 'Pesaje guardado en el dispositivo. Se enviará cuando haya conexión.' } : r.rechazadas ? { tipo: 'error', t: 'El servidor rechazó el pesaje. Revise Sincronización.' } : { tipo: 'exito', t: 'Pesaje registrado.' });
                await cargar();
              }} />
            </Tarjeta>
          )}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Historial</Texto>
            {a.historial.map((h) => (
              <View key={h.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 8, marginTop: 8, opacity: h.corregido ? 0.5 : 1 }}>
                <Texto>{NOMBRE_EVENTO[h.tipo] ?? h.tipo}{h.kg !== null ? `: ${formatoNumero(h.kg, 1)} kg` : ''}{h.datos?.anulado ? ': anulado' : ''}{h.tipo === 'ubicacion' || h.tipo === 'cuarentena' ? `: ${detalleUbicacion(h.datos)}` : ''}{h.tipo === 'sanidad' || h.tipo === 'enfermedad' ? `: ${detalleSanidad(h.datos)}` : ''}{h.tipo === 'reproduccion' ? `: ${detalleRepro(h.datos)}` : ''}{h.tipo === 'ceba' ? `: ${detalleCeba(h.datos)}` : ''}{h.tipo === 'alimentacion' ? `: ${detalleAlimentacion(h.datos)}` : ''}{h.corregido ? ' (corregido)' : ''}</Texto>
                <Texto suave>{fechaDDMMAAAA(h.ocurridoEn)}{h.motivo ? ` · ${h.motivo}` : ''}</Texto>
                {Array.isArray(h.datos?.advertencias) && (h.datos.advertencias as string[]).map((w) => <Texto key={w} suave>⚠ {w}</Texto>)}
                {h.kg !== null && !h.corregido && puede(me, a.fincaId, 'pesajes:editar') && (
                  corrigiendo === h.id ? (
                    <View>
                      <Campo etiqueta="Peso corregido (kg)" value={kgCorr} onChangeText={setKgCorr} keyboardType="decimal-pad" />
                      <Campo etiqueta="Motivo de la corrección" value={motivo} onChangeText={setMotivo} />
                      <Boton texto="Guardar corrección" onPress={async () => {
                        try {
                          await api.post(`/eventos/${h.id}/corregir`, { kg: Number(kgCorr.replace(',', '.')), motivo });
                          setCorrigiendo(null); setKgCorr(''); setMotivo(''); setMsg({ tipo: 'exito', t: 'Corrección registrada. El dato original se conserva.' }); await cargar();
                        } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
                      }} />
                      <Boton texto="Cancelar" variante="secundario" onPress={() => setCorrigiendo(null)} />
                    </View>
                  ) : <Pressable onPress={() => setCorrigiendo(h.id)}><Texto suave>Corregir…</Texto></Pressable>
                )}
              </View>
            ))}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
