/** Importación de animales y pesajes desde Excel o CSV (§18): plantilla, vista previa, decisiones por conflicto, todo o nada y bitácora. */
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Platform, View } from 'react-native';
import { uuidv7 } from '@ganadera/domain';
import { api, ErrorApi } from '../../../src/lib/api';
import { puede, useSesion } from '../../../src/lib/sesion';
import { Boton, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../../src/ui';

type Tipo = 'animales' | 'pesajes';
interface Fila { fila: number; ide: string | null; estado: 'nuevo' | 'conflicto' | 'error'; errores: string[]; advertencias: string[]; existente: { id: string; descripcion: string } | null }
interface Analisis { tipo: Tipo; archivo: string; filas: number; nuevos: number; conflictos: number; conErrores: number; columnasIgnoradas: string[]; detalle: Fila[] }
interface Registro { id: string; tipo: string; archivo: string; resultado: string; filas: number; creados: number; actualizados: number; omitidos: number; errores: number; usuario: string; creadoEn: string }
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Abre el selector de archivos del navegador y devuelve el archivo en base64. */
function elegirArchivo(): Promise<{ nombre: string; base64: string } | null> {
  return new Promise((resolver) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.csv';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolver(null);
      const lector = new FileReader();
      lector.onload = () => resolver({ nombre: f.name, base64: String(lector.result).split(',')[1] ?? '' });
      lector.readAsDataURL(f);
    };
    input.click();
  });
}

