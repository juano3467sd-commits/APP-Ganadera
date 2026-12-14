/** Fase 3 · Costos (§14): registro con destino y clase, reparto por animales, peso o lotes, participación de propietarios, resumen sin duplicar consumos, anulación, permisos e idempotencia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L1: string, L2: string, A1: string, A2: string, A3: string, A4: string;
let ana: string, beto: string;
const c = {} as Record<'jornal' | 'sal' | 'contador' | 'impuesto' | 'droga' | 'flete', string>;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const base = { clase: 'directo', categoria: 'mano_obra', descripcion: 'Jornal de vaquería' };
const costo = (u: Usuario, d: Record<string, unknown>, operationId = uuidv7()) =>
  api(e, 'POST', `/fincas/${f1}/costos`, u.token, { operationId, fecha: hoy(), ...base, ...d });
const resumen = async (u = dueno) => api(e, 'GET', `/fincas/${f1}/costos/resumen?desde=${hoy()}&hasta=${hoy()}`, u.token);
const repartoDe = async (costoId: string) =>
  new Map((await e.db.query('SELECT animal_id, monto_centavos FROM costo_distribucion WHERE costo_id = $1', [costoId])).rows.map((r) => [r.animal_id, Number(r.monto_centavos)]));

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño costos');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'C1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  const alta = async (ide: string) => (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  [A1, A2, A3, A4] = [await alta('7101'), await alta('7102'), await alta('7103'), await alta('7104')];
  L1 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'CE1', nombre: 'Ceba 1', sistema: 'ceba' })).body.id;
  L2 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'CR1', nombre: 'Cría 1', sistema: 'cria' })).body.id;
  await api(e, 'POST', `/lotes/${L1}/animales`, dueno.token, { animalIds: [A1, A2, A3], ocurridoEn: '2026-02-01T12:00:00Z' });
  await api(e, 'POST', `/lotes/${L2}/animales`, dueno.token, { animalIds: [A4], ocurridoEn: '2026-02-01T12:00:00Z' });
  for (const [a, kg] of [[A1, 300], [A2, 200], [A3, 500]] as const) await api(e, 'POST', `/animales/${a}/pesajes`, dueno.token, { kg, ocurridoEn: '2026-03-01T12:00:00Z' });
});
afterAll(async () => e?.cerrar());

describe('Permisos', () => {
  it('veterinario y operario no registran ni ven costos; otra cuenta → 404', async () => {
    for (const u of [vet, operario]) {
      expect((await costo(u, { montoCentavos: 1000, destino: 'finca' })).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/costos`, u.token)).status).toBe(403);
      expect((await resumen(u)).status).toBe(403);
      expect((await api(e, 'GET', `/animales/${A1}/costos`, u.token)).status).toBe(403);
      expect((await api(e, 'GET', `/fincas/${f1}/participacion`, u.token)).status).toBe(403);
    }
    expect((await costo(otro, { montoCentavos: 1000, destino: 'finca' })).status).toBe(404);
    expect((await api(e, 'GET', `/animales/${A1}/costos`, otro.token)).status).toBe(404);
  });
});

describe('Participación de propietarios', () => {
  it('valida porcentajes; por montos deriva el porcentaje; queda la vigente y el historial', async () => {
    const mal = await api(e, 'POST', `/fincas/${f1}/participacion`, dueno.token, { vigenteDesde: '2026-01-01', participantes: [{ nombre: 'Ana', porcentaje: 60 }, { nombre: 'Beto', porcentaje: 30 }] });
    expect(mal.status).toBe(422);
    expect(mal.body.error).toBe('participacion_invalida');
    expect((await api(e, 'POST', `/fincas/${f1}/participacion`, dueno.token, { vigenteDesde: '2026-01-01', participantes: [{ nombre: 'Ana', porcentaje: 60 }, { nombre: 'Beto', montoCentavos: 100 }] })).status).toBe(422);
    const ok = await api(e, 'POST', `/fincas/${f1}/participacion`, dueno.token, {
      vigenteDesde: '2026-01-01', motivo: 'Aportes iniciales', participantes: [{ nombre: 'Ana', montoCentavos: 6_000_000_00 }, { nombre: 'Beto', montoCentavos: 4_000_000_00 }],
    });
    expect(ok.status).toBe(201);
    expect(ok.body.porcentajes).toEqual([60, 40]);
    const g = (await api(e, 'GET', `/fincas/${f1}/participacion`, dueno.token)).body;
    expect(g.vigente.metodo).toBe('monto');
    expect(g.historial).toHaveLength(1);
    ana = g.vigente.participantes.find((p: { nombre: string }) => p.nombre === 'Ana').id;
    beto = g.vigente.participantes.find((p: { nombre: string }) => p.nombre === 'Beto').id;
  });
});

describe('Registro y reparto', () => {
  it('reparto por número de animales del lote: suma exacta al centavo', async () => {
    const r = await costo(dueno, { montoCentavos: 100000, destino: 'lote', loteId: L1, metodoDistribucion: 'animales', pagadoPorId: ana });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ animalesRepartidos: 3, repetida: false });
    c.jornal = r.body.id;
    const m = await repartoDe(c.jornal);
    expect([...m.values()].reduce((s, v) => s + v, 0)).toBe(100000);
    expect([...m.values()].sort()).toEqual([33333, 33333, 33334]);
  });
  it('reparto por peso usa el último pesaje; si falta un peso no lo inventa', async () => {
    const r = await costo(dueno, { categoria: 'suplemento', descripcion: 'Sal mineralizada', montoCentavos: 1_000_000, destino: 'lote', loteId: L1, metodoDistribucion: 'peso' });
    c.sal = r.body.id;
    const m = await repartoDe(c.sal);
    expect([m.get(A1), m.get(A2), m.get(A3)]).toEqual([300000, 200000, 500000]);
    const sinPeso = await costo(dueno, { montoCentavos: 1000, destino: 'finca', metodoDistribucion: 'peso' });
    expect(sinPeso.body.error).toBe('pesos_incompletos');
    expect(sinPeso.body.mensaje ?? sinPeso.body.message ?? '').toMatch(/1 de 4/);
  });
  it('reparto manual por lotes: porcentajes que suman 100 y luego por animal dentro de cada lote', async () => {
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'finca', metodoDistribucion: 'manual', repartoLotes: [{ loteId: L1, porcentaje: 50 }, { loteId: L2, porcentaje: 40 }] })).body.error).toBe('reparto_invalido');
    const r = await costo(dueno, {
      clase: 'indirecto', categoria: 'administracion', descripcion: 'Contador', montoCentavos: 500000, destino: 'finca', metodoDistribucion: 'manual', pagadoPorId: beto,
      repartoLotes: [{ loteId: L1, porcentaje: 60 }, { loteId: L2, porcentaje: 40 }],
    });
    expect(r.body.animalesRepartidos).toBe(4);
    c.contador = r.body.id;
    const m = await repartoDe(c.contador);
    expect(m.get(A4)).toBe(200000);
    expect(m.get(A1)! + m.get(A2)! + m.get(A3)!).toBe(300000);
  });
  it('costos sin reparto, de un animal y validaciones de destino, fecha y pagador', async () => {
    c.impuesto = (await costo(dueno, { clase: 'indirecto', categoria: 'impuestos', descripcion: 'Predial', montoCentavos: 200000, destino: 'empresa' })).body.id;
    c.droga = (await costo(dueno, { categoria: 'medicamento', descripcion: 'Antibiótico', montoCentavos: 50000, destino: 'animal', animalId: A1 })).body.id;
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'animal', animalId: A1, metodoDistribucion: 'animales' })).body.error).toBe('metodo_invalido');
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'lote' })).body.error).toBe('destino_incompleto');
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'finca', fecha: '2099-01-01' })).body.error).toBe('fecha_futura');
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'finca', pagadoPorId: uuidv7() })).body.error).toBe('pagador_invalido');
    expect((await costo(dueno, { montoCentavos: 1000, destino: 'sistema', sistema: 'levante', metodoDistribucion: 'animales' })).body.error).toBe('sin_animales');
  });
  it('repetir con el mismo identificador no duplica; otro usuario con ese identificador es rechazado', async () => {
    const op = uuidv7();
    const d = { categoria: 'transporte', descripcion: 'Flete', montoCentavos: 70000, destino: 'potrero' };
    const pot = (await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'P1', nombre: 'Potrero 1', areaHa: 5 })).body.id;
    const a = await costo(dueno, { ...d, potreroId: pot }, op);
    const b = await costo(dueno, { ...d, potreroId: pot }, op);
    expect(a.status).toBe(201);
    expect(b.body).toMatchObject({ id: a.body.id, repetida: true });
    const socio = await incorporar(e, dueno, [{ fincaId: f1, rol: 'administrador' }], 'Socia');
    expect((await costo(socio, { ...d, potreroId: pot }, op)).body.error).toBe('operacion_ajena');
    expect((await e.db.query('SELECT count(*)::int AS n FROM costo WHERE operation_id = $1', [op])).rows[0].n).toBe(1);
    c.flete = a.body.id;
  });
});

describe('Resumen, anulación y costo por animal', () => {
  it('el resumen suma costos registrados y consumos de alimentación sin duplicar, por categoría y lote, con la parte de cada propietario', async () => {
    const alim = (await api(e, 'POST', `/fincas/${f1}/alimentos`, dueno.token, { nombre: 'Concentrado costos', tipo: 'concentrado', unidad: 'kg', costoUnitarioCentavos: 200000 })).body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/alimentacion`, operario.token, { alcance: 'lote', loteId: L1, alimentoId: alim, cantidadTotal: 3, ocurridoEn: new Date().toISOString() })).status).toBe(201);
    const r = (await resumen()).body;
    const manual = 100000 + 1_000_000 + 500000 + 200000 + 50000 + 70000;
    expect(r).toMatchObject({ manualCentavos: manual, alimentacionCentavos: 600000, sanidadCentavos: 0, totalCentavos: manual + 600000, indirectoCentavos: 700000, sinRepartirCentavos: 200000 + 70000 });
    expect(r.directoCentavos + r.indirectoCentavos).toBe(r.totalCentavos);
    expect(r.porCategoria.find((x: { categoria: string }) => x.categoria === 'alimento').centavos).toBe(600000);
    expect(r.porLote.find((x: { codigo: string }) => x.codigo === 'CE1').centavos).toBe(100000 + 1_000_000 + 300000 + 600000);
    expect(r.porLote.find((x: { codigo: string }) => x.codigo === 'CR1').centavos).toBe(200000);
    const pa = r.propietarios.find((p: { nombre: string }) => p.nombre === 'Ana');
    expect(pa).toMatchObject({ porcentaje: 60, parteCentavos: manual * 0.6, pagadoCentavos: 100000, saldoCentavos: 100000 - manual * 0.6 });
    expect(r.propietarios.find((p: { nombre: string }) => p.nombre === 'Beto').pagadoCentavos).toBe(500000);
  });
  it('el costo de un animal junta su parte de cada reparto, lo directo y su alimentación', async () => {
    const r = (await api(e, 'GET', `/animales/${A1}/costos`, dueno.token)).body;
    const jornal = (await repartoDe(c.jornal)).get(A1)!;
    const contador = (await repartoDe(c.contador)).get(A1)!;
    expect(r.totalCentavos).toBe(jornal + 300000 + contador + 50000 + 200000);
    expect(r.detalle.filter((d: { origen: string }) => d.origen === 'alimentacion')).toHaveLength(1);
  });
  it('anular exige motivo, sale del resumen, no se repite y el costo sigue en la lista', async () => {
    expect((await api(e, 'POST', `/costos/${c.impuesto}/anular`, vet.token, { motivo: 'Error' })).status).toBe(403);
    expect((await api(e, 'POST', `/costos/${c.impuesto}/anular`, otro.token, { motivo: 'Error' })).status).toBe(404);
    expect((await api(e, 'POST', `/costos/${c.impuesto}/anular`, dueno.token, { motivo: 'Era de otra finca' })).status).toBe(200);
    expect((await api(e, 'POST', `/costos/${c.impuesto}/anular`, dueno.token, { motivo: 'Otra vez' })).status).toBe(409);
    expect((await resumen()).body.sinRepartirCentavos).toBe(70000);
    const l = (await api(e, 'GET', `/fincas/${f1}/costos`, dueno.token)).body.find((x: { id: string }) => x.id === c.impuesto);
    expect(l).toMatchObject({ estado: 'anulado', anulacionMotivo: 'Era de otra finca', destinoTexto: 'Empresa' });
  });
  it('la base de datos impide editar o borrar costos y repartos', async () => {
    await expect(e.db.query('UPDATE costo SET monto_centavos = 1 WHERE id = $1', [c.jornal])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM costo WHERE id = $1', [c.jornal])).rejects.toThrow();
    await expect(e.db.query('UPDATE costo_distribucion SET monto_centavos = 1 WHERE costo_id = $1', [c.jornal])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM participacion_propietario WHERE id = $1', [ana])).rejects.toThrow();
  });
});
