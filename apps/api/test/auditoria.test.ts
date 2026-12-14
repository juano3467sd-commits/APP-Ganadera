/** Fase 4 · Auditoría ampliada (§23): filtros, nombres, permisos de lectura y exportación (solo propietario) auditada. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, vet: Usuario, otro: Usuario;
let f1: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const leer = (u: Usuario, q = '') => api(e, 'GET', `/fincas/${f1}/auditoria${q}`, u.token);

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña auditoría');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'AU1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Admin Auditado');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9401', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' });
  const c = await api(e, 'POST', `/fincas/${f1}/costos`, admin.token, { operationId: uuidv7(), fecha: hoy(), clase: 'directo', categoria: 'mano_obra', descripcion: 'Jornal', montoCentavos: 250_000, destino: 'finca', metodoDistribucion: 'ninguno' });
  expect(c.status).toBe(201);
});
afterAll(async () => e?.cerrar());

describe('Auditoría ampliada', () => {
  it('solo la dirección la consulta; otra cuenta no ve la finca', async () => {
    expect((await leer(vet)).status).toBe(403);
    expect((await leer(otro)).status).toBe(404);
    expect((await leer(admin)).status).toBe(200);
  });

  it('filtra por módulo, persona, fechas y texto, con nombres legibles', async () => {
    const costos = (await leer(dueno, '?modulo=costos')).body;
    expect(costos.length).toBeGreaterThan(0);
    expect(costos.every((r: any) => r.modulo === 'costos' && r.moduloNombre === 'Costos')).toBe(true);
    expect(costos[0].usuario).toBe('Admin Auditado');
    expect(JSON.stringify(costos[0].valoresNuevos)).toContain('250000');
    const delAdmin = (await leer(dueno, `?usuarioId=${admin.usuarioId}`)).body;
    expect(delAdmin.length).toBeGreaterThan(0);
    expect(delAdmin.every((r: any) => r.usuario === 'Admin Auditado' || [r.solicitante, r.aprobador, r.ejecutor].includes('Admin Auditado'))).toBe(true);
    expect((await leer(dueno, `?desde=${hoy()}&hasta=${hoy()}`)).body.length).toBeGreaterThanOrEqual(costos.length);
    expect((await leer(dueno, '?desde=2099-01-01')).body).toEqual([]);
    expect((await leer(dueno, '?desde=2026-02-01&hasta=2026-01-01')).status).toBe(422);
    const animales = (await leer(dueno, '?modulo=animales&texto=crear')).body;
    expect(animales.every((r: any) => r.modulo === 'animales')).toBe(true);
  });

  it('opciones de filtro y permiso de exportar', async () => {
    const o = (await api(e, 'GET', `/fincas/${f1}/auditoria/opciones`, dueno.token)).body;
    expect(o.modulos.map((m: any) => m.valor)).toContain('costos');
    expect(o.personas.map((p: any) => p.nombre)).toContain('Admin Auditado');
    expect(o.puedeExportar).toBe(true);
    expect((await api(e, 'GET', `/fincas/${f1}/auditoria/opciones`, admin.token)).body.puedeExportar).toBe(false);
    expect((await api(e, 'GET', `/fincas/${f1}/auditoria/opciones`, vet.token)).status).toBe(403);
  });

  it('exportar: solo propietario, en los tres formatos, y la exportación queda auditada', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/auditoria/exportar`, admin.token, { formato: 'csv' })).status).toBe(403);
    const r = await api(e, 'POST', `/fincas/${f1}/auditoria/exportar`, dueno.token, { formato: 'csv', modulo: 'costos' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ nombre: `auditoria_${hoy()}.csv`, truncado: false });
    const csv = Buffer.from(r.body.base64, 'base64').toString('utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿Fecha y hora;Persona;Módulo;Acción;Registro;Identificador;Valores anteriores;Valores nuevos;Motivo;Solicitó;Aprobó;Ejecutó;Dispositivo');
    expect(csv).toContain('Admin Auditado;Costos;');
    expect(r.body.filas).toBe(csv.trim().split('\r\n').filter((l) => l.includes(';Costos;')).length);
    expect(csv).toContain(`Nota: ${r.body.filas} registros`);
    for (const [formato, firma] of [['xlsx', 'PK'], ['pdf', '%PDF-']] as const) {
      const x = await api(e, 'POST', `/fincas/${f1}/auditoria/exportar`, dueno.token, { formato });
      expect(Buffer.from(x.body.base64, 'base64').subarray(0, firma.length).toString()).toBe(firma);
    }
    const exp = (await leer(dueno, '?modulo=auditoria&accion=exportar_auditoria')).body;
    expect(exp).toHaveLength(3);
    expect(exp.at(-1).usuario).toBe('Dueña auditoría');
    expect(exp.at(-1).valoresNuevos).toMatchObject({ formato: 'csv', filtros: { modulo: 'costos' }, filas: r.body.filas });
  });
});
