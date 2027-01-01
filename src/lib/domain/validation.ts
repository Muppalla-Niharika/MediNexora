import { z } from 'zod';
import { PASSWORD_RULES } from './password-rules';

export const passwordSchema = z
  .string()
  .max(128, 'Password is too long.')
  .superRefine((password, ctx) => {
    const broken = PASSWORD_RULES.find((rule) => !rule.test(password));
    if (broken) ctx.addIssue({ code: 'custom', message: broken.error });
  });

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(160);

/** Shown in the signup email, so links, numbers and code are refused. */
export const displayNameSchema = z
  .string()
  .trim()
  .max(60, 'Name is too long.')
  .regex(/^[\p{L}\p{M}' ’.-]*$/u, 'Use only letters in your name.')
  .refine((name) => !/\.\S/.test(name), 'Use only letters in your name.');

export const signupSchema = z
  .object({
    name: displayNameSchema.optional(),
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    adultConfirmed: z.literal(true, {
      message: 'You must confirm you are 18 or older to create an account.',
    }),
    dpdpConsent: z.literal(true, {
      message: 'Please review and accept the Data Protection Notice.',
    }),
    timezone: z.string().trim().max(80).optional(),
    turnstileToken: z.string().optional(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(128),
  turnstileToken: z.string().optional(),
});

export const patientProfileSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required.').max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date of birth (YYYY-MM-DD).'),
  gender: z.enum(['female', 'male', 'non_binary', 'prefer_not_to_say', 'other']),
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown']),
  phone: z
    .string()
    .trim()
    .max(20)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  relationshipToGuardian: z.string().trim().max(60).optional(),
  existingConditions: z.string().trim().max(2000).optional(),
  previousSurgeries: z.string().trim().max(2000).optional(),
  accentColor: z.enum(['teal', 'indigo', 'amber', 'emerald', 'rose', 'slate']).optional(),
  guardianAttested: z.boolean().optional(),
  teenNoticeAcknowledged: z.boolean().optional(),
});

export const emergencyContactSchema = z.object({
  fullName: z.string().trim().min(1, 'Contact name is required.').max(120),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-()]{7,20}$/, 'Enter a valid phone number (digits, +, spaces, hyphens, or parentheses only).'),
  relationship: z.string().trim().min(1, 'Relationship is required.').max(60),
});

export const allergySchema = z.object({
  name: z.string().trim().min(1, 'Allergy name is required.').max(120),
  allergyType: z.string().trim().min(1, 'Allergy type is required.').max(80),
  reaction: z.string().trim().min(1, 'Reaction experienced is required.').max(500),
  severity: z.enum(['mild', 'moderate', 'severe']),
  notes: z.string().trim().max(1000).optional(),
});

export const folderSchema = z.object({
  name: z.string().trim().min(1, 'Folder name is required.').max(120),
  parentFolderId: z.string().uuid().nullable().optional(),
  hospitalName: z.string().trim().max(120).optional(),
  visitDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal('')),
  notes: z.string().trim().max(2000).optional(),
});

export const medicineSchema = z.object({
  name: z.string().trim().min(1, 'Medicine name is required.').max(160),
  dosage: z.string().trim().min(1, 'Prescribed dosage is required.').max(120),
  instructions: z.string().trim().max(500).optional(),
  folderId: z.string().uuid().nullable().optional(),
  timesOfDay: z
    .array(z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Use HH:MM format.'))
    .min(1, 'Add at least one reminder time.')
    .max(12),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1, 'Select at least one day of the week.'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid start date.'),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal('')),
  quantityRemaining: z
    .number()
    .finite()
    .min(0, 'Remaining quantity cannot be negative.')
    .max(100000)
    .nullable()
    .optional(),
  quantityUnit: z.enum(['tablets', 'capsules', 'ml', 'drops', 'doses']).optional(),
  doseQuantity: z.number().finite().positive('Dose quantity must be greater than 0.').max(500).optional(),
  refillThreshold: z
    .number()
    .finite()
    .min(0, 'Refill threshold cannot be negative.')
    .max(100000)
    .nullable()
    .optional(),
  refillThresholdDays: z.number().int().min(1).max(60).optional(),
});

export const caregiverGrantSchema = z
  .object({
    caregiverName: z.string().trim().min(1, 'Caregiver name is required.').max(120),
    caregiverEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email('Enter a valid caregiver email.')
      .max(160)
      .optional()
      .or(z.literal('')),
    caregiverPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9\s\-()]{7,20}$/, 'Enter a valid caregiver phone number.')
      .optional()
      .or(z.literal('')),
    relationship: z.string().trim().min(1, 'Relationship is required.').max(60),
    canReceiveMissedDoseAlerts: z.boolean().default(true),
    canReceiveRefillAlerts: z.boolean().default(false),
    canViewEmergencySummary: z.boolean().default(false),
    escalationDelayMinutes: z.number().int().min(15).max(720).default(60),
    consentConfirmed: z.literal(true, {
      message: 'Please confirm you have this person’s permission before saving a caregiver.',
    }),
    consentNote: z.string().trim().max(500).optional(),
  })
  .refine(
    (d) => Boolean((d.caregiverEmail && d.caregiverEmail.length > 0) || (d.caregiverPhone && d.caregiverPhone.length > 0)),
    {
      message: 'Provide at least a caregiver email address or phone number.',
      path: ['caregiverPhone'],
    },
  );

