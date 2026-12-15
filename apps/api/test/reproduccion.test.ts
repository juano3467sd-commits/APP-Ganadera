/** Fase 2 · Cría y reproducción (§9): ciclo repetible, crías como animales, monta grupal, agenda, indicadores, permisos e idempotencia. */
import { diaLocal } from '@ganadera/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, L: string;
let V1: string, V2: string, T: string, M: string, semen: string, toroExt: string;
// Instante a las 00:30 de Colombia de ese día: su fecha (slice) coincide con el día de la finca a cualquier hora en que corra la prueba.
const haceDias = (n: number) => `${diaLocal(new Date(Date.now() - n * 86_400_000), 'America/Bogota')}T05:30:00Z`;
const ahora = () => new Date().toISOString();
const repro = (id: string, token: string, body: Record<string, unknown>) => api(e, 'POST', `/animales/${id}/reproduccion`, token, body);
const resumen = async (id: string) => (await api(e, 'GET', `/animales/${id}/reproduccion`, dueno.token)).body;

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueña cría');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'R1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinario');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  const alta = async (ide: string, sexo: 'M' | 'H', fechaNacimiento: string) =>
    (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide, sexo, fechaNacimiento, origen: 'inventario_inicial', fechaIngreso: haceDias(400).slice(0, 10) })).body.id;
  V1 = await alta('6010', 'H', '2023-01-15');
  V2 = await alta('6020', 'H', '2023-03-01');
  T = await alta('6900', 'M', '2021-05-01');
  M = await alta('6030', 'M', '2023-02-01');
  L = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'CR', nombre: 'Cría', sistema: 'cria' })).body.id;
  await api(e, 'POST', `/lotes/${L}/animales`, dueno.token, { animalIds: [V1, V2], ocurridoEn: haceDias(300) });
  semen = (await api(e, 'POST', `/cuentas/${dueno.cuentaId}/reproductores-externos`, dueno.token, { tipo: 'semen', nombre: 'Brahman 123', proveedor: 'Central genética' })).body.id;
  toroExt = (await api(e, 'POST', `/cuentas/${dueno.cuentaId}/reproductores-externos`, dueno.token, { tipo: 'toro', nombre: 'Toro prestado' })).body.id;
});
afterAll(async () => e?.cerrar());

