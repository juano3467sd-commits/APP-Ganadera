import { z } from 'zod';
import { uuidv7, type Rol } from '@ganadera/domain';
import type { App, Contexto } from '../app';
import { usuarioDe } from '../app';
import { enTransaccion } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, noEncontrado } from '../comun/errores';
import { contextoCuenta, contextoFinca, exigir, exigirCupo, exigirDirectivoCuenta, exigirEscritura, esDirectivoCuenta } from '../comun/acceso';

const uuid = z.string().uuid();
const texto = (max: number) => z.string().trim().max(max);

const EmpresaSalida = z.object({
  id: z.string(), cuentaId: z.string(), tipo: z.enum(['persona', 'empresa']), nombre: z.string(),
  razonSocial: z.string().nullable(), nit: z.string().nullable(), perfil: z.record(z.string(), z.unknown()),
  archivada: z.boolean(), version: z.number(),
});
const EmpresaEntrada = z.object({
  tipo: z.enum(['persona', 'empresa']).default('empresa'),
  nombre: texto(160).min(1),
  razonSocial: texto(200).nullish(),
  nit: texto(30).nullish().describe('Opcional'),
  perfil: z.record(z.string(), z.unknown()).default({}).describe('Nombre comercial, dirección, teléfono, correo, representante, logo, otros'),
});

const FincaCampos = {
  nombre: texto(160).min(1),
  codigo: texto(40).min(1),
  direccion: texto(240).nullish(),
  municipio: texto(120).nullish(),
  departamento: texto(120).nullish(),
  pais: z.string().regex(/^[A-Z]{2}$/).default('CO'),
  areaHa: z.number().nonnegative().max(10_000_000).nullish(),
  tipoPropiedad: z.enum(['propia', 'arrendada', 'otra']).default('propia'),
  latitud: z.number().min(-90).max(90).nullish(),
  longitud: z.number().min(-180).max(180).nullish(),
  zonaHoraria: z.string().max(64).default('America/Bogota'),
  telefono: texto(40).nullish(),
  observaciones: texto(4000).nullish(),
};
const FincaSalida = z.object({
  id: z.string(), cuentaId: z.string(), empresaId: z.string(), nombre: z.string(), codigo: z.string(),
  direccion: z.string().nullable(), municipio: z.string().nullable(), departamento: z.string().nullable(), pais: z.string(),
  areaHa: z.number().nullable(), tipoPropiedad: z.string(), latitud: z.number().nullable(), longitud: z.number().nullable(),
  zonaHoraria: z.string(), telefono: z.string().nullable(), observaciones: z.string().nullable(),
  archivada: z.boolean(), version: z.number(),
});

type FilaFinca = Record<string, unknown> & { id: string; archivado_en: Date | null };
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
function finca(r: FilaFinca) {
  return {
    id: r.id, cuentaId: r.cuenta_id as string, empresaId: r.empresa_id as string, nombre: r.nombre as string, codigo: r.codigo as string,
    direccion: r.direccion as string | null, municipio: r.municipio as string | null, departamento: r.departamento as string | null,
    pais: r.pais as string, areaHa: num(r.area_ha), tipoPropiedad: r.tipo_propiedad as string, latitud: num(r.latitud), longitud: num(r.longitud),
    zonaHoraria: r.zona_horaria as string, telefono: r.telefono as string | null, observaciones: r.observaciones as string | null,
    archivada: !!r.archivado_en, version: r.version as number,
  };
}
function empresa(r: Record<string, unknown>) {
  return {
    id: r.id as string, cuentaId: r.cuenta_id as string, tipo: r.tipo as 'persona' | 'empresa', nombre: r.nombre as string,
    razonSocial: r.razon_social as string | null, nit: r.nit as string | null, perfil: r.perfil as Record<string, unknown>,
    archivada: !!r.archivado_en, version: r.version as number,
  };
}
const COLUMNAS_FINCA: Record<string, string> = {
  nombre: 'nombre', codigo: 'codigo', direccion: 'direccion', municipio: 'municipio', departamento: 'departamento', pais: 'pais',
  areaHa: 'area_ha', tipoPropiedad: 'tipo_propiedad', latitud: 'latitud', longitud: 'longitud', zonaHoraria: 'zona_horaria',
  telefono: 'telefono', observaciones: 'observaciones',
};

