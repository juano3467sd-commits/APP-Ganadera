import 'dotenv/config';
import { z } from 'zod';

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  DATABASE_APP_USER: z.string().optional(),
  // Con "si", la API aplica las migraciones pendientes al arrancar (planes gratuitos sin paso previo al despliegue). Requiere DATABASE_ADMIN_URL.
  MIGRAR_AL_ARRANCAR: z.enum(['si', 'no']).default('no'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  APP_URL: z.string().url().default('http://localhost:8081'),
  CORS_ORIGINS: z.string().default('http://localhost:8081,http://localhost:19006'),
  // Solo detrás de un proxy propio (Render, Nginx): con "si" se toma la IP real de X-Forwarded-For; sin proxy, esa cabecera se puede falsificar para saltar límites.
  CONFIAR_PROXY: z.enum(['si', 'no']).default('no'),
  // Solicitudes por minuto por persona (o por IP sin sesión) en toda la API; el ingreso tiene su propio límite más estricto.
  LIMITE_POR_MINUTO: z.coerce.number().int().min(60).default(1200),
  // Correo (D-118): con BREVO_API_KEY se envía por Brevo; sin ella, los correos solo se muestran en el registro del servidor.
  BREVO_API_KEY: z.string().min(10).optional(),
  CORREO_REMITENTE: z.string().email().optional(),
  CORREO_REMITENTE_NOMBRE: z.string().max(80).default('Aplicación Ganadera'),
});

export type Config = z.infer<typeof esquema>;

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = esquema.safeParse(env);
  if (!r.success) {
    throw new Error('Configuración inválida: ' + r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  if (r.data.NODE_ENV === 'production' && r.data.JWT_SECRET.includes('cambiar')) {
    throw new Error('JWT_SECRET de ejemplo no permitido en producción.');
  }
  if (r.data.BREVO_API_KEY && !r.data.CORREO_REMITENTE) {
    throw new Error('BREVO_API_KEY requiere CORREO_REMITENTE (el correo verificado en Brevo).');
  }
  if (r.data.MIGRAR_AL_ARRANCAR === 'si' && !r.data.DATABASE_ADMIN_URL) {
    throw new Error('MIGRAR_AL_ARRANCAR=si requiere DATABASE_ADMIN_URL.');
  }
  return r.data;
}
