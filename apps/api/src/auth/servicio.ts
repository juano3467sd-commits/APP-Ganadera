import { hash, verify } from '@node-rs/argon2';
import { uuidv7 } from '@ganadera/domain';
import { enTransaccion, type Db, type Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { ErrorApp, conflicto, noAutenticado } from '../comun/errores';
import type { Correo } from '../comun/correo';
import {
  DURACION_ACCESO_S, DURACION_RECUPERACION_MS, DURACION_REFRESH_MS, Tokens, sha256, tokenAleatorio,
} from './tokens';

export const MAX_INTENTOS = 5;
export const BLOQUEO_TEMPORAL_MS = 15 * 60_000;
export const LONGITUD_MINIMA_CONTRASENA = 10;

export interface SesionEmitida {
  accessToken: string;
  refreshToken: string;
  expiraEnSegundos: number;
  usuarioId: string;
}

export const normalizarEmail = (e: string) => e.trim().toLowerCase();

export class ServicioAuth {
  constructor(private db: Db, private tokens: Tokens, private correo: Correo, private appUrl: string) {}

  private async emitirSesion(tx: Tx, usuarioId: string, familiaId: string, dispositivo?: string | null): Promise<SesionEmitida> {
    const refreshToken = tokenAleatorio();
    const sesionId = uuidv7();
    await tx.query(
      `INSERT INTO sesion (id, usuario_id, familia_id, hash_refresh, dispositivo, expira_en)
       VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 millisecond')`,
      [sesionId, usuarioId, familiaId, sha256(refreshToken), dispositivo ?? null, DURACION_REFRESH_MS],
    );
    return {
      accessToken: await this.tokens.firmarAcceso(usuarioId, sesionId),
      refreshToken,
      expiraEnSegundos: DURACION_ACCESO_S,
      usuarioId,
    };
  }

  async registrar(d: { email: string; nombre: string; contrasena: string; nombreCuenta?: string; crearCuenta?: boolean; dispositivo?: string }): Promise<SesionEmitida> {
    const email = normalizarEmail(d.email);
    const hashContrasena = await hash(d.contrasena);
    return enTransaccion(this.db, async (tx) => {
      const existe = await tx.query('SELECT 1 FROM usuario WHERE email = $1', [email]);
      if (existe.rowCount) throw conflicto('email_registrado', 'Ya existe un usuario con ese correo.');
      const usuarioId = uuidv7();
      await tx.query('INSERT INTO usuario (id, email, nombre, hash_contrasena) VALUES ($1, $2, $3, $4)', [usuarioId, email, d.nombre.trim(), hashContrasena]);
      await auditar(tx, { usuarioId, modulo: 'auth', accion: 'registrar', entidad: 'usuario', entidadId: usuarioId, nuevos: { email, nombre: d.nombre } });
      if (d.crearCuenta !== false) {
        // Un propietario individual puede operar sin empresa formal: se crea una "empresa" tipo persona.
        const cuentaId = uuidv7();
        const empresaId = uuidv7();
        await tx.query('INSERT INTO cuenta (id, nombre, titular_usuario_id) VALUES ($1, $2, $3)', [cuentaId, d.nombreCuenta?.trim() || d.nombre.trim(), usuarioId]);
        await tx.query(`INSERT INTO membresia_cuenta (cuenta_id, usuario_id, estado) VALUES ($1, $2, 'activo')`, [cuentaId, usuarioId]);
        await tx.query(`INSERT INTO empresa (id, cuenta_id, tipo, nombre) VALUES ($1, $2, 'persona', $3)`, [empresaId, cuentaId, d.nombre.trim()]);
        await auditar(tx, { cuentaId, usuarioId, modulo: 'organizacion', accion: 'crear_cuenta', entidad: 'cuenta', entidadId: cuentaId, nuevos: { cuentaId, empresaId } });
      }
      return this.emitirSesion(tx, usuarioId, uuidv7(), d.dispositivo);
    });
  }

  async iniciarSesion(d: { email: string; contrasena: string; dispositivo?: string }): Promise<SesionEmitida> {
    const email = normalizarEmail(d.email);
    const { rows } = await this.db.query<{ id: string; hash_contrasena: string; estado: string; intentos_fallidos: number; bloqueado_hasta: Date | null }>(
      'SELECT id, hash_contrasena, estado, intentos_fallidos, bloqueado_hasta FROM usuario WHERE email = $1', [email]);
    const u = rows[0];
    const credencialesInvalidas = new ErrorApp(401, 'credenciales_invalidas', 'Correo o contraseña incorrectos.');
    if (!u) {
      await hash(d.contrasena); // tiempo similar exista o no el usuario
      throw credencialesInvalidas;
    }
    if (u.bloqueado_hasta && u.bloqueado_hasta > new Date()) {
      throw new ErrorApp(429, 'bloqueo_temporal', 'Demasiados intentos fallidos. Intente de nuevo en unos minutos.');
    }
    const ok = await verify(u.hash_contrasena, d.contrasena);
    if (!ok) {
      await this.db.query(
        `UPDATE usuario SET intentos_fallidos = intentos_fallidos + 1,
           bloqueado_hasta = CASE WHEN intentos_fallidos + 1 >= $2 THEN now() + $3 * interval '1 millisecond' ELSE NULL END
         WHERE id = $1`, [u.id, MAX_INTENTOS, BLOQUEO_TEMPORAL_MS]);
      throw credencialesInvalidas;
    }
    if (u.estado !== 'activo') throw new ErrorApp(403, 'usuario_bloqueado', 'El usuario está bloqueado.');
    return enTransaccion(this.db, async (tx) => {
      await tx.query('UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1', [u.id]);
      await auditar(tx, { usuarioId: u.id, dispositivo: d.dispositivo, modulo: 'auth', accion: 'iniciar_sesion', entidad: 'usuario', entidadId: u.id });
      return this.emitirSesion(tx, u.id, uuidv7(), d.dispositivo);
    });
  }

  /** Rotación de refresh: cada token sirve una vez. Reutilizar uno ya usado revoca toda la familia (posible robo). */
  async renovar(refreshToken: string): Promise<SesionEmitida> {
    const resultado = await enTransaccion(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: string; usuario_id: string; familia_id: string; usado_en: Date | null; revocada_en: Date | null; expira_en: Date; dispositivo: string | null; estado: string }>(
        `SELECT s.id, s.usuario_id, s.familia_id, s.usado_en, s.revocada_en, s.expira_en, s.dispositivo, u.estado
           FROM sesion s JOIN usuario u ON u.id = s.usuario_id WHERE s.hash_refresh = $1 FOR UPDATE OF s`, [sha256(refreshToken)]);
      const s = rows[0];
      if (!s) return { error: 'refresh_invalido' as const };
      if (s.usado_en || s.revocada_en) {
        await tx.query('UPDATE sesion SET revocada_en = COALESCE(revocada_en, now()) WHERE familia_id = $1', [s.familia_id]);
        await auditar(tx, { usuarioId: s.usuario_id, modulo: 'auth', accion: 'refresh_reutilizado', entidad: 'sesion', entidadId: s.familia_id });
        return { error: 'refresh_reutilizado' as const };
      }
      if (s.expira_en <= new Date() || s.estado !== 'activo') return { error: 'refresh_invalido' as const };
      await tx.query('UPDATE sesion SET usado_en = now() WHERE id = $1', [s.id]);
      return { sesion: await this.emitirSesion(tx, s.usuario_id, s.familia_id, s.dispositivo) };
    });
    // La revocación por reutilización se confirma (commit) antes de responder con error.
    if ('error' in resultado) throw noAutenticado(resultado.error === 'refresh_reutilizado' ? 'Sesión revocada por seguridad. Inicie sesión de nuevo.' : 'Sesión inválida o vencida.');
    return resultado.sesion;
  }

  async cerrarSesion(sesionId: string, usuarioId: string): Promise<void> {
    await this.db.query(
      `UPDATE sesion SET revocada_en = now() WHERE familia_id = (SELECT familia_id FROM sesion WHERE id = $1 AND usuario_id = $2) AND revocada_en IS NULL`,
      [sesionId, usuarioId]);
  }

  /** Responde igual exista o no el correo (no revela usuarios). */
  async solicitarRecuperacion(emailEntrada: string): Promise<void> {
    const email = normalizarEmail(emailEntrada);
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM usuario WHERE email = $1', [email]);
    const u = rows[0];
    if (!u) return;
    const token = tokenAleatorio();
    await enTransaccion(this.db, async (tx) => {
      // Un solo enlace vigente por usuario: los anteriores quedan inutilizables.
      await tx.query('UPDATE token_recuperacion SET usado_en = now() WHERE usuario_id = $1 AND usado_en IS NULL', [u.id]);
      await tx.query(
        `INSERT INTO token_recuperacion (id, usuario_id, hash_token, expira_en) VALUES ($1, $2, $3, now() + $4 * interval '1 millisecond')`,
        [uuidv7(), u.id, sha256(token), DURACION_RECUPERACION_MS]);
      await auditar(tx, { usuarioId: u.id, modulo: 'auth', accion: 'solicitar_recuperacion', entidad: 'usuario', entidadId: u.id });
    });
    await this.correo.enviar({
      para: email,
      asunto: 'Recuperación de contraseña — Aplicación Ganadera',
      texto: `Use este enlace dentro de los próximos 30 minutos. Solo funciona una vez:\n${this.appUrl}/restablecer?token=${token}\nSi usted no lo solicitó, ignore este mensaje.`,
    });
  }

  async restablecer(token: string, nuevaContrasena: string): Promise<void> {
    const nuevoHash = await hash(nuevaContrasena);
    await enTransaccion(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: string; usuario_id: string }>(
        `SELECT id, usuario_id FROM token_recuperacion WHERE hash_token = $1 AND usado_en IS NULL AND expira_en > now() FOR UPDATE`, [sha256(token)]);
      const t = rows[0];
      if (!t) throw new ErrorApp(400, 'token_invalido', 'El enlace es inválido, ya fue usado o venció.');
      await tx.query('UPDATE token_recuperacion SET usado_en = now() WHERE id = $1', [t.id]);
      await tx.query('UPDATE usuario SET hash_contrasena = $2, intentos_fallidos = 0, bloqueado_hasta = NULL, actualizado_en = now() WHERE id = $1', [t.usuario_id, nuevoHash]);
      // Cierra todas las sesiones abiertas (los registros offline pendientes del dispositivo no se tocan).
      await tx.query('UPDATE sesion SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [t.usuario_id]);
      await auditar(tx, { usuarioId: t.usuario_id, modulo: 'auth', accion: 'restablecer_contrasena', entidad: 'usuario', entidadId: t.usuario_id });
    });
  }

  /** Verifica el token de acceso y que la sesión y el usuario sigan vigentes (revocación inmediata). */
  async autenticar(accessToken: string): Promise<{ usuarioId: string; sesionId: string }> {
    const v = await this.tokens.verificarAcceso(accessToken);
    if (!v) throw noAutenticado('Token inválido o vencido.');
    const { rows } = await this.db.query(
      `SELECT 1 FROM sesion s JOIN usuario u ON u.id = s.usuario_id
        WHERE s.id = $1 AND s.usuario_id = $2 AND s.revocada_en IS NULL AND u.estado = 'activo'`, [v.sesionId, v.usuarioId]);
    if (!rows.length) throw noAutenticado('La sesión fue cerrada.');
    return v;
  }
}
