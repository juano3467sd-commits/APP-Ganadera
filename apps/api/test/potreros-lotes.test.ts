/** Fase 2 · Potreros y lotes (§7). Permisos por finca, capacidad, rotación, aforo, división/fusión con genealogía e historial. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, otro: Usuario, vet: Usuario, operario: Usuario;
let f1: string, f2: string;
const animales: string[] = [];
let sinIde: string, deOtraFinca: string;
let p1: string, p2: string, loteA: string, loteB: string;

const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();

async function alta(fincaId: string, ide: string | null, kg?: number, extra: Record<string, unknown> = {}) {
  const r = await api(e, 'POST', `/fincas/${fincaId}/animales`, dueno.token, {
    ide, sexo: 'M', origen: ide ? 'inventario_inicial' : 'comprado', fechaIngreso: '2026-01-01', fechaNacimiento: '2025-01-01', pesoIngresoKg: kg, ...extra,
  });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body.id as string;
}

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño potreros');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'P1');
  f2 = await crearFinca(e, dueno, 'P2');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Vet');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  for (let i = 1; i <= 6; i++) animales.push(await alta(f1, `10${i}0`, i <= 4 ? 225 : undefined));
  sinIde = await alta(f1, null, undefined, { idv: 'Chapeta roja' });
  deOtraFinca = await alta(f2, '2001', 300);
});
afterAll(async () => e?.cerrar());

describe('Potreros', () => {
  it('crea potreros con capacidad (UGG/ha) y días de ocupación/descanso', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'PT-1', nombre: 'La Loma', areaHa: 1.5, tipoPasto: 'Brachiaria', metodoCapacidad: 'ugg_ha', capacidadValor: 1, diasOcupacion: 5, diasDescanso: 30 });
    expect(r.status).toBe(201);
    expect(r.body.rotacion.situacion).toBe('disponible');
    expect(r.body.carga.animales).toBe(0);
    p1 = r.body.id;
    p2 = (await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'PT-2', nombre: 'El Bajo', areaHa: 10, metodoCapacidad: 'ha_animal', capacidadValor: 1, diasOcupacion: 7, diasDescanso: 35 })).body.id;
  });
  it('código único por finca (sin distinguir mayúsculas)', async () => {
    const r = await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'pt-1', nombre: 'Otro' });
    expect(r.status).toBe(409);
    expect((await api(e, 'POST', `/fincas/${f2}/potreros`, dueno.token, { codigo: 'PT-1', nombre: 'Otra finca' })).status).toBe(201);
  });
  it('método de capacidad y valor van juntos', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'X', nombre: 'X', metodoCapacidad: 'ugg_ha' })).status).toBe(422);
  });
  it('operario y veterinario consultan pero no crean; otra cuenta no ve nada (404)', async () => {
    expect((await api(e, 'GET', `/fincas/${f1}/potreros`, operario.token)).status).toBe(200);
    expect((await api(e, 'GET', `/potreros/${p1}`, vet.token)).status).toBe(200);
    expect((await api(e, 'POST', `/fincas/${f1}/potreros`, operario.token, { codigo: 'OP', nombre: 'x' })).status).toBe(403);
    expect((await api(e, 'PATCH', `/potreros/${p1}`, vet.token, { version: 1, nombre: 'x' })).status).toBe(403);
    expect((await api(e, 'GET', `/potreros/${p1}`, otro.token)).status).toBe(404);
    expect((await api(e, 'GET', `/fincas/${f1}/potreros`, otro.token)).status).toBe(404);
  });
  it('edición con control de versión', async () => {
    const ok = await api(e, 'PATCH', `/potreros/${p1}`, dueno.token, { version: 1, tipoPasto: 'Brachiaria decumbens' });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
    expect((await api(e, 'PATCH', `/potreros/${p1}`, dueno.token, { version: 1, tipoPasto: 'x' })).body.error).toBe('conflicto_version');
  });
});

describe('Lotes y pertenencia de animales', () => {
  it('crea lotes y agrega animales; cada animal recibe un evento de ubicación', async () => {
    const a = await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'L-A', nombre: 'Levante A', sistema: 'levante' });
    expect(a.status).toBe(201);
    loteA = a.body.id;
    loteB = (await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'L-B', nombre: 'Ceba B', sistema: 'ceba' })).body.id;
    const r = await api(e, 'POST', `/lotes/${loteA}/animales`, dueno.token, { animalIds: animales.slice(0, 4), ocurridoEn: hace(20) });
    expect(r.status).toBe(200);
    expect(r.body.animales).toBe(4);
    const ficha = await api(e, 'GET', `/animales/${animales[0]}`, operario.token);
    expect(ficha.body.ubicacion).toMatchObject({ loteCodigo: 'L-A', potreroId: null });
    expect(ficha.body.historial.some((h: any) => h.tipo === 'ubicacion' && h.datos.accion === 'ingreso_lote')).toBe(true);
  });
  it('código de lote activo duplicado se rechaza', async () => {
    expect((await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'l-a', nombre: 'x', sistema: 'cria' })).body.error).toBe('codigo_duplicado');
  });
  it('rechaza animales sin IDE, de otra finca, o repetidos en el mismo lote', async () => {
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, dueno.token, { animalIds: [sinIde], ocurridoEn: hace(10) })).body.error).toBe('animal_sin_ide');
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, dueno.token, { animalIds: [deOtraFinca], ocurridoEn: hace(10) })).body.error).toBe('animal_otra_finca');
    expect((await api(e, 'POST', `/lotes/${loteA}/animales`, dueno.token, { animalIds: [animales[0]], ocurridoEn: hace(10) })).body.error).toBe('ya_en_lote');
  });
  it('operación inválida no deja cambios parciales', async () => {
    // animales[4] es válido, sinIde no: no debe quedar ninguno en el lote B.
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, dueno.token, { animalIds: [animales[4], sinIde], ocurridoEn: hace(10) })).status).toBe(409);
    expect((await api(e, 'GET', `/lotes/${loteB}`, dueno.token)).body.animales).toHaveLength(0);
  });
  it('trasladar a otro lote cierra la pertenencia anterior; no admite fechas anteriores a la entrada', async () => {
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, dueno.token, { animalIds: [animales[3]], ocurridoEn: hace(30) })).body.error).toBe('cronologia_invalida');
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, dueno.token, { animalIds: [animales[3], animales[4]], ocurridoEn: hace(15) })).status).toBe(200);
    const a = await api(e, 'GET', `/lotes/${loteA}`, dueno.token);
    expect(a.body.animales.map((x: any) => x.id)).not.toContain(animales[3]);
    const { rows } = await e.admin.query('SELECT lote_id, hasta FROM pertenencia_lote WHERE animal_id = $1 ORDER BY desde', [animales[3]]);
    expect(rows).toHaveLength(2);
    expect(rows[0].hasta).not.toBeNull();
    expect(rows[1].hasta).toBeNull();
  });
  it('veterinario y operario no modifican lotes (se hará por solicitud de movimiento)', async () => {
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, operario.token, { animalIds: [animales[5]], ocurridoEn: hace(1) })).status).toBe(403);
    expect((await api(e, 'POST', `/lotes/${loteB}/animales`, vet.token, { animalIds: [animales[5]], ocurridoEn: hace(1) })).status).toBe(403);
  });
  it('indicadores del lote: peso promedio y UGG solo con animales pesados; la limitación se informa', async () => {
    const b = await api(e, 'GET', `/lotes/${loteB}`, dueno.token);
    expect(b.body.carga).toEqual({ animales: 2, animalesConPeso: 1, ugg: 0.5, uggParcial: true });
    expect(b.body.pesoPromedioKg).toBe(225);
    expect(b.body.indicadores.gdpPromedio).toBeNull();
    expect(b.body.indicadores.gdpLimitacion).toMatch(/Ningún animal/);
  });
});

describe('Ocupación de potreros, capacidad y rotación', () => {
  it('Lote A (3 × 225 kg = 1,5 UGG) excede PT-1 (1,5 ha × 1 UGG/ha = 1,5)? No: entra sin advertencia', async () => {
    const r = await api(e, 'POST', `/lotes/${loteA}/potrero`, dueno.token, { potreroId: p1, ocurridoEn: hace(8) });
    expect(r.status).toBe(200);
    expect(r.body.capacidad).toMatchObject({ maximo: 1.5, actual: 1.5, excede: false });
    const ficha = await api(e, 'GET', `/animales/${animales[0]}`, dueno.token);
    expect(ficha.body.ubicacion.potreroCodigo).toBe('PT-1');
  });
  it('potrero ocupado por otro lote: conflicto', async () => {
    expect((await api(e, 'POST', `/lotes/${loteB}/potrero`, dueno.token, { potreroId: p1, ocurridoEn: hace(5) })).body.error).toBe('potrero_ocupado');
  });
  it('sugerencia de rotación vencida (5 días de ocupación, lleva 8)', async () => {
    const p = await api(e, 'GET', `/potreros/${p1}`, dueno.token);
    expect(p.body.rotacion.situacion).toBe('ocupado');
    expect(p.body.rotacion.vencida).toBe(true);
    expect(p.body.rotacion.explicacion).toMatch(/persona autorizada/);
    expect(p.body.loteActual.codigo).toBe('L-A');
  });
  it('exceder capacidad exige confirmación explícita y queda auditado', async () => {
    await api(e, 'PATCH', `/potreros/${p2}`, dueno.token, { version: 1, metodoCapacidad: 'animales', capacidadValor: 1 });
    const r = await api(e, 'POST', `/lotes/${loteB}/potrero`, dueno.token, { potreroId: p2, ocurridoEn: hace(4) });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('requiere_confirmacion');
    expect(r.body.detalles.advertencias[0]).toMatch(/supera la capacidad/);
    const ok = await api(e, 'POST', `/lotes/${loteB}/potrero`, dueno.token, { potreroId: p2, ocurridoEn: hace(4), confirmarAdvertencias: true });
    expect(ok.status).toBe(200);
    const aud = await e.admin.query("SELECT valores_nuevos AS nuevos FROM auditoria WHERE accion = 'entrada_potrero' AND entidad_id = $1", [ok.body.ocupacionId]);
    expect(aud.rows[0].nuevos.advertenciasConfirmadas.length).toBe(1);
  });
  it('salida del potrero: inicia descanso y queda en el historial de ocupación', async () => {
    expect((await api(e, 'POST', `/lotes/${loteA}/salida-potrero`, dueno.token, { ocurridoEn: hace(2) })).status).toBe(200);
    const p = await api(e, 'GET', `/potreros/${p1}`, dueno.token);
    expect(p.body.rotacion.situacion).toBe('descanso');
    expect(p.body.ocupaciones[0]).toMatchObject({ loteCodigo: 'L-A', dias: 6, animalesEntrada: 3 });
    expect((await api(e, 'POST', `/lotes/${loteA}/salida-potrero`, dueno.token, { ocurridoEn: hace(1) })).body.error).toBe('lote_sin_potrero');
  });
  it('volver a un potrero en descanso exige confirmación', async () => {
    const r = await api(e, 'POST', `/lotes/${loteA}/potrero`, dueno.token, { potreroId: p1, ocurridoEn: hace(1) });
    expect(r.body.error).toBe('requiere_confirmacion');
    expect(r.body.detalles.advertencias.join(' ')).toMatch(/descanso/);
  });
  it('no se puede inactivar un potrero ocupado', async () => {
    const p = await api(e, 'GET', `/potreros/${p2}`, dueno.token);
    expect((await api(e, 'PATCH', `/potreros/${p2}`, dueno.token, { version: p.body.version, estado: 'inactivo' })).body.error).toBe('potrero_ocupado');
  });
});

describe('Mantenimiento y aforo', () => {
  it('registra y cierra un mantenimiento; cerrado no se modifica', async () => {
    const m = await api(e, 'POST', `/potreros/${p1}/mantenimientos`, dueno.token, { tipo: 'fumigacion', fechaProgramada: '2026-02-01', responsable: 'Pedro' });
    expect(m.status).toBe(201);
    expect((await api(e, 'PATCH', `/mantenimientos/${m.body.id}`, dueno.token, { version: 1, estado: 'realizado' })).status).toBe(422);
    expect((await api(e, 'PATCH', `/mantenimientos/${m.body.id}`, dueno.token, { version: 1, estado: 'realizado', fechaRealizada: '2026-02-02' })).status).toBe(200);
    expect((await api(e, 'PATCH', `/mantenimientos/${m.body.id}`, dueno.token, { version: 2, estado: 'cancelado' })).body.error).toBe('mantenimiento_cerrado');
    expect((await api(e, 'POST', `/potreros/${p1}/mantenimientos`, operario.token, { tipo: 'limpieza', fechaProgramada: '2026-02-01' })).status).toBe(403);
    const p = await api(e, 'GET', `/potreros/${p1}`, dueno.token);
    expect(p.body.mantenimientos[0]).toMatchObject({ tipo: 'fumigacion', estado: 'realizado', fechaRealizada: '2026-02-02' });
  });
  it('aforo: estimación guardada con los datos de campo y advertencia de que es estimación', async () => {
    const r = await api(e, 'POST', `/potreros/${p1}/aforos`, dueno.token, { fecha: '2026-02-10', muestrasKg: [2, 2.5, 3, 2.5, 2.5], areaMarcoM2: 1, porcentajeMateriaSeca: 20, porcentajeUtilizacion: 50 });
    expect(r.status).toBe(201);
    expect(r.body.resultados).toMatchObject({ materiaSecaKgHa: 5000, ofertaKgMs: 3750, estimacion: true });
    expect(r.body.nota).toMatch(/no sustituye/);
    expect((await api(e, 'POST', `/potreros/${p1}/aforos`, dueno.token, { fecha: '2026-02-10', muestrasKg: [2, 2], areaMarcoM2: 1, porcentajeMateriaSeca: 20, porcentajeUtilizacion: 50 })).status).toBe(422);
    const sinArea = (await api(e, 'POST', `/fincas/${f1}/potreros`, dueno.token, { codigo: 'SA', nombre: 'Sin área' })).body.id;
    expect((await api(e, 'POST', `/potreros/${sinArea}/aforos`, dueno.token, { fecha: '2026-02-10', muestrasKg: [2, 2, 2], areaMarcoM2: 1, porcentajeMateriaSeca: 20, porcentajeUtilizacion: 50 })).body.error).toBe('potrero_sin_area');
  });
});

describe('División y fusión con genealogía', () => {
  it('dividir el lote A en dos conserva la genealogía y cierra el origen vacío', async () => {
    const a = await api(e, 'GET', `/lotes/${loteA}`, dueno.token);
    const ids = a.body.animales.map((x: any) => x.id);
    expect(ids).toHaveLength(3);
    const eventosAntes = (await e.admin.query('SELECT count(*)::int AS n FROM evento_animal WHERE animal_id = $1', [ids[0]])).rows[0].n;
    const r = await api(e, 'POST', `/lotes/${loteA}/dividir`, dueno.token, {
      ocurridoEn: hace(0.5), nuevos: [{ codigo: 'L-A1', nombre: 'A pesados', animalIds: [ids[0]] }, { codigo: 'L-A2', nombre: 'A livianos', animalIds: ids.slice(1) }],
    });
    expect(r.status).toBe(200);
    expect(r.body.origenCerrado).toBe(true);
    const origen = await api(e, 'GET', `/lotes/${loteA}`, dueno.token);
    expect(origen.body.estado).toBe('cerrado');
    expect(origen.body.derivados.map((x: any) => x.codigo).sort()).toEqual(['L-A1', 'L-A2']);
    const n1 = await api(e, 'GET', `/lotes/${r.body.nuevos[0].id}`, dueno.token);
    expect(n1.body.origenes).toEqual([expect.objectContaining({ codigo: 'L-A', tipo: 'division' })]);
    expect(n1.body.sistema).toBe('levante');
    // Historia individual intacta: solo se agregan eventos.
    const eventosDespues = (await e.admin.query('SELECT count(*)::int AS n FROM evento_animal WHERE animal_id = $1', [ids[0]])).rows[0].n;
    expect(eventosDespues).toBe(eventosAntes + 1);
  });
  it('un animal ajeno al lote no puede incluirse en la división', async () => {
    const lotes = (await api(e, 'GET', `/fincas/${f1}/lotes`, dueno.token)).body;
    const a1 = lotes.find((l: any) => l.codigo === 'L-A1');
    const r = await api(e, 'POST', `/lotes/${a1.id}/dividir`, dueno.token, { ocurridoEn: hace(0.4), nuevos: [{ codigo: 'Z', nombre: 'Z', animalIds: [animales[5]] }] });
    expect(r.body.error).toBe('animal_fuera_de_lote');
  });
  it('fusionar L-A1 y L-A2 en un lote nuevo cierra ambos y los registra como origen', async () => {
    const lotes = (await api(e, 'GET', `/fincas/${f1}/lotes`, dueno.token)).body;
    const ids = lotes.filter((l: any) => ['L-A1', 'L-A2'].includes(l.codigo)).map((l: any) => l.id);
    const r = await api(e, 'POST', `/fincas/${f1}/lotes/fusionar`, dueno.token, { ocurridoEn: hace(0.2), origenIds: ids, nuevo: { codigo: 'L-C', nombre: 'Ceba C', sistema: 'ceba' } });
    expect(r.status).toBe(200);
    expect(r.body.animales).toBe(3);
    const c = await api(e, 'GET', `/lotes/${r.body.destinoId}`, dueno.token);
    expect(c.body.animales).toHaveLength(3);
    expect(c.body.origenes.map((x: any) => x.tipo)).toEqual(['fusion', 'fusion']);
    for (const id of ids) expect((await api(e, 'GET', `/lotes/${id}`, dueno.token)).body.estado).toBe('cerrado');
  });
  it('fusionar en un lote existente (destino entre los seleccionados)', async () => {
    const lotes = (await api(e, 'GET', `/fincas/${f1}/lotes`, dueno.token)).body;
    const c = lotes.find((l: any) => l.codigo === 'L-C');
    const r = await api(e, 'POST', `/fincas/${f1}/lotes/fusionar`, dueno.token, { ocurridoEn: hace(0.1), origenIds: [c.id, loteB], destinoId: loteB });
    expect(r.status).toBe(200);
    expect((await api(e, 'GET', `/lotes/${loteB}`, dueno.token)).body.animales).toHaveLength(5);
  });
});

describe('Integridad del historial', () => {
  it('muerte de un animal cierra su pertenencia al lote', async () => {
    const a = await api(e, 'GET', `/animales/${animales[4]}`, dueno.token);
    const r = await api(e, 'POST', `/animales/${animales[4]}/estado`, dueno.token, { version: a.body.version, estado: 'muerto', fecha: new Date().toISOString().slice(0, 10), motivo: 'Rayo' });
    expect(r.status).toBe(200);
    expect((await api(e, 'GET', `/animales/${animales[4]}`, dueno.token)).body.ubicacion).toBeNull();
    expect((await api(e, 'GET', `/lotes/${loteB}`, dueno.token)).body.animales).toHaveLength(4);
  });
  it('no se puede cerrar un lote con animales', async () => {
    expect((await api(e, 'POST', `/lotes/${loteB}/cerrar`, dueno.token, { ocurridoEn: hace(0) })).body.error).toBe('lote_con_animales');
  });
  it('la base de datos impide borrar o reescribir intervalos cerrados', async () => {
    const cerrada = (await e.db.query('SELECT id FROM pertenencia_lote WHERE hasta IS NOT NULL LIMIT 1')).rows[0].id;
    await expect(e.db.query('UPDATE pertenencia_lote SET hasta = now() WHERE id = $1', [cerrada])).rejects.toThrow(/ya cerrado/);
    await expect(e.db.query('DELETE FROM pertenencia_lote WHERE id = $1', [cerrada])).rejects.toThrow();
    const abierta = (await e.db.query('SELECT id FROM pertenencia_lote WHERE hasta IS NULL LIMIT 1')).rows[0].id;
    await expect(e.db.query('UPDATE pertenencia_lote SET desde = now() - interval \'1 year\' WHERE id = $1', [abierta])).rejects.toThrow(/Solo se permite cerrar/);
    await expect(e.db.query('DELETE FROM lote WHERE id = $1', [loteB])).rejects.toThrow();
    await expect(e.db.query('DELETE FROM aforo')).rejects.toThrow();
  });
});
