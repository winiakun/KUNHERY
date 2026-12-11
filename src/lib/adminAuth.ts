import type { AdminTier, AdminUser } from '../types';
import type { AdminMenuTab } from '../components/admin/AdminSidebar';

export const ADMIN_SESSION_STORAGE_KEY = 'cbt_admin_session';
export const ADMIN_TOKEN_STORAGE_KEY = 'cbt_admin_token';

export const ALL_ADMIN_TABS: AdminMenuTab[] = [
  'dashboard',
  'students',
  'classes',
  'subjects',
  'question-bank',
  'exams',
  'monitoring',
  'grading',
  'reports',
  'secondary-admins',
  'settings',
  'about'
];

export const ADMIN_KEDUA_ALLOWED_TABS: AdminMenuTab[] = [
  'dashboard',
  'monitoring',
  'reports',
  'about'
];

export function resolveAdminTier(user?: { username?: unknown; adminRole?: unknown } | null): AdminTier {
  if (!user) return 'ADMIN_KEDUA';
  if (user.adminRole === 'ADMIN_KEDUA') return 'ADMIN_KEDUA';
  if (user.adminRole === 'ADMIN_UTAMA') return 'ADMIN_UTAMA';
  const uname = typeof user.username === 'string' ? user.username.toLowerCase() : '';
  return uname === 'admin2' ? 'ADMIN_KEDUA' : 'ADMIN_UTAMA';
}

export function isPrimaryAdmin(user?: AdminUser | null): boolean {
  return resolveAdminTier(user) === 'ADMIN_UTAMA';
}

export function canAccessAdminTab(user: AdminUser | null | undefined, tab: AdminMenuTab): boolean {
  if (!user) return false;
  if (isPrimaryAdmin(user)) return ALL_ADMIN_TABS.includes(tab);
  return ADMIN_KEDUA_ALLOWED_TABS.includes(tab);
}

export function isValidAdminTab(value: string | null | undefined): value is AdminMenuTab {
  if (!value) return false;
  return ALL_ADMIN_TABS.includes(value as AdminMenuTab);
}

/**
 * Parses an AdminMenuTab from the current URL (?tab=..., #..., or /admin/<tab>)
 */
export function parseAdminTabFromLocation(): AdminMenuTab | null {
  if (typeof window === 'undefined') return null;

  try {
    const params = new URLSearchParams(window.location.search);
    const queryTab = params.get('tab') || params.get('menu') || params.get('page');
    if (isValidAdminTab(queryTab)) {
      return queryTab;
    }

    const hash = window.location.hash.replace(/^#\/?/, '').replace(/^admin\//, '').trim();
    if (isValidAdminTab(hash)) {
      return hash;
    }

    const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
    if (path.startsWith('admin/')) {
      const segment = path.slice('admin/'.length).split('/')[0];
      if (isValidAdminTab(segment)) {
        return segment;
      }
    } else if (isValidAdminTab(path)) {
      return path;
    }
  } catch {
    // ignore malformed URL
  }

  return null;
}

/**
 * Tab-isolated session storage helpers so Admin Utama & Admin Kedua can operate
 * concurrently in different browser tabs without overwriting each other's session.
 */
export function getStoredAdminToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (
      sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ||
      localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

export function toSafeText(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fallback;
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toLocaleString('id-ID');
  }
  if (Array.isArray(value)) {
    const joined = value.map(item => toSafeText(item, '')).filter(Boolean).join(', ');
    return joined || fallback;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, any>;
    if (typeof rec.toDate === 'function') {
      try {
        const d = rec.toDate();
        if (d instanceof Date && !Number.isNaN(d.getTime())) {
          return d.toLocaleString('id-ID');
        }
      } catch {
        // ignore
      }
    }
    const sec = rec.seconds ?? rec._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000).toLocaleString('id-ID');
    }
    const extracted = extractErrorMessage(rec, '');
    if (extracted) return extracted;
    return fallback;
  }
  return fallback;
}

