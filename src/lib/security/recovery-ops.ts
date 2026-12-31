import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAuditEvent } from './audit';
import { clearLoginLockout } from './login-lockout';

export const RECOVERY_OP_COOKIE = 'mnx_recovery_op';

export interface RecoveryOperationRow {
  id: string;
  user_id: string;
  token_hash: string;
  purpose: 'lost_phone_recovery' | 'mfa_replace';
  password_change_requested: boolean;
  password_changed_at: string | null;
  factors_removed_at: string | null;
  sessions_revoked_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  expires_at: string;
}

export interface RecoveryExecutionDeps {
  admin: SupabaseClient;
  audit?: typeof logAuditEvent;
  now?: () => Date;
}

export type RecoveryExecutionResult =
  | {
      ok: true;
      status: 'completed';
      operationId: string;
      message: string;
    }
  | {
      ok: false;
      status: 'failed_resumable';
      operationId: string;
      failedStep: 'password_change' | 'factor_removal' | 'session_revocation' | 'finalize';
      error: string;
    }
  | {
      ok: false;
      status: 'invalid_or_expired';
      error: string;
    };

/**
 * Section 3.1: Resumable server-side lost-phone recovery runner.
 * Never depends on the user's old browser session after deleting an MFA factor.
 * Records every completed step in `public.recovery_operations` so retrying the
 * same operation token continues exactly where it stopped without consuming a
 * new email reset link or recovery code.
 * Never logs recovery codes, passwords, or tokens.
 */
