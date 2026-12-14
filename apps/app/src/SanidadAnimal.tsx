/** Sanidad en la ficha del animal (§11, §11.1): restricciones vigentes, enfermedades y últimos registros. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fechaDDMMAAAA } from '@ganadera/domain';
import { api } from './lib/api';
import { puede, useSesion } from './lib/sesion';
import type { Enfermedad, RegistroSanitario, Restricciones } from './lib/tipos';
import { NOMBRE_ESTADO_ENFERMEDAD, ResumenRegistro } from './sanidad-ui';
import { Boton, Campo, Mensaje, Tarjeta, Texto } from './ui';

const AUTORIDAD = ['veterinario', 'propietario', 'copropietario', 'gerente', 'administrador'];

export function SanidadAnimal({ animalId, fincaId, activo, alCambiar }: { animalId: string; fincaId: string; activo: boolean; alCambiar: () => void }) {
  const { me } = useSesion();
  const [rest, setRest] = useState<Restricciones | null>(null);
  const [regs, setRegs] = useState<RegistroSanitario[]>([]);
  const [enf, setEnf] = useState<Enfermedad[]>([]);
  const [nueva, setNueva] = useState('');
  const [verTodo, setVerTodo] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'error' | 'exito'; t: string } | null>(null);
  const cargar = useCallback(async () => {
    try {
      setRest(await api.get<Restricciones>(`/animales/${animalId}/restricciones`));
      const s = await api.get<{ registros: RegistroSanitario[]; enfermedades: Enfermedad[] }>(`/animales/${animalId}/sanidad`);
      setRegs(s.registros); setEnf(s.enfermedades);
    } catch { setRest(null); }
  }, [animalId]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!puede(me, fincaId, 'sanidad:leer')) return null;
  const editar = puede(me, fincaId, 'sanidad:editar') && activo;
  const autoridad = me?.fincas.find((f) => f.id === fincaId)?.roles.some((r) => AUTORIDAD.includes(r)) ?? false;
  const hecho = async (t: string) => { setMsg({ tipo: 'exito', t }); await cargar(); alCambiar(); };
  const fallo = (e: unknown) => setMsg({ tipo: 'error', t: (e as Error).message });
  const cambiar = async (e: Enfermedad, estado: 'confirmada' | 'descartada' | 'resuelta') => {
    try { await api.patch(`/enfermedades/${e.id}`, { version: e.version, estado, fecha: new Date().toISOString() }); await hecho(`Enfermedad ${NOMBRE_ESTADO_ENFERMEDAD[estado]!.toLowerCase()}.`); } catch (x) { fallo(x); }
  };
  const activas = enf.filter((e) => e.estado === 'sospechada' || e.estado === 'confirmada');
  const visibles = verTodo ? regs : regs.slice(0, 3);

  return (
    <Tarjeta>
      <Texto negrita>Sanidad</Texto>
      {msg && <Mensaje tipo={msg.tipo}>{msg.t}</Mensaje>}
      {rest?.restringido
        ? <Mensaje tipo="aviso">{`Restricciones sanitarias vigentes:\n${rest.restricciones.map((r) => `• ${r.mensaje}`).join('\n')}`}</Mensaje>
        : rest && <Texto suave>Sin restricciones sanitarias vigentes.</Texto>}
      {activas.map((e) => (
        <View key={e.id} style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}>
          <Texto>{e.nombre} · {NOMBRE_ESTADO_ENFERMEDAD[e.estado]} desde el {fechaDDMMAAAA(e.detectadaEn)}</Texto>
          {autoridad && puede(me, fincaId, 'sanidad:editar') && (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {e.estado === 'sospechada' && <Boton texto="Confirmar" variante="secundario" onPress={() => cambiar(e, 'confirmada')} />}
              {e.estado === 'sospechada' && <Boton texto="Descartar" variante="secundario" onPress={() => cambiar(e, 'descartada')} />}
              {e.estado === 'confirmada' && <Boton texto="Dar por resuelta" variante="secundario" onPress={() => cambiar(e, 'resuelta')} />}
            </View>
          )}
        </View>
      ))}
      {editar && <>
        <Campo etiqueta="Reportar enfermedad sospechada" value={nueva} onChangeText={setNueva} placeholder="Ej.: cojera, diarrea, mastitis" />
        {nueva.trim().length >= 2 && <Boton texto="Reportar sospecha" variante="secundario" onPress={async () => {
          try { await api.post(`/animales/${animalId}/enfermedades`, { nombre: nueva.trim(), detectadaEn: new Date().toISOString() }); setNueva(''); await hecho('Sospecha registrada. El veterinario o la dirección la confirman o descartan.'); } catch (e) { fallo(e); }
        }} />}
        <Link href={{ pathname: '/fincas/[id]/registrar-sanidad', params: { id: fincaId, animalId } }}><Texto negrita>+ Registrar vacuna o tratamiento</Texto></Link>
      </>}
      {visibles.map((r) => (
        <Link key={r.id} href={`/sanidad/${r.id}`} asChild>
          <Pressable style={{ borderTopWidth: 1, borderTopColor: '#eee', paddingTop: 6, marginTop: 6 }}><ResumenRegistro r={r} /></Pressable>
        </Link>
      ))}
      {regs.length > 3 && <Pressable onPress={() => setVerTodo(!verTodo)}><Texto suave>{verTodo ? 'Ver menos' : `Ver los ${regs.length} registros`}</Texto></Pressable>}
    </Tarjeta>
  );
}
