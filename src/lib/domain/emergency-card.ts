export interface EmergencyCardSettings {
  include_blood_group: boolean;
  include_allergies: boolean;
  include_medicines: boolean;
  include_conditions: boolean;
  include_surgeries: boolean;
  include_emergency_contact: boolean;
  emergency_note: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface EmergencyCardSourceData {
  fullName: string;
  patientId: string;
  bloodGroup: string;
  existingConditions: string | null;
  previousSurgeries: string | null;
  allergies: Array<{ name: string; allergy_type: string; reaction: string; severity: string }>;
  medicines: Array<{ name: string; dosage: string }>;
  contacts: Array<{ full_name: string; relationship: string; phone: string }>;
}

/**
 * Pure strict-minimisation projection for Emergency Health Card QR views.
 * Never returns private folders, files, email, full DOB, address, or account IDs.
 */
export function buildMinimisedEmergencyCardPayload(
  settings: EmergencyCardSettings,
  source: EmergencyCardSourceData,
) {
  return {
    fullName: source.fullName,
    patientId: source.patientId,
    bloodGroup: settings.include_blood_group
      ? source.bloodGroup === 'unknown'
        ? 'Not specified'
        : source.bloodGroup
      : null,
    allergies: settings.include_allergies
      ? source.allergies.map((a) => ({
          name: a.name,
          type: a.allergy_type,
          reaction: a.reaction,
          severity: a.severity,
        }))
      : null,
    medicines: settings.include_medicines
      ? source.medicines.map((m) => ({
          name: m.name,
          dosage: m.dosage,
        }))
      : null,
    existingConditions: settings.include_conditions ? source.existingConditions : null,
    previousSurgeries: settings.include_surgeries ? source.previousSurgeries : null,
    emergencyContacts: settings.include_emergency_contact
      ? source.contacts.map((c) => ({
          name: c.full_name,
          relationship: c.relationship,
          phone: c.phone,
        }))
      : null,
    emergencyNote: settings.emergency_note || null,
    expiresAt: settings.expires_at,
  };
}

export function isEmergencyCardAccessible(card: {
  revoked_at: string | null;
  expires_at: string | null;
}, nowMs = Date.now()): boolean {
  if (card.revoked_at !== null) return false;
  if (card.expires_at && new Date(card.expires_at).getTime() <= nowMs) return false;
  return true;
}
