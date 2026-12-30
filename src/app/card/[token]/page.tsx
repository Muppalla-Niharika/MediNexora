import Link from 'next/link';
import { headers } from 'next/headers';
import { AlertTriangle, PhoneCall, ShieldAlert } from 'lucide-react';
import { createAdminClient } from '@/lib/supabase/admin';
import { hashToken } from '@/lib/security/crypto';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import {
  buildMinimisedEmergencyCardPayload,
  isEmergencyCardAccessible,
} from '@/lib/domain/emergency-card';
import { BrandLogo } from '@/components/ui/primitives';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Emergency Health Card',
  robots: { index: false, follow: false },
};

export default async function PublicEmergencyCardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  if (!token || token.length < 16 || token.length > 128) {
    return <InvalidCardState />;
  }

  const ip = getClientIpFromHeaders(await headers());
  const limitStatus = await checkRateLimit(`emcard:${ip}`, 30, 300);
  if (limitStatus === 'limited') {
    return (
      <InvalidCardState message="Too many requests right now. Please wait a moment and scan the QR code again." />
    );
  }
  if (limitStatus === 'unavailable') {
    return (
      <InvalidCardState message="Emergency card lookup is temporarily unavailable. Use the emergency helpline directory below." />
    );
  }

  const admin = createAdminClient();
  const tokenHash = hashToken(token);

  const { data: card } = await admin
    .from('emergency_cards')
    .select('*')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!card || !isEmergencyCardAccessible(card)) {
    return <InvalidCardState />;
  }

  // Atomic view record (fails closed if revoked/expired concurrently)
  const { data: viewRes } = await admin.rpc('record_emergency_card_view', {
    p_card_id: card.id,
  });
  const allowed = (viewRes as { allowed?: boolean } | null)?.allowed === true;
  if (!allowed) {
    return <InvalidCardState />;
  }

  // Strictly minimal read — NO email, NO DOB, NO folders, NO medical files, NO account link
  const [{ data: profile }, { data: allergies }, { data: medicines }, { data: contacts }] =
    await Promise.all([
      admin
        .from('patient_profiles')
        .select('full_name, patient_id, blood_group, existing_conditions, previous_surgeries')
        .eq('id', card.patient_profile_id)
        .eq('owner_user_id', card.owner_user_id)
        .maybeSingle(),
      card.include_allergies
        ? admin
            .from('allergies')
            .select('name, allergy_type, reaction, severity')
            .eq('owner_user_id', card.owner_user_id)
            .eq('patient_profile_id', card.patient_profile_id)
        : Promise.resolve({ data: [] }),
      card.include_medicines
        ? admin
            .from('medicines')
            .select('name, dosage')
            .eq('owner_user_id', card.owner_user_id)
            .eq('patient_profile_id', card.patient_profile_id)
            .eq('status', 'active')
        : Promise.resolve({ data: [] }),
      card.include_emergency_contact
        ? admin
            .from('emergency_contacts')
            .select('full_name, relationship, phone')
            .eq('owner_user_id', card.owner_user_id)
            .eq('patient_profile_id', card.patient_profile_id)
        : Promise.resolve({ data: [] }),
    ]);

  if (!profile) {
    return <InvalidCardState />;
  }

  const payload = buildMinimisedEmergencyCardPayload(card, {
    fullName: profile.full_name,
    patientId: profile.patient_id,
    bloodGroup: profile.blood_group,
    existingConditions: profile.existing_conditions,
    previousSurgeries: profile.previous_surgeries,
    allergies: allergies ?? [],
    medicines: medicines ?? [],
    contacts: contacts ?? [],
  });

  return (
    <div className="min-h-screen bg-[#f8f6f2] text-[#102a43]">
      <header className="border-b border-[#e4dfd5] bg-[#faf8f4]">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
          <BrandLogo href="/" />
          <Link
            href="/emergency"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#b42318] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            Emergency Numbers
          </Link>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-3xl space-y-5 px-4 py-8">
        <article className="overflow-hidden rounded-2xl border border-red-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#b42318] px-6 py-5 text-white">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-red-100">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                Emergency Health Card
              </p>
              <h1 className="mt-1 text-2xl font-bold">{payload.fullName}</h1>
              <p className="font-mono text-xs text-red-100">Patient ID: {payload.patientId}</p>
            </div>
            {payload.bloodGroup && (
              <div className="rounded-2xl bg-white px-4 py-2 text-center text-[#b42318]">
                <p className="text-[10px] font-bold uppercase">Blood Group</p>
                <p className="text-xl font-extrabold">{payload.bloodGroup}</p>
              </div>
            )}
          </div>

          <div className="space-y-5 p-6">
            {payload.emergencyNote && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <strong>Emergency note:</strong> {payload.emergencyNote}
              </div>
            )}

            {payload.emergencyContacts && (
              <section>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#486581]">
                  Emergency Contacts
                </h2>
                {payload.emergencyContacts.length === 0 ? (
                  <p className="mt-1 text-sm text-[#627d98]">No emergency contact entered.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {payload.emergencyContacts.map((c, i) => (
                      <li
                        key={i}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3"
                      >
                        <div>
                          <p className="font-semibold text-[#102a43]">{c.name}</p>
                          <p className="text-xs text-[#486581]">{c.relationship}</p>
                        </div>
                        <a
                          href={`tel:${c.phone}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#102a43] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                          {c.phone}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {payload.allergies && (
              <section>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#486581]">
                  Allergies
                </h2>
                {payload.allergies.length === 0 ? (
                  <p className="mt-1 text-sm text-[#627d98]">No allergies entered.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {payload.allergies.map((a, i) => (
                      <li key={i} className="rounded-xl border border-red-200 bg-[#fef3f2] p-3 text-sm">
                        <strong className="text-[#7a271a]">{a.name}</strong> ({a.type}) —{' '}
                        <span className="font-bold uppercase">{a.severity}</span>
                        <p className="text-xs text-[#912018]">Reaction: {a.reaction}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {payload.medicines && (
              <section>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#486581]">
                  Active Medicines
                </h2>
                {payload.medicines.length === 0 ? (
                  <p className="mt-1 text-sm text-[#627d98]">No active medicines entered.</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-sm text-[#102a43]">
                    {payload.medicines.map((m, i) => (
                      <li key={i}>
                        • <strong>{m.name}</strong> — {m.dosage}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {(payload.existingConditions || payload.previousSurgeries) && (
              <section className="grid gap-4 border-t border-[#e4dfd5] pt-4 sm:grid-cols-2">
                {payload.existingConditions && (
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#486581]">
                      Medical Conditions
                    </h2>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-[#102a43]">
                      {payload.existingConditions}
                    </p>
                  </div>
                )}
                {payload.previousSurgeries && (
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#486581]">
                      Previous Surgeries
                    </h2>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-[#102a43]">
                      {payload.previousSurgeries}
                    </p>
                  </div>
                )}
              </section>
            )}

            <p className="border-t border-[#e4dfd5] pt-4 text-xs leading-relaxed text-[#627d98]">
              This read-only Emergency Health Card shows only the fields approved by the patient (or
              guardian). It provides zero access to the patient&apos;s private account, folders, or
              uploaded documents. Always confirm critical details clinically.
            </p>
          </div>
        </article>
      </main>
    </div>
  );
}

function InvalidCardState({ message }: { message?: string } = {}) {
  return (
    <div className="min-h-screen bg-[#f8f6f2] text-[#102a43]">
      <header className="border-b border-[#e4dfd5] bg-[#faf8f4]">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
          <BrandLogo href="/" />
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-lg px-4 py-16">
        <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-xs">
          <AlertTriangle className="mx-auto h-10 w-10 text-[#b42318]" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-bold text-[#102a43]">
            Emergency card unavailable
          </h1>
          <p className="mt-2 text-sm text-[#486581]">
            {message ?? 'This QR code is invalid, has expired, or has been revoked by the patient.'}
          </p>
          <Link
            href="/emergency"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#b42318] px-4 py-2.5 text-sm font-semibold text-white"
          >
            <PhoneCall className="h-4 w-4" aria-hidden="true" />
            Open Emergency Helpline Directory
          </Link>
        </div>
      </main>
    </div>
  );
}
