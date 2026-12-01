import { privateStorage } from '../files/storage.js';
import { generateInvoice } from '../invoices/invoice.service.js';
import { sendEmail } from '../notifications/email.js';
import { sendSms } from '../notifications/sms.js';
import { renderEmail } from '../notifications/templates.js';
import { logger } from '../../lib/logger.js';

/**
 * One handler per outbox topic. A handler must be IDEMPOTENT: if it succeeds but the worker crashes before
 * marking the row as sent, the same message will be delivered again, and that must be harmless.
 */

export type OutboxHandler = (payload: Record<string, unknown>) => Promise<void>;

interface EmailJob {
  to: string;
  template: string;
  data: Record<string, unknown>;
  attachments?: Array<{ key: string; filename: string; contentType: string }>;
}

export const handlers: Record<string, OutboxHandler> = {
  EMAIL_SEND: async (payload) => {
    const job = payload as unknown as EmailJob;
    if (!job.to) {
      logger.info({ template: job.template }, 'email skipped, the user has no email address');
      return;
    }
    const rendered = renderEmail(job.template, job.data ?? {});
    const attachments = await Promise.all(
      (job.attachments ?? []).map(async (attachment) => ({
        filename: attachment.filename,
        contentType: attachment.contentType,
        content: await privateStorage.get(attachment.key),
      })),
    );
    await sendEmail({ to: job.to, subject: rendered.subject, html: rendered.html, text: rendered.text, attachments });
  },

  SMS_SEND: async (payload) => {
    await sendSms({ to: String(payload.to), body: String(payload.body) });
  },

  INVOICE_GENERATE: async (payload) => {
    await generateInvoice(String(payload.orderId));
  },
};
