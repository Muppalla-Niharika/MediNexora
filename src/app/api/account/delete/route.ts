import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { computeDeletionTombstoneHash } from '@/lib/security/crypto';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { verifyPasswordWithoutMutatingSession } from '@/lib/security/ephemeral-auth';

const PAGE_SIZE = 500;

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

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

    // R5 fix: Verify password using an isolated non-mutating client so a wrong
    // password never signs the user out or replaces their session cookies.
    const pwCheck = await verifyPasswordWithoutMutatingSession(auth.email, password);
    if (!pwCheck.ok) {
      return NextResponse.json({ error: 'Incorrect password. Account was not deleted.' }, { status: 403 });
    }

    const admin = createAdminClient();
    const storage = getStorageProvider();

    // A1 fix: Read ALL pages of medical_files and STOP immediately without deleting
    // anything if listing fails!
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

    // 1. Attempt best-effort blob removal FIRST (plus the DB trigger trg_medical_files_enqueue_storage_delete
    // guarantees any remaining blobs are queued in storage_deletion_queue with retries when rows cascade!).
    const byBucket = new Map<string, string[]>();
    for (const f of allFiles) {
      if (!isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)) {
        continue;
      }
      const list = byBucket.get(f.storage_bucket) ?? [];
      list.push(f.storage_key);
      byBucket.set(f.storage_bucket, list);
    }
    for (const [bucket, keys] of byBucket.entries()) {
      for (let i = 0; i < keys.length; i += 100) {
        try {
          await storage.deleteObjects(bucket, keys.slice(i, i + 100));
        } catch {
          // DB trigger will enqueue the key in storage_deletion_queue for retry
        }
      }
    }

    // 2. Write irreversible tombstone hash (if configured) to prevent accidental restore resurrection
    if (process.env.TOMBSTONE_PEPPER) {
      const tombstoneHash = computeDeletionTombstoneHash(auth.userId);
      await admin
        .from('deletion_tombstones')
        .upsert({ account_hash: tombstoneHash }, { onConflict: 'account_hash' });
    }

    // 3. Delete auth user (cascades accounts, profiles, folders, files, reminders, appointments, sessions, push subs)
    const { error: delErr } = await admin.auth.admin.deleteUser(auth.userId);
    if (delErr) {
      return NextResponse.json({ error: 'Could not delete account right now.' }, { status: 500 });
    }

    const supabase = await createServerSupabase();
    await supabase.auth.signOut({ scope: 'local' });

    return NextResponse.json({
      ok: true,
      message: 'Your Medinexora account and associated files have been permanently deleted.',
    });
  } catch {
    return NextResponse.json({ error: 'Could not complete permanent account deletion.' }, { status: 500 });
  }
}
