import Fastify, {
  type FastifyBaseLogger, type FastifyInstance, type FastifyRequest, type RawReplyDefaultExpression,
  type RawRequestDefaultExpression, type RawServerDefault,
} from 'fastify';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Config } from './config';
import type { Db } from './db/pool';
import type { Correo } from './comun/correo';
import { ErrorApp, noAutenticado } from './comun/errores';
import { ServicioAuth } from './auth/servicio';
import { Tokens } from './auth/tokens';
import { rutasAuth } from './modulos/auth';
import { rutasOrganizacion } from './modulos/organizacion';
import { rutasPersonal } from './modulos/personal';
import { rutasAuditoria } from './modulos/auditoria';
import { rutasSync } from './modulos/sync';
import { rutasAnimales } from './modulos/animales';
import { rutasPotrerosLotes } from './modulos/potreros-lotes';
import { rutasMovimientos } from './modulos/movimientos';
import { rutasSanidad } from './modulos/sanidad';
import { rutasReproduccion } from './modulos/reproduccion';
import { rutasCeba } from './modulos/ceba';
import { rutasAlimentacion } from './modulos/alimentacion';
import { rutasImportacion } from './modulos/importacion';
import { rutasInventario } from './modulos/inventario';
import { rutasCostos } from './modulos/costos';
import { rutasCompras } from './modulos/compras';
import { rutasVentas } from './modulos/ventas';
import { rutasIngresos } from './modulos/ingresos';
import { rutasRentabilidad } from './modulos/rentabilidad';
import { rutasTablero } from './modulos/tablero';
import { rutasAlertas } from './modulos/alertas';
import { rutasInformes } from './modulos/informes';
import { rutasCalidad } from './modulos/calidad';

declare module 'fastify' {
  interface FastifyRequest {
    usuario?: { usuarioId: string; sesionId: string };
  }
}

export interface Dependencias {
  config: Config;
  db: Db;
  correo: Correo;
}

export type App = FastifyInstance<RawServerDefault, RawRequestDefaultExpression, RawReplyDefaultExpression, FastifyBaseLogger, ZodTypeProvider>;
export interface Contexto { db: Db; auth: ServicioAuth; correo: Correo; config: Config }

/** Obtiene el usuario autenticado o falla con 401. */
export function usuarioDe(req: FastifyRequest): { usuarioId: string; sesionId: string } {
  if (!req.usuario) throw noAutenticado();
  return req.usuario;
}

