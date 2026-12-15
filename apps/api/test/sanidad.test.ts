/** Fase 2 · Sanidad (§11, §11.1). Aceptación 6 (tratamiento de lote → evento por animal), permisos, retiros, restricciones e idempotencia. */
import { diaLocal } from '@ganadera/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, operario2: Usuario, otro: Usuario;
let f1: string, f2: string;
const a: string[] = [];
let L1: string, Lf2: string, animalF2: string;
const ahora = () => new Date().toISOString();
// Instante a las 00:30 de Colombia de ese día: su fecha (slice) coincide con el día de la finca a cualquier hora en que corra la prueba.
const haceDias = (n: number) => `${diaLocal(new Date(Date.now() - n * 86_400_000), 'America/Bogota')}T05:30:00Z`;
/** Fecha de nacimiento relativa a hoy: las pruebas de edad no dependen del día en que se ejecutan. */
const nacidoHaceMeses = (m: number) => haceDias(Math.round(m * 30.4375)).slice(0, 10);

async function restricciones(id: string, token = dueno.token) { return (await api(e, 'GET', `/animales/${id}/restricciones`, token)).body; }
async function historial(id: string) { return (await api(e, 'GET', `/animales/${id}`, dueno.token)).body; }

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño sanidad');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'S1');
  f2 = await crearFinca(e, dueno, 'S2');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  operario2 = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario dos');
  const datos = [
    { ide: '7010', sexo: 'H', fechaNacimiento: nacidoHaceMeses(5) },
    { ide: '7020', sexo: 'H', fechaNacimiento: nacidoHaceMeses(30) },
    { ide: '7030', sexo: 'M', fechaNacimiento: nacidoHaceMeses(21) },
    { ide: '7040', sexo: 'M' },
  ];
  for (const d of datos) {
    const r = await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ...d, origen: 'inventario_inicial', fechaIngreso: haceDias(1).slice(0, 10), pesoIngresoKg: 250 });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    a.push(r.body.id);
  }
  L1 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'L1', nombre: 'Uno', sistema: 'cria' })).body.id;
  await api(e, 'POST', `/lotes/${L1}/animales`, dueno.token, { animalIds: [a[0], a[1], a[2]], ocurridoEn: ahora() });
  Lf2 = (await api(e, 'POST', `/fincas/${f2}/lotes`, dueno.token, { codigo: 'LX', nombre: 'Otra finca', sistema: 'ceba' })).body.id;
  animalF2 = (await api(e, 'POST', `/fincas/${f2}/animales`, dueno.token, { ide: '7990', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: '2026-01-01' })).body.id;
});
afterAll(async () => e?.cerrar());

