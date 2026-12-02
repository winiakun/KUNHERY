import * as XLSX from 'xlsx';
import type { SchoolClass, Student } from '../types';

export const STUDENT_IMPORT_HEADERS = [
  'NIS',
  'Nama Lengkap Siswa',
  'Kelas',
  'L/P',
  'Password',
  'Status'
] as const;

export const MAX_IMPORT_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export interface ParsedStudentImportRow {
  rowNumber: number;
  nis: string;
  name: string;
  rawClassName: string;
  matchedClassId: string;
  matchedClassName: string;
  rawGender: string;
  gender: 'L' | 'P' | null;
  password: string;
  rawStatus: string;
  isActive: boolean | null;
  isValid: boolean;
  errors: string[];
}

export interface ParseStudentImportResult {
  success: boolean;
  fileError?: string;
  rows: ParsedStudentImportRow[];
  totalRows: number;
  validCount: number;
  invalidCount: number;
}

export interface StudentImportErrorItem {
  row: number;
  nis?: string;
  name?: string;
  reason: string;
}

export interface StudentImportSummary {
  totalInFile: number;
  successCount: number;
  errorCount: number;
  errors: StudentImportErrorItem[];
}

export function normalizeClassLookupKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[-\s_]+/g, '');
}

export function resolveClassMatch(
  rawClassName: string,
  classes: SchoolClass[]
): SchoolClass | null {
  const clean = String(rawClassName || '').trim();
  if (!clean || !Array.isArray(classes) || classes.length === 0) return null;

  // 1. Exact trimmed case-insensitive match
  const exact = classes.find(
    c => String(c.name || '').trim().toLowerCase() === clean.toLowerCase()
  );
  if (exact) return exact;

  // 2. Normalized match (handles e.g. "KELAS 6A" <-> "Kelas 6-A") if unambiguous
  const targetKey = normalizeClassLookupKey(clean);
  if (!targetKey) return null;

  const normalizedMatches = classes.filter(
    c => normalizeClassLookupKey(c.name) === targetKey
  );
  if (normalizedMatches.length === 1) {
    return normalizedMatches[0];
  }

  return null;
}

export function normalizeImportGender(raw: string): 'L' | 'P' | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'laki-laki') return 'L';
  if (clean === 'perempuan') return 'P';
  return null;
}

export function normalizeImportStatus(raw: string): boolean | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'aktif') return true;
  if (clean === 'nonaktif') return false;
  return null;
}

/**
 * Generates and downloads a real Excel (.xlsx) template for student import.
 * NIS cells are explicitly formatted as Text (@) so leading zeros are preserved.
 */
export function downloadStudentImportTemplate(classes: SchoolClass[] = []): void {
  const has6A = classes.find(
    c => normalizeClassLookupKey(c.name) === 'kelas6a'
  );
  const sampleClass1 = has6A
    ? 'KELAS 6A'
    : classes[0]?.name || 'KELAS 6A';
  const sampleClass2 =
    classes.find(c => c.name !== (has6A?.name || classes[0]?.name))?.name ||
    sampleClass1;

  const sheetData: string[][] = [
    [...STUDENT_IMPORT_HEADERS],
    ['016A', 'ABIDZAR ALQHIFARI', sampleClass1, 'Laki-laki', '123456', 'Aktif'],
    ['017B', 'AISYAH NUR RAHMA', sampleClass2, 'Perempuan', 'TR2026', 'Aktif']
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);

  // Force NIS column (column A) cells to Text (@) so Excel preserves leading zeros
  for (let rowIdx = 0; rowIdx < 200; rowIdx++) {
    const addr = XLSX.utils.encode_cell({ r: rowIdx, c: 0 });
    const existingCell = worksheet[addr];
    if (existingCell) {
      existingCell.t = 's';
      existingCell.v = String(existingCell.v ?? '');
      existingCell.z = '@';
    } else if (rowIdx > 0) {
      // Pre-format empty template rows in column A as text
      worksheet[addr] = { t: 's', v: '', z: '@' } as XLSX.CellObject;
    }
  }

  // Ensure sheet range covers sample rows cleanly
  worksheet['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: sheetData.length - 1, c: STUDENT_IMPORT_HEADERS.length - 1 }
  });

  worksheet['!cols'] = [
    { wch: 16 }, // NIS
    { wch: 30 }, // Nama Lengkap Siswa
    { wch: 18 }, // Kelas
    { wch: 16 }, // L/P
    { wch: 16 }, // Password
    { wch: 14 }  // Status
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Data Siswa');
  XLSX.writeFile(workbook, 'template_import_data_siswa_sdn_tanjungrejo2.xlsx');
}