const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export async function construirApp(deps: Dependencias): Promise<App> {
  const app = Fastify({
    logger: deps.config.NODE_ENV === 'test' ? false : {
      level: 'info',
      // Logs técnicos sin datos sensibles (§3.1).
      redact: ['req.headers.authorization', 'req.body.contrasena', 'req.body.nuevaContrasena', 'req.body.refreshToken', 'req.body.token'],
    },
    trustProxy: deps.config.CONFIAR_PROXY === 'si',
    // Identificador por solicitud: viaja en la respuesta (x-request-id) y en los logs, para que soporte encuentre un error que reporta una persona.
    genReqId: () => randomUUID(),
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cors, { origin: deps.config.CORS_ORIGINS.split(',').map((s) => s.trim()), methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT'], credentials: false });
  // Límite general por persona (clave: el sujeto del token, sin verificarlo aquí; sin token, la IP). Frena abusos y scripts desbocados.
  await app.register(rateLimit, {
    global: true, max: deps.config.LIMITE_POR_MINUTO ?? 1200, timeWindow: '1 minute', allowList: () => deps.config.NODE_ENV === 'test',
    keyGenerator: (req) => {
      const h = req.headers.authorization;
      if (h?.startsWith('Bearer ')) { try { return `u:${JSON.parse(Buffer.from(h.slice(7).split('.')[1] ?? '', 'base64url').toString()).sub}`; } catch { /* token ilegible: por IP */ } }
      return `ip:${req.ip}`;
    },
  });
  // Cabeceras de seguridad: la API solo entrega JSON (y archivos de informes), nunca páginas para incrustar.
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    if (!req.url.startsWith('/docs')) reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    if (req.headers.authorization) reply.header('cache-control', 'no-store');
    if (deps.config.NODE_ENV === 'production') reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Aplicación Ganadera API', version: '1.0.0', description: 'API v1. Todos los permisos se validan en el servidor por finca.' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearer: [] }],
    },
    transform: jsonSchemaTransform,
  });
  // La documentación interactiva no se publica en producción (el contrato queda en docs/api/openapi.json).
  if (deps.config.NODE_ENV !== 'production') await app.register(swaggerUi, { routePrefix: '/docs' });

  const tokens = new Tokens(deps.config.JWT_SECRET);
  const auth = new ServicioAuth(deps.db, tokens, deps.correo, deps.config.APP_URL);
  const ctx: Contexto = { db: deps.db, auth, correo: deps.correo, config: deps.config };

  // Autenticación: si hay token se valida; las rutas protegidas usan usuarioDe(req).
  app.addHook('preHandler', async (req) => {
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) req.usuario = await auth.autenticar(h.slice(7));
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ErrorApp) {
      return reply.status(err.status).send({ error: err.codigo, mensaje: err.message, detalles: err.detalles });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(422).send({
        error: 'validacion', mensaje: 'Datos inválidos.',
        detalles: err.validation.map((v) => ({ campo: v.instancePath, mensaje: v.message })),
      });
    }
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr.code === '23505') return reply.status(409).send({ error: 'duplicado', mensaje: 'El registro ya existe.', detalles: { restriccion: pgErr.constraint } });
    if (pgErr.code === '23503') return reply.status(422).send({ error: 'referencia_invalida', mensaje: 'Referencia a un registro inexistente.' });
    if (pgErr.code === '23514') return reply.status(422).send({ error: 'regla_violada', mensaje: 'Los datos no cumplen las reglas.', detalles: { restriccion: pgErr.constraint } });
    if ((err as { statusCode?: number }).statusCode === 429) return reply.status(429).send({ error: 'demasiadas_solicitudes', mensaje: 'Demasiadas solicitudes. Espere un momento.' });
    if ((err as { statusCode?: number }).statusCode && (err as { statusCode: number }).statusCode < 500) {
      return reply.status((err as { statusCode: number }).statusCode).send({ error: 'solicitud_invalida', mensaje: (err as Error).message });
    }
    req.log.error({ err }, 'error no controlado');
    return reply.status(500).send({ error: 'interno', mensaje: 'Error interno. Intente de nuevo.', detalles: { referencia: req.id } });
  });

  // Monitoreo sin servicios externos (D-015): contadores en memoria y aviso en los logs de solicitudes lentas o fallidas.
  const monitor = { inicio: Date.now(), solicitudes: 0, errores5xx: 0, lentas: 0, ultimoError: null as null | { en: string; ruta: string; referencia: string } };
  app.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id); });
  app.addHook('onResponse', async (req, reply) => {
    monitor.solicitudes++;
    const ms = reply.elapsedTime;
    const ruta = req.routeOptions.url ?? 'desconocida';
    if (reply.statusCode >= 500) { monitor.errores5xx++; monitor.ultimoError = { en: new Date().toISOString(), ruta, referencia: String(req.id) }; }
    if (ms > 2000) { monitor.lentas++; req.log.warn({ ruta, ms: Math.round(ms), estado: reply.statusCode }, 'solicitud lenta'); }
  });

  app.get('/salud', { schema: { hide: true }, config: { rateLimit: false } }, async () => {
    await deps.db.query('SELECT 1');
    return { estado: 'ok' };
  });
  // Detalle para el monitoreo: base de datos, migraciones y contadores. No incluye datos de personas ni de fincas.
  app.get('/salud/detalle', { schema: { hide: true }, config: { rateLimit: false } }, async (_req, reply) => {
    const t = Date.now();
    let baseDatos: { estado: string; ms?: number; migracion?: string } = { estado: 'caida' };
    try {
      await deps.db.query('SELECT 1');
      baseDatos = { estado: 'ok', ms: Date.now() - t };
      // Última migración: el usuario de la aplicación puede no tener permiso de leerla; entonces se omite.
      try { baseDatos.migracion = (await deps.db.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1')).rows[0]?.version; } catch { /* sin permiso */ }
    } catch { /* se informa como caída */ }
    const mem = process.memoryUsage();
    reply.status(baseDatos.estado === 'ok' ? 200 : 503);
    return {
      estado: baseDatos.estado === 'ok' ? 'ok' : 'degradado', version: VERSION, entorno: deps.config.NODE_ENV,
      activoDesde: new Date(monitor.inicio).toISOString(), segundosActivo: Math.round((Date.now() - monitor.inicio) / 1000),
      baseDatos, memoriaMb: Math.round(mem.rss / 1048576),
      solicitudes: monitor.solicitudes, errores5xx: monitor.errores5xx, lentas: monitor.lentas, ultimoError: monitor.ultimoError,
    };
  });

  await app.register(async (plugin) => {
    const v1 = plugin.withTypeProvider<ZodTypeProvider>();
    await rutasAuth(v1, ctx);
    await rutasOrganizacion(v1, ctx);
    await rutasPersonal(v1, ctx);
    await rutasAuditoria(v1, ctx);
    await rutasSync(v1, ctx);
    await rutasAnimales(v1, ctx);
    await rutasPotrerosLotes(v1, ctx);
    await rutasMovimientos(v1, ctx);
    await rutasSanidad(v1, ctx);
    await rutasReproduccion(v1, ctx);
    await rutasCeba(v1, ctx);
    await rutasAlimentacion(v1, ctx);
    rutasImportacion(v1, ctx);
    rutasInventario(v1, ctx);
    rutasCostos(v1, ctx);
    rutasCompras(v1, ctx);
    rutasVentas(v1, ctx);
    rutasIngresos(v1, ctx);
    rutasRentabilidad(v1, ctx);
    rutasTablero(v1, ctx);
    rutasAlertas(v1, ctx);
    rutasInformes(v1, ctx);
    rutasCalidad(v1, ctx);
  }, { prefix: '/api/v1' });

  return app;
}
