import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface SummaryPdfInput {
  generatedAtLabel: string;
  timeZone: string;
  patientName: string;
  patientId: string;
  includeDemographics: boolean;
  dateOfBirth?: string;
  age?: number;
  gender?: string;
  bloodGroup?: string;
  phone?: string | null;
  includeAllergies: boolean;
  allergies: Array<{ name: string; allergyType: string; reaction: string; severity: string }>;
  includeConditions: boolean;
  existingConditions?: string | null;
  includeSurgeries: boolean;
  previousSurgeries?: string | null;
  includeMedicines: boolean;
  medicines: Array<{ name: string; dosage: string; times: string[]; instructions?: string | null }>;
  includeEmergencyContact: boolean;
  emergencyContacts: Array<{ fullName: string; relationship: string; phone: string }>;
  selectedAppointments: Array<{
    hospitalName: string;
    doctorName?: string | null;
    department?: string | null;
    reason: string;
    whenLabel: string;
    status: string;
    experienceNotes?: string | null;
  }>;
  selectedReports: Array<{
    displayName: string;
    folderName: string;
    mimeType: string;
    uploadedLabel: string;
    notes?: string | null;
  }>;
  doctorQuestions?: string | null;
}

const PAGE_W = 595.28; // A4 width pt
const PAGE_H = 841.89; // A4 height pt
const MARGIN = 44;
const CONTENT_W = PAGE_W - MARGIN * 2;

const NAVY = rgb(0.063, 0.165, 0.263);
const TEAL = rgb(0.059, 0.463, 0.431);
const SLATE = rgb(0.282, 0.396, 0.506);
const MUTED_BG = rgb(0.965, 0.96, 0.945);
const BORDER = rgb(0.87, 0.85, 0.81);
const AMBER_BG = rgb(1, 0.98, 0.92);
const AMBER_TEXT = rgb(0.45, 0.25, 0.05);

