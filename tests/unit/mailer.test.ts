import { describe, expect, it, vi } from 'vitest';
import {
  createSmtpMailer,
  MAIL_FROM_NAME,
  MemoryMailer,
  type MailTransport,
  type SmtpTransportOptions,
} from '../../src/lib/mailer.js';

const message = { to: 'alumna.inventada@alu.edu.gva.es', subject: 'Asunto', text: 'Texto' };

function fakeTransport() {
  const options: SmtpTransportOptions[] = [];
  const sendMail = vi.fn<MailTransport['sendMail']>(() => Promise.resolve({}));
  const factory = (o: SmtpTransportOptions): MailTransport => {
    options.push(o);
    return { sendMail };
  };
  return { options, sendMail, factory };
}

describe('mailer SMTP', () => {
  it('usa TLS en el 465 por defecto, con tiempos de espera, y envía como remitente la cuenta', async () => {
    const t = fakeTransport();
    const config = { host: 'smtp.example.test', user: 'envios@example.test', pass: 'inventada' };
    await createSmtpMailer(config, t.factory).send(message);
    expect(t.options[0]).toMatchObject({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      requireTLS: true,
      auth: { user: 'envios@example.test', pass: 'inventada' },
    });
    expect(t.options[0]?.socketTimeout).toBeGreaterThan(0);
    expect(t.sendMail).toHaveBeenCalledWith({
      from: { name: MAIL_FROM_NAME, address: 'envios@example.test' },
      ...message,
    });
  });

  it('en otro puerto exige STARTTLS', async () => {
    const t = fakeTransport();
    const config = { host: 'h', user: 'u@example.test', pass: 'p', port: 587 };
    await createSmtpMailer(config, t.factory).send(message);
    expect(t.options[0]).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });

  it('con SMTP_FROM envía desde el remitente verificado, no desde el login (Brevo)', async () => {
    const t = fakeTransport();
    const config = {
      host: 'smtp-relay.example.test',
      user: 'login-inventado@smtp.example.test',
      pass: 'inventada',
      from: 'calendario@example.test',
    };
    await createSmtpMailer(config, t.factory).send(message);
    expect(t.options[0]?.auth.user).toBe('login-inventado@smtp.example.test');
    expect(t.sendMail).toHaveBeenCalledWith({
      from: { name: MAIL_FROM_NAME, address: 'calendario@example.test' },
      ...message,
    });
  });

  it('falla si el servidor rechaza al destinatario aunque acepte la conexión', async () => {
    const t = fakeTransport();
    t.sendMail.mockResolvedValueOnce({ accepted: [], rejected: [message.to] });
    await expect(
      createSmtpMailer({ host: 'h', user: 'u', pass: 'p' }, t.factory).send(message),
    ).rejects.toThrow('rechazó al destinatario');
  });

  it('propaga los errores de envío', async () => {
    const t = fakeTransport();
    t.sendMail.mockRejectedValueOnce(new Error('SMTP caído'));
    await expect(
      createSmtpMailer({ host: 'h', user: 'u', pass: 'p' }, t.factory).send(message),
    ).rejects.toThrow('SMTP caído');
  });

  it('la implementación por defecto crea un transporte de nodemailer', () => {
    expect(() =>
      createSmtpMailer({ host: 'smtp.example.test', user: 'u', pass: 'p' }),
    ).not.toThrow();
  });
});

describe('mailer en memoria', () => {
  it('guarda los correos en lugar de enviarlos', async () => {
    const mailer = new MemoryMailer();
    await mailer.send(message);
    expect(mailer.sent).toEqual([message]);
  });
});
