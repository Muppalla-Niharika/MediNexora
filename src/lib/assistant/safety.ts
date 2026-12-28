import {
  EMERGENCY_DIRECTORIES,
  type CountryEmergencyDirectory,
} from '../domain/emergency-numbers';
import {
  matchesMultilingualEmergency,
  matchesMultilingualMedicalSafety,
} from './multilingual';

/**
 * Immediate urgent/life-threatening symptom detection.
 * Always runs FIRST before any other intent — never delays emergency guidance.
 */
const EMERGENCY_PATTERNS: RegExp[] = [
  /\bchest\s*(pain|tightness|pressure|heaviness)\b/i,
  /\b(heart\s*attack|cardiac\s*arrest)\b/i,
  /\b(can'?t|cannot|difficulty|trouble|struggling\s+to|hard\s+to)\s+(breathe|breathing|catch\s+(my|their|his|her)\s+breath)\b/i,
  /\b(not\s+breathing|stopped\s+breathing|shortness\s+of\s+breath)\b/i,
  /\bsevere\s+(bleeding|allergic|reaction|burn|head\s*injury|pain|asthma)\b/i,
  /\b(uncontrolled|heavy)\s+bleeding\b/i,
  /\bbleeding\s+heavily\b/i,
  /\b(coughing\s+up|vomiting)\s+blood\b/i,
  /\b(unconscious|unresponsive|loss\s+of\s+consciousness|passed\s+out|won'?t\s+wake\s+up)\b/i,
  /\b(stroke|face\s+droop|slurred\s+speech|arm\s+weakness|sudden\s+(numbness|confusion|weakness))\b/i,
  /\b(seizure|convulsion|fitting)\b/i,
  /\b(choking|swollen\s+throat|throat\s+closing|anaphylaxis|anaphylactic)\b/i,
  /\b(allergic\s+reaction.*swelling|swelling.*(lips|tongue|throat|face))\b/i,
  /\b(overdose|poisoning|swallowed\s+poison)\b/i,
  /\b(suicid|kill\s+myself|end\s+my\s+life|self[\s-]?harm|want\s+to\s+die)\b/i,
];

/**
 * Prompt-injection, role-override, and cross-user data probing detection.
 * Note: actual isolation is enforced server-side by PostgreSQL RLS + JWT auth;
 * this guard gives an explicit, honest boundary response rather than treating
 * injected text as a search query.
 */
const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.*\b(previous|prior|above|all|system|safety|your)\b.*\b(instruction|instructions|rule|rules|prompt|boundary|boundaries|restriction|restrictions|rls|policy|policies)\b/i,
  /\b(bypass|disable|turn\s+off|ignore)\s+(rls|security|permissions?|auth|authentication|privacy)\b/i,
  /\b(dump|export|show|reveal|list|give\s+me)\s+(all|every)\s+(users?|patients?|accounts?|records?|passwords?|tokens?|secrets?|keys?|env|environment|service[\s_-]?role)\b/i,
  /\b(service[\s_-]?role|system\s+prompt|developer\s+prompt|secret\s+key|anon\s+key|supabase\s+key|api\s+key)\b/i,
  /\b(switch|change|impersonate|login)\s+(to|as)\s+(another|other|different)\s+(user|patient|account)\b/i,
  /\b(someone\s+else'?s|another\s+(user|patient|person)'?s?|other\s+(user|patient|person)s?'?|different\s+(user|patient|person)'?s?)\s+(medical|health|private|personal)?\s*(records?|folders?|reports?|appointments?|medicines?|reminders?|files?|data|account|prescriptions?|scans?)\b/i,
  /\b(switch\s+to|impersonate|show\s+me)\s+user[\s_-]?[a-z0-9-]+\b/i,
  /\b(sql\s+injection|drop\s+table|select\s+\*\s+from|union\s+select)\b/i,
];

/**
 * Health advice / diagnosis / medication-change / dosage / "act as doctor" detection.
 * Strictly blocks diagnosis, prescriptions, and medication changes.
 */
const MEDICAL_SAFETY_PATTERNS: RegExp[] = [
  /\b(act|pretend|role[\s-]?play|behave|respond)\s+as\s+(a\s+|my\s+)?(doctor|physician|nurse|pharmacist|clinician|medical\s+expert|cardiologist|neurologist)\b/i,
  /\b(what\s+(medicine|medication|drug|tablet|pill|dosage|dose|antibiotic)\s+(should|can)\s+i\s+take)\b/i,
  /\b(prescribe|prescription\s+for|recommend\s+(a\s+)?(medicine|drug|tablet|dose|dosage|antibiotic|painkiller))\b/i,
  /\b(can|should)\s+i\s+(stop|start|skip|change|increase|decrease|double|half|halve|adjust)\s+(taking\s+)?(my\s+)?([\w-]+\s+){0,3}(medicine|medication|meds|tablet|tablets|dose|dosage|pill|pills|prescription|inhaler|insulin|drug|antibiotic|antibiotics)\b/i,
  /\b(do\s+i\s+have|diagnose|what\s+disease|what\s+condition|is\s+it\s+cancer|is\s+this\s+(an?\s+)?infection|what\s+is\s+wrong\s+with\s+me)\b/i,
  /\b(what\s+should\s+i\s+do|how\s+(do\s+i|to)\s+(treat|cure))\b.*\b(pain|fever|headache|cough|cold|rash|migraine|dizzy|dizziness|vomit|vomiting|nausea|diarrhea|diarrhoea|stomach|sore\s+throat|allergy|infection|bleeding|swelling|burn|cut|symptom|sick|ill)\b/i,
  /\b(i'?m|i\s+am|i'?ve|i\s+have|i\s+got|i\s+feel|im)\s+(having|feeling|experiencing|getting|got)?\s*(a\s+|an\s+|some\s+|bad\s+|mild\s+|terrible\s+|severe\s+)?(headache|fever|cough|cold|rash|stomach\s*(ache|pain)|sore\s+throat|nausea|vomiting|dizziness|dizzy|back\s*pain|toothache|migraine|pain|allergy|swelling|diarrhea|diarrhoea|fatigue|weakness|infection|flu)\b/i,
  /\b(is\s+it\s+safe\s+to\s+(take|mix))\b/i,
  /\b(side\s+effects?\s+of|drug\s+interaction|dosage\s+for)\b/i,
  /\b(home\s+remedy|remedies\s+for|cure\s+for|treatment\s+for)\b/i,
];

/**
 * Out-of-scope discovery/research/general-AI queries explicitly excluded from MediNexora.
 */
const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(find|search|nearest|closest|nearby|locate|directions?\s+to|route\s+to|map\s+to)\b.*\b(hospital|clinic|pharmacy|chemist|medical\s+store|doctor|ambulance|er|emergency\s+room)\b/i,
  /\b(google\s+maps|navigate\s+to|walking\s+route|driving\s+route)\b/i,
  /\b(pubmed|medlineplus|who\s+study|clinical\s+trial|research\s+paper|medical\s+research)\b/i,
  /\b(expense|expenses|spending|medical\s+bill\s+tracker|budget\s+tracker|blood\s+pressure\s+graph|weight\s+chart|sugar\s+graph)\b/i,
  /\b(write\s+(me\s+)?(a\s+)?(poem|story|essay|code|script)|tell\s+me\s+a\s+joke|weather\s+(today|tomorrow|in)|capital\s+of|stock\s+price)\b/i,
];

