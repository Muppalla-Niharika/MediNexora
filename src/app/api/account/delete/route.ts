import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { computeDeletionTombstoneHash, hashToken } from '@/lib/security/crypto';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { verifyPasswordWithoutMutatingSession } from '@/lib/security/ephemeral-auth';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';

const PAGE_SIZE = 500;

/**
 * L7 fix: Safe permanent account deletion order:
 *   1. Rate-limit by IP and user ID to block password brute-forcing.
 *   2. Verify password using isolated non-mutating client (R5).
 *   3. Read and validate the COMPLETE paginated file list. Stop immediately if listing fails.
 *   4. Write irreversible deletion tombstone (if configured) and check its error.
 *   5. Revoke active caregiver grants, escalations, QR cards, and share links; abort if any fails.
 *   6. Delete the account via admin API FIRST. If account deletion fails, ZERO documents are touched!
 *   7. DB trigger `trg_medical_files_enqueue_storage_delete` atomically queues every cascaded file.
 *   8. Attempt immediate best-effort file removal; mark successfully removed queue items 'succeeded'.
 *   9. Any remaining storage errors stay 'pending' in `storage_deletion_queue` for automatic retries.
 */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const ip = getClientIpFromHeaders(request.headers);
    const ipLimit = await checkRateLimit(`acct-delete:ip:${ip}`, 8, 900);
    if (ipLimit === 'unavailable') {
      return NextResponse.json({ error: 'Security service temporarily unavailable. Please retry.' }, { status: 503 });
    }
    if (ipLimit === 'limited') {
      return NextResponse.json({ error: 'Too many deletion attempts. Please wait a few minutes.' }, { status: 429 });
    }

    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const userLimit = await checkRateLimit(`acct-delete:user:${hashToken(auth.userId).slice(0, 16)}`, 5, 900);
    if (userLimit === 'unavailable') {
      return NextResponse.json({ error: 'Security service temporarily unavailable. Please retry.' }, { status: 503 });
    }
    if (userLimit === 'limited') {
      return NextResponse.json({ error: 'Too many deletion attempts for this account. Please wait a few minutes.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const password = typeof body?.password === 'string' ? body.password : '';
    const confirmText = typeof body?.confirmText === 'string' ? body.confirmText.trim() : '';

    if (confirmText !== 'DELETE') {
      return NextResponse.json(
        { error: 'Please type DELETE in capitals to confirm permanent account deletion.' },
        { status: 400 },
      );
    }
    if (!password) {
      return NextResponse.json({ error: 'Please enter your password to confirm deletion.' }, { status: 400 });
    }

    const pwCheck = await verifyPasswordWithoutMutatingSession(auth.email, password);
    if (!pwCheck.ok) {
      return NextResponse.json({ error: 'Incorrect password. Account was not deleted.' }, { status: 403 });
    }

    const admin = createAdminClient();
    const storage = getStorageProvider();

    // 1. Read & validate COMPLETE file list BEFORE deleting anything
    const allFiles: Array<{
      owner_user_id: string;
      patient_profile_id: string;
      storage_bucket: string;
      storage_key: string;
    }> = [];
    let from = 0;
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const { data, error: listErr } = await admin
        .from('medical_files')
        .select('owner_user_id, patient_profile_id, storage_bucket, storage_key')
        .eq('owner_user_id', auth.userId)
        .order('id', { ascending: true })
        .range(from, to);

      if (listErr) {
        return NextResponse.json(
          { error: 'Could not read your stored documents before deletion. Your account was NOT deleted. Please retry.' },
          { status: 500 },
        );
      }

      const batch = data ?? [];
      allFiles.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
      if (from > 100_000) {
        return NextResponse.json(
          { error: 'Too many document pages to safely verify deletion in one request. Nothing was deleted.' },
          { status: 500 },
        );
      }
    }

    // 2. Write irreversible tombstone hash and check its error BEFORE deleting account
    if (process.env.TOMBSTONE_PEPPER) {
      const tombstoneHash = computeDeletionTombstoneHash(auth.userId);
      const { error: tombErr } = await admin
        .from('deletion_tombstones')
        .upsert({ account_hash: tombstoneHash }, { onConflict: 'account_hash' });
      if (tombErr) {
        return NextResponse.json(
          { error: 'Could not record deletion safeguard right now. Your account and documents were NOT deleted.' },
          { status: 500 },
        );
      }
    }

    // 3. Immediately invalidate active caregiver grants, pending escalations,
    //    Emergency QR tokens, and share links before deleting the auth user.
    //    Abort cleanly if any revocation fails so we never report false safety.
    const preRevokeAt = new Date().toISOString();
    const [cgRevoke, escRevoke, ecRevoke, slRevoke] = await Promise.all([
      admin
        .from('caregiver_grants')
        .update({ status: 'revoked', revoked_at: preRevokeAt })
        .eq('owner_user_id', auth.userId)
        .eq('status', 'active'),
      admin
        .from('caregiver_escalation_events')
        .update({ status: 'cancelled', delivery_note: 'Account deletion initiated.' })
        .eq('owner_user_id', auth.userId)
        .eq('status', 'queued'),
      admin
        .from('emergency_cards')
        .update({ revoked_at: preRevokeAt })
        .eq('owner_user_id', auth.userId)
        .is('revoked_at', null),
      admin
        .from('share_links')
        .update({ revoked_at: preRevokeAt })
        .eq('owner_user_id', auth.userId)
        .is('revoked_at', null),
    ]);
    if (cgRevoke?.error || escRevoke?.error || ecRevoke?.error || slRevoke?.error) {
      return NextResponse.json(
        { error: 'Could not revoke active sharing links or caregiver access right now. Your account and documents were NOT deleted. Please retry.' },
        { status: 500 },
      );
    }

    // 4. Delete auth user FIRST (cascades DB rows & trigger queues every file in storage_deletion_queue).
    // If this fails, ZERO documents in storage have been touched!
    const { error: delErr } = await admin.auth.admin.deleteUser(auth.userId);
    if (delErr) {
      return NextResponse.json(
        { error: 'Could not delete account right now. Active shares, QR codes, and caregiver access were revoked for safety, and none of your documents were removed. Please retry.' },
        { status: 500 },
      );
    }

    // 4. Best-effort immediate removal of queued files; mark successfully removed queue items 'succeeded'
    const byBucket = new Map<string, string[]>();
    for (const f of allFiles) {
      if (!isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)) {
        continue;
      }
      const list = byBucket.get(f.storage_bucket) ?? [];
      list.push(f.storage_key);
      byBucket.set(f.storage_bucket, list);
    }

    let queuedForRetry = 0;
    const nowIso = new Date().toISOString();
    for (const [bucket, keys] of byBucket.entries()) {
      for (let i = 0; i < keys.length; i += 100) {
        const chunk = keys.slice(i, i + 100);
        try {
          await storage.deleteObjects(bucket, chunk);
          const { error: qDoneErr } = await admin
            .from('storage_deletion_queue')
            .update({ status: 'succeeded', completed_at: nowIso, last_error: null })
            .eq('bucket', bucket)
            .in('storage_key', chunk);
          if (qDoneErr) queuedForRetry += chunk.length;
        } catch {
          queuedForRetry += chunk.length;
        }
      }
    }

    const supabase = await createServerSupabase();
    await supabase.auth.signOut({ scope: 'local' });

    return NextResponse.json({
      ok: true,
      queuedForRetry,
      message:
        queuedForRetry > 0
          ? 'Your Medinexora account has been permanently deleted. Remaining stored documents are queued for automatic removal.'
          : 'Your Medinexora account and associated files have been permanently deleted.',
    });
  } catch {
    return NextResponse.json({ error: 'Could not complete permanent account deletion.' }, { status: 500 });
  }
}
