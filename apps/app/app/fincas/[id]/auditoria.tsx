/** Auditoría ampliada (§23): consulta con filtros, detalle de valores y exportación (solo propietario). */
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { resumenValores, type FormatoInforme } from '@ganadera/domain';
import { api } from '../../../src/lib/api';
import { useSesion } from '../../../src/lib/sesion';
import { fechaIso } from '../../../src/sanidad-ui';
import { Boton, Campo, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

interface Entrada {
  id: string; ocurridoEn: string; usuario: string | null; dispositivo: string | null; modulo: string; moduloNombre: string; accion: string; entidad: string;
  entidadId: string | null; valoresAnteriores: unknown; valoresNuevos: unknown; motivo: string | null; solicitante: string | null; aprobador: string | null; ejecutor: string | null;
}
interface OpcionesAud { modulos: { valor: string; nombre: string }[]; acciones: string[]; personas: { id: string; nombre: string }[]; puedeExportar: boolean }
const LOTE = 50;
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const texto = (v: unknown) => (typeof v === 'string' ? v : resumenValores(v, 2000));

function descargar(nombre: string, tipoMime: string, base64: string) {
  const a = document.createElement('a');
  a.href = `data:${tipoMime.split(';')[0]};base64,${base64}`;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function Auditoria() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [opc, setOpc] = useState<OpcionesAud | null>(null);
  const [modulo, setModulo] = useState('todos');
  const [persona, setPersona] = useState('todas');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [buscar, setBuscar] = useState('');
  const [lista, setLista] = useState<Entrada[]>([]);
  const [hayMas, setHayMas] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });

  const filtros = (): Record<string, string> | null => {
    const d = fechaIso(desde); const h = fechaIso(hasta);
    if (d === 'invalida' || h === 'invalida') { setMsg({ tipo: 'error', t: 'Fechas: use DD/MM/AAAA.' }); return null; }
    const f: Record<string, string> = {};
    if (modulo !== 'todos') f.modulo = modulo;
    if (persona !== 'todas') f.usuarioId = persona;
    if (d) f.desde = d;
    if (h) f.hasta = h;
    if (buscar.trim()) f.texto = buscar.trim();
    return f;
  };
  const consultar = async (mas = false) => {
    const f = filtros();
    if (!f) return;
    setMsg(null);
    const q = new URLSearchParams({ ...f, limite: String(LOTE), ...(mas && lista.length ? { antesDe: lista[lista.length - 1]!.ocurridoEn } : {}) });
    try {
      const r = await api.get<Entrada[]>(`/fincas/${id}/auditoria?${q}`);
      setLista(mas ? [...lista, ...r] : r); setHayMas(r.length === LOTE);
    } catch (e) { fallo(e); }
  };
  const cargar = useCallback(async () => {
    try { setOpc(await api.get<OpcionesAud>(`/fincas/${id}/auditoria/opciones`)); await consultar(); } catch (e) { fallo(e); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  useEffect(() => { if (opc) consultar(); }, [modulo, persona]);
  if (!me) return null;

  const exportar = async (formato: FormatoInforme) => {
    const f = filtros();
    if (!f) return;
    try {
      const r = await api.post<{ nombre: string; tipoMime: string; base64: string; filas: number; truncado: boolean }>(`/fincas/${id}/auditoria/exportar`, { ...f, formato });
      descargar(r.nombre, r.tipoMime, r.base64);
      await consultar();
      setMsg({ tipo: r.truncado ? 'aviso' : 'exito', t: `Exportados ${r.filas} registros${r.truncado ? ' (solo los más recientes: acote las fechas)' : ''}. La exportación queda registrada en la auditoría.` });
    } catch (e) { fallo(e); }
  };

  return (
    <Pantalla titulo="Auditoría">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Filtros</Texto>
            {opc && <Opciones etiqueta="Módulo" opciones={[{ valor: 'todos', texto: 'Todos' }, ...opc.modulos.map((m) => ({ valor: m.valor, texto: m.nombre }))]} valor={modulo} onCambio={setModulo} />}
            {opc && <Opciones etiqueta="Persona" opciones={[{ valor: 'todas', texto: 'Todas' }, ...opc.personas.map((p) => ({ valor: p.id, texto: p.nombre }))]} valor={persona} onCambio={setPersona} />}
            <Campo etiqueta="Desde (DD/MM/AAAA)" value={desde} onChangeText={setDesde} />
            <Campo etiqueta="Hasta (DD/MM/AAAA)" value={hasta} onChangeText={setHasta} />
            <Campo etiqueta="Buscar en acción, motivo o identificador" value={buscar} onChangeText={setBuscar} />
            <Boton texto="Consultar" onPress={() => consultar()} />
            {opc?.puedeExportar && <View style={{ marginTop: 12, gap: 6 }}>
              <Texto negrita>Exportar con estos filtros</Texto>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Boton texto="Excel" variante="secundario" onPress={() => exportar('xlsx')} />
                <Boton texto="CSV" variante="secundario" onPress={() => exportar('csv')} />
                <Boton texto="PDF" variante="secundario" onPress={() => exportar('pdf')} />
              </View>
            </View>}
          </Tarjeta>
        </View>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%' }}>
          <Tarjeta>
            <Texto negrita>Registros ({lista.length}{hayMas ? '+' : ''})</Texto>
            {lista.length === 0 && <Texto suave>No hay registros con estos filtros.</Texto>}
            {lista.map((r) => (
              <Pressable key={r.id} onPress={() => setAbierta(abierta === r.id ? null : r.id)} accessibilityRole="button"
                style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 6, gap: 2 }}>
                <Texto negrita>{r.moduloNombre} · {r.accion.replace(/_/g, ' ')}</Texto>
                <Texto suave>{fechaHora(r.ocurridoEn)} · {r.usuario ?? 'Sistema'} · {r.entidad}{r.motivo ? ` · motivo: ${r.motivo}` : ''}</Texto>
                {abierta === r.id && <View style={{ gap: 2 }}>
                  {r.entidadId && <Texto suave>Identificador: {r.entidadId}</Texto>}
                  {r.valoresAnteriores != null && <Texto suave>Antes: {texto(r.valoresAnteriores)}</Texto>}
                  {r.valoresNuevos != null && <Texto suave>Después: {texto(r.valoresNuevos)}</Texto>}
                  {(r.solicitante || r.aprobador || r.ejecutor) && <Texto suave>Solicitó: {r.solicitante ?? '—'} · Aprobó: {r.aprobador ?? '—'} · Ejecutó: {r.ejecutor ?? '—'}</Texto>}
                  {r.dispositivo && <Texto suave>Dispositivo: {r.dispositivo}</Texto>}
                </View>}
              </Pressable>
            ))}
            {hayMas && <Boton texto="Ver más" variante="secundario" onPress={() => consultar(true)} />}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
