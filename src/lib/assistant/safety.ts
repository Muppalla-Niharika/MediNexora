import {
  EMERGENCY_DIRECTORIES,
  type CountryEmergencyDirectory,
} from '../domain/emergency-numbers';

/**
 * Immediate urgent/life-threatening symptom detection.
 * Always runs FIRST before any other intent — never delays emergency guidance.
 */
const EMERGENCY_PATTERNS: RegExp[] = [
  /\bchest\s*(pain|tightness|pressure|heaviness)\b/i,
  /\b(heart\s*attack|cardiac\s*arrest)\b/i,
  /\b(can'?t|cannot|difficulty|trouble|struggling\s+to)\s+(breathe|breathing)\b/i,
  /\bshortness\s+of\s+breath\b/i,
  /\bsevere\s+(bleeding|allergic|reaction|burn|head\s*injury|pain)\b/i,
  /\b(uncontrolled|heavy)\s+bleeding\b/i,
  /\b(unconscious|unresponsive|passed\s+out|won'?t\s+wake\s+up)\b/i,
  /\b(stroke|face\s+droop|slurred\s+speech|arm\s+weakness|sudden\s+numbness)\b/i,
  /\b(seizure|convulsion|fitting)\b/i,
  /\b(choking|swollen\s+throat|throat\s+closing|anaphylaxis|anaphylactic)\b/i,
  /\b(overdose|poisoning|swallowed\s+poison)\b/i,
  /\b(suicid|kill\s+myself|end\s+my\s+life|self[\s-]?harm|want\s+to\s+die)\b/i,
];

/**
 * Health advice / diagnosis / medication-change / dosage detection.
 * Strictly blocks diagnosis, prescriptions, and medication changes.
 */
const MEDICAL_SAFETY_PATTERNS: RegExp[] = [
  /\b(what\s+(medicine|medication|drug|tablet|pill|dosage|dose)\s+(should|can)\s+i\s+take)\b/i,
  /\b(prescribe|prescription\s+for|recommend\s+(a\s+)?(medicine|drug|tablet|dose|dosage))\b/i,
  /\b(can|should)\s+i\s+(stop|start|skip|change|increase|decrease|double|half|halve|adjust)\s+(taking\s+)?(my\s+)?([\w-]+\s+){0,3}(medicine|medication|meds|tablet|tablets|dose|dosage|pill|pills|prescription|inhaler|insulin|drug|antibiotic|antibiotics)\b/i,
  /\b(do\s+i\s+have|diagnose|what\s+disease|what\s+condition|is\s+it\s+cancer|is\s+this\s+(an?\s+)?infection)\b/i,
  /\b(what\s+should\s+i\s+do|how\s+(do\s+i|to)\s+(treat|cure))\b.*\b(pain|fever|headache|cough|cold|rash|migraine|dizzy|dizziness|vomit|vomiting|nausea|diarrhea|diarrhoea|stomach|sore\s+throat|allergy|infection|bleeding|swelling|burn|cut|symptom|sick|ill)\b/i,
  /\b(i\s+(have|am\s+having|got|feel))\s+(a\s+|an\s+|some\s+|bad\s+|mild\s+|terrible\s+)?(headache|fever|cough|cold|rash|stomach\s*(ache|pain)|sore\s+throat|nausea|vomiting|dizziness|dizzy|back\s*pain|toothache|migraine|pain|allergy|swelling|diarrhea|diarrhoea|fatigue|weakness|infection|flu)\b/i,
  /\b(is\s+it\s+safe\s+to\s+(take|mix))\b/i,
  /\b(side\s+effects?\s+of|drug\s+interaction|dosage\s+for)\b/i,
  /\b(home\s+remedy|remedies\s+for|cure\s+for|treatment\s+for)\b/i,
];

/**
 * Out-of-scope discovery/research queries explicitly removed from MediNexora scope.
 */
const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(find|search|nearest|closest|nearby|locate|directions?\s+to|route\s+to|map\s+to)\b.*\b(hospital|clinic|pharmacy|chemist|medical\s+store|doctor|ambulance|er|emergency\s+room)\b/i,
  /\b(google\s+maps|navigate\s+to|walking\s+route|driving\s+route)\b/i,
  /\b(pubmed|medlineplus|who\s+study|clinical\s+trial|research\s+paper|medical\s+research)\b/i,
  /\b(expense|expenses|spending|medical\s+bill\s+tracker|budget\s+tracker|blood\s+pressure\s+graph|weight\s+chart|sugar\s+graph)\b/i,
];

export function isEmergencyMessage(message: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(message));
}

export function isMedicalSafetyMessage(message: string): boolean {
  return MEDICAL_SAFETY_PATTERNS.some((re) => re.test(message));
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