export async function rutasOrganizacion(app: App, { db }: Contexto) {
  // ---------- Empresas ----------
  app.get('/cuentas/:cuentaId/empresas', {
    schema: { tags: ['organizacion'], params: z.object({ cuentaId: uuid }), response: { 200: z.array(EmpresaSalida) } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    // Directivos ven todas; los demás solo las empresas de las fincas donde tienen roles.
    const { rows } = esDirectivoCuenta(c)
      ? await db.query('SELECT * FROM empresa WHERE cuenta_id = $1 ORDER BY creado_en', [c.cuentaId])
      : await db.query(
        `SELECT DISTINCT e.* FROM empresa e JOIN finca f ON f.empresa_id = e.id
           JOIN asignacion_rol a ON a.finca_id = f.id AND a.usuario_id = $2 AND a.revocado_en IS NULL
          WHERE e.cuenta_id = $1`, [c.cuentaId, usuarioId]);
    return rows.map(empresa);
  });

  app.post('/cuentas/:cuentaId/empresas', {
    schema: { tags: ['organizacion'], params: z.object({ cuentaId: uuid }), body: EmpresaEntrada.extend({ id: uuid.optional() }), response: { 201: EmpresaSalida } },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const c = await contextoCuenta(db, usuarioId, req.params.cuentaId);
    exigirDirectivoCuenta(c);
    const b = req.body;
    const r = await enTransaccion(db, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO empresa (id, cuenta_id, tipo, nombre, razon_social, nit, perfil) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [b.id ?? uuidv7(), c.cuentaId, b.tipo, b.nombre, b.razonSocial ?? null, b.nit ?? null, JSON.stringify(b.perfil)]);
      await auditar(tx, { cuentaId: c.cuentaId, usuarioId, modulo: 'organizacion', accion: 'crear_empresa', entidad: 'empresa', entidadId: rows[0].id, nuevos: rows[0] });
      return rows[0];
    });
    return reply.status(201).send(empresa(r));
  });

  app.patch('/empresas/:id', {
    schema: { tags: ['organizacion'], params: z.object({ id: uuid }), body: EmpresaEntrada.partial().extend({ version: z.number().int() }), response: { 200: EmpresaSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const { rows } = await tx.query('SELECT * FROM empresa WHERE id = $1 FOR UPDATE', [req.params.id]);
      const actual = rows[0];
      if (!actual) throw noEncontrado();
      const c = await contextoCuenta(tx, usuarioId, actual.cuenta_id).catch(() => { throw noEncontrado(); });
      exigirDirectivoCuenta(c);
      if (actual.archivado_en) throw conflicto('empresa_archivada', 'La empresa está archivada.');
      if (actual.version !== req.body.version) throw conflicto('conflicto_version', 'Otra persona modificó la empresa. Revise los datos actuales.', { actual: empresa(actual) });
      const b = req.body;
      const { rows: nuevos } = await tx.query(
        `UPDATE empresa SET tipo = COALESCE($2, tipo), nombre = COALESCE($3, nombre),
           razon_social = CASE WHEN $4::boolean THEN $5 ELSE razon_social END,
           nit = CASE WHEN $6::boolean THEN $7 ELSE nit END,
           perfil = COALESCE($8::jsonb, perfil), version = version + 1, actualizado_en = now()
         WHERE id = $1 RETURNING *`,
        [actual.id, b.tipo ?? null, b.nombre ?? null, b.razonSocial !== undefined, b.razonSocial ?? null, b.nit !== undefined, b.nit ?? null,
          b.perfil ? JSON.stringify(b.perfil) : null]);
      await auditar(tx, { cuentaId: actual.cuenta_id, usuarioId, modulo: 'organizacion', accion: 'editar_empresa', entidad: 'empresa', entidadId: actual.id, anteriores: actual, nuevos: nuevos[0] });
      return nuevos[0];
    });
    return empresa(r);
  });

  // ---------- Fincas ----------
  app.post('/cuentas/:cuentaId/fincas', {
    schema: {
      tags: ['organizacion'], params: z.object({ cuentaId: uuid }),
      body: z.object({ id: uuid.optional(), empresaId: uuid, ...FincaCampos }), response: { 201: FincaSalida },
    },
  }, async (req, reply) => {
    const { usuarioId } = usuarioDe(req);
    const b = req.body;
    const r = await enTransaccion(db, async (tx) => {
      const c = await contextoCuenta(tx, usuarioId, req.params.cuentaId);
      exigirDirectivoCuenta(c);
      const e = await tx.query('SELECT archivado_en FROM empresa WHERE id = $1 AND cuenta_id = $2', [b.empresaId, c.cuentaId]);
      if (!e.rowCount) throw noEncontrado('Empresa no encontrada.');
      if (e.rows[0].archivado_en) throw conflicto('empresa_archivada', 'La empresa está archivada.');
      const dup = await tx.query('SELECT 1 FROM finca WHERE cuenta_id = $1 AND codigo = $2', [c.cuentaId, b.codigo]);
      if (dup.rowCount) throw conflicto('codigo_duplicado', 'Ya existe una finca con ese código en la cuenta.');
      const id = b.id ?? uuidv7();
      const { rows } = await tx.query(
        `INSERT INTO finca (id, cuenta_id, empresa_id, nombre, codigo, direccion, municipio, departamento, pais, area_ha, tipo_propiedad,
           latitud, longitud, zona_horaria, telefono, observaciones)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [id, c.cuentaId, b.empresaId, b.nombre, b.codigo, b.direccion ?? null, b.municipio ?? null, b.departamento ?? null, b.pais,
          b.areaHa ?? null, b.tipoPropiedad, b.latitud ?? null, b.longitud ?? null, b.zonaHoraria, b.telefono ?? null, b.observaciones ?? null]);
      // El titular conserva autoridad final: propietario de toda finca nueva. Quien la crea conserva su rol directivo (D-016).
      const titular = (await tx.query<{ titular_usuario_id: string }>('SELECT titular_usuario_id FROM cuenta WHERE id = $1', [c.cuentaId])).rows[0]!.titular_usuario_id;
      const asignaciones: [string, Rol][] = [[titular, 'propietario']];
      if (usuarioId !== titular) {
        const rolCreador = (['propietario', 'gerente', 'administrador'] as Rol[]).find((r) => c.rolesEnCuenta.includes(r));
        if (rolCreador) asignaciones.push([usuarioId, rolCreador]);
      }
      for (const [u, rol] of asignaciones) {
        await exigirCupo(tx, c.cuentaId, u, [rol]);
        await tx.query('INSERT INTO asignacion_rol (id, cuenta_id, usuario_id, finca_id, rol, asignado_por) VALUES ($1,$2,$3,$4,$5,$6)',
          [uuidv7(), c.cuentaId, u, id, rol, usuarioId]);
      }
      await auditar(tx, { cuentaId: c.cuentaId, fincaId: id, usuarioId, modulo: 'organizacion', accion: 'crear_finca', entidad: 'finca', entidadId: id, nuevos: rows[0] });
      return rows[0];
    });
    return reply.status(201).send(finca(r));
  });

  app.get('/fincas/:id', {
    schema: { tags: ['organizacion'], params: z.object({ id: uuid }), response: { 200: FincaSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const ctx = await contextoFinca(db, usuarioId, req.params.id);
    exigir(ctx, 'finca', 'leer');
    return finca((await db.query('SELECT * FROM finca WHERE id = $1', [ctx.fincaId])).rows[0]);
  });

  app.patch('/fincas/:id', {
    schema: {
      tags: ['organizacion'], params: z.object({ id: uuid }),
      body: z.object(FincaCampos).partial().extend({ version: z.number().int().describe('Versión leída: evita sobrescribir cambios de otra persona') }),
      response: { 200: FincaSalida },
    },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id, true);
      exigirEscritura(ctx, 'finca');
      const actual = (await tx.query('SELECT * FROM finca WHERE id = $1', [ctx.fincaId])).rows[0];
      const { version, ...cambios } = req.body;
      if (actual.version !== version) throw conflicto('conflicto_version', 'Otra persona modificó la finca. Revise los datos actuales.', { actual: finca(actual) });
      if (cambios.codigo && cambios.codigo !== actual.codigo) {
        const dup = await tx.query('SELECT 1 FROM finca WHERE cuenta_id = $1 AND codigo = $2 AND id <> $3', [ctx.cuentaId, cambios.codigo, ctx.fincaId]);
        if (dup.rowCount) throw conflicto('codigo_duplicado', 'Ya existe una finca con ese código en la cuenta.');
      }
      const sets: string[] = [];
      const vals: unknown[] = [ctx.fincaId];
      for (const [k, v] of Object.entries(cambios)) {
        if (v === undefined || !COLUMNAS_FINCA[k]) continue;
        vals.push(v);
        sets.push(`${COLUMNAS_FINCA[k]} = $${vals.length}`);
      }
      const { rows } = await tx.query(
        `UPDATE finca SET ${[...sets, 'version = version + 1', 'actualizado_en = now()'].join(', ')} WHERE id = $1 RETURNING *`, vals);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'organizacion', accion: 'editar_finca', entidad: 'finca', entidadId: ctx.fincaId, anteriores: actual, nuevos: rows[0] });
      return rows[0];
    });
    return finca(r);
  });

  app.post('/fincas/:id/archivar', {
    schema: { tags: ['organizacion'], params: z.object({ id: uuid }), body: z.object({ motivo: texto(500).min(3) }), response: { 200: FincaSalida } },
  }, async (req) => {
    const { usuarioId } = usuarioDe(req);
    const r = await enTransaccion(db, async (tx) => {
      const ctx = await contextoFinca(tx, usuarioId, req.params.id, true);
      exigir(ctx, 'finca_archivar', 'aprobar');
      if (ctx.archivada) throw conflicto('finca_archivada', 'La finca ya está archivada.');
      const { rows } = await tx.query('UPDATE finca SET archivado_en = now(), version = version + 1 WHERE id = $1 RETURNING *', [ctx.fincaId]);
      await auditar(tx, { cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, modulo: 'organizacion', accion: 'archivar_finca', entidad: 'finca', entidadId: ctx.fincaId, motivo: req.body.motivo, aprobadorId: usuarioId });
      return rows[0];
    });
    return finca(r);
  });
}
