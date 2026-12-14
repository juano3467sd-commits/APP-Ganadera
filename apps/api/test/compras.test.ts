/** Fase 3 · Compras de animales (§15): valoración por kg, arroba o total, gastos repartidos, alta de animales todo o nada, idempotencia, permisos, anulación e integración con ceba y costos. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, admin: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string, vendedor: string;
let compraKg: string;
const animalesKg: string[] = [];
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const ayer = () => sumarDias(hoy(), -1);
const comprar = (u: Usuario, d: Record<string, unknown>, operationId = uuidv7()) =>
  api(e, 'POST', `/fincas/${f1}/compras-animales`, u.token, { operationId, fecha: ayer(), terceroId: vendedor, ...d });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña compras');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'K1');
  admin = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Administrador');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'CB1', nombre: 'Ceba compras', sistema: 'ceba' })).body.id;
});
afterAll(async () => e?.cerrar());

describe('Terceros', () => {
  it('la dirección crea vendedores; sin duplicados; veterinario y operario no ven ni crean; otra cuenta → 404', async () => {
    for (const u of [vet, operario]) {
      expect((await api(e, 'GET', `/fincas/${f1}/terceros`, u.token)).status).toBe(403);
      expect((await api(e, 'POST', `/fincas/${f1}/terceros`, u.token, { tipo: 'persona', nombre: 'Pedro' })).status).toBe(403);
    }
    expect((await api(e, 'GET', `/fincas/${f1}/terceros`, otro.token)).status).toBe(404);
    const t = await api(e, 'POST', `/fincas/${f1}/terceros`, admin.token, { tipo: 'intermediario', nombre: 'Ganados del Llano', telefono: '3001234567' });
    expect(t.status).toBe(201);
    vendedor = t.body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/terceros`, dueno.token, { tipo: 'intermediario', nombre: ' ganados del llano ' })).body.error).toBe('tercero_duplicado');
    expect((await api(e, 'GET', `/fincas/${f1}/terceros`, dueno.token)).body.map((x: { nombre: string }) => x.nombre)).toEqual(['Ganados del Llano']);
  });
});

describe('Registro de compras', () => {
  it('por kilogramo: crea los animales comprados con peso de ingreso, los ubica en el lote y reparte el transporte', async () => {
    const r = await comprar(admin, {
      modalidad: 'kg', precioUnitarioCentavos: 950000, transporteCentavos: 30_000_000, loteId: L, documento: 'FV-77',
      animales: [{ ide: '8101', sexo: 'M', pesoKg: 250 }, { ide: '8102', sexo: 'M', pesoKg: 300.5, castrado: true }],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ totalCentavos: 237_500_000 + 285_475_000 + 30_000_000, repetida: false, advertencias: [] });
    compraKg = r.body.id;
    animalesKg.push(...r.body.animales.map((a: { id: string }) => a.id));
    const a = (await api(e, 'GET', `/animales/${animalesKg[0]}`, dueno.token)).body;
    expect(a).toMatchObject({ origen: 'comprado', fechaIngreso: ayer(), estado: 'activo' });
    expect(a.ubicacion.loteCodigo).toBe('CB1');
    expect(a.ultimoPeso.kg).toBe(250);
    const alta = a.historial.find((h: { tipo: string }) => h.tipo === 'alta');
    expect(alta.datos).toEqual({ origen: 'comprado', compraId: compraKg });
    expect(JSON.stringify(a.historial)).not.toMatch(/precio|centavos/i);
    const det = (await api(e, 'GET', `/compras-animales/${compraKg}`, dueno.token)).body;
    expect(det.detalle.map((d: { precioCentavos: number }) => d.precioCentavos)).toEqual([237_500_000, 285_475_000]);
    expect(det.detalle.reduce((s: number, d: { gastosCentavos: number }) => s + d.gastosCentavos, 0)).toBe(30_000_000);
    expect(det).toMatchObject({ vendedor: 'Ganados del Llano', modalidad: 'kg', animales: 2, pesoTotalKg: 550.5, lote: 'CB1', puedeAnular: true });
    expect((await api(e, 'GET', `/compras-animales/${compraKg}`, admin.token)).body.puedeAnular).toBe(false);
  });
  it('por arroba y por precio total; un animal sin IDE se registra con advertencia y no entra al lote', async () => {
    const ar = await comprar(dueno, { modalidad: 'arroba', precioUnitarioCentavos: 12_000_000, animales: [{ ide: '8103', sexo: 'H', pesoKg: 250 }] });
    expect(ar.body.totalCentavos).toBe(240_000_000);
    const tot = await comprar(dueno, { modalidad: 'total', precioTotalCentavos: 300_000_000, loteId: L, animales: [{ ide: '8104', sexo: 'M' }, { sexo: 'M', idv: 'Chapeta roja 12' }] });
    expect(tot.status).toBe(201);
    expect(tot.body.advertencias[0]).toMatch(/1 animal sin IDE/);
    const det = (await api(e, 'GET', `/compras-animales/${tot.body.id}`, dueno.token)).body;
    expect(det.detalle.map((d: { precioCentavos: number }) => d.precioCentavos)).toEqual([150_000_000, 150_000_000]);
    const sinIde = (await api(e, 'GET', `/animales/${tot.body.animales[1].id}`, dueno.token)).body;
    expect(sinIde.ubicacion).toBeNull();
  });
  it('validaciones: pesos faltantes con precio por kg, precio mal indicado, fecha futura, IDE repetido o ya existente (nada queda a medias)', async () => {
    expect((await comprar(dueno, { modalidad: 'kg', precioUnitarioCentavos: 900000, animales: [{ ide: '8201', sexo: 'M', pesoKg: 200 }, { ide: '8202', sexo: 'M' }] })).body.error).toBe('valoracion_invalida');
    expect((await comprar(dueno, { modalidad: 'total', precioTotalCentavos: 1000, precioUnitarioCentavos: 5, animales: [{ ide: '8203', sexo: 'M' }] })).body.error).toBe('precio_invalido');
    expect((await comprar(dueno, { modalidad: 'total', precioTotalCentavos: 1000, fecha: sumarDias(hoy(), 2), animales: [{ ide: '8204', sexo: 'M' }] })).body.error).toBe('fecha_futura');
    expect((await comprar(dueno, { modalidad: 'total', precioTotalCentavos: 1000, animales: [{ ide: '8205', sexo: 'M' }, { ide: '8205', sexo: 'H' }] })).body.error).toBe('ide_repetido');
    const dup = await comprar(dueno, { modalidad: 'total', precioTotalCentavos: 1000, animales: [{ ide: '8206', sexo: 'M' }, { ide: '8101', sexo: 'M' }] });
    expect(dup.status).toBe(409);
    expect(dup.body.mensaje ?? dup.body.message).toMatch(/Animal 2 \(IDE 8101\)/);
    const n = await e.db.query(`SELECT count(*)::int AS n FROM animal WHERE ide IN ('8201','8203','8204','8205','8206')`);
    expect(n.rows[0].n).toBe(0);
  });
  it('permisos: veterinario y operario no compran ni ven compras; otra cuenta → 404', async () => {
    for (const u of [vet, operario]) {
      expect((await comprar(u, { modalidad: 'total', precioTotalCentavos: 1000, animales: [{ ide: '8301', sexo: 'M' }] })).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/compras-animales`, u.token)).status).toBe(403);
      expect((await api(e, 'GET', `/compras-animales/${compraKg}`, u.token)).status).toBe(403);
    }
    expect((await comprar(otro, { modalidad: 'total', precioTotalCentavos: 1000, animales: [{ ide: '8302', sexo: 'M' }] })).status).toBe(404);
    expect((await api(e, 'GET', `/compras-animales/${compraKg}`, otro.token)).status).toBe(404);
  });
  it('repetir la compra con el mismo identificador no duplica animales ni compra; otra persona con ese identificador es rechazada', async () => {
    const op = uuidv7();
    const d = { modalidad: 'total', precioTotalCentavos: 50_000_000, animales: [{ ide: '8401', sexo: 'H' }] };
    const a = await comprar(dueno, d, op);
    const b = await comprar(dueno, d, op);
    expect(b.body).toMatchObject({ id: a.body.id, repetida: true, totalCentavos: 50_000_000 });
    expect(b.body.animales).toEqual(a.body.animales);
    expect((await comprar(admin, d, op)).body.error).toBe('operacion_ajena');
    expect((await e.db.query(`SELECT count(*)::int AS n FROM animal WHERE ide = '8401'`)).rows[0].n).toBe(1);
  });
});

describe('Integración con ceba y costos', () => {
  it('la ceba toma el costo de compra sin duplicarlo; el costo del animal muestra su adquisición; el resumen la muestra aparte', async () => {
    const c = await api(e, 'POST', `/animales/${animalesKg[0]}/ceba`, dueno.token, { operationId: uuidv7(), ocurridoEn: new Date().toISOString(), sistemaAlimentacion: 'pastoreo', origen: 'compra' });
    expect(c.status).toBe(201);
    const det = (await api(e, 'GET', `/compras-animales/${compraKg}`, dueno.token)).body.detalle[0];
    const ficha = (await api(e, 'GET', `/animales/${animalesKg[0]}/ceba`, dueno.token)).body;
    expect(ficha.activo.precioCompraCentavos).toBe(det.costoCentavos);
    expect((await e.db.query('SELECT precio_compra_centavos FROM ceba_ciclo WHERE animal_id = $1', [animalesKg[0]])).rows[0].precio_compra_centavos).toBeNull();
    const k = (await api(e, 'GET', `/animales/${animalesKg[0]}/costos`, dueno.token)).body;
    expect(k.adquisicion).toMatchObject({ compraId: compraKg, vendedor: 'Ganados del Llano', totalCentavos: det.costoCentavos });
    expect(k.totalCentavos).toBe(0);
    const r = (await api(e, 'GET', `/fincas/${f1}/costos/resumen?desde=${ayer()}&hasta=${hoy()}`, dueno.token)).body;
    expect(r.comprasAnimalesCentavos).toBe(552_975_000 + 240_000_000 + 300_000_000 + 50_000_000);
    expect(r.totalCentavos).toBe(0);
  });
});

describe('Anulación', () => {
  it('el administrador no anula; un animal con historia propia lo impide; una compra limpia se anula y sus animales quedan inactivos sin borrarse', async () => {
    expect((await api(e, 'POST', `/compras-animales/${compraKg}/anular`, admin.token, { motivo: 'Error de digitación' })).status).toBe(403);
    const bloq = await api(e, 'POST', `/compras-animales/${compraKg}/anular`, dueno.token, { motivo: 'Error de digitación' });
    expect(bloq.status).toBe(409);
    expect(bloq.body.error).toBe('animales_con_historia');
    const op = uuidv7();
    const nueva = await comprar(dueno, { modalidad: 'kg', precioUnitarioCentavos: 900000, loteId: L, animales: [{ ide: '8501', sexo: 'M', pesoKg: 280 }] }, op);
    const ok = await api(e, 'POST', `/compras-animales/${nueva.body.id}/anular`, dueno.token, { motivo: 'Se registró en la finca equivocada' });
    expect(ok.body).toEqual({ ok: true, animales: 1 });
    const a = (await api(e, 'GET', `/animales/${nueva.body.animales[0].id}`, dueno.token)).body;
    expect(a).toMatchObject({ estado: 'otro', estadoMotivo: 'Compra anulada: Se registró en la finca equivocada' });
    expect(a.ubicacion).toBeNull();
    expect((await api(e, 'POST', `/compras-animales/${nueva.body.id}/anular`, dueno.token, { motivo: 'Otra vez' })).status).toBe(409);
    const lista = (await api(e, 'GET', `/fincas/${f1}/compras-animales`, dueno.token)).body;
    expect(lista.find((x: { id: string }) => x.id === nueva.body.id)).toMatchObject({ estado: 'anulada', anulacionMotivo: 'Se registró en la finca equivocada' });
  });
  it('la base de datos impide editar o borrar compras y su detalle', async () => {
    await expect(e.db.query('UPDATE compra_animales SET total_animales_centavos = 1 WHERE id = $1', [compraKg])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM compra_animales WHERE id = $1', [compraKg])).rejects.toThrow();
    await expect(e.db.query('UPDATE compra_animal_detalle SET precio_centavos = 1 WHERE compra_id = $1', [compraKg])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM tercero WHERE id = $1', [vendedor])).rejects.toThrow();
  });
});
