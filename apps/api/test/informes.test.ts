/** Fase 4 · Informes y exportaciones (§17; aceptación 13 y 14): mismas cifras que el tablero, versiones, formatos, revocación. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, vet: Usuario, otro: Usuario;
let f1: string, f2: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const desde = () => `${hoy().slice(0, 8)}01`;
const generar = (u: Usuario, d: Record<string, unknown>) => api(e, 'POST', '/informes', u.token, { desde: desde(), hasta: hoy(), ...d });
const archivo = async (u: Usuario, id: string) => {
  const r = await api(e, 'GET', `/informes/${id}/archivo`, u.token);
  return { status: r.status, body: r.body, datos: r.status === 200 ? Buffer.from(r.body.base64, 'base64') : null };
};

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña informes');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'IN1');
  f2 = await crearFinca(e, dueno, 'IN2');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Administrador');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9301', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10', pesoIngresoKg: 312.5 });
  await api(e, 'POST', `/fincas/${f1}/ingresos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), concepto: 'leche', descripcion: 'Leche', montoCentavos: 1_234_567 });
  await api(e, 'POST', `/fincas/${f1}/costos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), clase: 'directo', categoria: 'mano_obra', descripcion: 'Jornal; "semana"', montoCentavos: 400_000, destino: 'finca', metodoDistribucion: 'ninguno' });
});
afterAll(async () => e?.cerrar());

describe('Informes', () => {
  it('tipos disponibles según el perfil', async () => {
    const d = (await api(e, 'GET', '/informes/tipos', dueno.token)).body;
    expect(d.map((x: any) => x.tipo)).toContain('ventas');
    const a = (await api(e, 'GET', '/informes/tipos', admin.token)).body;
    expect(a.find((x: any) => x.tipo === 'indicadores_financieros').fincas).toEqual([f1]);
    expect((await api(e, 'GET', '/informes/tipos', vet.token)).body).toEqual([]);
    expect((await generar(vet, { tipo: 'sanitario', formato: 'csv' })).status).toBe(403);
    expect((await generar(otro, { tipo: 'costos', fincas: [f1], formato: 'csv' })).status).toBe(404);
    expect((await generar(dueno, { tipo: 'no_existe', formato: 'csv' })).status).toBe(422);
  });

  it('el informe de indicadores coincide con el tablero para los mismos filtros (aceptación 13)', async () => {
    const t = (await api(e, 'GET', `/tablero?fincas=${f1}&desde=${desde()}&hasta=${hoy()}`, dueno.token)).body;
    const ind = (k: string) => t.secciones.flatMap((s: any) => s.indicadores).find((i: any) => i.clave === k);
    const r = await generar(dueno, { tipo: 'indicadores_financieros', fincas: [f1], formato: 'csv' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ version: 1, formato: 'csv', disponible: true, nombreArchivo: `indicadores_financieros_${desde()}_a_${hoy()}_v1.csv` });
    const csv = (await archivo(dueno, r.body.id)).datos!.toString('utf8');
    const fila = (titulo: string) => csv.split('\r\n').find((l) => l.startsWith(`${titulo};`))!.split(';');
    expect(fila('Ingresos')[1]).toBe((ind('fin_ingresos').valor / 100).toLocaleString('es-CO', { minimumFractionDigits: 2, useGrouping: false }));
    expect(fila('Ingresos')[1]).toBe('12345,67');
    expect(fila('Resultado del período')[1]).toBe('8345,67');
    expect(fila('Margen')[1]).toBe(ind('fin_margen').valor.toLocaleString('es-CO', { minimumFractionDigits: 2, useGrouping: false }));
    const p = (await generar(dueno, { tipo: 'indicadores_productivos', fincas: [f1], formato: 'csv' })).body;
    const csvP = (await archivo(dueno, p.id)).datos!.toString('utf8');
    expect(csvP).toContain(`Inventario de animales;Animales activos;${ind('inv_activos').valor};animales`);
    expect(csvP).not.toContain('Ingresos');
  });

  it('regenerar crea una versión nueva; Excel y PDF válidos; listados con formato colombiano', async () => {
    const r2 = await generar(dueno, { tipo: 'indicadores_financieros', fincas: [f1], formato: 'csv' });
    expect(r2.body.version).toBe(2);
    const x = await generar(dueno, { tipo: 'costos', fincas: [f1], formato: 'xlsx' });
    expect(x.body.version).toBe(1);
    expect((await archivo(dueno, x.body.id)).datos!.subarray(0, 2).toString()).toBe('PK');
    const pdf = await generar(dueno, { tipo: 'animales', formato: 'pdf' });
    expect(pdf.body.fincas.sort()).toEqual([f1, f2].sort());
    expect((await archivo(dueno, pdf.body.id)).datos!.subarray(0, 5).toString()).toBe('%PDF-');
    const csv = (await archivo(dueno, (await generar(dueno, { tipo: 'costos', fincas: [f1], formato: 'csv' })).body.id)).datos!.toString('utf8');
    expect(csv).toContain('"Jornal; ""semana""";4000,00');
    expect(csv).toContain('Total;;;;;4000,00');
    const an = (await archivo(dueno, (await generar(dueno, { tipo: 'animales', fincas: [f1], formato: 'csv' })).body.id)).datos!.toString('utf8');
    expect(an).toMatch(/Finca IN1;9301;;Hembra;[^;]*;;;;312,5;25,00;/);
    const hist = (await api(e, 'GET', '/informes', dueno.token)).body;
    expect(hist.length).toBeGreaterThanOrEqual(6);
    expect((await archivo(admin, x.body.id)).status).toBe(404); // el historial es de quien lo generó
  });

  it('aviso por correo solo a personas autorizadas, sin cifras', async () => {
    const r = (await generar(dueno, { tipo: 'indicadores_financieros', fincas: [f1], formato: 'pdf' })).body;
    const dest = (await api(e, 'GET', `/informes/${r.id}/destinatarios`, dueno.token)).body;
    expect(dest.map((x: any) => x.nombre)).toEqual(['Administrador']);
    expect((await api(e, 'POST', `/informes/${r.id}/enviar`, dueno.token, { destinatarios: [vet.usuarioId] })).body.error).toBe('destinatario_no_autorizado');
    const antes = e.correo.enviados.length;
    expect((await api(e, 'POST', `/informes/${r.id}/enviar`, dueno.token, { destinatarios: [admin.usuarioId] })).body).toEqual({ enviados: 1 });
    const m = e.correo.enviados[antes]!;
    expect(m.para).toBe(admin.email);
    expect(m.texto).not.toMatch(/12\.?345/);
  });

  it('la revocación impide volver a descargar un informe generado antes (aceptación 14)', async () => {
    const r = (await generar(admin, { tipo: 'indicadores_financieros', formato: 'csv' })).body;
    expect(r.fincas).toEqual([f1]);
    expect((await archivo(admin, r.id)).status).toBe(200);
    const personal = (await api(e, 'GET', `/fincas/${f1}/personal`, dueno.token)).body;
    const asig = personal.miembros.find((m: any) => m.usuarioId === admin.usuarioId).asignaciones[0].id;
    expect((await api(e, 'POST', `/asignaciones/${asig}/revocar`, dueno.token, { motivo: 'Fin de contrato' })).status).toBe(204);
    const a = await archivo(admin, r.id);
    expect(a.status).toBe(403);
    expect(a.body.mensaje).toMatch(/revocado/);
    expect((await api(e, 'GET', '/informes', admin.token)).body.find((x: any) => x.id === r.id).disponible).toBe(false);
  });

  it('la base de datos no deja modificar ni borrar el historial de informes', async () => {
    const id = (await api(e, 'GET', '/informes', dueno.token)).body[0].id;
    await expect(e.db.query(`UPDATE informe_generado SET version = 9 WHERE id = $1`, [id])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM informe_generado WHERE id = $1', [id])).rejects.toThrow();
  });
});