export const appointmentSchema = z.object({
  hospitalName: z.string().trim().min(1, 'Hospital name is required.').max(160),
  doctorName: z.string().trim().max(120).optional(),
  department: z.string().trim().max(120).optional(),
  reason: z.string().trim().min(1, 'Reason for appointment is required.').max(300),
  appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.'),
  appointmentTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Enter a valid time.'),
  folderId: z.string().uuid().nullable().optional(),
  relevantAllergies: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  experienceNotes: z
    .string()
    .trim()
    .max(2500, 'Experience notes are too long.')
    .refine(
      (val) => !val || val.split(/\s+/).length <= 250,
      'Experience notes must be 250 words or fewer.',
    )
    .optional(),
  experienceNotesShareable: z.boolean().optional(),
  reminderMinutesBefore: z.number().int().min(5).max(10080).default(60),
});

export const shareLinkSchema = z.object({
  label: z.string().trim().min(1, 'Give this share link a short label.').max(120),
  fileIds: z.array(z.string().uuid()).min(1, 'Select at least one file to share.').max(25),
  expiresInHours: z.number().int().min(1).max(168).default(24),
  maxViews: z.number().int().min(1).max(50).default(10),
  pin: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits.')
    .optional()
    .or(z.literal('')),
});

export const notificationPrefsSchema = z.object({
  medicineRemindersEnabled: z.boolean(),
  appointmentRemindersEnabled: z.boolean(),
  refillAlertsEnabled: z.boolean().default(true),
  caregiverAlertsEnabled: z.boolean().default(true),
  showSensitiveDetails: z.boolean(),
  lifestyleEnabled: z.boolean(),
  lifestyleDeliveryMode: z.enum(['in_app', 'push']),
  funnyEnabled: z.boolean(),
  morningEnabled: z.boolean(),
  afternoonEnabled: z.boolean(),
  eveningEnabled: z.boolean(),
  nightEnabled: z.boolean(),
  waterEnabled: z.boolean(),
  waterIntervalMinutes: z.number().int().min(30).max(480),
  walkingEnabled: z.boolean(),
  walkingTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  wakeTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  bedtime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  maxLifestylePerDay: z.number().int().min(1).max(8),
});

export const emergencyCardSchema = z.object({
  includeBloodGroup: z.boolean(),
  includeAllergies: z.boolean(),
  includeMedicines: z.boolean(),
  includeConditions: z.boolean(),
  includeSurgeries: z.boolean(),
  includeEmergencyContact: z.boolean(),
  emergencyNote: z.string().trim().max(400).optional().or(z.literal('')),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export const doctorSummaryRequestSchema = z.object({
  includeDemographics: z.boolean().default(true),
  includeAllergies: z.boolean().default(true),
  includeConditions: z.boolean().default(true),
  includeSurgeries: z.boolean().default(true),
  includeMedicines: z.boolean().default(true),
  includeEmergencyContact: z.boolean().default(true),
  includeExperienceNotes: z.boolean().default(false),
  selectedAppointmentIds: z.array(z.string().uuid()).max(20).default([]),
  selectedFileIds: z.array(z.string().uuid()).max(30).default([]),
  doctorQuestions: z.string().trim().max(1500).optional().or(z.literal('')),
});
