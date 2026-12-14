import { useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { type TipoSanitario } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { encolarSanidad, sincronizar } from '../../../src/lib/cola';
import type { Animal, DetalleLote, Lote, ProductoVeterinario, ProtocoloSanitario } from '../../../src/lib/tipos';
import { EditorMedicamento, OPCIONES_TIPO, fechaIso, medAEntrada, medVacio, nombreTipo, type InsumoOpcion, type MedForm } from '../../../src/sanidad-ui';
import { Boton, Campo, Casilla, Mensaje, Opciones, Pantalla, Tarjeta, Texto } from '../../../src/ui';

type Alcance = 'individual' | 'lote' | 'seleccion';
interface Candidato { id: string; ide: string | null; idv: string | null }
const SIN_LOTE = '__todos__';
const ROLES_AUTORIDAD = ['veterinario', 'propietario', 'copropietario', 'gerente', 'administrador'];

export default function RegistrarSanidad() {
  const params = useLocalSearchParams<{ id: string; animalId?: string; loteId?: string; protocoloId?: string; animalIds?: string }>();
  const id = params.id;
  const { me } = useSesion();
  const router = useRouter();
  const preseleccion = params.animalIds ? params.animalIds.split(',') : params.animalId ? [params.animalId] : [];
  const [tipo, setTipo] = useState<TipoSanitario | null>(null);
  const [alcance, setAlcance] = useState<Alcance>(params.animalId ? 'individual' : params.loteId && !params.animalIds ? 'lote' : 'seleccion');
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [productos, setProductos] = useState<ProductoVeterinario[]>([]);
  const [insumos, setInsumos] = useState<InsumoOpcion[]>([]);
  const [protocolos, setProtocolos] = useState<ProtocoloSanitario[]>([]);
  const [protocoloId, setProtocoloId] = useState<string | null>(params.protocoloId ?? null);
  const [origen, setOrigen] = useState<string | null>(params.loteId ?? (preseleccion.length ? SIN_LOTE : null));
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [sel, setSel] = useState<string[]>(preseleccion);
  const [meds, setMeds] = useState<MedForm[]>([]);
  const [f, setF] = useState({ fecha: '', profesional: '', responsable: '', diagnostico: '', observaciones: '', finTratamiento: '', enfermedad: '' });
  const [estadoEnf, setEstadoEnf] = useState<'sospechada' | 'confirmada'>('sospechada');
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [guardado, setGuardado] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        setLotes(await api.get<Lote[]>(`/fincas/${id}/lotes`));
        setProductos(await api.get<ProductoVeterinario[]>(`/fincas/${id}/productos-veterinarios`));
        if (me && puede(me, id, 'inventario_cantidades:leer')) setInsumos((await api.get<(InsumoOpcion & { tipo: string })[]>(`/fincas/${id}/inventario`)).filter((x) => x.tipo !== 'alimento'));
        if (me && puede(me, id, 'protocolos:leer')) setProtocolos(await api.get<ProtocoloSanitario[]>(`/fincas/${id}/protocolos-sanitarios`));
      } catch (e) { setMsg({ tipo: 'error', t: `${(e as Error).message} Sin conexión no se pueden cargar lotes y productos (descarga offline en una fase posterior).` }); }
    })();
  }, [id, me]);

  // Un protocolo precarga el tipo y sus productos (el usuario puede ajustarlos).
  useEffect(() => {
    const p = protocolos.find((x) => x.id === protocoloId);
    if (!p) return;
    setTipo(p.tipo as TipoSanitario);
    setMeds(p.productos.map((m) => ({ ...medVacio(), nombreComercial: m.nombreComercial ?? '', principioActivo: m.principioActivo ?? '', presentacion: m.presentacion ?? '', dosis: m.dosis ?? '', via: m.via ?? null, retiroCarneDias: m.retiroCarneDias != null ? String(m.retiroCarneDias) : '', retiroLecheDias: m.retiroLecheDias != null ? String(m.retiroLecheDias) : '' })));
  }, [protocoloId, protocolos]);

  useEffect(() => {
    if (!origen) { setCandidatos([]); return; }
    (async () => {
      try {
        if (origen === SIN_LOTE) {
          const as = await api.get<Animal[]>(`/fincas/${id}/animales?estado=activo`);
          setCandidatos(as.filter((a) => a.ide).map((a) => ({ id: a.id, ide: a.ide, idv: a.idv })));
        } else {
          const l = await api.get<DetalleLote>(`/lotes/${origen}`);
          setCandidatos(l.animales.map((a) => ({ id: a.id, ide: a.ide, idv: a.idv })));
        }
      } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
    })();
  }, [origen, id]);

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const conCosto = puede(me, id, 'finanzas:leer');
  const autoridad = me.fincas.find((x) => x.id === id)?.roles.some((r) => ROLES_AUTORIDAD.includes(r)) ?? false;
  const loteSel = origen && origen !== SIN_LOTE ? lotes.find((l) => l.id === origen) ?? null : null;
  const animalesFinal = alcance === 'lote' ? candidatos.map((c) => c.id) : sel;

  const enviar = async () => {
    if (!tipo) return setMsg({ tipo: 'error', t: 'Elija el tipo de registro.' });
    if (alcance === 'lote' && !loteSel) return setMsg({ tipo: 'error', t: 'Elija el lote.' });
    if (alcance === 'individual' && sel.length !== 1) return setMsg({ tipo: 'error', t: 'Seleccione un solo animal.' });
    if (alcance === 'seleccion' && !sel.length) return setMsg({ tipo: 'error', t: 'Seleccione los animales.' });
    const medsEnt: Record<string, unknown>[] = [];
    for (const m of meds) {
      const r = medAEntrada(m, conCosto);
      if (typeof r === 'string') return setMsg({ tipo: 'error', t: r });
      medsEnt.push(r);
    }
    const dia = fechaIso(f.fecha);
    if (dia === 'invalida') return setMsg({ tipo: 'error', t: 'Fecha de aplicación: use DD/MM/AAAA.' });
    const fin = fechaIso(f.finTratamiento);
    if (fin === 'invalida') return setMsg({ tipo: 'error', t: 'Fin del tratamiento: use DD/MM/AAAA.' });
    if (tipo === 'enfermedad' && f.enfermedad.trim().length < 2) return setMsg({ tipo: 'error', t: 'Indique la enfermedad.' });
    // Fecha real: hoy = ahora; un día anterior se registra a mediodía de ese día en este dispositivo.
    const ocurrido = dia ? new Date(`${dia}T12:00:00`) : new Date();
    if (ocurrido.getTime() > Date.now() + 60_000) return setMsg({ tipo: 'error', t: 'La fecha no puede estar en el futuro.' });
    const datos = {
      tipo, alcance, loteId: loteSel?.id ?? null, animalIds: alcance === 'lote' ? [] : sel, protocoloId,
      profesional: f.profesional.trim() || null, responsable: f.responsable.trim() || null, diagnostico: f.diagnostico.trim() || null,
      observaciones: f.observaciones.trim() || null, fechaFinTratamiento: fin, medicamentos: medsEnt,
      enfermedad: f.enfermedad.trim() ? { nombre: f.enfermedad.trim(), estado: autoridad ? estadoEnf : 'sospechada' } : null,
    };
    const etiquetaAnimales = alcance === 'lote' ? `lote ${loteSel!.codigo} (${candidatos.length})` : alcance === 'individual' ? (candidatos.find((c) => c.id === sel[0])?.ide ?? '1 animal') : `${sel.length} animales`;
    setEnviando(true);
    try {
      await encolarSanidad(me.usuario.id, id, datos, `${nombreTipo(tipo)} · ${etiquetaAnimales}`, ocurrido);
      const r = await sincronizar(api, me.usuario.id);
      // Sin conexión ya quedó en la cola: se bloquea el botón para no encolarlo dos veces.
      if (r.errores) setGuardado(true);
      if (r.errores) setMsg({ tipo: 'aviso', t: 'Registro guardado en el dispositivo. Se enviará cuando haya conexión.' });
      else if (r.rechazadas) setMsg({ tipo: 'error', t: 'El servidor rechazó el registro. Revise el detalle en Sincronización.' });
      else { router.replace(params.animalId ? `/animales/${params.animalId}` : `/fincas/${id}/sanidad`); return; }
    } finally { setEnviando(false); }
  };

  return (
    <Pantalla titulo="Registro sanitario">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <Tarjeta>
        {protocolos.length > 0 && <Opciones etiqueta="Protocolo (opcional)" opciones={[{ valor: '', texto: 'Ninguno' }, ...protocolos.map((p) => ({ valor: p.id, texto: p.nombre }))]} valor={protocoloId ?? ''} onCambio={(v) => setProtocoloId(v || null)} />}
        <Opciones etiqueta="¿Qué se registra?" opciones={OPCIONES_TIPO} valor={tipo} onCambio={setTipo} />
        <Opciones<Alcance> etiqueta="¿A quién?" opciones={[{ valor: 'individual', texto: 'Un animal' }, { valor: 'lote', texto: 'Lote completo' }, { valor: 'seleccion', texto: 'Varios animales' }]} valor={alcance}
          onCambio={(v) => { setAlcance(v); if (v === 'lote' && origen === SIN_LOTE) setOrigen(null); if (v !== 'lote' && !origen) setOrigen(SIN_LOTE); if (v === 'individual') setSel(sel.slice(0, 1)); }} />
        <Opciones etiqueta={alcance === 'lote' ? 'Lote' : 'Buscar en'} opciones={[...lotes.map((l) => ({ valor: l.id, texto: `${l.codigo} (${l.carga.animales})` })), ...(alcance === 'lote' ? [] : [{ valor: SIN_LOTE, texto: 'Todos los animales' }])]} valor={origen} onCambio={(v) => { setOrigen(v); if (alcance !== 'individual') setSel([]); }} />
        {alcance === 'lote' && loteSel && <Texto>Se registrará un evento individual para cada uno de los {candidatos.length} animales del lote {loteSel.codigo}.</Texto>}
        {alcance !== 'lote' && candidatos.map((a) => (
          <Casilla key={a.id} marcada={sel.includes(a.id)} onCambio={(v) => setSel(alcance === 'individual' ? (v ? [a.id] : []) : v ? [...sel, a.id] : sel.filter((x) => x !== a.id))}>
            <Texto>{a.ide}{a.idv ? ` · ${a.idv}` : ''}</Texto>
          </Casilla>
        ))}
        {alcance === 'seleccion' && <Texto suave>{sel.length} seleccionados</Texto>}
      </Tarjeta>
      <Tarjeta>
        <Texto negrita>Medicamentos y productos</Texto>
        <Texto suave>Registre lo indicado por el profesional. El retiro de carne y leche se calcula desde el día de aplicación con el mayor de los productos.</Texto>
        {meds.map((m, i) => <EditorMedicamento key={i} m={m} conCosto={conCosto} insumos={insumos} onCambio={(n) => setMeds(meds.map((x, j) => (j === i ? n : x)))} onQuitar={() => setMeds(meds.filter((_, j) => j !== i))} />)}
        {productos.length > 0 && <Opciones etiqueta="Agregar del catálogo" opciones={productos.map((p) => ({ valor: p.id, texto: p.presentacion ? `${p.nombreComercial} (${p.presentacion})` : p.nombreComercial }))} valor={null}
          onCambio={(pid) => { const p = productos.find((x) => x.id === pid)!; setMeds([...meds, { ...medVacio(), productoId: p.id, nombreComercial: p.nombreComercial, principioActivo: p.principioActivo ?? '', presentacion: p.presentacion ?? '', via: p.via, retiroCarneDias: String(p.retiroCarneDias), retiroLecheDias: String(p.retiroLecheDias), itemInventarioId: insumos.find((x) => x.productoId === p.id)?.id ?? null }]); }} />}
        <Boton texto="+ Agregar medicamento" variante="secundario" onPress={() => setMeds([...meds, medVacio()])} />
      </Tarjeta>
      <Tarjeta>
        <Campo etiqueta="Fecha de aplicación (DD/MM/AAAA, vacío = ahora)" value={f.fecha} onChangeText={(v) => setF({ ...f, fecha: v })} />
        <Campo etiqueta="Profesional que lo indicó (opcional)" value={f.profesional} onChangeText={(v) => setF({ ...f, profesional: v })} />
        <Campo etiqueta="Responsable de la aplicación (opcional)" value={f.responsable} onChangeText={(v) => setF({ ...f, responsable: v })} />
        {(tipo === 'enfermedad' || tipo === 'tratamiento' || tipo === 'observacion_clinica' || tipo === 'herida_curacion') && <>
          <Campo etiqueta="Diagnóstico o hallazgo del profesional (opcional)" value={f.diagnostico} onChangeText={(v) => setF({ ...f, diagnostico: v })} />
          <Campo etiqueta="Fin del tratamiento (DD/MM/AAAA, opcional)" value={f.finTratamiento} onChangeText={(v) => setF({ ...f, finTratamiento: v })} ayuda="Mientras no se finalice, el animal tiene un tratamiento pendiente." />
          <Campo etiqueta={tipo === 'enfermedad' ? 'Enfermedad' : 'Enfermedad asociada (opcional)'} value={f.enfermedad} onChangeText={(v) => setF({ ...f, enfermedad: v })} />
          {f.enfermedad.trim().length > 0 && (autoridad
            ? <Opciones etiqueta="Estado" opciones={[{ valor: 'sospechada', texto: 'Sospechada' }, { valor: 'confirmada', texto: 'Confirmada' }]} valor={estadoEnf} onCambio={setEstadoEnf} />
            : <Texto suave>Se registra como sospechada; el veterinario o la dirección la confirman.</Texto>)}
        </>}
        <Campo etiqueta="Observaciones (opcional)" value={f.observaciones} onChangeText={(v) => setF({ ...f, observaciones: v })} multiline />
        {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
        <View style={{ marginTop: 8 }}>
          {guardado ? <Boton texto="Ver registros sanitarios" variante="secundario" onPress={() => router.replace(`/fincas/${id}/sanidad`)} /> : <Boton texto={`Registrar${animalesFinal.length ? ` (${animalesFinal.length} ${animalesFinal.length === 1 ? 'animal' : 'animales'})` : ''}`} cargando={enviando} onPress={enviar} />}
        </View>
      </Tarjeta>
    </Pantalla>
  );
}
