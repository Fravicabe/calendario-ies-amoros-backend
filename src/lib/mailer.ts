import { createTransport } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  /** Solo texto plano: sin HTML no hay riesgo de inyectar contenido en el correo. */
  text: string;
}

/** Envío de correo. La implementación SMTP se puede cambiar sin tocar el resto del código. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  user: string;
  pass: string;
  /** Remitente verificado en el proveedor. Si falta, se usa `user` (sirve en Gmail, no en Brevo). */
  from?: string | undefined;
  /** 465 (TLS directo, el de Gmail) por defecto. */
  port?: number | undefined;
}

export interface SmtpTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
}

export interface MailTransport {
  sendMail(
    mail: MailMessage & { from: { name: string; address: string } },
  ): Promise<{ accepted?: unknown[]; rejected?: unknown[] } | undefined>;
}

export const MAIL_FROM_NAME = 'Calendario IES Hermanos Amorós';

/**
 * Correo por SMTP (Gmail con contraseña de aplicación). Siempre cifrado: TLS directo en el
 * puerto 465 o STARTTLS obligatorio en otro puerto. Tiempos de espera cortos para no agotar
 * la función de Vercel.
 */
export function createSmtpMailer(
  config: SmtpConfig,
  transportFactory: (options: SmtpTransportOptions) => MailTransport = (options) =>
    createTransport(options),
): Mailer {
  const port = config.port ?? 465;
  const transport = transportFactory({
    host: config.host,
    port,
    secure: port === 465,
    requireTLS: true,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message) {
      const info = await transport.sendMail({
        from: { name: MAIL_FROM_NAME, address: config.from ?? config.user },
        ...message,
      });
      // Si el servidor acepta la conexión pero rechaza al destinatario, no cuenta como enviado.
      if (info?.rejected?.length || info?.accepted?.length === 0) {
        throw new Error('El servidor SMTP rechazó al destinatario');
      }
    },
  };
}

/** Guarda los correos en memoria en lugar de enviarlos. Para tests y desarrollo local. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}
