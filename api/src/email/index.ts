// Outgoing email behind a small interface, like the LLM provider: Resend when RESEND_API_KEY is set, a console
// logger in development, nothing in production without a key (the recruiter copies the link by hand instead).
import { config } from '../config';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  readonly name: string;
  /** 'sent' when a provider accepted it, 'logged' when it was only written to the console (dev). Throws on failure. */
  send(message: EmailMessage): Promise<'sent' | 'logged'>;
}

/** https://resend.com/docs/api-reference/emails/send-email */
export class ResendSender implements EmailSender {
  readonly name = 'resend';
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(m: EmailMessage): Promise<'sent'> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Email provider returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return 'sent';
  }
}

/** Development only: prints the email (including the link) to the API console. */
export class LogSender implements EmailSender {
  readonly name = 'console';
  async send(m: EmailMessage): Promise<'logged'> {
    console.log(`\n[email, not sent: set RESEND_API_KEY to send] To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n`);
    return 'logged';
  }
}

let override: EmailSender | null | undefined;

/** The configured sender, or null when email is not set up (production without RESEND_API_KEY). */
export function getEmail(): EmailSender | null {
  if (override !== undefined) return override;
  if (config.resendApiKey) return new ResendSender(config.resendApiKey, config.emailFrom);
  // Tests opt in with setEmailForTests(); production without a key has no email.
  return config.isProduction || config.isTest ? null : new LogSender();
}

/** For tests only. Pass undefined to restore the default. */
export function setEmailForTests(sender: EmailSender | null | undefined) {
  override = sender;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function inviteEmail(p: { name: string; jobTitle: string; link: string; minutes: number; expiresAt: Date | null }): Omit<EmailMessage, 'to'> {
  const expiry = p.expiresAt
    ? `The link works until ${p.expiresAt.toUTCString()}.`
    : '';
  const text = [
    `Hi ${p.name},`,
    '',
    `You're invited to complete a short work-sample task for the ${p.jobTitle} role.`,
    `It takes up to ${p.minutes} minutes. The timer starts only when you click Start. Your draft is saved every 30 seconds and when you leave the page.`,
    `A person reviews every answer and makes the decision. The AI is given only your answer, not your name or email.`,
    '',
    `Start here: ${p.link}`,
    expiry,
    '',
    'This link is personal. Please do not share it.',
  ].join('\n');
  const html = `<p>Hi ${escapeHtml(p.name)},</p>
<p>You're invited to complete a short work-sample task for the <strong>${escapeHtml(p.jobTitle)}</strong> role.</p>
<p>It takes up to ${p.minutes} minutes. The timer starts only when you click Start. Your draft is saved every 30 seconds and when you leave the page.
A person reviews every answer and makes the decision. The AI is given only your answer, not your name or email.</p>
<p><a href="${escapeHtml(p.link)}">Start the task</a></p>
<p style="color:#666">${escapeHtml(expiry)} This link is personal. Please do not share it.</p>`;
  return { subject: `Your work-sample task for ${p.jobTitle}`, text, html };
}