describe('Aceptación 6: un tratamiento de lote genera un evento individual por animal', () => {
  let id: string;
  it('el operario registra una desparasitación del lote con dos medicamentos', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, {
      tipo: 'desparasitacion', alcance: 'lote', loteId: L1, ocurridoEn: ahora(), responsable: 'Operario', profesional: 'Dra. Vet',
      medicamentos: [
        { nombreComercial: 'Ivermectina 1 %', principioActivo: 'Ivermectina', dosis: '1 ml / 50 kg', via: 'subcutanea', retiroCarneDias: 35 },
        { nombreComercial: 'Vitamina ADE', dosis: '5 ml', via: 'intramuscular', retiroCarneDias: 10, retiroLecheDias: 3 },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body.animales).toBe(3);
    id = r.body.id;
  });
  it('cada animal del lote tiene su evento de sanidad en el historial; el que no está en el lote no', async () => {
    for (const x of [a[0]!, a[1]!, a[2]!]) {
      const h = await historial(x);
      const ev = h.historial.filter((v: any) => v.tipo === 'sanidad');
      expect(ev).toHaveLength(1);
      expect(ev[0].datos).toMatchObject({ registroId: id, tipoSanitario: 'desparasitacion', loteCodigo: 'L1', animalesEnRegistro: 3 });
      expect(ev[0].datos.medicamentos).toHaveLength(2);
    }
    expect((await historial(a[3]!)).historial.filter((v: any) => v.tipo === 'sanidad')).toHaveLength(0);
    const n = await e.admin.query("SELECT count(*)::int AS n FROM evento_animal WHERE tipo = 'sanidad' AND datos->>'registroId' = $1", [id]);
    expect(n.rows[0].n).toBe(3);
  });
  it('el retiro es el mayor de los medicamentos, contado desde el día de aplicación', async () => {
    const d = (await api(e, 'GET', `/sanidad/${id}`, dueno.token)).body;
    const hoy = d.diaAplicacion as string;
    const mas = (n: number) => { const x = new Date(`${hoy}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    expect(d.retiroCarneHasta).toBe(mas(35));
    expect(d.retiroLecheHasta).toBe(mas(3));
    expect(d.animales).toHaveLength(3);
    const r = await restricciones(a[0]!);
    expect(r.restringido).toBe(true);
    expect(r.restricciones.map((x: any) => x.tipo).sort()).toEqual(['retiro_carne', 'retiro_leche']);
    expect((await restricciones(a[3]!)).restringido).toBe(false);
  });
  it('lo aplicado no se modifica ni se borra en la base de datos', async () => {
    await expect(e.db.query("UPDATE registro_sanitario SET diagnostico = 'x' WHERE id = $1", [id])).rejects.toThrow(/no se modifican/);
    await expect(e.db.query('DELETE FROM registro_sanitario WHERE id = $1', [id])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM registro_animal WHERE registro_id = $1', [id])).rejects.toThrow();
    await expect(e.db.query("UPDATE registro_medicamento SET dosis = '9' WHERE registro_id = $1", [id])).rejects.toThrow();
  });
  it('anular: otro operario no puede; el autor sí, con motivo; los eventos quedan corregidos y el retiro deja de aplicar', async () => {
    const v = (await api(e, 'GET', `/sanidad/${id}`, dueno.token)).body.version;
    expect((await api(e, 'POST', `/sanidad/${id}/anular`, operario2.token, { version: v, motivo: 'No fue así' })).status).toBe(403);
    const r = await api(e, 'POST', `/sanidad/${id}/anular`, operario.token, { version: v, motivo: 'Registrado en el lote equivocado' });
    expect(r.status).toBe(200);
    expect((await restricciones(a[0]!)).restringido).toBe(false);
    const h = await historial(a[1]!);
    expect(h.historial.some((v2: any) => v2.tipo === 'correccion' && v2.datos.anulado)).toBe(true);
    expect((await api(e, 'POST', `/sanidad/${id}/anular`, dueno.token, { version: v + 1, motivo: 'otra vez' })).status).toBe(409);
    await expect(e.db.query("UPDATE registro_sanitario SET estado = 'vigente' WHERE id = $1", [id])).rejects.toThrow(/anulado/);
    const lista = (await api(e, 'GET', `/fincas/${f1}/sanidad`, dueno.token)).body;
    expect(lista.find((x: any) => x.id === id)).toBeUndefined();
    expect((await api(e, 'GET', `/fincas/${f1}/sanidad?incluirAnulados=true`, dueno.token)).body.find((x: any) => x.id === id).estado).toBe('anulado');
  });
});

describe('Permisos sanitarios', () => {
  it('otra cuenta no ve ni registra (404); un lote de otra finca no sirve (404)', async () => {
    expect((await api(e, 'GET', `/fincas/${f1}/sanidad`, otro.token)).status).toBe(404);
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, otro.token, { tipo: 'vacuna', alcance: 'individual', animalIds: [a[0]], ocurridoEn: ahora() })).status).toBe(404);
    expect((await api(e, 'GET', `/animales/${a[0]}/restricciones`, otro.token)).status).toBe(404);
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { tipo: 'vacuna', alcance: 'lote', loteId: Lf2, ocurridoEn: ahora() })).status).toBe(404);
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { tipo: 'vacuna', alcance: 'seleccion', animalIds: [a[0], animalF2], ocurridoEn: ahora() })).status).toBe(404);
    // El veterinario de f1 no tiene acceso a f2.
    expect((await api(e, 'GET', `/fincas/${f2}/sanidad`, vet.token)).status).toBe(404);
  });
  it('quien no puede consultar finanzas no registra ni ve costos (§5.1)', async () => {
    const conCosto = { tipo: 'vacuna', alcance: 'individual', animalIds: [a[3]], ocurridoEn: ahora(), medicamentos: [{ nombreComercial: 'Aftosa', costoCentavos: 350000 }] };
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, vet.token, conCosto)).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, conCosto)).status).toBe(403);
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, conCosto);
    expect(r.status).toBe(201);
    expect((await api(e, 'GET', `/sanidad/${r.body.id}`, dueno.token)).body.medicamentos[0].costoCentavos).toBe(350000);
    const vista = (await api(e, 'GET', `/sanidad/${r.body.id}`, vet.token)).body;
    expect(vista.medicamentos[0]).not.toHaveProperty('costoCentavos');
    const h = (await api(e, 'GET', `/animales/${a[3]}`, operario.token)).body.historial.find((v: any) => v.tipo === 'sanidad');
    expect(JSON.stringify(h)).not.toContain('350000');
  });
  it('el catálogo y los protocolos los edita el veterinario o la dirección; el operario solo los consulta', async () => {
    const prod = { nombreComercial: 'Oxitetraciclina LA', principioActivo: 'Oxitetraciclina', presentacion: 'Frasco 100 ml', via: 'intramuscular', retiroCarneDias: 28, retiroLecheDias: 7 };
    expect((await api(e, 'POST', `/fincas/${f1}/productos-veterinarios`, operario.token, prod)).status).toBe(403);
    const r = await api(e, 'POST', `/fincas/${f1}/productos-veterinarios`, vet.token, prod);
    expect(r.status).toBe(201);
    expect((await api(e, 'POST', `/fincas/${f1}/productos-veterinarios`, dueno.token, prod)).body.error).toBe('producto_duplicado');
    expect((await api(e, 'GET', `/fincas/${f1}/productos-veterinarios`, operario.token)).body.map((p: any) => p.nombreComercial)).toContain('Oxitetraciclina LA');
    expect((await api(e, 'POST', `/fincas/${f1}/protocolos-sanitarios`, operario.token, { nombre: 'Prueba', tipo: 'vacuna' })).status).toBe(403);
  });
  it('con varios retiros vigentes rige el que termina más tarde (una restricción por tipo)', async () => {
    const base = { tipo: 'tratamiento', alcance: 'individual', animalIds: [a[3]], ocurridoEn: ahora() };
    await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { ...base, medicamentos: [{ nombreComercial: 'Corto', retiroCarneDias: 5 }] });
    const largo = await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { ...base, medicamentos: [{ nombreComercial: 'Largo', retiroCarneDias: 40 }] });
    const r = (await restricciones(a[3]!)).restricciones.filter((x: any) => x.tipo === 'retiro_carne');
    expect(r).toHaveLength(1);
    expect(r[0].referenciaId).toBe(largo.body.id);
    expect(r[0].hasta).toBe(largo.body.retiroCarneHasta);
  });
  it('un registro con producto del catálogo copia sus datos y su retiro', async () => {
    const p = (await api(e, 'GET', `/fincas/${f1}/productos-veterinarios`, vet.token)).body.find((x: any) => x.nombreComercial === 'Oxitetraciclina LA');
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, vet.token, {
      tipo: 'tratamiento', alcance: 'individual', animalIds: [a[2]], ocurridoEn: ahora(), diagnostico: 'Neumonía (indicado por la veterinaria)',
      medicamentos: [{ productoId: p.id, dosis: '20 mg/kg', loteProducto: 'L-778', vencimiento: '2020-01-31' }],
    });
    expect(r.status).toBe(201);
    expect(r.body.advertencias[0]).toMatch(/vencido.*31\/01\/2020/);
    const d = (await api(e, 'GET', `/sanidad/${r.body.id}`, vet.token)).body;
    expect(d.medicamentos[0]).toMatchObject({ nombreComercial: 'Oxitetraciclina LA', principioActivo: 'Oxitetraciclina', via: 'intramuscular', retiroCarneDias: 28, retiroLecheDias: 7, dosis: '20 mg/kg' });
    expect(d.advertencias).toHaveLength(1);
    // Cambiar el catálogo no altera la historia.
    await api(e, 'PATCH', `/fincas/${f1}/productos-veterinarios/${p.id}`, vet.token, { version: p.version, retiroCarneDias: 1 });
    expect((await api(e, 'GET', `/sanidad/${r.body.id}`, vet.token)).body.medicamentos[0].retiroCarneDias).toBe(28);
  });
  it('un animal sin IDE o inactivo no admite registros sanitarios', async () => {
    const sin = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { sexo: 'M', origen: 'comprado', fechaIngreso: '2026-01-01' })).body.id;
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { tipo: 'vacuna', alcance: 'individual', animalIds: [sin], ocurridoEn: ahora() });
    expect(r.body.error).toBe('animal_sin_ide');
    const individualDoble = await api(e, 'POST', `/fincas/${f1}/sanidad`, dueno.token, { tipo: 'vacuna', alcance: 'individual', animalIds: [a[0], a[1]], ocurridoEn: ahora() });
    expect(individualDoble.body.error).toBe('alcance_invalido');
  });
});

describe('Enfermedades sospechadas y confirmadas', () => {
  let id: string;
  it('el operario registra una sospecha pero no puede confirmarla', async () => {
    expect((await api(e, 'POST', `/animales/${a[1]}/enfermedades`, operario.token, { nombre: 'Mastitis', estado: 'confirmada', detectadaEn: ahora() })).status).toBe(403);
    const r = await api(e, 'POST', `/animales/${a[1]}/enfermedades`, operario.token, { nombre: 'Mastitis', detectadaEn: haceDias(1) });
    expect(r.status).toBe(201);
    id = r.body.id;
    const rs = await restricciones(a[1]!, operario.token);
    expect(rs.restricciones.find((x: any) => x.tipo === 'enfermedad_activa').mensaje).toMatch(/sospechada: Mastitis/);
    const enf = (await api(e, 'GET', `/animales/${a[1]}/sanidad`, operario.token)).body.enfermedades[0];
    expect((await api(e, 'PATCH', `/enfermedades/${id}`, operario.token, { version: enf.version, estado: 'confirmada', fecha: ahora() })).status).toBe(403);
  });
  it('la veterinaria confirma y luego la da por resuelta; cada paso queda en el historial', async () => {
    const c = await api(e, 'PATCH', `/enfermedades/${id}`, vet.token, { version: 1, estado: 'confirmada', fecha: ahora() });
    expect(c.status).toBe(200);
    expect(c.body.estado).toBe('confirmada');
    expect((await api(e, 'PATCH', `/enfermedades/${id}`, vet.token, { version: c.body.version, estado: 'descartada', fecha: ahora() })).body.error).toBe('transicion_invalida');
    const r = await api(e, 'PATCH', `/enfermedades/${id}`, vet.token, { version: c.body.version, estado: 'resuelta', fecha: ahora(), observaciones: 'Alta clínica' });
    expect(r.status).toBe(200);
    expect((await restricciones(a[1]!)).restricciones.some((x: any) => x.tipo === 'enfermedad_activa')).toBe(false);
    const ev = (await historial(a[1]!)).historial.filter((v: any) => v.tipo === 'enfermedad').map((v: any) => v.datos.estado);
    expect(ev.sort()).toEqual(['confirmada', 'resuelta', 'sospechada']);
    await expect(e.db.query("UPDATE enfermedad_animal SET estado = 'confirmada' WHERE id = $1", [id])).rejects.toThrow(/cerrada/);
  });
  it('un tratamiento puede abrir una enfermedad por animal y queda pendiente hasta finalizarlo', async () => {
    const fin = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, vet.token, {
      tipo: 'enfermedad', alcance: 'seleccion', animalIds: [a[0], a[3]], ocurridoEn: ahora(), fechaFinTratamiento: fin,
      enfermedad: { nombre: 'Anaplasmosis', estado: 'confirmada' },
    });
    expect(r.status).toBe(201);
    const tipos = (await restricciones(a[3]!)).restricciones.map((x: any) => x.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['enfermedad_activa', 'tratamiento_pendiente']));
    const v = (await api(e, 'GET', `/sanidad/${r.body.id}`, vet.token)).body.version;
    expect((await api(e, 'POST', `/sanidad/${r.body.id}/finalizar`, operario.token, { version: v })).status).toBe(200);
    expect((await restricciones(a[3]!)).restricciones.map((x: any) => x.tipo)).not.toContain('tratamiento_pendiente');
  });
});

describe('Protocolos por edad, sexo, categoría y sistema', () => {
  let p: any;
  it('los candidatos cumplen los criterios; sin fecha de nacimiento no se presume la edad', async () => {
    p = (await api(e, 'POST', `/fincas/${f1}/protocolos-sanitarios`, vet.token, {
      nombre: 'Brucelosis hembras 3 a 8 meses', tipo: 'vacuna', criterios: { sexo: 'H', edadMinMeses: 3, edadMaxMeses: 8, sistemas: ['cria'] },
      productos: [{ nombreComercial: 'Cepa 19', dosis: 'Según etiqueta', via: 'subcutanea' }], frecuenciaDias: 365,
    })).body;
    expect(p.id).toBeTruthy();
    const c = (await api(e, 'GET', `/protocolos-sanitarios/${p.id}/candidatos`, operario.token)).body;
    // Solo 7010 (hembra de 5 meses en lote de cría): 7020 supera la edad y los machos no aplican.
    expect(c.animales.map((x: any) => x.ide)).toEqual(['7010']);
    expect(c.excluidos).toBe(3);
    const h = (await api(e, 'POST', `/fincas/${f1}/protocolos-sanitarios`, vet.token, { nombre: 'Machos mayores de 12 meses', tipo: 'vacuna', criterios: { sexo: 'M', edadMinMeses: 12 } })).body;
    const ch = (await api(e, 'GET', `/protocolos-sanitarios/${h.id}/candidatos`, vet.token)).body;
    expect(ch.animales.map((x: any) => x.ide)).toEqual(['7030']);
    expect(ch.sinFechaNacimiento).toBe(1); // 7040 no tiene fecha: se informa, no se presume
  });
  it('protocolo sin restricción de edad: aplicar con el protocolo actualiza la próxima fecha', async () => {
    const q = (await api(e, 'POST', `/fincas/${f1}/protocolos-sanitarios`, dueno.token, { nombre: 'Aftosa hembras de cría', tipo: 'vacuna', criterios: { sexo: 'H', sistemas: ['cria'] }, frecuenciaDias: 180 })).body;
    let c = (await api(e, 'GET', `/protocolos-sanitarios/${q.id}/candidatos?loteId=${L1}`, operario.token)).body;
    expect(c.animales.map((x: any) => x.ide)).toEqual(['7010', '7020']);
    expect(c.animales.every((x: any) => x.pendiente)).toBe(true);
    const r = await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, { tipo: 'vacuna', alcance: 'seleccion', loteId: L1, animalIds: [a[0], a[1]], protocoloId: q.id, ocurridoEn: ahora() });
    expect(r.status).toBe(201);
    c = (await api(e, 'GET', `/protocolos-sanitarios/${q.id}/candidatos?loteId=${L1}`, operario.token)).body;
    expect(c.animales.every((x: any) => !x.pendiente && x.ultimaAplicacion === c.hoy)).toBe(true);
    const mas = new Date(`${c.hoy}T00:00:00Z`); mas.setUTCDate(mas.getUTCDate() + 180);
    expect(c.animales[0].proximaFecha).toBe(mas.toISOString().slice(0, 10));
  });
});

describe('Aceptación 10 y offline: un reintento no duplica el registro sanitario', () => {
  it('en línea: el mismo operationId devuelve el mismo registro, también en envíos simultáneos', async () => {
    const op = uuidv7();
    const body = { operationId: op, tipo: 'vitamina', alcance: 'lote', loteId: L1, ocurridoEn: ahora(), medicamentos: [{ nombreComercial: 'Complejo B' }] };
    const [x, y] = await Promise.all([api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, body), api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, body)]);
    expect(x.status).toBe(201); expect(y.status).toBe(201);
    expect(x.body.id).toBe(y.body.id);
    const z = await api(e, 'POST', `/fincas/${f1}/sanidad`, operario.token, body);
    expect(z.body).toMatchObject({ id: x.body.id, repetida: true, animales: 3 });
    const n = await e.admin.query('SELECT count(*)::int AS n FROM registro_sanitario WHERE operation_id = $1', [op]);
    expect(n.rows[0].n).toBe(1);
  });
  it('sin conexión: la operación sanidad.registrar conserva la fecha real y no se duplica al reintentar', async () => {
    const operacion = {
      operationId: uuidv7(), tipo: 'sanidad.registrar', fincaId: f1, ocurridoEn: haceDias(2), registradoEn: haceDias(2),
      payload: { id: uuidv7(), tipo: 'herida_curacion', alcance: 'individual', animalIds: [a[2]], observaciones: 'Herida en pata trasera', medicamentos: [{ nombreComercial: 'Cicatrizante en aerosol', via: 'topica' }] },
    };
    const r1 = (await api(e, 'POST', '/sync/push', operario.token, { operaciones: [operacion] })).body.resultados[0];
    expect(r1).toMatchObject({ estado: 'aplicada', repetida: false, entidadId: operacion.payload.id });
    const r2 = (await api(e, 'POST', '/sync/push', operario.token, { operaciones: [operacion] })).body.resultados[0];
    expect(r2).toMatchObject({ estado: 'aplicada', repetida: true });
    const d = (await api(e, 'GET', `/sanidad/${operacion.payload.id}`, dueno.token)).body;
    expect(Date.parse(d.ocurridoEn)).toBe(Date.parse(operacion.ocurridoEn));
    expect(Date.parse(d.registradoEn)).toBe(Date.parse(operacion.registradoEn));
    expect(Date.parse(d.sincronizadoEn)).toBeGreaterThan(Date.parse(d.registradoEn));
  });
  it('sin conexión: una operación sin permiso se rechaza y queda guardada como rechazada', async () => {
    const operacion = { operationId: uuidv7(), tipo: 'sanidad.registrar', fincaId: f1, ocurridoEn: ahora(), registradoEn: ahora(),
      payload: { id: uuidv7(), tipo: 'vacuna', alcance: 'individual', animalIds: [a[0]], medicamentos: [{ nombreComercial: 'X', costoCentavos: 100 }] } };
    const r = (await api(e, 'POST', '/sync/push', operario.token, { operaciones: [operacion] })).body.resultados[0];
    expect(r).toMatchObject({ estado: 'rechazada', codigo: 'prohibido' });
  });
});
