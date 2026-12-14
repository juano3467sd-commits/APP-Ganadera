/** Cliente HTTP de la API v1 con renovación automática del token de acceso. */
import { almacenSeguro } from './almacen';
import { almacenCopia } from './copia-almacen';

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
  /** Si la última lectura vino de la copia local (sin conexión): cuándo se guardó. */
  copiaDesde: string | null = null;
  private oyentes = new Set<() => void>();
  suscribir = (f: () => void) => { this.oyentes.add(f); return () => { this.oyentes.delete(f); }; };
  private marcarCopia(v: string | null) { if (this.copiaDesde !== v) { this.copiaDesde = v; this.oyentes.forEach((f) => f()); } }

  /**
   * Lectura con copia local (§19): lo leído en línea se guarda en el dispositivo, etiquetado por finca; sin conexión se
   * responde desde esa copia y la pantalla lo indica. Al leer /me en línea se purgan las fincas ya no autorizadas.
   */
  async get<T>(ruta: string): Promise<T> {
    await this.cargar();
    const u = this.usuarioId;
    try {
      const d = await this.solicitud<T>('GET', ruta);
      if (u && guardable(ruta)) almacenCopia.guardar(u, ruta, fincaDe(ruta, d), JSON.stringify(d)).catch(() => {});
      if (u && ruta === '/me') await almacenCopia.purgar(u, (d as unknown as Me).fincas.map((f) => f.id)).catch(() => 0);
      this.marcarCopia(null);
      return d;
    } catch (e) {
      if (u && e instanceof ErrorApi && e.codigo === 'sin_conexion' && guardable(ruta)) {
        const c = await almacenCopia.obtener(u, ruta).catch(() => null);
        if (c) { this.marcarCopia(c.guardadoEn); return JSON.parse(c.json) as T; }
      }
      throw e;
    }
  }
  /** Borra la copia local de esta persona (al salir). */
  async borrarCopia() { if (this.usuarioId) await almacenCopia.purgar(this.usuarioId, null).catch(() => 0); }
  post<T>(ruta: string, cuerpo: unknown = {}) { return this.solicitud<T>('POST', ruta, cuerpo); }
  patch<T>(ruta: string, cuerpo: unknown) { return this.solicitud<T>('PATCH', ruta, cuerpo); }
  put<T>(ruta: string, cuerpo: unknown) { return this.solicitud<T>('PUT', ruta, cuerpo); }
}

/** Lecturas que se guardan: no se guardan archivos (informes, plantillas), auditoría ni credenciales. */
function guardable(ruta: string) {
  return !/^\/(auth|informes|importaciones)\b/.test(ruta) && !/\/(auditoria|archivo)\b/.test(ruta);
}
const UUID = /^\/fincas\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
function fincaDe(ruta: string, d: unknown): string | null {
  const m = UUID.exec(ruta);
  if (m) return m[1]!;
  const f = (d as { fincaId?: unknown } | null)?.fincaId;
  return typeof f === 'string' ? f : null;
}

export const api = new ClienteApi();

export interface Me {
  usuario: { id: string; email: string; nombre: string };
  cuentas: { id: string; nombre: string; esTitular: boolean; estadoSuscripcion: string }[];
  fincas: { id: string; cuentaId: string; empresaId: string; nombre: string; codigo: string; archivada: boolean; roles: string[]; permisos: string[] }[];
}
