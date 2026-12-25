import { getEnv } from '../config/env.js';

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

function sanitizeLogText(value) {
  const raw = String(value || 'Unknown error');
  const apiKey = process.env.BREVO_API_KEY;
  const cleaned = apiKey && apiKey.length >= 6 ? raw.split(apiKey).join('[REDACTED]') : raw;
  return cleaned.replace(/[\r\n]+/g, ' ').slice(0, 240);
}

/**
 * Reusable Brevo HTTPS API email sender (never SMTP).
 * Failed emails are logged safely and never throw/crash the caller.
 */
export async function sendEmail({ to, subject, html, text }) {
  try {
    const env = getEnv();

    if (env.NODE_ENV === 'test') {
      return { sent: false, skipped: true, reason: 'test_environment' };
    }

    if (!env.BREVO_API_KEY || !env.MAIL_FROM) {
      console.warn('[email] Brevo not configured; skipping email send.');
      return { sent: false, skipped: true, reason: 'not_configured' };
    }

    const recipients = (Array.isArray(to) ? to : [to])
      .filter(Boolean)
      .map((email) => ({ email: String(email).trim() }));

    if (!recipients.length) {
      return { sent: false, skipped: true, reason: 'no_recipient' };
    }

    const response = await fetch(BREVO_SEND_URL, {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'LearnNest', email: env.MAIL_FROM },
        to: recipients,
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const reason = sanitizeLogText(`HTTP ${response.status}: ${body.message || response.statusText}`);
      console.error('[email] Brevo send failed:', reason);
      return { sent: false, skipped: false, reason };
    }

    return { sent: true, skipped: false };
  } catch (err) {
    const reason = sanitizeLogText(err?.message || err);
    console.error('[email] Brevo request error:', reason);
    return { sent: false, skipped: false, reason };
  }
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
