/** Adaptador de correo (intercambiable: consola en desarrollo, SES/Resend en producción cuando se autorice). */
export interface Correo {
  enviar(m: { para: string; asunto: string; texto: string }): Promise<void>;
}

export class CorreoConsola implements Correo {
  async enviar(m: { para: string; asunto: string; texto: string }) {
    // Solo en desarrollo: muestra el mensaje para poder probar enlaces sin proveedor de correo.
    console.info(`[correo:desarrollo] Para: ${m.para} · ${m.asunto}\n${m.texto}`);
  }
}

export class CorreoMemoria implements Correo {
  enviados: { para: string; asunto: string; texto: string }[] = [];
  async enviar(m: { para: string; asunto: string; texto: string }) { this.enviados.push(m); }
}
