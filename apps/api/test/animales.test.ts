/** Fase 2 · Animales e historial. Aceptación 5 (arete duplicado), 17 (corrección con evidencia), 18 (kg/arroba/GDP), 10 (idempotencia). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, otro: Usuario, admin: Usuario, vet: Usuario, operario: Usuario;
let f1: string, f2: string, fOtra: string;

const alta = (over: Record<string, unknown> = {}) => ({ sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-01', fechaNacimiento: '2025-01-10', ...over });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño animales');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'A1');
  f2 = await crearFinca(e, dueno, 'A2');
  fOtra = await crearFinca(e, otro, 'O1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Admin');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Vet');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
});
afterAll(async () => e?.cerrar());

describe('Registro e identificación', () => {
  it('registra un animal con peso de ingreso: ficha con arrobas y categoría', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0101', idv: 'Chapeta amarilla', pesoIngresoKg: 250, castrado: true }));
    expect(r.status).toBe(201);
    expect(r.body.ultimoPeso).toEqual({ kg: 250, arrobas: 20, fecha: '2026-01-01' });
    expect(r.body.categoria).toBe('macho_levante');
    expect(r.body.gdp).toBeNull();
    expect(r.body.gdpLimitacion).toMatch(/dos pesajes/);
  });
  it('Aceptación 5: IDE duplicado en la misma cuenta es rechazado, aunque sea en otra finca o con otro formato', async () => {
    const r = await api(e, 'POST', `/fincas/${f2}/animales`, dueno.token, alta({ ide: ' 0101 ' }));
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('ide_duplicado');
    await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: 'ab12' }));
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: 'AB12' }))).body.error).toBe('ide_duplicado');
  });
  it('otra cuenta puede usar el mismo IDE (D-005: único por cuenta)', async () => {
    expect((await api(e, 'POST', `/fincas/${fOtra}/animales`, otro.token, alta({ ide: '0101' }))).status).toBe(201);
  });
  it('longitud del IDE según configuración (predeterminado 4; hasta 7 con caracteres especiales)', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '12345' }))).status).toBe(422);
    expect((await api(e, 'PATCH', `/cuentas/${dueno.cuentaId}/configuracion`, dueno.token, { ideLongMin: 4, ideLongMax: 7 })).status).toBe(200);
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: 'A-12/#7' }))).status).toBe(201);
    expect((await api(e, 'PATCH', `/cuentas/${dueno.cuentaId}/configuracion`, admin.token, { ideLongMax: 6 })).status).toBe(403);
  });
  it('RFID de 15 dígitos, único entre animales activos', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0201', rfid: '17000012345678' }))).status).toBe(422);
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0202', rfid: '170000123456789' }))).status).toBe(201);
    const dup = await api(e, 'POST', `/fincas/${fOtra}/animales`, otro.token, alta({ ide: '0203', rfid: '170000123456789' }));
    expect(dup.status).toBe(409);
    expect(dup.body.mensaje).not.toMatch(/cuenta|finca/i); // no revela a quién pertenece
  });
  it('sin IDE solo se registran animales comprados, y no admiten actividades hasta completarlo', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ origen: 'nacido' }))).status).toBe(422);
    const c = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ origen: 'comprado', idv: 'Marca hierro JA', pesoIngresoKg: 300 }));
    expect(c.status).toBe(201);
    expect(c.body.advertencias[0]).toMatch(/complete primero el IDE/);
    const p = await api(e, 'POST', `/animales/${c.body.id}/pesajes`, dueno.token, { kg: 310, ocurridoEn: '2026-02-01T08:00:00-05:00' });
    expect(p.body.error).toBe('animal_sin_ide');
    // Un administrador puede completar el IDE faltante (no es una corrección)
    const id = await api(e, 'POST', `/animales/${c.body.id}/identidad`, admin.token, { version: c.body.version, ide: '0301', motivo: 'Chip aplicado al ingreso' });
    expect(id.status).toBe(200);
    expect((await api(e, 'POST', `/animales/${c.body.id}/pesajes`, dueno.token, { kg: 310, ocurridoEn: '2026-02-01T08:00:00-05:00' })).status).toBe(201);
  });
  it('genealogía: madre debe ser hembra de la misma cuenta; toro externo sin entrar al inventario', async () => {
    const macho = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0401' }));
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0402', madreId: macho.body.id }))).body.error).toBe('madre_invalida');
    const ajena = (await api(e, 'GET', `/fincas/${fOtra}/animales`, otro.token)).body[0].id;
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0403', padreId: ajena }))).status).toBe(422);
    const toro = await api(e, 'POST', `/cuentas/${dueno.cuentaId}/reproductores-externos`, vet.token, { tipo: 'semen', nombre: 'Toro Brahman XYZ', codigo: 'BR-778', proveedor: 'Genética S.A.' });
    expect(toro.status).toBe(201);
    const madre = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0404', sexo: 'H', fechaNacimiento: '2021-01-01' }));
    const cria = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0405', origen: 'nacido', fechaNacimiento: '2026-01-01', madreId: madre.body.id, padreExternoId: toro.body.id }));
    expect(cria.status).toBe(201);
    const ficha = await api(e, 'GET', `/animales/${cria.body.id}`, dueno.token);
    expect(ficha.body.madre.ide).toBe('0404');
    expect(ficha.body.padreExterno.nombre).toBe('Toro Brahman XYZ');
    const inventario = await api(e, 'GET', `/fincas/${f1}/animales`, dueno.token);
    expect(inventario.body.some((a: { nombre: string | null }) => a.nombre === 'Toro Brahman XYZ')).toBe(false);
  });
});

describe('Permisos del módulo', () => {
  it('veterinario y operario consultan pero no registran animales; operario sí pesa', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, vet.token, alta({ ide: '0501' }))).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, operario.token, alta({ ide: '0502' }))).status).toBe(403);
    expect((await api(e, 'GET', `/fincas/${f1}/animales`, operario.token)).status).toBe(200);
    const a = (await api(e, 'GET', `/fincas/${f1}/animales?buscar=0101`, operario.token)).body[0];
    expect((await api(e, 'POST', `/animales/${a.id}/pesajes`, operario.token, { kg: 280, ocurridoEn: '2026-03-02T08:00:00-05:00' })).status).toBe(201);
  });
  it('otra cuenta no ve el animal ni su ficha', async () => {
    const a = (await api(e, 'GET', `/fincas/${f1}/animales?buscar=0101`, dueno.token)).body[0];
    expect((await api(e, 'GET', `/animales/${a.id}`, otro.token)).status).toBe(404);
    expect((await api(e, 'POST', `/animales/${a.id}/pesajes`, otro.token, { kg: 1, ocurridoEn: '2026-03-02T08:00:00-05:00' })).status).toBe(404);
  });
  it('corregir identidad existente requiere propietario o gerente, con motivo y evidencia', async () => {
    const a = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0601', sexo: 'H' }))).body;
    expect((await api(e, 'POST', `/animales/${a.id}/identidad`, admin.token, { version: a.version, ide: '0602', motivo: 'Error de digitación' })).status).toBe(403);
    const r = await api(e, 'POST', `/animales/${a.id}/identidad`, dueno.token, { version: a.version, ide: '0602', motivo: 'Error de digitación' });
    expect(r.body.ide).toBe('0602');
    const ficha = await api(e, 'GET', `/animales/${a.id}`, dueno.token);
    const ev = ficha.body.historial.find((h: { tipo: string }) => h.tipo === 'identificacion');
    expect(ev.datos.anteriores.ide).toBe('0601');
    expect(ev.motivo).toBe('Error de digitación');
    // El IDE anterior queda libre solo si no lo tiene otro animal; el nuevo queda ocupado
    expect((await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0602' }))).body.error).toBe('ide_duplicado');
  });
});

describe('Pesajes, GDP y correcciones (aceptación 17 y 18)', () => {
  let animalId: string;
  beforeAll(async () => {
    animalId = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0701', pesoIngresoKg: 300, castrado: true }))).body.id;
    await api(e, 'POST', `/animales/${animalId}/pesajes`, dueno.token, { kg: 345, ocurridoEn: '2026-04-01T12:00:00Z' });
  });
  it('GDP acumulada 300 → 345 kg en 90 días = 0,5 kg/día', async () => {
    const f = await api(e, 'GET', `/animales/${animalId}`, dueno.token);
    expect(f.body.gdp).toEqual({ acumulada: 0.5, periodo: 0.5 });
    expect(f.body.ultimoPeso.arrobas).toBe(27.6);
  });
  it('un pesaje improbable se registra con advertencia (no se bloquea)', async () => {
    const r = await api(e, 'POST', `/animales/${animalId}/pesajes`, dueno.token, { kg: 420, ocurridoEn: '2026-04-11T12:00:00Z' });
    expect(r.status).toBe(201);
    expect(r.body.advertencias[0]).toMatch(/inusualmente alta/);
  });
  it('corregir el pesaje conserva el original, recalcula y no permite doble corrección', async () => {
    const f = await api(e, 'GET', `/animales/${animalId}`, dueno.token);
    const malo = f.body.historial.find((h: { kg: number | null }) => h.kg === 420);
    expect((await api(e, 'POST', `/eventos/${malo.id}/corregir`, dueno.token, { kg: 352, motivo: 'Báscula mal calibrada' })).status).toBe(201);
    expect((await api(e, 'POST', `/eventos/${malo.id}/corregir`, dueno.token, { kg: 351, motivo: 'otra vez' })).status).toBe(409);
    const g = await api(e, 'GET', `/animales/${animalId}`, dueno.token);
    expect(g.body.ultimoPeso.kg).toBe(352);
    expect(g.body.historial.find((h: { id: string }) => h.id === malo.id)).toMatchObject({ kg: 420, corregido: true });
    expect(g.body.historial.find((h: { corrigeEventoId: string | null }) => h.corrigeEventoId === malo.id)).toMatchObject({ kg: 352, motivo: 'Báscula mal calibrada' });
  });
  it('el historial es inmutable en la base de datos', async () => {
    await expect(e.db.query(`UPDATE pesaje SET kg = 1`)).rejects.toThrow();
    await expect(e.admin.query(`DELETE FROM evento_animal`)).rejects.toThrow(/solo inserción/);
  });
  it('rechaza fechas futuras y anteriores al nacimiento', async () => {
    expect((await api(e, 'POST', `/animales/${animalId}/pesajes`, dueno.token, { kg: 360, ocurridoEn: '2099-01-01T00:00:00Z' })).body.error).toBe('fecha_futura');
    expect((await api(e, 'POST', `/animales/${animalId}/pesajes`, dueno.token, { kg: 360, ocurridoEn: '2024-01-01T00:00:00Z' })).body.error).toBe('cronologia_invalida');
  });
  it('pesaje offline por sincronización es idempotente', async () => {
    const op = { operationId: uuidv7(), tipo: 'pesaje.registrar', fincaId: f1, ocurridoEn: '2026-05-01T07:00:00-05:00', registradoEn: '2026-05-01T07:01:00-05:00', payload: { eventoId: uuidv7(), animalId, kg: 370 } };
    const r1 = await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] });
    const r2 = await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] });
    expect(r1.body.resultados[0].estado).toBe('aplicada');
    expect(r2.body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: true });
    const { rows } = await e.admin.query('SELECT count(*)::int AS n FROM pesaje WHERE evento_id = $1', [op.payload.eventoId]);
    expect(rows[0].n).toBe(1);
  });
});

describe('Estados controlados sin borrado', () => {
  it('el operario reporta una muerte; el animal conserva historia y no admite más actividades', async () => {
    const a = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0801', pesoIngresoKg: 200 }))).body;
    expect((await api(e, 'POST', `/animales/${a.id}/estado`, operario.token, { version: a.version, estado: 'muerto', fecha: '2026-06-01', motivo: 'Picadura de serpiente' })).status).toBe(200);
    expect((await api(e, 'POST', `/animales/${a.id}/pesajes`, dueno.token, { kg: 210, ocurridoEn: '2026-06-02T12:00:00Z' })).body.error).toBe('animal_inactivo');
    const f = await api(e, 'GET', `/animales/${a.id}`, dueno.token);
    expect(f.body.estado).toBe('muerto');
    expect(f.body.historial.map((h: { tipo: string }) => h.tipo)).toEqual(expect.arrayContaining(['alta', 'pesaje', 'cambio_estado']));
    expect((await api(e, 'GET', `/fincas/${f1}/animales`, dueno.token)).body.some((x: { id: string }) => x.id === a.id)).toBe(false);
    expect((await api(e, 'GET', `/fincas/${f1}/animales?estado=muerto`, dueno.token)).body.some((x: { id: string }) => x.id === a.id)).toBe(true);
    await expect(e.admin.query('DELETE FROM animal WHERE id = $1', [a.id])).rejects.toThrow(/archivado/);
  });
  it('ventas y traslados no se registran por esta vía', async () => {
    const a = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, alta({ ide: '0802' }))).body;
    expect((await api(e, 'POST', `/animales/${a.id}/estado`, dueno.token, { version: a.version, estado: 'vendido', fecha: '2026-06-01', motivo: 'Venta' })).status).toBe(422);
  });
});
