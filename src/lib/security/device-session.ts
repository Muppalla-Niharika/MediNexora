export interface ParsedDeviceInfo {
  deviceLabel: string;
  deviceType: 'mobile' | 'desktop' | 'tablet' | 'unknown';
  browserFamily: string;
  osFamily: string;
}

export function parseUserAgent(uaRaw: string | null): ParsedDeviceInfo {
  const ua = uaRaw ?? '';

  let osFamily = 'Unknown OS';
  if (/iPhone/i.test(ua)) osFamily = 'iPhone (iOS)';
  else if (/iPad/i.test(ua)) osFamily = 'iPad (iPadOS)';
  else if (/Android/i.test(ua)) osFamily = 'Android';
  else if (/Windows/i.test(ua)) osFamily = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) osFamily = 'macOS';
  else if (/Linux/i.test(ua)) osFamily = 'Linux';

  let browserFamily = 'Browser';
  if (/Edg\//i.test(ua)) browserFamily = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browserFamily = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browserFamily = 'Samsung Internet';
  else if (/Firefox\//i.test(ua)) browserFamily = 'Firefox';
  else if (/Chrome\//i.test(ua)) browserFamily = 'Chrome';
  else if (/Safari\//i.test(ua)) browserFamily = 'Safari';

  let deviceType: ParsedDeviceInfo['deviceType'] = 'unknown';
  if (/iPad|Tablet/i.test(ua)) deviceType = 'tablet';
  else if (/Mobi|iPhone|Android/i.test(ua)) deviceType = 'mobile';
  else if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) deviceType = 'desktop';

  const typeLabel =
    deviceType === 'mobile'
      ? 'Phone'
      : deviceType === 'tablet'
        ? 'Tablet'
        : deviceType === 'desktop'
          ? 'Computer'
          : 'Device';

  return {
    deviceLabel: `${osFamily} ${typeLabel} (${browserFamily})`.slice(0, 80),
    deviceType,
    browserFamily,
    osFamily,
  };
}

export const PENDING_SWAP_COOKIE = 'mnx_pending_swap';
