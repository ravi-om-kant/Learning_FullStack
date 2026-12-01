import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { outboxDir } from '../files/storage.js';

/**
 * Email delivery behind one function. The provider is chosen by EMAIL_PROVIDER:
 *  - ethereal: free test SMTP account created automatically. Messages are not delivered to real inboxes,
 *              but each one gets a preview URL in the logs.
 *  - smtp:     any SMTP service (Brevo, Mailtrap, Gmail with an app password, your own server).
 *  - console:  writes the HTML to storage/outbox/emails so you can open it in a browser.
 *  - memory:   keeps messages in an array. Used by the tests.
 */

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}

export const memoryEmails: EmailMessage[] = [];

// Fail fast when an SMTP server does not answer. Without these, one unreachable server can hold a worker for minutes.
const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

let transporter: Promise<Transporter> | undefined;

function getTransporter(): Promise<Transporter> {
  transporter ??= (async () => {
    if (env.EMAIL_PROVIDER === 'ethereal') {
      const account = await nodemailer.createTestAccount();
      logger.info({ user: account.user }, 'created a free Ethereal test inbox (preview links are logged)');
      return nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        ...SMTP_TIMEOUTS,
        auth: { user: account.user, pass: account.pass },
      });
    }
    return nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...SMTP_TIMEOUTS,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  })();
  return transporter;
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  switch (env.EMAIL_PROVIDER) {
    case 'memory':
      memoryEmails.push(message);
      return;

    case 'console': {
      await mkdir(path.join(outboxDir, 'emails'), { recursive: true });
      const file = path.join(outboxDir, 'emails', `${Date.now()}-${randomUUID()}.html`);
      const attachmentNote = (message.attachments ?? []).map((a) => `<!-- attachment: ${a.filename} -->`).join('\n');
      await writeFile(file, `${message.html}\n${attachmentNote}`, 'utf8');
      logger.info({ subject: message.subject, file }, 'email written to the console outbox');
      return;
    }

    case 'ethereal':
    case 'smtp': {
      const transport = await getTransporter();
      const info = await transport.sendMail({
        from: env.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      });
      if (env.EMAIL_PROVIDER === 'ethereal') {
        logger.info({ previewUrl: nodemailer.getTestMessageUrl(info) }, 'Ethereal preview link');
      }
      return;
    }
  }
}
