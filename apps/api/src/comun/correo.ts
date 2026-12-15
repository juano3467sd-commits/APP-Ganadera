/** Adaptador de correo (intercambiable: consola en desarrollo, Brevo en producción — D-118). */
export interface MensajeCorreo { para: string; asunto: string; texto: string; html?: string }

export interface Correo {
  enviar(m: MensajeCorreo): Promise<void>;
}

export class CorreoConsola implements Correo {
  async enviar(m: MensajeCorreo) {
    // Solo en desarrollo: muestra el mensaje para poder probar enlaces sin proveedor de correo.
    console.info(`[correo:desarrollo] Para: ${m.para} · ${m.asunto}\n${m.texto}`);
  }
}

export class CorreoMemoria implements Correo {
  enviados: MensajeCorreo[] = [];
  async enviar(m: MensajeCorreo) { this.enviados.push(m); }
}

/**
 * Envío por la API HTTP de Brevo (plan gratuito: 300 correos al día). Se usa HTTP y no SMTP porque los servidores
 * gratuitos de Render no permiten conexiones SMTP salientes. Un fallo de envío se registra y no tumba la operación:
 * la invitación queda creada y se puede reenviar.
 */
export class CorreoBrevo implements Correo {
  constructor(
    private readonly apiKey: string,
    private readonly remitente: { email: string; nombre: string },
    private readonly registrar: (msg: string) => void = (msg) => console.error(msg),
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async enviar(m: MensajeCorreo) {
    try {
      const r = await this.fetchFn('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: this.remitente, to: [{ email: m.para }], subject: m.asunto, textContent: m.texto,
          ...(m.html ? { htmlContent: m.html } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) this.registrar(`[correo] Brevo respondió ${r.status} al enviar "${m.asunto}": ${(await r.text()).slice(0, 300)}`);
    } catch (e) {
      this.registrar(`[correo] No se pudo enviar "${m.asunto}": ${(e as Error).message}`);
    }
  }
}
