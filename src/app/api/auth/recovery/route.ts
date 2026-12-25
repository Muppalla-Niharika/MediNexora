import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateOpaqueToken, hashToken, verifySecret } from '@/lib/security/crypto';
import { consumeRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { verifyPasswordWithoutMutatingSession } from '@/lib/security/ephemeral-auth';
import {
  executeResumableRecoveryOperation,
  RECOVERY_OP_COOKIE,
} from '@/lib/security/recovery-ops';
import { passwordSchema } from '@/lib/domain/validation';

const RECOVERY_TOKEN_COOKIE = 'mnx_recovery_token';

const recoveryRequestSchema = z.object({
  purpose: z.enum(['lost_phone_recovery', 'mfa_replace']).default('lost_phone_recovery'),
  currentPassword: z.string().optional(),
  newPassword: z.string().optional(),
  confirmPassword: z.string().optional(),
  recoveryCode: z.string().trim().min(6).max(32).optional(),
  resumeOnly: z.boolean().optional(),
});

/**
 * Section 3.1: Starts or resumes a lost-phone / authenticator-replacement operation.
 * - Verifies email reset token OR current password (via non-mutating client) + recovery code.
 * - Consumes both proofs atomically via `start_recovery_operation` RPC.
 * - Persists each completed step so retries never require a new link or recovery code.
 * - Never logs recovery codes, passwords, or tokens.
 */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

    const ip = getClientIpFromHeaders(request.headers);
    const ipOk = await consumeRateLimit(`recovery:ip:${ip}`, 10, 300);
    if (!ipOk) {
      return NextResponse.json(
        { error: 'Too many recovery attempts. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = recoveryRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid recovery request.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const cookieStore = await cookies();

    // Resume path: continue an existing 15-min recovery operation without burning new proofs!
    const existingOpToken = cookieStore.get(RECOVERY_OP_COOKIE)?.value;
    if (parsed.data.resumeOnly && existingOpToken) {
      const { data: opRow } = await admin
        .from('recovery_operations')
        .select('id, user_id')
        .eq('token_hash', hashToken(existingOpToken))
        .maybeSingle();

      if (!opRow) {
        return NextResponse.json(
          { error: 'Recovery session expired. Please start again.' },
          { status: 401 },
        );
      }

      const acctOk = await consumeRateLimit(`recovery:user:${hashToken(opRow.user_id).slice(0, 16)}`, 10, 300);
      if (!acctOk) {
        return NextResponse.json({ error: 'Too many recovery attempts for this account.' }, { status: 429 });
      }

      // L11 fix: Validate newPassword & confirmPassword on resume path before forwarding!
      if (parsed.data.newPassword !== undefined && parsed.data.newPassword !== '') {
        const pw = passwordSchema.safeParse(parsed.data.newPassword);
        if (!pw.success) {
          return NextResponse.json(
            { error: pw.error.issues[0]?.message ?? 'Invalid password.' },
            { status: 400 },
          );
        }
        if (parsed.data.newPassword !== parsed.data.confirmPassword) {
          return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
        }
      }

      const res = await executeResumableRecoveryOperation(
        { admin },
        opRow.id,
        { newPassword: parsed.data.newPassword || undefined },
      );
      if (!res.ok) {
        return NextResponse.json(
          { error: res.error, resumable: res.status === 'failed_resumable', failedStep: res.status === 'failed_resumable' ? res.failedStep : undefined },
          { status: res.status === 'invalid_or_expired' ? 401 : 503 },
        );
      }
      cookieStore.set(RECOVERY_OP_COOKIE, '', { maxAge: 0, path: '/' });
      return NextResponse.json({ ok: true, status: 'completed', message: res.message });
    }

    // Starting a new recovery operation
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();
    if (userErr || !user || !user.email) {
      return NextResponse.json(
        { error: 'Open a valid password-reset email link or log in first.' },
        { status: 401 },
      );
    }

    const acctOk = await consumeRateLimit(`recovery:user:${hashToken(user.id).slice(0, 16)}`, 8, 300);
    if (!acctOk) {
      return NextResponse.json(
        { error: 'Too many recovery attempts for this account. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    let passwordChangeRequested = false;
    if (parsed.data.newPassword) {
      const pw = passwordSchema.safeParse(parsed.data.newPassword);
      if (!pw.success) {
        return NextResponse.json({ error: pw.error.issues[0]?.message ?? 'Invalid password.' }, { status: 400 });
      }
      if (parsed.data.newPassword !== parsed.data.confirmPassword) {
        return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
      }
      passwordChangeRequested = true;
    }

    // Proof 1: valid recovery token cookie OR verified current password (ephemeral non-mutating client)
    const rawRecoveryToken = cookieStore.get(RECOVERY_TOKEN_COOKIE)?.value;
    let recoveryTokenHash: string | null = null;
    if (rawRecoveryToken) {
      const h = hashToken(rawRecoveryToken);
      const { data: tok } = await admin
        .from('recovery_tokens')
        .select('id, consumed_at, expires_at')
        .eq('user_id', user.id)
        .eq('token_hash', h)
        .eq('purpose', 'password_reset')
        .maybeSingle();
      if (tok && !tok.consumed_at && tok.expires_at > new Date().toISOString()) {
        recoveryTokenHash = h;
      }
    }

    if (!recoveryTokenHash) {
      if (!parsed.data.currentPassword) {
        return NextResponse.json(
          { error: 'Enter your current password or open a fresh password-reset link from your email.' },
          { status: 403 },
        );
      }
      const pwCheck = await verifyPasswordWithoutMutatingSession(
        user.email,
        parsed.data.currentPassword,
      );
      if (!pwCheck.ok) {
        return NextResponse.json({ error: pwCheck.errorMessage ?? 'Current password is incorrect.' }, { status: 403 });
      }
    }

    // Proof 2: unused recovery code
    if (!parsed.data.recoveryCode) {
      return NextResponse.json({ error: 'A one-time recovery code is required.' }, { status: 400 });
    }
    const normalized = parsed.data.recoveryCode.toUpperCase();
    const { data: codes } = await admin
      .from('recovery_codes')
      .select('id, code_hash')
      .eq('user_id', user.id)
      .is('used_at', null);

    const matched = (codes ?? []).find((c) => verifySecret(normalized, c.code_hash));
    if (!matched) {
      return NextResponse.json({ error: 'Invalid or already-used recovery code.' }, { status: 403 });
    }

    // Atomically verify & consume BOTH proofs and create a 15-min recovery operation
    const opToken = generateOpaqueToken(32);
    const opTokenHash = hashToken(opToken);

    const { data: started, error: startErr } = await admin.rpc('start_recovery_operation', {
      p_user_id: user.id,
      p_recovery_token_hash: recoveryTokenHash,
      p_recovery_code_id: matched.id,
      p_operation_token_hash: opTokenHash,
      p_purpose: parsed.data.purpose,
      p_password_change_requested: passwordChangeRequested,
      p_ttl_seconds: 900,
    });

    const startRes = started as { ok?: boolean; operation_id?: string; remaining_codes?: number; reason?: string } | null;
    if (startErr || !startRes?.ok || !startRes.operation_id) {
      return NextResponse.json(
        { error: 'Recovery proof could not be verified or was already used.' },
        { status: 403 },
      );
    }

    // Persist operation cookie so retries resume cleanly without new proofs
    cookieStore.set(RECOVERY_OP_COOKIE, opToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 900,
    });
    cookieStore.set(RECOVERY_TOKEN_COOKIE, '', { maxAge: 0, path: '/' });

    const execRes = await executeResumableRecoveryOperation(
      { admin },
      startRes.operation_id,
      { newPassword: parsed.data.newPassword },
    );

    const remainingCodes = startRes.remaining_codes ?? 0;
    const lowRecoveryCodesWarning = remainingCodes <= 2;

    if (!execRes.ok) {
      return NextResponse.json(
        {
          error: execRes.error,
          resumable: execRes.status === 'failed_resumable',
          failedStep: execRes.status === 'failed_resumable' ? execRes.failedStep : undefined,
          remainingCodes,
          lowRecoveryCodesWarning,
        },
        { status: execRes.status === 'invalid_or_expired' ? 401 : 503 },
      );
    }

    cookieStore.set(RECOVERY_OP_COOKIE, '', { maxAge: 0, path: '/' });

    return NextResponse.json({
      ok: true,
      status: 'completed',
      message: execRes.message,
      remainingCodes,
      lowRecoveryCodesWarning,
    });
  } catch {
    return NextResponse.json({ error: 'Could not complete recovery right now.' }, { status: 500 });
  }
}
