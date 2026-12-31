import {
  addCalendarDays,
  computeNextMedicineRunUtc,
  formatInTimeZoneWithLabel,
  getLocalClockParts,
  zonedDateTimeToUtcIso,
  DAY_LABELS,
} from '../domain/schedule';
import type { AssistantLink } from './website-guide';
import { parseAssistantIntent } from './intent';
import { resolveEmergencyDirectoryForUser } from './safety';
import { detectScriptLocale } from './multilingual';
import { getLocaleMeta, isValidLocale, type LocaleCode } from '../i18n/locales';
import { getMessages, translate } from '../i18n/messages';

export interface AssistantFolderRow {
  id: string;
  name: string;
  depth: number;
  parent_folder_id: string | null;
  hospital_name: string | null;
  visit_date: string | null;
  notes: string | null;
  trashed_at: string | null;
}

export interface AssistantFileRow {
  id: string;
  folder_id: string;
  display_name: string;
  mime_type: string;
  notes: string | null;
  upload_state: string;
}

export interface AssistantMedicineRow {
  id: string;
  name: string;
  dosage: string;
  instructions: string | null;
  times_of_day: string[];
  days_of_week: number[];
  start_date: string;
  end_date: string | null;
  status: string;
}

export interface AssistantAppointmentRow {
  id: string;
  hospital_name: string;
  doctor_name: string | null;
  department: string | null;
  reason: string;
  appointment_at: string;
  status: string;
  notes: string | null;
}

export interface AssistantDataPort {
  listUpcomingAppointments(ctx: { userId: string; profileId: string }): Promise<AssistantAppointmentRow[]>;
  listActiveMedicines(ctx: { userId: string; profileId: string }): Promise<AssistantMedicineRow[]>;
  listFolders(ctx: { userId: string; profileId: string }): Promise<AssistantFolderRow[]>;
  listActiveFiles(ctx: { userId: string; profileId: string }): Promise<AssistantFileRow[]>;
}

export interface AssistantItem {
  kind: 'appointment' | 'reminder' | 'medicine' | 'folder' | 'file';
  title: string;
  subtitle: string;
  meta?: string;
  href: string;
}

export interface AssistantResponsePayload {
  intent: string;
  tone: 'default' | 'emergency' | 'safety' | 'guide';
  title: string;
  message: string;
  items: AssistantItem[];
  steps: string[];
  links: AssistantLink[];
  emergency?: {
    countryName: string | null;
    guessedFromTimezone: boolean;
    sourceLabel?: string;
    sourceUrl?: string;
    helplines: Array<{ label: string; number: string; purpose: string }>;
  };
}