export async function executeResumableRecoveryOperation(
  deps: RecoveryExecutionDeps,
  operationId: string,
  options: { newPassword?: string } = {},
): Promise<RecoveryExecutionResult> {
  const { admin } = deps;
  const audit = deps.audit ?? logAuditEvent;
  const nowFn = deps.now ?? (() => new Date());

  const { data: opRaw, error: opErr } = await admin
    .from('recovery_operations')
    .select(
      'id, user_id, token_hash, purpose, password_change_requested, password_changed_at, factors_removed_at, sessions_revoked_at, completed_at, last_error, expires_at',
    )
    .eq('id', operationId)
    .maybeSingle();

  if (opErr || !opRaw) {
    return { ok: false, status: 'invalid_or_expired', error: 'Recovery operation not found.' };
  }

  const op = opRaw as RecoveryOperationRow;
  if (op.completed_at) {
    return {
      ok: true,
      status: 'completed',
      operationId: op.id,
      message:
        'Recovery is already complete. Log in with your password and set up a new authenticator app and recovery codes.',
    };
  }
  if (new Date(op.expires_at).getTime() <= nowFn().getTime()) {
    return {
      ok: false,
      status: 'invalid_or_expired',
      error: 'This recovery operation expired. Please start a new recovery request.',
    };
  }

  const nowIso = nowFn().toISOString();

  // Step 1: Change password via admin API if requested and not yet done
  if (op.password_change_requested && !op.password_changed_at) {
    if (!options.newPassword) {
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'password_change',
        error: 'Please enter your new password to resume recovery.',
      };
    }
    const { data: updated, error: pwErr } = await admin.auth.admin.updateUserById(op.user_id, {
      password: options.newPassword,
    });
    if (pwErr) {
      await admin
        .from('recovery_operations')
        .update({ last_error: 'password_update_failed' })
        .eq('id', op.id);
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'password_change',
        error: 'Could not update your password right now. You can retry without using another code.',
      };
    }
    // A completed reset opens password login again
    if (updated?.user?.email) await clearLoginLockout(updated.user.email);
    const { error: markErr } = await admin
      .from('recovery_operations')
      .update({ password_changed_at: nowIso, last_error: null })
      .eq('id', op.id);
    if (markErr) {
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'password_change',
        error: 'Password changed, but progress could not be saved. Please retry to finish.',
      };
    }
  }

  // Step 2: Remove lost authenticator factors via admin MFA API
  // Deleting a verified factor signs the user out everywhere; we never rely on the old session.
  if (!op.factors_removed_at) {
    const { data: listData, error: listErr } = await admin.auth.admin.mfa.listFactors({
      userId: op.user_id,
    });
    if (listErr) {
      await admin
        .from('recovery_operations')
        .update({ last_error: 'mfa_list_failed' })
        .eq('id', op.id);
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'factor_removal',
        error: 'Could not read existing authenticators. Please retry to finish removing your lost device.',
      };
    }

    const factors = listData?.factors ?? [];
    for (const factor of factors) {
      const { error: delErr } = await admin.auth.admin.mfa.deleteFactor({
        id: factor.id,
        userId: op.user_id,
      });
      if (delErr) {
        await admin
          .from('recovery_operations')
          .update({ last_error: 'mfa_delete_failed' })
          .eq('id', op.id);
        return {
          ok: false,
          status: 'failed_resumable',
          operationId: op.id,
          failedStep: 'factor_removal',
          error: 'Could not remove the lost authenticator yet. Please retry without using another code.',
        };
      }
    }

    const { error: markErr } = await admin
      .from('recovery_operations')
      .update({ factors_removed_at: nowIso, last_error: null })
      .eq('id', op.id);
    if (markErr) {
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'factor_removal',
        error: 'Authenticator removed, but progress could not be saved. Please retry to finish.',
      };
    }
  }

  // Step 3: Revoke ALL device sessions & push subscriptions
  if (!op.sessions_revoked_at) {
    const { error: dsErr } = await admin
      .from('device_sessions')
      .update({ revoked_at: nowIso, revoke_reason: op.purpose })
      .eq('user_id', op.user_id)
      .is('revoked_at', null);

    const { error: psErr } = await admin
      .from('push_subscriptions')
      .update({ is_active: false })
      .eq('user_id', op.user_id)
      .eq('is_active', true);

    if (dsErr || psErr) {
      await admin
        .from('recovery_operations')
        .update({ last_error: 'session_revocation_failed' })
        .eq('id', op.id);
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'session_revocation',
        error: 'Could not disconnect all active devices yet. Please retry to finish.',
      };
    }

    const { error: markErr } = await admin
      .from('recovery_operations')
      .update({ sessions_revoked_at: nowIso, last_error: null })
      .eq('id', op.id);
    if (markErr) {
      return {
        ok: false,
        status: 'failed_resumable',
        operationId: op.id,
        failedStep: 'session_revocation',
        error: 'Devices disconnected, but progress could not be saved. Please retry to finish.',
      };
    }
  }

  // Step 4: Finalize operation + audit log + in-app notice (never log codes/tokens)
  const { error: doneErr } = await admin
    .from('recovery_operations')
    .update({ completed_at: nowIso, last_error: null })
    .eq('id', op.id);

  if (doneErr) {
    return {
      ok: false,
      status: 'failed_resumable',
      operationId: op.id,
      failedStep: 'finalize',
      error: 'Recovery steps ran, but final status could not be saved. Please retry.',
    };
  }

  await audit({
    userId: op.user_id,
    eventType: op.purpose === 'mfa_replace' ? 'mfa_replaced' : 'lost_phone_recovery_completed',
    entityType: 'account',
    entityId: op.user_id,
    metadata: { password_changed: op.password_change_requested },
  });

  await admin.from('in_app_notifications').insert({
    user_id: op.user_id,
    category: 'system',
    title: 'Security update: set up a new authenticator',
    body: 'Your previous authenticator app was removed and all devices were signed out. Please log in, enable a new authenticator app, and generate fresh recovery codes.',
    action_url: '/settings',
  });

  return {
    ok: true,
    status: 'completed',
    operationId: op.id,
    message:
      'Recovery complete. Your lost authenticator was removed and all devices were disconnected. Log in with your password to set up a new authenticator app and recovery codes.',
  };
}