export function normalizeAdminUser(raw: any): AdminUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const username = toSafeText(raw.username, '').trim();
  const uid = toSafeText(raw.uid, username).trim();
  if (!username && !uid) return null;
  const cleanUsername = username || uid;
  const displayName = toSafeText(raw.displayName, 'Administrator CBT').trim() || 'Administrator CBT';
  const email = toSafeText(raw.email, `${cleanUsername}@sdntanjungrejo2.sch.id`).trim();
  return {
    uid: uid || cleanUsername,
    username: cleanUsername,
    displayName,
    email,
    role: 'ADMIN',
    adminRole: resolveAdminTier({ username: cleanUsername, adminRole: raw.adminRole }),
    isActive: raw.isActive !== false,
    isDefaultPassword: !!raw.isDefaultPassword,
    createdAt: toSafeText(raw.createdAt, new Date().toISOString()),
    ...(raw.updatedAt !== undefined ? { updatedAt: toSafeText(raw.updatedAt, '') } : {}),
    ...(raw.createdBy !== undefined ? { createdBy: toSafeText(raw.createdBy, '') } : {})
  };
}

export function normalizeStudentSession<T extends Record<string, any>>(raw: any): T | null {
  if (!raw || typeof raw !== 'object' || !raw.student || typeof raw.student !== 'object') {
    return null;
  }
  const nis = toSafeText(raw.student.nis, '').trim();
  if (!nis) return null;
  const student = {
    id: toSafeText(raw.student.id, ''),
    nis,
    name: toSafeText(raw.student.name ?? raw.student.nama, 'Siswa'),
    classId: toSafeText(raw.student.classId ?? raw.student.kelasId, ''),
    className: toSafeText(raw.student.className ?? raw.student.kelas, 'Kelas')
  };
  const exam = raw.exam && typeof raw.exam === 'object'
    ? {
        ...raw.exam,
        id: toSafeText(raw.exam.id, ''),
        title: toSafeText(raw.exam.title, 'Ujian CBT'),
        code: toSafeText(raw.exam.code, ''),
        subjectId: toSafeText(raw.exam.subjectId, ''),
        subjectName: toSafeText(raw.exam.subjectName, 'Mata Pelajaran'),
        description: toSafeText(raw.exam.description, ''),
        durationMinutes: Number(raw.exam.durationMinutes) || 60,
        questionCount: Number(raw.exam.questionCount) || 0,
        publishResults: raw.exam.publishResults !== false
      }
    : null;

  return {
    ...raw,
    student,
    exam,
    existingAttemptId: raw.existingAttemptId ? toSafeText(raw.existingAttemptId, '') || null : null
  } as T;
}

export function getStoredAdminSession(): AdminUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY) ||
      localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeAdminUser(parsed);
  } catch {
    return null;
  }
}

export function saveStoredAdminSession(user: AdminUser, token?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const safeUser = normalizeAdminUser(user) || user;
    const serialized = JSON.stringify(safeUser);
    sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, serialized);
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    }

    // Only update localStorage if empty or belonging to the same admin user,
    // preventing simultaneous tabs from clobbering another active admin's fallback.
    const existingLocalRaw = localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    let existingLocalUser: AdminUser | null = null;
    try {
      existingLocalUser = existingLocalRaw ? JSON.parse(existingLocalRaw) : null;
    } catch {
      existingLocalUser = null;
    }

    if (!existingLocalUser || existingLocalUser.username === user.username) {
      localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, serialized);
      if (token) {
        localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function clearStoredAdminSession(currentUsername?: string): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);

    const existingLocalRaw = localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!currentUsername) {
      localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
      localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    } else if (existingLocalRaw) {
      try {
        const parsed = JSON.parse(existingLocalRaw);
        if (!parsed?.username || parsed.username === currentUsername) {
          localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
          localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
        }
      } catch {
        localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // ignore
  }
}

export function getAdminAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getStoredAdminToken();
  const headers: Record<string, string> = { ...(extra || {}) };
  if (token) {
    headers['X-Admin-Token'] = token;
    if (!headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return headers;
}

export async function adminFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = getStoredAdminToken();
  const mergedHeaders = new Headers(init?.headers || {});
  if (!mergedHeaders.has('Accept')) {
    mergedHeaders.set('Accept', 'application/json');
  }
  if (token) {
    if (!mergedHeaders.has('X-Admin-Token')) {
      mergedHeaders.set('X-Admin-Token', token);
    }
    if (!mergedHeaders.has('Authorization')) {
      mergedHeaders.set('Authorization', `Bearer ${token}`);
    }
  }
  return fetch(input, {
    ...init,
    headers: mergedHeaders
  });
}

