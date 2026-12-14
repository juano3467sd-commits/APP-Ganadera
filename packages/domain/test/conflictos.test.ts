import { describe, expect, it } from 'vitest';
import { analizarCambios } from '../src/conflictos';

describe('conflictos sin conexión', () => {
  it('aplica campos que nadie tocó aunque la versión haya cambiado', () => {
    const r = analizarCambios({ nombre: 'Lola', cruce: null }, { nombre: 'Lola', cruce: 'Brahman', idv: 'roja' }, { nombre: 'Lolita' });
    expect(r).toEqual({ aplicables: { nombre: 'Lolita' }, conflictos: [], sinCambios: [] });
  });
  it('mismo campo cambiado por otra persona a otro valor: conflicto, sin aplicar', () => {
    const r = analizarCambios({ nombre: 'Lola' }, { nombre: 'Lula' }, { nombre: 'Lolita' });
    expect(r.aplicables).toEqual({});
    expect(r.conflictos).toEqual([{ campo: 'nombre', base: 'Lola', actual: 'Lula', propuesto: 'Lolita' }]);
  });
  it('si ya quedó con el mismo valor no hay conflicto ni cambio', () => {
    const r = analizarCambios({ cruce: null }, { cruce: 'Gyr' }, { cruce: 'Gyr', castrado: undefined });
    expect(r).toEqual({ aplicables: {}, conflictos: [], sinCambios: ['cruce'] });
  });
  it('null y ausente son iguales', () => {
    expect(analizarCambios({ idv: null }, {}, { idv: 'azul' }).aplicables).toEqual({ idv: 'azul' });
  });
});
