/** Fase 2 · Importación desde Excel o CSV (§18): plantilla, vista previa sin escritura, todo o nada, conflictos de IDE con decisión, pesajes, permisos, bitácora e idempotencia. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { diaLocal, sumarDias, uuidv7 } from '@ganadera/domain';
import { api, crearEntorno, crearFinca, incorporar, registrar, type Entorno, type Usuario } from './helpers';

let e: Entorno;
let dueno: Usuario, vet: Usuario, operario: Usuario, otro: Usuario;
let f1: string, f2: string, existente: string, deOtraFinca: string;
const hoy = () => diaLocal(new Date(), 'America/Bogota');
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const csv = (filas: string[][]) => ({ nombre: 'datos.csv', base64: Buffer.from(filas.map((f) => f.join(';')).join('\r\n'), 'utf8').toString('base64') });
async function xlsx(encabezados: string[], filas: unknown[][], nombre = 'animales.xlsx') {
  const l = new ExcelJS.Workbook();
  l.addWorksheet('Instrucciones').addRow(['Notas que no se importan']);
  const h = l.addWorksheet('Datos');
  h.addRow(encabezados);
  for (const f of filas) h.addRow(f);
  return { nombre, base64: Buffer.from(await l.xlsx.writeBuffer()).toString('base64') };
}
const previa = (u: Usuario, tipo: string, archivo: unknown, finca = f1) => api(e, 'POST', `/fincas/${finca}/importaciones/vista-previa`, u.token, { tipo, archivo });
const importar = (u: Usuario, tipo: string, archivo: unknown, decisiones: unknown[] = [], operationId = uuidv7()) => api(e, 'POST', `/fincas/${f1}/importaciones`, u.token, { operationId, tipo, archivo, decisiones });
const contar = async (sql: string, p: unknown[] = []) => Number((await e.db.query(sql, p)).rows[0].n);
const ENC = ['IDE', 'IDV', 'Sexo', 'Fecha de nacimiento', 'Raza', 'Castrado', 'Origen', 'Fecha de ingreso', 'Peso de ingreso (kg)', 'Lote'];

beforeAll(async () => {
  e = await crearEntorno();
  dueno = await registrar(e, 'Dueño importación');
  otro = await registrar(e, 'Otra cuenta');
  f1 = await crearFinca(e, dueno, 'I1');
  f2 = await crearFinca(e, dueno, 'I2');
  vet = await incorporar(e, dueno, [{ fincaId: f1, rol: 'veterinario' }], 'Veterinaria');
  operario = await incorporar(e, dueno, [{ fincaId: f1, rol: 'operario' }], 'Operario');
  existente = (await api(e, 'POST', `/fincas/${f1}/animales`, dueno.token, { ide: '7001', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: sumarDias(hoy(), -100), pesoIngresoKg: 300 })).body.id;
  deOtraFinca = (await api(e, 'POST', `/fincas/${f2}/animales`, dueno.token, { ide: '7002', sexo: 'M', origen: 'inventario_inicial', fechaIngreso: sumarDias(hoy(), -100) })).body.id;
  await api(e, 'POST', `/fincas/${f1}/lotes`, dueno.token, { codigo: 'IMP', nombre: 'Importados', sistema: 'cria' });
});
afterAll(async () => e?.cerrar());

describe('Plantillas y permisos', () => {
  it('la plantilla trae instrucciones y la hoja de datos con encabezados', async () => {
    const r = await api(e, 'GET', '/importaciones/plantilla/animales', dueno.token);
    expect(r.status).toBe(200);
    const l = new ExcelJS.Workbook();
    await l.xlsx.load(Buffer.from(r.body.base64, 'base64') as unknown as ArrayBuffer);
    expect(l.worksheets.map((h) => h.name)).toEqual(['Instrucciones', 'Datos']);
    expect((l.getWorksheet('Datos')!.getRow(1).values as unknown[]).slice(1)).toContain('Fecha de ingreso');
  });
  it('solo la dirección importa; otra cuenta → 404', async () => {
    const a = csv([['IDE', 'Sexo', 'Origen', 'Fecha de ingreso'], ['7100', 'H', 'Nacido', ddmm(hoy())]]);
    expect((await previa(vet, 'animales', a)).status).toBe(403);
    expect((await previa(operario, 'pesajes', a)).status).toBe(403);
    expect((await previa(otro, 'animales', a)).status).toBe(404);
    expect((await importar(operario, 'animales', a)).status).toBe(403);
  });
  it('encabezados obligatorios faltantes o formato no soportado', async () => {
    expect((await previa(dueno, 'animales', csv([['IDE', 'Sexo'], ['7100', 'H']]))).body.error).toBe('plantilla_invalida');
    expect((await previa(dueno, 'animales', { nombre: 'datos.pdf', base64: 'JVBERi0=' })).body.error).toBe('formato_no_soportado');
  });
});

describe('Vista previa y todo o nada', () => {
  const archivoMalo = () => csv([
    ['IDE', 'Sexo', 'Origen', 'Fecha de ingreso', 'Lote', 'Color'],
    ['7101', 'H', 'Nacido', ddmm(hoy()), '', 'negro'],
    ['7102', 'X', 'Nacido', ddmm(hoy()), '', ''],
    ['7103', 'M', 'Comprado', ddmm(hoy()), 'NOEXISTE', ''],
    ['7104', 'M', 'Nacido', ddmm(hoy()), '', ''],
    ['7104', 'M', 'Nacido', ddmm(hoy()), '', ''],
    ['7001', 'H', 'Inventario inicial', ddmm(hoy()), '', ''],
    ['7002', 'M', 'Inventario inicial', ddmm(hoy()), '', ''],
  ]);
  it('la vista previa muestra errores, conflictos y columnas ignoradas sin escribir nada', async () => {
    const antes = await contar('SELECT count(*) AS n FROM animal');
    const r = await previa(dueno, 'animales', archivoMalo());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ filas: 7, nuevos: 1, conflictos: 1, conErrores: 5, columnasIgnoradas: ['Color'] });
    const fila = (n: number) => r.body.detalle.find((d: { fila: number }) => d.fila === n);
    expect(fila(3).errores).toEqual(['Sexo: "X" no es válido (M o H).']);
    expect(fila(4).errores[0]).toMatch(/no hay un lote activo con código "NOEXISTE"/);
    expect(fila(5).errores).toEqual(['IDE 7104 repetido en el archivo (filas 5, 6).']);
    expect(fila(7)).toMatchObject({ estado: 'conflicto', existente: { id: existente } });
    expect(fila(8).errores[0]).toMatch(/otra finca/);
    expect(await contar('SELECT count(*) AS n FROM animal')).toBe(antes);
  });
  it('con errores no se importa nada y la bitácora la deja rechazada', async () => {
    const antes = await contar('SELECT count(*) AS n FROM animal');
    const r = await importar(dueno, 'animales', archivoMalo(), [{ fila: 7, accion: 'actualizar' }]);
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('importacion_invalida');
    expect(r.body.detalles.errores.length).toBe(5);
    expect(await contar('SELECT count(*) AS n FROM animal')).toBe(antes);
    expect(await contar(`SELECT count(*) AS n FROM animal WHERE ide_normalizado = '7101'`)).toBe(0);
    expect((await e.db.query(`SELECT resultado, filas FROM importacion WHERE finca_id = $1 ORDER BY creado_en DESC LIMIT 1`, [f1])).rows[0]).toEqual({ resultado: 'rechazada', filas: 7 });
  });
  it('un conflicto sin decisión también impide importar', async () => {
    const r = await importar(dueno, 'animales', csv([['IDE', 'Sexo', 'Origen', 'Fecha de ingreso'], ['7001', 'H', 'Inventario inicial', ddmm(hoy())]]));
    expect(r.status).toBe(422);
    expect(r.body.detalles.errores[0].errores[0]).toMatch(/Decida si actualizar u omitir/);
  });
});

describe('Importación de animales desde Excel', () => {
  let opId: string;
  let archivo: { nombre: string; base64: string };
  it('crea los nuevos con pesaje y lote, y actualiza el existente sin tocar su historial', async () => {
    const eventosAntes = await contar('SELECT count(*) AS n FROM evento_animal WHERE animal_id = $1', [existente]);
    const ingreso = new Date(`${sumarDias(hoy(), -10)}T00:00:00Z`);
    archivo = await xlsx(ENC, [
      ['7201', 'Chapeta roja 1', 'Hembra', new Date('2024-02-10T00:00:00Z'), 'brahman', 'No', 'Inventario inicial', ingreso, 280.5, 'imp'],
      ['7202', '', 'M', '', '', 'Sí', 'Nacido', ddmm(sumarDias(hoy(), -10)), '', 'IMP'],
      ['', 'Sin chapeta', 'M', '', '', '', 'Comprado', ddmm(sumarDias(hoy(), -10)), '', ''],
      ['7001', 'Chapeta azul 7', 'H', '', '', '', 'Inventario inicial', ddmm(hoy()), '', ''],
    ]);
    opId = uuidv7();
    const r = await importar(dueno, 'animales', archivo, [{ fila: 5, accion: 'actualizar' }], opId);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ creados: 3, actualizados: 1, omitidos: 0, repetida: false });
    const a = (await e.db.query(`SELECT a.*, r.nombre AS raza FROM animal a LEFT JOIN raza r ON r.id = a.raza_id WHERE ide_normalizado = '7201'`)).rows[0];
    expect(a).toMatchObject({ idv: 'Chapeta roja 1', sexo: 'H', raza: 'Brahman', finca_id: f1 });
    expect(a.fecha_nacimiento.toISOString().slice(0, 10)).toBe('2024-02-10');
    expect(await contar('SELECT count(*) AS n FROM pesaje WHERE animal_id = $1 AND kg = 280.5', [a.id])).toBe(1);
    expect(await contar(`SELECT count(*) AS n FROM pertenencia_lote pl JOIN lote l ON l.id = pl.lote_id JOIN animal x ON x.id = pl.animal_id WHERE l.codigo = 'IMP' AND pl.hasta IS NULL AND x.ide_normalizado IN ('7201', '7202')`)).toBe(2);
    expect(await contar(`SELECT count(*) AS n FROM animal WHERE idv = 'Sin chapeta' AND ide IS NULL AND origen = 'comprado'`)).toBe(1);
    const ex = (await e.db.query('SELECT idv, version FROM animal WHERE id = $1', [existente])).rows[0];
    expect(ex).toEqual({ idv: 'Chapeta azul 7', version: 2 });
    expect(await contar('SELECT count(*) AS n FROM evento_animal WHERE animal_id = $1', [existente])).toBe(eventosAntes);
    expect(await contar(`SELECT count(*) AS n FROM auditoria WHERE entidad_id = $1 AND accion = 'editar_animal' AND motivo = 'Importación animales.xlsx'`, [existente])).toBe(1);
  });
  it('repetir la misma solicitud no duplica', async () => {
    const antes = await contar('SELECT count(*) AS n FROM animal');
    const r = await importar(dueno, 'animales', archivo, [{ fila: 5, accion: 'actualizar' }], opId);
    expect(r.body).toMatchObject({ creados: 3, repetida: true });
    expect(await contar('SELECT count(*) AS n FROM animal')).toBe(antes);
  });
  it('omitir deja el existente como estaba', async () => {
    const r = await importar(dueno, 'animales', csv([['IDE', 'IDV', 'Sexo', 'Origen', 'Fecha de ingreso'], ['7001', 'Otra chapeta', 'H', 'Inventario inicial', ddmm(hoy())]]), [{ fila: 2, accion: 'omitir' }]);
    expect(r.body).toMatchObject({ creados: 0, actualizados: 0, omitidos: 1 });
    expect((await e.db.query('SELECT idv FROM animal WHERE id = $1', [existente])).rows[0].idv).toBe('Chapeta azul 7');
  });
});

describe('Importación de pesajes', () => {
  it('registra pesajes; el mismo día de un pesaje existente pide decisión; animales de otra finca son error', async () => {
    const d1 = sumarDias(hoy(), -5), d0 = sumarDias(hoy(), -100);
    const malo = csv([['IDE', 'Fecha', 'Peso (kg)', 'Método'], ['7002', ddmm(d1), '300', '']]);
    expect((await previa(dueno, 'pesajes', malo)).body.detalle[0].errores[0]).toMatch(/no hay un animal con ese IDE en esta finca/);
    const archivo = csv([['IDE', 'Fecha', 'Peso (kg)', 'Método'], ['7001', ddmm(d1), '320,5', 'Báscula'], ['7201', ddmm(d1), '290', ''], ['7001', ddmm(d0), '301', '']]);
    const p = await previa(dueno, 'pesajes', archivo);
    expect(p.body).toMatchObject({ nuevos: 2, conflictos: 1, conErrores: 0 });
    expect(p.body.detalle[2].existente.descripcion).toBe('Ya tiene un pesaje ese día (300 kg).');
    expect((await importar(dueno, 'pesajes', archivo)).status).toBe(422);
    const r = await importar(dueno, 'pesajes', archivo, [{ fila: 4, accion: 'omitir' }]);
    expect(r.body).toMatchObject({ creados: 2, omitidos: 1 });
    expect(await contar(`SELECT count(*) AS n FROM pesaje WHERE animal_id = $1`, [existente])).toBe(2);
    expect((await e.db.query(`SELECT metodo FROM pesaje WHERE animal_id = $1 AND kg = 320.5`, [existente])).rows[0].metodo).toBe('bascula');
    expect(deOtraFinca).toBeTruthy();
  });
});

describe('Bitácora', () => {
  it('lista usuario, archivo, resultado y cantidades; en la base no se modifica', async () => {
    const r = await api(e, 'GET', `/fincas/${f1}/importaciones`, dueno.token);
    expect(r.body.length).toBeGreaterThanOrEqual(5);
    expect(r.body.find((i: { resultado: string }) => i.resultado === 'aplicada')).toMatchObject({ usuario: 'Dueño importación' });
    expect((await api(e, 'GET', `/fincas/${f1}/importaciones`, operario.token)).status).toBe(200);
    await expect(e.admin.query(`UPDATE importacion SET resultado = 'aplicada' WHERE finca_id = $1`, [f1])).rejects.toThrow();
    await expect(e.admin.query(`DELETE FROM importacion WHERE finca_id = $1`, [f1])).rejects.toThrow();
  });
});