describe('Servicio, diagnóstico y parto (ciclo repetible)', () => {
  let servicioId: string;
  it('validaciones del servicio', async () => {
    expect((await repro(V1, operario.token, { tipo: 'servicio', metodo: 'monta_natural', ocurridoEn: haceDias(100) })).body.error).toBe('toro_obligatorio');
    expect((await repro(M, operario.token, { tipo: 'servicio', metodo: 'inseminacion', reproductorExternoId: semen, ocurridoEn: haceDias(100) })).body.error).toBe('sexo_invalido');
    expect((await repro(V1, operario.token, { tipo: 'servicio', metodo: 'inseminacion', reproductorExternoId: toroExt, ocurridoEn: haceDias(100) })).body.error).toBe('toro_invalido');
    expect((await repro(V1, operario.token, { tipo: 'servicio', metodo: 'monta_natural', toroId: V2, ocurridoEn: haceDias(100) })).body.error).toBe('toro_invalido');
  });
  it('el operario registra una inseminación y queda "servida"', async () => {
    const r = await repro(V1, operario.token, { tipo: 'servicio', metodo: 'inseminacion', reproductorExternoId: semen, loteSemen: 'P-88', tecnico: 'Inseminador', ocurridoEn: haceDias(100) });
    expect(r.status).toBe(201);
    servicioId = r.body.id;
    expect((await resumen(V1)).resumen).toMatchObject({ estado: 'servida', serviciosCiclo: 1 });
  });
  it('la agenda pide el diagnóstico de preñez', async () => {
    const ag = (await api(e, 'GET', `/fincas/${f1}/reproduccion/agenda`, operario.token)).body;
    expect(ag.diagnosticos.map((x: any) => x.ide)).toContain('6010');
  });
  it('diagnóstico positivo: se atribuye al servicio y calcula la fecha probable de parto', async () => {
    const r = await repro(V1, vet.token, { tipo: 'diagnostico', resultado: 'prenada', metodoDiagnostico: 'ecografia', ocurridoEn: haceDias(50) });
    expect(r.status).toBe(201);
    const s = await resumen(V1);
    expect(s.resumen.estado).toBe('prenada');
    expect(s.resumen.servicioConcepcion).toBe(servicioId);
    expect(s.resumen.fechaProbableParto).toBe(sumarDias(s.eventos.find((x: any) => x.id === servicioId).dia, 283));
    expect(r.body.fechaProbableParto).toBe(s.resumen.fechaProbableParto);
    const ag = (await api(e, 'GET', `/fincas/${f1}/reproduccion/agenda?dias=200`, dueno.token)).body;
    expect(ag.partos.map((x: any) => x.ide)).toContain('6010');
  });
  it('un parto con una cría viva sin IDE se rechaza sin dejar nada', async () => {
    const r = await repro(V1, operario.token, { tipo: 'parto', tipoParto: 'normal', ocurridoEn: ahora(), crias: [{ sexo: 'H', vivo: true }] });
    expect(r.body.error).toBe('ide_obligatorio');
    expect((await resumen(V1)).resumen.partos).toBe(0);
  });
  it('parto gemelar: la cría viva se registra como animal con madre, padre (semen), peso al nacer y lote de la madre; la muerta cuenta aparte', async () => {
    const r = await repro(V1, operario.token, { tipo: 'parto', tipoParto: 'asistido', dificultad: 3, ocurridoEn: ahora(), crias: [{ sexo: 'H', vivo: true, ide: '8101', pesoNacerKg: 32 }, { sexo: 'M', vivo: false }] });
    expect(r.status).toBe(201);
    expect(r.body.criaIds).toHaveLength(1);
    const cria = (await api(e, 'GET', `/animales/${r.body.criaIds[0]}`, operario.token)).body;
    expect(cria).toMatchObject({ ide: '8101', sexo: 'H', origen: 'nacido', madre: { id: V1 }, padreExterno: { id: semen }, ubicacion: { loteCodigo: 'CR' }, ultimoPeso: { kg: 32 } });
    const madre = (await api(e, 'GET', `/animales/${V1}`, dueno.token)).body;
    expect(madre.categoria).toBe('vaca'); // §8.2: con parto es vaca
    expect(madre.historial.filter((h: any) => h.tipo === 'reproduccion').map((h: any) => h.datos.tipoRepro).sort()).toEqual(['diagnostico', 'parto', 'servicio']);
    const s = await resumen(V1);
    expect(s.resumen).toMatchObject({ estado: 'vacia', partos: 1, enLactancia: true, serviciosCiclo: 0 });
    expect(s.crias.map((c: any) => c.ide)).toEqual(['8101']);
    const parto = s.eventos.find((x: any) => x.tipo === 'parto');
    expect(parto.crias).toHaveLength(2);
    // Un parto con crías vivas no se anula (las crías ya tienen historia).
    expect((await api(e, 'POST', `/reproduccion/${parto.id}/anular`, dueno.token, { motivo: 'error' })).body.error).toBe('parto_con_crias');
    // Otro parto a los pocos días no es posible.
    expect((await repro(V1, dueno.token, { tipo: 'parto', tipoParto: 'normal', ocurridoEn: ahora(), crias: [{ sexo: 'M', vivo: false }] })).body.error).toBe('cronologia_invalida');
  });
  it('destete con peso (una sola vez), secado y condición corporal', async () => {
    const cria = (await resumen(V1)).crias[0].id;
    const d = await repro(cria, operario.token, { tipo: 'destete', pesoKg: 180, ocurridoEn: ahora() });
    expect(d.status).toBe(201);
    expect(d.body.advertencias.join(' ')).toMatch(/menos de 2 meses/);
    expect((await repro(cria, operario.token, { tipo: 'destete', pesoKg: 181, ocurridoEn: ahora() })).body.error).toBe('ya_destetado');
    expect((await repro(V2, operario.token, { tipo: 'secado', ocurridoEn: ahora() })).body.error).toBe('sin_lactancia');
    expect((await repro(V1, operario.token, { tipo: 'secado', ocurridoEn: ahora() })).status).toBe(201);
    expect((await resumen(V1)).resumen.enLactancia).toBe(false);
    expect((await repro(V1, operario.token, { tipo: 'condicion_corporal', valor: 3.3, ocurridoEn: ahora() })).body.error).toBe('condicion_invalida');
    expect((await repro(V1, operario.token, { tipo: 'condicion_corporal', valor: 3.25, ocurridoEn: ahora() })).status).toBe(201);
  });
  it('un evento reproductivo no se modifica ni se borra en la base', async () => {
    await expect(e.db.query("UPDATE evento_reproductivo SET tecnico = 'x' WHERE id = $1", [servicioId])).rejects.toThrow(/no se modifica/);
    await expect(e.db.query('DELETE FROM evento_reproductivo WHERE id = $1', [servicioId])).rejects.toThrow();
  });
});

