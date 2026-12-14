import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { formatoNumero } from '@ganadera/domain';
import { api, ErrorApi } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { encolarSolicitudMovimiento, sincronizar } from '../../../src/lib/cola';
import type { Animal, DetalleLote, Lote, Potrero } from '../../../src/lib/tipos';
import { MOTIVOS, NOMBRE_SITUACION, TIPOS_MOVIMIENTO, describirMovimiento, type MotivoTipo, type TipoMovimiento } from '../../../src/potreros-ui';
import { Boton, Campo, Casilla, Mensaje, Opciones, Pantalla, Tarjeta, Texto } from '../../../src/ui';

const SIN_LOTE = '__todos__';
interface Candidato { id: string; ide: string | null; idv: string | null; kg: number | null }

export default function SolicitarMovimiento() {
  const { id, loteId } = useLocalSearchParams<{ id: string; loteId?: string }>();
  const { me } = useSesion();
  const router = useRouter();
  const [tipo, setTipo] = useState<TipoMovimiento>('cambio_lote');
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [potreros, setPotreros] = useState<Potrero[]>([]);
  const [origen, setOrigen] = useState<string | null>(loteId ?? null);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [completo, setCompleto] = useState(false);
  const [loteDestino, setLoteDestino] = useState<string | null>(null);
  const [potreroDestino, setPotreroDestino] = useState<string | null>(null);
  const [fincaDestino, setFincaDestino] = useState<string | null>(null);
  const [lotesDestinoFinca, setLotesDestinoFinca] = useState<Lote[]>([]);
  const [motivoTipo, setMotivoTipo] = useState<MotivoTipo | null>(null);
  const [motivo, setMotivo] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [advertencias, setAdvertencias] = useState<string[]>([]);

  useEffect(() => {
    (async () => {
      try {
        setLotes(await api.get<Lote[]>(`/fincas/${id}/lotes`));
        setPotreros(await api.get<Potrero[]>(`/fincas/${id}/potreros`));
      } catch (e) { setMsg({ tipo: 'error', t: `${(e as Error).message} Sin conexión no se pueden cargar lotes y potreros (descarga offline en una fase posterior).` }); }
    })();
  }, [id]);

  const cargarCandidatos = useCallback(async (o: string | null) => {
    setSel([]); setCompleto(false); setCandidatos([]);
    if (!o) return;
    try {
      if (o === SIN_LOTE) {
        const as = await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`);
        setCandidatos(as.filter((a) => a.ide).map((a) => ({ id: a.id, ide: a.ide, idv: a.idv, kg: a.ultimoPeso?.kg ?? null })));
      } else {
        const l = await api.get<DetalleLote>(`/lotes/${o}`);
        setCandidatos(l.animales.map((a) => ({ id: a.id, ide: a.ide, idv: a.idv, kg: a.ultimoPesoKg })));
      }
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargarCandidatos(origen); }, [origen, cargarCandidatos]);
  useEffect(() => {
    setLoteDestino(null);
    if (fincaDestino) api.get<Lote[]>(`/fincas/${fincaDestino}/lotes`).then(setLotesDestinoFinca).catch(() => setLotesDestinoFinca([]));
  }, [fincaDestino]);

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const porLote = tipo === 'cambio_potrero' || tipo === 'salida_potrero';
  const loteOrigen = origen && origen !== SIN_LOTE ? origen : null;
  const otrasFincas = me.fincas.filter((f) => f.id !== id && !f.archivada && f.cuentaId === me.fincas.find((x) => x.id === id)?.cuentaId);
  const directo = puede(me, id, 'movimientos:aprobar') && puede(me, id, 'movimientos:ejecutar');
  const opcionesOrigen = [
    ...lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} (${l.carga.animales})` })),
    ...(porLote || tipo === 'retiro_lote' ? [] : [{ valor: SIN_LOTE, texto: 'Todos los animales' }]),
  ];

  const datos = () => ({
    tipo, loteOrigenId: loteOrigen, loteCompleto: !porLote && completo && !!loteOrigen, animalIds: porLote || (completo && loteOrigen) ? [] : sel,
    loteDestinoId: loteDestino, potreroDestinoId: tipo === 'cambio_potrero' ? potreroDestino : null, fincaDestinoId: tipo === 'traslado_finca' ? fincaDestino : null,
    motivoTipo, motivo: motivo.trim() || null,
  });
  const validar = (): string | null => {
    if (!motivoTipo) return 'Elija el motivo.';
    if (motivoTipo === 'otro' && motivo.trim().length < 3) return 'Describa el motivo.';
    if (porLote && !loteOrigen) return 'Elija el lote.';
    if (!porLote && !completo && !sel.length) return 'Seleccione los animales.';
    if (tipo === 'cambio_lote' && !loteDestino) return 'Elija el lote destino.';
    if (tipo === 'cambio_potrero' && !potreroDestino) return 'Elija el potrero destino.';
    if (tipo === 'traslado_finca' && !fincaDestino) return 'Elija la finca destino.';
    return null;
  };
  const descripcion = () => describirMovimiento({
    tipo, loteOrigen: lotes.find((l) => l.id === loteOrigen) ?? null, loteCompleto: completo,
    loteDestino: (tipo === 'traslado_finca' ? lotesDestinoFinca : lotes).find((l) => l.id === loteDestino) ?? null,
    potreroDestino: potreros.find((p) => p.id === potreroDestino) ?? null,
    fincaDestino: otrasFincas.find((f) => f.id === fincaDestino) ?? null,
    animales: completo ? candidatos : sel,
  });

  return (
    <Pantalla titulo="Solicitar movimiento">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Tarjeta>
        <Opciones etiqueta="¿Qué movimiento?" opciones={TIPOS_MOVIMIENTO.filter((t) => t.valor !== 'traslado_finca' || otrasFincas.length > 0)} valor={tipo} onCambio={(v) => { setTipo(v); setLoteDestino(null); setPotreroDestino(null); }} />
        <Opciones etiqueta={porLote ? 'Lote' : 'Origen'} opciones={opcionesOrigen} valor={origen} onCambio={setOrigen} />
        {!porLote && origen && (
          <View>
            {loteOrigen && <Casilla marcada={completo} onCambio={setCompleto}><Texto negrita>Todo el lote ({candidatos.length} animales)</Texto></Casilla>}
            {!completo && candidatos.map((a) => (
              <Casilla key={a.id} marcada={sel.includes(a.id)} onCambio={(v) => setSel(v ? [...sel, a.id] : sel.filter((x) => x !== a.id))}>
                <Texto>{a.ide}{a.idv ? ` · ${a.idv}` : ''}{a.kg !== null ? ` · ${formatoNumero(a.kg, 1)} kg` : ''}</Texto>
              </Casilla>
            ))}
            {!completo && <Texto suave>{sel.length} seleccionados</Texto>}
          </View>
        )}
      </Tarjeta>
      <Tarjeta>
        {tipo === 'cambio_lote' && <Opciones etiqueta="Lote destino" opciones={lotes.filter((l) => l.id !== loteOrigen).map((l) => ({ valor: l.id, texto: l.codigo }))} valor={loteDestino} onCambio={setLoteDestino} />}
        {tipo === 'cambio_potrero' && <Opciones etiqueta="Potrero destino" opciones={potreros.map((p) => ({ valor: p.id, texto: `${p.codigo} · ${NOMBRE_SITUACION[p.rotacion.situacion]}` }))} valor={potreroDestino} onCambio={setPotreroDestino} />}
        {tipo === 'traslado_finca' && <>
          <Opciones etiqueta="Finca destino" opciones={otrasFincas.map((f) => ({ valor: f.id, texto: f.nombre }))} valor={fincaDestino} onCambio={setFincaDestino} />
          {fincaDestino && lotesDestinoFinca.length > 0 && <Opciones etiqueta="Lote en la finca destino (opcional)" opciones={lotesDestinoFinca.map((l) => ({ valor: l.id, texto: l.codigo }))} valor={loteDestino} onCambio={setLoteDestino} />}
          <Texto suave>El animal conserva su identidad e historia. El traslado requiere aprobación también en la finca destino.</Texto>
        </>}
        <Opciones etiqueta="Motivo" opciones={MOTIVOS} valor={motivoTipo} onCambio={setMotivoTipo} />
        <Campo etiqueta={motivoTipo === 'otro' ? 'Describa el motivo' : 'Observación (opcional)'} value={motivo} onChangeText={setMotivo} />
        <Boton texto="Enviar solicitud" cargando={enviando} onPress={async () => {
          const err = validar();
          if (err) { setMsg({ tipo: 'error', t: err }); return; }
          setEnviando(true);
          try {
            await encolarSolicitudMovimiento(me.usuario.id, id, datos(), descripcion());
            const r = await sincronizar(api, me.usuario.id);
            if (r.errores) setMsg({ tipo: 'aviso', t: 'Solicitud guardada en el dispositivo. Se enviará cuando haya conexión.' });
            else if (r.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó la solicitud. Revise el detalle en Sincronización.' });
            else { router.replace(`/fincas/${id}/movimientos`); return; }
          } finally { setEnviando(false); }
        }} />
        {directo && <>
          <Texto suave>Usted puede aprobar y ejecutar: si el movimiento ya se hizo, regístrelo directamente.</Texto>
          {advertencias.map((w) => <Mensaje key={w} tipo="aviso">{w}</Mensaje>)}
          <Boton texto={advertencias.length ? 'Confirmar y registrar' : 'Registrar como ejecutado'} variante={advertencias.length ? 'peligro' : 'secundario'} onPress={async () => {
            const err = validar();
            if (err) { setMsg({ tipo: 'error', t: err }); return; }
            try {
              await api.post(`/fincas/${id}/movimientos`, { ...datos(), ejecutarAhora: true, ocurridoEn: new Date().toISOString(), confirmarAdvertencias: advertencias.length > 0 });
              router.replace(`/fincas/${id}/movimientos`);
            } catch (e) {
              if (e instanceof ErrorApi && e.codigo === 'requiere_confirmacion') setAdvertencias((e.detalles as { advertencias: string[] }).advertencias);
              else setMsg({ tipo: 'error', t: (e as Error).message });
            }
          }} />
        </>}
      </Tarjeta>
    </Pantalla>
  );
}
