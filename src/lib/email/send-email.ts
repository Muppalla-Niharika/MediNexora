import 'server-only';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Sends one email through Resend. Returns false instead of throwing, so it never blocks a login. */
export async function sendEmail(message: { to: string; subject: string; html: string; text: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || 'MediNexora <noreply@medinexora.xyz>',
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
      signal: AbortSignal.timeout(4000),
    });
    // Status code only: never log the address or the key.
    if (!res.ok) console.error('[MediNexora] Email was not accepted:', res.status);
    return res.ok;
  } catch {
    console.error('[MediNexora] Email service did not answer.');
    return false;
  }
}
