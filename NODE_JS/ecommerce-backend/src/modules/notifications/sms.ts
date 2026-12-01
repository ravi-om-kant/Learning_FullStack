import { mkdir, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { outboxDir } from '../files/storage.js';

/**
 * SMS delivery behind one function. The provider is chosen by SMS_PROVIDER:
 *  - console:  free. Writes to storage/outbox/sms.log (and the log) so you can read the OTP while developing.
 *  - textbelt: free test key "textbelt" (limited to one text per day, for trying it out). Real SMS.
 *  - twilio:   trial account (free credit). Trial accounts can only text numbers you have verified.
 *  - memory:   captured in an array for the tests.
 */

export interface SmsMessage {
  to: string;
  body: string;
}

export const memorySms: SmsMessage[] = [];

const maskPhone = (phone: string) => `${phone.slice(0, 3)}******${phone.slice(-2)}`;

export async function sendSms(message: SmsMessage): Promise<void> {
  switch (env.SMS_PROVIDER) {
    case 'memory':
      memorySms.push(message);
      return;

    case 'console': {
      await mkdir(outboxDir, { recursive: true });
      await appendFile(path.join(outboxDir, 'sms.log'), `${new Date().toISOString()} to=${message.to} body=${message.body}\n`);
      logger.info({ to: maskPhone(message.to) }, 'SMS written to the console outbox (storage/outbox/sms.log)');
      return;
    }

    case 'textbelt':
      await sendWithTextbelt(message);
      return;

    case 'twilio':
      await sendWithTwilio(message);
      return;
  }
}

/** Textbelt's API takes digits (country code included) in the "phone" field. */
async function sendWithTextbelt(message: SmsMessage): Promise<void> {
  const response = await fetch('https://textbelt.com/text', {
    method: 'POST',
    body: new URLSearchParams({
      phone: message.to.replace(/^\+/, ''),
      message: message.body,
      key: env.TEXTBELT_KEY,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const result = (await response.json()) as { success: boolean; error?: string };
  if (!result.success) {
    throw new Error(`Textbelt rejected the SMS: ${result.error ?? 'unknown error'}`);
  }
}

/** Twilio REST API: POST /Accounts/{AccountSid}/Messages.json with HTTP Basic auth and form fields To, From, Body. */
async function sendWithTwilio(message: SmsMessage): Promise<void> {
  const credentials = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: message.to, From: env.TWILIO_FROM_NUMBER, Body: message.body }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    // Do not include the message body in the error: it may contain a one-time code.
    throw new Error(`Twilio responded with HTTP ${response.status}`);
  }
}
