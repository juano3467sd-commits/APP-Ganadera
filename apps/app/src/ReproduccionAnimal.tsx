/** Cría y reproducción en la ficha del animal (§9): estado reproductivo, registro de eventos (también sin conexión) e historial. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';
import { EXPLICACION_CONDICION_CORPORAL, NOMBRE_ESTADO_REPRODUCTIVO, fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import { encolarReproduccion, sincronizar } from './lib/cola';
import type { Animal, EventoReproductivo, FichaRepro, ReproductorExterno } from './lib/tipos';
import { fechaIso } from './sanidad-ui';
import { Boton, Campo, Casilla, Mensaje, Opciones, Tarjeta, Texto } from './ui';

type Tipo = 'servicio' | 'diagnostico' | 'parto' | 'aborto' | 'destete' | 'secado' | 'condicion_corporal' | 'produccion_leche';
export const NOMBRE_EVENTO_REPRO: Record<string, string> = {
  servicio: 'Servicio', diagnostico: 'Diagnóstico de preñez', parto: 'Parto', aborto: 'Aborto', destete: 'Destete', secado: 'Secado',
  condicion_corporal: 'Condición corporal', produccion_leche: 'Producción de leche',
};
const NOMBRE_RESULTADO: Record<string, string> = { prenada: 'preñada', vacia: 'vacía', dudosa: 'dudosa' };
const NOMBRE_METODO: Record<string, string> = { monta_natural: 'monta natural', inseminacion: 'inseminación', transferencia_embrion: 'transferencia de embrión' };
const DIRECCION = ['propietario', 'copropietario', 'gerente', 'administrador'];
interface CriaForm { sexo: 'M' | 'H'; vivo: boolean; ide: string; peso: string }

export function describirEventoRepro(e: Pick<EventoReproductivo, 'tipo' | 'metodo' | 'toro' | 'resultado' | 'fechaProbableParto' | 'tipoParto' | 'pesoKg' | 'valor' | 'causa'> & { crias?: EventoReproductivo['crias'] }): string {
  switch (e.tipo) {
    case 'servicio': return `${NOMBRE_METODO[e.metodo ?? ''] ?? ''}${e.toro ? ` · ${e.toro.nombre}` : ''}`;
    case 'diagnostico': return `${NOMBRE_RESULTADO[e.resultado ?? ''] ?? ''}${e.fechaProbableParto ? ` · parto probable ${fechaDDMMAAAA(e.fechaProbableParto)}` : ''}${e.toro ? ` · ${e.toro.nombre}` : ''}`;
    case 'parto': return `${e.tipoParto ?? ''}${e.crias?.length ? ` · ${e.crias.map((c) => `${c.sexo === 'H' ? 'hembra' : 'macho'} ${c.vivo ? (c.ide ?? 'viva') : 'muerta'}${c.pesoNacerKg ? ` ${formatoNumero(c.pesoNacerKg, 1)} kg` : ''}`).join(', ')}` : ''}`;
    case 'aborto': return e.causa ?? '';
    case 'destete': return e.pesoKg ? `${formatoNumero(e.pesoKg, 1)} kg` : '';
    case 'condicion_corporal': return e.valor !== null ? formatoNumero(e.valor, 2) : '';
    case 'produccion_leche': return e.valor !== null ? `${formatoNumero(e.valor, 1)} litros` : '';
    default: return '';
  }
}

export function ReproduccionAnimal({ animal, alCambiar }: { animal: Animal & { madre?: { id: string } | null }; alCambiar: () => void }) {
  const { me } = useSesion();
  const fincaId = animal.fincaId;
  const [ficha, setFicha] = useState<FichaRepro | null>(null);
  const [tipo, setTipo] = useState<Tipo | null>(null);
  const [toros, setToros] = useState<Animal[]>([]);
  const [externos, setExternos] = useState<ReproductorExterno[]>([]);
  const [f, setF] = useState({ fecha: '', metodo: 'inseminacion', toro: '', loteSemen: '', tecnico: '', resultado: 'prenada', metodoDiag: 'ecografia', diasGest: '', tipoParto: 'normal', dificultad: '', causa: '', peso: '', valor: '', obs: '' });
  const [crias, setCrias] = useState<CriaForm[]>([{ sexo: 'H', vivo: true, ide: '', peso: '' }]);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [verTodo, setVerTodo] = useState(false);

  const cargar = useCallback(async () => {
    try { setFicha(await api.get<FichaRepro>(`/animales/${animal.id}/reproduccion`)); } catch { setFicha(null); }
  }, [animal.id]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    if (tipo !== 'servicio' || toros.length || externos.length) return;
    const cuentaId = me?.fincas.find((x) => x.id === fincaId)?.cuentaId;
    api.get<Animal[]>(`/fincas/${fincaId}/animales?estado=activo`).then((as) => setToros(as.filter((a) => a.sexo === 'M' && a.ide && (a.categoria === 'toro' || a.categoria === 'sin_edad')))).catch(() => {});
    if (cuentaId) api.get<ReproductorExterno[]>(`/cuentas/${cuentaId}/reproductores-externos`).then(setExternos).catch(() => {});
  }, [tipo, fincaId, me, toros.length, externos.length]);

  if (!me || !puede(me, fincaId, 'reproduccion:leer')) return null;
  const editar = puede(me, fincaId, 'reproduccion:editar') && animal.estado === 'activo' && !!animal.ide;
  const direccion = me.fincas.find((x) => x.id === fincaId)?.roles.some((r) => DIRECCION.includes(r)) ?? false;
  const r = ficha?.resumen ?? null;
  const hembra = animal.sexo === 'H';
  const destetado = ficha?.eventos.some((e) => e.tipo === 'destete' && e.estado === 'vigente') ?? false;
  const tiposDisponibles: Tipo[] = [
    ...(hembra ? (['servicio', 'diagnostico', 'parto', 'aborto'] as Tipo[]) : []),
    ...(animal.madre && !destetado ? (['destete'] as Tipo[]) : []),
    ...(hembra && r?.enLactancia ? (['secado', 'produccion_leche'] as Tipo[]) : []),
    'condicion_corporal',
  ];
  const opciones: { valor: Tipo; texto: string }[] = tiposDisponibles.map((t) => ({ valor: t, texto: NOMBRE_EVENTO_REPRO[t]! }));
  if (!hembra && !animal.madre && !(ficha?.eventos.length) && !editar) return null;

  const num = (t: string) => (t.trim() ? Number(t.replace(',', '.')) : null);
  const enviar = async () => {
    if (!tipo) return;
    const dia = fechaIso(f.fecha);
    if (dia === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha: use DD/MM/AAAA.' });
    const ocurrido = dia ? new Date(`${dia}T12:00:00`) : new Date();
    if (ocurrido.getTime() > Date.now() + 60_000) return setMsg({ tipo: 'error', t: 'La fecha no puede estar en el futuro.' });
    const datos: Record<string, unknown> = { tipo, tecnico: f.tecnico.trim() || null, observaciones: f.obs.trim() || null };
    let desc = NOMBRE_EVENTO_REPRO[tipo]!;
    if (tipo === 'servicio') {
      if (!f.toro) return setMsg({ tipo: 'error', t: 'Elija el toro o la dosis de semen.' });
      const [clase, id] = f.toro.split(':');
      Object.assign(datos, { metodo: f.metodo, [clase === 'int' ? 'toroId' : 'reproductorExternoId']: id, loteSemen: f.loteSemen.trim() || null });
    }
    if (tipo === 'diagnostico') Object.assign(datos, { resultado: f.resultado, metodoDiagnostico: f.metodoDiag, diasGestacion: num(f.diasGest) });
    if (tipo === 'parto') {
      if (crias.some((c) => c.vivo && !c.ide.trim())) return setMsg({ tipo: 'error', t: 'Cada cría viva necesita su IDE (número del chip o arete).' });
      Object.assign(datos, { tipoParto: f.tipoParto, dificultad: num(f.dificultad), crias: crias.map((c) => ({ sexo: c.sexo, vivo: c.vivo, ide: c.vivo ? c.ide.trim() : null, pesoNacerKg: num(c.peso) })) });
      desc += ` (${crias.length} ${crias.length === 1 ? 'cría' : 'crías'})`;
    }
    if (tipo === 'aborto') Object.assign(datos, { causa: f.causa.trim() || null, diasGestacion: num(f.diasGest) });
    if (tipo === 'destete') datos.pesoKg = num(f.peso);
    if (tipo === 'condicion_corporal' || tipo === 'produccion_leche') {
      if (num(f.valor) === null) return setMsg({ tipo: 'error', t: 'Indique el valor.' });
      datos.valor = num(f.valor);
    }
    await encolarReproduccion(me.usuario.id, fincaId, animal.id, datos, `${desc} · ${animal.ide}`, ocurrido);
    const s = await sincronizar(api, me.usuario.id);
    if (s.errores) setMsg({ tipo: 'aviso', t: 'Guardado en el dispositivo. Se enviará cuando haya conexión.' });
    else if (s.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó el registro. Revise el motivo en Sincronización.' });
    else { setMsg({ tipo: 'exito', t: `${NOMBRE_EVENTO_REPRO[tipo]} registrado.` }); await cargar(); alCambiar(); }
    setTipo(null);
    setF({ ...f, fecha: '', diasGest: '', peso: '', valor: '', obs: '', causa: '', dificultad: '' });
    setCrias([{ sexo: 'H', vivo: true, ide: '', peso: '' }]);
  };

  const eventos = ficha?.eventos ?? [];
  const visibles = verTodo ? eventos : eventos.slice(0, 4);
  return (
    <Tarjeta>
      <Texto negrita>Reproducción</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {r && <>
        <Texto>{NOMBRE_ESTADO_REPRODUCTIVO[r.estado]}{r.estado === 'prenada' && r.fechaProbableParto ? ` · parto probable ${fechaDDMMAAAA(r.fechaProbableParto)}` : ''}</Texto>
        <Texto suave>Partos: {r.partos} · abortos: {r.abortos}{r.ultimoParto ? ` · último parto ${fechaDDMMAAAA(r.ultimoParto)}` : ''}{r.enLactancia ? ' · en lactancia' : ''}</Texto>
        {r.serviciosCiclo > 0 && <Texto suave>Servicios en este ciclo: {r.serviciosCiclo}</Texto>}
        {r.diasAbiertos !== null && <Texto suave>Días abiertos: {r.diasAbiertos}{r.diasAbiertosCerrados ? ' (hasta la concepción)' : ' (a hoy)'}</Texto>}
      </>}
      {ficha && ficha.crias.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Texto suave>Crías:</Texto>
          {ficha.crias.map((c) => <Link key={c.id} href={`/animales/${c.id}`}><Texto negrita>{c.ide ?? '—'}</Texto></Link>)}
        </View>
      )}
      {editar && (tipo === null
        ? <Opciones etiqueta="Registrar" opciones={opciones} valor={null} onCambio={(v) => { setTipo(v); setMsg(null); }} />
        : (
          <View style={{ borderTopWidth: 1, borderTopColor: '#e5e5e5', paddingTop: 8, marginTop: 8 }}>
            <Texto negrita>{NOMBRE_EVENTO_REPRO[tipo]}</Texto>
            {tipo === 'servicio' && <>
              <Opciones etiqueta="Método" opciones={[{ valor: 'inseminacion', texto: 'Inseminación' }, { valor: 'monta_natural', texto: 'Monta natural' }, { valor: 'transferencia_embrion', texto: 'Transferencia de embrión' }]} valor={f.metodo} onCambio={(v) => setF({ ...f, metodo: v, toro: '' })} />
              <Opciones etiqueta={f.metodo === 'monta_natural' ? 'Toro' : 'Semen o reproductor'} valor={f.toro} onCambio={(v) => setF({ ...f, toro: v })}
                opciones={[
                  ...(f.metodo === 'monta_natural' ? toros.map((t) => ({ valor: `int:${t.id}`, texto: `Toro ${t.ide}` })) : []),
                  ...externos.filter((x) => (f.metodo === 'monta_natural' ? x.tipo === 'toro' : f.metodo === 'inseminacion' ? x.tipo === 'semen' : true)).map((x) => ({ valor: `ext:${x.id}`, texto: x.tipo === 'semen' ? `Semen ${x.nombre}` : x.nombre })),
                ]} />
              {externos.length === 0 && f.metodo !== 'monta_natural' && <Texto suave>Registre las dosis de semen en Reproducción de la finca.</Texto>}
              {f.metodo !== 'monta_natural' && <Campo etiqueta="Lote del semen (opcional)" value={f.loteSemen} onChangeText={(v) => setF({ ...f, loteSemen: v })} />}
            </>}
            {tipo === 'diagnostico' && <>
              <Opciones etiqueta="Resultado" opciones={[{ valor: 'prenada', texto: 'Preñada' }, { valor: 'vacia', texto: 'Vacía' }, { valor: 'dudosa', texto: 'Dudosa' }]} valor={f.resultado} onCambio={(v) => setF({ ...f, resultado: v })} />
              <Opciones etiqueta="Método" opciones={[{ valor: 'ecografia', texto: 'Ecografía' }, { valor: 'palpacion', texto: 'Palpación' }, { valor: 'laboratorio', texto: 'Laboratorio' }, { valor: 'otro', texto: 'Otro' }]} valor={f.metodoDiag} onCambio={(v) => setF({ ...f, metodoDiag: v })} />
              {f.resultado === 'prenada' && <Campo etiqueta="Días de gestación estimados (opcional)" value={f.diasGest} onChangeText={(v) => setF({ ...f, diasGest: v })} keyboardType="number-pad" ayuda="Si no hay servicio registrado, permite estimar la fecha de parto y atribuir la monta del lote." />}
            </>}
            {tipo === 'parto' && <>
              <Opciones etiqueta="Tipo de parto" opciones={[{ valor: 'normal', texto: 'Normal' }, { valor: 'asistido', texto: 'Asistido' }, { valor: 'distocico', texto: 'Distócico' }, { valor: 'cesarea', texto: 'Cesárea' }]} valor={f.tipoParto} onCambio={(v) => setF({ ...f, tipoParto: v })} />
              <Campo etiqueta="Dificultad 1 (fácil) a 5 (muy difícil), opcional" value={f.dificultad} onChangeText={(v) => setF({ ...f, dificultad: v })} keyboardType="number-pad" />
              {crias.map((c, i) => (
                <View key={i} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
                  <Texto negrita>Cría {i + 1}</Texto>
                  <Opciones opciones={[{ valor: 'H', texto: 'Hembra' }, { valor: 'M', texto: 'Macho' }]} valor={c.sexo} onCambio={(v) => setCrias(crias.map((x, j) => (j === i ? { ...x, sexo: v as 'M' | 'H' } : x)))} />
                  <Casilla marcada={c.vivo} onCambio={(v) => setCrias(crias.map((x, j) => (j === i ? { ...x, vivo: v } : x)))}><Texto>Nació viva</Texto></Casilla>
                  {c.vivo && <Campo etiqueta={`IDE de la cría ${i + 1}`} value={c.ide} onChangeText={(v) => setCrias(crias.map((x, j) => (j === i ? { ...x, ide: v } : x)))} autoCapitalize="characters" />}
                  <Campo etiqueta="Peso al nacer (kg, opcional)" value={c.peso} onChangeText={(v) => setCrias(crias.map((x, j) => (j === i ? { ...x, peso: v } : x)))} keyboardType="decimal-pad" />
                </View>
              ))}
              {crias.length < 4 && <Boton texto="+ Otra cría (gemelos)" variante="secundario" onPress={() => setCrias([...crias, { sexo: 'H', vivo: true, ide: '', peso: '' }])} />}
              <Texto suave>Las crías vivas quedan registradas como animales con su madre, en el lote de la madre.</Texto>
            </>}
            {tipo === 'aborto' && <>
              <Campo etiqueta="Causa probable (opcional)" value={f.causa} onChangeText={(v) => setF({ ...f, causa: v })} />
              <Campo etiqueta="Días de gestación (opcional)" value={f.diasGest} onChangeText={(v) => setF({ ...f, diasGest: v })} keyboardType="number-pad" />
            </>}
            {tipo === 'destete' && <Campo etiqueta="Peso al destete (kg, opcional)" value={f.peso} onChangeText={(v) => setF({ ...f, peso: v })} keyboardType="decimal-pad" />}
            {tipo === 'condicion_corporal' && <>
              <Campo etiqueta="Condición corporal (1 a 5, pasos de 0,25)" value={f.valor} onChangeText={(v) => setF({ ...f, valor: v })} keyboardType="decimal-pad" />
              {Object.entries(EXPLICACION_CONDICION_CORPORAL).map(([k, t]) => <Texto key={k} suave>{k}: {t}</Texto>)}
            </>}
            {tipo === 'produccion_leche' && <Campo etiqueta="Litros del día" value={f.valor} onChangeText={(v) => setF({ ...f, valor: v })} keyboardType="decimal-pad" />}
            {['servicio', 'diagnostico', 'parto'].includes(tipo) && <Campo etiqueta="Técnico o responsable (opcional)" value={f.tecnico} onChangeText={(v) => setF({ ...f, tecnico: v })} />}
            <Campo etiqueta="Fecha (DD/MM/AAAA, vacío = ahora)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
            <Campo etiqueta="Observaciones (opcional)" value={f.obs} onChangeText={(v) => setF({ ...f, obs: v })} />
            <Boton texto="Guardar" onPress={enviar} />
            <Boton texto="Cancelar" variante="secundario" onPress={() => setTipo(null)} />
          </View>
        ))}
      {visibles.map((e) => (
        <View key={e.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6, opacity: e.estado === 'anulado' ? 0.5 : 1 }}>
          <Texto>{NOMBRE_EVENTO_REPRO[e.tipo] ?? e.tipo}{describirEventoRepro(e) ? `: ${describirEventoRepro(e)}` : ''}{e.estado === 'anulado' ? ` · ANULADO (${e.anulacionMotivo})` : ''}</Texto>
          <Texto suave>{fechaDDMMAAAA(e.dia)} · {e.autor}{e.tecnico ? ` · ${e.tecnico}` : ''}</Texto>
          {e.estado === 'vigente' && editar && (e.autor === me.usuario.nombre || direccion) && (anulando === e.id ? (
            <View>
              <Campo etiqueta="Motivo de la anulación" value={motivo} onChangeText={setMotivo} />
              <Boton texto="Anular" variante="peligro" onPress={async () => {
                try { await api.post(`/reproduccion/${e.id}/anular`, { motivo }); setAnulando(null); setMotivo(''); setMsg({ tipo: 'exito', t: 'Registro anulado. Se conserva como evidencia.' }); await cargar(); alCambiar(); }
                catch (x) { setMsg({ tipo: 'error', t: (x as Error).message }); }
              }} />
            </View>
          ) : <Pressable onPress={() => setAnulando(e.id)}><Texto suave>Anular…</Texto></Pressable>)}
        </View>
      ))}
      {eventos.length > 4 && <Pressable onPress={() => setVerTodo(!verTodo)}><Texto suave>{verTodo ? 'Ver menos' : `Ver los ${eventos.length} registros`}</Texto></Pressable>}
    </Tarjeta>
  );
}
