export interface AssistantLink {
  label: string;
  href: string;
}

export interface GuideEntry {
  id: string;
  title: string;
  keywords: string[];
  phrases: string[];
  summary: string;
  steps: string[];
  links: AssistantLink[];
}

/**
 * Verified MediNexora website guidance and troubleshooting instructions.
 * Covers only genuinely implemented features and real routes.
 */
export const WEBSITE_GUIDE_ENTRIES: GuideEntry[] = [
  {
    id: 'create_folder',
    title: 'How to create a medical folder',
    keywords: ['create', 'new', 'add', 'make', 'folder', 'subfolder', 'hospital', 'organize', 'organise'],
    phrases: ['create a folder', 'new folder', 'add a folder', 'make folder', 'create subfolder', 'organize reports'],
    summary:
      'Medinexora organizes records in up to two levels: Health Issue Folder → Hospital / Visit Subfolder → Medical Files.',
    steps: [
      'Open Medical Folders from the navigation menu.',
      'Click "New health folder".',
      'Enter the health issue name (for example, Migraine, Fever, or Dental Treatment) and an optional short note.',
      'Click "Create folder".',
      'To organize by hospital or visit, open the folder and click "Add Hospital / Visit".',
    ],
    links: [{ label: 'Open Medical Folders', href: '/folders' }],
  },
  {
    id: 'upload_file',
    title: 'How to upload a prescription, report, or scan',
    keywords: ['upload', 'attach', 'add', 'file', 'prescription', 'report', 'scan', 'pdf', 'photo', 'image', 'jpg', 'png'],
    phrases: ['upload a prescription', 'upload report', 'upload my reports', 'where can i upload', 'upload file', 'add prescription', 'add document', 'upload scan', 'upload not working'],
    summary:
      'Supported file formats are PDF, JPG, JPEG, PNG, and WebP. Uploaded files are validated by their real file signature and count toward your 50 MB shared account pool.',
    steps: [
      'Open Medical Folders and select the health issue folder (or hospital/visit subfolder) where you want to store the document.',
      'Click the upload control and select one or more supported files (PDF, JPG, JPEG, PNG, or WebP).',
      'Wait for the upload confirmation message to finish before leaving the page.',
      'Troubleshooting: If an upload fails, check that the file is not corrupted, uses a supported format (SVG/HTML are blocked for safety), and that you still have space in your 50 MB shared storage pool (Recycle Bin items also count).',
    ],
    links: [
      { label: 'Open Medical Folders', href: '/folders' },
      { label: 'Check Storage & Recycle Bin', href: '/recycle-bin' },
    ],
  },
  {
    id: 'find_reports',
    title: 'Where to find your medical reports',
    keywords: ['where', 'find', 'search', 'locate', 'reports', 'prescriptions', 'documents', 'files', 'blood'],
    phrases: ['where can i find my medical reports', 'find my reports', 'search files', 'search folders'],
    summary:
      'You can browse folders directly or use the search box on Medical Folders — or ask me directly (for example, "Where are my blood test reports?").',
    steps: [
      'Open Medical Folders from the menu.',
      'Use the search bar at the top to search health folder names, hospital subfolders, file names, or notes.',
      'Check the profile switcher in the top header if you manage both your own profile and a child profile (ages 0–17).',
      'If a file is missing, check the Recycle Bin in case it was deleted within the last 30 days.',
    ],
    links: [
      { label: 'Search Medical Folders', href: '/folders' },
      { label: 'Check Recycle Bin', href: '/recycle-bin' },
    ],
  },
  {
    id: 'delete_folder',
    title: 'How to delete a folder or file',
    keywords: ['delete', 'remove', 'trash', 'bin', 'folder', 'file'],
    phrases: ['delete a folder', 'delete file', 'remove folder', 'move to recycle bin'],
    summary:
      'Deleting a folder or file moves it safely to the 30-day Recycle Bin rather than erasing it immediately.',
    steps: [
      'Open Medical Folders (or open a specific folder to delete a single file).',
      'Click the trash icon beside the folder or file you want to remove.',
      'Confirm "Move to Recycle Bin".',
      'The item stays recoverable for 30 days. To erase it sooner, open Recycle Bin and choose "Delete forever".',
    ],
    links: [
      { label: 'Open Medical Folders', href: '/folders' },
      { label: 'Open Recycle Bin', href: '/recycle-bin' },
    ],
  },
  {
    id: 'restore_file',
    title: 'How to restore a deleted file or folder',
    keywords: ['restore', 'recover', 'undelete', 'deleted', 'recycle', 'bin', 'accidentally'],
    phrases: ['restore a deleted file', 'restore folder', 'recover deleted', 'undelete file', 'deleted by mistake'],
    summary:
      'Deleted items remain in your Recycle Bin for 30 days. You can restore or download them anytime during that window.',
    steps: [
      'Open Recycle Bin from the navigation menu.',
      'Find the deleted folder or file (each item shows how many days remain).',
      'Click "Restore" to return it to your Medical Folders.',
      'Note: Items permanently deleted manually or purged after 30 days cannot be restored.',
    ],
    links: [{ label: 'Open Recycle Bin', href: '/recycle-bin' }],
  },
  {
    id: 'medicine_reminder',
    title: 'How to add, edit, pause, or log a medicine reminder',
    keywords: ['medicine', 'reminder', 'add', 'edit', 'pause', 'stop', 'resume', 'schedule', 'taken', 'skip', 'dose', 'pill'],
    phrases: ['add a medicine reminder', 'create reminder', 'medicine reminder', 'pause medicine', 'log dose', 'reminder not arriving'],
    summary:
      'Medicine reminders follow the exact prescribed schedule you enter and use your configured account time zone.',
    steps: [
      'Open Medicine Reminders from the menu.',
      'Click "Add medicine" and enter the medicine name, prescribed dosage, start date, optional end date, days of the week, and one or more reminder times.',
      'Click "Save reminder".',
      'On each medicine card, use Taken, Skip, or Missed for the exact scheduled time slot, or Edit / Pause / Resume / Stop as needed.',
      'Troubleshooting: Make sure the medicine status is Active, your account time zone is correct in Settings, and Web Push is enabled in Notifications. Keep a phone alarm as backup for critical medicines.',
    ],
    links: [
      { label: 'Open Medicine Reminders', href: '/medicines' },
      { label: 'Notification Settings', href: '/notifications' },
      { label: 'Check Time Zone in Settings', href: '/settings' },
    ],
  },
  {
    id: 'appointment_manage',
    title: 'How to add, reschedule, cancel, or complete an appointment',
    keywords: ['appointment', 'visit', 'reschedule', 'edit', 'cancel', 'complete', 'book', 'hospital', 'doctor'],
    phrases: ['reschedule an appointment', 'add an appointment', 'edit appointment', 'cancel appointment', 'mark appointment completed'],
    summary:
      'Appointments are managed separately from medicine reminders and displayed in your account time zone.',
    steps: [
      'Open Appointments from the navigation menu.',
      'To add one, click "Add appointment", fill in the hospital name, optional doctor/department, reason, date, time, and reminder timing, then save.',
      'To reschedule or edit details, click "Reschedule / Edit" on an upcoming appointment, update the date/time or notes, and save.',
      'Use "Complete" or "Cancel" to move visits into your appointment history.',
    ],
    links: [{ label: 'Open Appointments', href: '/appointments' }],
  },
  {
    id: 'notifications_settings',
    title: 'How to change notification settings & troubleshoot Web Push',
    keywords: ['notification', 'notifications', 'push', 'alert', 'alerts', 'quiet', 'lock', 'lifestyle', 'funny', 'water', 'browser'],
    phrases: ['notification settings', 'change my notification', 'enable notifications', 'push not working', 'web push', 'disable funny', 'lock screen'],
    summary:
      'Notification preferences keep medicine and appointment alerts separate from optional lifestyle check-ins, and hide sensitive names on lock screens by default.',
    steps: [
      'Open Notifications from the navigation menu.',
      'Click "Enable Web Push notifications" and allow browser permission when prompted.',
      'Use "Send test alert" to check whether your device accepts push alerts.',
      'Toggle medicine reminders, appointment reminders, lock-screen detail privacy (recommended OFF), and optional lifestyle/funny reminders separately.',
      'Troubleshooting: On iPhone/iPad (iOS 16.4+), Web Push works only after adding Medinexora to your Home Screen via Safari. On Android, aggressive battery-saver settings (Xiaomi, Oppo, Vivo, Realme, Samsung) can pause background alerts.',
    ],
    links: [{ label: 'Open Notifications', href: '/notifications' }],
  },
  {
    id: 'login_account_troubleshoot',
    title: 'Troubleshooting login, password reset, 2FA & device limit',
    keywords: ['login', 'log in', 'password', 'reset', 'forgot', '2fa', 'totp', 'authenticator', 'recovery', 'device', 'limit', 'locked'],
    phrases: ['cannot log in', 'cant log in', 'unable to log in', 'why am i unable to log in', 'trouble logging in', 'forgot password', 'reset password', 'lost phone', 'two factor', 'device limit', 'disconnect device'],
    summary:
      'Accounts allow up to any two active devices at a time and support TOTP two-factor authentication plus one-time recovery codes.',
    steps: [
      'Forgot password: Use "Forgot password?" on the login page to request a recovery link sent to your registered email.',
      'Lost authenticator phone: On the login two-step screen, click "Use a recovery code instead", enter one unused code, then follow the recovery flow to replace your authenticator.',
      'Device limit reached: When signing in on a third device, choose which existing device to disconnect immediately so the new device can sign in.',
      'Manage connected devices or rename/disconnect them anytime on the Devices page.',
    ],
    links: [
      { label: 'Reset Password', href: '/forgot-password' },
      { label: 'Manage Devices', href: '/devices' },
      { label: 'Security & 2FA Settings', href: '/settings' },
    ],
  },
  {
    id: 'share_documents',
    title: 'How to securely share medical documents',
    keywords: ['share', 'sharing', 'link', 'pin', 'revoke', 'download', 'zip', 'whatsapp', 'gmail', 'email'],
    phrases: ['share a document', 'share medical', 'sharing link', 'revoke link', 'download zip'],
    summary:
      'Temporary sharing links are private, expire automatically, can require a PIN, limit views, and can be revoked anytime.',
    steps: [
      'Open Medical Folders and go into the folder containing the document(s).',
      'Select the file(s) you want to share and open the share option.',
      'Choose an expiry duration, maximum views, and an optional access PIN before generating the link.',
      'To revoke an active link immediately, open Settings → Temporary Sharing Links and click "Revoke now".',
    ],
    links: [
      { label: 'Open Medical Folders', href: '/folders' },
      { label: 'Manage Sharing Links in Settings', href: '/settings' },
    ],
  },
  {
    id: 'summary_pdf',
    title: 'How to view or download your Medical Summary PDF',
    keywords: ['summary', 'pdf', 'print', 'doctor', 'blood', 'allergies'],
    phrases: ['medical summary', 'download pdf', 'print summary'],
    summary:
      'Your Medical Summary compiles patient details, blood group, allergies, active medicines, and emergency contact for the currently selected profile.',
    steps: [
      'Open Medical Summary from the navigation menu.',
      'Check that the profile banner matches the person whose summary you want.',
      'Click "Download / Print PDF" and select "Save as PDF" in your browser print dialog.',
    ],
    links: [{ label: 'Open Medical Summary', href: '/summary' }],
  },
  {
    id: 'family_profiles',
    title: 'How to manage family & child profiles',
    keywords: ['family', 'child', 'minor', 'dependent', 'switch', 'profile', 'kid', 'teen'],
    phrases: ['add a child', 'switch profile', 'family profile', 'child profile'],
    summary:
      'Adult account holders (18+) can add separate guardian-managed profiles for minors aged 0–17, each with its own Patient ID, folders, allergies, medicines, and appointments.',
    steps: [
      'Open Profile & Family from the navigation menu.',
      'Click "Add child profile (0–17)", enter details, confirm guardian attestation, and save.',
      'Switch between profiles using the selector in the top header. Always check the colored profile banner so records stay separated.',
    ],
    links: [{ label: 'Open Profile & Family', href: '/profile' }],
  },
  {
    id: 'export_delete_account',
    title: 'How to export your data or delete your account',
    keywords: ['export', 'backup', 'download', 'data', 'account', 'timezone', 'time zone', 'delete account'],
    phrases: ['export my data', 'download my data', 'delete my account', 'change timezone', 'change time zone'],
    summary:
      'You can download a complete ZIP export (your data plus stored documents and SHA-256 manifest), update your time zone, or permanently delete your account from Settings.',
    steps: [
      'Open Settings from the navigation menu.',
      'Use "Download complete ZIP (data + documents)" to export your records.',
      'Use "Time Zone" to change the time zone used for reminders, appointments, and exact age calculation.',
      'Use "Permanent Account Deletion" (requires password + typing DELETE) to remove your account and documents permanently.',
    ],
    links: [{ label: 'Open Settings', href: '/settings' }],
  },
];

export function matchWebsiteGuide(rawMessage: string): GuideEntry | null {
  const lower = rawMessage.toLowerCase();

  // Check exact/high-signal phrase matches first
  let best: { entry: GuideEntry; score: number } | null = null;
  for (const entry of WEBSITE_GUIDE_ENTRIES) {
    let score = 0;
    for (const phrase of entry.phrases) {
      if (lower.includes(phrase)) score += 6;
    }
    for (const kw of entry.keywords) {
      const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (re.test(lower)) score += 1.5;
    }
    if (score >= 3 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }
  return best?.entry ?? null;
}
