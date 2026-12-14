import { z } from 'zod';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { contextoFinca, exigir } from '../comun/acceso';

export async function rutasAuditoria(app: App, { db }: Contexto) {
  app.get('/fincas/:id/auditoria', {
    schema: {
      tags: ['auditoria'], params: z.object({ id: z.string().uuid() }),
      querystring: z.object({ limite: z.coerce.number().int().min(1).max(500).default(100), antesDe: z.string().datetime().optional() }),
      response: {
        200: z.array(z.object({
          id: z.string(), ocurridoEn: z.string(), usuarioId: z.string().nullable(), modulo: z.string(), accion: z.string(),
          entidad: z.string(), entidadId: z.string().nullable(), valoresAnteriores: z.unknown(), valoresNuevos: z.unknown(), motivo: z.string().nullable(),
        })),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'auditoria', 'leer');
    const { rows } = await db.query(
      `SELECT * FROM auditoria WHERE finca_id = $1 AND ($2::timestamptz IS NULL OR ocurrido_en < $2) ORDER BY ocurrido_en DESC LIMIT $3`,
      [ctx.fincaId, req.query.antesDe ?? null, req.query.limite]);
    return rows.map((r) => ({
      id: r.id, ocurridoEn: r.ocurrido_en.toISOString(), usuarioId: r.usuario_id, modulo: r.modulo, accion: r.accion,
      entidad: r.entidad, entidadId: r.entidad_id, valoresAnteriores: r.valores_anteriores, valoresNuevos: r.valores_nuevos, motivo: r.motivo,
    }));
  });
}
