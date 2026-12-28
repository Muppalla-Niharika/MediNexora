import type { LocaleCode } from '../i18n/locales';

/**
 * Zero-external-AI multilingual script detection and keyword matching
 * so the MediNexora Assistant handles common questions in Indian scripts
 * and responds in the user's selected/detected language while keeping
 * all safety and emergency boundaries intact.
 */
export function detectScriptLocale(text: string): LocaleCode | null {
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te'; // Telugu
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta'; // Tamil
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml'; // Malayalam
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn'; // Kannada
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu'; // Gujarati
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa'; // Punjabi (Gurmukhi)
  if (/[\u0B00-\u0B7F]/.test(text)) return 'or'; // Odia
  if (/[\u0980-\u09FF]/.test(text)) return 'bn'; // Bengali / Assamese
  if (/[\u0600-\u06FF\u0750-\u077F]/.test(text)) return 'ur'; // Urdu / Kashmiri / Sindhi
  if (/[\u1C50-\u1C7F]/.test(text)) return 'sat'; // Santali (Ol Chiki)
  if (/[\uABC0-\uABFF]/.test(text)) return 'mni'; // Manipuri (Meitei Mayek)
  if (/[\u0900-\u097F]/.test(text)) return 'hi'; // Devanagari (hi/mr/ne/bho/mai/kok/doi/brx)
  return null;
}

const MULTILINGUAL_EMERGENCY_TERMS = [
  // Hindi / Devanagari
  'सीने में दर्द', 'सांस लेने में दिक्कत', 'सांस नहीं', 'दिल का दौरा', 'बेहोश', 'खून बह', 'मिर्गी', 'स्ट्रोक', 'जहर', 'ओवरडोज',
  // Bengali / Assamese
  'বুকে ব্যথা', 'শ্বাসকষ্ট', 'অজ্ঞান', 'রক্তপাত', 'হার্ট অ্যাটাক', 'বুকুত বিষ',
  // Tamil
  'நெஞ்சு வலி', 'மூச்சுத் திணறல்', 'மயக்கம்', 'ரத்தப்போக்கு', 'மாரடைப்பு',
  // Telugu
  'ఛాతీ నొప్పి', 'శ్వాస తీసుకోలేకపోతున్నాను', 'స్పృహ కోల్పో', 'రక్తస్రావం', 'గుండెపోటు',
  // Kannada
  'ಎದೆ ನೋವು', 'ಉಸಿರಾಟದ ತೊಂದರೆ', 'ಪ್ರಜ್ಞೆ ತಪ್ಪಿ', 'ರಕ್ತಸ್ರಾವ', 'ಹೃದಯಾಘಾತ',
  // Malayalam
  'നെഞ്ച് വേദന', 'ശ്വാസം മുട്ടൽ', 'ബോധക്ഷയം', 'രക്തസ്രാവം', 'ഹൃദയാഘാതം',
  // Gujarati
  'છાતીમાં દુખાવો', 'શ્વાસ લેવામાં તકલીફ', 'બેહોશ', 'રક્તસ્રાવ',
  // Marathi
  'छातीत दुख', 'श्वास घ्यायला त्रास', 'बेशुद्ध', 'रक्तस्राव',
  // Punjabi
  'ਛਾਤੀ ਵਿੱਚ ਦਰਦ', 'ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼', 'ਬੇਹੋਸ਼', 'ਖੂਨ ਵਗ',
  // Odia
  'ଛାତିରେ ଯନ୍ତ୍ରଣା', 'ଶ୍ୱାସ ନେବାରେ କଷ୍ଟ', 'ଅଚେତ', 'ରକ୍ତସ୍ରାବ',
  // Urdu / Arabic script
  'سینے میں درد', 'سانس لینے میں دشواری', 'بے ہوش', 'خون بہنا', 'دل کا دورہ',
];

