import { useCallback, useState } from 'react';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { fechaDDMMAAAA, formatoNumero } from '@ganadera/domain';
import { api, ErrorApi } from '../../src/lib/api';
import { puede, useSesion } from '../../src/lib/sesion';
import type { Animal, DetalleLote, Potrero } from '../../src/lib/tipos';
import { NOMBRE_SITUACION, SISTEMAS } from '../../src/potreros-ui';
import { Boton, Campo, Casilla, Etiqueta, Mensaje, Opciones, Pantalla, Tarjeta, Texto, useEsAncho } from '../../src/ui';

type Modo = 'ver' | 'agregar' | 'retirar' | 'dividir' | 'potrero';

export default function DetalleLotePantalla() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSesion();
  const ancho = useEsAncho();
  const [l, setL] = useState<DetalleLote | null>(null);
  const [modo, setModo] = useState<Modo>('ver');
  const [sel, setSel] = useState<string[]>([]);
  const [candidatos, setCandidatos] = useState<Animal[]>([]);
  const [potreros, setPotreros] = useState<Potrero[]>([]);
  const [potreroSel, setPotreroSel] = useState<string | null>(null);
  const [advertencias, setAdvertencias] = useState<string[]>([]);
  const [texto, setTexto] = useState({ motivo: '', codigo: '', nombre: '' });
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito' | 'aviso'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try { setL(await api.get<DetalleLote>(`/lotes/${id}`)); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  }, [id]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));
  if (!l || !me) return <Pantalla><Mensaje>{msg?.t}</Mensaje></Pantalla>;
  const editor = puede(me, l.fincaId, 'potreros_lotes:editar') && l.estado === 'activo';
  const ahora = () => new Date().toISOString();
  const terminar = async (t: string) => {
    setModo('ver'); setSel([]); setAdvertencias([]); setPotreroSel(null); setTexto({ motivo: '', codigo: '', nombre: '' });
    setMsg({ tipo: 'exito', t }); await cargar();
  };
  const abrir = async (m: Modo) => {
    setMsg(null); setSel([]); setAdvertencias([]); setModo(m);
    try {
      if (m === 'agregar') {
        const enLote = new Set(l.animales.map((a) => a.id));
        setCandidatos((await api.get<Animal[]>(`/fincas/${l.fincaId}/animales?estado=activo`)).filter((a) => a.ide && !enLote.has(a.id)));
      }
      if (m === 'potrero') setPotreros((await api.get<Potrero[]>(`/fincas/${l.fincaId}/potreros`)).filter((p) => p.id !== l.potrero?.id));
    } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
  };
  const asignar = async (confirmar: boolean) => {
    if (!potreroSel) { setMsg({ tipo: 'error', t: 'Elija un potrero.' }); return; }
    try {
      const r = await api.post<{ advertencias: string[] }>(`/lotes/${l.id}/potrero`, { potreroId: potreroSel, ocurridoEn: ahora(), confirmarAdvertencias: confirmar });
      await terminar(r.advertencias.length ? `Lote asignado. ${r.advertencias.join(' ')}` : 'Lote asignado al potrero.');
    } catch (e) {
      if (e instanceof ErrorApi && e.codigo === 'requiere_confirmacion') setAdvertencias((e.detalles as { advertencias: string[] }).advertencias);
      else setMsg({ tipo: 'error', t: (e as Error).message });
    }
  };
  const seleccionables = modo === 'agregar' ? candidatos.map((a) => ({ id: a.id, ide: a.ide, idv: a.idv, sexo: a.sexo, kg: a.ultimoPeso?.kg ?? null }))
    : l.animales.map((a) => ({ id: a.id, ide: a.ide, idv: a.idv, sexo: a.sexo, kg: a.ultimoPesoKg }));

  return (
    <Pantalla titulo={`Lote ${l.codigo} · ${l.nombre}`}>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      <View style={{ flexDirection: ancho ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Etiqueta>{SISTEMAS.find((s) => s.valor === l.sistema)?.texto ?? l.sistema}</Etiqueta>
              <Etiqueta>{l.estado === 'activo' ? 'Activo' : `Cerrado${l.cerradoMotivo ? ` por ${l.cerradoMotivo}` : ''}`}</Etiqueta>
            </View>
            {l.potrero
              ? <Link href={`/potreros/${l.potrero.id}`}><Texto negrita>Potrero {l.potrero.codigo} · {l.potrero.nombre} desde {fechaDDMMAAAA(l.potrero.entrada)} →</Texto></Link>
              : <Texto suave>{l.estado === 'activo' ? 'Sin potrero asignado.' : ''}</Texto>}
            <Texto>{l.carga.animales} animales · {l.indicadores.machos} machos · {l.indicadores.hembras} hembras</Texto>
            <Texto>UGG: {l.carga.ugg !== null ? formatoNumero(l.carga.ugg, 2) : '—'} · Peso promedio: {l.pesoPromedioKg !== null ? `${formatoNumero(l.pesoPromedioKg, 1)} kg` : '—'}</Texto>
            {l.carga.uggParcial && l.carga.animales > 0 && <Texto suave>⚠ Solo {l.carga.animalesConPeso} de {l.carga.animales} animales tienen pesaje: UGG y promedio son parciales.</Texto>}
            <Texto>GDP promedio: {l.indicadores.gdpPromedio !== null ? `${formatoNumero(l.indicadores.gdpPromedio, 3)} kg/día` : '—'}</Texto>
            {l.indicadores.gdpLimitacion && <Texto suave>{l.indicadores.gdpLimitacion}</Texto>}
          </Tarjeta>

          {editor && modo === 'ver' && (
            <Tarjeta>
              <Texto negrita>Acciones</Texto>
              <Texto suave>Solo personal autorizado. Los operarios solicitarán estos cambios desde el módulo de movimientos.</Texto>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Boton texto="Agregar animales" onPress={() => abrir('agregar')} />
                <Boton texto={l.potrero ? 'Cambiar de potrero' : 'Asignar potrero'} variante="secundario" onPress={() => abrir('potrero')} />
                {l.potrero && <Boton texto="Sacar del potrero" variante="secundario" onPress={async () => {
                  try { await api.post(`/lotes/${l.id}/salida-potrero`, { ocurridoEn: ahora() }); await terminar('El lote salió del potrero; el potrero inicia descanso.'); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
                }} />}
                {l.animales.length > 0 && <Boton texto="Retirar animales" variante="secundario" onPress={() => abrir('retirar')} />}
                {l.animales.length > 1 && <Boton texto="Dividir lote" variante="secundario" onPress={() => abrir('dividir')} />}
                {l.animales.length === 0 && <Boton texto="Cerrar lote" variante="peligro" onPress={async () => {
                  try { await api.post(`/lotes/${l.id}/cerrar`, { ocurridoEn: ahora() }); await terminar('Lote cerrado. Su historial se conserva.'); } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
                }} />}
              </View>
            </Tarjeta>
          )}

          {!editor && l.estado === 'activo' && puede(me, l.fincaId, 'movimientos:editar') && modo === 'ver' && (
            <Tarjeta>
              <Texto suave>Para mover animales o el lote, envíe una solicitud. La ubicación cambia cuando se apruebe y se ejecute.</Texto>
              <Link href={`/fincas/${l.fincaId}/solicitar-movimiento?loteId=${l.id}`}><Texto negrita>Solicitar movimiento →</Texto></Link>
            </Tarjeta>
          )}

          {modo === 'potrero' && (
            <Tarjeta>
              <Texto negrita>Asignar potrero</Texto>
              <Opciones opciones={potreros.map((p) => ({ valor: p.id, texto: `${p.codigo} · ${NOMBRE_SITUACION[p.rotacion.situacion]}` }))} valor={potreroSel} onCambio={(v) => { setPotreroSel(v); setAdvertencias([]); }} />
              {potreros.length === 0 && <Texto suave>No hay otros potreros activos.</Texto>}
              {advertencias.length > 0 && <>
                {advertencias.map((w) => <Mensaje key={w} tipo="aviso">{w}</Mensaje>)}
                <Boton texto="Confirmar de todos modos" variante="peligro" onPress={() => asignar(true)} />
              </>}
              {advertencias.length === 0 && <Boton texto="Asignar" onPress={() => asignar(false)} />}
              <Boton texto="Cancelar" variante="secundario" onPress={() => setModo('ver')} />
            </Tarjeta>
          )}

          {(modo === 'retirar' || modo === 'dividir' || modo === 'agregar') && (
            <Tarjeta>
              <Texto negrita>{modo === 'agregar' ? 'Agregar animales' : modo === 'retirar' ? 'Retirar animales del lote' : 'Dividir: los seleccionados pasan a un lote nuevo'}</Texto>
              {modo === 'agregar' && <Texto suave>Si un animal está en otro lote, se trasladará a este y su historial lo registrará.</Texto>}
              {modo === 'retirar' && <Campo etiqueta="Motivo" value={texto.motivo} onChangeText={(v) => setTexto({ ...texto, motivo: v })} />}
              {modo === 'dividir' && <>
                <Campo etiqueta="Código del lote nuevo" value={texto.codigo} onChangeText={(v) => setTexto({ ...texto, codigo: v })} autoCapitalize="characters" />
                <Campo etiqueta="Nombre del lote nuevo" value={texto.nombre} onChangeText={(v) => setTexto({ ...texto, nombre: v })} />
              </>}
              <Texto suave>{sel.length} seleccionados</Texto>
              <Boton texto="Confirmar" deshabilitado={!sel.length} onPress={async () => {
                try {
                  if (modo === 'agregar') { await api.post(`/lotes/${l.id}/animales`, { animalIds: sel, ocurridoEn: ahora() }); await terminar(`${sel.length} animales agregados.`); }
                  if (modo === 'retirar') { await api.post(`/lotes/${l.id}/retirar`, { animalIds: sel, ocurridoEn: ahora(), motivo: texto.motivo }); await terminar(`${sel.length} animales retirados del lote.`); }
                  if (modo === 'dividir') {
                    const r = await api.post<{ origenCerrado: boolean }>(`/lotes/${l.id}/dividir`, { ocurridoEn: ahora(), nuevos: [{ codigo: texto.codigo, nombre: texto.nombre, animalIds: sel }] });
                    await terminar(`Lote ${texto.codigo} creado con ${sel.length} animales.${r.origenCerrado ? ' Este lote quedó vacío y se cerró.' : ''}`);
                  }
                } catch (e) { setMsg({ tipo: 'error', t: (e as Error).message }); }
              }} />
              <Boton texto="Cancelar" variante="secundario" onPress={() => { setModo('ver'); setSel([]); }} />
              {seleccionables.map((a) => (
                <Casilla key={a.id} marcada={sel.includes(a.id)} onCambio={(v) => setSel(v ? [...sel, a.id] : sel.filter((x) => x !== a.id))}>
                  <Texto>{a.ide}{a.idv ? ` · ${a.idv}` : ''} · {a.sexo === 'H' ? 'Hembra' : 'Macho'}{a.kg !== null ? ` · ${formatoNumero(a.kg, 1)} kg` : ''}</Texto>
                </Casilla>
              ))}
              {modo === 'agregar' && candidatos.length === 0 && <Texto suave>No hay otros animales activos con IDE en la finca.</Texto>}
            </Tarjeta>
          )}

          {(l.origenes.length > 0 || l.derivados.length > 0) && (
            <Tarjeta>
              <Texto negrita>Genealogía del lote</Texto>
              {l.origenes.map((o) => <Link key={o.loteId} href={`/lotes/${o.loteId}`}><Texto>Proviene de {o.codigo} ({o.tipo === 'division' ? 'división' : 'fusión'}, {fechaDDMMAAAA(o.ocurridoEn)}) →</Texto></Link>)}
              {l.derivados.map((o) => <Link key={o.loteId} href={`/lotes/${o.loteId}`}><Texto>Dio origen a {o.codigo} ({o.tipo === 'division' ? 'división' : 'fusión'}, {fechaDDMMAAAA(o.ocurridoEn)}) →</Texto></Link>)}
            </Tarjeta>
          )}
        </View>
        <View style={{ flex: ancho ? 1 : undefined, width: '100%', gap: 12 }}>
          <Tarjeta>
            <Texto negrita>Animales ({l.animales.length})</Texto>
            {l.animales.map((a) => (
              <Link key={a.id} href={`/animales/${a.id}`}>
                <View style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingVertical: 8, width: '100%' }}>
                  <Texto>{a.ide}{a.idv ? ` · ${a.idv}` : ''} · {a.sexo === 'H' ? 'H' : 'M'}{a.ultimoPesoKg !== null ? ` · ${formatoNumero(a.ultimoPesoKg, 1)} kg` : ' · sin pesaje'}{a.gdpAcumulada !== null ? ` · GDP ${formatoNumero(a.gdpAcumulada, 3)}` : ''}</Texto>
                  <Texto suave>En el lote desde {fechaDDMMAAAA(a.desde)}</Texto>
                </View>
              </Link>
            ))}
            {l.animales.length === 0 && <Texto suave>El lote no tiene animales.</Texto>}
          </Tarjeta>
          <Tarjeta>
            <Texto negrita>Potreros ocupados</Texto>
            {l.ocupaciones.length === 0 && <Texto suave>Sin ocupaciones registradas.</Texto>}
            {l.ocupaciones.map((o) => <Texto key={o.entrada}>{o.potreroCodigo}: {fechaDDMMAAAA(o.entrada)} → {o.salida ? fechaDDMMAAAA(o.salida) : 'actual'}</Texto>)}
          </Tarjeta>
        </View>
      </View>
    </Pantalla>
  );
}
