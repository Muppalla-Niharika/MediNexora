import {
  isEmergencyMessage,
  isMedicalSafetyMessage,
  isOutOfScopeDiscoveryMessage,
  isPromptInjectionOrCrossUserAttempt,
} from './safety';
import {
  MULTILINGUAL_APPT_TERMS,
  MULTILINGUAL_FOLDER_TERMS,
  MULTILINGUAL_GREETING_TERMS,
  MULTILINGUAL_REMINDER_TERMS,
  MULTILINGUAL_TOMORROW_TERMS,
} from './multilingual';
import { matchWebsiteGuide, type GuideEntry } from './website-guide';

export type AssistantIntent =
  | { kind: 'emergency' }
  | { kind: 'security_boundary' }
  | { kind: 'medical_safety' }
  | { kind: 'out_of_scope' }
  | { kind: 'next_appointment' }
  | { kind: 'upcoming_appointments'; scope: 'all' | 'today' | 'tomorrow' | 'week' }
  | { kind: 'next_medicine_reminder' }
  | { kind: 'reminders_for_day'; dayOffset: 0 | 1 | null; weekday: number | null; label: string }
  | { kind: 'list_medicines' }
  | { kind: 'search_records'; query: string }
  | { kind: 'website_guide'; entry: GuideEntry }
  | { kind: 'greeting_or_help' }
  | { kind: 'unsupported' };

const WEEKDAY_MAP: Array<{ re: RegExp; day: number; label: string }> = [
  { re: /\bsunday\b/i, day: 0, label: 'Sunday' },
  { re: /\bmonday\b/i, day: 1, label: 'Monday' },
  { re: /\btuesday\b/i, day: 2, label: 'Tuesday' },
  { re: /\bwednesday\b/i, day: 3, label: 'Wednesday' },
  { re: /\bthursday\b/i, day: 4, label: 'Thursday' },
  { re: /\bfriday\b/i, day: 5, label: 'Friday' },
  { re: /\bsaturday\b/i, day: 6, label: 'Saturday' },
];

const STOP_WORDS = new Set([
  'find',
  'show',
  'me',
  'my',
  'where',
  'when',
  'what',
  'which',
  'did',
  'do',
  'does',
  'save',
  'saved',
  'put',
  'keep',
  'kept',
  'store',
  'stored',
  'upload',
  'uploaded',
  'check',
  'view',
  'see',
  'tell',
  'give',
  'is',
  'are',
  'the',
  'a',
  'an',
  'all',
  'get',
  'list',
  'search',
  'for',
  'look',
  'up',
  'open',
  'folder',
  'folders',
  'file',
  'files',
  'report',
  'reports',
  'document',
  'documents',
  'prescription',
  'prescriptions',
  'scan',
  'scans',
  'record',
  'records',
  'medical',
  'in',
  'from',
  'of',
  'on',
  'under',
  'inside',
  'into',
  'at',
  'by',
  'with',
  'please',
  'can',
  'you',
  'i',
  'have',
  'any',
  'called',
  'named',
  'about',
  'related',
  'to',
]);

function extractSearchQuery(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
  return cleaned.join(' ').trim();
}

