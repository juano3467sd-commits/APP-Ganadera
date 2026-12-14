/**
 * Estado de sesión: usuario, fincas autorizadas y bloqueo por inactividad (10 minutos, §22.1).
 * El bloqueo NO borra la cola offline: al volver a ingresar, las operaciones pendientes siguen ahí.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api, type Me } from './api';

export const INACTIVIDAD_MS = 10 * 60_000;

interface ValorSesion {
  cargando: boolean;
  me: Me | null;
  bloqueada: boolean;
  ingresar(email: string, contrasena: string): Promise<void>;
  registrarse(datos: { email: string; nombre: string; contrasena: string; nombreCuenta?: string; crearCuenta: boolean }): Promise<void>;
  salir(): Promise<void>;
  refrescar(): Promise<void>;
  actividad(): void;
}
const Ctx = createContext<ValorSesion | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [cargando, setCargando] = useState(true);
  const [me, setMe] = useState<Me | null>(null);
  const [bloqueada, setBloqueada] = useState(false);
  const ultima = useRef(Date.now());

  const refrescar = useCallback(async () => {
    setMe(await api.get<Me>('/me'));
  }, []);

  useEffect(() => {
    api.onSesionPerdida = () => setMe(null);
    (async () => {
      try { if (await api.cargar()) await refrescar(); } catch { /* sin conexión o sesión vencida */ }
      setCargando(false);
    })();
  }, [refrescar]);

  useEffect(() => {
    const t = setInterval(() => {
      if (me && Date.now() - ultima.current > INACTIVIDAD_MS) setBloqueada(true);
    }, 15_000);
    const s = AppState.addEventListener('change', (e) => {
      if (e === 'active' && me && Date.now() - ultima.current > INACTIVIDAD_MS) setBloqueada(true);
    });
    return () => { clearInterval(t); s.remove(); };
  }, [me]);

  const valor: ValorSesion = {
    cargando, me, bloqueada,
    async ingresar(email, contrasena) {
      const t = await api.post<{ accessToken: string; refreshToken: string; usuarioId: string }>('/auth/login', { email, contrasena, dispositivo: 'app' });
      await api.establecer(t);
      ultima.current = Date.now();
      setBloqueada(false);
      await refrescar();
    },
    async registrarse(d) {
      const t = await api.post<{ accessToken: string; refreshToken: string; usuarioId: string }>('/auth/registro', { ...d, dispositivo: 'app' });
      await api.establecer(t);
      ultima.current = Date.now();
      await refrescar();
    },
    async salir() {
      try { await api.post('/auth/logout'); } catch { /* se cierra localmente igual */ }
      await api.borrarCopia(); // los datos descargados no quedan en el dispositivo (la cola pendiente sí)
      await api.establecer(null);
      setMe(null);
      setBloqueada(false);
    },
    refrescar,
    actividad() { ultima.current = Date.now(); },
  };
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSesion() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSesion fuera de ProveedorSesion');
  return v;
}

export function puede(me: Me | null, fincaId: string, permiso: string) {
  return !!me?.fincas.find((f) => f.id === fincaId)?.permisos.includes(permiso);
}
