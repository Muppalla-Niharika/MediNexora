import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const unenrollSchema = z.object({
  factorId: z.string().uuid(),
});

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = unenrollSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid factor.' }, { status: 400 });

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.mfa.unenroll({ factorId: parsed.data.factorId });
  if (error) return NextResponse.json({ error: 'Could not disable 2FA.' }, { status: 400 });

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'mfa_unenrolled',
    entityType: 'account',
    entityId: auth.userId,
  });

  return NextResponse.json({ ok: true });
}
