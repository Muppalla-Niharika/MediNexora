import { NextResponse, type NextRequest } from 'next/server';

/**
 * Validates that state-changing requests originate from our own site
 * (defense-in-depth alongside SameSite=Lax HttpOnly cookies).
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const originHeader = request.headers.get('origin');
  const hostHeader = request.headers.get('x-forwarded-host') ?? request.headers.get('host');

  // If no Origin header (e.g., server-to-server or same-origin curl), check Sec-Fetch-Site
  if (!originHeader) {
    const fetchSite = request.headers.get('sec-fetch-site');
    if (fetchSite === 'cross-site') return false;
    return true;
  }

  try {
    const originUrl = new URL(originHeader);
    const allowedAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (allowedAppUrl) {
      const configured = new URL(allowedAppUrl);
      if (originUrl.origin === configured.origin) return true;
    }
    if (hostHeader && originUrl.host === hostHeader) {
      return true;
    }
    // Allow localhost variants during local development
    if (
      process.env.NODE_ENV !== 'production' &&
      (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function rejectCrossOriginIfInvalid(request: NextRequest): NextResponse | null {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }
  return null;
}
