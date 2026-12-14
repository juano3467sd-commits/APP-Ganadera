import { describe, expect, it } from 'vitest';
import { leerFecha, leerNumero, leerSiNo, mapearEncabezados, parsearCsv, validarFilaAnimal, validarFilaPesaje } from '../src/importacion';

const ide = { longitudMinima: 4, longitudMaxima: 7 };
const hoy = '2026-12-14';
const base = { ide: '1234', sexo: 'H', origen: 'Inventario inicial', fechaIngreso: '01/12/2026' };

describe('encabezados', () => {
  it('se reconocen sin importar tildes, mayúsculas ni orden; informa faltantes y desconocidas', () => {
    const r = mapearEncabezados(['fecha de INGRESO', 'sexo', 'Ide', 'Color'], 'animales');
    expect(r.indices).toMatchObject({ fechaIngreso: 0, sexo: 1, ide: 2 });
    expect(r.faltantes).toEqual(['Origen']);
    expect(r.desconocidas).toEqual(['Color']);
  });
});

describe('lectura de celdas', () => {
  it('fechas DD/MM/AAAA, ISO y de Excel; rechaza fechas imposibles', () => {
    expect(leerFecha('05/03/2024')).toBe('2024-03-05');
    expect(leerFecha('5-3-2024')).toBe('2024-03-05');
    expect(leerFecha('2024-03-05')).toBe('2024-03-05');
    expect(leerFecha(new Date(Date.UTC(2024, 2, 5)))).toBe('2024-03-05');
    expect(leerFecha('31/02/2024')).toBe('invalida');
    expect(leerFecha('03/05/24')).toBe('invalida');
    expect(leerFecha('')).toBeNull();
  });
  it('números con coma o punto decimal; rechaza separadores de miles', () => {
    expect(leerNumero('345,5')).toBe(345.5);
    expect(leerNumero('345.5')).toBe(345.5);
    expect(leerNumero(320)).toBe(320);
    expect(leerNumero('1.234,5')).toBe('invalido');
    expect(leerNumero('abc')).toBe('invalido');
  });
  it('sí y no', () => {
    expect(leerSiNo('Sí')).toBe(true);
    expect(leerSiNo('no')).toBe(false);
    expect(leerSiNo('tal vez')).toBe('invalido');
  });
});

describe('filas de animales', () => {
  it('fila válida normalizada', () => {
    const r = validarFilaAnimal({ ...base, ide: ' ab12 ', castrado: '', pesoKg: '320,5', raza: 'Brahman' }, { hoy, ide });
    expect(r.errores).toEqual([]);
    expect(r.datos).toMatchObject({ ide: 'AB12', sexo: 'H', origen: 'inventario_inicial', fechaIngreso: '2026-12-01', pesoKg: 320.5, raza: 'Brahman', castrado: null });
  });
  it('reúne todos los errores de la fila', () => {
    const r = validarFilaAnimal({ ide: '', sexo: 'X', origen: 'Nacido', fechaIngreso: '20/12/2026', fechaNacimiento: '31/02/2024', castrado: 'Sí', pesoKg: '-3' }, { hoy, ide });
    expect(r.datos).toBeNull();
    expect(r.errores).toEqual(expect.arrayContaining([
      'Sexo: "X" no es válido (M o H).', 'IDE: obligatorio. Solo los animales comprados pueden quedar sin IDE temporalmente.',
      'Fecha de nacimiento: use DD/MM/AAAA.', 'Fecha de ingreso: no puede estar en el futuro.',
    ]));
  });
  it('comprado sin IDE se acepta, pero no con peso; hembra castrada no; nacimiento posterior al ingreso no', () => {
    expect(validarFilaAnimal({ ...base, ide: '', origen: 'Comprado' }, { hoy, ide }).errores).toEqual([]);
    expect(validarFilaAnimal({ ...base, ide: '', origen: 'Comprado', pesoKg: 300 }, { hoy, ide }).errores).toEqual(['Peso de ingreso: requiere IDE para registrarse como pesaje.']);
    expect(validarFilaAnimal({ ...base, castrado: 'Sí' }, { hoy, ide }).errores).toEqual(['Castrado: solo los machos pueden marcarse como castrados.']);
    expect(validarFilaAnimal({ ...base, fechaNacimiento: '02/12/2026' }, { hoy, ide }).errores).toEqual(['La fecha de nacimiento es posterior a la de ingreso.']);
  });
  it('IDE con la longitud de la configuración', () => {
    expect(validarFilaAnimal({ ...base, ide: '123' }, { hoy, ide }).errores[0]).toMatch(/^IDE:/);
  });
});

describe('filas de pesajes', () => {
  it('válida con método por defecto manual; inválida con fecha futura y peso fuera de rango', () => {
    expect(validarFilaPesaje({ ide: '1234', fecha: '10/12/2026', kg: '345,5' }, { hoy }).datos).toEqual({ ide: '1234', fecha: '2026-12-10', kg: 345.5, metodo: 'manual' });
    expect(validarFilaPesaje({ ide: '1234', fecha: '10/12/2026', kg: 300, metodo: 'Báscula' }, { hoy }).datos?.metodo).toBe('bascula');
    expect(validarFilaPesaje({ ide: '1234', fecha: '15/12/2026', kg: '2500' }, { hoy }).errores).toEqual(['Fecha: no puede estar en el futuro.', 'Peso: debe estar entre 0 y 2.000 kg.']);
  });
});

describe('CSV', () => {
  it('detecta punto y coma, respeta comillas y BOM, ignora filas vacías', () => {
    expect(parsearCsv('﻿IDE;Sexo;Nombre\r\n1234;H;"Lucero; la ""mona"""\r\n;;\r\n')).toEqual([['IDE', 'Sexo', 'Nombre'], ['1234', 'H', 'Lucero; la "mona"']]);
    expect(parsearCsv('IDE,Fecha,Peso (kg)\n1234,10/12/2026,"345,5"')).toEqual([['IDE', 'Fecha', 'Peso (kg)'], ['1234', '10/12/2026', '345,5']]);
  });
});
