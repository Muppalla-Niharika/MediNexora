import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext, createServerSupabase } from '@/lib/supabase/server';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';

export async function GET() {
  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return NextResponse.json({ error: 'Could not read 2FA status.' }, { status: 500 });

  const verified = (data?.totp ?? []).filter((f) => f.status === 'verified');
  return NextResponse.json({
    ok: true,
    enabled: verified.length > 0,
    factors: verified.map((f) => ({ id: f.id, friendlyName: f.friendly_name, createdAt: f.created_at })),
  });
}

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'MediNexora Authenticator',
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || 'Could not start two-factor setup.' },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  });
}
