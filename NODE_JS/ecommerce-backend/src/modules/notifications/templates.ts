import { env } from '../../config/env.js';

/**
 * Email templates. Plain HTML that works in every mail client (no external CSS, no images).
 * Every value that comes from a user is escaped, so a name such as "<script>" is shown as text, not run.
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const str = (data: Record<string, unknown>, key: string): string => String(data[key] ?? '');

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;padding:28px">
        <tr><td><h2 style="margin:0 0 16px;color:#0f766e">${escapeHtml(env.COMPANY_NAME)}</h2>
        <h3 style="margin:0 0 12px">${escapeHtml(title)}</h3>
        ${bodyHtml}
        <p style="margin-top:28px;font-size:12px;color:#6b7280">This is an automated message from ${escapeHtml(env.COMPANY_NAME)}.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

const button = (href: string, label: string) =>
  `<p><a href="${escapeHtml(href)}" style="display:inline-block;background:#0f766e;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none">${escapeHtml(label)}</a></p>`;

export function renderEmail(template: string, data: Record<string, unknown>): RenderedEmail {
  switch (template) {
    case 'verify-email': {
      const name = str(data, 'name');
      const verifyUrl = str(data, 'verifyUrl');
      const token = str(data, 'token');
      return {
        subject: `Verify your email for ${env.COMPANY_NAME}`,
        html: layout(
          'Confirm your email address',
          `<p>Hi ${escapeHtml(name)}, thanks for signing up. Please confirm your email address within ${escapeHtml(data.expiresHours)} hours.</p>
           ${button(verifyUrl, 'Verify email')}
           <p>If the button does not work, use this token with POST /api/v1/auth/verify-email:</p>
           <p><code style="word-break:break-all">${escapeHtml(token)}</code></p>`,
        ),
        text: `Hi ${name}, confirm your email here: ${verifyUrl}`,
      };
    }

    case 'email-already-registered':
      return {
        subject: `Someone tried to register with this email`,
        html: layout(
          'You already have an account',
          `<p>Hi ${escapeHtml(str(data, 'name'))}, someone tried to create an account with this email address. If that was you, sign in or reset your password at ${escapeHtml(env.APP_URL)}.</p>
           <p>If it was not you, you can ignore this message.</p>`,
        ),
        text: 'An account already exists for this email. Sign in or reset your password.',
      };

    case 'reset-password': {
      const resetUrl = str(data, 'resetUrl');
      const token = str(data, 'token');
      return {
        subject: `Reset your ${env.COMPANY_NAME} password`,
        html: layout(
          'Reset your password',
          `<p>Hi ${escapeHtml(str(data, 'name'))}, we received a request to reset your password. This link expires in ${escapeHtml(data.expiresMinutes)} minutes.</p>
           ${button(resetUrl, 'Choose a new password')}
           <p>Or use this token with POST /api/v1/auth/reset-password:</p>
           <p><code style="word-break:break-all">${escapeHtml(token)}</code></p>
           <p>If you did not ask for this, ignore this email. Your password stays the same.</p>`,
        ),
        text: `Reset your password here (valid 30 minutes): ${resetUrl}`,
      };
    }

    case 'password-changed':
      return {
        subject: `Your ${env.COMPANY_NAME} password was changed`,
        html: layout(
          'Password changed',
          `<p>Hi ${escapeHtml(str(data, 'name'))}, your password was just changed. Your other sessions were signed out.</p>
           <p>If this was not you, reset your password immediately.</p>`,
        ),
        text: 'Your password was changed. If this was not you, reset it now.',
      };

    case 'order-confirmation': {
      const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
      const rows = items
        .map(
          (item) =>
            `<tr><td style="padding:6px 0">${escapeHtml(item.name)} x ${escapeHtml(item.quantity)}</td>
             <td align="right" style="padding:6px 0">${escapeHtml(item.lineTotal)}</td></tr>`,
        )
        .join('');
      const invoiceNote = data.invoiceAttached
        ? '<p>Your invoice is attached to this email as a PDF.</p>'
        : '';
      return {
        subject: `Order ${str(data, 'orderNumber')} is confirmed`,
        html: layout(
          'Thanks for your order',
          `<p>Hi ${escapeHtml(str(data, 'name'))}, we received your payment for order <strong>${escapeHtml(str(data, 'orderNumber'))}</strong>.</p>
           <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;margin-top:8px">${rows}
             <tr><td style="padding:10px 0;font-weight:bold">Total</td><td align="right" style="padding:10px 0;font-weight:bold">${escapeHtml(str(data, 'total'))}</td></tr>
           </table>
           ${invoiceNote}`,
        ),
        text: `Order ${str(data, 'orderNumber')} is confirmed. Total ${str(data, 'total')}.`,
      };
    }

    case 'payment-failed':
      return {
        subject: `Payment failed for order ${str(data, 'orderNumber')}`,
        html: layout(
          'Your payment did not go through',
          `<p>Hi ${escapeHtml(str(data, 'name'))}, the payment for order <strong>${escapeHtml(str(data, 'orderNumber'))}</strong> failed${data.reason ? `: ${escapeHtml(data.reason)}` : ''}.</p>
           <p>You can try again before the order expires at ${escapeHtml(str(data, 'expiresAt'))}.</p>`,
        ),
        text: `Payment failed for order ${str(data, 'orderNumber')}. Please retry before it expires.`,
      };

    case 'order-status': {
      const status = str(data, 'status');
      const tracking = data.trackingNumber ? `<p>Tracking number: <strong>${escapeHtml(data.trackingNumber)}</strong></p>` : '';
      return {
        subject: `Order ${str(data, 'orderNumber')}: ${status.toLowerCase().replace(/_/g, ' ')}`,
        html: layout(
          `Your order is ${status.toLowerCase()}`,
          `<p>Hi ${escapeHtml(str(data, 'name'))}, order <strong>${escapeHtml(str(data, 'orderNumber'))}</strong> is now <strong>${escapeHtml(status)}</strong>.</p>${tracking}`,
        ),
        text: `Order ${str(data, 'orderNumber')} is now ${status}.`,
      };
    }

    default:
      throw new Error(`unknown email template: ${template}`);
  }
}