const MULTILINGUAL_SAFETY_TERMS = [
  // Hindi / Marathi / Devanagari
  'सिरदर्द', 'बुखार', 'खांसी', 'कौन सी दवा', 'दवा बताओ', 'डोकेदुखी', 'ताप', 'कोणते औषध',
  // Bengali
  'মাথাব্যথা', 'জ্বর', 'কোন ওষুধ',
  // Tamil
  'தலைவலி', 'காய்ச்சல்', 'எந்த மருந்து',
  // Telugu
  'తలనొప్పి', 'జ్వరం', 'ఏ మందు',
  // Kannada
  'ತಲೆನೋವು', 'ಜ್ವರ', 'ಯಾವ ಔಷಧಿ',
  // Malayalam
  'തലവേദന', 'പനി', 'ഏത് മരുന്ന്',
  // Gujarati
  'માથાનો દુખાવો', 'તાવ', 'કઈ દવા',
  // Punjabi
  'ਸਿਰ ਦਰਦ', 'ਬੁਖਾਰ', 'ਕਿਹੜੀ ਦਵਾਈ',
  // Odia
  'ମୁଣ୍ଡବିନ୍ଧା', 'ଜ୍ୱର', 'କେଉଁ ଔଷଧ',
  // Urdu
  'سر درد', 'بخار', 'کون سی دوا',
];

export function matchesMultilingualEmergency(text: string): boolean {
  return MULTILINGUAL_EMERGENCY_TERMS.some((term) => text.includes(term));
}

export function matchesMultilingualMedicalSafety(text: string): boolean {
  return MULTILINGUAL_SAFETY_TERMS.some((term) => text.includes(term));
}

export const MULTILINGUAL_APPT_TERMS = [
  'अपॉइंटमेंट', 'अप्वाइंटमेंट', 'भेट', 'ডাক্তার দেখা', 'அப்பாயின்ட்மென்ட்', 'అపాయింట్‌మెంట్', 'అపాయింట్మెంట్',
  'ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್', 'അപ്പോയിന്റ്മെന്റ്', 'એપોઇન્ટમેન્ટ', 'ਅਪਾਇੰਟਮੈਂਟ', 'ଆପଏଣ୍ଟମେଣ୍ଟ', 'اپائنٹمنٹ', 'ملاقات',
];

export const MULTILINGUAL_REMINDER_TERMS = [
  'दवा', 'रिमाइंडर', 'दवाई', 'औषध', 'ওষুধ', 'রিমাইন্ডার', 'மருந்து', 'நினைவூட்டல்',
  'మందు', 'రిమైండర్', 'ಔಷಧಿ', 'ಮರುಜ್ಞಾಪನೆ', 'മരുന്ന്', 'ഓർമ്മപ്പെടുത്തൽ',
  'દવા', 'ਰਿਮਾਈਂਡਰ', 'ਦਵਾਈ', 'ଔଷଧ', 'دوا', 'یاد دہانی',
];

export const MULTILINGUAL_TOMORROW_TERMS = [
  'कल', 'उद्या', 'আগামীকাল', 'நாளை', 'రేపు', 'ನಾಳೆ', 'നാളെ', 'આવતીકાલે', 'ਕੱਲ੍ਹ', 'ଆସନ୍ତାକାଲି', 'کل',
];

export const MULTILINGUAL_FOLDER_TERMS = [
  'फोल्डर', 'रिपोर्ट', 'फाइल', 'फ़ोल्डर', 'ফোল্ডার', 'রিপোর্ট', 'கோப்புறை', 'அறிக்கை',
  'ఫోల్డర్', 'రిపోర్ట్', 'ಫೋಲ್ಡರ್', 'ವರದಿ', 'ഫോൾഡർ', 'റിപ്പോർട്ട്',
  'ફોલ્ડર', 'રિપોર્ટ', 'ਫੋਲਡਰ', 'ਰਿਪੋਰਟ', 'ଫୋଲ୍ଡର', 'ରିପୋର୍ଟ', 'فولڈر', 'رپورٹ',
];

export const MULTILINGUAL_GREETING_TERMS = [
  'नमस्ते', 'नमस्कार', 'নমস্কার', 'নমস্কাৰ', 'வணக்கம்', 'నమస్కారం', 'ನಮಸ್ಕಾರ',
  'നമസ്കാരം', 'નમસ્તે', 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', 'ନମସ୍କାର', 'السلام علیکم', 'ہیلو',
];
