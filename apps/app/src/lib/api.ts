/** Cliente HTTP de la API v1 con renovación automática del token de acceso. */
import { almacenSeguro } from './almacen';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

export class ErrorApi extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public detalles?: unknown) { super(mensaje); }
}

export interface Tokens { accessToken: string; refreshToken: string; usuarioId: string }

export class ClienteApi {
  private tokens: Tokens | null = null;
  /** Carga inicial de la sesión: toda solicitud la espera (evita enviar sin token al abrir la app). */
  private carga: Promise<Tokens | null> | null = null;
  /** Una sola renovación a la vez: dos renovaciones simultáneas parecerían reutilización y cerrarían la sesión. */
  private renovando: Promise<boolean> | null = null;
  onSesionPerdida: () => void = () => {};

  cargar(): Promise<Tokens | null> {
    this.carga ??= almacenSeguro.obtener('ganadera.tokens').then((t) => {
      this.tokens = t ? JSON.parse(t) : null;
      return this.tokens;
    });
    return this.carga;
  }
  async establecer(t: Tokens | null) {
    this.tokens = t;
    if (t) await almacenSeguro.guardar('ganadera.tokens', JSON.stringify(t));
    else await almacenSeguro.borrar('ganadera.tokens');
  }
  get usuarioId() { return this.tokens?.usuarioId ?? null; }

  private async solicitud<T>(metodo: string, ruta: string, cuerpo?: unknown, reintento = true): Promise<T> {
    await this.cargar();
    const conToken = !!this.tokens;
    let r: Response;
    try {
      r = await fetch(`${API_URL}/api/v1${ruta}`, {
        method: metodo,
        headers: { ...(cuerpo !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.tokens ? { authorization: `Bearer ${this.tokens.accessToken}` } : {}) },
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
    } catch {
      throw new ErrorApi(0, 'sin_conexion', 'Sin conexión con el servidor.');
    }
    if (r.status === 401 && reintento && this.tokens?.refreshToken && !ruta.startsWith('/auth/')) {
      if (await this.renovar()) return this.solicitud<T>(metodo, ruta, cuerpo, false);
    }
    const texto = await r.text();
    const datos = texto ? JSON.parse(texto) : null;
    if (!r.ok) {
      if (r.status === 401 && conToken && !ruta.startsWith('/auth/')) { await this.establecer(null); this.onSesionPerdida(); }
      throw new ErrorApi(r.status, datos?.error ?? 'error', datos?.mensaje ?? `Error ${r.status}`, datos?.detalles);
    }
    return datos as T;
  }
  private renovar(): Promise<boolean> {
    this.renovando ??= (async () => {
      try {
        const t = await this.solicitud<Tokens>('POST', '/auth/refresh', { refreshToken: this.tokens!.refreshToken }, false);
        await this.establecer(t);
        return true;
      } catch { return false; } finally { this.renovando = null; }
    })();
    return this.renovando;
  }
  get<T>(ruta: string) { return this.solicitud<T>('GET', ruta); }
  post<T>(ruta: string, cuerpo: unknown = {}) { return this.solicitud<T>('POST', ruta, cuerpo); }
  patch<T>(ruta: string, cuerpo: unknown) { return this.solicitud<T>('PATCH', ruta, cuerpo); }
  put<T>(ruta: string, cuerpo: unknown) { return this.solicitud<T>('PUT', ruta, cuerpo); }
}

export const api = new ClienteApi();

export interface Me {
  usuario: { id: string; email: string; nombre: string };
  cuentas: { id: string; nombre: string; esTitular: boolean; estadoSuscripcion: string }[];
  fincas: { id: string; cuentaId: string; empresaId: string; nombre: string; codigo: string; archivada: boolean; roles: string[]; permisos: string[] }[];
}
