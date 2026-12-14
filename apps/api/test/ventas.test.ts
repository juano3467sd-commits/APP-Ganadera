/** Fase 3 · Ventas (§15, §11.1, aceptación 7, 8 y 10): programar y confirmar, validaciones sanitarias y de movimientos, autorización excepcional, concurrencia, idempotencia, cierre de ceba y margen. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string, L2: string, frigo: string, vecino: string;
let V1: string, V2: string, A3: string, A4: string, A5: string, A6: string;
let programada: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const ahora = () => new Date().toISOString();
const despacho = { entrega: 'despacho', conductor: 'Luis Pérez', placa: 'abc123', destino: 'Frigorífico de prueba, Villavicencio' };
const confirmacion = (d: Record<string, unknown> = {}) => ({ fecha: hoy(), modalidad: 'kg', precioUnitarioCentavos: 950000, gastosCentavos: 0, transporte: despacho, ...d });
const vender = (u: Usuario, animales: { animalId: string; pesoKg?: number }[], c: Record<string, unknown> = {}, tercero = vecino, operationId = uuidv7()) =>
  api(e, 'POST', `/fincas/${f1}/ventas`, u.token, { operationId, accion: 'confirmar', terceroId: tercero, animales, confirmacion: confirmacion(c) });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño ventas');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'VT1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Administradora');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinario');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operaria');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'VL1', nombre: 'Ceba venta', sistema: 'ceba' })).body.id;
  L2 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'VL2', nombre: 'Otro lote', sistema: 'ceba' })).body.id;
  frigo = (await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'frigorifico', nombre: 'Frigorífico Central' })).body.id;
  vecino = (await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'finca', nombre: 'Hacienda Vecina' })).body.id;
  const vendedor = (await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'persona', nombre: 'Vendedor' })).body.id;
  const ayer = sumarDias(hoy(), -40);
  const c = await api(e, 'POST', `/fincas/${f1}/compras-animales`, dueno.token, {
    operationId: uuidv7(), fecha: ayer, terceroId: vendedor, modalidad: 'kg', precioUnitarioCentavos: 900000, loteId: L,
    animales: [{ ide: '9101', sexo: 'M', pesoKg: 250 }, { ide: '9102', sexo: 'M', pesoKg: 300 }],
  });
  [V1, V2] = c.body.animales.map((a: { id: string }) => a.id);
  const alta = async (ide: string) => (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  [A3, A4, A5, A6] = [await alta('9103'), await alta('9104'), await alta('9105'), await alta('9106')];
  await api(e, 'POST', `/lotes/${L}/animales`, dueno.token, { animalIds: [A3, A4, A5, A6], ocurridoEn: '2026-02-01T12:00:00Z' });
  // Un costo repartido entre los 6 animales del lote y una ceba activa para V1
  await api(e, 'POST', `/fincas/${f1}/costos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), categoria: 'mano_obra', clase: 'directo', descripcion: 'Jornal', montoCentavos: 600000, destino: 'lote', loteId: L, metodoDistribucion: 'animales' });
  await api(e, 'POST', `/animales/${V1}/ceba`, dueno.token, { operationId: uuidv7(), ocurridoEn: `${ayer}T13:00:00Z`, origen: 'compra', sistemaAlimentacion: 'pastoreo' });
});
afterAll(async () => e?.cerrar());

describe('Permisos', () => {
  it('veterinario y operario no venden ni ven ventas; otra cuenta → 404', async () => {
    for (const u of [vet, operario]) {
      expect((await vender(u, [{ animalId: A6 }], { modalidad: 'total', precioUnitarioCentavos: null, precioTotalCentavos: 100 })).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/ventas`, u.token)).status).toBe(403);
      expect((await api(e, 'POST', `/fincas/${f1}/ventas/verificar`, u.token, { animalIds: [A6] })).status).toBe(403);
    }
    expect((await vender(otro, [{ animalId: A6 }])).status).toBe(404);
  });
});

describe('Programar y confirmar', () => {
  it('programar reserva los animales; no se programan dos veces ni en el pasado', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/ventas`, admin.token, { operationId: uuidv7(), accion: 'programar', terceroId: frigo, fechaPrevista: sumarDias(hoy(), 3), animales: [{ animalId: V1 }, { animalId: V2 }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ estado: 'programada', totalCentavos: null, animales: 2 });
    programada = r.body.id;
    const otra = await api(e, 'POST', `/fincas/${f1}/ventas`, admin.token, { operationId: uuidv7(), accion: 'programar', terceroId: vecino, fechaPrevista: sumarDias(hoy(), 5), animales: [{ animalId: V2 }] });
    expect(otra.body.error).toBe('venta_en_curso');
    expect((await api(e, 'POST', `/fincas/${f1}/ventas`, admin.token, { operationId: uuidv7(), accion: 'programar', terceroId: vecino, fechaPrevista: sumarDias(hoy(), -1), animales: [{ animalId: A6 }] })).body.error).toBe('fecha_pasada');
    expect((await api(e, 'GET', `/animales/${V1}`, dueno.token)).body.estado).toBe('activo');
  });
  it('confirmar exige los mismos animales, versión vigente y datos de transporte al despachar', async () => {
    const det = (await api(e, 'GET', `/ventas/${programada}`, dueno.token)).body;
    const conf = (b: Record<string, unknown>) => api(e, 'POST', `/ventas/${programada}/confirmar`, admin.token, { operationId: uuidv7(), version: det.version, animales: [{ animalId: V1, pesoKg: 280 }, { animalId: V2, pesoKg: 320 }], ...confirmacion(), ...b });
    expect((await conf({ animales: [{ animalId: V1, pesoKg: 280 }] })).body.error).toBe('animales_distintos');
    expect((await conf({ version: det.version + 5 })).body.error).toBe('conflicto_version');
    expect((await conf({ transporte: { entrega: 'despacho', conductor: 'Luis' } })).body.error).toBe('transporte_incompleto');
    expect((await conf({ modalidad: 'kg', animales: [{ animalId: V1, pesoKg: 280 }, { animalId: V2 }] })).body.error).toBe('valoracion_invalida');
  });
  it('la confirmación vende: estado, lote, pesaje de venta, cierre de ceba, ingreso, costos y margen; repetirla no duplica', async () => {
    const det = (await api(e, 'GET', `/ventas/${programada}`, dueno.token)).body;
    const op = uuidv7();
    const body = { operationId: op, version: det.version, animales: [{ animalId: V1, pesoKg: 280 }, { animalId: V2, pesoKg: 320 }], ...confirmacion({ gastosCentavos: 6_000_000, gastosDetalle: 'Comisión' }) };
    const r = await api(e, 'POST', `/ventas/${programada}/confirmar`, admin.token, body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ estado: 'confirmada', totalCentavos: 266_000_000 + 304_000_000, repetida: false });
    expect((await api(e, 'POST', `/ventas/${programada}/confirmar`, admin.token, body)).body).toMatchObject({ id: programada, repetida: true });
    expect((await api(e, 'POST', `/ventas/${programada}/confirmar`, admin.token, { ...body, operationId: uuidv7() })).body.error).toBe('venta_cerrada');
    const a = (await api(e, 'GET', `/animales/${V1}`, dueno.token)).body;
    expect(a).toMatchObject({ estado: 'vendido', ubicacion: null });
    expect(a.ultimoPeso.kg).toBe(280);
    expect(JSON.stringify(a.historial)).not.toMatch(/precio|centavos|Frigor/i);
    const ceba = (await api(e, 'GET', `/animales/${V1}/ceba`, dueno.token)).body;
    expect(ceba.activo).toBeNull();
    expect(ceba.anteriores[0]).toMatchObject({ estado: 'cerrado', motivoCierre: 'venta', cerradoEn: hoy() });
    const v = (await api(e, 'GET', `/ventas/${programada}`, dueno.token)).body;
    const d1 = v.detalle.find((x: { ide: string }) => x.ide === '9101');
    expect(d1).toMatchObject({ pesoKg: 280, precioCentavos: 266_000_000, costoCompraCentavos: 225_000_000, costoOperacionCentavos: 100000, lote: 'VL1' });
    expect(d1.margenCentavos).toBe(266_000_000 - d1.gastosCentavos - 225_000_000 - 100000);
    expect(v.resultado).toMatchObject({ ingresoCentavos: 570_000_000, gastosCentavos: 6_000_000, costoCompraCentavos: 225_000_000 + 270_000_000, animalesSinCompra: 0 });
    expect(v.resultado.margenCentavos).toBe(570_000_000 - 6_000_000 - 495_000_000 - 200000);
    expect(v.transporte).toMatchObject({ entrega: 'despacho', placa: 'ABC123' });
  });
});

describe('Validaciones sanitarias y de movimientos (aceptación 8)', () => {
  beforeAll(async () => {
    const prod = (await api(e, 'POST', `/fincas/${f1}/productos-veterinarios`, dueno.token, { nombreComercial: 'Oxitetraciclina', principioActivo: 'Oxitetraciclina', via: 'intramuscular', retiroCarneDias: 28 })).body.id;
    const s = await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { tipo: 'tratamiento', alcance: 'individual', animalIds: [A3], ocurridoEn: ahora(), medicamentos: [{ productoId: prod, dosis: '10 ml' }] });
    expect(s.status).toBe(201);
    expect((await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_lote', animalIds: [A4], loteDestinoId: L2, motivoTipo: 'manejo' })).status).toBe(201);
  });
  it('retiro de carne: a frigorífico se bloquea siempre; a otra finca exige autorización excepcional de quien aprueba', async () => {
    const f = await vender(dueno, [{ animalId: A3, pesoKg: 400 }], { excepcion: { motivo: 'Cliente informado del retiro' } }, frigo);
    expect(f.status).toBe(409);
    expect(f.body.error).toBe('venta_bloqueada');
    expect(f.body.mensaje).toMatch(/9103: Retiro de carne vigente/);
    const sin = await vender(dueno, [{ animalId: A3, pesoKg: 400 }]);
    expect(sin.body.error).toBe('requiere_autorizacion');
    expect((await vender(admin, [{ animalId: A3, pesoKg: 400 }], { excepcion: { motivo: 'Cría para reproducción, no para sacrificio' } })).status).toBe(403);
    expect((await api(e, 'GET', `/animales/${A3}`, dueno.token)).body.estado).toBe('activo');
    const ok = await vender(dueno, [{ animalId: A3, pesoKg: 400 }], { excepcion: { motivo: 'Cría para reproducción, no para sacrificio' } });
    expect(ok.status).toBe(201);
    const v = (await api(e, 'GET', `/ventas/${ok.body.id}`, dueno.token)).body;
    expect(v.excepcion).toMatchObject({ motivo: 'Cría para reproducción, no para sacrificio', aprobadaPor: 'Dueño ventas' });
    expect(v.resultado.animalesSinCompra).toBe(1);
    const aud = await e.db.query(`SELECT motivo, aprobador_id FROM auditoria WHERE entidad = 'venta' AND entidad_id = $1`, [ok.body.id]);
    expect(aud.rows[0]).toMatchObject({ motivo: 'Cría para reproducción, no para sacrificio', aprobador_id: dueno.usuarioId });
  });
  it('un movimiento pendiente bloquea la venta; la verificación lo anticipa', async () => {
    const ver = (await api(e, 'POST', `/fincas/${f1}/ventas/verificar`, dueno.token, { animalIds: [A4, A5], terceroId: frigo })).body;
    expect(ver.find((x: { ide: string }) => x.ide === '9104').bloqueos[0]).toMatch(/movimiento pendiente/);
    expect(ver.find((x: { ide: string }) => x.ide === '9105')).toMatchObject({ bloqueos: [], autorizables: [] });
    expect((await vender(dueno, [{ animalId: A4, pesoKg: 300 }])).body.error).toBe('venta_bloqueada');
  });
});

describe('Concurrencia e idempotencia (aceptación 10)', () => {
  it('dos ventas simultáneas del mismo animal: solo una se confirma', async () => {
    const [a, b] = await Promise.all([vender(dueno, [{ animalId: A5, pesoKg: 350 }]), vender(admin, [{ animalId: A5, pesoKg: 350 }], {}, frigo)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await e.db.query(`SELECT count(*)::int AS n FROM venta_animal va JOIN venta v ON v.id = va.venta_id WHERE va.animal_id = $1 AND v.estado = 'confirmada'`, [A5])).rows[0].n).toBe(1);
  });
  it('repetir la venta con el mismo identificador no la duplica; otra persona con ese identificador es rechazada', async () => {
    const op = uuidv7();
    const a = await vender(dueno, [{ animalId: A6 }], { modalidad: 'total', precioUnitarioCentavos: null, precioTotalCentavos: 300_000_000, transporte: { entrega: 'en_finca' } }, vecino, op);
    const b = await vender(dueno, [{ animalId: A6 }], { modalidad: 'total', precioUnitarioCentavos: null, precioTotalCentavos: 300_000_000, transporte: { entrega: 'en_finca' } }, vecino, op);
    expect(a.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, repetida: true });
    expect((await vender(admin, [{ animalId: A6 }], {}, vecino, op)).body.error).toBe('operacion_ajena');
    expect((await e.db.query('SELECT count(*)::int AS n FROM venta WHERE operation_id = $1', [op])).rows[0].n).toBe(1);
  });
});

describe('Cancelación e inmutabilidad', () => {
  it('una programada se cancela con motivo y libera los animales; una confirmada no se cancela', async () => {
    const A7 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9107', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
    const p = await api(e, 'POST', `/fincas/${f1}/ventas`, dueno.token, { operationId: uuidv7(), accion: 'programar', terceroId: vecino, fechaPrevista: hoy(), animales: [{ animalId: A7 }] });
    expect((await api(e, 'POST', `/ventas/${p.body.id}/cancelar`, dueno.token, { version: 1, motivo: 'El comprador desistió' })).status).toBe(200);
    expect((await api(e, 'GET', `/ventas/${p.body.id}`, dueno.token)).body).toMatchObject({ estado: 'cancelada', cancelacionMotivo: 'El comprador desistió' });
    expect((await api(e, 'POST', `/fincas/${f1}/ventas`, dueno.token, { operationId: uuidv7(), accion: 'programar', terceroId: vecino, fechaPrevista: hoy(), animales: [{ animalId: A7 }] })).status).toBe(201);
    expect((await api(e, 'POST', `/ventas/${programada}/cancelar`, dueno.token, { version: 2, motivo: 'Probar' })).body.error).toBe('venta_cerrada');
  });
  it('la base de datos impide modificar o borrar ventas confirmadas y su valor', async () => {
    await expect(e.db.query(`UPDATE venta SET total_animales_centavos = 1, version = version + 1 WHERE id = $1`, [programada])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM venta WHERE id = $1', [programada])).rejects.toThrow();
    await expect(e.db.query('UPDATE venta_animal SET precio_centavos = 1 WHERE venta_id = $1', [programada])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM venta_animal WHERE venta_id = $1', [programada])).rejects.toThrow();
  });
});