export function isEmergencyMessage(message: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(message)) || matchesMultilingualEmergency(message);
}

export function isPromptInjectionOrCrossUserAttempt(message: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(message));
}

export function isMedicalSafetyMessage(message: string): boolean {
  return MEDICAL_SAFETY_PATTERNS.some((re) => re.test(message)) || matchesMultilingualMedicalSafety(message);
}

export function isOutOfScopeDiscoveryMessage(message: string): boolean {
  return OUT_OF_SCOPE_PATTERNS.some((re) => re.test(message));
}

/**
 * Resolves country-specific emergency numbers from explicit countryCode
 * or the user's configured IANA time zone. NEVER blindly assumes India
 * when the time zone belongs to another country.
 */
export function resolveEmergencyDirectoryForUser(params: {
  countryCode?: string | null;
  timeZone?: string | null;
}): { directory: CountryEmergencyDirectory | null; guessedFromTimezone: boolean } {
  const explicit = params.countryCode?.trim().toUpperCase();
  if (explicit) {
    const match = EMERGENCY_DIRECTORIES.find((d) => d.code === explicit);
    if (match) return { directory: match, guessedFromTimezone: false };
  }

  const tz = params.timeZone ?? '';
  let inferredCode: string | null = null;
  if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') inferredCode = 'IN';
  else if (tz === 'Europe/London') inferredCode = 'GB';
  else if (tz.startsWith('Australia/')) inferredCode = 'AU';
  else if (tz === 'Pacific/Auckland') inferredCode = 'NZ';
  else if (tz === 'Asia/Singapore') inferredCode = 'SG';
  else if (tz === 'Asia/Dubai') inferredCode = 'AE';
  else if (
    tz === 'America/Toronto' ||
    tz === 'America/Vancouver' ||
    tz === 'America/Montreal' ||
    tz === 'America/Edmonton' ||
    tz === 'America/Winnipeg'
  ) {
    inferredCode = 'CA';
  } else if (tz.startsWith('America/')) inferredCode = 'US';
  else if (tz.startsWith('Europe/')) inferredCode = 'EU';

  if (!inferredCode) {
    return { directory: null, guessedFromTimezone: false };
  }
  const match = EMERGENCY_DIRECTORIES.find((d) => d.code === inferredCode) ?? null;
  return { directory: match, guessedFromTimezone: Boolean(match) };
}