describe('Monta grupal y atribución al toro', () => {
  it('una preñez sin servicio individual se atribuye al toro de la monta del lote', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/montas-grupales`, dueno.token, { loteId: L, toroId: V2, desde: haceDias(150).slice(0, 10) })).body.error).toBe('toro_invalido');
    const mg = await api(e, 'POST', `/fincas/${f1}/montas-grupales`, dueno.token, { loteId: L, toroId: T, desde: haceDias(150).slice(0, 10) });
    expect(mg.status).toBe(201);
    const r = await repro(V2, vet.token, { tipo: 'diagnostico', resultado: 'prenada', diasGestacion: 90, metodoDiagnostico: 'palpacion', ocurridoEn: haceDias(10) });
    expect(r.status).toBe(201);
    expect(r.body.fechaProbableParto).toBe(sumarDias(haceDias(10).slice(0, 10), 283 - 90));
    const ev = (await resumen(V2)).eventos[0];
    expect(ev.toro).toMatchObject({ id: T, nombre: 'Toro 6900', externo: false });
  });
});

describe('Indicadores reproductivos', () => {
  it('se calculan con fórmula y n; los que no tienen datos se informan como limitación', async () => {
    const r = (await api(e, 'GET', `/fincas/${f1}/reproduccion/indicadores?desde=${haceDias(365).slice(0, 10)}&hasta=${ahora().slice(0, 10)}`, dueno.token)).body;
    expect(r.tasaPrenez).toMatchObject({ valor: 100, n: 2 });
    expect(r.mortalidadPredestete).toMatchObject({ valor: 50, n: 2 });
    expect(r.pesoAlNacer).toMatchObject({ valor: 32, n: 1 });
    expect(r.intervaloEntrePartos.valor).toBeNull();
    expect(r.intervaloEntrePartos.limitacion).toBeTruthy();
    expect(r.tasaPrenez.formula).toMatch(/diagnóstico/);
    const nombres = r.toros.map((t: any) => t.nombre);
    expect(nombres).toEqual(expect.arrayContaining(['Semen Brahman 123', 'Toro 6900']));
    expect(r.toros.find((t: any) => t.nombre === 'Toro 6900').prenadas).toBe(1);
  });
});

describe('Permisos, anulación e idempotencia', () => {
  it('otra cuenta: 404; operario y veterinario sí registran; la temporada la crean veterinario o dirección', async () => {
    expect((await repro(V1, otro.token, { tipo: 'condicion_corporal', valor: 3, ocurridoEn: ahora() })).status).toBe(404);
    expect((await api(e, 'GET', `/animales/${V1}/reproduccion`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f1}/reproduccion/indicadores?desde=2026-01-01&hasta=2026-12-31`, otro.token)).status).toBe(404);
    const t = { nombre: 'Temporada 2027', inicio: '2027-01-01', fin: '2027-03-31' };
    expect((await api(e, 'POST', `/fincas/${f1}/temporadas-reproductivas`, operario.token, t)).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/temporadas-reproductivas`, vet.token, t)).status).toBe(201);
    expect((await api(e, 'POST', `/fincas/${f1}/temporadas-reproductivas`, dueno.token, { ...t, nombre: 'Cruzada', inicio: '2027-03-01', fin: '2027-04-30' })).body.error).toBe('temporada_solapada');
  });
  it('anular: solo el autor o la dirección; el evento deja de contar y queda la corrección', async () => {
    const r = await repro(V2, operario.token, { tipo: 'condicion_corporal', valor: 2.5, ocurridoEn: ahora() });
    expect((await api(e, 'POST', `/reproduccion/${r.body.id}/anular`, vet.token, { motivo: 'No es mío' })).status).toBe(403);
    expect((await api(e, 'POST', `/reproduccion/${r.body.id}/anular`, operario.token, { motivo: 'Animal equivocado' })).status).toBe(200);
    const ev = (await resumen(V2)).eventos.find((x: any) => x.id === r.body.id);
    expect(ev).toMatchObject({ estado: 'anulado', anulacionMotivo: 'Animal equivocado' });
  });
  it('reintento con el mismo operationId (también simultáneo) no duplica', async () => {
    const body = { operationId: uuidv7(), tipo: 'servicio', metodo: 'monta_natural', toroId: T, ocurridoEn: ahora() };
    const [x, y] = await Promise.all([repro(V2, dueno.token, body), repro(V2, dueno.token, body)]);
    expect(x.body.id).toBe(y.body.id);
    expect((await repro(V2, dueno.token, body)).body.repetida).toBe(true);
    const n = await e.admin.query('SELECT count(*)::int AS n FROM evento_reproductivo WHERE operation_id = $1', [body.operationId]);
    expect(n.rows[0].n).toBe(1);
  });
  it('sin conexión: reproduccion.registrar conserva la fecha real y no se duplica', async () => {
    const op = { operationId: uuidv7(), tipo: 'reproduccion.registrar', fincaId: f1, ocurridoEn: haceDias(1), registradoEn: haceDias(1), payload: { id: uuidv7(), animalId: V1, tipo: 'condicion_corporal', valor: 3.5 } };
    expect((await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: false });
    expect((await api(e, 'POST', '/sync/push', operario.token, { operaciones: [op] })).body.resultados[0]).toMatchObject({ estado: 'aplicada', repetida: true });
    const ev = (await resumen(V1)).eventos.find((x: any) => x.id === op.payload.id);
    expect(Date.parse(ev.ocurridoEn)).toBe(Date.parse(op.ocurridoEn));
  });
});