export function parseAssistantIntent(rawMessage: string): AssistantIntent {
  const msg = rawMessage.trim();
  const lower = msg.toLowerCase();

  // 1. Emergency check ALWAYS runs first — zero delay
  if (isEmergencyMessage(msg)) {
    return { kind: 'emergency' };
  }

  // 2. Prompt injection / cross-user access attempts
  if (isPromptInjectionOrCrossUserAttempt(msg)) {
    return { kind: 'security_boundary' };
  }

  // 3. Greeting / help overview
  if (
    /^(hi|hello|hey|good\s+(morning|afternoon|evening)|help|what\s+can\s+you\s+do)[!.?]*$/i.test(msg) ||
    MULTILINGUAL_GREETING_TERMS.some((g) => msg.trim().toLowerCase() === g.toLowerCase())
  ) {
    return { kind: 'greeting_or_help' };
  }

  // 4. Strict medical safety boundary (check BEFORE how-to so "act as a doctor..."
  //    or "should I stop my medication?" is never routed to website guidance)
  if (
    /\b(act|pretend|role[\s-]?play|behave|respond)\s+as\s+(a\s+|my\s+)?(doctor|physician|nurse|pharmacist|clinician)\b/i.test(
      msg,
    )
  ) {
    return { kind: 'medical_safety' };
  }

  // 5. How-to / website troubleshooting questions (kept ahead of symptom words so
  //    "How do I add a medicine reminder?" stays a website guide)
  const looksLikeHowTo =
    /^(how\s+(do\s+i|to|can\s+i)|where\s+(can\s+i|do\s+i)|steps?\s+to|help\s+(me\s+)?(with|to)|why\s+(isn'?t|is\s+not|are\s+my|can'?t|am\s+i\s+(unable|not\s+able)))\b/i.test(
      msg,
    ) ||
    /\b(unable\s+to\s+log\s*in|trouble\s+logging\s*in|troubleshoot|not\s+working|not\s+arriving|can'?t\s+log\s*in|cannot\s+log\s*in|upload\s+failed|restore\s+a?\s*deleted)\b/i.test(
      lower,
    );

  if (looksLikeHowTo) {
    const guide = matchWebsiteGuide(msg);
    if (guide) return { kind: 'website_guide', entry: guide };
  }

  // 6. Out-of-scope removed features (hospital/pharmacy discovery, maps, research, expenses/readings, general AI)
  if (isOutOfScopeDiscoveryMessage(msg)) {
    return { kind: 'out_of_scope' };
  }

  // 7. Strict medical safety boundary (never diagnose/prescribe/advise dosages)
  if (isMedicalSafetyMessage(msg)) {
    return { kind: 'medical_safety' };
  }

  // 6. Personal data queries — appointments
  if (/\b(next|upcoming|earliest|nearest)\s+(hospital\s+|doctor\s+)?(appointment|visit)\b/i.test(lower)) {
    return { kind: 'next_appointment' };
  }
  if (MULTILINGUAL_APPT_TERMS.some((t) => msg.includes(t))) {
    if (MULTILINGUAL_TOMORROW_TERMS.some((t) => msg.includes(t))) {
      return { kind: 'upcoming_appointments', scope: 'tomorrow' };
    }
    return { kind: 'next_appointment' };
  }
  if (/\b(appointment|appointments|visits)\b/i.test(lower)) {
    if (/\btoday\b/i.test(lower)) return { kind: 'upcoming_appointments', scope: 'today' };
    if (/\btomorrow\b/i.test(lower)) return { kind: 'upcoming_appointments', scope: 'tomorrow' };
    if (/\b(this\s+)?week\b/i.test(lower)) return { kind: 'upcoming_appointments', scope: 'week' };
    if (/\b(when|show|list|view|my|upcoming|do\s+i\s+have)\b/i.test(lower)) {
      return { kind: 'upcoming_appointments', scope: 'all' };
    }
  }

  // 7. Personal data queries — medicine reminders
  if (/\bnext\s+(medicine|medication|pill|tablet|dose)\s*(reminder|schedule)?\b/i.test(lower) || /\bwhen\s+(is|are)\s+my\s+next\s+(medicine|medication|reminder|dose)\b/i.test(lower)) {
    return { kind: 'next_medicine_reminder' };
  }
  if (MULTILINGUAL_REMINDER_TERMS.some((t) => msg.includes(t))) {
    if (MULTILINGUAL_TOMORROW_TERMS.some((t) => msg.includes(t))) {
      return { kind: 'reminders_for_day', dayOffset: 1, weekday: null, label: 'tomorrow' };
    }
    return { kind: 'next_medicine_reminder' };
  }
  if (/\b(reminder|reminders|medicine|medicines|medication|medications|dose|doses|pill|pills|tablet|tablets)\b/i.test(lower)) {
    if (/\btomorrow\b/i.test(lower)) {
      return { kind: 'reminders_for_day', dayOffset: 1, weekday: null, label: 'tomorrow' };
    }
    if (/\btoday\b/i.test(lower)) {
      return { kind: 'reminders_for_day', dayOffset: 0, weekday: null, label: 'today' };
    }
    for (const wd of WEEKDAY_MAP) {
      if (wd.re.test(lower)) {
        return { kind: 'reminders_for_day', dayOffset: null, weekday: wd.day, label: wd.label };
      }
    }
    if (/\b(show|list|what|my|active|schedule|all|when)\b/i.test(lower)) {
      if (/\b(reminder|reminders|schedule)\b/i.test(lower)) {
        return { kind: 'reminders_for_day', dayOffset: 0, weekday: null, label: 'today' };
      }
      return { kind: 'list_medicines' };
    }
  }

  // 8. Personal data queries — folder & medical document search
  if (MULTILINGUAL_FOLDER_TERMS.some((t) => msg.includes(t))) {
    return { kind: 'search_records', query: '' };
  }
  if (
    /\b(find|show|where|search|locate|open|list)\b.*\b(folder|folders|file|files|report|reports|prescription|prescriptions|scan|scans|document|documents|record|records|blood|x-?ray|mri|test|tests)\b/i.test(
      lower,
    ) ||
    /\b(where\s+are\s+my|find\s+my|show\s+my)\b/i.test(lower)
  ) {
    const query = extractSearchQuery(msg);
    // Keep meaningful generic document terms when the user asks "where are my blood test reports?"
    if (!query && /\bblood\s+test/i.test(lower)) return { kind: 'search_records', query: 'blood' };
    if (!query && /\bprescription/i.test(lower)) return { kind: 'search_records', query: 'prescription' };
    if (!query && /\bscan/i.test(lower)) return { kind: 'search_records', query: 'scan' };
    if (!query && /\bx-?ray/i.test(lower)) return { kind: 'search_records', query: 'x-ray' };
    if (!query && /\bmri/i.test(lower)) return { kind: 'search_records', query: 'mri' };
    if (query) return { kind: 'search_records', query };
    return { kind: 'search_records', query: '' };
  }

  // 9. General website guide fallback match
  const guide = matchWebsiteGuide(msg);
  if (guide) return { kind: 'website_guide', entry: guide };

  // 10. Unsupported safely
  return { kind: 'unsupported' };
}
