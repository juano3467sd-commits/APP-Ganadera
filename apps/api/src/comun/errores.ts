export class ErrorApp extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public detalles?: unknown) {
    super(mensaje);
  }
}
export const noAutenticado = (m = 'Debe iniciar sesión.') => new ErrorApp(401, 'no_autenticado', m);
/** Para recursos de otra finca/cuenta se responde 404: no se revela que existen. */
export const noEncontrado = (m = 'Recurso no encontrado.') => new ErrorApp(404, 'no_encontrado', m);
export const prohibido = (m = 'No tiene permiso para esta acción.') => new ErrorApp(403, 'prohibido', m);
export const conflicto = (codigo: string, m: string, detalles?: unknown) => new ErrorApp(409, codigo, m, detalles);
export const invalido = (codigo: string, m: string, detalles?: unknown) => new ErrorApp(422, codigo, m, detalles);
