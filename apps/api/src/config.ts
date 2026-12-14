import 'dotenv/config';
import { z } from 'zod';

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  DATABASE_APP_USER: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  APP_URL: z.string().url().default('http://localhost:8081'),
  CORS_ORIGINS: z.string().default('http://localhost:8081,http://localhost:19006'),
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
  return r.data;
}