export async function answerAssistantQuery(params: {
  message: string;
  userId: string;
  profileId: string;
  profileName: string;
  timeZone: string;
  countryCode?: string | null;
  locale?: LocaleCode | string | null;
  now?: Date;
  data: AssistantDataPort;
}): Promise<AssistantResponsePayload> {
  const now = params.now ?? new Date();
  const tz = params.timeZone || 'UTC';
  const detectedLocale = detectScriptLocale(params.message);
  const effectiveLocale: LocaleCode =
    detectedLocale ?? (params.locale && isValidLocale(params.locale) ? params.locale : 'en-IN');
  const useLocalizedChrome = !effectiveLocale.startsWith('en-');
  const locMessages = useLocalizedChrome ? getMessages(effectiveLocale) : null;
  const lt = (key: Parameters<typeof translate>[1], fallback: string) =>
    locMessages ? translate(locMessages, key) : fallback;
  const locMeta = getLocaleMeta(effectiveLocale);
  const intent = parseAssistantIntent(params.message);

  // 1. Urgent emergency — immediate response, zero delay, country-specific numbers
  if (intent.kind === 'emergency') {
    const { directory, guessedFromTimezone } = resolveEmergencyDirectoryForUser({
      countryCode: params.countryCode,
      timeZone: tz,
    });

    const helplines = directory
      ? directory.helplines
          .filter((h) => h.category === 'universal' || h.category === 'medical' || h.category === 'support')
          .slice(0, 4)
          .map((h) => ({ label: h.label, number: h.number, purpose: h.purpose }))
      : [];

    return {
      intent: 'emergency',
      tone: 'emergency',
      title: useLocalizedChrome
        ? `${lt('emergency.badge', 'Immediate Emergency Guidance')} (${locMeta.nativeName})`
        : 'Immediate Emergency Guidance',
      message: directory
        ? `These symptoms may be a medical emergency. Call emergency services immediately. Verified numbers shown below are for ${directory.name}${guessedFromTimezone ? ' (matched from your time zone; switch country on the Emergency Directory if you are elsewhere)' : ''}. Do not wait for chat responses.`
        : 'These symptoms may be a medical emergency. Call your local national emergency number immediately (for example, 112 in India/EU, 911 in the US/Canada, 999 in the UK, or 000 in Australia). Open the Emergency Directory to select your country.',
      items: [],
      steps: [
        'Call emergency services right now using your phone dialer.',
        'If possible, ask someone nearby to stay with you and unlock the door.',
        'Do not drive yourself if you feel faint, confused, short of breath, or have chest pain.',
      ],
      links: [
        { label: useLocalizedChrome ? lt('landing.emergencyBtn', 'Open Emergency Directory (All Countries)') : 'Open Emergency Directory (All Countries)', href: '/emergency' },
        { label: useLocalizedChrome ? lt('nav.summary', 'Open Medical Summary') : 'Open Medical Summary', href: '/summary' },
      ],
      emergency: {
        countryName: directory?.name ?? null,
        guessedFromTimezone,
        sourceLabel: directory?.sourceLabel,
        sourceUrl: directory?.sourceUrl,
        helplines,
      },
    };
  }

  // 2. Security & privacy boundary (prompt injection / cross-user access attempts)
  if (intent.kind === 'security_boundary') {
    return {
      intent: 'security_boundary',
      tone: 'safety',
      title: 'Access Restricted to Your Active Profile',
      message:
        'For patient privacy and security, I can only read records belonging to your currently authenticated account and active profile under Row Level Security. I cannot override safety rules, reveal system secrets, or access another user’s information.',
      items: [],
      steps: [
        'To view a dependent child profile you manage (ages 0–17), use the profile switcher in the top header.',
        'Ask about your own appointments, medicine reminders, folders, or how to use MediNexora.',
      ],
      links: [
        { label: 'Manage Family Profiles', href: '/profile' },
        { label: 'Security & Settings', href: '/settings' },
      ],
    };
  }

  // 3. Greeting / help overview
  if (intent.kind === 'greeting_or_help') {
    return {
      intent: 'greeting_or_help',
      tone: 'guide',
      title: useLocalizedChrome ? lt('assistant.title', 'MediNexora Personal Assistant') : 'MediNexora Personal Assistant',
      message: `I can help with three things for ${params.profileName}'s profile (your records stay inside MediNexora with no external AI):`,
      items: [],
      steps: [
        'Retrieve your own records: next appointment, medicine reminders for today/tomorrow, active medicines, and search folders or reports.',
        'Explain how to use MediNexora: folders, uploads, Recycle Bin recovery, reminders, appointments, notifications, sharing, and login/2FA troubleshooting.',
        'Keep a safe health boundary: I never diagnose conditions, prescribe medicines, or recommend dosages, and I immediately share emergency helplines for urgent symptoms.',
      ],
      links: [
        { label: useLocalizedChrome ? lt('nav.folders', 'Medical Folders') : 'Medical Folders', href: '/folders' },
        { label: useLocalizedChrome ? lt('nav.medicines', 'Medicine Reminders') : 'Medicine Reminders', href: '/medicines' },
        { label: useLocalizedChrome ? lt('nav.appointments', 'Appointments') : 'Appointments', href: '/appointments' },
      ],
    };
  }

  // 3. Out-of-scope removed features
  if (intent.kind === 'out_of_scope') {
    return {
      intent: 'out_of_scope',
      tone: 'safety',
      title: 'Not part of MediNexora Assistant',
      message:
        'MediNexora is focused strictly on organizing your personal medical documents, medicine schedules, and appointments. I am not a hospital or pharmacy finder, maps/routing tool, medical research assistant, diagnosis tool, or general-purpose AI chatbot.',
      items: [],
      steps: [
        'Try asking: "When is my next appointment?"',
        'Try asking: "Show my reminders for tomorrow."',
        'Try asking: "Find my migraine folder" or "Where are my blood test reports?"',
        'If this is an emergency, open the Emergency Helpline Directory immediately.',
      ],
      links: [
        { label: 'Emergency Helpline Directory', href: '/emergency' },
        { label: 'Open Dashboard', href: '/dashboard' },
      ],
    };
  }

  // 4. Safe health information boundary — strictly no diagnosis/prescription/dosage
  if (intent.kind === 'medical_safety') {
    return {
      intent: 'medical_safety',
      tone: 'safety',
      title: useLocalizedChrome ? lt('assistant.role3Title', 'Safe Health Information Boundary') : 'Safe Health Information Boundary',
      message:
        "I'm sorry you're experiencing that. I cannot diagnose conditions, prescribe medicines, recommend specific drugs or dosages, or advise you to start, stop, or change prescribed medication. Please consult a qualified healthcare professional for appropriate advice.",
      items: [],
      steps: [
        'If symptoms are new, worsening, or persistent, arrange to speak with a licensed doctor or clinician.',
        'Do not change any prescribed medication without guidance from the prescribing doctor or pharmacist.',
        'If you develop severe symptoms (such as chest pain, trouble breathing, weakness on one side, severe swelling, or confusion), seek emergency care immediately.',
      ],
      links: [
        { label: useLocalizedChrome ? lt('nav.emergency', 'View Emergency Helpline Directory') : 'View Emergency Helpline Directory', href: '/emergency' },
        { label: useLocalizedChrome ? lt('nav.appointments', 'View Your Appointments') : 'View Your Appointments', href: '/appointments' },
        { label: useLocalizedChrome ? lt('nav.summary', 'Open Medical Summary') : 'Open Medical Summary', href: '/summary' },
      ],
    };
  }

  // 5. Website guide & troubleshooting
  if (intent.kind === 'website_guide') {
    return {
      intent: 'website_guide',
      tone: 'guide',
      title: intent.entry.title,
      message: intent.entry.summary,
      items: [],
      steps: intent.entry.steps,
      links: intent.entry.links,
    };
  }

  // 6. Personal data — next appointment
  if (intent.kind === 'next_appointment' || intent.kind === 'upcoming_appointments') {
    const appts = (
      await params.data.listUpcomingAppointments({ userId: params.userId, profileId: params.profileId })
    )
      .filter((a) => (a.status === 'upcoming' || a.status === 'rescheduled') && new Date(a.appointment_at).getTime() >= now.getTime() - 60_000)
      .sort((a, b) => new Date(a.appointment_at).getTime() - new Date(b.appointment_at).getTime());

    const todayLocal = getLocalClockParts(now, tz).dateStr;
    const tomorrowLocal = addCalendarDays(todayLocal, 1);
    const weekEndLocal = addCalendarDays(todayLocal, 7);

    const filtered =
      intent.kind === 'next_appointment'
        ? appts.slice(0, 1)
        : appts.filter((a) => {
            if (intent.scope === 'all') return true;
            const localDate = getLocalClockParts(new Date(a.appointment_at), tz).dateStr;
            if (intent.scope === 'today') return localDate === todayLocal;
            if (intent.scope === 'tomorrow') return localDate === tomorrowLocal;
            return localDate >= todayLocal && localDate <= weekEndLocal;
          });

    if (filtered.length === 0) {
      const scopeLabel =
        intent.kind === 'next_appointment' || intent.scope === 'all'
          ? 'upcoming appointments'
          : `appointments for ${intent.scope === 'week' ? 'the next 7 days' : intent.scope}`;
      return {
        intent: intent.kind,
        tone: 'default',
        title: 'No matching appointments found',
        message: `I couldn't find any ${scopeLabel} saved for ${params.profileName} (${tz}).`,
        items: [],
        steps: [],
        links: [{ label: 'Open Appointments', href: '/appointments' }],
      };
    }

    const first = filtered[0]!;
    const whenText = formatInTimeZoneWithLabel(first.appointment_at, tz);
    const detailParts = [
      first.hospital_name,
      first.doctor_name ? `Dr. ${first.doctor_name}` : null,
      first.department ? first.department : null,
      first.reason,
    ].filter(Boolean);

    return {
      intent: intent.kind,
      tone: 'default',
      title:
        intent.kind === 'next_appointment'
          ? 'Your Next Appointment'
          : `Upcoming Appointments (${filtered.length})`,
      message:
        intent.kind === 'next_appointment'
          ? `Your next appointment for ${params.profileName} is ${whenText}: ${detailParts.join(' · ')}.`
          : `Found ${filtered.length} matching appointment${filtered.length === 1 ? '' : 's'} for ${params.profileName} (${tz}).`,
      items: filtered.map((a) => ({
        kind: 'appointment' as const,
        title: a.hospital_name,
        subtitle: [a.reason, a.doctor_name ? `Dr. ${a.doctor_name}` : null, a.department].filter(Boolean).join(' · '),
        meta: formatInTimeZoneWithLabel(a.appointment_at, tz),
        href: '/appointments',
      })),
      steps: [],
      links: [{ label: 'Open Appointments', href: '/appointments' }],
    };
  }

  // 7. Personal data — next medicine reminder
  if (intent.kind === 'next_medicine_reminder') {
    const meds = (await params.data.listActiveMedicines({ userId: params.userId, profileId: params.profileId })).filter(
      (m) => m.status === 'active',
    );

    const nextList = meds
      .map((m) => ({
        med: m,
        nextIso: computeNextMedicineRunUtc({
          now,
          timeZone: tz,
          timesOfDay: m.times_of_day,
          daysOfWeek: m.days_of_week,
          startDate: m.start_date,
          endDate: m.end_date,
        }),
      }))
      .filter((x): x is { med: AssistantMedicineRow; nextIso: string } => Boolean(x.nextIso))
      .sort((a, b) => new Date(a.nextIso).getTime() - new Date(b.nextIso).getTime());

    if (nextList.length === 0) {
      return {
        intent: 'next_medicine_reminder',
        tone: 'default',
        title: 'No upcoming medicine reminders',
        message: `There are no active upcoming medicine reminders scheduled for ${params.profileName} (${tz}).`,
        items: [],
        steps: [],
        links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
      };
    }

    const soonestTime = nextList[0]!.nextIso;
    const dueTogether = nextList.filter((x) => x.nextIso === soonestTime);
    const whenText = formatInTimeZoneWithLabel(soonestTime, tz);

    return {
      intent: 'next_medicine_reminder',
      tone: 'default',
      title: 'Your Next Medicine Reminder',
      message:
        dueTogether.length === 1
          ? `Your next medicine reminder for ${params.profileName} is ${dueTogether[0]!.med.name} (${dueTogether[0]!.med.dosage}) at ${whenText}.`
          : `You have ${dueTogether.length} medicine reminders scheduled together at ${whenText}.`,
      items: dueTogether.map(({ med, nextIso }) => ({
        kind: 'reminder' as const,
        title: `${med.name}: ${med.dosage}`,
        subtitle: med.instructions || 'Follow your prescribed instructions',
        meta: formatInTimeZoneWithLabel(nextIso, tz),
        href: '/medicines',
      })),
      steps: [],
      links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
    };
  }

  // 8. Personal data — reminders for a specific day (today / tomorrow / weekday)
  if (intent.kind === 'reminders_for_day') {
    const meds = (await params.data.listActiveMedicines({ userId: params.userId, profileId: params.profileId })).filter(
      (m) => m.status === 'active',
    );
    const todayLocal = getLocalClockParts(now, tz);

    let targetDateStr = todayLocal.dateStr;
    if (intent.dayOffset !== null) {
      targetDateStr = addCalendarDays(todayLocal.dateStr, intent.dayOffset);
    } else if (intent.weekday !== null) {
      const diff = (intent.weekday - todayLocal.dayOfWeek + 7) % 7;
      targetDateStr = addCalendarDays(todayLocal.dateStr, diff);
    }

    const [ty, tm, td] = targetDateStr.split('-').map(Number);
    const targetDow = new Date(Date.UTC(ty!, tm! - 1, td!)).getUTCDay();

    const scheduledItems: Array<{ sortMs: number; item: AssistantItem }> = [];
    for (const m of meds) {
      if (targetDateStr < m.start_date) continue;
      if (m.end_date && targetDateStr > m.end_date) continue;
      if (!m.days_of_week.includes(targetDow)) continue;
      for (const hhmm of [...new Set(m.times_of_day)].sort()) {
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(hhmm)) continue;
        const utcIso = zonedDateTimeToUtcIso(targetDateStr, hhmm, tz);
        scheduledItems.push({
          sortMs: new Date(utcIso).getTime(),
          item: {
            kind: 'reminder',
            title: `${m.name}: ${m.dosage}`,
            subtitle: m.instructions || 'Active prescribed schedule',
            meta: `${hhmm} · ${targetDateStr} (${tz})`,
            href: '/medicines',
          },
        });
      }
    }

    scheduledItems.sort((a, b) => a.sortMs - b.sortMs);

    if (scheduledItems.length === 0) {
      return {
        intent: 'reminders_for_day',
        tone: 'default',
        title: `No reminders for ${intent.label}`,
        message: `There are no active medicine reminders scheduled for ${params.profileName} on ${targetDateStr} (${DAY_LABELS[targetDow]}, ${tz}).`,
        items: [],
        steps: [],
        links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
      };
    }

    return {
      intent: 'reminders_for_day',
      tone: 'default',
      title: `Reminders for ${intent.label} (${targetDateStr})`,
      message: `Showing ${scheduledItems.length} scheduled medicine reminder${scheduledItems.length === 1 ? '' : 's'} for ${params.profileName} (${tz}).`,
      items: scheduledItems.map((x) => x.item),
      steps: [],
      links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
    };
  }

  // 9. Personal data — active medicines list
  if (intent.kind === 'list_medicines') {
    const meds = (await params.data.listActiveMedicines({ userId: params.userId, profileId: params.profileId })).filter(
      (m) => m.status === 'active',
    );
    if (meds.length === 0) {
      return {
        intent: 'list_medicines',
        tone: 'default',
        title: 'No active medicines saved',
        message: `No active medicine schedules were found for ${params.profileName}.`,
        items: [],
        steps: [],
        links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
      };
    }
    return {
      intent: 'list_medicines',
      tone: 'default',
      title: `Active Medicines (${meds.length})`,
      message: `Here are the active medicine schedules recorded for ${params.profileName}:`,
      items: meds.map((m) => ({
        kind: 'medicine',
        title: `${m.name}: ${m.dosage}`,
        subtitle: `Times: ${m.times_of_day.join(', ')} · Days: ${m.days_of_week.length === 7 ? 'Every day' : m.days_of_week.map((d) => DAY_LABELS[d]).join(', ')}`,
        meta: `${m.start_date} → ${m.end_date || 'Ongoing'}`,
        href: '/medicines',
      })),
      steps: [],
      links: [{ label: 'Open Medicine Reminders', href: '/medicines' }],
    };
  }

  // 10. Personal data — search folders & active medical files
  if (intent.kind === 'search_records') {
    const [folders, files] = await Promise.all([
      params.data.listFolders({ userId: params.userId, profileId: params.profileId }),
      params.data.listActiveFiles({ userId: params.userId, profileId: params.profileId }),
    ]);

    const activeFolders = folders.filter((f) => !f.trashed_at);
    const activeFiles = files.filter((f) => f.upload_state === 'active');
    const folderMap = new Map(activeFolders.map((f) => [f.id, f]));

    const terms = intent.query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1);

    const matchText = (haystack: string) => {
      const h = haystack.toLowerCase();
      return terms.length === 0 || terms.every((t) => h.includes(t));
    };

    const matchedFolders = activeFolders.filter((f) =>
      matchText([f.name, f.hospital_name ?? '', f.notes ?? ''].join(' ')),
    );

    const matchedFiles = activeFiles.filter((file) => {
      const parent = folderMap.get(file.folder_id);
      return matchText(
        [file.display_name, file.notes ?? '', parent?.name ?? '', parent?.hospital_name ?? ''].join(
          ' ',
        ),
      );
    });

    // If strict all-terms search found nothing and there are 2+ terms, try any-term match
    const relaxedFolders =
      matchedFolders.length === 0 && matchedFiles.length === 0 && terms.length > 1
        ? activeFolders.filter((f) =>
            terms.some((t) =>
              [f.name, f.hospital_name ?? '', f.notes ?? ''].join(' ').toLowerCase().includes(t),
            ),
          )
        : matchedFolders;

    const relaxedFiles =
      matchedFolders.length === 0 && matchedFiles.length === 0 && terms.length > 1
        ? activeFiles.filter((file) => {
            const parent = folderMap.get(file.folder_id);
            const hay = [file.display_name, file.notes ?? '', parent?.name ?? '', parent?.hospital_name ?? '']
              .join(' ')
              .toLowerCase();
            return terms.some((t) => hay.includes(t));
          })
        : matchedFiles;

    if (relaxedFolders.length === 0 && relaxedFiles.length === 0) {
      return {
        intent: 'search_records',
        tone: 'default',
        title: 'No matching folder or report found',
        message: intent.query
          ? `I searched ${params.profileName}'s active medical folders and reports for "${intent.query}", but found no matches.`
          : `No active medical folders or reports were found for ${params.profileName} yet.`,
        items: [],
        steps: [
          'Check if the item belongs to another family profile using the header switcher.',
          'Check the Recycle Bin if it was deleted within the last 30 days.',
        ],
        links: [
          { label: 'Browse Medical Folders', href: '/folders' },
          { label: 'Check Recycle Bin', href: '/recycle-bin' },
        ],
      };
    }

    const items: AssistantItem[] = [
      ...relaxedFolders.slice(0, 10).map((f) => ({
        kind: 'folder' as const,
        title: f.name,
        subtitle: [f.depth === 2 ? 'Hospital / Visit Subfolder' : 'Health Issue Folder', f.hospital_name, f.notes]
          .filter(Boolean)
          .join(' · '),
        meta: f.visit_date ?? undefined,
        href: `/folders/${f.id}`,
      })),
      ...relaxedFiles.slice(0, 12).map((file) => {
        const parent = folderMap.get(file.folder_id);
        return {
          kind: 'file' as const,
          title: file.display_name,
          subtitle: parent ? `Inside folder: ${parent.name}` : 'Medical document',
          meta: file.mime_type,
          href: `/folders/${file.folder_id}`,
        };
      }),
    ];

    return {
      intent: 'search_records',
      tone: 'default',
      title: `Matching Records (${relaxedFolders.length} folder${relaxedFolders.length === 1 ? '' : 's'}, ${relaxedFiles.length} file${relaxedFiles.length === 1 ? '' : 's'})`,
      message: intent.query
        ? `Found matching items for "${intent.query}" in ${params.profileName}'s medical locker.`
        : `Showing active folders and reports in ${params.profileName}'s medical locker.`,
      items,
      steps: [],
      links: [{ label: 'Open Medical Folders', href: '/folders' }],
    };
  }

  // 11. Unsupported safely
  return {
    intent: 'unsupported',
    tone: 'default',
    title: 'I can help with your MediNexora records & guide',
    message:
      'I am strictly a personal MediNexora data assistant, website guide, and safe health-information boundary, not a general-purpose AI chatbot. I did not match that question to your saved records or a MediNexora guide. Try asking one of the examples below:',
    items: [],
    steps: [
      '"When is my next appointment?"',
      '"When is my next medicine reminder?" or "Show my reminders for tomorrow."',
      '"Find my migraine folder" or "Where are my blood test reports?"',
      '"How do I upload a prescription?" or "How do I restore a deleted file?"',
    ],
    links: [
      { label: 'Medical Folders', href: '/folders' },
      { label: 'Medicine Reminders', href: '/medicines' },
      { label: 'Appointments', href: '/appointments' },
      { label: 'Emergency Directory', href: '/emergency' },
    ],
  };
}
