import { NextResponse } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { logAuditEvent } from '@/lib/security/audit';

/**
 * G10 fix: Complete account data export including profiles, contacts, allergies,
 * folders, files (+ short-lived signed download URLs), medicines, dose logs,
 * appointments, share links (hashes stripped), device sessions, push subscriptions
 * (keys stripped), notifications, preferences, and audit logs.
 */
export async function GET() {
  try {
    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const admin = createAdminClient();
    const uid = auth.userId;

    const [
      { data: account },
      { data: profiles },
      { data: contacts },
      { data: allergies },
      { data: folders },
      { data: files },
      { data: medicines },
      { data: doseLogs },
      { data: appointments },
      { data: prefs },
      { data: shareLinks },
      { data: devices },
      { data: pushSubs },
      { data: notifications },
      { data: auditLogs },
    ] = await Promise.all([
      admin.from('accounts').select('email, timezone, storage_used_bytes, storage_quota_bytes, dpdp_consent_version, dpdp_consented_at, created_at').eq('user_id', uid).single(),
      admin.from('patient_profiles').select('*').eq('owner_user_id', uid),
      admin.from('emergency_contacts').select('*').eq('owner_user_id', uid),
      admin.from('allergies').select('*').eq('owner_user_id', uid),
      admin.from('folders').select('*').eq('owner_user_id', uid),
      admin.from('medical_files').select('id, owner_user_id, patient_profile_id, folder_id, display_name, notes, mime_type, size_bytes, storage_bucket, storage_key, upload_state, uploaded_at, trashed_at, purge_after').eq('owner_user_id', uid),
      admin.from('medicines').select('*').eq('owner_user_id', uid),
      admin.from('dose_logs').select('*').eq('owner_user_id', uid),
      admin.from('appointments').select('*').eq('owner_user_id', uid),
      admin.from('notification_preferences').select('*').eq('user_id', uid).maybeSingle(),
      admin.from('share_links').select('id, patient_profile_id, label, file_ids, max_views, view_count, failed_pin_attempts, locked_at, expires_at, revoked_at, created_at').eq('owner_user_id', uid),
      admin.from('device_sessions').select('id, device_label, device_type, browser_family, os_family, last_active_at, expires_at, revoked_at, revoke_reason, created_at').eq('user_id', uid),
      admin.from('push_subscriptions').select('id, device_session_id, is_active, last_error, created_at, updated_at').eq('user_id', uid),
      admin.from('in_app_notifications').select('id, patient_profile_id, category, title, body, action_url, read_at, created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(500),
      admin.from('audit_logs').select('id, event_type, entity_type, entity_id, metadata, created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(500),
    ]);

    const storage = getStorageProvider();
    const exportedFiles = await Promise.all(
      (files ?? []).map(async (f) => {
        let downloadUrl: string | null = null;
        if (
          (f.upload_state === 'active' || f.upload_state === 'trashed') &&
          isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)
        ) {
          downloadUrl = await storage
            .createSignedReadUrl(f.storage_bucket, f.storage_key, 300, f.display_name)
            .catch(() => null);
        }
        return {
          id: f.id,
          patient_profile_id: f.patient_profile_id,
          folder_id: f.folder_id,
          display_name: f.display_name,
          notes: f.notes,
          mime_type: f.mime_type,
          size_bytes: f.size_bytes,
          upload_state: f.upload_state,
          uploaded_at: f.uploaded_at,
          trashed_at: f.trashed_at,
          purge_after: f.purge_after,
          temporary_download_url: downloadUrl,
        };
      }),
    );

    await logAuditEvent({ userId: uid, eventType: 'account_data_exported', entityType: 'account', entityId: uid });

    const payload = {
      exportedAt: new Date().toISOString(),
      service: 'Medinexora',
      note: 'Complete metadata export including 5-minute temporary download URLs for stored documents. Never share this file publicly.',
      account,
      profiles,
      emergencyContacts: contacts,
      allergies,
      folders,
      files: exportedFiles,
      medicines,
      doseLogs,
      appointments,
      shareLinks,
      deviceSessions: devices,
      pushSubscriptions: pushSubs,
      notificationPreferences: prefs,
      inAppNotifications: notifications,
      auditLogs,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="medinexora-data-export.json"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Could not export your data.' }, { status: 500 });
  }
}
