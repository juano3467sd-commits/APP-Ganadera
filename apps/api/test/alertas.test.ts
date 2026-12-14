/** Fase 4 · Alertas y tareas (§16, §21.3, §23): reglas sin duplicados, cierre automático, visibilidad por perfil, tareas desde alertas. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, A1: string, A2: string, L2: string, mov: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const alertas = async (u: Usuario, estado = 'abiertas') => (await api(e, 'GET', `/fincas/${f1}/alertas?estado=${estado}`, u.token)).body as any[];
const evaluar = () => api(e, 'POST', `/fincas/${f1}/alertas/evaluar`, dueno.token);
const config = (tipo: string, activa: boolean, anticipacionDias: number | null = null) => api(e, 'PUT', `/fincas/${f1}/alertas/configuracion/${tipo}`, dueno.token, { activa, anticipacionDias });

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño alertas');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'AL1');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  const L1 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'AL1', nombre: 'Uno', sistema: 'cria' })).body.id;
  L2 = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'AL2', nombre: 'Dos', sistema: 'cria' })).body.id;
  A1 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9101', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  A2 = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '9102', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-01-10' })).body.id;
  await api(e, 'POST', `/lotes/${L1}/animales`, dueno.token, { animalIds: [A1, A2], ocurridoEn: '2026-02-01T12:00:00Z' });
  expect((await api(e, 'POST', `/animales/${A1}/enfermedades`, vet.token, { nombre: 'Mastitis', estado: 'confirmada', detectadaEn: new Date().toISOString() })).status).toBe(201);
  const m = await api(e, 'POST', `/fincas/${f1}/movimientos`, operario.token, { tipo: 'cambio_lote', animalIds: [A2], loteDestinoId: L2, motivoTipo: 'manejo' });
  expect(m.status).toBe(201);
  mov = m.body.id;
  expect((await config('movimiento_por_aprobar', true, 0)).status).toBe(200);
});
afterAll(async () => e?.cerrar());

describe('Alertas', () => {
  it('las reglas crean alertas sin duplicarlas al evaluar de nuevo', async () => {
    const r = await evaluar();
    expect(r.status).toBe(200);
    expect(r.body.creadas).toBeGreaterThanOrEqual(2);
    expect((await evaluar()).body).toEqual({ creadas: 0, cerradas: 0 });
    const a = await alertas(dueno);
    expect(a.filter((x) => x.tipo === 'enfermedad_activa')).toHaveLength(1);
    expect(a.find((x) => x.tipo === 'enfermedad_activa')).toMatchObject({ prioridad: 'critica', categoria: 'sanidad', titulo: 'Animal 9101: Mastitis (confirmada)', ruta: `/animales/${A1}`, puedeGestionar: true });
    expect(a.find((x) => x.tipo === 'movimiento_por_aprobar')).toMatchObject({ prioridad: 'importante', categoria: 'movimientos' });
  });

  it('visibilidad: la veterinaria ve lo sanitario, no lo de dirección; el operario solo lo dirigido a él; otra cuenta nada', async () => {
    const v = await alertas(vet);
    expect(v.map((x) => x.tipo)).toContain('enfermedad_activa');
    expect(v.map((x) => x.tipo)).not.toContain('movimiento_por_aprobar');
    expect(await alertas(operario)).toEqual([]);
    expect((await api(e, 'GET', `/fincas/${f1}/alertas`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f1}/alertas/configuracion`, vet.token)).status).toBe(403);
  });

  it('ver no autoriza a atender; cerrar exige motivo; lo cerrado no se reabre', async () => {
    const a = (await alertas(vet)).find((x) => x.tipo === 'enfermedad_activa');
    expect(a.puedeGestionar).toBe(false);
    const vista = await api(e, 'POST', `/alertas/${a.id}/estado`, vet.token, { estado: 'vista' });
    expect(vista.body).toMatchObject({ estado: 'vista', vistaPor: 'Veterinaria' });
    expect((await api(e, 'POST', `/alertas/${a.id}/estado`, vet.token, { estado: 'en_proceso' })).status).toBe(403);
    const op = (await alertas(dueno)).find((x) => x.tipo === 'movimiento_por_aprobar');
    expect((await api(e, 'POST', `/alertas/${op.id}/estado`, operario.token, { estado: 'vista' })).status).toBe(404);
    expect((await api(e, 'POST', `/alertas/${op.id}/estado`, dueno.token, { estado: 'descartada' })).body.error).toBe('transicion_invalida');
  });

  it('cierre automático cuando la condición deja de cumplirse; el movimiento aprobado avisa a quien lo solicitó', async () => {
    expect((await config('movimiento_por_ejecutar', true, 0)).status).toBe(200);
    const m = (await api(e, 'GET', `/movimientos/${mov}`, dueno.token)).body;
    expect((await api(e, 'POST', `/movimientos/${mov}/aprobar`, dueno.token, { version: m.version })).status).toBe(200);
    expect((await evaluar()).body).toMatchObject({ cerradas: 1 });
    const cerrada = (await alertas(dueno, 'cerradas')).find((x) => x.tipo === 'movimiento_por_aprobar');
    expect(cerrada).toMatchObject({ estado: 'resuelta', cierreAutomatico: true, cierreMotivo: 'La condición ya no se cumple.' });
    const paraOperario = (await alertas(operario)).find((x) => x.tipo === 'movimiento_por_ejecutar');
    expect(paraOperario).toMatchObject({ destinatario: 'Operario', puedeGestionar: true });
  });

  it('configuración: las críticas no se desactivan; desactivar un tipo cierra sus alertas', async () => {
    expect((await config('enfermedad_activa', false)).body.error).toBe('configuracion_invalida');
    expect((await config('parto_vencido', true, 3)).status).toBe(422);
    expect((await api(e, 'PUT', `/fincas/${f1}/alertas/configuracion/movimiento_por_ejecutar`, vet.token, { activa: false })).status).toBe(403);
    expect((await config('movimiento_por_ejecutar', false)).status).toBe(200);
    expect((await alertas(operario)).find((x) => x.tipo === 'movimiento_por_ejecutar')).toBeUndefined();
    const c = (await alertas(dueno, 'cerradas')).find((x) => x.tipo === 'movimiento_por_ejecutar');
    expect(c.cierreMotivo).toMatch(/desactivado/);
    const cfg = (await api(e, 'GET', `/fincas/${f1}/alertas/configuracion`, dueno.token)).body;
    expect(cfg.find((x: any) => x.tipo === 'enfermedad_activa')).toMatchObject({ obligatoria: true, activa: true });
  });

  it('cambios sensibles: alerta para la dirección; descartada no se repite', async () => {
    const c = await api(e, 'POST', `/fincas/${f1}/costos`, dueno.token, { operationId: uuidv7(), fecha: hoy(), clase: 'directo', categoria: 'mano_obra', descripcion: 'Error', montoCentavos: 1000, destino: 'finca', metodoDistribucion: 'ninguno' });
    expect((await api(e, 'POST', `/costos/${c.body.id}/anular`, dueno.token, { motivo: 'Digitado por error' })).status).toBe(200);
    await evaluar();
    const s = (await alertas(dueno)).find((x) => x.tipo === 'cambio_sensible');
    expect(s).toMatchObject({ prioridad: 'informativa', titulo: 'Anulación de un costo por Dueño alertas' });
    expect((await alertas(vet)).find((x) => x.tipo === 'cambio_sensible')).toBeUndefined();
    expect((await api(e, 'POST', `/alertas/${s.id}/estado`, dueno.token, { estado: 'descartada', motivo: 'Revisado' })).status).toBe(200);
    await evaluar();
    expect((await alertas(dueno)).find((x) => x.tipo === 'cambio_sensible')).toBeUndefined();
  });

  it('la base de datos solo deja cambiar el estado y no reabre', async () => {
    const a = (await alertas(dueno))[0];
    await expect(e.db.query(`UPDATE alerta SET titulo = 'x' WHERE id = $1`, [a.id])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM alerta WHERE id = $1', [a.id])).rejects.toThrow();
    const c = (await alertas(dueno, 'cerradas'))[0];
    await expect(e.db.query(`UPDATE alerta SET estado = 'pendiente', cerrada_en = null WHERE id = $1`, [c.id])).rejects.toThrow();
  });
});

describe('Tareas', () => {
  let tarea: string, alerta: string;
  it('la dirección crea una tarea desde una alerta y la asigna; sin duplicados; reintento idempotente', async () => {
    alerta = (await alertas(dueno)).find((x) => x.tipo === 'enfermedad_activa').id;
    const op = uuidv7();
    const cuerpo = { operationId: op, titulo: 'Revisar a la vaca 9101 con mastitis', responsableId: operario.usuarioId, fechaLimite: hoy(), alertaId: alerta, prioridad: 'critica' };
    const r = await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, cuerpo);
    expect(r.status).toBe(201);
    tarea = r.body.id;
    expect((await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, cuerpo)).body).toEqual({ id: tarea, repetida: true });
    expect((await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, { ...cuerpo, operationId: uuidv7() })).body.error).toBe('tarea_duplicada');
    expect((await alertas(dueno)).find((x) => x.id === alerta)).toMatchObject({ estado: 'en_proceso', tareaAbierta: tarea, atendidaPor: 'Dueño alertas' });
    expect((await api(e, 'POST', `/fincas/${f1}/tareas`, vet.token, { ...cuerpo, operationId: uuidv7(), alertaId: null })).status).toBe(403);
    expect((await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, { ...cuerpo, operationId: uuidv7(), alertaId: null, fechaLimite: sumarDias(hoy(), -1) })).body.error).toBe('fecha_pasada');
    expect((await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, { ...cuerpo, operationId: uuidv7(), alertaId: null, responsableId: otro.usuarioId })).body.error).toBe('responsable_invalido');
  });

  it('el operario ve solo sus tareas, la inicia y la resuelve con nota; la alerta queda resuelta', async () => {
    const mias = (await api(e, 'GET', `/fincas/${f1}/tareas`, operario.token)).body;
    expect(mias).toHaveLength(1);
    expect(mias[0]).toMatchObject({ titulo: 'Revisar a la vaca 9101 con mastitis', categoria: 'sanidad', animalId: A1, puedeCambiar: true, puedeDescartar: false, vencida: false });
    expect((await api(e, 'GET', `/fincas/${f1}/tareas`, vet.token)).body).toEqual([]);
    expect((await api(e, 'POST', `/tareas/${tarea}/estado`, vet.token, { estado: 'en_proceso' })).status).toBe(404);
    expect((await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'descartada', nota: 'No' })).status).toBe(403);
    expect((await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'en_proceso' })).body.estado).toBe('en_proceso');
    // Reenvío desde un celular sin conexión: el mismo cambio repetido responde igual, sin error ni nueva auditoría
    const rep = await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'en_proceso' });
    expect(rep.status).toBe(200); expect(rep.body.estado).toBe('en_proceso');
    expect((await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'resuelta' })).body.error).toBe('transicion_invalida');
    const r = await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'resuelta', nota: 'Avisé a la veterinaria; quedó en tratamiento' });
    expect(r.body).toMatchObject({ estado: 'resuelta', cerradaPor: 'Operario' });
    const rep2 = await api(e, 'POST', `/tareas/${tarea}/estado`, operario.token, { estado: 'resuelta', nota: 'Avisé a la veterinaria; quedó en tratamiento' });
    expect(rep2.status).toBe(200); expect(rep2.body.estado).toBe('resuelta');
    const a = (await alertas(dueno, 'cerradas')).find((x) => x.id === alerta);
    expect(a).toMatchObject({ estado: 'resuelta', cierreMotivo: 'Tarea resuelta: Avisé a la veterinaria; quedó en tratamiento' });
    expect((await api(e, 'POST', `/tareas/${tarea}/estado`, dueno.token, { estado: 'en_proceso' })).body.error).toBe('transicion_invalida');
  });

  it('el tablero muestra al operario sus tareas y a la dirección las alertas', async () => {
    await api(e, 'POST', `/fincas/${f1}/tareas`, dueno.token, { operationId: uuidv7(), titulo: 'Pesar el lote AL1', responsableId: operario.usuarioId, fechaLimite: hoy() });
    const t = (await api(e, 'GET', `/tablero?fincas=${f1}`, operario.token)).body;
    expect(t.secciones.map((s: any) => s.seccion)).toEqual(['tareas', 'alertas']);
    const ind = (k: string) => t.secciones.flatMap((s: any) => s.indicadores).find((i: any) => i.clave === k);
    expect(ind('tar_hoy').valor).toBe(1);
    const d = (await api(e, 'GET', `/tablero?fincas=${f1}`, dueno.token)).body;
    expect(d.secciones.flatMap((s: any) => s.indicadores).find((i: any) => i.clave === 'ale_criticas').valor).toBe(0); // la enfermedad sigue activa, pero su alerta ya se resolvió
  });
});
