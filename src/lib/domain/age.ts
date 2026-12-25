/**
 * Exact calendar age calculation in the patient's IANA timezone (default: Asia/Kolkata).
 * NEVER subtracts birth year alone and NEVER uses raw UTC timestamps (which would flip
 * birthdays at 5:30 AM IST instead of local midnight).
 *
 * Leap-year rule: Someone born on Feb 29 turns a year older on Mar 1 in non-leap years.
 */

export function getTodayDateStringInTimezone(timeZone = 'Asia/Kolkata', now = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now); // YYYY-MM-DD
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function calculateExactAge(
  dobDateStr: string,
  referenceDateStr?: string,
  timeZone = 'Asia/Kolkata',
): number {
  const matchDob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dobDateStr.trim());
  if (!matchDob) {
    throw new Error('Date of birth must be in YYYY-MM-DD format.');
  }

  const ref = referenceDateStr ?? getTodayDateStringInTimezone(timeZone);
  const matchRef = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ref.trim());
  if (!matchRef) {
    throw new Error('Reference date must be in YYYY-MM-DD format.');
  }

  const birthYear = Number(matchDob[1]);
  const birthMonth = Number(matchDob[2]);
  const birthDay = Number(matchDob[3]);

  const refYear = Number(matchRef[1]);
  const refMonth = Number(matchRef[2]);
  const refDay = Number(matchRef[3]);

  if (
    refYear < birthYear ||
    (refYear === birthYear && refMonth < birthMonth) ||
    (refYear === birthYear && refMonth === birthMonth && refDay < birthDay)
  ) {
    return 0;
  }

  let age = refYear - birthYear;

  // Handle Feb 29 birthdays in non-leap years: birthday is observed on Mar 1
  const effectiveBirthMonth = birthMonth === 2 && birthDay === 29 && !isLeapYear(refYear) ? 3 : birthMonth;
  const effectiveBirthDay = birthMonth === 2 && birthDay === 29 && !isLeapYear(refYear) ? 1 : birthDay;

  if (refMonth < effectiveBirthMonth || (refMonth === effectiveBirthMonth && refDay < effectiveBirthDay)) {
    age -= 1;
  }

  return Math.max(0, age);
}

export function isAdult18Plus(dobDateStr: string, timeZone = 'Asia/Kolkata'): boolean {
  return calculateExactAge(dobDateStr, undefined, timeZone) >= 18;
}

export function isMinor0To17(dobDateStr: string, timeZone = 'Asia/Kolkata'): boolean {
  const age = calculateExactAge(dobDateStr, undefined, timeZone);
  return age >= 0 && age <= 17;
}

export function isTeen15To17(dobDateStr: string, timeZone = 'Asia/Kolkata'): boolean {
  const age = calculateExactAge(dobDateStr, undefined, timeZone);
  return age >= 15 && age <= 17;
}
