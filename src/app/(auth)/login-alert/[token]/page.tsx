import Link from 'next/link';
import { LoginAlertAnswer } from '@/components/features/LoginAlertAnswer';
import { createAdminClient } from '@/lib/supabase/admin';
import { readLoginAlertToken } from '@/lib/security/login-alert';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Was this you?', robots: { index: false }, referrer: 'no-referrer' as const };

export default async function LoginAlertPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ answer?: string }>;
}) {
  const [{ token }, { answer }] = await Promise.all([params, searchParams]);
  const deviceSessionId = readLoginAlertToken(token);
  const { data: device } = deviceSessionId
    ? await createAdminClient()
        .from('device_sessions')
        .select('device_label, revoked_at')
        .eq('id', deviceSessionId)
        .maybeSingle()
    : { data: null };

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      {device ? (
        <LoginAlertAnswer
          token={token}
          deviceLabel={device.device_label}
          alreadyDisconnected={device.revoked_at !== null}
          initialAnswer={answer === 'yes' ? 'yes' : answer === 'no' ? 'no' : null}
        />
      ) : (
        <>
          <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">This link has expired</h1>
          <p className="mt-3 text-base leading-relaxed text-[#334e68]">
            If you don’t know a login, change your password. You can also see and disconnect devices on
            the Devices page.
          </p>
          <Link href="/forgot-password" className="mnx-btn-primary mt-6 w-full text-base">
            Change my password
          </Link>
        </>
      )}
    </div>
  );
}
