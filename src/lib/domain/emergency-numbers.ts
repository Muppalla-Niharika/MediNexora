export interface EmergencyHelpline {
  label: string;
  number: string;
  purpose: string;
  category: 'universal' | 'medical' | 'safety' | 'support';
}

export interface CountryEmergencyDirectory {
  code: string;
  name: string;
  defaultNote: string;
  sourceLabel: string;
  sourceUrl: string;
  helplines: EmergencyHelpline[];
}

/**
 * Well-known official national emergency numbers only.
 * Always display the source and remind users to confirm regional/state variations.
 */
export const EMERGENCY_DIRECTORIES: CountryEmergencyDirectory[] = [
  {
    code: 'IN',
    name: 'India',
    defaultNote:
      '112 is India’s single national emergency response number (works across states and supports calls even with limited signal in many regions).',
    sourceLabel: 'ERSS 112 — Ministry of Home Affairs, India',
    sourceUrl: 'https://112.gov.in/',
    helplines: [
      {
        label: 'National Emergency (All Services)',
        number: '112',
        purpose: 'Police, Fire, and Ambulance unified emergency response',
        category: 'universal',
      },
      {
        label: 'Ambulance / Medical Emergency',
        number: '108',
        purpose: 'Emergency medical response & ambulance dispatch (state-operated)',
        category: 'medical',
      },
      {
        label: 'Maternal & Infant Ambulance',
        number: '102',
        purpose: 'Free ambulance support for pregnant women and infants in many states',
        category: 'medical',
      },
      {
        label: 'Police',
        number: '100',
        purpose: 'Immediate police assistance',
        category: 'safety',
      },
      {
        label: 'Fire',
        number: '101',
        purpose: 'Fire and rescue services',
        category: 'safety',
      },
      {
        label: 'Women Helpline',
        number: '181',
        purpose: '24/7 support and emergency assistance for women',
        category: 'support',
      },
      {
        label: 'Child Helpline (Childline)',
        number: '1098',
        purpose: '24/7 emergency assistance for children in distress',
        category: 'support',
      },
      {
        label: 'Tele-MANAS Mental Health Support',
        number: '14416',
        purpose: '24/7 toll-free national tele-mental health helpline (alt: 1800-891-4416)',
        category: 'support',
      },
    ],
  },
  {
    code: 'US',
    name: 'United States',
    defaultNote: 'Dial 911 for immediate life-threatening police, fire, or medical emergencies.',
    sourceLabel: 'FCC — 911 & 988 Public Guides',
    sourceUrl: 'https://www.fcc.gov/consumers/guides/911-wireless-services',
    helplines: [
      {
        label: 'Emergency (Police, Fire, Ambulance)',
        number: '911',
        purpose: 'Immediate life-threatening emergencies',
        category: 'universal',
      },
      {
        label: 'Suicide & Crisis Lifeline',
        number: '988',
        purpose: '24/7 mental health and crisis support',
        category: 'support',
      },
      {
        label: 'Poison Help Line',
        number: '18002221222',
        purpose: 'National Poison Control Center (1-800-222-1222)',
        category: 'medical',
      },
    ],
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    defaultNote:
      'Use 999 for life-threatening emergencies and 111 for urgent, non-life-threatening NHS medical advice.',
    sourceLabel: 'NHS — When to call 999 / 111',
    sourceUrl: 'https://www.nhs.uk/nhs-services/urgent-and-emergency-care-services/when-to-call-999/',
    helplines: [
      {
        label: 'Emergency (Ambulance, Police, Fire)',
        number: '999',
        purpose: 'Life-threatening emergencies (112 also routes to UK emergency services)',
        category: 'universal',
      },
      {
        label: 'NHS 111',
        number: '111',
        purpose: 'Urgent medical advice when it is not life-threatening',
        category: 'medical',
      },
      {
        label: 'Police Non-Emergency',
        number: '101',
        purpose: 'Non-urgent police reporting',
        category: 'safety',
      },
    ],
  },
  {
    code: 'CA',
    name: 'Canada',
    defaultNote: 'Dial 911 for immediate emergency services across most Canadian regions.',
    sourceLabel: 'Public Safety Canada — 911',
    sourceUrl: 'https://www.publicsafety.gc.ca/',
    helplines: [
      {
        label: 'Emergency (Police, Fire, Ambulance)',
        number: '911',
        purpose: 'Immediate life-threatening emergencies',
        category: 'universal',
      },
      {
        label: 'Suicide Crisis Helpline',
        number: '988',
        purpose: '24/7 crisis support across Canada',
        category: 'support',
      },
      {
        label: 'Health Info Line (most provinces)',
        number: '811',
        purpose: 'Non-emergency nurse advice (availability varies by province/territory)',
        category: 'medical',
      },
    ],
  },
  {
    code: 'AU',
    name: 'Australia',
    defaultNote: 'Triple Zero (000) is Australia’s primary emergency service number.',
    sourceLabel: 'Australian Government — Triple Zero',
    sourceUrl: 'https://www.triplezero.gov.au/',
    helplines: [
      {
        label: 'Emergency (Police, Fire, Ambulance)',
        number: '000',
        purpose: 'Primary life-threatening emergency number',
        category: 'universal',
      },
      {
        label: 'Mobile Emergency (GSM)',
        number: '112',
        purpose: 'Secondary emergency number on mobile phones',
        category: 'universal',
      },
      {
        label: 'Healthdirect',
        number: '1800022222',
        purpose: '24/7 free registered nurse advice (1800 022 222)',
        category: 'medical',
      },
    ],
  },
  {
    code: 'EU',
    name: 'European Union (General)',
    defaultNote:
      '112 works free of charge across all European Union member states for ambulance, fire, and police.',
    sourceLabel: 'European Commission — 112 Emergency Number',
    sourceUrl: 'https://digital-strategy.ec.europa.eu/en/policies/112',
    helplines: [
      {
        label: 'European Emergency Number',
        number: '112',
        purpose: 'Universal emergency dispatch across EU countries',
        category: 'universal',
      },
    ],
  },
  {
    code: 'SG',
    name: 'Singapore',
    defaultNote: '995 is for ambulance and fire emergencies; 999 is for police emergencies.',
    sourceLabel: 'Singapore Civil Defence Force & Police',
    sourceUrl: 'https://www.scdf.gov.sg/',
    helplines: [
      {
        label: 'Emergency Ambulance & Fire (SCDF)',
        number: '995',
        purpose: 'Life-threatening medical emergencies and fire',
        category: 'medical',
      },
      {
        label: 'Police Emergency',
        number: '999',
        purpose: 'Immediate police assistance',
        category: 'safety',
      },
      {
        label: 'Non-Emergency Ambulance',
        number: '1777',
        purpose: 'Non-life-threatening medical transport',
        category: 'medical',
      },
    ],
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    defaultNote: 'Use 998 for ambulance and 999 for police across the UAE.',
    sourceLabel: 'Official UAE Government Portal',
    sourceUrl: 'https://u.ae/en/information-and-services/justice-safety-and-the-law/handling-emergencies',
    helplines: [
      {
        label: 'Ambulance',
        number: '998',
        purpose: 'Emergency medical dispatch',
        category: 'medical',
      },
      {
        label: 'Police',
        number: '999',
        purpose: 'Immediate police assistance',
        category: 'safety',
      },
      {
        label: 'Fire (Civil Defence)',
        number: '997',
        purpose: 'Fire and rescue services',
        category: 'safety',
      },
    ],
  },
  {
    code: 'NZ',
    name: 'New Zealand',
    defaultNote: 'Dial 111 for immediate emergency services in New Zealand.',
    sourceLabel: 'NZ Police / Health NZ',
    sourceUrl: 'https://www.police.govt.nz/contact-us/calling-emergency-111',
    helplines: [
      {
        label: 'Emergency (Police, Fire, Ambulance)',
        number: '111',
        purpose: 'Immediate life-threatening emergencies',
        category: 'universal',
      },
      {
        label: 'Healthline',
        number: '0800611116',
        purpose: '24/7 free health advice from a registered nurse (0800 611 116)',
        category: 'medical',
      },
    ],
  },
];

export function detectDefaultCountryCode(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz.startsWith('Asia/Kolkata') || tz.startsWith('Asia/Calcutta')) return 'IN';
    if (tz.startsWith('Europe/London')) return 'GB';
    if (tz.startsWith('Australia/')) return 'AU';
    if (tz.startsWith('Pacific/Auckland')) return 'NZ';
    if (tz.startsWith('Asia/Singapore')) return 'SG';
    if (tz.startsWith('Asia/Dubai')) return 'AE';
    if (tz.startsWith('America/Toronto') || tz.startsWith('America/Vancouver')) return 'CA';
    if (tz.startsWith('America/')) return 'US';
    if (tz.startsWith('Europe/')) return 'EU';
  } catch {
    // ignore
  }
  return 'IN';
}
