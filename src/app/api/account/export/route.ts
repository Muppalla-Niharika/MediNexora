import { NextResponse } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/security/audit';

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
    ] = await Promise.all([
      admin.from('accounts').select('email, timezone, dpdp_consent_version, dpdp_consented_at, created_at').eq('user_id', uid).single(),
      admin.from('patient_profiles').select('*').eq('owner_user_id', uid),
      admin.from('emergency_contacts').select('*').eq('owner_user_id', uid),
      admin.from('allergies').select('*').eq('owner_user_id', uid),
      admin.from('folders').select('*').eq('owner_user_id', uid),
      admin.from('medical_files').select('id, patient_profile_id, folder_id, display_name, notes, mime_type, size_bytes, upload_state, uploaded_at, trashed_at').eq('owner_user_id', uid),
      admin.from('medicines').select('*').eq('owner_user_id', uid),
      admin.from('dose_logs').select('*').eq('owner_user_id', uid),
      admin.from('appointments').select('*').eq('owner_user_id', uid),
      admin.from('notification_preferences').select('*').eq('user_id', uid).maybeSingle(),
    ]);

    await logAuditEvent({ userId: uid, eventType: 'account_data_exported', entityType: 'account', entityId: uid });

    const payload = {
      exportedAt: new Date().toISOString(),
      service: 'Medinexora',
      note: 'Metadata export. Uploaded binary documents (PDFs/images) can be downloaded from your Medical Folders.',
      account,
      profiles,
      emergencyContacts: contacts,
      allergies,
      folders,
      files,
      medicines,
      doseLogs,
      appointments,
      notificationPreferences: prefs,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="medinexora-data-export.json"',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Could not export your data.' }, { status: 500 });
  }
}