function descargar(nombre: string, base64: string) {
  const a = document.createElement('a');
  a.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}`;
  a.download = nombre;
  a.click();
}

export default function Importar() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [tipo, setTipo] = useState<Tipo>('animales');
  const [archivo, setArchivo] = useState<{ nombre: string; base64: string } | null>(null);
  const [analisis, setAnalisis] = useState<Analisis | null>(null);
  const [decisiones, setDecisiones] = useState<Record<number, string>>({});
  const [opId, setOpId] = useState(uuidv7());
  const [historial, setHistorial] = useState<Registro[]>([]);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const [errores, setErrores] = useState<{ fila: number; errores: string[] }[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    try { setHistorial(await api.get<Registro[]>(`/fincas/${id}/importaciones`)); } catch { /* sin permiso o sin conexión */ }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  if (!me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const puedeImportar = puede(me, id, 'animales:editar') && (tipo === 'animales' || puede(me, id, 'pesajes:editar'));
  const reiniciar = () => { setAnalisis(null); setDecisiones({}); setErrores([]); setOpId(uuidv7()); };
  const accionSi = tipo === 'animales' ? 'actualizar' : 'registrar';
  const opcionesConflicto = [{ valor: accionSi, texto: tipo === 'animales' ? 'Actualizar' : 'Registrar igual' }, { valor: 'omitir', texto: 'Omitir' }];

  const revisar = async () => {
    if (!archivo) return;
    setOcupado(true); setMsg(null); reiniciar();
    try {
      const r = await api.post<Analisis>(`/fincas/${id}/importaciones/vista-previa`, { tipo, archivo });
      setAnalisis(r);
      setMsg(r.conErrores ? { tipo: 'error', t: `Filas con errores: ${r.conErrores}. Corrija el archivo y revíselo de nuevo: no se importa nada mientras haya errores.` }
        : r.conflictos ? { tipo: 'aviso', t: `Filas que ya existen: ${r.conflictos}. Decida qué hacer con cada una.` }
        : { tipo: 'exito', t: 'El archivo está listo para importar.' });
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
    setOcupado(false);
  };

  const importar = async () => {
    if (!archivo || !analisis) return;
    setOcupado(true); setMsg(null); setErrores([]);
    try {
      const r = await api.post<{ creados: number; actualizados: number; omitidos: number }>(`/fincas/${id}/importaciones`, {
        operationId: opId, tipo, archivo, decisiones: Object.entries(decisiones).map(([fila, accion]) => ({ fila: Number(fila), accion })),
      });
      setMsg({ tipo: 'exito', t: `Importación aplicada: ${r.creados} ${tipo === 'animales' ? 'animales nuevos' : 'pesajes registrados'}${tipo === 'animales' ? `, ${r.actualizados} actualizados` : ''}, ${r.omitidos} omitidos.` });
      setAnalisis(null); setArchivo(null); setDecisiones({}); setOpId(uuidv7());
      await cargar();
    } catch (e) {
      const d = e instanceof ErrorApi ? (e.detalles as { errores?: { fila: number; errores: string[] }[] } | undefined) : undefined;
      setErrores(d?.errores ?? []);
      setMsg({ tipo: 'error', t: (e as Error).message });
      setOpId(uuidv7());
      await cargar();
    }
    setOcupado(false);
  };

  const pendientes = analisis ? analisis.detalle.filter((f) => f.estado === 'conflicto' && !decisiones[f.fila]).length : 0;
  const problemas = analisis?.detalle.filter((f) => f.estado !== 'nuevo' || f.advertencias.length) ?? [];

  const pasos = (
    <Tarjeta>
      <Texto negrita>Importar desde Excel o CSV</Texto>
      <Texto suave>1. Descargue la plantilla y llene la hoja "Datos". 2. Elija el archivo y revíselo. 3. Decida qué hacer con los registros que ya existen. 4. Importe: se aplica todo o nada.</Texto>
      <Opciones etiqueta="¿Qué va a importar?" opciones={[{ valor: 'animales', texto: 'Animales' }, { valor: 'pesajes', texto: 'Pesajes' }]} valor={tipo} onCambio={(v) => { setTipo(v as Tipo); reiniciar(); setMsg(null); }} />
      {Platform.OS !== 'web'
        ? <Mensaje tipo="aviso">La importación de archivos se hace desde el computador, en el navegador.</Mensaje>
        : !puedeImportar
          ? <Mensaje tipo="aviso">Su rol no permite importar en esta finca. Lo hacen el propietario, el gerente o el administrador.</Mensaje>
          : <>
            <Boton texto="Descargar plantilla" variante="secundario" onPress={async () => {
              try { const p = await api.get<{ nombre: string; base64: string }>(`/importaciones/plantilla/${tipo}`); descargar(p.nombre, p.base64); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
            }} />
            <Boton texto={archivo ? `Archivo: ${archivo.nombre} (cambiar)` : 'Elegir archivo'} variante="secundario" onPress={async () => { const a = await elegirArchivo(); if (a) { setArchivo(a); reiniciar(); setMsg(null); } }} />
            <Boton texto="Revisar archivo" onPress={revisar} deshabilitado={!archivo || ocupado} cargando={ocupado && !analisis} />
          </>}
    </Tarjeta>
  );

  const vista = analisis && (
    <Tarjeta>
      <Texto negrita>Revisión de {analisis.archivo}</Texto>
      <Texto>{analisis.filas} filas · <Texto negrita>{analisis.nuevos}</Texto> nuevas · <Texto negrita>{analisis.conflictos}</Texto> ya existen · <Texto negrita>{analisis.conErrores}</Texto> con errores</Texto>
      {analisis.columnasIgnoradas.length > 0 && <Texto suave>Columnas que no se importan: {analisis.columnasIgnoradas.join(', ')}</Texto>}
      {analisis.conflictos > 0 && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {opcionesConflicto.map((o) => <Boton key={o.valor} texto={`${o.texto}: todas`} variante="secundario" onPress={() => setDecisiones(Object.fromEntries(analisis.detalle.filter((f) => f.estado === 'conflicto').map((f) => [f.fila, o.valor])))} />)}
      </View>}
      {problemas.slice(0, 300).map((f) => (
        <View key={f.fila} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
          <Texto negrita>Fila {f.fila}{f.ide ? ` · IDE ${f.ide}` : ''}{f.estado === 'error' ? ' · error' : f.estado === 'conflicto' ? ' · ya existe' : ''}</Texto>
          {f.errores.map((t) => <Texto key={t}>• {t}</Texto>)}
          {f.existente && <Texto suave>{f.existente.descripcion}</Texto>}
          {f.advertencias.map((t) => <Texto key={t} suave>• {t}</Texto>)}
          {f.estado === 'conflicto' && <Opciones opciones={opcionesConflicto} valor={decisiones[f.fila] ?? null} onCambio={(v) => setDecisiones({ ...decisiones, [f.fila]: v })} />}
        </View>
      ))}
      {problemas.length > 300 && <Texto suave>Se muestran 300 de {problemas.length} filas con observaciones.</Texto>}
      {analisis.conErrores === 0 && <>
        {pendientes > 0 && <Texto suave>Faltan {pendientes} decisiones.</Texto>}
        <Boton texto={`Importar ${analisis.filas} filas`} onPress={importar} deshabilitado={pendientes > 0 || ocupado} cargando={ocupado} />
      </>}
    </Tarjeta>
  );

  const rechazo = errores.length > 0 && (
    <Tarjeta>
      <Texto negrita>Filas que impidieron la importación</Texto>
      {errores.slice(0, 200).map((x) => <Texto key={x.fila}>Fila {x.fila}: {x.errores.join(' ')}</Texto>)}
    </Tarjeta>
  );

  const bitacora = (
    <Tarjeta>
      <Texto negrita>Importaciones de la finca</Texto>
      {historial.length === 0 && <Texto suave>Sin importaciones.</Texto>}
      {historial.map((h) => (
        <View key={h.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
          <Texto>{fechaHora(h.creadoEn)} · {h.tipo} · {h.resultado === 'aplicada' ? 'aplicada' : 'RECHAZADA'}</Texto>
          <Texto suave>{h.archivo} · {h.usuario} · {h.filas} filas{h.resultado === 'aplicada' ? ` · ${h.creados} nuevos, ${h.actualizados} actualizados, ${h.omitidos} omitidos` : ` · ${h.errores} filas con errores`}</Texto>
        </View>
      ))}
    </Tarjeta>
  );

  return (
    <Pantalla titulo="Importar">
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 2 : undefined, width: '100%', gap: 12 }}>
          {pasos}
          {vista}
          {rechazo}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          {bitacora}
        </View>
      </View>
    </Pantalla>
  );
}
