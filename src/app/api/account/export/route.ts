import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';
import { logAuditEvent } from '@/lib/security/audit';

const PAGE_SIZE = 500;
const SIGN_CONCURRENCY = 10;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function run() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await worker(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}

async function fetchAllRows<T>(
  queryFactory: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
  label: string,
): Promise<T[]> {
  const results: T[] = [];
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) {
      throw new Error(`Export query failed for ${label}`);
    }
    const batch = data ?? [];
    results.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
    if (from > 100_000) break; // safety guard
  }
  return results;
}

/**
 * G10 fix:
 *  - Checks `{ error }` on EVERY query — fails with 500 rather than emitting a
 *    misleading partial export!
 *  - Paginates every collection (never silently truncates at 500 or 1,000 rows).
 *  - Excludes secrets, token hashes, PIN hashes, and push auth keys.
 *  - Includes integrity counts and 5-minute signed download URLs for documents.
 */
export async function GET(request: NextRequest) {
  try {
    void request;
    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const limitStatus = await checkRateLimit(`acct-export:${hashToken(auth.userId).slice(0, 16)}`, 6, 300);
    if (limitStatus === 'unavailable') {
      return NextResponse.json({ error: 'Export service temporarily unavailable. Please retry.' }, { status: 503 });
    }
    if (limitStatus === 'limited') {
      return NextResponse.json({ error: 'Too many export requests. Please wait a few minutes.' }, { status: 429 });
    }

    const admin = createAdminClient();
    const uid = auth.userId;

    const { data: account, error: acctErr } = await admin
      .from('accounts')
      .select('email, timezone, preferred_language, storage_used_bytes, storage_quota_bytes, dpdp_consent_version, dpdp_consented_at, created_at')
      .eq('user_id', uid)
      .single();
    if (acctErr || !account) throw new Error('Export query failed for account');

    const { data: prefs, error: prefsErr } = await admin
      .from('notification_preferences')
      .select('*')
      .eq('user_id', uid)
      .maybeSingle();
    if (prefsErr) throw new Error('Export query failed for notification_preferences');

    const [
      profiles,
      contacts,
      allergies,
      folders,
      files,
      medicines,
      doseLogs,
      appointments,
      shareLinks,
      shareAccessEvents,
      caregiverGrants,
      caregiverEscalationEvents,
      emergencyCards,
      devices,
      pushSubs,
      notifications,
      auditLogs,
    ] = await Promise.all([
      fetchAllRows((a, b) => admin.from('patient_profiles').select('*').eq('owner_user_id', uid).order('created_at').range(a, b), 'patient_profiles'),
      fetchAllRows((a, b) => admin.from('emergency_contacts').select('*').eq('owner_user_id', uid).order('created_at').range(a, b), 'emergency_contacts'),
      fetchAllRows((a, b) => admin.from('allergies').select('*').eq('owner_user_id', uid).order('created_at').range(a, b), 'allergies'),
      fetchAllRows((a, b) => admin.from('folders').select('*').eq('owner_user_id', uid).order('created_at').range(a, b), 'folders'),
      fetchAllRows((a, b) => admin.from('medical_files').select('id, owner_user_id, patient_profile_id, folder_id, display_name, notes, mime_type, size_bytes, storage_bucket, storage_key, upload_state, uploaded_at, trashed_at, purge_after').eq('owner_user_id', uid).order('created_at').range(a, b), 'medical_files'),
      fetchAllRows((a, b) => admin.from('medicines').select('*').eq('owner_user_id', uid).order('created_at').range(a, b), 'medicines'),
      fetchAllRows((a, b) => admin.from('dose_logs').select('*').eq('owner_user_id', uid).order('scheduled_for').range(a, b), 'dose_logs'),
      fetchAllRows((a, b) => admin.from('appointments').select('*').eq('owner_user_id', uid).order('appointment_at').range(a, b), 'appointments'),
      fetchAllRows((a, b) => admin.from('share_links').select('id, patient_profile_id, label, file_ids, max_views, view_count, failed_pin_attempts, locked_at, expires_at, revoked_at, created_at').eq('owner_user_id', uid).order('created_at').range(a, b), 'share_links'),
      fetchAllRows((a, b) => admin.from('share_access_events').select('id, share_link_id, patient_profile_id, event_type, accessed_at, viewer_hint, created_at').eq('owner_user_id', uid).order('accessed_at').range(a, b), 'share_access_events'),
      fetchAllRows((a, b) => admin.from('caregiver_grants').select('id, patient_profile_id, caregiver_name, caregiver_email, caregiver_phone, relationship, can_receive_missed_dose_alerts, can_receive_refill_alerts, can_view_emergency_summary, escalation_delay_minutes, consent_confirmed_at, consent_note, status, revoked_at, created_at, updated_at').eq('owner_user_id', uid).order('created_at').range(a, b), 'caregiver_grants'),
      fetchAllRows((a, b) => admin.from('caregiver_escalation_events').select('id, patient_profile_id, caregiver_grant_id, medicine_id, dose_log_id, event_type, status, reason, scheduled_for, escalated_at, delivery_note, created_at').eq('owner_user_id', uid).order('created_at').range(a, b), 'caregiver_escalation_events'),
      // Never export token_hash secret for Emergency Health Cards
      fetchAllRows((a, b) => admin.from('emergency_cards').select('id, patient_profile_id, include_blood_group, include_allergies, include_medicines, include_conditions, include_surgeries, include_emergency_contact, emergency_note, expires_at, view_count, last_viewed_at, revoked_at, created_at, updated_at').eq('owner_user_id', uid).order('created_at').range(a, b), 'emergency_cards'),
      fetchAllRows((a, b) => admin.from('device_sessions').select('id, device_label, device_type, browser_family, os_family, last_active_at, expires_at, revoked_at, revoke_reason, created_at').eq('user_id', uid).order('created_at').range(a, b), 'device_sessions'),
      fetchAllRows((a, b) => admin.from('push_subscriptions').select('id, device_session_id, is_active, last_error, created_at, updated_at').eq('user_id', uid).order('created_at').range(a, b), 'push_subscriptions'),
      fetchAllRows((a, b) => admin.from('in_app_notifications').select('id, patient_profile_id, category, title, body, action_url, read_at, created_at').eq('user_id', uid).order('created_at').range(a, b), 'in_app_notifications'),
      fetchAllRows((a, b) => admin.from('audit_logs').select('id, event_type, entity_type, entity_id, metadata, created_at').eq('user_id', uid).order('created_at').range(a, b), 'audit_logs'),
    ]);

    const storage = getStorageProvider();
    let failedUrls = 0;
    const exportedFiles = await mapWithConcurrency(files, SIGN_CONCURRENCY, async (f) => {
      let downloadUrl: string | null = null;
      if (
        (f.upload_state === 'active' || f.upload_state === 'trashed') &&
        isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)
      ) {
        try {
          downloadUrl = await storage.createSignedReadUrl(
            f.storage_bucket,
            f.storage_key,
            300,
            f.display_name,
          );
        } catch {
          failedUrls += 1;
        }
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
    });

    await logAuditEvent({ userId: uid, eventType: 'account_data_exported', entityType: 'account', entityId: uid });

    const payload = {
      exportedAt: new Date().toISOString(),
      service: 'Medinexora',
      note: 'Complete export excluding credentials, token hashes, PIN hashes, and push keys. Document URLs expire after 5 minutes.',
      integrity: {
        complete: failedUrls === 0,
        failedDocumentDownloadLinks: failedUrls,
        counts: {
          profiles: profiles.length,
          emergencyContacts: contacts.length,
          allergies: allergies.length,
          folders: folders.length,
          files: exportedFiles.length,
          medicines: medicines.length,
          doseLogs: doseLogs.length,
          appointments: appointments.length,
          shareLinks: shareLinks.length,
          shareAccessEvents: shareAccessEvents.length,
          caregiverGrants: caregiverGrants.length,
          caregiverEscalationEvents: caregiverEscalationEvents.length,
          emergencyCards: emergencyCards.length,
          deviceSessions: devices.length,
          pushSubscriptions: pushSubs.length,
          inAppNotifications: notifications.length,
          auditLogs: auditLogs.length,
        },
      },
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
      shareAccessEvents,
      caregiverGrants,
      caregiverEscalationEvents,
      emergencyCards,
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
    return NextResponse.json(
      { error: 'Export failed because one or more data queries could not be completed. No partial archive was generated.' },
      { status: 500 },
    );
  }
}
