import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const DURACION_ACCESO_S = 15 * 60;               // 15 minutos
export const DURACION_REFRESH_MS = 30 * 24 * 3600_000;  // 30 días
export const DURACION_RECUPERACION_MS = 30 * 60_000;    // 30 minutos, un solo uso
export const DURACION_INVITACION_MS = 7 * 24 * 3600_000;

export const tokenAleatorio = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export class Tokens {
  private clave: Uint8Array;
  constructor(secreto: string) { this.clave = new TextEncoder().encode(secreto); }

  async firmarAcceso(usuarioId: string, sesionId: string): Promise<string> {
    return new SignJWT({ sid: sesionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(usuarioId)
      .setIssuedAt()
      .setExpirationTime(`${DURACION_ACCESO_S}s`)
      .setIssuer('aplicacion-ganadera')
      .sign(this.clave);
  }

  async verificarAcceso(token: string): Promise<{ usuarioId: string; sesionId: string } | null> {
    try {
      const { payload } = await jwtVerify(token, this.clave, { issuer: 'aplicacion-ganadera', algorithms: ['HS256'] });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
      return { usuarioId: payload.sub, sesionId: payload.sid };
    } catch {
      return null;
    }
  }
}
