import { z } from 'zod';
import { ROLES, uuidv7, usoActual, type Rol } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { ErrorApp, conflicto, noEncontrado, prohibido } from '../comun/errores';
import {
  contextoCuenta, contextoFinca, exigir, exigirCupo, exigirDirectivoCuenta, exigirEscritura, exigirPropietarioCuenta,
  limitesCuenta, personasDeCuenta, rolesAsignables,
} from '../comun/acceso';
import { DURACION_INVITACION_MS, sha256, tokenAleatorio } from '../auth/tokens';
import { correoInvitacion, correoInvitacionAceptada } from '../comun/plantillas';

const uuid = z.string().uuid();
const RolZ = z.enum(ROLES);

export async function rutasPersonal(app: App, { db, correo, config }: Contexto) {
  app.get('/fincas/:id/personal', {
    schema: {
      tags: ['personal'], params: z.object({ id: uuid }),
      response: {
        200: z.object({
          miembros: z.array(z.object({
            usuarioId: z.string(), nombre: z.string(), email: z.string(), estado: z.string(),
            asignaciones: z.array(z.object({ id: z.string(), rol: z.string(), asignadoEn: z.string() })),
          })),
          invitacionesPendientes: z.array(z.object({ id: z.string(), email: z.string(), roles: z.array(z.string()), expiraEn: z.string() })),
        }),
      },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'personal', 'leer');
    const { rows } = await db.query<{ usuario_id: string; nombre: string; email: string; estado: string; id: string; rol: string; asignado_en: Date }>(
      `SELECT a.usuario_id, u.nombre, u.email, m.estado, a.id, a.rol, a.asignado_en
         FROM asignacion_rol a JOIN usuario u ON u.id = a.usuario_id
         JOIN membresia_cuenta m ON m.cuenta_id = a.cuenta_id AND m.usuario_id = a.usuario_id
        WHERE a.finca_id = $1 AND a.revocado_en IS NULL ORDER BY u.nombre, a.rol`, [ctx.fincaId]);
    const miembros = new Map<string, { usuarioId: string; nombre: string; email: string; estado: string; asignaciones: { id: string; rol: string; asignadoEn: string }[] }>();
    for (const r of rows) {
      const m = miembros.get(r.usuario_id) ?? { usuarioId: r.usuario_id, nombre: r.nombre, email: r.email, estado: r.estado, asignaciones: [] };
      m.asignaciones.push({ id: r.id, rol: r.rol, asignadoEn: r.asignado_en.toISOString() });
      miembros.set(r.usuario_id, m);
    }
    const inv = await db.query<{ id: string; email: string; roles: string[]; expira_en: Date }>(
      `SELECT i.id, i.email, array_agg(ir.rol) AS roles, i.expira_en FROM invitacion i JOIN invitacion_rol ir ON ir.invitacion_id = i.id
        WHERE ir.finca_id = $1 AND i.aceptada_en IS NULL AND i.revocada_en IS NULL AND i.expira_en > now() GROUP BY i.id`, [ctx.fincaId]);
    return {
      miembros: [...miembros.values()],
      invitacionesPendientes: inv.rows.map((i) => ({ id: i.id, email: i.email, roles: i.roles, expiraEn: i.expira_en.toISOString() })),
    };
  });

  app.get('/cuentas/:cuentaId/cupos', {
    schema: {
      tags: ['personal'], params: z.object({ cuentaId: uuid }),
      response: { 200: z.object({ usoTotal: z.number(), maximoTotal: z.number().nullable(), porRol: z.record(z.string(), z.object({ uso: z.number(), maximo: z.number().nullable() })) }) },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    exigirDirectivoCuenta(c, false);
    const limites = await limitesCuenta(db, c.cuentaId);
    const uso = usoActual(await personasDeCuenta(db, c.cuentaId));
    const porRol: Record<string, { uso: number; maximo: number | null }> = {};
    for (const r of ROLES) porRol[r] = { uso: uso.usoPorRol[r] ?? 0, maximo: limites.porRol[r] ?? null };
    return { usoTotal: uso.usoTotal, maximoTotal: Number.isFinite(limites.personasTotal) ? limites.personasTotal : null, porRol };
  });

  // ---------- Invitaciones ----------
  app.post('/cuentas/:cuentaId/invitaciones', {
    schema: {
      tags: ['personal'], params: z.object({ cuentaId: uuid }),
      body: z.object({ email: z.string().email(), asignaciones: z.array(z.object({ fincaId: uuid, rol: RolZ })).min(1).max(50) }),
      response: { 201: z.object({ id: z.string(), email: z.string(), expiraEn: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const email = req.body.email.trim().toLowerCase();
    const token = tokenAleatorio();
    const r = await enTransaccion(db, async (tx) => {
      const c = await contextoCuenta(tx, usuarioId, req.params.cuentaId);
      for (const a of req.body.asignaciones) {
        const ctx = await contextoFinca(tx, usuarioId, a.fincaId);
        if (ctx.cuentaId !== c.cuentaId) throw noEncontrado('Finca no encontrada.');
        exigirEscritura(ctx, 'personal');
        if (!rolesAsignables(ctx.roles, ctx.esTitular).has(a.rol)) throw prohibido(`No puede asignar el rol ${a.rol}.`);
      }
      const miembro = await tx.query(
        `SELECT m.estado FROM membresia_cuenta m JOIN usuario u ON u.id = m.usuario_id WHERE m.cuenta_id = $1 AND u.email = $2`, [c.cuentaId, email]);
      if (miembro.rowCount && miembro.rows[0].estado !== 'revocado') {
        throw conflicto('ya_es_miembro', 'La persona ya pertenece a la cuenta: asígnele el rol directamente.');
      }
      const pendiente = await tx.query(
        `SELECT 1 FROM invitacion WHERE cuenta_id = $1 AND email = $2 AND aceptada_en IS NULL AND revocada_en IS NULL`, [c.cuentaId, email]);
      if (pendiente.rowCount) throw conflicto('invitacion_pendiente', 'Ya existe una invitación pendiente para ese correo.');
      // Las invitaciones pendientes reservan cupo (§5.2).
      await exigirCupo(tx, c.cuentaId, `inv:${email}`, [...new Set(req.body.asignaciones.map((a) => a.rol))]);
      const id = uuidv7();
      const { rows } = await tx.query<{ expira_en: Date }>(
        `INSERT INTO invitacion (id, cuenta_id, email, hash_token, invitado_por, expira_en)
         VALUES ($1,$2,$3,$4,$5, now() + $6 * interval '1 millisecond') RETURNING expira_en`,
        [id, c.cuentaId, email, sha256(token), usuarioId, DURACION_INVITACION_MS]);
      for (const a of req.body.asignaciones) {
        await tx.query('INSERT INTO invitacion_rol (invitacion_id, cuenta_id, finca_id, rol) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, c.cuentaId, a.fincaId, a.rol]);
      }
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'personal', accion: 'invitar', entidad: 'invitacion', entidadId: id, nuevos: { email, asignaciones: req.body.asignaciones } });
      return { id, email, expiraEn: rows[0]!.expira_en.toISOString() };
    });
    const datos = (await db.query<{ invitador: string; cuenta: string }>(
      'SELECT u.nombre AS invitador, c.nombre AS cuenta FROM usuario u, cuenta c WHERE u.id = $1 AND c.id = $2', [usuarioId, req.params.cuentaId])).rows[0]!;
    const fincas = (await db.query<{ nombre: string; rol: string }>(
      `SELECT f.nombre, ir.rol FROM invitacion_rol ir JOIN finca f ON f.id = ir.finca_id WHERE ir.invitacion_id = $1 ORDER BY f.nombre`, [r.id])).rows;
    await correo.enviar({
      para: email,
      ...correoInvitacion({ ...datos, fincas, enlace: `${config.APP_URL}/invitacion?token=${token}`, expiraEn: new Date(r.expiraEn) }),
    });
    return reply.status(201).send(r);
  });

  /** Datos de una invitación para la pantalla de bienvenida (sin sesión: basta el enlace del correo). */
  app.post('/invitaciones/consultar', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      tags: ['personal'], security: [], body: z.object({ token: z.string().min(10).max(200) }),
      response: { 200: z.object({ email: z.string(), cuenta: z.string(), invitador: z.string(), fincas: z.array(z.object({ nombre: z.string(), rol: z.string() })), expiraEn: z.string(), usuarioExiste: z.boolean() }) },
    },
  }, async (req) => {
    const inv = (await db.query<{ id: string; email: string; cuenta: string; invitador: string; expira_en: Date }>(
      `SELECT i.id, i.email, c.nombre AS cuenta, u.nombre AS invitador, i.expira_en FROM invitacion i
         JOIN cuenta c ON c.id = i.cuenta_id JOIN usuario u ON u.id = i.invitado_por
        WHERE i.hash_token = $1 AND i.aceptada_en IS NULL AND i.revocada_en IS NULL AND i.expira_en > now()`, [sha256(req.body.token)])).rows[0];
    if (!inv) throw new ErrorApp(400, 'invitacion_invalida', 'La invitación es inválida, ya fue usada, se revocó o venció.');
    const fincas = (await db.query<{ nombre: string; rol: string }>(
      'SELECT f.nombre, ir.rol FROM invitacion_rol ir JOIN finca f ON f.id = ir.finca_id WHERE ir.invitacion_id = $1 ORDER BY f.nombre', [inv.id])).rows;
    const existe = (await db.query('SELECT 1 FROM usuario WHERE email = $1', [inv.email])).rowCount! > 0;
    return { email: inv.email, cuenta: inv.cuenta, invitador: inv.invitador, fincas, expiraEn: inv.expira_en.toISOString(), usuarioExiste: existe };
  });

  app.post('/invitaciones/aceptar', {
    schema: { tags: ['personal'], body: z.object({ token: z.string().min(10) }), response: { 200: z.object({ cuentaId: z.string(), fincas: z.array(z.string()) }) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; cuenta_id: string; email: string; invitado_por: string }>(
        `SELECT id, cuenta_id, email, invitado_por FROM invitacion
          WHERE hash_token = $1 AND aceptada_en IS NULL AND revocada_en IS NULL AND expira_en > now() FOR UPDATE`, [sha256(req.body.token)]);
      const inv = rows[0];
      if (!inv) throw new ErrorApp(400, 'invitacion_invalida', 'La invitación es inválida, ya fue usada, se revocó o venció.');
      const u = (await tx.query<{ email: string }>('SELECT email FROM usuario WHERE id = $1', [usuarioId])).rows[0]!;
      if (u.email !== inv.email) throw prohibido('La invitación corresponde a otro correo.');
      await tx.query(
        `INSERT INTO membresia_cuenta (cuenta_id, usuario_id, estado, invitado_por) VALUES ($1, $2, 'activo', $3)
         ON CONFLICT (cuenta_id, usuario_id) DO UPDATE SET estado = 'activo', actualizado_en = now()`, [inv.cuenta_id, usuarioId, inv.invitado_por]);
      const roles = await tx.query<{ finca_id: string; rol: Rol }>('SELECT finca_id, rol FROM invitacion_rol WHERE invitacion_id = $1', [inv.id]);
      for (const r of roles.rows) {
        await tx.query(
          `INSERT INTO asignacion_rol (id, cuenta_id, usuario_id, finca_id, rol, asignado_por) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
          [uuidv7(), inv.cuenta_id, usuarioId, r.finca_id, r.rol, inv.invitado_por]);
      }
      await tx.query('UPDATE invitacion SET aceptada_en = now() WHERE id = $1', [inv.id]);
      await auditar(tx, { cuentaId: inv.cuenta_id, usuarioId, modulo: 'personal', accion: 'aceptar_invitacion', entidad: 'invitacion', entidadId: inv.id, nuevos: roles.rows });
      return { cuentaId: inv.cuenta_id, fincas: [...new Set(roles.rows.map((r) => r.finca_id))], invitadoPor: inv.invitado_por };
    });
    // Aviso a quien invitó: la persona ya es usuario activo.
    const n = (await db.query<{ invitador: string; email_invitador: string; invitado: string; email: string; cuenta: string }>(
      `SELECT ui.nombre AS invitador, ui.email AS email_invitador, u.nombre AS invitado, u.email, c.nombre AS cuenta
         FROM usuario ui, usuario u, cuenta c WHERE ui.id = $1 AND u.id = $2 AND c.id = $3`, [r.invitadoPor, usuarioId, r.cuentaId])).rows[0];
    if (n) {
      await correo.enviar({
        para: n.email_invitador,
        ...correoInvitacionAceptada({ ...n, enlace: `${config.APP_URL}/fincas/${r.fincas[0]}/personal` }),
      });
    }
    return { cuentaId: r.cuentaId, fincas: r.fincas };
  });

  app.post('/invitaciones/:id/revocar', {
    schema: { tags: ['personal'], params: z.object({ id: uuid }), response: { 204: z.null() } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const inv = (await tx.query<{ cuenta_id: string }>('SELECT cuenta_id FROM invitacion WHERE id = $1 AND aceptada_en IS NULL AND revocada_en IS NULL FOR UPDATE', [req.params.id])).rows[0];
      if (!inv) throw noEncontrado();
      const fincas = await tx.query<{ finca_id: string }>('SELECT DISTINCT finca_id FROM invitacion_rol WHERE invitacion_id = $1', [req.params.id]);
      for (const f of fincas.rows) exigir(await contextoFinca(tx, usuarioId, f.finca_id), 'personal', 'editar');
      await tx.query('UPDATE invitacion SET revocada_en = now() WHERE id = $1', [req.params.id]);
      await auditar(tx, { cuentaId: inv.cuenta_id, usuarioId, modulo: 'personal', accion: 'revocar_invitacion', entidad: 'invitacion', entidadId: req.params.id });
    });
    return reply.status(204).send(null);
  });

  // ---------- Roles ----------
  app.post('/fincas/:id/roles', {
    schema: {
      tags: ['personal'], params: z.object({ id: uuid }),
      body: z.object({ usuarioId: uuid, rol: RolZ }),
      response: { 201: z.object({ id: z.string(), usuarioId: z.string(), rol: z.string() }) },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id);
      exigirEscritura(ctx, 'personal');
      if (!rolesAsignables(ctx.roles, ctx.esTitular).has(req.body.rol)) throw prohibido(`No puede asignar el rol ${req.body.rol}.`);
      const m = await tx.query<{ estado: string }>('SELECT estado FROM membresia_cuenta WHERE cuenta_id = $1 AND usuario_id = $2', [ctx.cuentaId, req.body.usuarioId]);
      if (!m.rowCount || m.rows[0]!.estado === 'revocado') throw noEncontrado('La persona no pertenece a la cuenta. Envíe una invitación.');
      const ya = await tx.query('SELECT 1 FROM asignacion_rol WHERE usuario_id = $1 AND finca_id = $2 AND rol = $3 AND revocado_en IS NULL', [req.body.usuarioId, ctx.fincaId, req.body.rol]);
      if (ya.rowCount) throw conflicto('rol_ya_asignado', 'La persona ya tiene ese rol en la finca.');
      await exigirCupo(tx, ctx.cuentaId, req.body.usuarioId, [req.body.rol]);
      const id = uuidv7();
      await tx.query('INSERT INTO asignacion_rol (id, cuenta_id, usuario_id, finca_id, rol, asignado_por) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, ctx.cuentaId, req.body.usuarioId, ctx.fincaId, req.body.rol, usuarioId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'personal', accion: 'asignar_rol', entidad: 'asignacion_rol', entidadId: id, nuevos: { usuarioId: req.body.usuarioId, rol: req.body.rol } });
      return { id, usuarioId: req.body.usuarioId, rol: req.body.rol };
    });
    return reply.status(201).send(r);
  });

  app.post('/asignaciones/:id/revocar', {
    schema: { tags: ['personal'], params: z.object({ id: uuid }), body: z.object({ motivo: z.string().max(500).optional() }).default({}), response: { 204: z.null() } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    await enTransaccion(db, async (tx) => {
      const a = (await tx.query<{ finca_id: string; usuario_id: string; rol: Rol; cuenta_id: string }>(
        'SELECT finca_id, usuario_id, rol, cuenta_id FROM asignacion_rol WHERE id = $1 AND revocado_en IS NULL FOR UPDATE', [req.params.id])).rows[0];
      if (!a) throw noEncontrado();
      const ctx = await contextoFinca(tx, usuarioId, a.finca_id);
      exigirEscritura(ctx, 'personal');
      if (!rolesAsignables(ctx.roles, ctx.esTitular).has(a.rol)) throw prohibido(`No puede revocar el rol ${a.rol}.`);
      const titular = (await tx.query<{ t: string }>('SELECT titular_usuario_id AS t FROM cuenta WHERE id = $1', [a.cuenta_id])).rows[0]!.t;
      if (a.usuario_id === titular && a.rol === 'propietario') throw conflicto('titular_protegido', 'No se puede revocar la propiedad del titular principal.');
      await tx.query('UPDATE asignacion_rol SET revocado_en = now(), revocado_por = $2 WHERE id = $1', [req.params.id, usuarioId]);
      await auditar(tx, { cuentaId: a.cuenta_id, fincaId: a.finca_id, usuarioId, modulo: 'personal', accion: 'revocar_rol', entidad: 'asignacion_rol', entidadId: req.params.id, anteriores: a, motivo: req.body?.motivo });
    });
    return reply.status(204).send(null);
  });

  // ---------- Estado de la persona en la cuenta ----------
  const transiciones = { bloquear: 'bloqueado', desbloquear: 'activo', revocar: 'revocado' } as const;
  for (const [accion, nuevoEstado] of Object.entries(transiciones)) {
    app.post(`/cuentas/:cuentaId/miembros/:usuarioId/${accion}`, {
      schema: {
        tags: ['personal'], params: z.object({ cuentaId: uuid, usuarioId: uuid }),
        body: z.object({ motivo: z.string().max(500).optional() }).default({}), response: { 204: z.null() },
      },
    }, async (req, reply) => {
      const actor = usuarioDe(req).usuarioId;
      await enTransaccion(db, async (tx) => {
        const c = await contextoCuenta(tx, actor, req.params.cuentaId);
        exigirPropietarioCuenta(c);
        const titular = (await tx.query<{ t: string }>('SELECT titular_usuario_id AS t FROM cuenta WHERE id = $1', [c.cuentaId])).rows[0]!.t;
        if (req.params.usuarioId === titular) throw conflicto('titular_protegido', 'No se puede cambiar el estado del titular principal.');
        if (req.params.usuarioId === actor) throw conflicto('accion_sobre_si_mismo', 'No puede cambiar su propio estado.');
        const m = (await tx.query<{ estado: string }>('SELECT estado FROM membresia_cuenta WHERE cuenta_id = $1 AND usuario_id = $2 FOR UPDATE', [c.cuentaId, req.params.usuarioId])).rows[0];
        if (!m || m.estado === 'revocado') throw noEncontrado('La persona no pertenece a la cuenta.');
        if (accion === 'desbloquear' && m.estado !== 'bloqueado') throw conflicto('estado_invalido', 'La persona no está bloqueada.');
        await tx.query('UPDATE membresia_cuenta SET estado = $3, actualizado_en = now() WHERE cuenta_id = $1 AND usuario_id = $2', [c.cuentaId, req.params.usuarioId, nuevoEstado]);
        if (nuevoEstado === 'revocado') {
          // Revocar libera el cupo y conserva la historia (las asignaciones quedan con fecha de revocación).
          await tx.query('UPDATE asignacion_rol SET revocado_en = now(), revocado_por = $3 WHERE cuenta_id = $1 AND usuario_id = $2 AND revocado_en IS NULL', [c.cuentaId, req.params.usuarioId, actor]);
        }
        await auditar(tx, { cuentaId: c.cuentaId, usuarioId: actor, modulo: 'personal', accion: `${accion}_miembro`, entidad: 'membresia_cuenta', entidadId: req.params.usuarioId, anteriores: { estado: m.estado }, nuevos: { estado: nuevoEstado }, motivo: req.body?.motivo });
      });
      return reply.status(204).send(null);
    });
  }
}
