export interface Animal {
  id: string; fincaId: string; ide: string | null; idv: string | null; rfid: string | null; nombre: string | null;
  sexo: 'M' | 'H'; fechaNacimiento: string | null; fechaNacimientoEstimada: boolean; razaId: string | null; cruce: string | null;
  castrado: boolean; origen: string; fechaIngreso: string; estado: string; estadoMotivo: string | null; version: number;
  categoria: string; categoriaNombre: string;
  ultimoPeso: { kg: number; arrobas: number; fecha: string } | null;
  gdp: { acumulada: number; periodo: number | null } | null; gdpLimitacion: string | null;
}
export interface EventoHistorial {
  id: string; tipo: string; ocurridoEn: string; registradoEn: string; sincronizadoEn: string; datos: Record<string, unknown>;
  kg: number | null; corregido: boolean; corrigeEventoId: string | null; motivo: string | null;
}
export interface FichaAnimal extends Animal {
  madre: { id: string; ide: string | null } | null; padre: { id: string; ide: string | null } | null;
  padreExterno: { id: string; nombre: string; tipo: string } | null; historial: EventoHistorial[];
}