export function extractErrorMessage(
  input: unknown,
  fallback = 'Terjadi kesalahan pada sistem.'
): string {
  const visited = new Set<object>();

  const walk = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);

    if (typeof val === 'object') {
      if (visited.has(val)) return '';
      visited.add(val);

      if (val instanceof Error) {
        const msg = walk(val.message);
        if (msg) return msg;
      }

      const rec = val as Record<string, unknown>;

      // Nested error payload (e.g. Vercel / Firebase { error: { code, message } })
      if (rec.error !== undefined && rec.error !== val) {
        const nested = walk(rec.error);
        if (nested) return nested;
      }

      const msgCandidate =
        walk(rec.message) ||
        walk(rec.error_description) ||
        walk(rec.detail) ||
        walk(rec.reason) ||
        walk(rec.statusText);

      if (msgCandidate) {
        const codeStr = typeof rec.code === 'string' || typeof rec.code === 'number' ? String(rec.code).trim() : '';
        if (codeStr && !msgCandidate.includes(codeStr)) {
          return `${msgCandidate} (${codeStr})`;
        }
        return msgCandidate;
      }

      if (typeof rec.code === 'string' || typeof rec.code === 'number') {
        return `Kode kesalahan: ${String(rec.code)}`;
      }
    }

    return '';
  };

  const resolved = walk(input);
  return resolved || fallback;
}

export interface SafeJsonResult<T = any> {
  isJson: boolean;
  ok: boolean;
  status: number;
  data: T | null;
  isHtml: boolean;
  isSpaFallback: boolean;
  errorMessage?: string;
}

export async function parseSafeJsonResponse<T = any>(res: Response): Promise<SafeJsonResult<T>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      isJson: false,
      ok: false,
      status: res.status,
      data: null,
      isHtml: false,
      isSpaFallback: false,
      errorMessage: 'Gagal membaca respons dari server.'
    };
  }

  const trimmed = rawText.trim();
  const lowerPrefix = trimmed.slice(0, 200).toLowerCase();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    lowerPrefix.startsWith('<!doctype') ||
    lowerPrefix.startsWith('<html') ||
    lowerPrefix.startsWith('<');

  const isSpaFallback =
    looksLikeHtml &&
    res.status < 500 &&
    (rawText.includes('id="root"') ||
      rawText.includes("id='root'") ||
      rawText.includes('CBT SDN TANJUNGREJO 2'));

  if (
    looksLikeHtml ||
    (!contentType.includes('application/json') && !trimmed.startsWith('{') && !trimmed.startsWith('['))
  ) {
    return {
      isJson: false,
      ok: false,
      status: res.status,
      data: null,
      isHtml: looksLikeHtml,
      isSpaFallback,
      errorMessage: looksLikeHtml
        ? `Server mengembalikan halaman HTML (status ${res.status}), bukan respons JSON.`
        : `Server mengembalikan respons non-JSON (status ${res.status}).`
    };
  }

  if (!trimmed) {
    return {
      isJson: true,
      ok: res.ok,
      status: res.status,
      data: {} as T,
      isHtml: false,
      isSpaFallback: false
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    let normalizedErrorMsg: string | undefined;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, any>;
      if (rec.error !== undefined && rec.error !== null && typeof rec.error !== 'string') {
        rec.rawError = rec.error;
        rec.error = extractErrorMessage(rec.error, `Terjadi gangguan pada server (status ${res.status}).`);
      }
      if (!res.ok || rec.success === false) {
        normalizedErrorMsg = extractErrorMessage(rec, `Permintaan gagal (status ${res.status}).`);
      }
    }
    return {
      isJson: true,
      ok: res.ok,
      status: res.status,
      data: parsed,
      isHtml: false,
      isSpaFallback: false,
      ...(normalizedErrorMsg ? { errorMessage: normalizedErrorMsg } : {})
    };
  } catch {
    return {
      isJson: false,
      ok: false,
      status: res.status,
      data: null,
      isHtml: trimmed.startsWith('<'),
      isSpaFallback: false,
      errorMessage: 'Respons server tidak dapat dibaca sebagai JSON yang valid.'
    };
  }
}

function sha256FallbackHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ];
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
      const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
}

export async function hashPasswordClient(plainText: string): Promise<string> {
  const salted = plainText + 'sdn_tanjungrejo2_salt';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(salted);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback to pure JS SHA-256
  }
  return sha256FallbackHex(salted);
}
