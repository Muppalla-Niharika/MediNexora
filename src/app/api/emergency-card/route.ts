import { NextResponse, type NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { emergencyCardSchema } from '@/lib/domain/validation';
import { generateOpaqueToken, hashToken } from '@/lib/security/crypto';
import { deriveEmergencyCardToken, renderEmergencyQr } from '@/lib/security/emergency-qr';
import { logAuditEvent } from '@/lib/security/audit';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const profileId = auth.activeProfileId;
  if (!profileId) return NextResponse.json({ ok: true, card: null });

  const admin = createAdminClient();
  const { data: card } = await admin
    .from('emergency_cards')
    .select(
      'id, include_blood_group, include_allergies, include_medicines, include_conditions, include_surgeries, include_emergency_contact, emergency_note, expires_at, view_count, last_viewed_at, revoked_at, updated_at',
    )
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .maybeSingle();

  return NextResponse.json({ ok: true, card: card ?? null });
}

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const limitStatus = await checkRateLimit(`emergency-card:user:${hashToken(auth.userId).slice(0, 16)}`, 20, 3600);
  if (limitStatus === 'unavailable') {
    return NextResponse.json({ error: 'Emergency card service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
  if (limitStatus === 'limited') {
    return NextResponse.json({ error: 'Too many emergency card updates. Please wait before trying again.' }, { status: 429 });
  }

  const profileId = auth.activeProfileId;
  if (!profileId) return NextResponse.json({ error: 'Select a patient profile first.' }, { status: 400 });

  const body = await request.json().catch(() => null);
  const parsed = emergencyCardSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid emergency card settings.' },
      { status: 400 },
    );
  }

  const rotateToken = Boolean(body?.rotateToken);
  const admin = createAdminClient();

  const { data: existing } = await admin
    .from('emergency_cards')
    .select('id, revoked_at, expires_at')
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .maybeSingle();

  const shouldIssueNewToken = !existing || Boolean(existing.revoked_at) || rotateToken;
  const newCardId = existing?.id ?? randomUUID();
  // created_at records when the current QR was issued; the QR is worked out from it.
  const issuedAt = new Date().toISOString();
  const rawToken = shouldIssueNewToken
    ? (deriveEmergencyCardToken(newCardId, issuedAt) ?? generateOpaqueToken(24))
    : null;
  const keepExpiry = Boolean(body?.keepExpiry) && Boolean(existing);
  const expiresAt = keepExpiry
    ? (existing?.expires_at ?? null)
    : parsed.data.expiresInDays && parsed.data.expiresInDays > 0
      ? new Date(Date.now() + parsed.data.expiresInDays * 86_400_000).toISOString()
      : null;

  let cardId = existing?.id ?? null;

  if (!existing) {
    const { data: inserted, error } = await admin
      .from('emergency_cards')
      .insert({
        id: newCardId,
        created_at: issuedAt,
        owner_user_id: auth.userId,
        patient_profile_id: profileId,
        token_hash: hashToken(rawToken!),
        include_blood_group: parsed.data.includeBloodGroup,
        include_allergies: parsed.data.includeAllergies,
        include_medicines: parsed.data.includeMedicines,
        include_conditions: parsed.data.includeConditions,
        include_surgeries: parsed.data.includeSurgeries,
        include_emergency_contact: parsed.data.includeEmergencyContact,
        emergency_note: parsed.data.emergencyNote || null,
        expires_at: expiresAt,
        revoked_at: null,
      })
      .select('id')
      .single();
    if (error || !inserted) {
      return NextResponse.json({ error: 'Could not create emergency health card.' }, { status: 500 });
    }
    cardId = inserted.id;
  } else {
    const updatePayload: Record<string, unknown> = {
      include_blood_group: parsed.data.includeBloodGroup,
      include_allergies: parsed.data.includeAllergies,
      include_medicines: parsed.data.includeMedicines,
      include_conditions: parsed.data.includeConditions,
      include_surgeries: parsed.data.includeSurgeries,
      include_emergency_contact: parsed.data.includeEmergencyContact,
      emergency_note: parsed.data.emergencyNote || null,
      expires_at: expiresAt,
    };
    if (shouldIssueNewToken && rawToken) {
      updatePayload.token_hash = hashToken(rawToken);
      updatePayload.created_at = issuedAt;
      updatePayload.revoked_at = null;
      updatePayload.view_count = 0;
    }
    const { error } = await admin
      .from('emergency_cards')
      .update(updatePayload)
      .eq('id', existing.id)
      .eq('owner_user_id', auth.userId);
    if (error) {
      return NextResponse.json({ error: 'Could not update emergency health card.' }, { status: 500 });
    }
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: shouldIssueNewToken ? 'emergency_card_qr_rotated' : 'emergency_card_updated',
    entityType: 'emergency_card',
    entityId: cardId ?? undefined,
  });

  const qr = rawToken ? await renderEmergencyQr(rawToken) : null;

  return NextResponse.json({
    ok: true,
    cardId,
    qrRotated: shouldIssueNewToken,
    cardUrl: qr?.cardUrl ?? null,
    qrDataUrl: qr?.qrDataUrl ?? null,
    expiresAt,
  });
}

export async function DELETE(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const profileId = auth.activeProfileId;
  if (!profileId) return NextResponse.json({ error: 'Select a patient profile first.' }, { status: 400 });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('emergency_cards')
    .update({ revoked_at: new Date().toISOString() })
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: 'No active QR code to revoke.' }, { status: 404 });
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'emergency_card_revoked',
    entityType: 'emergency_card',
    entityId: data.id,
  });

  return NextResponse.json({ ok: true });
}
