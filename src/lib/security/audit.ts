import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Scrubbed audit logger.
 * IMPORTANT: NEVER pass medical notes, diagnoses, medicine names, filenames,
 * email addresses, or secrets into `metadata`.
 */
export async function logAuditEvent(params: {
  userId?: string | null;
  eventType: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from('audit_logs').insert({
      user_id: params.userId ?? null,
      event_type: params.eventType,
      entity_type: params.entityType ?? null,
      entity_id: params.entityId ?? null,
      metadata: params.metadata ?? {},
    });
  } catch {
    // Non-fatal: never block user actions on audit log write issues
  }
}
