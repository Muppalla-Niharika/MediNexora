import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { computeDeletionTombstoneHash } from '@/lib/security/crypto';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';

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

    // Re-authenticate before permanent deletion
    const supabase = await createServerSupabase();
    const { error: reauthErr } = await supabase.auth.signInWithPassword({
      email: auth.email,
      password,
    });
    if (reauthErr) {
      return NextResponse.json({ error: 'Incorrect password. Account was not deleted.' }, { status: 403 });
    }

    const admin = createAdminClient();
    const storage = getStorageProvider();

    // 1. Delete ALL stored medical document blobs FIRST (strictly validating storage_key!)
    const { data: allFiles } = await admin
      .from('medical_files')
      .select('owner_user_id, patient_profile_id, storage_bucket, storage_key')
      .eq('owner_user_id', auth.userId);

    const byBucket = new Map<string, string[]>();
    for (const f of allFiles ?? []) {
      if (!isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)) {
        continue;
      }
      const list = byBucket.get(f.storage_bucket) ?? [];
      list.push(f.storage_key);
      byBucket.set(f.storage_bucket, list);
    }
    for (const [bucket, keys] of byBucket.entries()) {
      for (let i = 0; i < keys.length; i += 100) {
        await storage.deleteObjects(bucket, keys.slice(i, i + 100));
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

    await supabase.auth.signOut({ scope: 'local' });

    return NextResponse.json({
      ok: true,
      message: 'Your Medinexora account and associated files have been permanently deleted.',
    });
  } catch {
    return NextResponse.json({ error: 'Could not complete permanent account deletion.' }, { status: 500 });
  }
}
