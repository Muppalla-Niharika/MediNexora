/** The password rules. The server check and the live ticks on screen both use this list. */
export const PASSWORD_RULES = [
  { label: '8 or more characters', test: (p: string) => p.length >= 8, error: 'Password must be at least 8 characters long.' },
  { label: 'A letter (a–z)', test: (p: string) => /[A-Za-z]/.test(p), error: 'Password must include at least one letter.' },
  { label: 'A number (0–9)', test: (p: string) => /[0-9]/.test(p), error: 'Password must include at least one number.' },
  {
    label: 'A symbol like @ # . !',
    test: (p: string) => /[^A-Za-z0-9\s]/.test(p),
    error: 'Password must include at least one symbol, like @ or #.',
  },
] as const;
