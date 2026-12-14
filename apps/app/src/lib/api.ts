/** Cliente HTTP de la API v1 con renovación automática del token de acceso. */
import { almacenSeguro } from './almacen';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

export class ErrorApi extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public detalles?: unknown) { super(mensaje); }
}

export interface Tokens { accessToken: string; refreshToken: string; usuarioId: string }

export class ClienteApi {
  private tokens: Tokens | null = null;
  onSesionPerdida: () => void = () => {};

  async cargar(): Promise<Tokens | null> {
    const t = await almacenSeguro.obtener('ganadera.tokens');
    this.tokens = t ? JSON.parse(t) : null;
    return this.tokens;
  }
  async establecer(t: Tokens | null) {
    this.tokens = t;
    if (t) await almacenSeguro.guardar('ganadera.tokens', JSON.stringify(t));
    else await almacenSeguro.borrar('ganadera.tokens');
  }
  get usuarioId() { return this.tokens?.usuarioId ?? null; }

  private async solicitud<T>(metodo: string, ruta: string, cuerpo?: unknown, reintento = true): Promise<T> {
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
      if (r.status === 401 && !ruta.startsWith('/auth/')) { await this.establecer(null); this.onSesionPerdida(); }
      throw new ErrorApi(r.status, datos?.error ?? 'error', datos?.mensaje ?? `Error ${r.status}`, datos?.detalles);
    }
    return datos as T;
  }
  private async renovar(): Promise<boolean> {
    try {
      const t = await this.solicitud<Tokens>('POST', '/auth/refresh', { refreshToken: this.tokens!.refreshToken }, false);
      await this.establecer(t);
      return true;
    } catch { return false; }
  }
  get<T>(ruta: string) { return this.solicitud<T>('GET', ruta); }
  post<T>(ruta: string, cuerpo: unknown = {}) { return this.solicitud<T>('POST', ruta, cuerpo); }
  patch<T>(ruta: string, cuerpo: unknown) { return this.solicitud<T>('PATCH', ruta, cuerpo); }
}

export const api = new ClienteApi();

export interface Me {
  usuario: { id: string; email: string; nombre: string };
  cuentas: { id: string; nombre: string; esTitular: boolean; estadoSuscripcion: string }[];
  fincas: { id: string; cuentaId: string; empresaId: string; nombre: string; codigo: string; archivada: boolean; roles: string[]; permisos: string[] }[];
}
