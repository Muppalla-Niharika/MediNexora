import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import {
  DEFAULT_LOCALE,
  getLocaleMeta,
  isValidLocale,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
} from '@/lib/i18n/locales';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

const schema = z.object({
  locale: z.string().trim().refine(isValidLocale, 'Please select a supported language.'),
});

export async function GET() {
  const cookieStore = await cookies();
  let locale = normalizeLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value ?? DEFAULT_LOCALE);
  let persistedInAccount = false;

  try {
    const auth = await getActiveAuthContext();
    if (auth) {
      const admin = createAdminClient();
      const { data } = await admin
        .from('accounts')
        .select('preferred_language')
        .eq('user_id', auth.userId)
        .maybeSingle();
      if (data?.preferred_language && isValidLocale(data.preferred_language)) {
        locale = data.preferred_language;
        persistedInAccount = true;
      }
    }
  } catch {
    // Public or unconfigured environment safely falls back to cookie locale.
  }

  return NextResponse.json({
    locale,
    meta: getLocaleMeta(locale),
    persistedInAccount,
  });
}

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Please select a supported language.' },
      { status: 400 },
    );
  }

  const locale = parsed.data.locale;
  let persistedInAccount = false;
  let accountPersistFailed = false;

  // Persist to account when signed in and Supabase is configured
  try {
    const auth = await getActiveAuthContext();
    if (auth) {
      const admin = createAdminClient();
      const { error } = await admin
        .from('accounts')
        .update({ preferred_language: locale })
        .eq('user_id', auth.userId);
      if (!error) {
        persistedInAccount = true;
      } else {
        accountPersistFailed = true;
      }
    }
  } catch {
    // Anonymous visitors or local unconfigured envs still persist via cookie cleanly.
  }

  const response = NextResponse.json({
    ok: true,
    locale,
    meta: getLocaleMeta(locale),
    persistedInAccount,
    ...(accountPersistFailed
      ? { warning: 'Language updated on this device, but could not be saved to your account. Please retry.' }
      : {}),
  });

  response.cookies.set(LOCALE_COOKIE_NAME, locale, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });

  return response;
}
