import { jsPDF } from 'jspdf';
import { doc, getDoc, getDocs, collection, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { evaluateKkm, parseValidKkm } from './kkm';
import { extractErrorMessage, parseSafeJsonResponse, toSafeText } from './adminAuth';

export interface ExamResultPdfPayload {
  studentName: string;
  studentNis: string;
  className: string;
  subjectName: string;
  examTitle: string;
  startTime?: string | null;
  submittedAt?: string | null;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  totalScore: number;
  totalMaxWeight: number;
  finalGrade: number;
  kkm?: number | null;
  isPassed: boolean | null;
}

const SCHOOL_LOGO_URL = '/assets/aistudio/LOGO_SUSU_GEMOY.jpg_48e45721.jpeg';

interface LoadedLogoAsset {
  dataUrl: string;
  width: number;
  height: number;
}

async function loadOriginalSchoolLogo(): Promise<LoadedLogoAsset> {
  const response = await fetch(SCHOOL_LOGO_URL, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error('Gagal memuat logo resmi SDN Tanjungrejo 2.');
  }

  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file logo sekolah.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal memproses gambar logo sekolah.'));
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

function sanitizeFileSegment(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s_-]/g, ' ')
    .trim()
    .replace(/[\s_-]+/g, '_');
  return cleaned || fallback;
}

export function buildResultPdfFilename(studentName: string, subjectName: string): string {
  const safeStudent = sanitizeFileSegment(studentName, 'Siswa');
  const safeSubject = sanitizeFileSegment(subjectName, 'Mata_Pelajaran');
  return `Hasil_Ujian_${safeStudent}_${safeSubject}_2026.pdf`;
}

function formatExecutionDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatShortDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  const validDate = Number.isNaN(d.getTime()) ? new Date() : d;
  return validDate.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatTimeWib(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const timeStr = d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  return `${timeStr.replace(/\./g, ':')} WIB`;
}

function formatDuration(startIso?: string | null, endIso?: string | null): string {
  if (!startIso || !endIso) return '-';
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return '-';

  const totalSeconds = Math.floor((endMs - startMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} Jam`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes} Menit`);
  parts.push(`${seconds} Detik`);
  return parts.join(' ');
}

function formatNumberDisplay(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 10) / 10);
}