function sanitizePdfText(raw: string): string {
  // Standard PDF WinAnsi fonts only support Latin-1 printable characters safely
  return raw
    .replace(/\r?\n/g, ' ')
    .replace(/[•·]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
    .trim();
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break extraordinarily long unbroken words/tokens safely
      let rest = word;
      while (font.widthOfTextAtSize(rest, fontSize) > maxWidth && rest.length > 4) {
        let cut = rest.length - 1;
        while (cut > 4 && font.widthOfTextAtSize(rest.slice(0, cut), fontSize) > maxWidth) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a real, multi-page A4 downloadable Doctor Visit Summary PDF using
 * only the patient's explicitly selected sections, appointments, and reports.
 */
export async function buildDoctorSummaryPdf(input: SummaryPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`MediNexora Doctor Visit Summary - ${sanitizePdfText(input.patientName)}`);
  pdf.setAuthor('MediNexora');
  pdf.setSubject('Patient-entered Doctor Visit Summary');
  pdf.setCreator('MediNexora');

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];
  let page = pdf.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = PAGE_H - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN + 34) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      pages.push(page);
      y = PAGE_H - MARGIN;
    }
  };

  const drawParagraph = (text: string, opts?: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; indent?: number; gap?: number }) => {
    const size = opts?.size ?? 9.5;
    const font = opts?.font ?? regular;
    const color = opts?.color ?? NAVY;
    const indent = opts?.indent ?? 0;
    const lines = wrapText(text, font, size, CONTENT_W - indent);
    for (const line of lines) {
      ensureSpace(size + 5);
      page.drawText(line, { x: MARGIN + indent, y, size, font, color });
      y -= size + 4.2;
    }
    y -= opts?.gap ?? 3;
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(34);
    y -= 6;
    page.drawLine({
      start: { x: MARGIN, y: y + 12 },
      end: { x: PAGE_W - MARGIN, y: y + 12 },
      thickness: 0.75,
      color: BORDER,
    });
    page.drawText(sanitizePdfText(title.toUpperCase()), {
      x: MARGIN,
      y: y - 4,
      size: 9,
      font: bold,
      color: TEAL,
    });
    y -= 20;
  };

  // Header Banner
  page.drawRectangle({ x: MARGIN, y: y - 62, width: CONTENT_W, height: 62, color: NAVY });
  page.drawText('MEDINEXORA  |  DOCTOR VISIT SUMMARY', {
    x: MARGIN + 16,
    y: y - 22,
    size: 8.5,
    font: bold,
    color: rgb(0.65, 0.92, 0.89),
  });
  page.drawText(sanitizePdfText(input.patientName), {
    x: MARGIN + 16,
    y: y - 41,
    size: 15,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    sanitizePdfText(`Patient ID: ${input.patientId}  |  Generated: ${input.generatedAtLabel} (${input.timeZone})`),
    {
      x: MARGIN + 16,
      y: y - 54,
      size: 8,
      font: regular,
      color: rgb(0.84, 0.89, 0.94),
    },
  );
  y -= 78;

  // Demographics
  if (input.includeDemographics) {
    drawSectionHeading('Patient Details');
    const row = [
      input.dateOfBirth ? `DOB: ${input.dateOfBirth}${input.age !== undefined ? ` (Age ${input.age})` : ''}` : null,
      input.bloodGroup ? `Blood Group: ${input.bloodGroup === 'unknown' ? 'Not specified' : input.bloodGroup}` : null,
      input.gender ? `Gender: ${input.gender.replace(/_/g, ' ')}` : null,
      input.phone ? `Phone: ${input.phone}` : null,
    ]
      .filter(Boolean)
      .join('   |   ');
    drawParagraph(row || 'No demographic details provided.', { size: 9.5, gap: 4 });
  }

  // Allergies
  if (input.includeAllergies) {
    drawSectionHeading('Allergies');
    if (input.allergies.length === 0) {
      drawParagraph('No allergies entered by the patient.', { color: SLATE });
    } else {
      for (const a of input.allergies) {
        drawParagraph(
          `- ${a.name} (${a.allergyType}) | Severity: ${a.severity.toUpperCase()} | Reaction: ${a.reaction}`,
          { size: 9.2, indent: 4 },
        );
      }
    }
  }

  // Conditions & Surgeries
  if (input.includeConditions) {
    drawSectionHeading('Existing Medical Conditions');
    drawParagraph(input.existingConditions || 'None entered.', { color: input.existingConditions ? NAVY : SLATE });
  }
  if (input.includeSurgeries) {
    drawSectionHeading('Previous Surgeries');
    drawParagraph(input.previousSurgeries || 'None entered.', { color: input.previousSurgeries ? NAVY : SLATE });
  }

  // Active Medicines
  if (input.includeMedicines) {
    drawSectionHeading('Current Active Medicines');
    if (input.medicines.length === 0) {
      drawParagraph('No active medicines entered.', { color: SLATE });
    } else {
      for (const m of input.medicines) {
        const line = `- ${m.name} - ${m.dosage} (Times: ${m.times.join(', ')})${m.instructions ? ` | ${m.instructions}` : ''}`;
        drawParagraph(line, { size: 9.2, indent: 4 });
      }
    }
  }

  // Selected Appointments
  if (input.selectedAppointments.length > 0) {
    drawSectionHeading(`Selected Appointments (${input.selectedAppointments.length})`);
    for (const appt of input.selectedAppointments) {
      ensureSpace(46);
      const header = `${appt.hospitalName}${appt.doctorName ? ` - Dr. ${appt.doctorName}` : ''}${appt.department ? ` (${appt.department})` : ''}`;
      drawParagraph(header, { size: 9.6, font: bold, gap: 1 });
      drawParagraph(`${appt.whenLabel}  |  Status: ${appt.status.toUpperCase()}  |  Reason: ${appt.reason}`, {
        size: 8.8,
        color: SLATE,
        indent: 6,
        gap: appt.experienceNotes ? 1 : 4,
      });
      if (appt.experienceNotes) {
        drawParagraph(`Shared experience note: ${appt.experienceNotes}`, {
          size: 8.6,
          color: NAVY,
          indent: 10,
          gap: 5,
        });
      }
    }
  }

  // Selected Medical Reports (properly formatted across pages)
  if (input.selectedReports.length > 0) {
    drawSectionHeading(`Referenced Medical Reports (${input.selectedReports.length})`);
    drawParagraph(
      'File contents remain private inside MediNexora and are never published to public URLs. Use a private temporary sharing link if the doctor needs file downloads.',
      { size: 8, color: SLATE, gap: 4 },
    );
    for (const rep of input.selectedReports) {
      ensureSpace(36);
      page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 22, color: MUTED_BG, borderColor: BORDER, borderWidth: 0.5 });
      const titleLines = wrapText(`${rep.displayName}  [${rep.folderName}]`, bold, 8.8, CONTENT_W - 14);
      page.drawText(titleLines[0] ?? 'Report', { x: MARGIN + 7, y: y - 8, size: 8.8, font: bold, color: NAVY });
      y -= 26;
      drawParagraph(`Uploaded: ${rep.uploadedLabel}  |  Type: ${rep.mimeType}${rep.notes ? `  |  Note: ${rep.notes}` : ''}`, {
        size: 8,
        color: SLATE,
        indent: 8,
        gap: 4,
      });
    }
  }

  // Doctor Questions
  if (input.doctorQuestions && input.doctorQuestions.trim().length > 0) {
    drawSectionHeading('Questions for the Doctor');
    const qLines = input.doctorQuestions
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const ql of qLines) {
      drawParagraph(`- ${ql}`, { size: 9.2, indent: 4, gap: 2 });
    }
  }

  // Emergency Contacts
  if (input.includeEmergencyContact) {
    drawSectionHeading('Emergency Contact');
    if (input.emergencyContacts.length === 0) {
      drawParagraph('No emergency contact entered.', { color: SLATE });
    } else {
      for (const c of input.emergencyContacts) {
        drawParagraph(`- ${c.fullName} (${c.relationship}) - ${c.phone}`, { size: 9.2, indent: 4 });
      }
    }
  }

  // Important Patient-Entered Notice
  ensureSpace(54);
  y -= 8;
  page.drawRectangle({ x: MARGIN, y: y - 40, width: CONTENT_W, height: 42, color: AMBER_BG, borderColor: rgb(0.92, 0.78, 0.45), borderWidth: 0.75 });
  const noticeText =
    'Important notice: This summary contains patient-entered (or guardian-entered) information organized in MediNexora. It has not been independently verified by a clinic or hospital and should be confirmed by a qualified healthcare professional before making clinical decisions.';
  const noticeLines = wrapText(noticeText, regular, 7.6, CONTENT_W - 16);
  let ny = y - 12;
  for (const line of noticeLines.slice(0, 3)) {
    page.drawText(line, { x: MARGIN + 8, y: ny, size: 7.6, font: regular, color: AMBER_TEXT });
    ny -= 10;
  }

  // Page numbers footer
  pages.forEach((p, idx) => {
    p.drawText(
      `MediNexora Patient Summary  |  ${sanitizePdfText(input.patientId)}  |  Page ${idx + 1} of ${pages.length}`,
      {
        x: MARGIN,
        y: 22,
        size: 7.5,
        font: regular,
        color: SLATE,
      },
    );
  });

  return pdf.save();
}
