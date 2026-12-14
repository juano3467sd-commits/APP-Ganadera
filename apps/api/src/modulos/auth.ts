import { z } from 'zod';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { LONGITUD_MINIMA_CONTRASENA } from '../auth/servicio';
import { permisosEfectivos, type ContextoPermisos, type Rol } from '@ganadera/domain';

const Sesion = z.object({ accessToken: z.string(), refreshToken: z.string(), expiraEnSegundos: z.number(), usuarioId: z.string() });
const contrasena = z.string().min(LONGITUD_MINIMA_CONTRASENA, `Mínimo ${LONGITUD_MINIMA_CONTRASENA} caracteres`).max(200);
const limiteAuth = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

export async function rutasAuth(app: App, { auth, db }: Contexto) {
  app.post('/auth/registro', {
    ...limiteAuth,
    schema: {
      tags: ['auth'], security: [],
      body: z.object({
        email: z.string().email().max(254), nombre: z.string().min(1).max(120), contrasena,
        nombreCuenta: z.string().max(120).optional(),
        crearCuenta: z.boolean().default(true).describe('false cuando la persona se registra para aceptar una invitación'),
        dispositivo: z.string().max(120).optional(),
      }),
      response: { 201: Sesion },
    },
  }, async (req, reply) => reply.status(201).send(await auth.registrar(req.body)));

  app.post('/auth/login', {
    ...limiteAuth,
    schema: {
      tags: ['auth'], security: [],
      body: z.object({ email: z.string().email(), contrasena: z.string().min(1).max(200), dispositivo: z.string().max(120).optional() }),
      response: { 200: Sesion },
    },
  }, async (req) => auth.iniciarSesion(req.body));

  app.post('/auth/refresh', {
    ...limiteAuth,
    schema: { tags: ['auth'], security: [], body: z.object({ refreshToken: z.string().min(10) }), response: { 200: Sesion } },
  }, async (req) => auth.renovar(req.body.refreshToken));

  app.post('/auth/logout', { schema: { tags: ['auth'], response: { 204: z.null() } } }, async (req, reply) => {
    const u = usuarioDe(req);
    await auth.cerrarSesion(u.sesionId, u.usuarioId);
    return reply.status(204).send(null);
  });

  app.post('/auth/recuperar', {
    ...limiteAuth,
    schema: { tags: ['auth'], security: [], body: z.object({ email: z.string().email() }), response: { 202: z.object({ mensaje: z.string() }) } },
  }, async (req, reply) => {
    await auth.solicitarRecuperacion(req.body.email);
    return reply.status(202).send({ mensaje: 'Si el correo está registrado, recibirá un enlace de recuperación.' });
  });

  app.post('/auth/restablecer', {
    ...limiteAuth,
    schema: { tags: ['auth'], security: [], body: z.object({ token: z.string().min(10), nuevaContrasena: contrasena }), response: { 204: z.null() } },
  }, async (req, reply) => {
    await auth.restablecer(req.body.token, req.body.nuevaContrasena);
    return reply.status(204).send(null);
  });

  /** Perfil, cuentas y fincas autorizadas con permisos efectivos (para que la interfaz oculte lo no permitido). */
  app.get('/me', {
    schema: {
      tags: ['auth'],
      response: {
        200: z.object({
          usuario: z.object({ id: z.string(), email: z.string(), nombre: z.string() }),
          cuentas: z.array(z.object({ id: z.string(), nombre: z.string(), esTitular: z.boolean(), estadoSuscripcion: z.string() })),
          fincas: z.array(z.object({
            id: z.string(), cuentaId: z.string(), empresaId: z.string(), nombre: z.string(), codigo: z.string(),
            archivada: z.boolean(), roles: z.array(z.string()), permisos: z.array(z.string()),
          })),
        }),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const u = (await db.query<{ id: string; email: string; nombre: string }>('SELECT id, email, nombre FROM usuario WHERE id = $1', [usuarioId])).rows[0]!;
    const cuentas = await db.query<{ id: string; nombre: string; es_titular: boolean; estado_suscripcion: string }>(
      `SELECT c.id, c.nombre, c.titular_usuario_id = $1 AS es_titular, c.estado_suscripcion
         FROM cuenta c JOIN membresia_cuenta m ON m.cuenta_id = c.id AND m.usuario_id = $1 AND m.estado = 'activo' ORDER BY c.creado_en`, [usuarioId]);
    const fincas = await db.query<{ id: string; cuenta_id: string; empresa_id: string; nombre: string; codigo: string; archivado_en: Date | null; roles: Rol[] }>(
      `SELECT f.id, f.cuenta_id, f.empresa_id, f.nombre, f.codigo, f.archivado_en, array_agg(DISTINCT a.rol) AS roles
         FROM asignacion_rol a JOIN finca f ON f.id = a.finca_id
         JOIN membresia_cuenta m ON m.cuenta_id = f.cuenta_id AND m.usuario_id = a.usuario_id AND m.estado = 'activo'
        WHERE a.usuario_id = $1 AND a.revocado_en IS NULL
        GROUP BY f.id ORDER BY f.nombre`, [usuarioId]);
    return {
      usuario: u,
      cuentas: cuentas.rows.map((c) => ({ id: c.id, nombre: c.nombre, esTitular: c.es_titular, estadoSuscripcion: c.estado_suscripcion })),
      fincas: fincas.rows
        .map((f) => {
          const ctx: ContextoPermisos = { roles: f.roles, estadoMembresia: 'activo' };
          return {
            id: f.id, cuentaId: f.cuenta_id, empresaId: f.empresa_id, nombre: f.nombre, codigo: f.codigo,
            archivada: !!f.archivado_en, roles: f.roles, permisos: [...permisosEfectivos(ctx)].sort(),
          };
        })
        .filter((f) => f.permisos.length > 0),
    };
  });
}