export async function generateExamResultPdf(payload: ExamResultPdfPayload): Promise<string> {
  const logo = await loadOriginalSchoolLogo();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2; // 174mm

  // Colors
  const navy: [number, number, number] = [30, 58, 138];
  const darkInk: [number, number, number] = [15, 23, 42];
  const mutedInk: [number, number, number] = [71, 85, 105];
  const borderSlate: [number, number, number] = [203, 213, 225];
  const headerBg: [number, number, number] = [238, 242, 247];
  const softRowBg: [number, number, number] = [248, 250, 252];
  const emerald: [number, number, number] = [5, 122, 85];
  const emeraldBg: [number, number, number] = [236, 253, 245];
  const crimson: [number, number, number] = [185, 28, 28];
  const crimsonBg: [number, number, number] = [254, 242, 242];

  // =========================================================================
  // 1. HEADER / KOP SEKOLAH
  // =========================================================================
  const maxLogoBox = 24;
  const aspect = logo.width / logo.height;
  let logoW = maxLogoBox;
  let logoH = maxLogoBox / aspect;
  if (logoH > maxLogoBox) {
    logoH = maxLogoBox;
    logoW = maxLogoBox * aspect;
  }
  const logoX = marginX;
  const logoY = 14 + (maxLogoBox - logoH) / 2;

  doc.addImage(logo.dataUrl, 'JPEG', logoX, logoY, logoW, logoH, undefined, 'NONE');

  const textAreaLeft = marginX + maxLogoBox + 5;
  const textAreaCenterX = textAreaLeft + (pageWidth - marginX - textAreaLeft) / 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...darkInk);
  doc.text('SDN TANJUNGREJO 2', textAreaCenterX, 20.5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text('LAPORAN HASIL UJIAN BERBASIS KOMPUTER (CBT)', textAreaCenterX, 27, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...mutedInk);
  doc.text('Tahun Pelaksanaan: 2026', textAreaCenterX, 33, { align: 'center' });

  // Double horizontal divider line
  const dividerY = 41.5;
  doc.setDrawColor(...navy);
  doc.setLineWidth(0.75);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);
  doc.setLineWidth(0.25);
  doc.line(marginX, dividerY + 1.2, pageWidth - marginX, dividerY + 1.2);

  let cursorY = 49.5;

  // Helper: Draw Section Title
  const drawSectionHeader = (title: string, y: number) => {
    doc.setFillColor(...headerBg);
    doc.rect(marginX, y, contentWidth, 7.5, 'F');
    doc.setFillColor(...navy);
    doc.rect(marginX, y, 2, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...navy);
    doc.text(title, marginX + 5, y + 5.1);
    return y + 9.5;
  };

  // =========================================================================
  // 2. BAGIAN IDENTITAS PESERTA UJIAN
  // =========================================================================
  cursorY = drawSectionHeader('IDENTITAS PESERTA UJIAN', cursorY);

  const executionDateIso = payload.submittedAt || payload.startTime;
  const identityRows: Array<[string, string]> = [
    ['Nama Lengkap Siswa', payload.studentName || '-'],
    ['NIS / Nomor Induk Siswa', payload.studentNis || '-'],
    ['Kelas', payload.className || '-'],
    ['Mata Pelajaran', payload.subjectName || '-'],
    ['Nama Ujian', payload.examTitle || '-'],
    ['Tanggal Pelaksanaan', formatExecutionDate(executionDateIso)],
    ['Waktu Mulai', formatTimeWib(payload.startTime)],
    ['Waktu Selesai', formatTimeWib(payload.submittedAt)],
    ['Durasi Pengerjaan', formatDuration(payload.startTime, payload.submittedAt)]
  ];

  const labelColWidth = 56;
  const colonColWidth = 5;
  const valueColWidth = contentWidth - labelColWidth - colonColWidth;
  const lineHeight = 4.6;

  doc.setDrawColor(...borderSlate);
  doc.setLineWidth(0.25);

  identityRows.forEach(([label, value], idx) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    const wrappedValue = doc.splitTextToSize(String(value || '-'), valueColWidth - 6);
    const rowHeight = Math.max(7.2, wrappedValue.length * lineHeight + 2.6);

    if (idx % 2 === 1) {
      doc.setFillColor(...softRowBg);
      doc.rect(marginX, cursorY, contentWidth, rowHeight, 'F');
    }

    doc.rect(marginX, cursorY, contentWidth, rowHeight, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...mutedInk);
    doc.text(label, marginX + 3.5, cursorY + 4.9);

    doc.setTextColor(...mutedInk);
    doc.text(':', marginX + labelColWidth, cursorY + 4.9);

    doc.setFont('helvetica', idx === 0 || idx === 3 || idx === 4 ? 'bold' : 'normal');
    doc.setTextColor(...darkInk);
    doc.text(wrappedValue, marginX + labelColWidth + colonColWidth, cursorY + 4.9);

    cursorY += rowHeight;
  });

  cursorY += 7.5;

  // =========================================================================
  // 3. BAGIAN HASIL PENILAIAN
  // =========================================================================
  cursorY = drawSectionHeader('HASIL PENILAIAN', cursorY);

  const kkmEval = evaluateKkm(payload.finalGrade, payload.kkm);
  const hasKkm = kkmEval.hasKkm;
  const resolvedIsPassed = hasKkm ? Boolean(kkmEval.isPassed) : false;

  const statsRows: Array<{ label: string; value: string; tone?: 'emerald' | 'crimson' | 'amber' | 'default' }> = [
    { label: 'Jumlah Seluruh Soal', value: `${payload.questionCount} Soal` },
    { label: 'Jumlah Jawaban Benar', value: `${payload.correctCount} Soal`, tone: 'emerald' },
    { label: 'Jumlah Jawaban Salah', value: `${payload.wrongCount} Soal`, tone: 'crimson' },
    { label: 'Jumlah Soal Tidak Dijawab', value: `${payload.unansweredCount} Soal` },
    {
      label: 'Nilai KKM',
      value: hasKkm ? formatNumberDisplay(kkmEval.kkm as number) : 'Belum Diatur'
    },
    {
      label: 'Status Kelulusan KKM',
      value: kkmEval.statusLabel,
      tone: !hasKkm ? 'amber' : resolvedIsPassed ? 'emerald' : 'crimson'
    }
  ];

  const leftPanelWidth = 108;
  const gapBetweenPanels = 6;
  const rightPanelX = marginX + leftPanelWidth + gapBetweenPanels;
  const rightPanelWidth = contentWidth - leftPanelWidth - gapBetweenPanels; // 60mm
  const statsRowHeight = 9.5;
  const totalStatsHeight = statsRows.length * statsRowHeight;

  let statsY = cursorY;
  statsRows.forEach((row, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(...softRowBg);
      doc.rect(marginX, statsY, leftPanelWidth, statsRowHeight, 'F');
    }
    doc.setDrawColor(...borderSlate);
    doc.setLineWidth(0.25);
    doc.rect(marginX, statsY, leftPanelWidth, statsRowHeight, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...mutedInk);
    doc.text(row.label, marginX + 3.5, statsY + 6.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    if (row.tone === 'emerald') {
      doc.setTextColor(...emerald);
    } else if (row.tone === 'crimson') {
      doc.setTextColor(...crimson);
    } else if (row.tone === 'amber') {
      doc.setTextColor(180, 83, 9);
    } else {
      doc.setTextColor(...darkInk);
    }
    doc.text(row.value, marginX + leftPanelWidth - 3.5, statsY + 6.2, { align: 'right' });

    statsY += statsRowHeight;
  });

  // Prominent Right Card: NILAI AKHIR SISWA
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...navy);
  doc.setLineWidth(0.45);
  doc.roundedRect(rightPanelX, cursorY, rightPanelWidth, totalStatsHeight, 2.5, 2.5, 'FD');

  // Top header inside score box
  doc.setFillColor(...navy);
  doc.roundedRect(rightPanelX, cursorY, rightPanelWidth, 10, 2.5, 2.5, 'F');
  doc.rect(rightPanelX, cursorY + 5, rightPanelWidth, 5, 'F'); // square bottom edge of header strip

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text('NILAI AKHIR SISWA', rightPanelX + rightPanelWidth / 2, cursorY + 6.4, { align: 'center' });

  const boxCenterX = rightPanelX + rightPanelWidth / 2;

  // Big prominent score matching exact screen display
  const formattedScore = formatNumberDisplay(payload.totalScore);
  const formattedMax = formatNumberDisplay(payload.totalMaxWeight);
  const formattedGrade = formatNumberDisplay(payload.finalGrade);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(...navy);
  doc.text(formattedGrade, boxCenterX, cursorY + 25.5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...darkInk);
  doc.text(`Skor: ${formattedScore} / ${formattedMax} Poin`, boxCenterX, cursorY + 32.5, {
    align: 'center'
  });

  // Status badge at bottom of right card
  const statusText = hasKkm
    ? (resolvedIsPassed ? 'LULUS KKM' : 'TIDAK LULUS KKM')
    : 'KKM BELUM DIATUR';
  const badgeW = rightPanelWidth - 10;
  const badgeH = 8.5;
  const badgeX = rightPanelX + 5;
  const badgeY = cursorY + totalStatsHeight - badgeH - 4.5;

  const badgeBg: [number, number, number] = !hasKkm
    ? [254, 243, 199]
    : resolvedIsPassed
      ? emeraldBg
      : crimsonBg;
  const badgeColor: [number, number, number] = !hasKkm
    ? [180, 83, 9]
    : resolvedIsPassed
      ? emerald
      : crimson;

  doc.setFillColor(...badgeBg);
  doc.setDrawColor(...badgeColor);
  doc.setLineWidth(0.3);
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...badgeColor);
  doc.text(statusText, boxCenterX, badgeY + 5.7, { align: 'center' });

  cursorY = statsY + 7.5;

  // =========================================================================
  // 4. CATATAN SISTEM & TANDA TANGAN
  // =========================================================================
  doc.setFillColor(...softRowBg);
  doc.setDrawColor(...borderSlate);
  doc.setLineWidth(0.25);

  const noteText =
    'Dokumen ini merupakan laporan hasil pelaksanaan ujian berbasis komputer (CBT) di SDN Tanjungrejo 2 yang dihasilkan secara otomatis oleh sistem.';
  const wrappedNote = doc.splitTextToSize(noteText, contentWidth - 8);
  const noteBoxHeight = wrappedNote.length * 4.5 + 5;

  doc.roundedRect(marginX, cursorY, contentWidth, noteBoxHeight, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.8);
  doc.setTextColor(...mutedInk);
  doc.text(wrappedNote, marginX + 4, cursorY + 5.2);

  cursorY += noteBoxHeight + 11;

  // Signature Two-Column Block
  const leftSigX = marginX + 36;
  const rightSigX = pageWidth - marginX - 36;
  const printDateStr = formatShortDate(payload.submittedAt);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...darkInk);

  doc.text('Mengetahui,', leftSigX, cursorY, { align: 'center' });
  doc.text(`Malang, ${printDateStr}`, rightSigX, cursorY, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.text('Guru / Pengawas Ujian', leftSigX, cursorY + 5.2, { align: 'center' });
  doc.text('Siswa', rightSigX, cursorY + 5.2, { align: 'center' });

  // Signature lines
  const signLineY = cursorY + 28;
  doc.setFont('helvetica', 'normal');
  doc.text('(________________________)', leftSigX, signLineY, { align: 'center' });
  doc.text('(________________________)', rightSigX, signLineY, { align: 'center' });

  const filename = buildResultPdfFilename(payload.studentName, payload.subjectName);
  doc.save(filename);
  return filename;
}

