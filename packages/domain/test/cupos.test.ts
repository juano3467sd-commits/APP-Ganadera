import { describe, expect, it } from 'vitest';
import { PLAN_GRATUITO, validarAsignacion, usoActual, type PersonaEnCuenta } from '../src/cupos';

const titular: PersonaEnCuenta = { personaId: 'titular', esTitular: true, estado: 'activo', roles: ['propietario'] };
const p = (id: string, roles: PersonaEnCuenta['roles'], estado: PersonaEnCuenta['estado'] = 'activo'): PersonaEnCuenta =>
  ({ personaId: id, esTitular: false, estado, roles });

describe('Cupos del plan gratuito (§5.2)', () => {
  it('la suma de límites por rol es 19 (más el titular = 20)', () => {
    const suma = Object.values(PLAN_GRATUITO.porRol).reduce((a, b) => a + (b ?? 0), 0);
    expect(suma + 1).toBe(PLAN_GRATUITO.personasTotal);
  });
  it('el titular no consume el cupo de "propietarios adicionales"', () => {
    const personas = [titular, p('a', ['propietario']), p('b', ['propietario'])];
    expect(validarAsignacion(PLAN_GRATUITO, personas, 'c', 'propietario').permitido).toBe(true);
    personas.push(p('c', ['propietario']));
    expect(validarAsignacion(PLAN_GRATUITO, personas, 'd', 'propietario')).toMatchObject({ permitido: false, motivo: 'limite_rol:propietario' });
  });
  it('solo 1 veterinario adicional', () => {
    const personas = [titular, p('v1', ['veterinario'])];
    expect(validarAsignacion(PLAN_GRATUITO, personas, 'v2', 'veterinario').motivo).toBe('limite_rol:veterinario');
  });
  it('una persona con varios roles cuenta una vez en el total pero ocupa cada rol', () => {
    const personas = [titular, p('x', ['gerente', 'administrador'])];
    const uso = usoActual(personas);
    expect(uso.usoTotal).toBe(2);
    expect(uso.usoPorRol).toEqual({ gerente: 1, administrador: 1 });
  });
  it('invitaciones pendientes y bloqueados ocupan cupo; revocados lo liberan', () => {
    const personas = [titular, p('i', ['operario'], 'invitado'), p('b', ['operario'], 'bloqueado'), p('r', ['operario'], 'revocado')];
    const uso = usoActual(personas);
    expect(uso.usoTotal).toBe(3);
    expect(uso.usoPorRol.operario).toBe(2);
  });
  it('agregar un rol que la persona ya tiene no consume cupo', () => {
    const personas = [titular, p('o', ['operario'])];
    expect(validarAsignacion({ personasTotal: 2, porRol: { operario: 1 } }, personas, 'o', 'operario').permitido).toBe(true);
  });
  it('límite total aplicado aunque haya cupo de rol', () => {
    const personas = [titular, p('a', ['operario'])];
    expect(validarAsignacion({ personasTotal: 2, porRol: {} }, personas, 'nuevo', 'gerente').motivo).toBe('limite_total');
  });
  it('llenar exactamente los 19 cupos adicionales y rechazar el 20.º', () => {
    const personas: PersonaEnCuenta[] = [titular];
    let n = 0;
    for (const [rol, max] of Object.entries(PLAN_GRATUITO.porRol)) {
      for (let i = 0; i < (max ?? 0); i++) {
        const id = `u${n++}`;
        expect(validarAsignacion(PLAN_GRATUITO, personas, id, rol as never).permitido).toBe(true);
        personas.push(p(id, [rol as never]));
      }
    }
    expect(personas.length).toBe(20);
    expect(validarAsignacion(PLAN_GRATUITO, personas, 'extra', 'operario').permitido).toBe(false);
  });
});
