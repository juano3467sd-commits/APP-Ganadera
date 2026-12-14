export type EstadoCola = 'en_cola' | 'sincronizando' | 'sincronizado' | 'con_error' | 'en_revision' | 'rechazada';
export interface OperacionLocal {
  operationId: string;
  usuarioId: string;
  tipo: 'observacion.registrar' | 'pesaje.registrar' | 'movimiento.solicitar' | 'sanidad.registrar' | 'reproduccion.registrar' | 'ceba.iniciar' | 'alimentacion.registrar' | 'animal.editar' | 'animal.identidad' | 'animal.estado' | 'http.post';
  fincaId: string;
  ocurridoEn: string;
  registradoEn: string;
  payload: Record<string, unknown>;
  estado: EstadoCola;
  intentos: number;
  ultimoError?: string;
}
export interface AlmacenCola {
  listar(usuarioId: string): Promise<OperacionLocal[]>;
  guardar(op: OperacionLocal): Promise<void>;
  eliminar(operationId: string): Promise<void>;
}
