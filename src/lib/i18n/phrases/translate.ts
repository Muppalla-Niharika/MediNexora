export type Phrases = Record<string, string>;

/** Translates one English sentence. Without a translation the English is shown. */
export function translatePhrase(phrases: Phrases, english: string, vars?: Record<string, string | number>): string {
  let text = phrases[english] ?? english;
  for (const [key, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${key}}`, String(value));
  return text;
}

/** Server messages that share one translated sentence. */
const SERVER_MESSAGES: [RegExp, string][] = [
  [/^Almost done\./, 'We sent you an email. Open it and press “Yes, it’s me”. Check your spam folder too.'],
  [/^Too many|rate-limited|temporarily paused requests/i, 'Too many attempts. Please wait a few minutes and try again.'],
  [/^Security (verification|check)/i, 'Security check failed. Please try again.'],
  [/^Password (must|does not|is too)/, 'Your password does not follow the rules yet. Complete every item marked ✗.'],
  [/18 or older|Data Protection Notice/, 'Please tick both boxes to continue.'],
  [/^This email link is invalid/, 'This email link is invalid or has expired. If you already confirmed your email, you can log in below. Otherwise, sign up again with the same email to get a new link.'],
];

/** Translates a message that came from the server. English readers always see the exact message. */
export function translateMessage(phrases: Phrases, message: string): string {
  if (!message || Object.keys(phrases).length === 0) return message;
  if (phrases[message]) return phrases[message];
  const tries = /^Invalid email or password\. (\d+) tr/.exec(message);
  if (tries) {
    return translatePhrase(
      phrases,
      'Invalid email or password. Tries left before password login is locked for 24 hours: {n}',
      { n: tries[1] ?? '' },
    );
  }
  const match = SERVER_MESSAGES.find(([pattern]) => pattern.test(message));
  return translatePhrase(phrases, match ? match[1] : 'Something went wrong. Please try again.');
}
