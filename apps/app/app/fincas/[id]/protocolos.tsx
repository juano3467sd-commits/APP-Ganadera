import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { NOMBRE_CATEGORIA, fechaDDMMAAAA, type TipoSanitario } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import type { Candidatos, Lote, ProductoVeterinario, ProtocoloSanitario } from '../../../src/lib/tipos';
import { SISTEMAS } from '../../../src/potreros-ui';
import { EditorMedicamento, NOMBRE_VIA, OPCIONES_TIPO, OPCIONES_VIA, medAEntrada, medVacio, nombreTipo, type MedForm } from '../../../src/sanidad-ui';
import { Boton, Campo, Casilla, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

const CATEGORIAS = Object.entries(NOMBRE_CATEGORIA).filter(([k]) => k !== 'sin_edad');
const nombreCategoria = (c: string) => (NOMBRE_CATEGORIA as Record<string, string>)[c] ?? c;

function describirCriterios(p: ProtocoloSanitario): string {
  const c = p.criterios;
  const partes = [
    c.sexo ? (c.sexo === 'H' ? 'hembras' : 'machos') : null,
    c.edadMinMeses != null || c.edadMaxMeses != null ? `edad ${c.edadMinMeses ?? 0} a ${c.edadMaxMeses ?? '∞'} meses` : null,
    c.categorias?.length ? c.categorias.map(nombreCategoria).join(', ') : null,
    c.sistemas?.length ? `sistema ${c.sistemas.join(', ')}` : null,
  ].filter(Boolean);
  return partes.length ? partes.join(' · ') : 'todos los animales';
}

export default function Protocolos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const router = useRouter();
  const ancho = useEsAncho();
  const [protocolos, setProtocolos] = useState<ProtocoloSanitario[]>([]);
  const [productos, setProductos] = useState<ProductoVeterinario[]>([]);
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [loteFiltro, setLoteFiltro] = useState<string>('');
  const [cand, setCand] = useState<Candidatos | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [p, setP] = useState({ nombre: '', tipo: null as TipoSanitario | null, sexo: '' as '' | 'M' | 'H', edadMin: '', edadMax: '', frecuencia: '', indicaciones: '' });
  const [cats, setCats] = useState<string[]>([]);
  const [sists, setSists] = useState<string[]>([]);
  const [pmeds, setPmeds] = useState<MedForm[]>([]);
  const [prod, setProd] = useState({ nombreComercial: '', principioActivo: '', presentacion: '', via: null as string | null, retiroCarneDias: '', retiroLecheDias: '' });
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setProtocolos(await api.get<ProtocoloSanitario[]>(`/fincas/${id}/protocolos-sanitarios`));
      setProductos(await api.get<ProductoVeterinario[]>(`/fincas/${id}/productos-veterinarios`));
      setLotes(await api.get<Lote[]>(`/fincas/${id}/lotes`));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    setCand(null);
    if (abierto) api.get<Candidatos>(`/protocolos-sanitarios/${abierto}/candidatos${loteFiltro ? `?loteId=${loteFiltro}` : ''}`).then(setCand).catch((e) => setMsg({ tipo: 'error', t: (e as Error).message }));
  }, [abierto, loteFiltro]);

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editar = puede(me, id, 'protocolos:editar');
  const registrar = puede(me, id, 'sanidad:editar');
  const n = (t: string) => (t.trim() === '' ? null : Number(t));

  const crearProtocolo = async () => {
    if (!p.tipo) return setMsg({ tipo: 'error', t: 'Elija el tipo.' });
    const productosEnt = [];
    for (const m of pmeds) {
      const r = medAEntrada(m, false);
      if (typeof r === 'string') return setMsg({ tipo: 'error', t: r });
      const { vencimiento: _v, loteProducto: _l, ...resto } = r;
      productosEnt.push(resto);
    }
    try {
      await api.post(`/fincas/${id}/protocolos-sanitarios`, {
        nombre: p.nombre, tipo: p.tipo, frecuenciaDias: n(p.frecuencia), indicaciones: p.indicaciones.trim() || null, productos: productosEnt,
        criterios: { sexo: p.sexo || null, edadMinMeses: n(p.edadMin), edadMaxMeses: n(p.edadMax), categorias: cats.length ? cats : null, sistemas: sists.length ? sists : null },
      });
      setNuevo(false); setP({ nombre: '', tipo: null, sexo: '', edadMin: '', edadMax: '', frecuencia: '', indicaciones: '' }); setCats([]); setSists([]); setPmeds([]);
      setMsg({ tipo: 'exito', t: 'Protocolo creado.' }); await cargar();
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  };

  return (
    <Pantalla titulo="Protocolos sanitarios">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 3 : undefined, width: '100%', gap: 12 }}>
          {protocolos.length === 0 && <Texto suave>No hay protocolos en esta finca.</Texto>}
          {protocolos.map((x) => (
            <Tarjeta key={x.id}>
              <Texto negrita>{x.nombre}</Texto>
              <Texto suave>{nombreTipo(x.tipo)} · {describirCriterios(x)}{x.frecuenciaDias ? ` · cada ${x.frecuenciaDias} días` : ' · una vez'}</Texto>
              {x.productos.map((m, i) => <Texto key={i}>{[m.nombreComercial, m.dosis, m.via ? NOMBRE_VIA[m.via] : null].filter(Boolean).join(' · ')}</Texto>)}
              {x.indicaciones ? <Texto suave>{x.indicaciones}</Texto> : null}
              {abierto === x.id ? (
                <View>
                  <Opciones etiqueta="Lote" opciones={[{ valor: '', texto: 'Toda la finca' }, ...lotes.map((l) => ({ valor: l.id, texto: l.codigo }))]} valor={loteFiltro} onCambio={setLoteFiltro} />
                  {cand && <>
                    <Texto>{cand.animales.filter((a) => a.pendiente).length} pendientes de {cand.animales.length} que cumplen los criterios.</Texto>
                    {cand.sinFechaNacimiento > 0 && <Mensaje tipo="aviso">{cand.sinFechaNacimiento} animales no tienen fecha de nacimiento: no se presume su edad y quedan fuera. Complete el dato para incluirlos.</Mensaje>}
                    {cand.animales.map((a) => (
                      <Texto key={a.id}>{a.pendiente ? '● ' : '○ '}{a.ide} · {nombreCategoria(a.categoria)}{a.loteCodigo ? ` · ${a.loteCodigo}` : ''} · {a.ultimaAplicacion ? `última ${fechaDDMMAAAA(a.ultimaAplicacion)}` : 'sin aplicar'}{a.proximaFecha && !a.pendiente ? ` · próxima ${fechaDDMMAAAA(a.proximaFecha)}` : ''}</Texto>
                    ))}
                    <Texto suave>Es una sugerencia: nada se aplica automáticamente.</Texto>
                    {registrar && cand.animales.some((a) => a.pendiente) && (
                      <Boton texto="Registrar aplicación a los pendientes" onPress={() => {
                        const ids = cand.animales.filter((a) => a.pendiente).map((a) => a.id).join(',');
                        router.push({ pathname: '/fincas/[id]/registrar-sanidad', params: { id, protocoloId: x.id, animalIds: ids, ...(loteFiltro ? { loteId: loteFiltro } : {}) } });
                      }} />
                    )}
                  </>}
                  <Boton texto="Cerrar" variante="secundario" onPress={() => setAbierto(null)} />
                </View>
              ) : <Boton texto="Ver animales pendientes" variante="secundario" onPress={() => { setLoteFiltro(''); setAbierto(x.id); }} />}
            </Tarjeta>
          ))}
          {editar && !nuevo && <Boton texto="+ Nuevo protocolo" onPress={() => setNuevo(true)} />}
          {editar && nuevo && (
            <Tarjeta>
              <Texto negrita>Nuevo protocolo</Texto>
              <Campo etiqueta="Nombre" value={p.nombre} onChangeText={(v) => setP({ ...p, nombre: v })} />
              <Opciones etiqueta="Tipo" opciones={OPCIONES_TIPO} valor={p.tipo} onCambio={(v) => setP({ ...p, tipo: v })} />
              <Opciones etiqueta="Sexo" opciones={[{ valor: '', texto: 'Ambos' }, { valor: 'H', texto: 'Hembras' }, { valor: 'M', texto: 'Machos' }]} valor={p.sexo} onCambio={(v) => setP({ ...p, sexo: v as '' | 'M' | 'H' })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Campo etiqueta="Edad mínima (meses)" value={p.edadMin} onChangeText={(v) => setP({ ...p, edadMin: v })} keyboardType="number-pad" /></View>
                <View style={{ flex: 1 }}><Campo etiqueta="Edad máxima (meses)" value={p.edadMax} onChangeText={(v) => setP({ ...p, edadMax: v })} keyboardType="number-pad" /></View>
              </View>
              <Texto suave>Categorías (opcional)</Texto>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {CATEGORIAS.map(([k, t]) => <Casilla key={k} marcada={cats.includes(k)} onCambio={(v) => setCats(v ? [...cats, k] : cats.filter((c) => c !== k))}><Texto>{t}</Texto></Casilla>)}
              </View>
              <Texto suave>Sistema productivo del lote (opcional)</Texto>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {SISTEMAS.map((s) => <Casilla key={s.valor} marcada={sists.includes(s.valor)} onCambio={(v) => setSists(v ? [...sists, s.valor] : sists.filter((c) => c !== s.valor))}><Texto>{s.texto}</Texto></Casilla>)}
              </View>
              <Campo etiqueta="Repetir cada (días, vacío = una sola vez)" value={p.frecuencia} onChangeText={(v) => setP({ ...p, frecuencia: v })} keyboardType="number-pad" />
              <Campo etiqueta="Indicaciones del profesional (opcional)" value={p.indicaciones} onChangeText={(v) => setP({ ...p, indicaciones: v })} multiline />
              {pmeds.map((m, i) => <EditorMedicamento key={i} m={m} conCosto={false} onCambio={(x) => setPmeds(pmeds.map((y, j) => (j === i ? x : y)))} onQuitar={() => setPmeds(pmeds.filter((_, j) => j !== i))} />)}
              <Boton texto="+ Producto del protocolo" variante="secundario" onPress={() => setPmeds([...pmeds, medVacio()])} />
              <Boton texto="Guardar protocolo" onPress={crearProtocolo} />
              <Boton texto="Cancelar" variante="secundario" onPress={() => setNuevo(false)} />
            </Tarjeta>
          )}
        </View>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Catálogo de productos</Texto>
            <Texto suave>Compartido por las fincas de la cuenta. Al registrar, los datos se copian: cambiar el catálogo no altera la historia.</Texto>
            {productos.map((x) => (
              <Texto key={x.id}>{x.nombreComercial}{x.presentacion ? ` (${x.presentacion})` : ''} · retiro carne {x.retiroCarneDias} d · leche {x.retiroLecheDias} d</Texto>
            ))}
            {editar && <>
              <Campo etiqueta="Nombre comercial" value={prod.nombreComercial} onChangeText={(v) => setProd({ ...prod, nombreComercial: v })} />
              <Campo etiqueta="Principio activo" value={prod.principioActivo} onChangeText={(v) => setProd({ ...prod, principioActivo: v })} />
              <Campo etiqueta="Presentación" value={prod.presentacion} onChangeText={(v) => setProd({ ...prod, presentacion: v })} />
              <Opciones etiqueta="Vía" opciones={OPCIONES_VIA} valor={prod.via} onCambio={(v) => setProd({ ...prod, via: v })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Campo etiqueta="Retiro carne (días)" value={prod.retiroCarneDias} onChangeText={(v) => setProd({ ...prod, retiroCarneDias: v })} keyboardType="number-pad" /></View>
                <View style={{ flex: 1 }}><Campo etiqueta="Retiro leche (días)" value={prod.retiroLecheDias} onChangeText={(v) => setProd({ ...prod, retiroLecheDias: v })} keyboardType="number-pad" /></View>
              </View>
              <Boton texto="Agregar al catálogo" variante="secundario" onPress={async () => {
                try {
                  await api.post(`/fincas/${id}/productos-veterinarios`, {
                    nombreComercial: prod.nombreComercial, principioActivo: prod.principioActivo.trim() || null, presentacion: prod.presentacion.trim() || null, via: prod.via,
                    retiroCarneDias: n(prod.retiroCarneDias) ?? 0, retiroLecheDias: n(prod.retiroLecheDias) ?? 0,
                  });
                  setProd({ nombreComercial: '', principioActivo: '', presentacion: '', via: null, retiroCarneDias: '', retiroLecheDias: '' });
                  setMsg({ tipo: 'exito', t: 'Producto agregado al catálogo.' }); await cargar();
                } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
              }} />
            </>}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
