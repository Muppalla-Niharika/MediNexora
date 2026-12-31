import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';
import { doctorSummaryRequestSchema } from '@/lib/domain/validation';
import { calculateExactAge } from '@/lib/domain/age';
import { formatInTimeZoneWithLabel } from '@/lib/domain/schedule';
import { buildDoctorSummaryPdf } from '@/lib/pdf/doctor-summary-pdf';
import { getServerI18n } from '@/lib/i18n/server';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const limitStatus = await checkRateLimit(`summary-pdf:user:${hashToken(auth.userId).slice(0, 16)}`, 20, 3600);
  if (limitStatus === 'unavailable') {
    return NextResponse.json({ error: 'Summary PDF service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
  if (limitStatus === 'limited') {
    return NextResponse.json({ error: 'Too many PDF summaries generated. Please wait before trying again.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const parsed = doctorSummaryRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid summary options.' },
      { status: 400 },
    );
  }

  const profileId = auth.activeProfileId;
  if (!profileId) {
    return NextResponse.json({ error: 'Please select a patient profile first.' }, { status: 400 });
  }

  const opts = parsed.data;
  const admin = createAdminClient();

  const [
    { data: profile },
    { data: contacts },
    { data: allergies },
    { data: medicines },
    { data: appointments },
    { data: files },
    { data: folders },
  ] = await Promise.all([
    admin
      .from('patient_profiles')
      .select('*')
      .eq('id', profileId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle(),
    opts.includeEmergencyContact
      ? admin
          .from('emergency_contacts')
          .select('full_name, relationship, phone')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
      : Promise.resolve({ data: [] }),
    opts.includeAllergies
      ? admin
          .from('allergies')
          .select('name, allergy_type, reaction, severity')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
      : Promise.resolve({ data: [] }),
    opts.includeMedicines
      ? admin
          .from('medicines')
          .select('name, dosage, times_of_day, instructions')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
          .eq('status', 'active')
      : Promise.resolve({ data: [] }),
    opts.selectedAppointmentIds.length > 0
      ? admin
          .from('appointments')
          .select(
            'id, hospital_name, doctor_name, department, reason, appointment_at, status, experience_notes, experience_notes_shareable',
          )
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
          .in('id', opts.selectedAppointmentIds)
          .order('appointment_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    opts.selectedFileIds.length > 0
      ? admin
          .from('medical_files')
          .select('id, folder_id, display_name, mime_type, notes, uploaded_at, created_at')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
          .eq('upload_state', 'active')
          .in('id', opts.selectedFileIds)
      : Promise.resolve({ data: [] }),
    opts.selectedFileIds.length > 0
      ? admin
          .from('folders')
          .select('id, name')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', profileId)
          .is('trashed_at', null)
      : Promise.resolve({ data: [] }),
  ]);

  if (!profile) {
    return NextResponse.json({ error: 'Patient profile not found.' }, { status: 404 });
  }

  const folderNameMap = new Map((folders ?? []).map((f) => [f.id, f.name]));
  const age = calculateExactAge(profile.date_of_birth, undefined, auth.timezone);
  const { locale } = await getServerI18n();
  const pdfLocale = locale.startsWith('en-') ? locale : 'en-IN';
  const generatedAtLabel = new Date().toLocaleDateString(pdfLocale, {
    timeZone: auth.timezone,
    dateStyle: 'long',
  });

  const pdfBytes = await buildDoctorSummaryPdf({
    generatedAtLabel,
    timeZone: auth.timezone,
    patientName: profile.full_name,
    patientId: profile.patient_id,
    includeDemographics: opts.includeDemographics,
    dateOfBirth: profile.date_of_birth,
    age,
    gender: profile.gender,
    bloodGroup: profile.blood_group,
    phone: profile.phone,
    includeAllergies: opts.includeAllergies,
    allergies: (allergies ?? []).map((a) => ({
      name: a.name,
      allergyType: a.allergy_type,
      reaction: a.reaction,
      severity: a.severity,
    })),
    includeConditions: opts.includeConditions,
    existingConditions: profile.existing_conditions,
    includeSurgeries: opts.includeSurgeries,
    previousSurgeries: profile.previous_surgeries,
    includeMedicines: opts.includeMedicines,
    medicines: (medicines ?? []).map((m) => ({
      name: m.name,
      dosage: m.dosage,
      times: (m.times_of_day as string[]) ?? [],
      instructions: m.instructions,
    })),
    includeEmergencyContact: opts.includeEmergencyContact,
    emergencyContacts: (contacts ?? []).map((c) => ({
      fullName: c.full_name,
      relationship: c.relationship,
      phone: c.phone,
    })),
    // STRICT PRIVACY: Private experience notes are included ONLY if BOTH
    // the user explicitly checked includeExperienceNotes AND the appointment
    // was explicitly marked shareable!
    selectedAppointments: (appointments ?? []).map((a) => ({
      hospitalName: a.hospital_name,
      doctorName: a.doctor_name,
      department: a.department,
      reason: a.reason,
      whenLabel: formatInTimeZoneWithLabel(a.appointment_at, auth.timezone),
      status: a.status,
      experienceNotes:
        opts.includeExperienceNotes && a.experience_notes_shareable && a.experience_notes
          ? a.experience_notes
          : null,
    })),
    selectedReports: (files ?? []).map((f) => ({
      displayName: f.display_name,
      folderName: folderNameMap.get(f.folder_id) ?? 'Medical Folder',
      mimeType: f.mime_type,
      uploadedLabel: new Date(f.uploaded_at || f.created_at).toLocaleDateString(pdfLocale, {
        timeZone: auth.timezone,
      }),
      notes: f.notes,
    })),
    doctorQuestions: opts.doctorQuestions || null,
  });

  const safeId = profile.patient_id.replace(/[^A-Z0-9-]/gi, '');
  const datePart = new Date().toISOString().slice(0, 10);

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="medinexora-summary-${safeId}-${datePart}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