function detectCsvDelimiter(headerLine: string): ',' | ';' {
  let commaCount = 0;
  let semicolonCount = 0;
  let inQuotes = false;

  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commaCount++;
      else if (ch === ';') semicolonCount++;
    }
  }

  return semicolonCount > commaCount ? ';' : ',';
}

function parseCsvTextToMatrix(csvText: string): string[][] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/);
  const firstNonEmpty = lines.find(l => l.trim().length > 0) || '';
  const delimiter = detectCsvDelimiter(firstNonEmpty);

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        if (cleanText[i + 1] === '\n') i++;
        row.push(field.trim());
        matrix.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field.trim());
        matrix.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    matrix.push(row);
  }

  return matrix;
}

function readCellAsPreservedString(cell?: XLSX.CellObject): string {
  if (!cell) return '';
  if (cell.t === 's') {
    return String(cell.v ?? '').trim();
  }
  if (cell.t === 'n') {
    if (typeof cell.w === 'string' && cell.w.trim() !== '' && !/[eE]/.test(cell.w)) {
      return cell.w.trim();
    }
    return String(cell.v ?? '').trim();
  }
  if (cell.t === 'b') {
    return cell.v ? 'TRUE' : 'FALSE';
  }
  if (typeof cell.w === 'string') {
    return cell.w.trim();
  }
  return String(cell.v ?? '').trim();
}

function parseXlsxBufferToMatrix(buffer: ArrayBuffer): string[][] {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellText: true,
    cellNF: true,
    raw: false
  });

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet || !sheet['!ref']) return [];

  const range = XLSX.utils.decode_range(sheet['!ref']);
  const maxCols = Math.max(range.e.c + 1, STUDENT_IMPORT_HEADERS.length);
  const matrix: string[][] = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const rowValues: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      rowValues.push(readCellAsPreservedString(sheet[addr]));
    }
    matrix.push(rowValues);
  }

  return matrix;
}

