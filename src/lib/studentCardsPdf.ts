import { jsPDF } from 'jspdf';
import type { Student } from '../types';

export const SCHOOL_CARD_LOGO_URL = '/assets/aistudio/LOGO_SUSU_GEMOY.jpg_48e45721.jpeg';
export const STUDENT_CARDS_PDF_FILENAME = 'Kartu_Peserta_Ujian_SAS_SDN_Tanjungrejo_2.pdf';

export const CARDS_PER_PAGE = 8; // 2 columns x 4 rows on A4 Portrait

interface LoadedLogoAsset {
  dataUrl: string;
  width: number;
  height: number;
}

async function loadSchoolLogoForCards(): Promise<LoadedLogoAsset> {
  const response = await fetch(SCHOOL_CARD_LOGO_URL, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error('Gagal memuat logo resmi SD Negeri Tanjungrejo 2.');
  }

  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca gambar logo sekolah.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal memproses file logo sekolah.'));
    reader.readAsDataURL(blob);
  });

  const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || 1,
        height: img.naturalHeight || 1
      });
    };
    img.onerror = () => reject(new Error('Format gambar logo sekolah tidak valid.'));
    img.src = dataUrl;
  });

  return {
    dataUrl,
    width: dimensions.width,
    height: dimensions.height
  };
}

function getSafeStudentPasswordText(student: Student): { text: string; isRecoverable: boolean } {
  const raw = typeof student.displayPassword === 'string' ? student.displayPassword.trim() : '';
  if (raw && !/^[a-f0-9]{64}$/i.test(raw)) {
    return { text: raw, isRecoverable: true };
  }
  return { text: 'Belum diatur (reset di Data Siswa)', isRecoverable: false };
}

export interface GenerateStudentCardsPdfResult {
  filename: string;
  pageCount: number;
  cardCount: number;
}

