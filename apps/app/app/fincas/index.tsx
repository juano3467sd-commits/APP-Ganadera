import { useEffect, useState } from 'react';
import { Link, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { api } from '../../src/lib/api';
import { useSesion } from '../../src/lib/sesion';
import { listarCola } from '../../src/lib/cola';
import { Boton, Campo, Etiqueta, Mensaje, Pantalla, Tarjeta, Texto, useEsAncho } from '../../src/ui';

interface Empresa { id: string; nombre: string; tipo: string }

export default function Fincas() {
  const { me, salir, refrescar } = useSesion();
  const ancho = useEsAncho();
  const [pendientes, setPendientes] = useState(0);
  const [creando, setCreando] = useState(false);
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [d, setD] = useState({ nombre: '', codigo: '', municipio: '', departamento: '', areaHa: '' });
  const [error, setError] = useState('');
  const cuenta = me?.cuentas.find((c) => c.esTitular) ?? me?.cuentas[0];

  useEffect(() => { if (!me) router.replace('/ingresar'); }, [me]);
  useEffect(() => { if (me) listarCola(me.usuario.id).then((c) => setPendientes(c.length)); }, [me]);
  useEffect(() => {
    if (creando && cuenta) api.get<Empresa[]>(`/cuentas/${cuenta.id}/empresas`).then(setEmpresas).catch((e) => setError(e.message));
  }, [creando, cuenta]);
  if (!me) return null;

  return (
    <Pantalla titulo={`Hola, ${me.usuario.nombre.split(' ')[0]}`} acciones={
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Link href="/tablero"><Etiqueta>Tablero</Etiqueta></Link>
        <Link href="/tareas"><Etiqueta>Tareas</Etiqueta></Link>
        <Link href="/informes"><Etiqueta>Informes</Etiqueta></Link>
        <Link href="/sincronizacion"><Etiqueta>{pendientes ? `${pendientes} por sincronizar` : 'Todo sincronizado'}</Etiqueta></Link>
        <Pressable onPress={salir} accessibilityRole="button"><Etiqueta>Salir</Etiqueta></Pressable>
      </View>
    }>
      <View style={{ flexDirection: ancho ? 'row' : 'column', flexWrap: 'wrap', gap: 12 }}>
        {me.fincas.map((f) => (
          <Link key={f.id} href={`/fincas/${f.id}`} asChild>
            <Pressable style={{ width: ancho ? '32%' : '100%' }}>
              <Tarjeta>
                <Texto negrita>{f.nombre}</Texto>
                <Texto suave>Código {f.codigo}{f.archivada ? ' · Archivada' : ''}</Texto>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>{f.roles.map((r) => <Etiqueta key={r}>{r}</Etiqueta>)}</View>
              </Tarjeta>
            </Pressable>
          </Link>
        ))}
        {me.fincas.length === 0 && <Tarjeta><Texto>No tiene fincas todavía.</Texto></Tarjeta>}
      </View>
      {cuenta && !creando && <Boton texto="Agregar finca" variante="secundario" onPress={() => setCreando(true)} />}
      {creando && (
        <Tarjeta>
          <Texto negrita>Nueva finca</Texto>
          <Campo etiqueta="Nombre" value={d.nombre} onChangeText={(v) => setD({ ...d, nombre: v })} />
          <Campo etiqueta="Código" value={d.codigo} onChangeText={(v) => setD({ ...d, codigo: v })} ayuda="Único dentro de su cuenta." />
          <Campo etiqueta="Municipio" value={d.municipio} onChangeText={(v) => setD({ ...d, municipio: v })} />
          <Campo etiqueta="Departamento" value={d.departamento} onChangeText={(v) => setD({ ...d, departamento: v })} />
          <Campo etiqueta="Área (hectáreas)" value={d.areaHa} onChangeText={(v) => setD({ ...d, areaHa: v })} keyboardType="decimal-pad" />
          <Mensaje>{error}</Mensaje>
          <Boton texto="Crear finca" onPress={async () => {
            setError('');
            const empresa = empresas[0];
            if (!empresa) { setError('No hay empresa disponible.'); return; }
            const area = d.areaHa ? Number(d.areaHa.replace(',', '.')) : null;
            if (area !== null && Number.isNaN(area)) { setError('El área debe ser un número.'); return; }
            try {
              await api.post(`/cuentas/${cuenta!.id}/fincas`, { empresaId: empresa.id, nombre: d.nombre, codigo: d.codigo, municipio: d.municipio || null, departamento: d.departamento || null, areaHa: area });
              await refrescar();
              setCreando(false); setD({ nombre: '', codigo: '', municipio: '', departamento: '', areaHa: '' });
            } catch (e) { setError((e as Error).message); }
          }} />
          <Boton texto="Cancelar" variante="secundario" onPress={() => setCreando(false)} />
        </Tarjeta>
      )}
    </Pantalla>
  );
}
