import { describe, expect, it } from 'vitest';
import { TIPOS_ALERTA, permisosEfectivos, puedeVerAlerta, transicionAlerta, transicionTarea, validarConfiguracionAlerta } from '../src';

const p = (rol: string) => permisosEfectivos({ roles: [rol as never], estadoMembresia: 'activo' });

describe('alertas y tareas', () => {
  it('las críticas son obligatorias y no se desactivan; la anticipación se valida', () => {
    expect(TIPOS_ALERTA.filter((x) => x.prioridad === 'critica').every((x) => x.obligatoria)).toBe(true);
    expect(validarConfiguracionAlerta('enfermedad_activa', false, null)).toMatch(/obligatoria/);
    expect(validarConfiguracionAlerta('parto_proximo', false, 10)).toBeNull();
    expect(validarConfiguracionAlerta('parto_proximo', true, -1)).toMatch(/0 a 365/);
    expect(validarConfiguracionAlerta('parto_vencido', true, 3)).toMatch(/no usa/);
    expect(validarConfiguracionAlerta('x', true, null)).toMatch(/desconocido/);
  });
  it('visibilidad por perfil: dirección todo (finanzas y auditoría con su permiso); veterinario lo técnico; operario solo lo suyo', () => {
    const a = (funcion: 'tecnica' | 'direccion' | 'finanzas' | 'auditoria', destinatarioId: string | null = null) => ({ funcion, destinatarioId });
    expect(puedeVerAlerta(p('propietario'), 'u', a('auditoria'))).toBe(true);
    expect(puedeVerAlerta(p('gerente'), 'u', a('finanzas'))).toBe(true);
    expect(puedeVerAlerta(p('administrador'), 'u', a('auditoria'))).toBe(true);
    expect(puedeVerAlerta(p('veterinario'), 'u', a('tecnica'))).toBe(true);
    expect(puedeVerAlerta(p('veterinario'), 'u', a('direccion'))).toBe(false);
    expect(puedeVerAlerta(p('veterinario'), 'u', a('finanzas', 'u'))).toBe(true); // dirigida a ella
    expect(puedeVerAlerta(p('operario'), 'u', a('tecnica'))).toBe(false);
    expect(puedeVerAlerta(p('operario'), 'u', a('direccion', 'u'))).toBe(true);
    expect(puedeVerAlerta(p('operario'), 'u', a('direccion', 'otro'))).toBe(false);
  });
  it('estados: ver no autoriza a cerrar; cerrar pide motivo; cerrada no se reabre', () => {
    expect(transicionAlerta('pendiente', 'vista', { puedeGestionar: false })).toBeNull();
    expect(transicionAlerta('vista', 'en_proceso', { puedeGestionar: false })).toMatch(/no tiene autorización/);
    expect(transicionAlerta('vista', 'resuelta', { puedeGestionar: true })).toMatch(/Indique/);
    expect(transicionAlerta('en_proceso', 'resuelta', { puedeGestionar: true, motivo: 'Vacuna aplicada' })).toBeNull();
    expect(transicionAlerta('resuelta', 'en_proceso', { puedeGestionar: true })).toMatch(/cerrada/);
    expect(transicionTarea('pendiente', 'en_proceso', { esResponsable: true, puedeGestionar: false })).toBeNull();
    expect(transicionTarea('pendiente', 'descartada', { esResponsable: true, puedeGestionar: false, nota: 'No aplica' })).toMatch(/Solo quien gestiona/);
    expect(transicionTarea('en_proceso', 'resuelta', { esResponsable: false, puedeGestionar: false, nota: 'Listo' })).toMatch(/Solo el responsable/);
    expect(transicionTarea('en_proceso', 'resuelta', { esResponsable: true, puedeGestionar: false, nota: '' })).toMatch(/nota/);
  });
});
