import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  MATRIZ, RECURSOS, RECURSOS_FINANCIEROS, ROLES, permisosEfectivos, puede, puedeAprobarSolicitud,
  type ContextoPermisos, type Rol,
} from '../src/permisos';

const ctx = (roles: Rol[], estadoMembresia: ContextoPermisos['estadoMembresia'] = 'activo', concesiones?: ContextoPermisos['concesiones']): ContextoPermisos =>
  ({ roles, estadoMembresia, concesiones });

describe('Prueba de aceptación 2: veterinario y operario sin información financiera', () => {
  for (const rol of ['veterinario', 'operario'] as Rol[]) {
    for (const recurso of RECURSOS_FINANCIEROS) {
      it(`${rol} no puede leer ${recurso}`, () => {
        expect(puede(ctx([rol]), recurso, 'leer')).toBe(false);
      });
    }
  }
});

describe('Prueba de aceptación 3: múltiples roles no obtienen permisos prohibidos', () => {
  it('veterinario + operario no acceden a finanzas', () => {
    const p = permisosEfectivos(ctx(['veterinario', 'operario']));
    for (const r of RECURSOS_FINANCIEROS) expect(p.has(`${r}:leer`)).toBe(false);
  });
  it('una concesión explícita no abre finanzas a un rol operativo', () => {
    expect(puede(ctx(['operario'], 'activo', ['finanzas:leer']), 'finanzas', 'leer')).toBe(false);
    expect(puede(ctx(['invitado'], 'activo', ['informes_financieros:leer']), 'informes_financieros', 'leer')).toBe(false);
  });
  it('invitado sin concesiones no tiene permisos', () => {
    expect(permisosEfectivos(ctx(['invitado'])).size).toBe(0);
  });
  it('invitado con concesión no financiera la obtiene', () => {
    expect(puede(ctx(['invitado'], 'activo', ['animales:leer']), 'animales', 'leer')).toBe(true);
  });
  it('operario que solicita un movimiento no puede aprobarlo aunque tenga también rol de veterinario', () => {
    expect(puede(ctx(['operario', 'veterinario']), 'movimientos', 'aprobar')).toBe(false);
  });
  it('quien solicita no aprueba su propia solicitud si hay otro aprobador', () => {
    const r = puedeAprobarSolicitud({ ctx: ctx(['administrador']), recurso: 'movimientos', solicitanteId: 'u1', aprobadorId: 'u1', hayOtroAprobadorDisponible: true });
    expect(r.permitido).toBe(false);
  });
  it('administrador no se autoaprueba ni siendo el único aprobador', () => {
    const r = puedeAprobarSolicitud({ ctx: ctx(['administrador']), recurso: 'movimientos', solicitanteId: 'u1', aprobadorId: 'u1', hayOtroAprobadorDisponible: false });
    expect(r.permitido).toBe(false);
  });
  it('propietario único aprobador puede autoaprobar y queda marcado', () => {
    const r = puedeAprobarSolicitud({ ctx: ctx(['propietario']), recurso: 'compras_ventas', solicitanteId: 'u1', aprobadorId: 'u1', hayOtroAprobadorDisponible: false });
    expect(r).toEqual({ permitido: true, autoaprobacion: true });
  });
  it('editar no concede aprobar: administrador no aprueba ventas', () => {
    expect(puede(ctx(['administrador']), 'compras_ventas', 'editar')).toBe(true);
    expect(puede(ctx(['administrador']), 'compras_ventas', 'aprobar')).toBe(false);
  });
});

describe('Usuarios bloqueados o revocados', () => {
  for (const estado of ['bloqueado', 'revocado', 'invitado'] as const) {
    it(`${estado}: sin permisos aunque tenga rol de propietario`, () => {
      expect(permisosEfectivos(ctx(['propietario'], estado)).size).toBe(0);
    });
  }
});

describe('Coherencia de la matriz', () => {
  it('ningún rol no directivo figura en recursos financieros', () => {
    for (const r of RECURSOS_FINANCIEROS) {
      for (const rol of ['veterinario', 'operario', 'invitado'] as Rol[]) expect(MATRIZ[r][rol]).toBeUndefined();
    }
  });
  it('solo el propietario puede archivar fincas', () => {
    for (const rol of ROLES) expect(puede(ctx([rol]), 'finca_archivar', 'aprobar')).toBe(rol === 'propietario');
  });
  it('la documentación incluye cada recurso financiero restringido', () => {
    const doc = readFileSync(fileURLToPath(new URL('../../../docs/fase-0/06-matriz-permisos.md', import.meta.url)), 'utf8');
    expect(doc).toContain('**Finanzas**');
    expect(doc).toContain('Informes financieros');
    expect(RECURSOS.length).toBeGreaterThan(20);
  });
});