function normalizeHeaderName(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function validateHeaderRow(headerRow: string[]): string | null {
  if (!headerRow || headerRow.length < STUDENT_IMPORT_HEADERS.length) {
    return 'Format kolom header tidak sesuai template. Kolom wajib berurutan: NIS, Nama Lengkap Siswa, Kelas, L/P, Password, Status.';
  }

  const expected = ['nis', 'nama lengkap siswa', 'kelas', 'l/p', 'password', 'status'];
  for (let i = 0; i < expected.length; i++) {
    const actual = normalizeHeaderName(headerRow[i] || '');
    if (actual !== expected[i]) {
      return `Kolom ke-${i + 1} harus bernama "${STUDENT_IMPORT_HEADERS[i]}" (ditemukan: "${headerRow[i] || '(kosong)'}"). Gunakan tombol DOWNLOAD TEMPLATE EXCEL untuk format yang benar.`;
    }
  }

  return null;
}

export async function parseAndValidateStudentFile(
  file: File,
  classes: SchoolClass[],
  existingStudents: Student[]
): Promise<ParseStudentImportResult> {
  const fileNameLower = (file.name || '').trim().toLowerCase();
  const isXlsx = fileNameLower.endsWith('.xlsx');
  const isCsv = fileNameLower.endsWith('.csv');

  if (!isXlsx && !isCsv) {
    return {
      success: false,
      fileError: 'Format file tidak didukung. Gunakan file Excel (.xlsx) atau CSV (.csv).',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  if (file.size === 0) {
    return {
      success: false,
      fileError: 'File kosong. Silakan pilih file yang berisi data siswa.',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  if (file.size > MAX_IMPORT_FILE_SIZE_BYTES) {
    return {
      success: false,
      fileError: 'Ukuran file melebihi batas maksimal 10 MB.',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  let matrix: string[][] = [];
  try {
    const buffer = await file.arrayBuffer();
    if (isCsv) {
      const decoder = new TextDecoder('utf-8');
      matrix = parseCsvTextToMatrix(decoder.decode(buffer));
    } else {
      matrix = parseXlsxBufferToMatrix(buffer);
    }
  } catch {
    return {
      success: false,
      fileError: 'File tidak dapat dibaca atau rusak. Pastikan file .xlsx / .csv valid.',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  if (matrix.length === 0) {
    return {
      success: false,
      fileError: 'File tidak memiliki isi data.',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  const headerError = validateHeaderRow(matrix[0]);
  if (headerError) {
    return {
      success: false,
      fileError: headerError,
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  const existingNisSet = new Set<string>(
    existingStudents
      .map(s => String(s.nis || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const seenNisInFile = new Map<string, number>();

  const rows: ParsedStudentImportRow[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const rawRow = matrix[i] || [];
    const excelRowNumber = i + 1;

    const nis = String(rawRow[0] ?? '').trim();
    const name = String(rawRow[1] ?? '').trim();
    const rawClassName = String(rawRow[2] ?? '').trim();
    const rawGender = String(rawRow[3] ?? '').trim();
    const password = String(rawRow[4] ?? '').trim();
    const rawStatus = String(rawRow[5] ?? '').trim();

    // Skip trailing/completely empty lines
    if (!nis && !name && !rawClassName && !rawGender && !password && !rawStatus) {
      continue;
    }

    const errors: string[] = [];

    // 1. NIS validation
    if (!nis) {
      errors.push('NIS tidak boleh kosong');
    } else {
      const nisLower = nis.toLowerCase();
      const firstSeenRow = seenNisInFile.get(nisLower);
      if (firstSeenRow !== undefined) {
        errors.push(`NIS "${nis}" duplikat di dalam file (sudah ada di baris ${firstSeenRow})`);
      } else {
        seenNisInFile.set(nisLower, excelRowNumber);
      }

      if (existingNisSet.has(nisLower)) {
        errors.push(`NIS "${nis}" sudah terdaftar di database`);
      }
    }

    // 2. Nama validation
    if (!name) {
      errors.push('Nama Lengkap Siswa tidak boleh kosong');
    }

    // 3. Kelas validation
    const matchedClass = resolveClassMatch(rawClassName, classes);
    if (!rawClassName) {
      errors.push('Kelas tidak boleh kosong');
    } else if (!matchedClass) {
      errors.push(`Kelas "${rawClassName}" tidak ditemukan di Data Kelas`);
    }

    // 4. L/P validation (strictly Laki-laki / Perempuan)
    const gender = normalizeImportGender(rawGender);
    if (!rawGender) {
      errors.push('Kolom L/P tidak boleh kosong (isi "Laki-laki" atau "Perempuan")');
    } else if (!gender) {
      errors.push(`Kolom L/P "${rawGender}" tidak valid (harus "Laki-laki" atau "Perempuan")`);
    }

    // 5. Password validation
    if (!password) {
      errors.push('Password tidak boleh kosong');
    }

    // 6. Status validation (strictly Aktif / Nonaktif)
    const isActive = normalizeImportStatus(rawStatus);
    if (!rawStatus) {
      errors.push('Status tidak boleh kosong (isi "Aktif" atau "Nonaktif")');
    } else if (isActive === null) {
      errors.push(`Status "${rawStatus}" tidak valid (harus "Aktif" atau "Nonaktif")`);
    }

    rows.push({
      rowNumber: excelRowNumber,
      nis,
      name,
      rawClassName,
      matchedClassId: matchedClass?.id || '',
      matchedClassName: matchedClass?.name || '',
      rawGender,
      gender,
      password,
      rawStatus,
      isActive,
      isValid: errors.length === 0,
      errors
    });
  }

  if (rows.length === 0) {
    return {
      success: false,
      fileError: 'Tidak ditemukan baris data siswa mulai baris ke-2.',
      rows: [],
      totalRows: 0,
      validCount: 0,
      invalidCount: 0
    };
  }

  const validCount = rows.filter(r => r.isValid).length;
  const invalidCount = rows.length - validCount;

  return {
    success: true,
    rows,
    totalRows: rows.length,
    validCount,
    invalidCount
  };
}