export async function generateStudentCardsPdf(
  students: Student[]
): Promise<GenerateStudentCardsPdfResult> {
  if (!Array.isArray(students) || students.length === 0) {
    throw new Error('Tidak ada data siswa yang dipilih untuk dicetak.');
  }

  const logo = await loadSchoolLogoForCards();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // A4 Portrait: 210mm x 297mm
  // Grid: 2 columns x 4 rows = 8 cards per page
  const marginX = 10;
  const marginY = 11;
  const colGap = 8;
  const rowGap = 7;
  const cardW = 91; // 10 + 91 + 8 + 91 + 10 = 210mm
  const cardH = 63.5; // 11 + (63.5 * 4) + (7 * 3) + 11 = 297mm

  const navy: [number, number, number] = [30, 58, 138];
  const darkInk: [number, number, number] = [15, 23, 42];
  const slateBorder: [number, number, number] = [71, 85, 105];
  const cutGuideColor: [number, number, number] = [148, 163, 184];
  const labelMuted: [number, number, number] = [71, 85, 105];
  const softBoxBg: [number, number, number] = [248, 250, 252];
  const softBoxBorder: [number, number, number] = [203, 213, 225];
  const warnText: [number, number, number] = [180, 83, 9];

  // Precompute proportional logo dimensions for 13.5mm x 13.5mm box
  const maxLogoBox = 13.5;
  const aspect = logo.width / logo.height;
  let logoW = maxLogoBox;
  let logoH = maxLogoBox / aspect;
  if (logoH > maxLogoBox) {
    logoH = maxLogoBox;
    logoW = maxLogoBox * aspect;
  }

  const totalPages = Math.ceil(students.length / CARDS_PER_PAGE);

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) {
      doc.addPage('a4', 'portrait');
    }

    const pageStudents = students.slice(
      pageIdx * CARDS_PER_PAGE,
      (pageIdx + 1) * CARDS_PER_PAGE
    );

    pageStudents.forEach((student, slotIdx) => {
      const col = slotIdx % 2;
      const row = Math.floor(slotIdx / 2);

      const cardX = marginX + col * (cardW + colGap);
      const cardY = marginY + row * (cardH + rowGap);

      // 1. White ink-saving card background + crisp card border
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...slateBorder);
      doc.setLineWidth(0.4);
      doc.rect(cardX, cardY, cardW, cardH, 'FD');

      // Subtle outer dashed cut-line frame (1.4mm outside card edge) for easy cutting
      doc.setDrawColor(...cutGuideColor);
      doc.setLineWidth(0.2);
      if (typeof (doc as any).setLineDashPattern === 'function') {
        (doc as any).setLineDashPattern([1.5, 1.5], 0);
      }
      doc.rect(cardX - 1.4, cardY - 1.4, cardW + 2.8, cardH + 2.8, 'S');
      if (typeof (doc as any).setLineDashPattern === 'function') {
        (doc as any).setLineDashPattern([], 0);
      }

      // 2. Kop Kartu: Logo on left, official title on right
      const kopTopY = cardY + 3.5;
      const logoX = cardX + 4 + (maxLogoBox - logoW) / 2;
      const logoY = kopTopY + (maxLogoBox - logoH) / 2;
      doc.addImage(logo.dataUrl, 'JPEG', logoX, logoY, logoW, logoH, undefined, 'NONE');

      const textLeft = cardX + 4 + maxLogoBox + 2.5;
      const textCenterX = textLeft + (cardX + cardW - 3.5 - textLeft) / 2;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(...navy);
      doc.text('KARTU PESERTA UJIAN', textCenterX, kopTopY + 4.2, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...darkInk);
      doc.text('SUMATIF AKHIR SEMESTER (SAS)', textCenterX, kopTopY + 8.6, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.1);
      doc.setTextColor(...darkInk);
      doc.text('SD NEGERI TANJUNGREJO 2', textCenterX, kopTopY + 13.0, { align: 'center' });

      // Divider line under Kop Kartu
      const dividerY = cardY + 19.6;
      doc.setDrawColor(...navy);
      doc.setLineWidth(0.55);
      doc.line(cardX + 3.5, dividerY, cardX + cardW - 3.5, dividerY);
      doc.setLineWidth(0.2);
      doc.line(cardX + 3.5, dividerY + 0.9, cardX + cardW - 3.5, dividerY + 0.9);

      // 3. Student Identity Fields (inside card boundaries)
      const fieldX = cardX + 4.5;
      const fieldMaxW = cardW - 9;
      let cursorY = dividerY + 5.2;

      // NAMA SISWA:
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...labelMuted);
      doc.text('NAMA SISWA:', fieldX, cursorY);

      const cleanName = String(student.name || '-').trim() || '-';
      doc.setFont('helvetica', 'bold');
      let nameFontSize = 9.5;
      doc.setFontSize(nameFontSize);
      let wrappedName = doc.splitTextToSize(cleanName, fieldMaxW) as string[];
      if (wrappedName.length > 2) {
        nameFontSize = 8.4;
        doc.setFontSize(nameFontSize);
        wrappedName = (doc.splitTextToSize(cleanName, fieldMaxW) as string[]).slice(0, 2);
      }
      doc.setTextColor(...darkInk);
      doc.text(wrappedName, fieldX, cursorY + 4.1);

      cursorY += wrappedName.length > 1 ? 11.4 : 8.5;

      // NIS: (strictly preserves leading zeros)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...labelMuted);
      doc.text('NIS:', fieldX, cursorY);

      const exactNis = String(student.nis ?? '').trim() || '-';
      doc.setFont('courier', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...darkInk);
      doc.text(exactNis, fieldX, cursorY + 4.2);

      cursorY += 8.6;

      // PASSWORD:
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...labelMuted);
      doc.text('PASSWORD:', fieldX, cursorY);

      const pwInfo = getSafeStudentPasswordText(student);
      const pwBoxY = cursorY + 1.6;
      const pwBoxH = 6.6;
      doc.setFillColor(...softBoxBg);
      doc.setDrawColor(...softBoxBorder);
      doc.setLineWidth(0.25);
      doc.roundedRect(fieldX, pwBoxY, fieldMaxW, pwBoxH, 1.2, 1.2, 'FD');

      if (pwInfo.isRecoverable) {
        doc.setFont('courier', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(...darkInk);
        doc.text(pwInfo.text, fieldX + 2.5, pwBoxY + 4.5);
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.6);
        doc.setTextColor(...warnText);
        doc.text(pwInfo.text, fieldX + 2.5, pwBoxY + 4.4);
      }
    });
  }

  doc.save(STUDENT_CARDS_PDF_FILENAME);

  return {
    filename: STUDENT_CARDS_PDF_FILENAME,
    pageCount: totalPages,
    cardCount: students.length
  };
}
