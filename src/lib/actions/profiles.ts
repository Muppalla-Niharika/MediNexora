'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  allergySchema,
  emergencyContactSchema,
  patientProfileSchema,
} from '@/lib/domain/validation';
import { generatePatientId, generateRecoveryCodes, hashSecret } from '@/lib/security/crypto';
import { isAdult18Plus, isMinor0To17, isTeen15To17 } from '@/lib/domain/age';
import { logAuditEvent } from '@/lib/security/audit';

export async function completeOnboardingAction(input: {
  profile: Record<string, unknown>;
  emergencyContact: Record<string, unknown>;
  allergies?: Array<Record<string, unknown>>;
}) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Please log in to continue.' };

  const profParsed = patientProfileSchema.safeParse(input.profile);
  if (!profParsed.success) {
    return { error: profParsed.error.issues[0]?.message ?? 'Invalid profile details.' };
  }

  if (!isAdult18Plus(profParsed.data.dateOfBirth, auth.timezone)) {
    return {
      error:
        'Account holders must be at least 18 years old. After creating your adult account, you can add dependent profiles for children aged 0–17.',
    };
  }

  const contactParsed = emergencyContactSchema.safeParse(input.emergencyContact);
  if (!contactParsed.success) {
    return { error: contactParsed.error.issues[0]?.message ?? 'Invalid emergency contact details.' };
  }

  const admin = createAdminClient();

  // Check if self profile already exists
  const { data: existingSelf } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('owner_user_id', auth.userId)
    .eq('profile_type', 'self')
    .maybeSingle();

  let profileId = existingSelf?.id;
  if (!profileId) {
    const patientId = generatePatientId();
    const { data: inserted, error: profErr } = await admin
      .from('patient_profiles')
      .insert({
        owner_user_id: auth.userId,
        patient_id: patientId,
        profile_type: 'self',
        full_name: profParsed.data.fullName,
        date_of_birth: profParsed.data.dateOfBirth,
        gender: profParsed.data.gender,
        blood_group: profParsed.data.bloodGroup,
        phone: profParsed.data.phone ?? null,
        accent_color: 'teal',
      })
      .select('id')
      .single();

    if (profErr || !inserted) {
      return { error: 'Could not save your patient profile.' };
    }
    profileId = inserted.id;
  } else {
    await admin
      .from('patient_profiles')
      .update({
        full_name: profParsed.data.fullName,
        date_of_birth: profParsed.data.dateOfBirth,
        gender: profParsed.data.gender,
        blood_group: profParsed.data.bloodGroup,
        phone: profParsed.data.phone ?? null,
      })
      .eq('id', profileId)
      .eq('owner_user_id', auth.userId);
  }

  // Primary emergency contact
  await admin.from('emergency_contacts').delete().eq('patient_profile_id', profileId).eq('owner_user_id', auth.userId);
  await admin.from('emergency_contacts').insert({
    owner_user_id: auth.userId,
    patient_profile_id: profileId,
    full_name: contactParsed.data.fullName,
    phone: contactParsed.data.phone,
    relationship: contactParsed.data.relationship,
    is_primary: true,
  });

  // Optional initial allergies
  for (const raw of input.allergies ?? []) {
    const parsed = allergySchema.safeParse(raw);
    if (parsed.success) {
      await admin.from('allergies').insert({
        owner_user_id: auth.userId,
        patient_profile_id: profileId,
        name: parsed.data.name,
        allergy_type: parsed.data.allergyType,
        reaction: parsed.data.reaction,
        severity: parsed.data.severity,
        notes: parsed.data.notes || null,
      });
    }
  }

  // Generate 8 one-time recovery codes (shown ONCE to the user)
  const recoveryCodes = generateRecoveryCodes(8);
  await admin.from('recovery_codes').delete().eq('user_id', auth.userId);
  await admin.from('recovery_codes').insert(
    recoveryCodes.map((code) => ({
      user_id: auth.userId,
      code_hash: hashSecret(code),
    })),
  );

  await admin
    .from('accounts')
    .update({
      active_profile_id: profileId,
      onboarding_completed_at: new Date().toISOString(),
    })
    .eq('user_id', auth.userId);

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'onboarding_completed',
    entityType: 'patient_profile',
    entityId: profileId,
  });

  revalidatePath('/');
  return { ok: true, recoveryCodes };
}

