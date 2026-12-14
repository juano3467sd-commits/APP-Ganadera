/** Fase 4 · Calidad e inconsistencias de datos (§24): reglas, indicador con tope por críticos, umbrales, alertas, aviso de 14 días e informe a pedido. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, gerente: Usuario, vet: Usuario;
let f1: string, a1: string, a2: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const panel = async (u: Usuario) => api(e, 'GET', `/fincas/${f1}/calidad`, u.token);
const tipos = (b: any) => b.hallazgos.map((h: any) => h.tipo) as string[];
const alertas = async (u: Usuario) => (await api(e, 'GET', `/fincas/${f1}/alertas?estado=abiertas`, u.token)).body as any[];
const evaluar = () => api(e, 'POST', `/fincas/${f1}/alertas/evaluar`, dueno.token);
const pesar = (animal: string, kg: number, dia: string) => api(e, 'POST', `/animales/${animal}/pesajes`, dueno.token, { kg, ocurridoEn: `${dia}T12:00:00-05:00` });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña calidad');
  f1 = await crearFinca(e, dueno, 'CA1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Administradora');
  gerente = await incorporar(e, dueno, [{ fincaId: f1, rol: 'gerente' }], 'Gerente');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  a1 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9501', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10', fechaNacimiento: '2022-03-01', cruce: 'Brahman x Cebú' })).body.id;
  a2 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9502', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  expect((await pesar(a1, 300, '2026-06-01')).status).toBe(201);
  expect((await pesar(a1, 400, '2026-06-03')).status).toBe(201); // 50 kg/día: improbable
  expect((await pesar(a1, 401, '2026-06-03')).status).toBe(201); // mismo día: duplicado probable
  expect((await pesar(a1, 8, '2026-07-01')).status).toBe(201); // peso fuera del umbral
});
afterAll(async () => e?.cerrar());

describe('Calidad de datos', () => {
  it('solo propietario y administradores ven el panel', async () => {
    expect((await panel(dueno)).status).toBe(200);
    expect((await panel(admin)).status).toBe(200);
    expect((await panel(gerente)).status).toBe(403);
    expect((await panel(vet)).status).toBe(403);
  });

  it('detecta incompletos, duplicados y valores improbables, con indicador por dimensión', async () => {
    const b = (await panel(dueno)).body;
    const t = tipos(b);
    expect(t).toEqual(expect.arrayContaining(['sin_fecha_nacimiento', 'sin_raza', 'sin_pesaje', 'pesaje_duplicado', 'gdp_improbable', 'peso_improbable']));
    expect(t).not.toContain('cronologia_invalida');
    expect(b.hallazgos.filter((h: any) => h.tipo === 'sin_pesaje').map((h: any) => h.entidadId)).toEqual([a2]);
    expect(b.indicador.conteos.critica).toBe(0);
    expect(b.indicador.limitadoPorCriticos).toBe(false);
    expect(b.indicador.dimensiones.find((d: any) => d.dimension === 'completitud')).toMatchObject({ evaluados: 2, afectados: 1, puntaje: 50 });
    expect(b.indicador.formula).toMatch(/no pasa de 59/);
    expect(b.evolucion.at(-1)).toMatchObject({ dia: hoy(), puntaje: b.indicador.puntaje });
  });

  it('umbrales configurables: un dato inusual deja de marcarse si la finca lo acepta', async () => {
    expect((await api(e, 'PUT', `/fincas/${f1}/calidad/umbrales`, dueno.token, { pesoMinKg: 500, pesoMaxKg: 100, gdpMinKgDia: -1, gdpMaxKgDia: 2.5, edadMaxAnios: 25 })).status).toBe(422);
    expect((await api(e, 'PUT', `/fincas/${f1}/calidad/umbrales`, gerente.token, { pesoMinKg: 1, pesoMaxKg: 1200, gdpMinKgDia: -1, gdpMaxKgDia: 2.5, edadMaxAnios: 25 })).status).toBe(403);
    const r = await api(e, 'PUT', `/fincas/${f1}/calidad/umbrales`, admin.token, { pesoMinKg: 1, pesoMaxKg: 1200, gdpMinKgDia: -1, gdpMaxKgDia: 2.5, edadMaxAnios: 25 });
    expect(r.status).toBe(200);
    const t = tipos((await panel(dueno)).body);
    expect(t).not.toContain('peso_improbable');
    expect(t).toContain('gdp_improbable'); // 50 kg/día sigue fuera del umbral
    const aud = (await api(e, 'GET', `/fincas/${f1}/auditoria?accion=configurar_umbrales`, dueno.token)).body;
    expect(aud[0]).toMatchObject({ usuario: 'Administradora', valoresAnteriores: { pesoMinKg: 15 }, valoresNuevos: { pesoMinKg: 1 } });
  });

  it('un error crítico limita el indicador, genera una alerta inmediata solo para quien ve la calidad y se cierra al corregirlo', async () => {
    expect((await pesar(a2, 250, '2025-12-01')).status).toBe(201);
    await e.admin.query(`UPDATE animal SET fecha_nacimiento = '2026-01-05' WHERE id = $1`, [a2]); // dato heredado: pesado antes de nacer
    const b = (await panel(dueno)).body;
    expect(b.hallazgos[0]).toMatchObject({ tipo: 'cronologia_invalida', severidad: 'critica', entidad: 'pesaje', ruta: `/animales/${a2}` });
    expect(b.indicador).toMatchObject({ puntaje: 59, nivel: 'critico', limitadoPorCriticos: true });
    await evaluar();
    const critica = (await alertas(dueno)).find((a) => a.tipo === 'calidad_error_critico');
    expect(critica).toMatchObject({ prioridad: 'critica', animalId: a2 });
    expect((await alertas(admin)).some((a) => a.tipo === 'calidad_error_critico')).toBe(true);
    expect((await alertas(gerente)).some((a) => a.tipo.startsWith('calidad_'))).toBe(false);
    const tab = (await api(e, 'GET', `/tablero?fincas=${f1}`, dueno.token)).body;
    expect(tab.secciones.find((s: any) => s.seccion === 'calidad').indicadores.find((i: any) => i.clave === 'cal_puntaje')).toMatchObject({ valor: 59 });
    expect((await api(e, 'GET', `/tablero?fincas=${f1}`, gerente.token)).body.secciones.some((s: any) => s.seccion === 'calidad')).toBe(false);
    await e.admin.query('UPDATE animal SET fecha_nacimiento = NULL WHERE id = $1', [a2]);
    await evaluar();
    expect((await alertas(dueno)).some((a) => a.tipo === 'calidad_error_critico')).toBe(false);
  });

  it('aviso cada 14 días registrado una sola vez, sin generar el informe', async () => {
    await evaluar(); await evaluar();
    const n = await e.admin.query('SELECT destinatarios FROM notificacion_calidad WHERE finca_id = $1', [f1]);
    expect(n.rows).toHaveLength(1);
    expect(n.rows[0].destinatarios.sort()).toEqual([dueno.usuarioId, admin.usuarioId].sort());
    expect((await alertas(dueno)).filter((a) => a.tipo === 'calidad_informe_disponible')).toHaveLength(1);
    expect((await e.admin.query(`SELECT count(*)::int AS n FROM informe_generado WHERE tipo = 'calidad_datos'`)).rows[0].n).toBe(0);
    expect((await panel(dueno)).body.avisos).toHaveLength(1);
  });

  it('"Generar informe" a pedido: queda en el historial y respeta permisos', async () => {
    expect((await api(e, 'GET', '/informes/tipos', gerente.token)).body.some((t: any) => t.tipo === 'calidad_datos')).toBe(false);
    expect((await api(e, 'POST', '/informes', gerente.token, { tipo: 'calidad_datos', fincas: [f1], formato: 'csv' })).status).toBe(403);
    const r = await api(e, 'POST', '/informes', dueno.token, { tipo: 'calidad_datos', fincas: [f1], formato: 'csv' });
    expect(r.status).toBe(201);
    const csv = Buffer.from((await api(e, 'GET', `/informes/${r.body.id}/archivo`, dueno.token)).body.base64, 'base64').toString('utf8');
    expect(csv).toContain(';Registro incompleto;Completitud;Animal sin fecha de nacimiento;Animal 9502: sin fecha de nacimiento;');
    expect(csv).toContain('Dimensión;Registros revisados;Con hallazgos;Puntaje');
    expect((await panel(dueno)).body.informes[0]).toMatchObject({ id: r.body.id, usuario: 'Dueña calidad', version: 1 });
    expect((await api(e, 'POST', '/informes', dueno.token, { tipo: 'calidad_datos', fincas: [f1], formato: 'pdf' })).status).toBe(201);
  });
});