export interface VerifiedAttemptLookupParams {
  studentId: string;
  attemptId?: string | null;
  examId?: string | null;
  fallbackNames?: {
    studentName?: string;
    studentNis?: string;
    className?: string;
    subjectName?: string;
    examTitle?: string;
  };
}

export async function fetchVerifiedExamResultForPdf(
  params: VerifiedAttemptLookupParams
): Promise<ExamResultPdfPayload> {
  const activeStudentId = String(params.studentId || '').trim();
  const activeAttemptId = String(params.attemptId || '').trim();
  const activeExamId = String(params.examId || '').trim();

  if (!activeStudentId) {
    throw new Error('Sesi siswa tidak ditemukan. Silakan login kembali.');
  }

  if (!activeAttemptId && !activeExamId) {
    throw new Error('Referensi data ujian tidak ditemukan di database.');
  }

  // 1. Primary path: Authoritative backend endpoint
  try {
    const search = new URLSearchParams({ studentId: activeStudentId });
    if (activeAttemptId) search.set('attemptId', activeAttemptId);
    if (activeExamId) search.set('examId', activeExamId);

    const res = await fetch(`/api/student/attempt-result?${search.toString()}`, {
      headers: { Accept: 'application/json' }
    });
    const parsed = await parseSafeJsonResponse<any>(res);
    const data = parsed.data;
    if (parsed.isJson) {
      if (parsed.ok && data?.success && data?.result) {
        return data.result as ExamResultPdfPayload;
      }
      if ((res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) && data?.success === false) {
        throw new Error(parsed.errorMessage || extractErrorMessage(data?.error, 'Gagal memverifikasi data hasil ujian dari server.'));
      }
    }
  } catch (apiErr: any) {
    const apiErrMsg = extractErrorMessage(apiErr, '');
    if (apiErrMsg && !apiErrMsg.includes('Failed to fetch')) {
      throw new Error(apiErrMsg);
    }
  }

  // 2. Resilient direct Firestore verification (static production / offline-capable)
  let attemptData: any = null;
  if (activeAttemptId) {
    const attSnap = await getDoc(doc(db, 'attempts', activeAttemptId));
    if (attSnap.exists()) {
      attemptData = { id: attSnap.id, ...attSnap.data() };
    }
  }

  if (!attemptData && activeExamId) {
    const attSnap = await getDocs(
      query(
        collection(db, 'attempts'),
        where('studentId', '==', activeStudentId),
        where('examId', '==', activeExamId)
      )
    );
    const list: any[] = [];
    attSnap.forEach(d => list.push({ id: d.id, ...d.data() }));
    list.sort(
      (a, b) =>
        new Date(b.submittedAt || b.updatedAt || b.startTime || 0).getTime() -
        new Date(a.submittedAt || a.updatedAt || a.startTime || 0).getTime()
    );
    attemptData = list.find(a => a.status !== 'IN_PROGRESS') || list[0] || null;
  }

  if (!attemptData) {
    throw new Error('Data hasil ujian tidak ditemukan di database.');
  }

  // Strict ownership verification: student may ONLY download their own exam result
  if (attemptData.studentId !== activeStudentId) {
    throw new Error('Akses ditolak: Anda hanya diperbolehkan mengunduh hasil ujian milik sendiri.');
  }

  if (attemptData.status === 'IN_PROGRESS') {
    throw new Error('Ujian masih berlangsung. Laporan hasil hanya tersedia setelah ujian selesai.');
  }

  const essayDone =
    attemptData.essayGraded !== false && !(attemptData.hasEssay && attemptData.status === 'SUBMITTED');
  if (!essayDone) {
    throw new Error('Proses penilaian soal uraian belum selesai. PDF hasil ujian belum tersedia.');
  }

  let liveExam: any = null;
  if (attemptData.examId) {
    try {
      const exSnap = await getDoc(doc(db, 'exams', attemptData.examId));
      if (exSnap.exists()) liveExam = exSnap.data();
    } catch {
      // ignore
    }
  }

  const isPublished =
    (liveExam ? liveExam.publishResults !== false : true) && attemptData.publishResults !== false;
  if (!isPublished) {
    throw new Error('Hasil ujian ini diatur tidak dipublikasikan oleh sekolah.');
  }

  let liveStudent: any = null;
  try {
    const stSnap = await getDoc(doc(db, 'students', activeStudentId));
    if (stSnap.exists()) liveStudent = stSnap.data();
  } catch {
    // ignore
  }

  let resolvedSubjectName =
    liveExam?.subjectName ||
    attemptData.subjectName ||
    params.fallbackNames?.subjectName ||
    'Mata Pelajaran';
  if (liveExam?.subjectId) {
    try {
      const subSnap = await getDoc(doc(db, 'subjects', liveExam.subjectId));
      if (subSnap.exists() && subSnap.data()?.name) {
        resolvedSubjectName = subSnap.data().name;
      }
    } catch {
      // ignore
    }
  }

  const qCount = Number(attemptData.questionCount || attemptData.totalQuestions || liveExam?.questionCount || 0);
  const cCount = typeof attemptData.correctCount === 'number' ? attemptData.correctCount : 0;
  const uCount =
    typeof attemptData.unansweredCount === 'number'
      ? attemptData.unansweredCount
      : typeof attemptData.answeredCount === 'number'
        ? Math.max(0, qCount - attemptData.answeredCount)
        : 0;
  const wCount =
    typeof attemptData.wrongCount === 'number'
      ? attemptData.wrongCount
      : Math.max(0, qCount - cCount - uCount);

  const dbTotalScore =
    typeof attemptData.totalScore === 'number'
      ? attemptData.totalScore
      : typeof attemptData.objectiveScore === 'number'
        ? attemptData.objectiveScore
        : 0;
  const dbTotalMax =
    typeof attemptData.totalMaxWeight === 'number' && attemptData.totalMaxWeight > 0
      ? attemptData.totalMaxWeight
      : typeof liveExam?.totalWeight === 'number' && liveExam.totalWeight > 0
        ? liveExam.totalWeight
        : 100;
  const dbFinalGrade =
    typeof attemptData.finalGrade === 'number'
      ? attemptData.finalGrade
      : dbTotalMax > 0
        ? Math.round((dbTotalScore / dbTotalMax) * 100 * 10) / 10
        : 0;
  const dbKkm = parseValidKkm(liveExam?.kkm);
  const kkmEval = evaluateKkm(dbFinalGrade, dbKkm);

  return {
    studentName: toSafeText(
      liveStudent?.name || attemptData.studentName || params.fallbackNames?.studentName,
      'Siswa'
    ),
    studentNis: toSafeText(
      liveStudent?.nis || attemptData.studentNis || params.fallbackNames?.studentNis,
      '-'
    ),
    className: toSafeText(
      liveStudent?.className || attemptData.className || params.fallbackNames?.className,
      '-'
    ),
    subjectName: toSafeText(resolvedSubjectName, 'Mata Pelajaran'),
    examTitle: toSafeText(
      liveExam?.title || attemptData.examTitle || params.fallbackNames?.examTitle,
      'Ujian CBT'
    ),
    startTime: attemptData.startTime || null,
    submittedAt: attemptData.submittedAt || null,
    questionCount: qCount,
    correctCount: cCount,
    wrongCount: wCount,
    unansweredCount: uCount,
    totalScore: dbTotalScore,
    totalMaxWeight: dbTotalMax,
    finalGrade: dbFinalGrade,
    kkm: dbKkm,
    isPassed: kkmEval.isPassed
  };
}

export async function downloadVerifiedExamResultPdf(
  params: VerifiedAttemptLookupParams
): Promise<string> {
  const verifiedPayload = await fetchVerifiedExamResultForPdf(params);
  return generateExamResultPdf(verifiedPayload);
}