export async function switchActiveProfileAction(profileId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data: prof } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();

  if (!prof) return { error: 'Profile not found.' };

  await admin
    .from('accounts')
    .update({ active_profile_id: profileId })
    .eq('user_id', auth.userId);

  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function updateProfileAction(profileId: string, raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = patientProfileSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid profile details.' };
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from('patient_profiles')
    .select('id, profile_type')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();

  if (!existing) return { error: 'Profile not found.' };

  if (existing.profile_type === 'self' && !isAdult18Plus(parsed.data.dateOfBirth, auth.timezone)) {
    return { error: 'Primary account holder profile must be 18 or older.' };
  }
  if (existing.profile_type === 'dependent' && !isMinor0To17(parsed.data.dateOfBirth, auth.timezone)) {
    return {
      error:
        'Guardian-managed dependent profiles are for minors aged 0–17. Adults (18+) should create their own Medinexora account.',
    };
  }

  await admin
    .from('patient_profiles')
    .update({
      full_name: parsed.data.fullName,
      date_of_birth: parsed.data.dateOfBirth,
      gender: parsed.data.gender,
      blood_group: parsed.data.bloodGroup,
      phone: parsed.data.phone ?? null,
      relationship_to_guardian: parsed.data.relationshipToGuardian || null,
      existing_conditions: parsed.data.existingConditions || null,
      previous_surgeries: parsed.data.previousSurgeries || null,
      accent_color: parsed.data.accentColor ?? 'teal',
    })
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId);

  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function createDependentProfileAction(raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = patientProfileSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid dependent details.' };
  }

  if (!isMinor0To17(parsed.data.dateOfBirth, auth.timezone)) {
    return {
      error:
        'Guardian-managed dependent profiles are only for minors aged 0–17. Family members aged 18+ should register their own separate account.',
    };
  }

  if (!parsed.data.guardianAttested) {
    return {
      error: 'Please confirm that you are the parent or lawful guardian authorized to manage this child’s records.',
    };
  }

  if (isTeen15To17(parsed.data.dateOfBirth, auth.timezone) && !parsed.data.teenNoticeAcknowledged) {
    return {
      error: 'Please acknowledge the privacy note for minors aged 15–17.',
    };
  }

  const admin = createAdminClient();
  const { count } = await admin
    .from('patient_profiles')
    .select('id', { count: 'exact', head: true })
    .eq('owner_user_id', auth.userId)
    .eq('profile_type', 'dependent');

  if ((count ?? 0) >= 5) {
    return { error: 'You can manage up to 5 dependent child profiles per account.' };
  }

  const nowIso = new Date().toISOString();
  const { data: created, error } = await admin
    .from('patient_profiles')
    .insert({
      owner_user_id: auth.userId,
      patient_id: generatePatientId(),
      profile_type: 'dependent',
      full_name: parsed.data.fullName,
      date_of_birth: parsed.data.dateOfBirth,
      gender: parsed.data.gender,
      blood_group: parsed.data.bloodGroup,
      phone: parsed.data.phone ?? null,
      relationship_to_guardian: parsed.data.relationshipToGuardian || 'Child',
      guardian_attested_at: nowIso,
      teen_notice_acknowledged_at: isTeen15To17(parsed.data.dateOfBirth, auth.timezone) ? nowIso : null,
      accent_color: parsed.data.accentColor ?? 'indigo',
    })
    .select('id, patient_id')
    .single();

  if (error || !created) {
    return { error: 'Could not create dependent profile.' };
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'dependent_profile_created',
    entityType: 'patient_profile',
    entityId: created.id,
  });

  revalidatePath('/', 'layout');
  return { ok: true, id: created.id, patientId: created.patient_id };
}

export async function saveEmergencyContactAction(profileId: string, contactId: string | null, raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const parsed = emergencyContactSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid contact details.' };

  const admin = createAdminClient();
  if (contactId) {
    await admin
      .from('emergency_contacts')
      .update({
        full_name: parsed.data.fullName,
        phone: parsed.data.phone,
        relationship: parsed.data.relationship,
      })
      .eq('id', contactId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);
  } else {
    await admin.from('emergency_contacts').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      relationship: parsed.data.relationship,
      is_primary: true,
    });
  }

  revalidatePath('/profile');
  revalidatePath('/summary');
  return { ok: true };
}

export async function saveAllergyAction(profileId: string, allergyId: string | null, raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const parsed = allergySchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid allergy details.' };

  const admin = createAdminClient();
  if (allergyId) {
    await admin
      .from('allergies')
      .update({
        name: parsed.data.name,
        allergy_type: parsed.data.allergyType,
        reaction: parsed.data.reaction,
        severity: parsed.data.severity,
        notes: parsed.data.notes || null,
      })
      .eq('id', allergyId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);
  } else {
    await admin.from('allergies').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      name: parsed.data.name,
      allergy_type: parsed.data.allergyType,
      reaction: parsed.data.reaction,
      severity: parsed.data.severity,
      notes: parsed.data.notes || null,
    });
  }

  revalidatePath('/profile');
  revalidatePath('/summary');
  return { ok: true };
}

export async function deleteAllergyAction(allergyId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  await admin.from('allergies').delete().eq('id', allergyId).eq('owner_user_id', auth.userId);
  revalidatePath('/profile');
  revalidatePath('/summary');
  return { ok: true };
}
