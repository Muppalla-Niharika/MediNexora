import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import {
  answerAssistantQuery,
  type AssistantAppointmentRow,
  type AssistantDataPort,
  type AssistantFileRow,
  type AssistantFolderRow,
  type AssistantMedicineRow,
} from '@/lib/assistant/service';

import { EMERGENCY_DIRECTORIES } from '@/lib/domain/emergency-numbers';
import { isValidLocale } from '@/lib/i18n/locales';

const VALID_COUNTRY_CODES = new Set(EMERGENCY_DIRECTORIES.map((d) => d.code));

const assistantRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Please enter a question.')
    .max(500, 'Please keep questions under 500 characters.'),
  countryCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_COUNTRY_CODES.has(v), 'Unsupported emergency country code.')
    .optional(),
  locale: z
    .string()
    .trim()
    .refine(isValidLocale, 'Unsupported language code.')
    .optional(),
});

/**
 * Authenticated, server-side, zero-external-AI MediNexora Assistant endpoint.
 *
 * Security invariants:
 * - Same-origin check (defense-in-depth alongside HttpOnly SameSite=Lax cookies).
 * - Requires active auth + non-revoked device session (`getActiveAuthContext()`).
 * - Uses the user's OWN authenticated Supabase JWT client (`createServerSupabase()`)
 *   so PostgreSQL Row Level Security (RLS) enforces isolation on every read —
 *   NEVER uses the service-role key to read medical records.
 * - Filters explicitly by verified `owner_user_id` AND `patient_profile_id`.
 * - Never sends medical records or private questions to any external AI provider.
 */
export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) {
    return NextResponse.json(
      { error: 'Please log in to use your MediNexora personal assistant.' },
      { status: 401 },
    );
  }

  const allowed = await consumeRateLimit(`assistant:${auth.userId}`, 40, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: 'Too many questions right now. Please wait a moment and try again.' },
      { status: 429 },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = assistantRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid assistant request.' },
      { status: 400 },
    );
  }

  const supabase = await createServerSupabase();

  // Resolve and verify the active patient profile under RLS
  let profileId = auth.activeProfileId;
  let profileName = 'your profile';

  if (profileId) {
    const { data: prof, error: profErr } = await supabase
      .from('patient_profiles')
      .select('id, full_name, owner_user_id')
      .eq('id', profileId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle();

    if (profErr) {
      return NextResponse.json({ error: 'Could not verify active patient profile.' }, { status: 500 });
    }
    if (prof) {
      profileId = prof.id;
      profileName = prof.full_name;
    } else {
      profileId = null;
    }
  }

  if (!profileId) {
    return NextResponse.json(
      { error: 'Please complete onboarding or select a patient profile first.' },
      { status: 400 },
    );
  }

  const dataPort: AssistantDataPort = {
    async listUpcomingAppointments({ userId, profileId: pid }) {
      const { data, error } = await supabase
        .from('appointments')
        .select('id, hospital_name, doctor_name, department, reason, appointment_at, status, notes')
        .eq('owner_user_id', userId)
        .eq('patient_profile_id', pid)
        .in('status', ['upcoming', 'rescheduled'])
        .order('appointment_at', { ascending: true })
        .limit(50);
      if (error) throw new Error('appointments_query_failed');
      return (data ?? []) as AssistantAppointmentRow[];
    },
    async listActiveMedicines({ userId, profileId: pid }) {
      const { data, error } = await supabase
        .from('medicines')
        .select('id, name, dosage, instructions, times_of_day, days_of_week, start_date, end_date, status')
        .eq('owner_user_id', userId)
        .eq('patient_profile_id', pid)
        .eq('status', 'active')
        .limit(100);
      if (error) throw new Error('medicines_query_failed');
      return (data ?? []) as AssistantMedicineRow[];
    },
    async listFolders({ userId, profileId: pid }) {
      const { data, error } = await supabase
        .from('folders')
        .select('id, name, depth, parent_folder_id, hospital_name, visit_date, notes, trashed_at')
        .eq('owner_user_id', userId)
        .eq('patient_profile_id', pid)
        .is('trashed_at', null)
        .limit(200);
      if (error) throw new Error('folders_query_failed');
      return (data ?? []) as AssistantFolderRow[];
    },
    async listActiveFiles({ userId, profileId: pid }) {
      const { data, error } = await supabase
        .from('medical_files')
        .select('id, folder_id, display_name, mime_type, notes, upload_state')
        .eq('owner_user_id', userId)
        .eq('patient_profile_id', pid)
        .eq('upload_state', 'active')
        .limit(300);
      if (error) throw new Error('files_query_failed');
      return (data ?? []) as AssistantFileRow[];
    },
  };

  try {
    const reply = await answerAssistantQuery({
      message: parsed.data.message,
      userId: auth.userId,
      profileId,
      profileName,
      timeZone: auth.timezone,
      countryCode: parsed.data.countryCode ?? null,
      locale: parsed.data.locale ?? null,
      data: dataPort,
    });
    return NextResponse.json(reply, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: 'Could not retrieve your records right now. Please try again.' },
      { status: 500 },
    );
  }
}
