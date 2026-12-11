/**
 * Trusted Backend API handlers for CBT SDN TANJUNGREJO 2
 * Mounted on /api/* in Vite dev/production server
 */
import 'dotenv/config';
import type { IncomingMessage, ServerResponse } from 'http';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteField,
  collection,
  query,
  where,
  addDoc,
  deleteDoc
} from 'firebase/firestore';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __apiFilename = fileURLToPath(import.meta.url);
const __apiDirname = path.dirname(__apiFilename);
const nodeRequire = createRequire(import.meta.url);
const isVercelEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
const BUNDLED_SERVER_DIR = fs.existsSync(path.resolve(process.cwd(), 'server'))
  ? path.resolve(process.cwd(), 'server')
  : __apiDirname;

function resolveBundledFilePath(relativeSegments: string[]): string {
  const candidates = [
    path.resolve(process.cwd(), ...relativeSegments),
    path.resolve(__apiDirname, '..', ...relativeSegments),
    path.resolve(__apiDirname, '..', '..', ...relativeSegments),
    path.resolve(__apiDirname, ...relativeSegments)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

function resolveStoreReadPath(fileName: string): string {
  if (isVercelEnv) {
    const tmpCandidate = path.join('/tmp', 'cbt-server', fileName);
    if (fs.existsSync(tmpCandidate)) {
      return tmpCandidate;
    }
  }
  return resolveBundledFilePath(['server', fileName]);
}

function resolveStoreWritePath(fileName: string): string {
  if (isVercelEnv) {
    return path.join('/tmp', 'cbt-server', fileName);
  }
  return path.resolve(process.cwd(), 'server', fileName);
}

function resolveWritableSubDir(subDir: string): string {
  if (isVercelEnv) {
    return path.join('/tmp', 'cbt-server', subDir);
  }
  return path.resolve(process.cwd(), 'server', subDir);
}

function loadFirebaseConfig(): Record<string, any> {
  try {
    const reqConfig = nodeRequire('../firebase-applet-config.json');
    if (reqConfig && typeof reqConfig === 'object' && reqConfig.projectId) {
      return reqConfig;
    }
  } catch {
    // fallback to fs resolution below
  }

  try {
    const firebaseConfigPath = resolveBundledFilePath(['firebase-applet-config.json']);
    if (fs.existsSync(firebaseConfigPath)) {
      return JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    }
  } catch (err) {
    console.warn('Unable to read firebase-applet-config.json from disk:', err);
  }

  return {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '',
    appId: process.env.FIREBASE_APP_ID || '',
    apiKey: process.env.FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID || ''
  };
}

// Load Firebase config safely across local Node, tsx, and Vercel serverless bundles
const firebaseConfig = loadFirebaseConfig();

// Initialize Firebase for server handlers
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const serverFirestoreDbId = (firebaseConfig as any).firestoreDatabaseId;
const db = serverFirestoreDbId ? getFirestore(app, serverFirestoreDbId) : getFirestore(app);

// Admin session tracking & HMAC-signed token support
interface AdminSessionPayload {
  uid: string;
  username: string;
  role: 'ADMIN';
  adminRole: 'ADMIN_UTAMA' | 'ADMIN_KEDUA';
  ver: number;
  expiresAt: number;
}

const activeSessions = new Map<string, AdminSessionPayload>();

// Helper to hash password
export function hashPassword(plainText: string): string {
  return crypto.createHash('sha256').update(plainText + 'sdn_tanjungrejo2_salt').digest('hex');
}

function getStudentPasswordEncryptionKey(): Buffer {
  const envKey = String(process.env.STUDENT_PASSWORD_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  const store = getAdminStore();
  let storedKey = String(store.__meta?.studentPasswordKey || '').trim();
  if (!storedKey) {
    storedKey = crypto.randomBytes(32).toString('hex');
    store.__meta = { ...(store.__meta || {}), studentPasswordKey: storedKey };
    saveAdminStore(store);
  }
  return crypto.createHash('sha256').update(storedKey).digest();
}

function getStudentPasswordDecryptionKeys(): Buffer[] {
  const keys: Buffer[] = [];
  const seen = new Set<string>();
  const addRaw = (raw: string) => {
    const clean = String(raw || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    keys.push(crypto.createHash('sha256').update(clean).digest());
  };

  const envKey = String(process.env.STUDENT_PASSWORD_ENCRYPTION_KEY || '').trim();
  if (envKey) addRaw(envKey);

  const store = getAdminStore();
  const storedKey = String(store.__meta?.studentPasswordKey || '').trim();
  if (storedKey) addRaw(storedKey);

  if (keys.length === 0) {
    keys.push(getStudentPasswordEncryptionKey());
  }
  return keys;
}

export function encryptStudentPassword(plainPassword: string): string {
  const key = getStudentPasswordEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainPassword, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptStudentPassword(payload: string): string | null {
  if (!payload || typeof payload !== 'string' || !payload.startsWith('v1:')) {
    return null;
  }
  const parts = payload.split(':');
  if (parts.length !== 4) return null;
  const [, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  for (const key of getStudentPasswordDecryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      // Try next key candidate
    }
  }
  return null;
}

function formatStudentForAdminResponse(record: any, includeDecryptedPassword: boolean) {
  let displayPassword: string | null = null;
  if (includeDecryptedPassword) {
    if (record.encryptedPassword) {
      displayPassword = decryptStudentPassword(String(record.encryptedPassword));
    } else if (typeof record.password === 'string' && record.password.trim()) {
      displayPassword = record.password.trim();
    }
  }
  return {
    id: String(record.id || ''),
    nis: String(record.nis ?? ''),
    name: String(record.name ?? record.nama ?? ''),
    classId: String(record.classId ?? record.kelasId ?? ''),
    className: String(record.className ?? record.kelas ?? ''),
    gender: String(record.gender ?? record.jenisKelamin ?? 'L').toUpperCase() === 'P' ? 'P' : 'L',
    role: 'STUDENT' as const,
    isActive: record.isActive !== false,
    createdAt: record.createdAt || '',
    updatedAt: record.updatedAt || undefined,
    ...(includeDecryptedPassword
      ? {
          displayPassword,
          needsPasswordReset: !displayPassword
        }
      : {})
  };
}

const ADMIN_STORE_FILE = resolveStoreWritePath('admin-store.json');

function getAdminStore(): Record<string, any> {
  try {
    const readPath = resolveStoreReadPath('admin-store.json');
    if (fs.existsSync(readPath)) {
      const content = fs.readFileSync(readPath, 'utf-8');
      if (content.trim()) {
        return JSON.parse(content);
      }
    }
  } catch (err) {
    console.error('Error reading admin store:', err);
  }
  const defaultStore: Record<string, any> = {
    admin: {
      uid: 'admin',
      username: 'admin',
      email: 'admin@sdntanjungrejo2.sch.id',
      displayName: 'Administrator CBT',
      passwordHash: hashPassword('12345678'),
      role: 'ADMIN',
      adminRole: 'ADMIN_UTAMA',
      isActive: true,
      isDefaultPassword: true,
      sessionVersion: 1,
      createdAt: new Date().toISOString()
    }
  };
  saveAdminStore(defaultStore);
  return defaultStore;
}

function saveAdminStore(data: Record<string, any>) {
  try {
    const dir = path.dirname(ADMIN_STORE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(ADMIN_STORE_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving admin store:', err);
  }
}

function resolveRecordAdminRole(record: any): 'ADMIN_UTAMA' | 'ADMIN_KEDUA' {
  if (!record) return 'ADMIN_KEDUA';
  if (record.adminRole === 'ADMIN_KEDUA') return 'ADMIN_KEDUA';
  if (record.adminRole === 'ADMIN_UTAMA') return 'ADMIN_UTAMA';
  return String(record.username || '').toLowerCase() === 'admin2' ? 'ADMIN_KEDUA' : 'ADMIN_UTAMA';
}

function getSessionSecret(store: Record<string, any>): string {
  if (store.__meta?.sessionSecret) {
    return String(store.__meta.sessionSecret);
  }
  const secret = crypto.randomBytes(32).toString('hex');
  store.__meta = { ...(store.__meta || {}), sessionSecret: secret };
  saveAdminStore(store);
  return secret;
}

function ensureInitialAdmins(): Record<string, any> {
  const store = getAdminStore();
  let changed = false;
  const nowIso = new Date().toISOString();

  if (!store.admin) {
    store.admin = {
      uid: 'admin',
      username: 'admin',
      email: 'admin@sdntanjungrejo2.sch.id',
      displayName: 'Administrator CBT',
      passwordHash: hashPassword('12345678'),
      role: 'ADMIN',
      adminRole: 'ADMIN_UTAMA',
      isActive: true,
      isDefaultPassword: true,
      sessionVersion: 1,
      createdAt: nowIso
    };
    changed = true;
  } else {
    if (store.admin.adminRole !== 'ADMIN_UTAMA') {
      store.admin.adminRole = 'ADMIN_UTAMA';
      changed = true;
    }
    if (store.admin.isActive !== true) {
      store.admin.isActive = true;
      changed = true;
    }
    if (!store.admin.sessionVersion) {
      store.admin.sessionVersion = 1;
      changed = true;
    }
  }

  // Normalize any existing non-admin2 records to ADMIN_UTAMA if missing adminRole
  for (const [key, val] of Object.entries(store)) {
    if (key === '__meta' || !val || typeof val !== 'object') continue;
    if (!val.adminRole) {
      val.adminRole = key === 'admin2' ? 'ADMIN_KEDUA' : 'ADMIN_UTAMA';
      changed = true;
    }
    if (typeof val.isActive !== 'boolean') {
      val.isActive = true;
      changed = true;
    }
    if (!val.sessionVersion) {
      val.sessionVersion = 1;
      changed = true;
    }
  }

  // Seed default Admin Kedua (admin2 / AdminKedua2026!) once if never seeded
  const alreadySeededAdmin2 = !!store.__meta?.admin2Seeded;
  const hasSecondaryAdmin = Object.entries(store).some(
    ([key, val]) => key !== '__meta' && val && typeof val === 'object' && resolveRecordAdminRole(val) === 'ADMIN_KEDUA'
  );

  if (!alreadySeededAdmin2 && !hasSecondaryAdmin) {
    store.admin2 = {
      uid: 'admin2',
      username: 'admin2',
      email: 'admin2@sdntanjungrejo2.sch.id',
      displayName: 'Admin Kedua CBT',
      passwordHash: hashPassword('AdminKedua2026!'),
      role: 'ADMIN',
      adminRole: 'ADMIN_KEDUA',
      isActive: true,
      isDefaultPassword: true,
      sessionVersion: 1,
      createdAt: nowIso
    };
    store.__meta = { ...(store.__meta || {}), admin2Seeded: true };
    changed = true;
  } else if (!alreadySeededAdmin2 && hasSecondaryAdmin) {
    store.__meta = { ...(store.__meta || {}), admin2Seeded: true };
    changed = true;
  }

  if (!store.__meta?.sessionSecret) {
    store.__meta = { ...(store.__meta || {}), sessionSecret: crypto.randomBytes(32).toString('hex') };
    changed = true;
  }

  if (changed) {
    saveAdminStore(store);
  }
  return store;
}

// Run initial admin bootstrap at module load so admin2 is immediately available
try {
  ensureInitialAdmins();
} catch {
  // ignore
}

function findAdminInStore(store: Record<string, any>, identifier: string): { key: string; record: any } | null {
  const clean = String(identifier || '').trim().toLowerCase();
  if (!clean || clean === '__meta') return null;

  if (store[clean] && typeof store[clean] === 'object') {
    return { key: clean, record: store[clean] };
  }

  for (const [key, val] of Object.entries(store)) {
    if (key === '__meta' || !val || typeof val !== 'object') continue;
    if (
      String(val.username || '').trim().toLowerCase() === clean ||
      String(val.uid || '').trim().toLowerCase() === clean ||
      String(val.email || '').trim().toLowerCase() === clean
    ) {
      return { key, record: val };
    }
  }
  return null;
}

function issueAdminSessionToken(record: any): string {
  const store = ensureInitialAdmins();
  const secret = getSessionSecret(store);
  const payload: AdminSessionPayload = {
    uid: String(record.uid || record.username),
    username: String(record.username),
    role: 'ADMIN',
    adminRole: resolveRecordAdminRole(record),
    ver: Number(record.sessionVersion) || 1,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
  const token = `${encodedPayload}.${sig}`;
  activeSessions.set(token, payload);
  return token;
}

function revokeSessionsForAdmin(uidOrUsername: string) {
  const target = String(uidOrUsername || '').trim().toLowerCase();
  if (!target) return;
  for (const [tok, sess] of activeSessions.entries()) {
    if (sess.uid.toLowerCase() === target || sess.username.toLowerCase() === target) {
      activeSessions.delete(tok);
    }
  }
}

function extractAdminToken(req: IncomingMessage, rawUrl: string): string {
  const xAdminToken = req.headers['x-admin-token'];
  if (typeof xAdminToken === 'string' && xAdminToken.trim()) {
    return xAdminToken.trim();
  }
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  try {
    const urlObj = new URL(rawUrl, 'http://localhost');
    const qTok = urlObj.searchParams.get('token');
    if (qTok && qTok.trim()) return qTok.trim();
  } catch {
    // ignore
  }
  return '';
}

function verifyAdminToken(token: string):
  | { ok: true; session: AdminSessionPayload; key: string; record: any }
  | { ok: false; status: number; error: string } {
  if (!token) {
    return { ok: false, status: 401, error: 'Autentikasi admin diperlukan. Silakan login kembali.' };
  }

  const store = ensureInitialAdmins();
  let payload: AdminSessionPayload | undefined = activeSessions.get(token);

  if (!payload && token.includes('.')) {
    const parts = token.split('.');
    if (parts.length === 2) {
      const [encodedPayload, sig] = parts;
      const secret = getSessionSecret(store);
      const expectedSig = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
      if (sig.length === expectedSig.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
        try {
          payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as AdminSessionPayload;
        } catch {
          payload = undefined;
        }
      }
    }
  }

  if (!payload || !payload.uid || Date.now() > payload.expiresAt) {
    activeSessions.delete(token);
    return { ok: false, status: 401, error: 'Sesi admin tidak valid atau telah berakhir. Silakan login kembali.' };
  }

  const found = findAdminInStore(store, payload.uid) || findAdminInStore(store, payload.username);
  if (!found) {
    activeSessions.delete(token);
    return { ok: false, status: 401, error: 'Akun admin tidak ditemukan atau telah dihapus.' };
  }

  if (found.record.isActive === false) {
    activeSessions.delete(token);
    return { ok: false, status: 403, error: 'Akun Admin Kedua sedang dinonaktifkan oleh Admin Utama.' };
  }

  if ((Number(found.record.sessionVersion) || 1) !== payload.ver) {
    activeSessions.delete(token);
    return { ok: false, status: 401, error: 'Sesi admin telah diperbarui. Silakan login kembali.' };
  }

  const liveAdminRole = resolveRecordAdminRole(found.record);
  const liveSession: AdminSessionPayload = {
    ...payload,
    username: found.record.username,
    adminRole: liveAdminRole
  };
  activeSessions.set(token, liveSession);
  return { ok: true, session: liveSession, key: found.key, record: found.record };
}

function isRouteAllowedForSecondaryAdmin(url: string, method: string): boolean {
  if (method !== 'GET') return false;
  if (url === '/api/admin/monitoring') return true;
  if (url === '/api/admin/monitoring/logs') return true;
  if (url.startsWith('/api/admin/export-csv')) return true;
  return false;
}

function sanitizeSecondaryAdmin(key: string, record: any) {
  return {
    uid: String(record.uid || key),
    username: String(record.username || key),
    displayName: String(record.displayName || 'Admin Kedua CBT'),
    email: String(record.email || `${record.username || key}@sdntanjungrejo2.sch.id`),
    adminRole: 'ADMIN_KEDUA' as const,
    isActive: record.isActive !== false,
    isDefaultPassword: !!record.isDefaultPassword,
    createdAt: record.createdAt || '',
    updatedAt: record.updatedAt || ''
  };
}

async function syncAdminRecordToFirestore(record: any) {
  try {
    const safeDoc = {
      uid: String(record.uid || record.username),
      username: String(record.username),
      email: String(record.email || `${record.username}@sdntanjungrejo2.sch.id`),
      displayName: String(record.displayName || 'Administrator CBT'),
      passwordHash: String(record.passwordHash || ''),
      role: 'ADMIN',
      adminRole: resolveRecordAdminRole(record),
      isActive: record.isActive !== false,
      isDefaultPassword: !!record.isDefaultPassword,
      sessionVersion: Number(record.sessionVersion) || 1,
      createdAt: record.createdAt || new Date().toISOString(),
      updatedAt: record.updatedAt || new Date().toISOString()
    };
    await setDoc(doc(db, 'admins', safeDoc.uid), safeDoc, { merge: true });
  } catch (err) {
    console.warn('Firestore admin sync notice:', err);
  }
}

async function findAdminInFirestore(identifier: string): Promise<any | null> {
  const clean = String(identifier || '').trim();
  const cleanLower = clean.toLowerCase();
  if (!cleanLower || cleanLower === '__meta') return null;

  try {
    const directSnap = await getDoc(doc(db, 'admins', clean));
    if (directSnap.exists()) {
      return { uid: directSnap.id, ...directSnap.data() };
    }
    if (cleanLower !== clean) {
      const lowerSnap = await getDoc(doc(db, 'admins', cleanLower));
      if (lowerSnap.exists()) {
        return { uid: lowerSnap.id, ...lowerSnap.data() };
      }
    }

    const qByUsername = await getDocs(
      query(collection(db, 'admins'), where('username', '==', cleanLower))
    );
    if (!qByUsername.empty) {
      const d = qByUsername.docs[0];
      return { uid: d.id, ...d.data() };
    }

    const allSnap = await getDocs(collection(db, 'admins'));
    for (const d of allSnap.docs) {
      const data = d.data();
      if (
        d.id.toLowerCase() === cleanLower ||
        String(data.uid || '').trim().toLowerCase() === cleanLower ||
        String(data.username || '').trim().toLowerCase() === cleanLower ||
        String(data.email || '').trim().toLowerCase() === cleanLower
      ) {
        return { uid: d.id, ...data };
      }
    }
  } catch (err) {
    console.warn('Firestore admin lookup notice:', err);
  }
  return null;
}

async function isUsernameTakenInFirestore(username: string, excludeUid?: string): Promise<boolean> {
  const cleanLower = String(username || '').trim().toLowerCase();
  if (!cleanLower) return false;
  try {
    const allSnap = await getDocs(collection(db, 'admins'));
    for (const d of allSnap.docs) {
      const data = d.data();
      const docUid = String(data.uid || d.id);
      if (excludeUid && (docUid === excludeUid || d.id === excludeUid)) continue;
      const docUsername = String(data.username || '').trim().toLowerCase();
      if (docUsername === cleanLower || d.id.toLowerCase() === cleanLower) {
        return true;
      }
    }
  } catch (err) {
    console.warn('Firestore duplicate username check notice:', err);
  }
  return false;
}

async function syncSecondaryAdminsFromFirestore(store: Record<string, any>): Promise<Record<string, any>> {
  try {
    const allSnap = await getDocs(collection(db, 'admins'));
    let changed = false;
    for (const d of allSnap.docs) {
      const data = d.data();
      if (!data || typeof data !== 'object') continue;
      const tier = resolveRecordAdminRole({ ...data, username: data.username || d.id });
      if (tier !== 'ADMIN_KEDUA') continue;

      const uid = String(data.uid || d.id);
      const existing = findAdminInStore(store, uid) || (data.username ? findAdminInStore(store, data.username) : null);

      if (!existing) {
        store[uid] = {
          uid,
          username: String(data.username || uid).trim().toLowerCase(),
          email: String(data.email || `${data.username || uid}@sdntanjungrejo2.sch.id`),
          displayName: String(data.displayName || 'Admin Kedua CBT'),
          passwordHash: String(data.passwordHash || ''),
          role: 'ADMIN',
          adminRole: 'ADMIN_KEDUA',
          isActive: data.isActive !== false,
          isDefaultPassword: !!data.isDefaultPassword,
          sessionVersion: Number(data.sessionVersion) || 1,
          createdAt: data.createdAt || new Date().toISOString(),
          updatedAt: data.updatedAt || data.createdAt || new Date().toISOString()
        };
        changed = true;
      } else {
        const fsUpdated = new Date(data.updatedAt || 0).getTime();
        const localUpdated = new Date(existing.record.updatedAt || 0).getTime();
        if (fsUpdated > localUpdated) {
          store[existing.key] = {
            ...existing.record,
            username: String(data.username || existing.record.username).trim().toLowerCase(),
            email: String(data.email || existing.record.email),
            displayName: String(data.displayName || existing.record.displayName),
            passwordHash: String(data.passwordHash || existing.record.passwordHash || ''),
            adminRole: 'ADMIN_KEDUA',
            isActive: data.isActive !== false,
            isDefaultPassword: !!data.isDefaultPassword,
            sessionVersion: Number(data.sessionVersion) || Number(existing.record.sessionVersion) || 1,
            updatedAt: data.updatedAt
          };
          changed = true;
        }
      }
    }
    if (changed) {
      saveAdminStore(store);
    }
  } catch (err) {
    console.warn('Firestore secondary admin sync notice:', err);
  }
  return store;
}

const QUESTIONS_STORE_FILE = resolveStoreWritePath('questions-store.json');
const AUDIT_STORE_FILE = resolveStoreWritePath('audit-store.json');
const STUDENTS_STORE_FILE = resolveStoreWritePath('students-store.json');

function getStudentsStore(): any[] {
  try {
    const readPath = resolveStoreReadPath('students-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('Error reading students store:', err);
  }
  return [];
}

function saveStudentsStore(list: any[]) {
  try {
    const dir = path.dirname(STUDENTS_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STUDENTS_STORE_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving students store:', err);
  }
}

const ATTEMPTS_STORE_FILE = resolveStoreWritePath('attempts-store.json');

function getAttemptsStore(): any[] {
  try {
    const readPath = resolveStoreReadPath('attempts-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('Error reading attempts store:', err);
  }
  return [];
}

function saveAttemptsStore(list: any[]) {
  try {
    const dir = path.dirname(ATTEMPTS_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ATTEMPTS_STORE_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving attempts store:', err);
  }
}

const attemptLockMap = new Map<string, Promise<unknown>>();

function withAttemptLock<T>(attemptId: string, fn: () => Promise<T>): Promise<T> {
  const prev = attemptLockMap.get(attemptId) || Promise.resolve();
  const next = prev.then(fn, fn);
  attemptLockMap.set(
    attemptId,
    next.finally(() => {
      if (attemptLockMap.get(attemptId) === next) {
        attemptLockMap.delete(attemptId);
      }
    })
  );
  return next;
}

function mergeAnswerMaps(
  baseAnswers: Record<string, any> | undefined,
  incomingAnswers: Record<string, any> | undefined
): Record<string, any> {
  const merged: Record<string, any> = {};
  const apply = (src?: Record<string, any>) => {
    if (!src || typeof src !== 'object') return;
    for (const [qId, val] of Object.entries(src)) {
      if (!val || typeof val !== 'object') continue;
      const prev = merged[qId];
      if (!prev) {
        merged[qId] = { ...val, questionId: val.questionId || qId };
        continue;
      }
      const prevTs = new Date(prev.updatedAt || 0).getTime();
      const nextTs = new Date(val.updatedAt || 0).getTime();
      if (nextTs > prevTs || (nextTs === prevTs && String(val.answer || '').length > String(prev.answer || '').length)) {
        merged[qId] = { ...val, questionId: val.questionId || qId };
      }
    }
  };
  apply(baseAnswers);
  apply(incomingAnswers);
  return merged;
}

function upsertLocalAttempt(attemptObj: Record<string, any>) {
  if (!attemptObj?.id) return;
  const localAttempts = getAttemptsStore();
  const idx = localAttempts.findIndex((a: any) => a.id === attemptObj.id);
  if (idx >= 0) {
    localAttempts[idx] = { ...localAttempts[idx], ...attemptObj };
  } else {
    localAttempts.push(attemptObj);
  }
  saveAttemptsStore(localAttempts);
}

async function loadMergedAttempt(attemptId: string): Promise<any | null> {
  let fsAttempt: any = null;
  try {
    const snap = await getDoc(doc(db, 'attempts', attemptId));
    if (snap.exists()) {
      fsAttempt = { id: snap.id, ...snap.data() };
    }
  } catch {
    // fallback to local store
  }

  const localAttempt = getAttemptsStore().find((a: any) => a.id === attemptId) || null;
  if (!fsAttempt && !localAttempt) return null;
  if (!fsAttempt) return localAttempt;
  if (!localAttempt) return fsAttempt;

  const fsFinished = fsAttempt.status && fsAttempt.status !== 'IN_PROGRESS';
  const localFinished = localAttempt.status && localAttempt.status !== 'IN_PROGRESS';
  const fsTime = new Date(fsAttempt.updatedAt || fsAttempt.startTime || 0).getTime();
  const localTime = new Date(localAttempt.updatedAt || localAttempt.startTime || 0).getTime();

  const mergedAnswers = mergeAnswerMaps(localAttempt.answers, fsAttempt.answers);
  const base =
    fsFinished && !localFinished
      ? fsAttempt
      : localFinished && !fsFinished
        ? localAttempt
        : fsTime >= localTime
          ? fsAttempt
          : localAttempt;

  const answeredCount = Object.values(mergedAnswers).filter(
    (a: any) => a && typeof a.answer === 'string' && a.answer.trim().length > 0
  ).length;

  return {
    ...base,
    id: attemptId,
    answers: mergedAnswers,
    answeredCount
  };
}

function formatSubmittedAttemptPayload(attemptId: string, attempt: any, examKkm: number | null, isPublished: boolean) {
  const qCount = attempt.questionCount || attempt.totalQuestions || 0;
  const cCount = typeof attempt.correctCount === 'number' ? attempt.correctCount : 0;
  const uCount = typeof attempt.unansweredCount === 'number'
    ? attempt.unansweredCount
    : (typeof attempt.answeredCount === 'number' ? Math.max(0, qCount - attempt.answeredCount) : 0);
  const wCount = typeof attempt.wrongCount === 'number'
    ? attempt.wrongCount
    : Math.max(0, qCount - cCount - uCount);
  const objScore = typeof attempt.objectiveScore === 'number' ? attempt.objectiveScore : (attempt.totalScore || 0);
  const manScore = typeof attempt.manualScore === 'number' ? attempt.manualScore : 0;
  const totScore = typeof attempt.totalScore === 'number' ? attempt.totalScore : (objScore + manScore);
  const existingGrade = typeof attempt.finalGrade === 'number' ? attempt.finalGrade : 0;
  const kkmEval = evaluateKkmServer(
    attempt.essayGraded !== false && isPublished ? existingGrade : null,
    examKkm
  );

  return {
    success: true,
    attemptId,
    startTime: attempt.startTime || null,
    submittedAt: attempt.submittedAt || null,
    expiredReason: attempt.expiredReason || null,
    kkm: examKkm,
    isPassed: kkmEval.isPassed,
    kkmStatus: kkmEval.statusLabel,
    status: attempt.status || 'GRADED',
    essayGraded: attempt.essayGraded !== false,
    objectiveScore: objScore,
    manualScore: manScore,
    totalScore: totScore,
    totalMaxWeight: attempt.totalMaxWeight || 100,
    publishResults: isPublished,
    finalGrade: isPublished ? existingGrade : null,
    correctCount: cCount,
    wrongCount: wCount,
    unansweredCount: uCount,
    questionCount: qCount
  };
}

async function finalizeAttemptSubmission(attemptId: string, attempt: any, isAutoExpire = false) {
  let examData: any = {};
  try {
    const examSnap = await getDoc(doc(db, 'exams', attempt.examId));
    if (examSnap.exists()) examData = examSnap.data();
  } catch {
    // fallback
  }

  if (!examData.title) {
    const adminStore = getAdminStore();
    examData = (adminStore.exams || []).find((e: any) => e.id === attempt.examId) || {
      title: attempt.examTitle,
      publishResults: true,
      questionIds: Object.keys(attempt.answers || {})
    };
  }

  if (attempt.status !== 'IN_PROGRESS') {
    const isPublished =
      typeof attempt.publishResults === 'boolean' ? attempt.publishResults : examData.publishResults !== false;
    const examKkm = resolveValidKkm(examData.kkm);
    return {
      alreadySubmitted: true,
      ...formatSubmittedAttemptPayload(attemptId, attempt, examKkm, isPublished)
    };
  }

  const targetExamQuestionIds: string[] =
    examData.selectedQuestionIds || examData.questionIds || attempt.questionOrder || attempt.questionIds || [];
  const questionIds: string[] =
    targetExamQuestionIds.length > 0 ? targetExamQuestionIds : Object.keys(attempt.answers || {});

  let objectiveScore = 0;
  let totalMaxWeight = 0;
  let hasEssay = false;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;

  const studentAnswers = attempt.answers || {};
  const localQuestions = getQuestionsStore();

  for (const qId of questionIds) {
    let q: any = null;
    try {
      const qSnap = await getDoc(doc(db, 'questions', qId));
      if (qSnap.exists()) q = { id: qSnap.id, ...qSnap.data() };
    } catch {
      // ignore
    }
    if (!q) q = localQuestions.find(item => item.id === qId);
    if (!q) {
      const adminStore = getAdminStore();
      q = (adminStore.questions || []).find((item: any) => item.id === qId);
    }

    if (q) {
      const weight =
        typeof q.weight === 'number' && !isNaN(q.weight)
          ? q.weight
          : Number(q.weight) >= 0
            ? Number(q.weight)
            : 5;
      totalMaxWeight += weight;

      const rawStudentAns = studentAnswers[qId]?.answer;
      const studentAns = typeof rawStudentAns === 'string' ? rawStudentAns : '';
      const isRawEmpty = rawStudentAns === undefined || rawStudentAns === null || String(studentAns).trim() === '';

      let earned = 0;
      let isCorrect = false;
      let isUnanswered = false;

      if (q.type === 'MULTIPLE_CHOICE') {
        if (isRawEmpty) {
          isUnanswered = true;
        } else {
          const cleanCorrect = String(q.correctAnswer || '').trim().toUpperCase();
          const cleanStudent = String(studentAns).trim().toUpperCase();
          if (q.optionWeights && typeof q.optionWeights[cleanStudent] === 'number') {
            earned = q.optionWeights[cleanStudent];
            if (cleanStudent === cleanCorrect || earned >= weight * 0.99) isCorrect = true;
          } else if (cleanStudent === cleanCorrect) {
            earned = weight;
            isCorrect = true;
          }
        }
        objectiveScore += earned;
      } else if (q.type === 'TRUE_FALSE') {
        if (isRawEmpty) {
          isUnanswered = true;
        } else {
          const cleanCorrect = String(q.correctAnswer || '').trim().toUpperCase();
          const cleanStudent = String(studentAns).trim().toUpperCase();
          if (cleanStudent === cleanCorrect) {
            earned = weight;
            isCorrect = true;
          }
        }
        objectiveScore += earned;
      } else if (q.type === 'SHORT_ANSWER') {
        if (isRawEmpty) {
          isUnanswered = true;
        } else {
          const cleanStudent = String(studentAns).trim().toLowerCase();
          const cleanCorrect = String(q.correctAnswer || '').trim().toLowerCase();
          const acceptedList = (q.acceptedAnswers || []).map((a: string) => String(a).trim().toLowerCase());
          if (cleanStudent && (cleanStudent === cleanCorrect || acceptedList.includes(cleanStudent))) {
            earned = weight;
            isCorrect = true;
          }
        }
        objectiveScore += earned;
      } else if (q.type === 'COMPLEX_MULTIPLE_CHOICE') {
        let chosenList: string[] = [];
        if (!isRawEmpty) {
          try {
            const parsed = JSON.parse(studentAns);
            if (Array.isArray(parsed)) chosenList = parsed.map(x => String(x).trim().toUpperCase());
            else chosenList = studentAns.split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
          } catch {
            chosenList = studentAns.split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
          }
        }
        if (chosenList.length === 0) {
          isUnanswered = true;
        } else {
          const chosenSet = new Set(chosenList);
          const correctList: string[] = (q.correctAnswers || (q.correctAnswer ? [q.correctAnswer] : [])).map((x: string) =>
            String(x).trim().toUpperCase()
          );
          const correctSet = new Set(correctList);
          const pgkMethod = q.pgkMethod || 'ALL_OR_NOTHING';

          if (pgkMethod === 'ALL_OR_NOTHING') {
            const isAllCorrect =
              correctList.length > 0 &&
              correctList.every(k => chosenSet.has(k)) &&
              chosenList.every(k => correctSet.has(k));
            if (isAllCorrect) {
              earned = weight;
              isCorrect = true;
            }
          } else if (pgkMethod === 'PARTIAL_WITH_PENALTY') {
            const numCorrect = correctList.length;
            if (numCorrect > 0) {
              let correctChosenCount = 0;
              let wrongChosenCount = 0;
              chosenSet.forEach(k => {
                if (correctSet.has(k)) correctChosenCount++;
                else wrongChosenCount++;
              });
              const penalty = Math.max(0, Number(q.penaltyWrongChoice) || 0);
              const earnedRaw = (correctChosenCount / numCorrect) * weight;
              earned = Math.max(0, Math.min(weight, Math.round((earnedRaw - wrongChosenCount * penalty) * 100) / 100));
              if (earned > 0) isCorrect = true;
            }
          } else if (pgkMethod === 'POINTS_PER_OPTION') {
            const optionWeights: Record<string, number> = q.optionWeights || {};
            let sum = 0;
            chosenSet.forEach(k => {
              if (typeof optionWeights[k] === 'number') sum += optionWeights[k];
            });
            earned = Math.max(0, Math.min(weight, Math.round(sum * 100) / 100));
            if (earned > 0) isCorrect = true;
          }
        }
        objectiveScore += earned;
      } else if (q.type === 'MULTIPLE_TRUE_FALSE') {
        const statements = q.statements || [];
        let studentStatementMap: Record<string, string> = {};
        if (typeof rawStudentAns === 'object' && rawStudentAns !== null) {
          studentStatementMap = rawStudentAns as Record<string, string>;
        } else if (!isRawEmpty) {
          try {
            const parsed = JSON.parse(studentAns);
            if (typeof parsed === 'object' && parsed !== null) studentStatementMap = parsed;
          } catch {
            // ignore
          }
        }
        const answeredKeys = Object.keys(studentStatementMap).filter(k => !!studentStatementMap[k]);
        if (answeredKeys.length === 0) {
          isUnanswered = true;
        } else {
          let qEarned = 0;
          let allCorrect = statements.length > 0;
          for (const stmt of statements) {
            const correctVal = String(stmt.correctAnswer || 'TRUE').trim().toUpperCase();
            const studentVal = String(studentStatementMap[stmt.key] || '').trim().toUpperCase();
            const stmtScore = Number(stmt.score) || 0;
            if (studentVal && studentVal === correctVal) qEarned += stmtScore;
            else allCorrect = false;
          }
          earned = Math.min(weight, qEarned);
          if ((allCorrect && statements.length > 0) || earned > 0) isCorrect = true;
        }
        objectiveScore += earned;
      } else if (q.type === 'ESSAY') {
        hasEssay = true;
        if (isRawEmpty) isUnanswered = true;
      }

      if (isUnanswered) unansweredCount++;
      else if (isCorrect) correctCount++;
      else wrongCount++;
    }
  }

  const now = new Date();
  const finalStatus = hasEssay ? 'SUBMITTED' : 'GRADED';
  const essayGraded = !hasEssay;
  const finalGrade = totalMaxWeight > 0 ? Math.round((objectiveScore / totalMaxWeight) * 100 * 10) / 10 : 0;
  const isPublishResults = examData.publishResults !== false;

  const updatedAttemptData: Record<string, any> = {
    status: finalStatus,
    submittedAt: now.toISOString(),
    answers: studentAnswers,
    answeredCount: questionIds.length - unansweredCount,
    objectiveScore,
    manualScore: 0,
    totalScore: objectiveScore,
    totalMaxWeight,
    finalGrade,
    essayGraded,
    hasEssay,
    publishResults: isPublishResults,
    correctCount,
    wrongCount,
    unansweredCount,
    questionCount: questionIds.length,
    totalQuestions: questionIds.length,
    connectionStatus: 'FINISHED',
    lastActivityAt: now.toISOString(),
    lastActivityDescription: isAutoExpire
      ? 'Waktu ujian habis — jawaban dikumpulkan otomatis.'
      : 'Menyelesaikan dan mengumpulkan ujian.',
    updatedAt: now.toISOString()
  };
  if (isAutoExpire) {
    updatedAttemptData.expiredReason = 'WAKTU_HABIS';
  }

  try {
    await updateDoc(doc(db, 'attempts', attemptId), updatedAttemptData);
  } catch {
    try {
      await setDoc(doc(db, 'attempts', attemptId), { ...attempt, ...updatedAttemptData, id: attemptId }, { merge: true });
    } catch (fsErr) {
      console.warn('Firestore finalizeAttemptSubmission fallback warning:', fsErr);
    }
  }

  upsertLocalAttempt({ ...attempt, id: attemptId, ...updatedAttemptData });

  await processSingleMonitoringEvent({
    eventId: `submit_${attemptId}`,
    attemptId,
    studentId: attempt.studentId,
    studentNis: attempt.studentNis,
    studentName: attempt.studentName,
    classId: attempt.classId,
    className: attempt.className,
    examId: attempt.examId,
    examTitle: attempt.examTitle,
    subjectName: attempt.subjectName,
    activityType: 'EXAM_SUBMITTED',
    description: updatedAttemptData.lastActivityDescription,
    isViolation: false,
    connectionStatus: 'FINISHED',
    answeredCount: questionIds.length - unansweredCount,
    occurredAt: now.toISOString()
  });

  const resolvedKkm = resolveValidKkm(examData.kkm);
  return {
    alreadySubmitted: false,
    ...formatSubmittedAttemptPayload(attemptId, { ...attempt, ...updatedAttemptData }, resolvedKkm, isPublishResults)
  };
}

const MONITORING_STORE_FILE = resolveStoreWritePath('monitoring-store.json');

function getMonitoringStore(): any[] {
  try {
    const readPath = resolveStoreReadPath('monitoring-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('Error reading monitoring store:', err);
  }
  return [];
}

function saveMonitoringStore(list: any[]) {
  try {
    const dir = path.dirname(MONITORING_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(MONITORING_STORE_FILE, JSON.stringify(list.slice(-5000), null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving monitoring store:', err);
  }
}

function sanitizeDocId(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

async function processSingleMonitoringEvent(evt: any) {
  const attemptId = String(evt.attemptId || '').trim();
  const studentId = String(evt.studentId || '').trim();
  const examId = String(evt.examId || '').trim();
  const activityType = String(evt.activityType || '').trim();
  const description = String(evt.description || '').trim();
  const rawEventId = String(evt.eventId || `${attemptId}_${activityType}_${Date.now()}`).trim();
  const safeEventId = sanitizeDocId(rawEventId);
  const isViolation = !!evt.isViolation;
  const replaceExisting = !!evt.replaceExisting;
  const nowIso = new Date().toISOString();
  const occurredAt = evt.occurredAt ? String(evt.occurredAt) : nowIso;

  if (!attemptId || !activityType || !safeEventId) {
    return { skipped: true, reason: 'missing_fields' };
  }

  // 1. Check idempotency in Firestore & local store
  let existingLogData: any = null;
  try {
    const existingSnap = await getDoc(doc(db, 'monitoringLogs', safeEventId));
    if (existingSnap.exists()) {
      existingLogData = existingSnap.data();
    }
  } catch {
    // Fallback check local
  }

  const localLogs = getMonitoringStore();
  const localIdx = localLogs.findIndex((l: any) => l.id === safeEventId || l.eventId === safeEventId);
  if (!existingLogData && localIdx >= 0) {
    existingLogData = localLogs[localIdx];
  }

  // Load attempt
  let attemptData: any = null;
  try {
    const attSnap = await getDoc(doc(db, 'attempts', attemptId));
    if (attSnap.exists()) {
      attemptData = attSnap.data();
    }
  } catch {
    // ignore
  }
  const localAttempts = getAttemptsStore();
  const localAttIdx = localAttempts.findIndex((a: any) => a.id === attemptId);
  if (!attemptData && localAttIdx >= 0) {
    attemptData = localAttempts[localAttIdx];
  }

  if (existingLogData) {
    if (replaceExisting) {
      const updatedFields = {
        activityType,
        description: description || existingLogData.description,
        updatedAt: nowIso
      };
      try {
        await setDoc(doc(db, 'monitoringLogs', safeEventId), { ...existingLogData, ...updatedFields }, { merge: true });
      } catch {
        // ignore
      }
      if (localIdx >= 0) {
        localLogs[localIdx] = { ...localLogs[localIdx], ...updatedFields };
        saveMonitoringStore(localLogs);
      }
      // Update attempt's lastActivityDescription and connectionStatus without adding violation
      const attemptPatch: Record<string, any> = {
        lastActivityDescription: description || existingLogData.description,
        updatedAt: nowIso
      };
      if (evt.connectionStatus && attemptData?.status === 'IN_PROGRESS') {
        attemptPatch.connectionStatus = String(evt.connectionStatus);
        if (evt.connectionStatus === 'ONLINE') {
          attemptPatch.lastHeartbeatAt = nowIso;
        }
      }
      try {
        await updateDoc(doc(db, 'attempts', attemptId), attemptPatch);
      } catch {
        // ignore
      }
      if (localAttIdx >= 0) {
        localAttempts[localAttIdx] = { ...localAttempts[localAttIdx], ...attemptPatch };
        saveAttemptsStore(localAttempts);
      }
      return { success: true, replaced: true, violationCount: Number(attemptData?.violationCount) || existingLogData.violationCountAfter || 0 };
    }
    return { success: true, deduplicated: true, violationCount: Number(attemptData?.violationCount) || existingLogData.violationCountAfter || 0 };
  }

  const prevViolations = Number(attemptData?.violationCount) || 0;
  const violationIncrement = isViolation ? 1 : 0;
  const newViolationCount = prevViolations + violationIncrement;

  const logPayload = {
    id: safeEventId,
    eventId: safeEventId,
    attemptId,
    studentId: studentId || attemptData?.studentId || '',
    studentNis: String(evt.studentNis || attemptData?.studentNis || ''),
    studentName: String(evt.studentName || attemptData?.studentName || 'Siswa'),
    classId: String(evt.classId || attemptData?.classId || ''),
    className: String(evt.className || attemptData?.className || ''),
    examId: examId || attemptData?.examId || '',
    examTitle: String(evt.examTitle || attemptData?.examTitle || ''),
    subjectName: String(evt.subjectName || attemptData?.subjectName || ''),
    activityType,
    description: description || activityType,
    isViolation,
    violationIncrement,
    violationCountAfter: newViolationCount,
    questionNumber: typeof evt.questionNumber === 'number' ? evt.questionNumber : (attemptData?.currentQuestionNumber || 1),
    answeredCount: typeof evt.answeredCount === 'number' ? evt.answeredCount : (attemptData?.answeredCount || 0),
    occurredAt,
    createdAt: nowIso
  };

  try {
    await setDoc(doc(db, 'monitoringLogs', safeEventId), logPayload);
  } catch (err) {
    console.warn('Firestore monitoringLogs write notice:', err);
  }

  localLogs.push(logPayload);
  saveMonitoringStore(localLogs);

  // Determine connectionStatus update
  const isFinishedAttempt = attemptData && attemptData.status && attemptData.status !== 'IN_PROGRESS';
  let nextConnectionStatus = attemptData?.connectionStatus || 'ONLINE';
  if (isFinishedAttempt || activityType === 'EXAM_SUBMITTED') {
    nextConnectionStatus = 'FINISHED';
  } else if (evt.connectionStatus) {
    nextConnectionStatus = String(evt.connectionStatus);
  } else if (activityType === 'CONNECTION_LOST') {
    nextConnectionStatus = 'OFFLINE';
  } else if (activityType === 'CONNECTION_RESTORED' || activityType === 'TAB_RETURN' || activityType === 'EXAM_STARTED' || activityType === 'EXAM_RESUMED') {
    nextConnectionStatus = 'ONLINE';
  }

  const attemptUpdate: Record<string, any> = {
    violationCount: newViolationCount,
    connectionStatus: nextConnectionStatus,
    lastActivityAt: occurredAt,
    lastActivityDescription: logPayload.description,
    updatedAt: nowIso
  };
  if (nextConnectionStatus === 'ONLINE') {
    attemptUpdate.lastHeartbeatAt = nowIso;
  }
  if (typeof evt.questionNumber === 'number') {
    attemptUpdate.currentQuestionNumber = evt.questionNumber;
  }
  if (typeof evt.answeredCount === 'number') {
    attemptUpdate.answeredCount = evt.answeredCount;
  }

  try {
    await updateDoc(doc(db, 'attempts', attemptId), attemptUpdate);
  } catch {
    // ignore
  }

  if (localAttIdx >= 0) {
    localAttempts[localAttIdx] = { ...localAttempts[localAttIdx], ...attemptUpdate };
    saveAttemptsStore(localAttempts);
  }

  return { success: true, violationCount: newViolationCount, log: logPayload };
}

const SETTINGS_STORE_FILE = resolveStoreWritePath('settings-store.json');

const DEFAULT_SCHOOL_SETTINGS = {
  schoolName: 'SDN TANJUNGREJO 2',
  schoolNpsn: '20533816',
  schoolAddress: 'Jl. Mergan Lori No. 2, Tanjungrejo, Kec. Sukun, Kota Malang, Jawa Timur 65147',
  principalName: 'Drs. H. Bambang Sutrisno, M.Pd.',
  principalNip: '196805121992031004',
  academicYear: '2024/2025',
  updatedAt: new Date().toISOString()
};

function getSettingsStore(): Record<string, any> {
  try {
    const readPath = resolveStoreReadPath('settings-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return { ...DEFAULT_SCHOOL_SETTINGS, ...parsed };
      }
    }
  } catch (err) {
    console.error('Error reading settings store:', err);
  }
  return DEFAULT_SCHOOL_SETTINGS;
}

function saveSettingsStore(data: Record<string, any>) {
  try {
    const dir = path.dirname(SETTINGS_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SETTINGS_STORE_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving settings store:', err);
  }
}

function getQuestionsStore(): any[] {
  try {
    const readPath = resolveStoreReadPath('questions-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('Error reading questions store:', err);
  }

  const initialQuestions = [
    {
      id: 'q-mtk-1',
      subjectId: 'sub-mtk',
      subjectName: 'Matematika',
      gradeLevel: 6,
      type: 'MULTIPLE_CHOICE',
      questionText: 'Hasil dari 1.250 + 750 : 25 - 150 adalah ...',
      options: [
        { key: 'A', text: '1.130' },
        { key: 'B', text: '1.200' },
        { key: 'C', text: '1.230' },
        { key: 'D', text: '1.300' }
      ],
      weight: 15,
      correctAnswer: 'A',
      explanation: 'Operasi pembagian didahulukan: 750 : 25 = 30. Lalu 1.250 + 30 - 150 = 1.130.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-mtk-2',
      subjectId: 'sub-mtk',
      subjectName: 'Matematika',
      gradeLevel: 6,
      type: 'MULTIPLE_CHOICE',
      questionText: 'Sebuah lingkaran memiliki jari-jari 14 cm. Keliling lingkaran tersebut adalah ... (π = 22/7)',
      options: [
        { key: 'A', text: '44 cm' },
        { key: 'B', text: '88 cm' },
        { key: 'C', text: '154 cm' },
        { key: 'D', text: '616 cm' }
      ],
      weight: 15,
      correctAnswer: 'B',
      explanation: 'Keliling = 2 x π x r = 2 x 22/7 x 14 = 88 cm.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-mtk-3',
      subjectId: 'sub-mtk',
      subjectName: 'Matematika',
      gradeLevel: 6,
      type: 'TRUE_FALSE',
      questionText: 'Bilangan prima terkecil adalah 2 dan 2 adalah satu-satunya bilangan prima yang bernilai genap.',
      options: [
        { key: 'TRUE', text: 'Benar' },
        { key: 'FALSE', text: 'Salah' }
      ],
      weight: 10,
      correctAnswer: 'TRUE',
      explanation: 'Benar, 2 adalah bilangan prima pertama dan satu-satunya bilangan prima genap.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-mtk-4',
      subjectId: 'sub-mtk',
      subjectName: 'Matematika',
      gradeLevel: 6,
      type: 'ESSAY',
      questionText: 'Pak Rudi memiliki sebidang kebun berbentuk persegi panjang dengan panjang 25 meter dan lebar 12 meter. Di sekeliling kebun akan dipasang tiang pagar dengan jarak antar tiang 2 meter. Hitunglah berapa banyak tiang pagar yang dibutuhkan Pak Rudi! Tuliskan langkah perhitungannya secara lengkap!',
      weight: 20,
      correctAnswer: '37 tiang. Keliling = 2 x (25 + 12) = 74 meter. Tiang = 74 : 2 = 37 tiang.',
      explanation: 'Kunci perhitungan: Keliling = 2 x (p + l) = 74 m. Jumlah tiang = 74 m / 2 m = 37 tiang.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-ipas-1',
      subjectId: 'sub-ipas',
      subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
      gradeLevel: 6,
      type: 'MULTIPLE_CHOICE',
      questionText: 'Planet dalam tata surya yang dikenal dengan sebutan "Planet Merah" adalah ...',
      options: [
        { key: 'A', text: 'Merkurius' },
        { key: 'B', text: 'Venus' },
        { key: 'C', text: 'Mars' },
        { key: 'D', text: 'Jupiter' }
      ],
      weight: 15,
      correctAnswer: 'C',
      explanation: 'Planet Mars memiliki tanah yang banyak mengandung besi oksida yang membuatnya tampak kemerahan.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-ipas-2',
      subjectId: 'sub-ipas',
      subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
      gradeLevel: 6,
      type: 'TRUE_FALSE',
      questionText: 'Fotosintesis pada tumbuhan memerlukan gas karbon dioksida dan menghasilkan oksigen serta glukosa.',
      options: [
        { key: 'TRUE', text: 'Benar' },
        { key: 'FALSE', text: 'Salah' }
      ],
      weight: 10,
      correctAnswer: 'TRUE',
      explanation: 'Benar, fotosintesis membutuhkan CO2 + H2O dengan bantuan cahaya matahari dan klorofil.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-ipas-3',
      subjectId: 'sub-ipas',
      subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
      gradeLevel: 6,
      type: 'ESSAY',
      questionText: 'Jelaskan fungsi utama dari akar pada tumbuhan bagi kelangsungan hidupnya!',
      weight: 15,
      correctAnswer: 'Menyerap air dan unsur hara, menopang berdirinya tumbuhan, dan tempat menyimpan cadangan makanan.',
      explanation: 'Akar berfungsi menyerap air/hara dari tanah, memperkokoh berdirinya batang tumbuhan, serta cadangan makanan.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-ipas-pgk-1',
      subjectId: 'sub-ipas',
      subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
      gradeLevel: 6,
      type: 'COMPLEX_MULTIPLE_CHOICE',
      questionText: 'Manakah dari pernyataan berikut yang merupakan ciri-ciri khusus hewan mamalia? (Pilihlah semua jawaban yang benar)',
      options: [
        { key: 'A', text: 'Memiliki kelenjar susu (glandula mammae) untuk menyusui anaknya' },
        { key: 'B', text: 'Bernapas menggunakan insang sepanjang siklus hidupnya' },
        { key: 'C', text: 'Permukaan tubuh umumnya ditutupi rambut mamalia' },
        { key: 'D', text: 'Mempunyai daun telinga (pinna auris)' }
      ],
      weight: 15,
      correctAnswers: ['A', 'C', 'D'],
      pgkMethod: 'PARTIAL_WITH_PENALTY',
      penaltyWrongChoice: 2,
      explanation: 'Mamalia menyusui (A), bertubuh rambut (C), dan memiliki daun telinga (D). Opsi B adalah ciri kelompok ikan.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    },
    {
      id: 'q-mtk-pgk-1',
      subjectId: 'sub-mtk',
      subjectName: 'Matematika',
      gradeLevel: 6,
      type: 'COMPLEX_MULTIPLE_CHOICE',
      questionText: 'Pilihlah semua bilangan di bawah ini yang merupakan kelipatan persekutuan dari 4 dan 6!',
      options: [
        { key: 'A', text: '12' },
        { key: 'B', text: '18' },
        { key: 'C', text: '24' },
        { key: 'D', text: '36' }
      ],
      weight: 15,
      correctAnswers: ['A', 'C', 'D'],
      pgkMethod: 'ALL_OR_NOTHING',
      penaltyWrongChoice: 0,
      explanation: 'KPK dari 4 dan 6 adalah 12. Kelipatan persekutuannya: 12, 24, 36, 48... 18 bukan kelipatan 4.',
      status: 'ACTIVE',
      createdAt: new Date().toISOString()
    }
  ];

  saveQuestionsStore(initialQuestions);
  return initialQuestions;
}

function saveQuestionsStore(list: any[]) {
  try {
    const dir = path.dirname(QUESTIONS_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(QUESTIONS_STORE_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving questions store:', err);
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        result[k] = stripUndefinedDeep(v);
      }
    }
    return result as T;
  }
  return value;
}

function hasRichTextContent(html: unknown): boolean {
  if (html === null || html === undefined) return false;
  const raw = String(html);
  if (/<img\b/i.test(raw)) return true;
  const plain = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u200B/g, '')
    .trim();
  return plain.length > 0;
}

const VALID_QUESTION_TYPES = [
  'MULTIPLE_CHOICE',
  'COMPLEX_MULTIPLE_CHOICE',
  'MULTIPLE_TRUE_FALSE',
  'TRUE_FALSE',
  'SHORT_ANSWER',
  'ESSAY'
];

function validateAndSanitizeQuestionPayload(
  rawBody: any,
  isUpdate: boolean = false
): { ok: true; data: Record<string, any> } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object') {
    return { ok: false, error: 'Payload data soal tidak valid.' };
  }

  const type = String(rawBody.type || 'MULTIPLE_CHOICE').trim().toUpperCase();
  if (!VALID_QUESTION_TYPES.includes(type)) {
    return { ok: false, error: `Jenis soal tidak valid: ${type}` };
  }

  const subjectId = String(rawBody.subjectId || '').trim();
  if (!subjectId) {
    return { ok: false, error: 'Mata pelajaran wajib dipilih.' };
  }

  const questionText = String(rawBody.questionText || '').trim();
  if (!hasRichTextContent(questionText)) {
    return { ok: false, error: 'Uraian teks atau gambar pertanyaan wajib diisi.' };
  }

  let weight = Number(rawBody.weight);
  const gradeLevel = Number(rawBody.gradeLevel) || 6;
  const nowIso = new Date().toISOString();

  const sanitized: Record<string, any> = {
    subjectId,
    subjectName: String(rawBody.subjectName || 'Mata Pelajaran').trim(),
    gradeLevel: gradeLevel >= 1 && gradeLevel <= 6 ? gradeLevel : 6,
    type,
    questionText,
    imageUrl: String(rawBody.imageUrl || '').trim(),
    weight,
    explanation: String(rawBody.explanation || '').trim(),
    status: rawBody.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    updatedAt: nowIso
  };

  if (rawBody.questionNumber !== undefined && rawBody.questionNumber !== null && String(rawBody.questionNumber).trim() !== '') {
    sanitized.questionNumber = String(rawBody.questionNumber).trim();
  }
  if (rawBody.driveFileId !== undefined && rawBody.driveFileId !== null && String(rawBody.driveFileId).trim() !== '') {
    sanitized.driveFileId = String(rawBody.driveFileId).trim();
  }

  if (type === 'MULTIPLE_CHOICE') {
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: 'Bobot nilai soal harus lebih dari 0.' };
    }
    const rawOptions = Array.isArray(rawBody.options) ? rawBody.options : [];
    const options = rawOptions.map((o: any, idx: number) => ({
      key: String(o?.key || String.fromCharCode(65 + idx)).trim().toUpperCase(),
      text: String(o?.text || '').trim(),
      score: Number.isFinite(Number(o?.score)) ? Math.max(0, Number(o.score)) : 0
    }));
    const filledOptions = options.filter((o: any) => hasRichTextContent(o.text));
    if (filledOptions.length < 2) {
      return { ok: false, error: 'Pilihan ganda harus memiliki minimal 2 pilihan jawaban yang terisi.' };
    }
    const correctAnswer = String(rawBody.correctAnswer || '').trim().toUpperCase();
    const matchedCorrect = options.find((o: any) => o.key === correctAnswer);
    if (!correctAnswer || !matchedCorrect) {
      return { ok: false, error: 'Kunci jawaban pilihan ganda wajib dipilih.' };
    }
    if (!hasRichTextContent(matchedCorrect.text)) {
      return { ok: false, error: `Opsi kunci jawaban ${correctAnswer} masih kosong.` };
    }
    const optionWeights: Record<string, number> = {};
    options.forEach((o: any) => {
      optionWeights[o.key] = o.score;
    });
    sanitized.options = options;
    sanitized.correctAnswer = correctAnswer;
    sanitized.optionWeights = optionWeights;
  } else if (type === 'COMPLEX_MULTIPLE_CHOICE') {
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: 'Bobot nilai soal harus lebih dari 0.' };
    }
    const rawOptions = Array.isArray(rawBody.options) ? rawBody.options : [];
    const options = rawOptions.map((o: any, idx: number) => ({
      key: String(o?.key || String.fromCharCode(65 + idx)).trim().toUpperCase(),
      text: String(o?.text || '').trim(),
      score: Number.isFinite(Number(o?.score)) ? Math.max(0, Number(o.score)) : 0
    }));
    const filledOptions = options.filter((o: any) => hasRichTextContent(o.text));
    if (filledOptions.length < 2) {
      return { ok: false, error: 'Soal PGK harus memiliki minimal 2 pilihan jawaban yang terisi.' };
    }
    let correctAnswers: string[] = Array.isArray(rawBody.correctAnswers)
      ? rawBody.correctAnswers.map((k: any) => String(k).trim().toUpperCase()).filter(Boolean)
      : String(rawBody.correctAnswer || '')
          .split(',')
          .map(k => k.trim().toUpperCase())
          .filter(Boolean);
    correctAnswers = Array.from(new Set(correctAnswers));
    if (correctAnswers.length === 0) {
      return { ok: false, error: 'Harap pilih minimal satu kunci jawaban benar untuk soal PGK.' };
    }
    for (const k of correctAnswers) {
      const opt = options.find((o: any) => o.key === k);
      if (!opt || !hasRichTextContent(opt.text)) {
        return { ok: false, error: `Opsi kunci PGK (${k}) belum memiliki teks jawaban.` };
      }
    }
    const optionWeights: Record<string, number> = {};
    options.forEach((o: any) => {
      optionWeights[o.key] = o.score;
    });
    sanitized.options = options;
    sanitized.correctAnswers = correctAnswers;
    sanitized.correctAnswer = correctAnswers.join(', ');
    sanitized.pgkMethod = ['ALL_OR_NOTHING', 'PARTIAL_WITH_PENALTY', 'POINTS_PER_OPTION'].includes(rawBody.pgkMethod)
      ? rawBody.pgkMethod
      : 'ALL_OR_NOTHING';
    sanitized.penaltyWrongChoice = Math.max(0, Number(rawBody.penaltyWrongChoice) || 0);
    sanitized.optionWeights = optionWeights;
  } else if (type === 'MULTIPLE_TRUE_FALSE') {
    const rawStatements = Array.isArray(rawBody.statements) ? rawBody.statements : [];
    if (rawStatements.length === 0) {
      return { ok: false, error: 'Multiple True / False harus memiliki minimal 1 pernyataan.' };
    }
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const statements = rawStatements.map((s: any, idx: number) => ({
      key: String(s?.key || letters[idx] || `S${idx + 1}`).trim().toUpperCase(),
      text: String(s?.text || '').trim(),
      correctAnswer: String(s?.correctAnswer || 'TRUE').toUpperCase() === 'FALSE' ? 'FALSE' : 'TRUE',
      score: Number(s?.score) || 0
    }));
    for (const stmt of statements) {
      if (!hasRichTextContent(stmt.text)) {
        return { ok: false, error: `Pernyataan ${stmt.key} belum memiliki uraian teks.` };
      }
      if (!Number.isFinite(stmt.score) || stmt.score <= 0) {
        return { ok: false, error: `Skor pernyataan ${stmt.key} harus lebih dari 0.` };
      }
    }
    const totalScore = statements.reduce((sum: number, s: any) => sum + s.score, 0);
    sanitized.statements = statements;
    sanitized.weight = totalScore;
    sanitized.correctAnswer = statements
      .map((s: any) => `${s.key}: ${s.correctAnswer === 'TRUE' ? 'Benar' : 'Salah'}`)
      .join(', ');
  } else if (type === 'TRUE_FALSE') {
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: 'Bobot nilai soal harus lebih dari 0.' };
    }
    const rawKey = String(rawBody.correctAnswer || '').trim().toUpperCase();
    if (rawKey !== 'TRUE' && rawKey !== 'FALSE') {
      return { ok: false, error: 'Kunci jawaban Benar / Salah wajib dipilih (Benar atau Salah).' };
    }
    const rawOptions = Array.isArray(rawBody.options) && rawBody.options.length >= 2
      ? rawBody.options
      : [
          { key: 'TRUE', text: 'Benar', score: rawKey === 'TRUE' ? weight : 0 },
          { key: 'FALSE', text: 'Salah', score: rawKey === 'FALSE' ? weight : 0 }
        ];
    const options = rawOptions.slice(0, 2).map((o: any, idx: number) => {
      const k = idx === 0 ? 'TRUE' : 'FALSE';
      const normalizedKey = o?.key === 'TRUE' || o?.key === 'FALSE' ? o.key : k;
      return {
        key: normalizedKey,
        text: String(o?.text || (normalizedKey === 'TRUE' ? 'Benar' : 'Salah')).trim() || (normalizedKey === 'TRUE' ? 'Benar' : 'Salah'),
        score: Number.isFinite(Number(o?.score)) ? Math.max(0, Number(o.score)) : (normalizedKey === rawKey ? weight : 0)
      };
    });
    const optionWeights: Record<string, number> = {};
    options.forEach((o: any) => {
      optionWeights[o.key] = o.score;
    });
    sanitized.options = options;
    sanitized.correctAnswer = rawKey;
    sanitized.optionWeights = optionWeights;
  } else if (type === 'SHORT_ANSWER') {
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: 'Bobot nilai soal harus lebih dari 0.' };
    }
    const correctAnswer = String(rawBody.correctAnswer || '').trim();
    if (!correctAnswer) {
      return { ok: false, error: 'Kunci jawaban teks utama wajib diisi untuk soal Isian Singkat.' };
    }
    const acceptedAnswers = Array.isArray(rawBody.acceptedAnswers)
      ? rawBody.acceptedAnswers.map((s: any) => String(s).trim()).filter(Boolean)
      : String(rawBody.acceptedAnswers || '')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean);
    sanitized.correctAnswer = correctAnswer;
    sanitized.acceptedAnswers = acceptedAnswers;
  } else if (type === 'ESSAY') {
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: 'Bobot nilai soal harus lebih dari 0.' };
    }
    const rubric = String(rawBody.rubric || rawBody.correctAnswer || '').trim();
    if (!rubric) {
      return { ok: false, error: 'Pedoman penskoran / rubrik koreksi wajib diisi untuk soal Uraian.' };
    }
    sanitized.rubric = rubric;
    sanitized.correctAnswer = String(rawBody.correctAnswer || rubric).trim();
  }

  if (!isUpdate) {
    sanitized.createdAt = rawBody.createdAt || nowIso;
  }

  return { ok: true, data: stripUndefinedDeep(sanitized) };
}

export async function syncQuestionsStoreWithFirestore(): Promise<any[]> {
  const localList = getQuestionsStore();
  const localMap = new Map<string, any>();
  for (const q of localList) {
    if (q && q.id) {
      localMap.set(String(q.id), q);
    }
  }

  try {
    const snap = await getDocs(collection(db, 'questions'));
    const firestoreMap = new Map<string, any>();

    snap.forEach(d => {
      const data = d.data();
      const docId = d.id;
      const combined = {
        ...data,
        id: docId,
        firestoreDocId: docId,
        storedId: data.id || docId
      };
      firestoreMap.set(docId, combined);
      if (data.id && data.id !== docId) {
        firestoreMap.set(String(data.id), combined);
      }
    });

    // 1. Sync local questions into Firestore if not present
    for (const [id, q] of localMap.entries()) {
      if (!firestoreMap.has(id)) {
        try {
          const docRef = doc(db, 'questions', id);
          const cleanDoc = stripUndefinedDeep({
            ...q,
            id,
            firestoreDocId: id,
            storedId: id
          });
          await setDoc(docRef, cleanDoc);
          firestoreMap.set(id, cleanDoc);
        } catch (e) {
          console.warn(`Firestore sync setDoc warning for ${id}:`, e);
        }
      }
    }

    // 2. Build merged unique list
    const mergedList: any[] = [];
    const seen = new Set<string>();

    snap.forEach(d => {
      const docId = d.id;
      if (!seen.has(docId)) {
        seen.add(docId);
        const data = d.data();
        mergedList.push({
          ...data,
          id: docId,
          firestoreDocId: docId,
          storedId: data.id || docId
        });
      }
    });

    for (const [id, q] of localMap.entries()) {
      if (!seen.has(id)) {
        seen.add(id);
        mergedList.push(q);
      }
    }

    saveQuestionsStore(mergedList);
    return mergedList;
  } catch (err: any) {
    console.warn('Sync with Firestore error, using local questions store:', err?.message);
    return localList;
  }
}

function getAuditLogsStore(): any[] {
  try {
    const readPath = resolveStoreReadPath('audit-store.json');
    if (fs.existsSync(readPath)) {
      const raw = fs.readFileSync(readPath, 'utf-8');
      if (raw.trim()) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('Error reading audit store:', err);
  }
  return [];
}

function saveAuditLogsStore(list: any[]) {
  try {
    const dir = path.dirname(AUDIT_STORE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(AUDIT_STORE_FILE, JSON.stringify(list.slice(0, 100), null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving audit store:', err);
  }
}

// Formula injection protection for CSV
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value).trim();
  // If value begins with =, +, -, @, or tab/return, prepend single quote to prevent formula execution in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  // Escape quotes
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function resolveValidKkm(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round(num * 100) / 100;
}

function evaluateKkmServer(finalGrade: number | null | undefined, kkmRaw: unknown) {
  const kkm = resolveValidKkm(kkmRaw);
  if (kkm === null) {
    return { kkm: null, hasKkm: false, isPassed: null, statusLabel: 'KKM Belum Diatur' };
  }
  if (typeof finalGrade !== 'number' || !Number.isFinite(finalGrade)) {
    return { kkm, hasKkm: true, isPassed: null, statusLabel: 'Menunggu' };
  }
  const isPassed = finalGrade >= kkm;
  return {
    kkm,
    hasKkm: true,
    isPassed,
    statusLabel: isPassed ? 'LULUS KKM' : 'TIDAK LULUS KKM'
  };
}

// Log admin action to audit store and Firestore
async function logAudit(action: string, details: string, user: string) {
  const newLog = {
    id: 'log-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
    action,
    details,
    user,
    timestamp: new Date().toISOString()
  };

  const list = getAuditLogsStore();
  list.unshift(newLog);
  saveAuditLogsStore(list);

  try {
    await addDoc(collection(db, 'auditLogs'), newLog);
  } catch (err) {
    // Non-fatal if firestore has auth restrictions
  }
}

// Helper to safely parse JSON body from incoming HTTP request
async function parseJsonBody(req: IncomingMessage): Promise<any> {
  const preParsedBody = (req as any).body;
  if (preParsedBody !== undefined) {
    if (typeof preParsedBody === 'string') {
      if (!preParsedBody.trim()) return {};
      return JSON.parse(preParsedBody);
    }
    if (Buffer.isBuffer(preParsedBody)) {
      const text = preParsedBody.toString('utf-8');
      if (!text.trim()) return {};
      return JSON.parse(text);
    }
    if (typeof preParsedBody === 'object' && preParsedBody !== null) {
      return preParsedBody;
    }
  }

  return new Promise((resolve, reject) => {
    if (req.readableEnded) {
      return resolve({});
    }
    const contentLength = Number(req.headers['content-length'] || 0);
    const hasTransferEncoding = !!req.headers['transfer-encoding'];
    if ((req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') && !contentLength && !hasTransferEncoding) {
      return resolve({});
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 10 * 1024 * 1024) { // 10MB limit
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf-8');
      if (!body || !body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// Binary-safe multipart/form-data parser for image uploads (JPG/JPEG, PNG, WEBP)
async function parseMultipartImageUpload(
  req: IncomingMessage,
  maxFileBytes: number
): Promise<{ fileName: string; mimeType: string; buffer: Buffer }> {
  const contentType = String(req.headers['content-type'] || '');
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new Error('Header multipart boundary tidak ditemukan.');
  }
  const boundaryStr = boundaryMatch[1] || boundaryMatch[2];
  const boundaryBuf = Buffer.from(`--${boundaryStr}`);
  const maxBodyBytes = maxFileBytes + 512 * 1024; // 512KB overhead for headers

  const rawBody = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBodyBytes) {
        reject(new Error('Ukuran berkas gambar melebihi batas maksimal 5 MB.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

  let pos = rawBody.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    if (rawBody.subarray(partStart, partStart + 2).equals(Buffer.from('--'))) {
      break; // Closing boundary
    }
    const headerStart = rawBody.subarray(partStart, partStart + 2).equals(Buffer.from('\r\n'))
      ? partStart + 2
      : partStart;
    const nextBoundary = rawBody.indexOf(boundaryBuf, headerStart);
    if (nextBoundary === -1) break;

    const headerEnd = rawBody.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd !== -1 && headerEnd < nextBoundary) {
      const headersText = rawBody.subarray(headerStart, headerEnd).toString('utf-8');
      const dispMatch = headersText.match(/filename="([^"]*)"/i);
      if (dispMatch) {
        const mimeMatch = headersText.match(/Content-Type:\s*([^\r\n;]+)/i);
        // Data ends right before the \r\n preceding the next boundary
        let dataEnd = nextBoundary;
        if (rawBody.subarray(nextBoundary - 2, nextBoundary).equals(Buffer.from('\r\n'))) {
          dataEnd = nextBoundary - 2;
        }
        const fileBuffer = rawBody.subarray(headerEnd + 4, dataEnd);
        return {
          fileName: dispMatch[1] || `image_${Date.now()}.png`,
          mimeType: (mimeMatch?.[1] || '').trim().toLowerCase(),
          buffer: Buffer.from(fileBuffer)
        };
      }
    }
    pos = nextBoundary;
  }

  throw new Error('Berkas gambar tidak ditemukan dalam permintaan multipart/form-data.');
}

function detectImageFormatFromBuffer(buf: Buffer): { mimeType: string; ext: string } | null {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // WEBP: RIFF .... WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

function extractServerErrorMessage(input: any, fallback = 'Terjadi kesalahan pada server'): string {
  if (!input) return fallback;
  if (typeof input === 'string') return input.trim() || fallback;
  if (typeof input === 'number' || typeof input === 'boolean') return String(input);
  if (input instanceof Error) return input.message?.trim() || fallback;
  if (typeof input === 'object') {
    if (typeof input.message === 'string' && input.message.trim()) return input.message.trim();
    if (typeof input.error === 'string' && input.error.trim()) return input.error.trim();
    if (input.error && typeof input.error === 'object') {
      return extractServerErrorMessage(input.error, fallback);
    }
    if (input.code) return `Error ${String(input.code)}`;
  }
  return fallback;
}

// Response helper
function sendJson(res: ServerResponse, statusCode: number, data: any) {
  if (res.writableEnded) return;
  let payload = data;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    payload = { ...payload };
    if (statusCode >= 400 && payload.success === undefined) {
      payload.success = false;
    }
    if (payload.error !== undefined && typeof payload.error !== 'string') {
      payload.error = extractServerErrorMessage(payload.error, 'Terjadi kesalahan pada server');
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

// Seed initial school data if students collection is empty
async function seedInitialSchoolDataIfEmpty() {
  try {
    const studentsSnap = await getDocs(collection(db, 'students'));
    if (!studentsSnap.empty) return;

    // 1. Classes
    const defaultClasses = [
      { name: 'Kelas 4-A', gradeLevel: 4, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 5-A', gradeLevel: 5, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 6-A', gradeLevel: 6, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 6-B', gradeLevel: 6, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() }
    ];

    const classIdMap: Record<string, string> = {};
    for (const cls of defaultClasses) {
      const docRef = await addDoc(collection(db, 'classes'), cls);
      classIdMap[cls.name] = docRef.id;
    }

    // 2. Subjects
    const defaultSubjects = [
      { code: 'MTK', name: 'Matematika', isActive: true, createdAt: new Date().toISOString() },
      { code: 'BIND', name: 'Bahasa Indonesia', isActive: true, createdAt: new Date().toISOString() },
      { code: 'IPAS', name: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)', isActive: true, createdAt: new Date().toISOString() }
    ];

    const subjectIdMap: Record<string, string> = {};
    for (const sub of defaultSubjects) {
      const docRef = await addDoc(collection(db, 'subjects'), sub);
      subjectIdMap[sub.code] = docRef.id;
    }

    // 3. Students with password credentials
    const defaultStudents = [
      { nis: '101010', name: 'Kun Aguesro', passwordHash: hashPassword('123456'), classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'L', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() },
      { nis: '2024003', name: 'Budi Santoso', passwordHash: hashPassword('123456'), classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'L', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() },
      { nis: '2024004', name: 'Dewi Lestari', passwordHash: hashPassword('123456'), classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'P', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() },
      { nis: '2024005', name: 'Dimas Anggara', passwordHash: hashPassword('123456'), classId: classIdMap['Kelas 6-B'], className: 'Kelas 6-B', gender: 'L', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() },
      { nis: '2024006', name: 'Zahra Putri Ramadhani', passwordHash: hashPassword('123456'), classId: classIdMap['Kelas 6-B'], className: 'Kelas 6-B', gender: 'P', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() }
    ];

    for (const std of defaultStudents) {
      await addDoc(collection(db, 'students'), std);
    }

    // 4. Default active Exam
    const questionsStore = getQuestionsStore();
    const qIds = questionsStore.map(q => q.id);

    const now = new Date();
    const startTime = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const endTime = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

    await addDoc(collection(db, 'exams'), {
      title: 'Penilaian Harian Bersama (PHB) Semester Genap',
      code: 'PHB-GENAP-06',
      description: 'Petunjuk: Berdoalah sebelum mengerjakan soal. Kerjakan soal yang mudah terlebih dahulu. Dilarang berbuat curang.',
      subjectId: subjectIdMap['MTK'] || '',
      subjectName: 'Matematika',
      allowedClassIds: [classIdMap['Kelas 6-A'], classIdMap['Kelas 6-B']],
      questionIds: qIds,
      selectedQuestionIds: qIds,
      questionCount: qIds.length,
      durationMinutes: 45,
      token: 'TR2025',
      isTokenActive: true,
      startTime,
      endTime,
      status: 'ONGOING',
      shuffleQuestions: false,
      shuffleOptions: false,
      publishResults: true,
      publishReview: false,
      maxAttempts: 1,
      kkm: 75,
      totalWeight: 60,
      createdAt: now.toISOString()
    });
  } catch (err) {
    console.warn('Initial school seeding notice:', err);
  }
}

// Main API Handler router
export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const rawUrl = req.url || '';
  if (!rawUrl.startsWith('/api/') && rawUrl !== '/api') {
    return false;
  }
  const url = rawUrl.split('?')[0].replace(/\/+$/, '') || '/api';

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Token');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }

  try {
    // Enforce authentication & RBAC on all /api/admin/* endpoints
    let currentAdminSession: AdminSessionPayload | null = null;
    if (url === '/api/admin' || url.startsWith('/api/admin/')) {
      const token = extractAdminToken(req, rawUrl);
      const authCheck = verifyAdminToken(token);
      if (!authCheck.ok) {
        sendJson(res, authCheck.status, { success: false, error: authCheck.error });
        return true;
      }
      currentAdminSession = authCheck.session;
      if (
        currentAdminSession.adminRole === 'ADMIN_KEDUA' &&
        !isRouteAllowedForSecondaryAdmin(url, req.method || 'GET')
      ) {
        sendJson(res, 403, {
          success: false,
          error: 'Anda tidak memiliki akses ke fitur ini'
        });
        return true;
      }
    }

    // 1. PROVISION / SEED INITIAL ADMIN & SETTINGS
    if (url === '/api/auth/init' && req.method === 'POST') {
      const store = ensureInitialAdmins();

      // Sync initial admin & admin2 (if present) to Firestore admins collection
      await syncAdminRecordToFirestore(store.admin);
      if (store.admin2) {
        await syncAdminRecordToFirestore(store.admin2);
      }

      // Also ensure default students & active exam are seeded if empty
      await seedInitialSchoolDataIfEmpty();

      sendJson(res, 200, { success: true, initialized: true, message: 'Inisialisasi sistem berhasil' });
      return true;
    }

    // 1A. VALIDATE CURRENT ADMIN SESSION
    if (url === '/api/auth/me' && req.method === 'GET') {
      const token = extractAdminToken(req, rawUrl);
      const authCheck = verifyAdminToken(token);
      if (!authCheck.ok) {
        sendJson(res, authCheck.status, { success: false, error: authCheck.error });
        return true;
      }
      const { record, session } = authCheck;
      sendJson(res, 200, {
        success: true,
        user: {
          uid: String(record.uid || session.uid),
          username: record.username,
          displayName: record.displayName,
          email: record.email,
          role: 'ADMIN',
          adminRole: session.adminRole,
          isActive: record.isActive !== false,
          isDefaultPassword: !!record.isDefaultPassword
        }
      });
      return true;
    }

    // 1B. DATABASE MANAGEMENT: GET STATS
    if (url === '/api/admin/database/stats' && req.method === 'GET') {
      let studentsCount = 0;
      let classesCount = 0;
      let subjectsCount = 0;
      let questionsCount = 0;
      let examsCount = 0;
      let attemptsCount = 0;

      try {
        const [stdSnap, clsSnap, subSnap, qSnap, exSnap, attSnap] = await Promise.all([
          getDocs(collection(db, 'students')),
          getDocs(collection(db, 'classes')),
          getDocs(collection(db, 'subjects')),
          getDocs(collection(db, 'questions')),
          getDocs(collection(db, 'exams')),
          getDocs(collection(db, 'attempts'))
        ]);
        studentsCount = stdSnap.docs.filter(d => d.data()?.isDeleted !== true).length;
        classesCount = clsSnap.size;
        subjectsCount = subSnap.size;
        questionsCount = qSnap.size;
        examsCount = exSnap.size;
        attemptsCount = attSnap.size;
      } catch (e) {
        studentsCount = getStudentsStore().length;
        questionsCount = getQuestionsStore().length;
        attemptsCount = getAttemptsStore().length;
      }

      sendJson(res, 200, {
        success: true,
        stats: {
          students: studentsCount,
          classes: classesCount,
          subjects: subjectsCount,
          questions: questionsCount,
          exams: examsCount,
          attempts: attemptsCount
        }
      });
      return true;
    }

    // 1C. DATABASE MANAGEMENT: GENERATE DUMMY DATA
    if (url === '/api/admin/database/seed-dummy' && req.method === 'POST') {
      const now = new Date();

      // 1. Ensure Class 'Kelas 6-A'
      let classId = '';
      const classesSnap = await getDocs(collection(db, 'classes'));
      const foundClass = classesSnap.docs.find(d => d.data().name === 'Kelas 6-A');
      if (foundClass) {
        classId = foundClass.id;
      } else {
        const newClassRef = await addDoc(collection(db, 'classes'), {
          name: 'Kelas 6-A',
          gradeLevel: 6,
          academicYear: '2024/2025',
          isActive: true,
          createdAt: now.toISOString()
        });
        classId = newClassRef.id;
      }

      // 2. Add Subject: 'Ilmu Pengetahuan Alam - Uji Coba'
      const newSubjectRef = await addDoc(collection(db, 'subjects'), {
        code: 'IPA-DEMO',
        name: 'Ilmu Pengetahuan Alam - Uji Coba',
        isActive: true,
        createdAt: now.toISOString()
      });
      const subjectId = newSubjectRef.id;

      // 3. Add 5 Dummy Students
      const dummyStudents = [
        { nis: '2024101', name: 'Ahmad Budi Pratama', password: '123456', classId, className: 'Kelas 6-A', gender: 'L', isActive: true, createdAt: now.toISOString() },
        { nis: '2024102', name: 'Ani Rahmawati', password: '123456', classId, className: 'Kelas 6-A', gender: 'P', isActive: true, createdAt: now.toISOString() },
        { nis: '2024103', name: 'Citra Dewi Lestari', password: '123456', classId, className: 'Kelas 6-A', gender: 'P', isActive: true, createdAt: now.toISOString() },
        { nis: '2024104', name: 'Dedi Kurniawan', password: '123456', classId, className: 'Kelas 6-A', gender: 'L', isActive: true, createdAt: now.toISOString() },
        { nis: '2024105', name: 'Eka Saputra', password: '123456', classId, className: 'Kelas 6-A', gender: 'L', isActive: true, createdAt: now.toISOString() }
      ];

      const createdStudents: any[] = [];
      const currentStudentsStore = getStudentsStore();
      for (const std of dummyStudents) {
        const docRef = await addDoc(collection(db, 'students'), std);
        const stdWithId = { id: docRef.id, ...std };
        createdStudents.push(stdWithId);

        const existingIdx = currentStudentsStore.findIndex((s: any) => s.nis === std.nis);
        if (existingIdx >= 0) {
          currentStudentsStore[existingIdx] = stdWithId;
        } else {
          currentStudentsStore.push(stdWithId);
        }
      }
      saveStudentsStore(currentStudentsStore);

      // 4. Add 5 Questions (4 Single Choice + 1 PGK)
      const dummyQuestions = [
        {
          subjectId,
          subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
          gradeLevel: 6,
          type: 'MULTIPLE_CHOICE',
          questionText: 'Bagian tumbuhan yang berfungsi utama sebagai tempat terjadinya proses fotosintesis adalah ...',
          options: [
            { key: 'A', text: 'Daun yang mengandung klorofil' },
            { key: 'B', text: 'Batang berkambium' },
            { key: 'C', text: 'Bunga yang sedang mekar' },
            { key: 'D', text: 'Ujung tudung akar' }
          ],
          weight: 20,
          correctAnswer: 'A',
          explanation: 'Fotosintesis berlangsung terutama di jaringan daun yang memiliki klorofil.',
          status: 'ACTIVE',
          createdAt: now.toISOString()
        },
        {
          subjectId,
          subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
          gradeLevel: 6,
          type: 'MULTIPLE_CHOICE',
          questionText: 'Planet dalam tata surya kita yang berada pada orbit paling dekat dengan Matahari adalah ...',
          options: [
            { key: 'A', text: 'Venus' },
            { key: 'B', text: 'Merkurius' },
            { key: 'C', text: 'Mars' },
            { key: 'D', text: 'Bumi' }
          ],
          weight: 20,
          correctAnswer: 'B',
          explanation: 'Merkurius adalah planet terdekat dari Matahari dengan jarak rata-rata 57,9 juta km.',
          status: 'ACTIVE',
          createdAt: now.toISOString()
        },
        {
          subjectId,
          subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
          gradeLevel: 6,
          type: 'MULTIPLE_CHOICE',
          questionText: 'Kelompok hewan di bawah ini yang berkembang biak dengan cara melahirkan anak (vivipar) adalah ...',
          options: [
            { key: 'A', text: 'Ayam dan bebek' },
            { key: 'B', text: 'Buaya dan komodo' },
            { key: 'C', text: 'Kucing dan sapi' },
            { key: 'D', text: 'Katak dan ikan mas' }
          ],
          weight: 20,
          correctAnswer: 'C',
          explanation: 'Kucing dan sapi adalah mamalia yang melahirkan anak (vivipar) dan menyusui.',
          status: 'ACTIVE',
          createdAt: now.toISOString()
        },
        {
          subjectId,
          subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
          gradeLevel: 6,
          type: 'MULTIPLE_CHOICE',
          questionText: 'Peristiwa perubahan wujud benda dari zat cair menjadi gas karena pemanasan disebut ...',
          options: [
            { key: 'A', text: 'Membeku' },
            { key: 'B', text: 'Menguap' },
            { key: 'C', text: 'Menyublim' },
            { key: 'D', text: 'Mengembun' }
          ],
          weight: 20,
          correctAnswer: 'B',
          explanation: 'Perubahan zat cair menjadi gas saat menerima energi panas dinamakan menguap.',
          status: 'ACTIVE',
          createdAt: now.toISOString()
        },
        {
          subjectId,
          subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
          gradeLevel: 6,
          type: 'COMPLEX_MULTIPLE_CHOICE',
          questionText: 'Manakah dari pilihan di bawah ini yang merupakan sumber energi ramah lingkungan dan terbarukan? (Pilihlah semua jawaban yang benar)',
          options: [
            { key: 'A', text: 'Energi panas dan cahaya Matahari' },
            { key: 'B', text: 'Batu bara' },
            { key: 'C', text: 'Energi hembusan Angin' },
            { key: 'D', text: 'Minyak bumi' }
          ],
          weight: 20,
          correctAnswers: ['A', 'C'],
          pgkMethod: 'PARTIAL_WITH_PENALTY',
          penaltyWrongChoice: 5,
          explanation: 'Matahari dan Angin adalah sumber energi terbarukan yang ramah lingkungan.',
          status: 'ACTIVE',
          createdAt: now.toISOString()
        }
      ];

      const questionIds: string[] = [];
      const currentQuestionsStore = getQuestionsStore();
      for (const q of dummyQuestions) {
        const docRef = await addDoc(collection(db, 'questions'), q);
        const qWithId = { id: docRef.id, ...q };
        questionIds.push(docRef.id);
        currentQuestionsStore.push(qWithId);
      }
      saveQuestionsStore(currentQuestionsStore);

      // 5. Add 1 Active Exam Session (ONGOING)
      const startTime = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
      const endTime = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

      const examPayload = {
        title: 'Ujian Uji Coba IPA Kelas 6',
        code: 'UJIAN-IPA-DEMO',
        description: 'Petunjuk: Ujian simulasi uji coba CBT SDN Tanjungrejo 2. Bacalah doa sebelum memulai dan pilih jawaban yang paling tepat.',
        subjectId,
        subjectName: 'Ilmu Pengetahuan Alam - Uji Coba',
        allowedClassIds: [classId],
        questionIds,
        selectedQuestionIds: questionIds,
        questionCount: questionIds.length,
        durationMinutes: 45,
        token: 'DEMO25',
        isTokenActive: true,
        startTime,
        endTime,
        status: 'ONGOING',
        shuffleQuestions: false,
        shuffleOptions: false,
        publishResults: true,
        publishReview: true,
        maxAttempts: 5,
        kkm: 75,
        totalWeight: 100,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      };

      const examDocRef = await addDoc(collection(db, 'exams'), examPayload);

      await logAudit('GENERATE_DUMMY_DATA', 'Admin men-generate data uji coba: 5 siswa dummy, 1 mapel, 5 butir soal, dan 1 jadwal ujian aktif (Token: DEMO25)', 'admin');

      sendJson(res, 200, {
        success: true,
        message: 'Data uji coba berhasil disuntikkan ke dalam sistem Firebase!',
        data: {
          examId: examDocRef.id,
          examTitle: examPayload.title,
          token: 'DEMO25',
          durationMinutes: 45,
          className: 'Kelas 6-A',
          subjectName: examPayload.subjectName,
          students: createdStudents.map(s => ({
            id: s.id,
            nis: s.nis,
            name: s.name,
            password: s.password,
            className: s.className
          })),
          questionsCount: questionIds.length
        }
      });
      return true;
    }

    // 1D. DATABASE MANAGEMENT: RESET / PURGE ALL DATA
    if (url === '/api/admin/database/reset' && req.method === 'POST') {
      const counts: Record<string, number> = {};

      const collectionsToPurge = ['students', 'subjects', 'questions', 'exams', 'attempts', 'classes', 'auditLogs'];
      for (const collName of collectionsToPurge) {
        try {
          const snap = await getDocs(collection(db, collName));
          let deleted = 0;
          for (const d of snap.docs) {
            await deleteDoc(d.ref);
            deleted++;
          }
          counts[collName] = deleted;
        } catch (err) {
          console.warn(`Purge notice on ${collName}:`, err);
          counts[collName] = 0;
        }
      }

      // Reset local file stores
      saveStudentsStore([]);
      saveAttemptsStore([]);
      saveQuestionsStore([]);
      saveAuditLogsStore([]);

      sendJson(res, 200, {
        success: true,
        message: 'Seluruh data basis data telah dikosongkan secara permanen.',
        deleted: counts
      });
      return true;
    }

    // 2. ADMIN LOGIN
    if (url === '/api/auth/admin-login' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { username, password } = body;

      if (!username || !password) {
        sendJson(res, 400, { success: false, error: 'Username dan password wajib diisi' });
        return true;
      }

      const cleanUsername = String(username).trim().toLowerCase();
      const store = ensureInitialAdmins();
      let matched = findAdminInStore(store, cleanUsername);

      // Sync from Firestore if missing locally or if Firestore has newer credentials/status
      const fsRecord = await findAdminInFirestore(cleanUsername);
      if (fsRecord) {
        const fsTier = resolveRecordAdminRole(fsRecord);
        if (!matched) {
          const storeKey = String(fsRecord.uid || cleanUsername);
          store[storeKey] = {
            uid: storeKey,
            username: String(fsRecord.username || cleanUsername).trim().toLowerCase(),
            email: String(fsRecord.email || `${cleanUsername}@sdntanjungrejo2.sch.id`),
            displayName: String(fsRecord.displayName || 'Administrator CBT'),
            passwordHash: String(fsRecord.passwordHash || ''),
            role: 'ADMIN',
            adminRole: fsTier,
            isActive: fsRecord.isActive !== false,
            isDefaultPassword: !!fsRecord.isDefaultPassword,
            sessionVersion: Number(fsRecord.sessionVersion) || 1,
            createdAt: fsRecord.createdAt || new Date().toISOString(),
            updatedAt: fsRecord.updatedAt || new Date().toISOString()
          };
          saveAdminStore(store);
          matched = { key: storeKey, record: store[storeKey] };
        } else {
          const fsUpdated = new Date(fsRecord.updatedAt || 0).getTime();
          const localUpdated = new Date(matched.record.updatedAt || 0).getTime();
          if (fsUpdated > localUpdated) {
            store[matched.key] = {
              ...matched.record,
              username: String(fsRecord.username || matched.record.username).trim().toLowerCase(),
              displayName: String(fsRecord.displayName || matched.record.displayName),
              passwordHash: String(fsRecord.passwordHash || matched.record.passwordHash || ''),
              isActive: fsRecord.isActive !== false,
              isDefaultPassword: !!fsRecord.isDefaultPassword,
              sessionVersion: Number(fsRecord.sessionVersion) || Number(matched.record.sessionVersion) || 1,
              updatedAt: fsRecord.updatedAt
            };
            saveAdminStore(store);
            matched = { key: matched.key, record: store[matched.key] };
          }
        }
      }

      const userData = matched?.record;

      if (!userData) {
        sendJson(res, 401, { success: false, error: 'Username atau password salah' });
        return true;
      }

      const inputHash = hashPassword(password);

      if (userData.passwordHash !== inputHash) {
        sendJson(res, 401, { success: false, error: 'Username atau password salah' });
        return true;
      }

      if (userData.isActive === false) {
        sendJson(res, 403, {
          success: false,
          error: 'Akun Admin Kedua sedang dinonaktifkan oleh Admin Utama. Hubungi Admin Utama untuk mengaktifkan kembali.'
        });
        return true;
      }

      const adminRole = resolveRecordAdminRole(userData);
      const sessionToken = issueAdminSessionToken(userData);

      await logAudit('ADMIN_LOGIN', `Admin ${userData.username} (${adminRole}) berhasil login`, userData.username);

      sendJson(res, 200, {
        success: true,
        token: sessionToken,
        user: {
          uid: String(userData.uid || userData.username),
          username: userData.username,
          displayName: userData.displayName,
          email: userData.email,
          role: 'ADMIN',
          adminRole,
          isActive: true,
          isDefaultPassword: !!userData.isDefaultPassword
        }
      });
      return true;
    }

    // 3. ADMIN CHANGE PASSWORD (SELF-SERVICE FOR AUTHENTICATED ADMIN)
    if (url === '/api/auth/change-password' && req.method === 'POST') {
      const token = extractAdminToken(req, rawUrl);
      const authCheck = verifyAdminToken(token);
      if (!authCheck.ok) {
        sendJson(res, authCheck.status, { success: false, error: authCheck.error });
        return true;
      }

      const body = await parseJsonBody(req);
      const { username, oldPassword, newPassword } = body;

      if (!oldPassword || !newPassword) {
        sendJson(res, 400, { success: false, error: 'Password lama dan password baru wajib diisi' });
        return true;
      }

      if (String(newPassword).length < 8) {
        sendJson(res, 400, { success: false, error: 'Password baru minimal 8 karakter' });
        return true;
      }

      const store = ensureInitialAdmins();
      const targetIdentifier = username ? String(username).trim().toLowerCase() : authCheck.session.username.toLowerCase();
      const matched = findAdminInStore(store, targetIdentifier);

      if (!matched) {
        sendJson(res, 404, { success: false, error: 'Akun admin tidak ditemukan' });
        return true;
      }

      // Admin Kedua may ONLY change its own password
      if (
        authCheck.session.adminRole === 'ADMIN_KEDUA' &&
        matched.record.uid !== authCheck.session.uid &&
        String(matched.record.username).toLowerCase() !== authCheck.session.username.toLowerCase()
      ) {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses untuk mengubah password akun lain.' });
        return true;
      }

      const userData = matched.record;
      if (userData.passwordHash !== hashPassword(String(oldPassword))) {
        sendJson(res, 401, { success: false, error: 'Password lama salah' });
        return true;
      }

      userData.passwordHash = hashPassword(String(newPassword));
      userData.isDefaultPassword = false;
      userData.sessionVersion = (Number(userData.sessionVersion) || 1) + 1;
      userData.updatedAt = new Date().toISOString();
      store[matched.key] = userData;
      saveAdminStore(store);
      await syncAdminRecordToFirestore(userData);

      // Re-issue a fresh token so the active user stays logged in after changing their own password
      const newToken =
        matched.record.uid === authCheck.session.uid ? issueAdminSessionToken(userData) : undefined;

      await logAudit('CHANGE_PASSWORD', `Password akun ${userData.username} berhasil diubah`, authCheck.session.username);

      sendJson(res, 200, {
        success: true,
        message: 'Password berhasil diubah',
        token: newToken
      });
      return true;
    }

    // 4. STUDENT LOGIN & EXAM VERIFICATION
    if ((url === '/api/student/verify-login' || url === '/api/student/login') && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { nis, password, token, examId } = body;

      if (!nis || (!password && !token)) {
        sendJson(res, 400, { success: false, error: 'NIS dan Password wajib diisi' });
        return true;
      }

      const cleanNis = String(nis).trim();

      // Find student by NIS in Firestore first, then fallback to trusted local students store
      let studentDoc: any = null;
      let studentData: any = null;

      try {
        const studentsQuery = query(collection(db, 'students'), where('nis', '==', cleanNis));
        const studentSnap = await getDocs(studentsQuery);
        const nonDeletedDocs = studentSnap.docs.filter(d => d.data()?.isDeleted !== true);
        if (nonDeletedDocs.length > 0) {
          studentDoc = nonDeletedDocs[0];
          studentData = studentDoc.data();
        }
      } catch (err) {
        // Handled via trusted local store below
      }

      if (!studentData) {
        const localStudents = getStudentsStore();
        const found = localStudents.find(
          (s: any) => String(s.nis).trim() === cleanNis && s.isDeleted !== true
        );
        if (found) {
          studentDoc = { id: found.id || 'std-' + found.nis };
          studentData = found;
        }
      }

      if (!studentData) {
        sendJson(res, 401, { success: false, error: 'NIS atau Password salah. Silakan periksa kembali.' });
        return true;
      }

      // Verify Password (with secure SHA-256 hash check)
      if (password !== undefined && password !== null) {
        const cleanPassword = String(password).trim();
        const cleanHash = hashPassword(cleanPassword);
        const storedPassword = String(studentData.password || '').trim();
        const storedHash = String(studentData.passwordHash || '').trim();

        const isMatch = (storedHash && storedHash === cleanHash) ||
                        (storedPassword && storedPassword === cleanPassword) ||
                        (!storedHash && !storedPassword && cleanPassword === '123456');

        if (!isMatch) {
          sendJson(res, 401, { success: false, error: 'NIS atau Password salah. Silakan periksa kembali.' });
          return true;
        }
      }

      if (!studentData.isActive) {
        sendJson(res, 403, { success: false, error: 'Akun siswa berstatus tidak aktif. Silakan hubungi admin/guru.' });
        return true;
      }

      // Check student attempts limit & ongoing attempt
      const attemptsQuery = query(
        collection(db, 'attempts'),
        where('studentId', '==', studentDoc.id)
      );
      const attemptsSnap = await getDocs(attemptsQuery);

      let existingInProgressAttempt: any = null;
      const completedCountPerExam: Record<string, number> = {};

      attemptsSnap.forEach(d => {
        const att = d.data();
        if (att.status === 'IN_PROGRESS' && !existingInProgressAttempt) {
          existingInProgressAttempt = { id: d.id, ...att };
        } else if (att.status === 'SUBMITTED' || att.status === 'GRADED') {
          completedCountPerExam[att.examId] = (completedCountPerExam[att.examId] || 0) + 1;
        }
      });

      let targetExamDoc: any = null;

      if (existingInProgressAttempt) {
        // Student already has an active ongoing session, resume that exam
        const exSnap = await getDoc(doc(db, 'exams', existingInProgressAttempt.examId));
        if (exSnap.exists()) {
          targetExamDoc = exSnap;
        }
      }

      if (!targetExamDoc) {
        if (examId) {
          const exSnap = await getDoc(doc(db, 'exams', examId));
          if (exSnap.exists()) targetExamDoc = exSnap;
        } else if (token) {
          const cleanToken = String(token).trim().toUpperCase();
          const examQuery = query(collection(db, 'exams'), where('token', '==', cleanToken));
          const examSnap = await getDocs(examQuery);
          if (!examSnap.empty) targetExamDoc = examSnap.docs[0];
        }
      }

      // If still not found, auto-detect the active exam for the student's class
      if (!targetExamDoc) {
        const allExamsSnap = await getDocs(collection(db, 'exams'));
        const eligibleExams: any[] = [];

        allExamsSnap.forEach(d => {
          const ex = d.data();
          if (ex.status !== 'CANCELLED' && ex.status !== 'FINISHED') {
            const isEligible =
              !ex.allowedClassIds ||
              ex.allowedClassIds.length === 0 ||
              ex.allowedClassIds.includes(studentData.classId);

            if (isEligible) {
              eligibleExams.push({ doc: d, data: ex });
            }
          }
        });

        // Prefer ONGOING status first, then by latest update or creation
        eligibleExams.sort((a, b) => {
          if (a.data.status === 'ONGOING' && b.data.status !== 'ONGOING') return -1;
          if (b.data.status === 'ONGOING' && a.data.status !== 'ONGOING') return 1;
          const timeB = new Date(b.data.updatedAt || b.data.createdAt || 0).getTime();
          const timeA = new Date(a.data.updatedAt || a.data.createdAt || 0).getTime();
          return timeB - timeA;
        });

        if (eligibleExams.length > 0) {
          targetExamDoc = eligibleExams[0].doc;
        } else {
          // Provide default active ongoing exam
          const localQuestions = getQuestionsStore();
          const defaultQIds = localQuestions.slice(0, 1).map(q => q.id);
          targetExamDoc = {
            id: 'exam-phb-06',
            data: () => ({
              title: 'Penilaian Harian Bersama (PHB) Semester Genap',
              code: 'PHB-GENAP-06',
              subjectName: 'Matematika & IPAS',
              description: 'Petunjuk: Berdoalah sebelum mengerjakan soal. Kerjakan soal yang mudah terlebih dahulu.',
              durationMinutes: 45,
              questionIds: defaultQIds,
              selectedQuestionIds: defaultQIds,
              questionCount: defaultQIds.length,
              kkm: 75,
              status: 'ONGOING',
              maxAttempts: 1,
              publishResults: true
            })
          };
        }
      }

      if (!targetExamDoc) {
        sendJson(res, 404, {
          success: false,
          error: `Saat ini belum ada jadwal ujian aktif untuk kelas ${studentData.className || 'Anda'}. Silakan hubungi pengawas atau guru.`
        });
        return true;
      }

      const examData = targetExamDoc.data();

      if (examData.status === 'CANCELLED') {
        sendJson(res, 403, { success: false, error: 'Ujian ini telah dibatalkan.' });
        return true;
      }

      if (examData.status === 'FINISHED') {
        sendJson(res, 403, { success: false, error: 'Ujian ini sudah selesai.' });
        return true;
      }

      if (examId && examData.status !== 'ONGOING' && examData.status !== 'Aktif') {
        sendJson(res, 403, { success: false, error: 'Ujian ini belum aktif atau belum dibuka oleh Guru/Admin.' });
        return true;
      }

      // Check class eligibility
      if (examData.allowedClassIds && examData.allowedClassIds.length > 0) {
        if (!examData.allowedClassIds.includes(studentData.classId)) {
          sendJson(res, 403, {
            success: false,
            error: `Kelas Anda (${studentData.className || 'Tidak diketahui'}) tidak terdaftar untuk mengikuti ujian ini.`
          });
          return true;
        }
      }

      // Check Schedule window only when exam is not manually marked ONGOING/Aktif
      const now = new Date();
      const isManuallyActive = examData.status === 'ONGOING' || examData.status === 'Aktif';
      if (!isManuallyActive) {
        if (examData.startTime) {
          const start = new Date(examData.startTime);
          if (now < start) {
            sendJson(res, 403, {
              success: false,
              error: `Ujian belum dimulai. Jadwal mulai: ${start.toLocaleString('id-ID')}`
            });
            return true;
          }
        }

        if (examData.endTime) {
          const end = new Date(examData.endTime);
          if (now > end) {
            sendJson(res, 403, {
              success: false,
              error: `Jadwal pelaksanaan ujian telah berakhir pada: ${end.toLocaleString('id-ID')}`
            });
            return true;
          }
        }
      }

      // Check student attempts limit
      const maxAttempts = examData.maxAttempts || 1;
      const completedAttemptsCount = completedCountPerExam[targetExamDoc.id] || 0;
      if (!existingInProgressAttempt && completedAttemptsCount >= maxAttempts) {
        sendJson(res, 403, {
          success: false,
          error: `Anda sudah menyelesaikan ujian ini (${examData.title}). Batas pengerjaan (${maxAttempts} kali) telah terpenuhi.`
        });
        return true;
      }

      sendJson(res, 200, {
        success: true,
        student: {
          id: studentDoc.id,
          nis: studentData.nis,
          name: studentData.name,
          classId: studentData.classId,
          className: studentData.className
        },
        exam: {
          id: targetExamDoc.id,
          title: examData.title,
          code: examData.code,
          subjectId: examData.subjectId || '',
          subjectName: examData.subjectName,
          description: examData.description,
          durationMinutes: examData.durationMinutes,
          questionCount: (examData.selectedQuestionIds || examData.questionIds || []).length,
          selectedQuestionIds: examData.selectedQuestionIds || examData.questionIds || [],
          kkm: resolveValidKkm(examData.kkm),
          publishResults: examData.publishResults !== false
        },
        existingAttemptId: existingInProgressAttempt ? existingInProgressAttempt.id : null
      });
      return true;
    }

    // 4B. LIST EXAMS FOR LOGGED-IN STUDENT (LIVE SYNC WITH ADMIN -> DAFTAR UJIAN)
    if (url.startsWith('/api/student/exams') && req.method === 'GET') {
      const reqUrl = new URL(req.url || '/api/student/exams', 'http://localhost');
      const studentIdParam = reqUrl.searchParams.get('studentId') || '';

      // Load subjects for live subjectName resolution
      const subjectsMap = new Map<string, string>();
      try {
        const subSnap = await getDocs(collection(db, 'subjects'));
        subSnap.forEach(d => {
          const sData = d.data();
          if (sData?.name) subjectsMap.set(d.id, sData.name);
        });
      } catch {
        // Ignore non-fatal subject lookup error
      }

      // Load student attempts strictly for the logged-in studentIdParam
      const inProgressByExam: Record<string, any> = {};
      const completedCountMap: Record<string, number> = {};
      const latestCompletedByExam: Record<string, any> = {};

      if (studentIdParam) {
        const attemptsMap = new Map<string, any>();
        try {
          const attSnap = await getDocs(
            query(collection(db, 'attempts'), where('studentId', '==', studentIdParam))
          );
          attSnap.forEach(d => {
            const att = d.data();
            if (att.studentId === studentIdParam) {
              attemptsMap.set(d.id, { id: d.id, ...att });
            }
          });
        } catch {
          // Ignore non-fatal Firestore lookup
        }

        // Merge local attempts store fallback without duplicates and preserve newest answers
        try {
          const localAttempts = getAttemptsStore().filter(
            (a: any) => a.studentId === studentIdParam
          );
          for (const la of localAttempts) {
            const existing = attemptsMap.get(la.id);
            if (!existing) {
              attemptsMap.set(la.id, la);
            } else {
              const mergedAnswers = mergeAnswerMaps(existing.answers, la.answers);
              const existingDone = existing.status && existing.status !== 'IN_PROGRESS';
              const localDone = la.status && la.status !== 'IN_PROGRESS';
              const base = localDone && !existingDone ? la : existing;
              attemptsMap.set(la.id, {
                ...base,
                answers: mergedAnswers,
                answeredCount: Object.values(mergedAnswers).filter(
                  (a: any) => a && typeof a.answer === 'string' && a.answer.trim().length > 0
                ).length
              });
            }
          }
        } catch {
          // ignore
        }

        const nowMs = Date.now();
        const studentAttemptsList = Array.from(attemptsMap.values()).sort((a, b) => {
          const ta = new Date(a.updatedAt || a.lastActivityAt || a.startTime || 0).getTime();
          const tb = new Date(b.updatedAt || b.lastActivityAt || b.startTime || 0).getTime();
          return tb - ta;
        });

        for (const att of studentAttemptsList) {
          const exId = att.examId;
          if (!exId) continue;

          if (att.status === 'IN_PROGRESS') {
            const deadlineMs = att.deadlineTime ? new Date(att.deadlineTime).getTime() : 0;
            if (deadlineMs > 0 && nowMs >= deadlineMs) {
              // Automatically submit & grade expired attempt so student cannot re-enter expired session
              try {
                const finalized = await withAttemptLock(att.id, async () => {
                  const latest = (await loadMergedAttempt(att.id)) || att;
                  return finalizeAttemptSubmission(att.id, latest, true);
                });
                att.status = finalized.status;
                att.submittedAt = finalized.submittedAt;
                att.essayGraded = finalized.essayGraded;
                att.publishResults = finalized.publishResults;
                att.totalScore = finalized.totalScore;
                att.totalMaxWeight = finalized.totalMaxWeight;
                att.finalGrade = finalized.finalGrade;
                att.expiredReason = 'WAKTU_HABIS';
              } catch {
                // ignore if non-fatal
              }
            }
          }

          if (att.status === 'IN_PROGRESS') {
            if (!inProgressByExam[exId]) {
              const hasAnswerMap = att.answers && typeof att.answers === 'object';
              const answeredCount = hasAnswerMap
                ? Object.values(att.answers).filter(
                    (a: any) => a && typeof a.answer === 'string' && a.answer.trim().length > 0
                  ).length
                : typeof att.answeredCount === 'number'
                  ? att.answeredCount
                  : 0;
              inProgressByExam[exId] = {
                attemptId: att.id,
                startTime: att.startTime || null,
                deadlineTime: att.deadlineTime || null,
                serverTime: new Date().toISOString(),
                answeredCount,
                totalQuestions: att.totalQuestions || att.questionCount || 0,
                currentQuestionNumber: att.currentQuestionNumber || 1,
                connectionStatus: att.connectionStatus || 'ONLINE',
                lastActivityAt: att.lastActivityAt || att.updatedAt || null,
                lastHeartbeatAt: att.lastHeartbeatAt || att.updatedAt || null
              };
            }
          } else if (
            att.status === 'SUBMITTED' ||
            att.status === 'GRADED' ||
            att.status === 'COMPLETED'
          ) {
            completedCountMap[exId] = (completedCountMap[exId] || 0) + 1;
            const prev = latestCompletedByExam[exId];
            const attTime = new Date(att.submittedAt || att.updatedAt || att.startTime || 0).getTime();
            const prevTime = prev
              ? new Date(prev.submittedAt || prev.updatedAt || prev.startTime || 0).getTime()
              : -1;
            if (!prev || attTime >= prevTime) {
              latestCompletedByExam[exId] = att;
            }
          }
        }
      }

      const buildAttemptSummary = (examObj: any, examId: string) => {
        const att = latestCompletedByExam[examId];
        if (!att) return null;

        const isPendingEssay = att.essayGraded === false || (!!att.hasEssay && att.status === 'SUBMITTED');
        const isPublished =
          (examObj?.publishResults !== false) && (att.publishResults !== false);

        if (!isPublished || isPendingEssay) {
          return {
            attemptId: att.id,
            status: att.status,
            submittedAt: att.submittedAt || null,
            expiredReason: att.expiredReason || null,
            essayGraded: !isPendingEssay,
            publishResults: isPublished,
            totalScore: null,
            totalMaxWeight: null,
            finalGrade: null
          };
        }

        const totalScore =
          typeof att.totalScore === 'number'
            ? att.totalScore
            : typeof att.objectiveScore === 'number'
              ? att.objectiveScore
              : 0;
        const totalMaxWeight =
          typeof att.totalMaxWeight === 'number' && att.totalMaxWeight > 0
            ? att.totalMaxWeight
            : typeof examObj?.totalWeight === 'number' && examObj.totalWeight > 0
              ? examObj.totalWeight
              : 100;
        const finalGrade =
          typeof att.finalGrade === 'number'
            ? att.finalGrade
            : totalMaxWeight > 0
              ? Math.round((totalScore / totalMaxWeight) * 100 * 10) / 10
              : 0;

        return {
          attemptId: att.id,
          status: att.status,
          submittedAt: att.submittedAt || null,
          expiredReason: att.expiredReason || null,
          essayGraded: true,
          publishResults: true,
          totalScore,
          totalMaxWeight,
          finalGrade
        };
      };

      const examsList: any[] = [];
      try {
        const examsSnap = await getDocs(collection(db, 'exams'));
        examsSnap.forEach(d => {
          const ex = d.data();
          const qIds = ex.selectedQuestionIds || ex.questionIds || [];
          const resolvedSubjectName = (ex.subjectId && subjectsMap.get(ex.subjectId)) || ex.subjectName || 'Mata Pelajaran';
          examsList.push({
            id: d.id,
            title: ex.title || 'Ujian Tanpa Judul',
            code: ex.code || '',
            subjectId: ex.subjectId || '',
            subjectName: resolvedSubjectName,
            description: ex.description || '',
            durationMinutes: Number(ex.durationMinutes) || 60,
            questionCount: qIds.length > 0 ? qIds.length : (Number(ex.questionCount) || 0),
            selectedQuestionIds: qIds,
            kkm: resolveValidKkm(ex.kkm),
            totalWeight: typeof ex.totalWeight === 'number' ? ex.totalWeight : undefined,
            status: ex.status || 'DRAFT',
            allowedClassIds: ex.allowedClassIds || [],
            maxAttempts: Number(ex.maxAttempts) || 1,
            publishResults: ex.publishResults !== false,
            shuffleQuestions: !!ex.shuffleQuestions,
            shuffleOptions: !!ex.shuffleOptions,
            hasInProgressAttempt: !!inProgressByExam[d.id],
            inProgressAttempt: inProgressByExam[d.id] || null,
            completedAttempts: completedCountMap[d.id] || 0,
            latestResult: buildAttemptSummary(ex, d.id),
            createdAt: ex.createdAt || '',
            updatedAt: ex.updatedAt || ''
          });
        });
      } catch (err) {
        const adminStore = getAdminStore();
        (adminStore.exams || []).forEach((ex: any) => {
          const qIds = ex.selectedQuestionIds || ex.questionIds || [];
          examsList.push({
            id: ex.id,
            title: ex.title || 'Ujian Tanpa Judul',
            code: ex.code || '',
            subjectId: ex.subjectId || '',
            subjectName: ex.subjectName || 'Mata Pelajaran',
            description: ex.description || '',
            durationMinutes: Number(ex.durationMinutes) || 60,
            questionCount: qIds.length > 0 ? qIds.length : (Number(ex.questionCount) || 0),
            selectedQuestionIds: qIds,
            kkm: resolveValidKkm(ex.kkm),
            totalWeight: typeof ex.totalWeight === 'number' ? ex.totalWeight : undefined,
            status: ex.status || 'DRAFT',
            allowedClassIds: ex.allowedClassIds || [],
            maxAttempts: Number(ex.maxAttempts) || 1,
            publishResults: ex.publishResults !== false,
            shuffleQuestions: !!ex.shuffleQuestions,
            shuffleOptions: !!ex.shuffleOptions,
            hasInProgressAttempt: !!inProgressByExam[ex.id],
            inProgressAttempt: inProgressByExam[ex.id] || null,
            completedAttempts: completedCountMap[ex.id] || 0,
            latestResult: buildAttemptSummary(ex, ex.id),
            createdAt: ex.createdAt || '',
            updatedAt: ex.updatedAt || ''
          });
        });
      }

      examsList.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      sendJson(res, 200, { success: true, serverTime: new Date().toISOString(), exams: examsList });
      return true;
    }

    // 4C. SELECT & VALIDATE SPECIFIC EXAM FOR STUDENT
    if (url === '/api/student/select-exam' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { studentId, examId } = body;

      if (!studentId || !examId) {
        sendJson(res, 400, { error: 'studentId dan examId wajib diisi' });
        return true;
      }

      // Fetch exam
      let examData: any = null;
      try {
        const exSnap = await getDoc(doc(db, 'exams', examId));
        if (exSnap.exists()) examData = exSnap.data();
      } catch {
        // fallback below
      }
      if (!examData) {
        const adminStore = getAdminStore();
        examData = (adminStore.exams || []).find((e: any) => e.id === examId) || null;
      }
      if (!examData) {
        sendJson(res, 404, { error: 'Ujian tidak ditemukan dalam daftar ujian.' });
        return true;
      }

      // Enforce active status (must be ONGOING / Aktif)
      const isExamActive = examData.status === 'ONGOING' || examData.status === 'Aktif';
      if (!isExamActive) {
        sendJson(res, 403, {
          error: 'Ujian ini belum aktif atau telah ditutup oleh Admin/Guru. Silakan pilih ujian yang berstatus AKTIF.'
        });
        return true;
      }

      // Fetch student
      let studentData: any = null;
      try {
        const stSnap = await getDoc(doc(db, 'students', studentId));
        if (stSnap.exists()) studentData = stSnap.data();
      } catch {
        // fallback below
      }
      if (!studentData) {
        const localStudents = getStudentsStore();
        studentData = localStudents.find((s: any) => s.id === studentId || s.nis === studentId) || null;
      }
      if (!studentData) {
        sendJson(res, 404, { error: 'Data siswa tidak ditemukan.' });
        return true;
      }
      if (studentData.isActive === false) {
        sendJson(res, 403, { error: 'Akun siswa berstatus tidak aktif.' });
        return true;
      }

      // Check class eligibility
      if (examData.allowedClassIds && examData.allowedClassIds.length > 0) {
        if (!examData.allowedClassIds.includes(studentData.classId)) {
          sendJson(res, 403, {
            error: `Kelas Anda (${studentData.className || 'Tidak diketahui'}) tidak terdaftar untuk mengikuti ujian ini.`
          });
          return true;
        }
      }

      // Check attempts across Firestore + local store, auto-finalizing any expired IN_PROGRESS attempt
      let existingInProgressAttemptId: string | null = null;
      let completedCount = 0;
      const selectAttemptsMap = new Map<string, any>();

      try {
        const attSnap = await getDocs(
          query(collection(db, 'attempts'), where('studentId', '==', studentId), where('examId', '==', examId))
        );
        attSnap.forEach(d => {
          const att = d.data();
          if (att.studentId === studentId && att.examId === examId) {
            selectAttemptsMap.set(d.id, { id: d.id, ...att });
          }
        });
      } catch {
        // fallback below
      }

      try {
        const localAttempts = getAttemptsStore().filter(
          (a: any) => a.studentId === studentId && a.examId === examId
        );
        for (const la of localAttempts) {
          const existing = selectAttemptsMap.get(la.id);
          if (!existing) {
            selectAttemptsMap.set(la.id, la);
          } else {
            const mergedAnswers = mergeAnswerMaps(existing.answers, la.answers);
            const existingDone = existing.status && existing.status !== 'IN_PROGRESS';
            const localDone = la.status && la.status !== 'IN_PROGRESS';
            const base = localDone && !existingDone ? la : existing;
            selectAttemptsMap.set(la.id, { ...base, answers: mergedAnswers });
          }
        }
      } catch {
        // ignore
      }

      const selectNowMs = Date.now();
      const sortedSelectAttempts = Array.from(selectAttemptsMap.values()).sort((a, b) => {
        const ta = new Date(a.updatedAt || a.lastActivityAt || a.startTime || 0).getTime();
        const tb = new Date(b.updatedAt || b.lastActivityAt || b.startTime || 0).getTime();
        return tb - ta;
      });
      for (const att of sortedSelectAttempts) {
        if (att.status === 'IN_PROGRESS') {
          const deadlineMs = att.deadlineTime ? new Date(att.deadlineTime).getTime() : 0;
          if (deadlineMs > 0 && selectNowMs >= deadlineMs) {
            try {
              const finalized = await withAttemptLock(att.id, async () => {
                const latest = (await loadMergedAttempt(att.id)) || att;
                return finalizeAttemptSubmission(att.id, latest, true);
              });
              att.status = finalized.status;
            } catch {
              // ignore
            }
          }
        }

        if (att.status === 'IN_PROGRESS' && !existingInProgressAttemptId) {
          existingInProgressAttemptId = att.id;
        } else if (att.status === 'SUBMITTED' || att.status === 'GRADED' || att.status === 'COMPLETED') {
          completedCount += 1;
        }
      }

      const maxAttempts = Number(examData.maxAttempts) || 1;
      if (!existingInProgressAttemptId && completedCount >= maxAttempts) {
        sendJson(res, 403, {
          error: `Anda sudah menyelesaikan ujian "${examData.title}". Batas pengerjaan (${maxAttempts} kali) telah terpenuhi.`
        });
        return true;
      }

      // Resolve live subjectName
      let resolvedSubjectName = examData.subjectName || 'Mata Pelajaran';
      if (examData.subjectId) {
        try {
          const subSnap = await getDoc(doc(db, 'subjects', examData.subjectId));
          if (subSnap.exists() && subSnap.data()?.name) {
            resolvedSubjectName = subSnap.data().name;
          }
        } catch {
          // ignore
        }
      }

      const qIds = examData.selectedQuestionIds || examData.questionIds || [];
      sendJson(res, 200, {
        success: true,
        exam: {
          id: examId,
          title: examData.title || 'Ujian CBT',
          code: examData.code || '',
          subjectId: examData.subjectId || '',
          subjectName: resolvedSubjectName,
          description: examData.description || '',
          durationMinutes: Number(examData.durationMinutes) || 60,
          questionCount: qIds.length > 0 ? qIds.length : (Number(examData.questionCount) || 0),
          selectedQuestionIds: qIds,
          kkm: resolveValidKkm(examData.kkm),
          publishResults: examData.publishResults !== false,
          maxAttempts,
          status: examData.status,
          shuffleQuestions: !!examData.shuffleQuestions,
          shuffleOptions: !!examData.shuffleOptions
        },
        existingAttemptId: existingInProgressAttemptId
      });
      return true;
    }

    // 5. START / RESUME EXAM
    if (url === '/api/student/start-exam' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { studentId, examId } = body;

      if (!studentId || !examId) {
        sendJson(res, 400, { error: 'studentId dan examId wajib diisi' });
        return true;
      }

      // Retrieve exam from Firestore or fallback
      let examData: any = null;
      try {
        const examSnap = await getDoc(doc(db, 'exams', examId));
        if (examSnap.exists()) {
          examData = examSnap.data();
        }
      } catch (e) {
        console.warn('Firestore getDoc exam notice:', e);
      }

      if (!examData) {
        const adminStore = getAdminStore();
        const foundExam = (adminStore.exams || []).find((e: any) => e.id === examId);
        if (foundExam) {
          examData = foundExam;
        }
      }

      if (!examData) {
        sendJson(res, 404, { error: 'Ujian tidak ditemukan atau telah diarsipkan' });
        return true;
      }

      // Security check: exam MUST be active (ONGOING / Aktif)
      const isExamActive = examData.status === 'ONGOING' || examData.status === 'Aktif';
      if (!isExamActive) {
        sendJson(res, 403, {
          error: 'Ujian ini berstatus BELUM AKTIF atau sudah ditutup. Anda tidak dapat memulai ujian ini.'
        });
        return true;
      }

      // Retrieve student from Firestore or fallback store
      let studentData: any = null;
      try {
        const studentSnap = await getDoc(doc(db, 'students', studentId));
        if (studentSnap.exists()) {
          studentData = studentSnap.data();
        }
      } catch (e) {
        console.warn('Firestore getDoc student notice:', e);
      }

      if (!studentData) {
        const localStudents = getStudentsStore();
        const found = localStudents.find((s: any) => s.id === studentId || s.nis === studentId);
        if (found) {
          studentData = found;
        }
      }

      if (!studentData) {
        sendJson(res, 404, { error: 'Data siswa tidak ditemukan' });
        return true;
      }

      if (studentData.isActive === false) {
        sendJson(res, 403, { error: 'Akun siswa berstatus tidak aktif. Silakan hubungi guru.' });
        return true;
      }

      // Security check: student's class must be allowed
      if (examData.allowedClassIds && examData.allowedClassIds.length > 0) {
        if (!examData.allowedClassIds.includes(studentData.classId)) {
          sendJson(res, 403, {
            error: `Kelas Anda (${studentData.className || 'Tidak diketahui'}) tidak terdaftar untuk mengikuti ujian ini.`
          });
          return true;
        }
      }

      // Serialize start/resume per (studentId, examId) to prevent duplicate IN_PROGRESS attempts
      const startResolution = await withAttemptLock(`start:${studentId}:${examId}`, async () => {
        let resolvedAttemptId = '';
        let resolvedAttemptData: any = null;
        let completedCount = 0;
        const serverNowInner = new Date();

        const mergedExamAttempts = new Map<string, any>();
        try {
          const attemptsQuery = query(
            collection(db, 'attempts'),
            where('examId', '==', examId),
            where('studentId', '==', studentId)
          );
          const existingSnap = await getDocs(attemptsQuery);
          existingSnap.forEach(existingDoc => {
            const d = existingDoc.data();
            if (d.studentId === studentId) {
              mergedExamAttempts.set(existingDoc.id, { id: existingDoc.id, ...d });
            }
          });
        } catch {
          // Fallback to local attempts store
        }

        const localAttemptsList = getAttemptsStore().filter(
          (a: any) => a.examId === examId && a.studentId === studentId
        );
        for (const la of localAttemptsList) {
          const existing = mergedExamAttempts.get(la.id);
          if (!existing) {
            mergedExamAttempts.set(la.id, la);
          } else {
            const mergedAnswers = mergeAnswerMaps(existing.answers, la.answers);
            const existingDone = existing.status && existing.status !== 'IN_PROGRESS';
            const localDone = la.status && la.status !== 'IN_PROGRESS';
            const base = localDone && !existingDone ? la : existing;
            mergedExamAttempts.set(la.id, { ...base, answers: mergedAnswers });
          }
        }

        const sortedStartAttempts = Array.from(mergedExamAttempts.values()).sort((a, b) => {
          const ta = new Date(a.updatedAt || a.lastActivityAt || a.startTime || 0).getTime();
          const tb = new Date(b.updatedAt || b.lastActivityAt || b.startTime || 0).getTime();
          return tb - ta;
        });

        for (const att of sortedStartAttempts) {
          if (att.status === 'IN_PROGRESS' && !resolvedAttemptId) {
            resolvedAttemptId = att.id;
            resolvedAttemptData = att;
          } else if (att.status === 'SUBMITTED' || att.status === 'GRADED' || att.status === 'COMPLETED') {
            completedCount += 1;
          }
        }

        // If resuming an IN_PROGRESS attempt whose server deadline has already passed, auto-finalize immediately
        if (resolvedAttemptId && resolvedAttemptData?.deadlineTime) {
          const deadlineMs = new Date(resolvedAttemptData.deadlineTime).getTime();
          if (deadlineMs > 0 && serverNowInner.getTime() >= deadlineMs) {
            const finalizedResult = await withAttemptLock(resolvedAttemptId, async () => {
              const latest = (await loadMergedAttempt(resolvedAttemptId)) || resolvedAttemptData;
              return finalizeAttemptSubmission(resolvedAttemptId, latest, true);
            });
            return {
              kind: 'EXPIRED' as const,
              status: 200,
              body: {
                success: true,
                timeExpired: true,
                attemptId: resolvedAttemptId,
                examTitle: examData.title,
                subjectName: examData.subjectName,
                kkm: finalizedResult.kkm,
                publishResults: finalizedResult.publishResults,
                result: finalizedResult
              }
            };
          }
        }

        // Enforce maxAttempts if starting a brand-new attempt
        const maxAttempts = Number(examData.maxAttempts) || 1;
        if (!resolvedAttemptId && completedCount >= maxAttempts) {
          return {
            kind: 'ERROR' as const,
            status: 403,
            body: {
              alreadyCompleted: true,
              error: `Anda sudah menyelesaikan ujian "${examData.title}". Batas pengerjaan (${maxAttempts} kali) telah terpenuhi.`
            }
          };
        }

        // Extract target questions configured specifically by Admin for this exam
        const targetQuestionIds: string[] = examData.selectedQuestionIds || examData.questionIds || [];
        if (targetQuestionIds.length === 0) {
          return {
            kind: 'ERROR' as const,
            status: 400,
            body: { error: 'Belum ada butir soal yang ditautkan ke ujian ini. Silakan hubungi Admin/Guru.' }
          };
        }

        // Resolve live subjectName
        let liveSubjectName = examData.subjectName || 'Mata Pelajaran';
        if (examData.subjectId) {
          try {
            const subSnap = await getDoc(doc(db, 'subjects', examData.subjectId));
            if (subSnap.exists() && subSnap.data()?.name) {
              liveSubjectName = subSnap.data().name;
            }
          } catch {
            // ignore
          }
        }

        // Determine question ordering:
        // If resuming attempt with an existing stored order, reuse it to avoid shifting questions on reload.
        // Otherwise, respect examData.shuffleQuestions setting (shuffle if true, preserve Admin order if false).
        let orderedQuestionIdsInner: string[] = [];
        const isResumingInner = !!resolvedAttemptId;
        if (resolvedAttemptData && resolvedAttemptData.questionOrder && Array.isArray(resolvedAttemptData.questionOrder) && resolvedAttemptData.questionOrder.length > 0) {
          orderedQuestionIdsInner = resolvedAttemptData.questionOrder;
        } else if (resolvedAttemptData && resolvedAttemptData.questionIds && Array.isArray(resolvedAttemptData.questionIds) && resolvedAttemptData.questionIds.length > 0) {
          orderedQuestionIdsInner = resolvedAttemptData.questionIds;
        } else {
          if (examData.shuffleQuestions) {
            orderedQuestionIdsInner = shuffleArray([...targetQuestionIds]);
          } else {
            orderedQuestionIdsInner = [...targetQuestionIds];
          }
        }

        if (!resolvedAttemptId) {
          // Create new attempt
          const durationMs = (Number(examData.durationMinutes) || 60) * 60 * 1000;
          let deadline = new Date(serverNowInner.getTime() + durationMs);

          if (examData.endTime) {
            const hardEnd = new Date(examData.endTime);
            if (!isNaN(hardEnd.getTime()) && hardEnd > serverNowInner && hardEnd < deadline) {
              deadline = hardEnd;
            }
          }

          const newAttemptPayload = {
            examId,
            examTitle: examData.title,
            subjectName: liveSubjectName,
            studentId,
            studentNis: studentData.nis,
            studentName: studentData.name,
            classId: studentData.classId || 'cls-6a',
            className: studentData.className || 'Kelas 6-A',
            startTime: serverNowInner.toISOString(),
            deadlineTime: deadline.toISOString(),
            status: 'IN_PROGRESS',
            answers: {},
            objectiveScore: 0,
            manualScore: 0,
            totalScore: 0,
            finalGrade: 0,
            essayGraded: false,
            questionIds: orderedQuestionIdsInner,
            questionOrder: orderedQuestionIdsInner,
            totalQuestions: orderedQuestionIdsInner.length,
            answeredCount: 0,
            violationCount: 0,
            connectionStatus: 'ONLINE',
            currentQuestionNumber: 1,
            lastHeartbeatAt: serverNowInner.toISOString(),
            lastActivityAt: serverNowInner.toISOString(),
            lastActivityDescription: 'Siswa mulai mengerjakan ujian.',
            updatedAt: serverNowInner.toISOString()
          };

          try {
            const newDoc = await addDoc(collection(db, 'attempts'), newAttemptPayload);
            resolvedAttemptId = newDoc.id;
          } catch (e) {
            console.warn('Firestore addDoc attempt fallback to local store:', e);
            resolvedAttemptId = 'att-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
          }

          resolvedAttemptData = { id: resolvedAttemptId, ...newAttemptPayload };
          upsertLocalAttempt(resolvedAttemptData);
        } else {
          const resumePatch: Record<string, any> = {
            connectionStatus: 'ONLINE',
            lastHeartbeatAt: serverNowInner.toISOString(),
            updatedAt: serverNowInner.toISOString()
          };
          if (!resolvedAttemptData.questionOrder) {
            resolvedAttemptData.questionOrder = orderedQuestionIdsInner;
            resolvedAttemptData.questionIds = orderedQuestionIdsInner;
            resolvedAttemptData.totalQuestions = orderedQuestionIdsInner.length;
            resumePatch.questionOrder = orderedQuestionIdsInner;
            resumePatch.questionIds = orderedQuestionIdsInner;
            resumePatch.totalQuestions = orderedQuestionIdsInner.length;
          }
          const updatedResumedDoc = { ...resolvedAttemptData, ...resumePatch, id: resolvedAttemptId };
          try {
            await updateDoc(doc(db, 'attempts', resolvedAttemptId), resumePatch);
          } catch {
            try {
              await setDoc(doc(db, 'attempts', resolvedAttemptId), updatedResumedDoc, { merge: true });
            } catch {
              // ignore
            }
          }
          resolvedAttemptData = updatedResumedDoc;
          upsertLocalAttempt(resolvedAttemptData);
        }

        return {
          kind: 'READY' as const,
          attemptId: resolvedAttemptId,
          attemptData: resolvedAttemptData,
          orderedQuestionIds: orderedQuestionIdsInner,
          isResumingAttempt: isResumingInner,
          serverNow: serverNowInner
        };
      });

      if (startResolution.kind !== 'READY') {
        sendJson(res, startResolution.status, startResolution.body);
        return true;
      }

      const { attemptId, attemptData, orderedQuestionIds, isResumingAttempt, serverNow } = startResolution;

      // Fetch ONLY the questions matching orderedQuestionIds (sanitized for student)
      const sanitizedQuestions: any[] = [];
      const localQuestions = getQuestionsStore();

      for (const qId of orderedQuestionIds) {
        let q: any = null;
        try {
          const qSnap = await getDoc(doc(db, 'questions', qId));
          if (qSnap.exists()) {
            q = { id: qSnap.id, ...qSnap.data() };
          }
        } catch {
          // Ignore
        }

        if (!q) {
          q = localQuestions.find(item => item.id === qId);
        }

        if (!q) {
          const adminStore = getAdminStore();
          q = (adminStore.questions || []).find((item: any) => item.id === qId);
        }

        if (q) {
          sanitizedQuestions.push({
            id: q.id || qId,
            type: q.type,
            questionText: q.questionText,
            imageUrl: q.imageUrl || (q.driveFileId ? `/api/drive/image/${q.driveFileId}` : null),
            driveFileId: q.driveFileId || null,
            weight: Number(q.weight) || 10,
            options: q.options
              ? examData.shuffleOptions
                ? deterministicShuffleArray([...q.options], `${attemptId}:${q.id || qId}`)
                : q.options
              : [],
            statements: q.statements
              ? q.statements.map((s: any) => ({
                  key: s.key,
                  text: s.text,
                  score: Number(s.score) || 0
                }))
              : undefined
          });
        }
      }

      sendJson(res, 200, {
        success: true,
        resumed: isResumingAttempt,
        attemptId,
        startTime: attemptData.startTime,
        deadlineTime: attemptData.deadlineTime,
        serverTime: serverNow.toISOString(),
        attemptUpdatedAt: attemptData.lastActivityAt || attemptData.updatedAt || attemptData.startTime || null,
        currentQuestionNumber: Number(attemptData.currentQuestionNumber) || 1,
        answers: attemptData.answers || {},
        questions: sanitizedQuestions
      });
      return true;
    }

    // 6. AUTOSAVE STUDENT ANSWER (SINGLE OR BATCH, SERIALIZED, CONFLICT-SAFE)
    if (url === '/api/student/save-answer' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { attemptId, studentId, questionId, answer, isFlagged, pendingAnswers, clientUpdatedAt, questionNumber } = body || {};

      if (!attemptId) {
        sendJson(res, 400, { error: 'attemptId wajib diisi' });
        return true;
      }

      const incomingItems: Array<{
        questionId: string;
        answer: string;
        isFlagged: boolean;
        clientUpdatedAt?: string;
      }> = Array.isArray(pendingAnswers) && pendingAnswers.length > 0
        ? pendingAnswers
            .filter((item: any) => item && typeof item.questionId === 'string' && item.questionId.trim())
            .map((item: any) => ({
              questionId: String(item.questionId).trim(),
              answer: String(item.answer ?? ''),
              isFlagged: !!item.isFlagged,
              clientUpdatedAt: item.clientUpdatedAt ? String(item.clientUpdatedAt) : undefined
            }))
        : questionId
          ? [
              {
                questionId: String(questionId).trim(),
                answer: String(answer ?? ''),
                isFlagged: !!isFlagged,
                clientUpdatedAt: clientUpdatedAt ? String(clientUpdatedAt) : undefined
              }
            ]
          : [];

      if (incomingItems.length === 0) {
        sendJson(res, 400, { error: 'questionId atau pendingAnswers wajib diisi' });
        return true;
      }

      const saveResult = await withAttemptLock(String(attemptId), async () => {
        const currentAttempt = await loadMergedAttempt(String(attemptId));
        if (!currentAttempt) {
          return { status: 404, body: { success: false, error: 'Sesi ujian (attempt) tidak ditemukan' } };
        }

        if (studentId && currentAttempt.studentId && String(studentId) !== String(currentAttempt.studentId)) {
          return {
            status: 403,
            body: { success: false, error: 'Anda tidak memiliki akses untuk mengubah jawaban sesi ujian siswa lain.' }
          };
        }

        if (currentAttempt.status !== 'IN_PROGRESS') {
          return {
            status: 409,
            body: {
              success: false,
              alreadySubmitted: true,
              error: 'Ujian sudah dikumpulkan atau selesai sehingga jawaban tidak dapat diubah lagi.'
            }
          };
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const deadlineMs = currentAttempt.deadlineTime ? new Date(currentAttempt.deadlineTime).getTime() : 0;
        if (deadlineMs > 0 && now.getTime() > deadlineMs + 15_000) {
          return {
            status: 409,
            body: {
              success: false,
              timeExpired: true,
              error: 'Waktu ujian telah habis.'
            }
          };
        }

        const answers = { ...(currentAttempt.answers || {}) };
        const firestorePatch: Record<string, any> = {};
        const savedQuestionIds: string[] = [];

        for (const item of incomingItems) {
          const existing = answers[item.questionId];
          const existingTs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
          const clientTs = item.clientUpdatedAt ? new Date(item.clientUpdatedAt).getTime() : now.getTime();
          const effectiveTs = !isNaN(clientTs) && clientTs > 0 ? Math.min(clientTs, now.getTime()) : now.getTime();

          // Conflict guard: never let an older queued item overwrite a strictly newer server answer
          if (existing && existingTs > effectiveTs) {
            savedQuestionIds.push(item.questionId);
            continue;
          }

          const updatedEntry = {
            questionId: item.questionId,
            answer: item.answer,
            isFlagged: item.isFlagged,
            updatedAt: new Date(Math.max(effectiveTs, existingTs)).toISOString()
          };
          answers[item.questionId] = updatedEntry;
          firestorePatch[`answers.${item.questionId}`] = updatedEntry;
          savedQuestionIds.push(item.questionId);
        }

        const answeredCount = Object.values(answers).filter(
          (a: any) => a && typeof a.answer === 'string' && a.answer.trim().length > 0
        ).length;

        firestorePatch.answeredCount = answeredCount;
        firestorePatch.connectionStatus = 'ONLINE';
        firestorePatch.lastHeartbeatAt = nowIso;
        firestorePatch.updatedAt = nowIso;
        if (typeof questionNumber === 'number' && questionNumber >= 1) {
          firestorePatch.currentQuestionNumber = questionNumber;
        }

        const mergedLocalRecord = {
          ...currentAttempt,
          id: String(attemptId),
          answers,
          answeredCount,
          connectionStatus: 'ONLINE',
          lastHeartbeatAt: nowIso,
          currentQuestionNumber:
            typeof questionNumber === 'number' && questionNumber >= 1
              ? questionNumber
              : currentAttempt.currentQuestionNumber || 1,
          updatedAt: nowIso
        };

        // Update Firestore with dot-notation so concurrent saves on different questions never clobber.
        // If attempt doc does not exist in Firestore yet, self-heal with setDoc(..., { merge: true }).
        try {
          await updateDoc(doc(db, 'attempts', String(attemptId)), firestorePatch);
        } catch {
          try {
            await setDoc(doc(db, 'attempts', String(attemptId)), mergedLocalRecord, { merge: true });
          } catch (fsErr) {
            console.warn('Firestore save-answer fallback warning:', fsErr);
          }
        }

        upsertLocalAttempt(mergedLocalRecord);

        return {
          status: 200,
          body: {
            success: true,
            answeredCount,
            savedQuestionIds,
            savedAt: nowIso,
            serverTime: nowIso
          }
        };
      });

      sendJson(res, saveResult.status, saveResult.body);
      return true;
    }

    // 7. SUBMIT EXAM & AUTO-GRADE OBJECTIVE QUESTIONS (INCLUDING PGK)
    if (url === '/api/student/submit-exam' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { attemptId, studentId, isAutoExpire, finalAnswers } = body || {};

      if (!attemptId) {
        sendJson(res, 400, { error: 'attemptId wajib diisi' });
        return true;
      }

      const submitOutcome = await withAttemptLock(String(attemptId), async () => {
        const attempt = await loadMergedAttempt(String(attemptId));
        if (!attempt) {
          return { status: 404, body: { error: 'Attempt tidak ditemukan' } };
        }
        if (studentId && attempt.studentId && String(studentId) !== String(attempt.studentId)) {
          return { status: 403, body: { error: 'Anda tidak memiliki akses untuk mengumpulkan ujian siswa lain.' } };
        }

        // Merge any last-moment finalAnswers snapshot if still IN_PROGRESS
        if (attempt.status === 'IN_PROGRESS' && finalAnswers && typeof finalAnswers === 'object') {
          attempt.answers = mergeAnswerMaps(attempt.answers, finalAnswers);
        }

        const result = await finalizeAttemptSubmission(String(attemptId), attempt, !!isAutoExpire);
        if (result.alreadySubmitted) {
          return {
            status: 200,
            body: {
              ...result,
              message: 'Ujian sudah pernah dikumpulkan'
            }
          };
        }
        return { status: 200, body: result };
      });

      sendJson(res, submitOutcome.status, submitOutcome.body);
      return true;
    }

    // 7A. AUTHORITATIVE STUDENT EXAM RESULT LOOKUP FOR PDF REPORT
    if (url.startsWith('/api/student/attempt-result') && req.method === 'GET') {
      const reqUrl = new URL(req.url || '/api/student/attempt-result', 'http://localhost');
      const attemptIdParam = String(reqUrl.searchParams.get('attemptId') || '').trim();
      const studentIdParam = String(reqUrl.searchParams.get('studentId') || '').trim();
      const examIdParam = String(reqUrl.searchParams.get('examId') || '').trim();

      if (!studentIdParam || (!attemptIdParam && !examIdParam)) {
        sendJson(res, 400, {
          success: false,
          error: 'Parameter studentId dan attemptId wajib diisi.'
        });
        return true;
      }

      let attempt: any = null;
      let resolvedAttemptId = attemptIdParam;

      if (attemptIdParam) {
        try {
          const attSnap = await getDoc(doc(db, 'attempts', attemptIdParam));
          if (attSnap.exists()) {
            attempt = { id: attSnap.id, ...attSnap.data() };
          }
        } catch {
          // fallback below
        }

        if (!attempt) {
          const localAttempts = getAttemptsStore();
          attempt = localAttempts.find((a: any) => a.id === attemptIdParam) || null;
        }
      } else if (examIdParam) {
        // Fallback lookup by studentId + examId for legacy completed sessions
        const candidates: any[] = [];
        try {
          const snap = await getDocs(
            query(
              collection(db, 'attempts'),
              where('studentId', '==', studentIdParam),
              where('examId', '==', examIdParam)
            )
          );
          snap.forEach(d => candidates.push({ id: d.id, ...d.data() }));
        } catch {
          // fallback below
        }
        const localAttempts = getAttemptsStore().filter(
          (a: any) => a.studentId === studentIdParam && a.examId === examIdParam
        );
        for (const la of localAttempts) {
          if (!candidates.some(c => c.id === la.id)) candidates.push(la);
        }
        candidates.sort((a, b) => {
          const ta = new Date(a.submittedAt || a.updatedAt || a.startTime || 0).getTime();
          const tb = new Date(b.submittedAt || b.updatedAt || b.startTime || 0).getTime();
          return tb - ta;
        });
        attempt = candidates.find(a => a.status !== 'IN_PROGRESS') || candidates[0] || null;
        if (attempt) resolvedAttemptId = attempt.id;
      }

      if (!attempt) {
        sendJson(res, 404, {
          success: false,
          error: 'Data hasil ujian tidak ditemukan di database.'
        });
        return true;
      }

      // Strict ownership check: student can ONLY download their own exam result
      if (attempt.studentId !== studentIdParam) {
        sendJson(res, 403, {
          success: false,
          error: 'Akses ditolak: Anda hanya diperbolehkan mengunduh hasil ujian milik sendiri.'
        });
        return true;
      }

      // Verify exam completion & finalized grading
      if (attempt.status === 'IN_PROGRESS') {
        sendJson(res, 400, {
          success: false,
          error: 'Ujian masih berlangsung. Laporan hasil hanya tersedia setelah ujian dikumpulkan.'
        });
        return true;
      }

      const isEssayGraded = attempt.essayGraded !== false && !(attempt.hasEssay && attempt.status === 'SUBMITTED');
      if (!isEssayGraded) {
        sendJson(res, 400, {
          success: false,
          error: 'Proses penilaian soal uraian belum selesai. PDF hasil ujian belum dapat diunduh.'
        });
        return true;
      }

      // Fetch authoritative exam document
      let examData: any = null;
      try {
        const exSnap = await getDoc(doc(db, 'exams', attempt.examId));
        if (exSnap.exists()) examData = { id: exSnap.id, ...exSnap.data() };
      } catch {
        // fallback below
      }
      if (!examData) {
        const adminStore = getAdminStore();
        examData = (adminStore.exams || []).find((e: any) => e.id === attempt.examId) || null;
      }

      const isPublished =
        (examData ? examData.publishResults !== false : true) && attempt.publishResults !== false;
      if (!isPublished) {
        sendJson(res, 403, {
          success: false,
          error: 'Hasil ujian ini diatur tidak dipublikasikan langsung oleh sekolah.'
        });
        return true;
      }

      // Fetch authoritative student record
      let studentData: any = null;
      try {
        const stSnap = await getDoc(doc(db, 'students', attempt.studentId));
        if (stSnap.exists()) studentData = { id: stSnap.id, ...stSnap.data() };
      } catch {
        // fallback
      }
      if (!studentData) {
        const adminStore = getAdminStore();
        studentData = (adminStore.students || []).find((s: any) => s.id === attempt.studentId) || null;
      }

      // Resolve authoritative subject name
      let subjectName = examData?.subjectName || attempt.subjectName || 'Mata Pelajaran';
      if (examData?.subjectId) {
        try {
          const subSnap = await getDoc(doc(db, 'subjects', examData.subjectId));
          if (subSnap.exists() && subSnap.data()?.name) {
            subjectName = subSnap.data().name;
          }
        } catch {
          // ignore
        }
      }

      const questionCount = Number(attempt.questionCount || attempt.totalQuestions || examData?.questionCount || 0);
      const correctCount = typeof attempt.correctCount === 'number' ? attempt.correctCount : 0;
      const unansweredCount =
        typeof attempt.unansweredCount === 'number'
          ? attempt.unansweredCount
          : typeof attempt.answeredCount === 'number'
            ? Math.max(0, questionCount - attempt.answeredCount)
            : 0;
      const wrongCount =
        typeof attempt.wrongCount === 'number'
          ? attempt.wrongCount
          : Math.max(0, questionCount - correctCount - unansweredCount);

      const totalScore =
        typeof attempt.totalScore === 'number'
          ? attempt.totalScore
          : typeof attempt.objectiveScore === 'number'
            ? attempt.objectiveScore
            : 0;
      const totalMaxWeight =
        typeof attempt.totalMaxWeight === 'number' && attempt.totalMaxWeight > 0
          ? attempt.totalMaxWeight
          : typeof examData?.totalWeight === 'number' && examData.totalWeight > 0
            ? examData.totalWeight
            : 100;
      const finalGrade =
        typeof attempt.finalGrade === 'number'
          ? attempt.finalGrade
          : totalMaxWeight > 0
            ? Math.round((totalScore / totalMaxWeight) * 100 * 10) / 10
            : 0;
      const kkm = resolveValidKkm(examData?.kkm);
      const kkmEval = evaluateKkmServer(finalGrade, kkm);

      sendJson(res, 200, {
        success: true,
        result: {
          attemptId: resolvedAttemptId,
          studentId: attempt.studentId,
          studentName: studentData?.name || attempt.studentName || 'Siswa',
          studentNis: studentData?.nis || attempt.studentNis || '-',
          className: studentData?.className || attempt.className || '-',
          examId: attempt.examId,
          examTitle: examData?.title || attempt.examTitle || 'Ujian CBT',
          subjectName,
          startTime: attempt.startTime || null,
          submittedAt: attempt.submittedAt || null,
          questionCount,
          correctCount,
          wrongCount,
          unansweredCount,
          totalScore,
          totalMaxWeight,
          finalGrade,
          kkm,
          isPassed: kkmEval.isPassed,
          kkmStatus: kkmEval.statusLabel,
          status: attempt.status,
          essayGraded: isEssayGraded,
          publishResults: isPublished
        }
      });
      return true;
    }

    // 7B. STUDENT MONITORING EVENT (REAL-TIME ACTIVITY & VIOLATION TRACKING)
    if (url === '/api/student/monitoring-event' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const eventsList = Array.isArray(body?.events) ? body.events : [body];

      const results: any[] = [];
      let latestViolationCount = 0;

      for (const evt of eventsList) {
        if (!evt || !evt.attemptId) continue;
        const r = await processSingleMonitoringEvent(evt);
        results.push(r);
        if (typeof r.violationCount === 'number') {
          latestViolationCount = r.violationCount;
        }
      }

      sendJson(res, 200, {
        success: true,
        processed: results.length,
        violationCount: latestViolationCount,
        results
      });
      return true;
    }

    // 7C. STUDENT MONITORING HEARTBEAT (CONNECTION & PROGRESS)
    if (url === '/api/student/monitoring-heartbeat' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { attemptId, studentId, currentQuestionNumber, answeredCount, connectionStatus } = body || {};

      if (!attemptId) {
        sendJson(res, 400, { success: false, error: 'attemptId wajib diisi' });
        return true;
      }

      const hbOutcome = await withAttemptLock(attemptId, async () => {
        const existing = await loadMergedAttempt(attemptId);
        if (!existing) {
          return { status: 404, payload: { success: false, error: 'Sesi ujian tidak ditemukan.' } };
        }
        if (studentId && existing.studentId && existing.studentId !== studentId) {
          return { status: 403, payload: { success: false, error: 'Akses ditolak: sesi bukan milik siswa ini.' } };
        }

        const nowIso = new Date().toISOString();
        if (existing.status !== 'IN_PROGRESS') {
          return {
            status: 200,
            payload: { success: true, alreadySubmitted: true, serverTime: nowIso }
          };
        }

        const patch: Record<string, any> = {
          lastHeartbeatAt: nowIso,
          connectionStatus: connectionStatus || 'ONLINE',
          updatedAt: nowIso
        };
        if (typeof currentQuestionNumber === 'number' && currentQuestionNumber >= 1) {
          patch.currentQuestionNumber = currentQuestionNumber;
        }
        if (typeof answeredCount === 'number' && answeredCount >= 0) {
          patch.answeredCount = answeredCount;
        }

        const updatedHbRecord = {
          ...existing,
          ...patch,
          id: attemptId
        };

        try {
          await updateDoc(doc(db, 'attempts', attemptId), patch);
        } catch {
          try {
            await setDoc(doc(db, 'attempts', attemptId), updatedHbRecord, { merge: true });
          } catch {
            // ignore non-fatal Firestore error; local store updated below
          }
        }

        upsertLocalAttempt(updatedHbRecord);

        return { status: 200, payload: { success: true, serverTime: nowIso } };
      });

      sendJson(res, hbOutcome.status, hbOutcome.payload);
      return true;
    }

    // 7D. ADMIN MONITORING DATA & LOGS FALLBACK
    if (url === '/api/admin/monitoring' && req.method === 'GET') {
      const attemptsMap = new Map<string, any>();
      getAttemptsStore().forEach(a => attemptsMap.set(a.id, a));
      try {
        const snap = await getDocs(collection(db, 'attempts'));
        snap.forEach(d => attemptsMap.set(d.id, { id: d.id, ...d.data() }));
      } catch {
        // fallback to local
      }
      sendJson(res, 200, {
        success: true,
        attempts: Array.from(attemptsMap.values())
      });
      return true;
    }

    if (url === '/api/admin/monitoring/logs' && req.method === 'GET') {
      const queryPart = rawUrl.includes('?') ? rawUrl.split('?')[1] : '';
      const params = new URLSearchParams(queryPart);
      const attemptIdFilter = params.get('attemptId') || '';

      const logsMap = new Map<string, any>();
      getMonitoringStore()
        .filter(l => !attemptIdFilter || l.attemptId === attemptIdFilter)
        .forEach(l => logsMap.set(l.id, l));

      try {
        const qLogs = attemptIdFilter
          ? query(collection(db, 'monitoringLogs'), where('attemptId', '==', attemptIdFilter))
          : collection(db, 'monitoringLogs');
        const snap = await getDocs(qLogs);
        snap.forEach(d => logsMap.set(d.id, { id: d.id, ...d.data() }));
      } catch {
        // fallback
      }

      const sortedLogs = Array.from(logsMap.values()).sort(
        (a, b) => new Date(a.occurredAt || a.createdAt || 0).getTime() - new Date(b.occurredAt || b.createdAt || 0).getTime()
      );
      sendJson(res, 200, { success: true, logs: sortedLogs });
      return true;
    }

    // 8. ADMIN ESSAY CORRECTION
    if (url === '/api/admin/grade-essay' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { attemptId, feedbacks } = body;

      if (!attemptId || !feedbacks) {
        sendJson(res, 400, { success: false, error: 'attemptId dan feedbacks wajib diisi' });
        return true;
      }

      let attempt: any = null;
      let attemptRef: any = null;
      try {
        attemptRef = doc(db, 'attempts', attemptId);
        const attemptSnap = await getDoc(attemptRef);
        if (attemptSnap.exists()) {
          attempt = attemptSnap.data();
        }
      } catch (e) {
        // Fallback to local store
      }

      if (!attempt) {
        const local = getAttemptsStore();
        attempt = local.find((a: any) => a.id === attemptId);
      }

      if (!attempt) {
        sendJson(res, 404, { success: false, error: 'Attempt tidak ditemukan' });
        return true;
      }

      let manualScore = 0;

      // Sum validated manual scores
      for (const [qId, fb] of Object.entries<any>(feedbacks)) {
        manualScore += Number(fb.score) || 0;
      }

      const totalScore = (Number(attempt.objectiveScore) || 0) + manualScore;
      const totalMax = Number(attempt.totalMaxWeight) || 100;
      const finalGrade = totalMax > 0 ? Math.round((totalScore / totalMax) * 100 * 100) / 100 : 0;

      const updateData = {
        manualScore,
        totalScore,
        finalGrade,
        essayFeedbacks: feedbacks,
        essayGraded: true,
        status: 'GRADED',
        updatedAt: new Date().toISOString()
      };

      try {
        if (attemptRef) {
          await updateDoc(attemptRef, updateData);
        }
      } catch (e) {
        // Fallback handled
      }

      // Sync local attempts store
      const localAttempts = getAttemptsStore();
      const localIdx = localAttempts.findIndex((a: any) => a.id === attemptId);
      if (localIdx >= 0) {
        localAttempts[localIdx] = { ...localAttempts[localIdx], ...updateData };
        saveAttemptsStore(localAttempts);
      }

      let examKkm: number | null = null;
      try {
        if (attempt.examId) {
          const exSnap = await getDoc(doc(db, 'exams', attempt.examId));
          if (exSnap.exists()) examKkm = resolveValidKkm(exSnap.data()?.kkm);
        }
      } catch {
        // fallback below
      }
      if (examKkm === null && attempt.examId) {
        const adminStore = getAdminStore();
        const foundEx = (adminStore.exams || []).find((e: any) => e.id === attempt.examId);
        if (foundEx) examKkm = resolveValidKkm(foundEx.kkm);
      }
      const kkmEval = evaluateKkmServer(finalGrade, examKkm);

      await logAudit('ESSAY_GRADED', `Koreksi uraian attempt ${attemptId} oleh admin`, 'admin');

      sendJson(res, 200, {
        success: true,
        manualScore,
        totalScore,
        finalGrade,
        kkm: examKkm,
        isPassed: kkmEval.isPassed,
        kkmStatus: kkmEval.statusLabel
      });
      return true;
    }

    // 9. BULK QUESTION IMPORT
    if (url === '/api/admin/bulk-import-questions' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { questions, defaultSubjectId, defaultSubjectName, defaultGradeLevel } = body;

      if (!Array.isArray(questions) || questions.length === 0) {
        sendJson(res, 400, { success: false, error: 'Daftar soal kosong atau format tidak valid' });
        return true;
      }

      let successCount = 0;
      let errorCount = 0;
      const errors: { row: number; reason: string }[] = [];

      for (let i = 0; i < questions.length; i++) {
        const row = questions[i];
        const rowNum = i + 1;

        if (!row.questionText || String(row.questionText).trim().length === 0) {
          errors.push({ row: rowNum, reason: 'Teks pertanyaan kosong' });
          errorCount++;
          continue;
        }

        let type = (row.type || 'MULTIPLE_CHOICE').toUpperCase();
        if (type === 'PGK') type = 'COMPLEX_MULTIPLE_CHOICE';

        if (!['MULTIPLE_CHOICE', 'COMPLEX_MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER', 'ESSAY'].includes(type)) {
          errors.push({ row: rowNum, reason: `Tipe soal tidak valid: ${type}` });
          errorCount++;
          continue;
        }

        const weight = Number(row.weight) || 10;
        let options = row.options;

        if ((type === 'MULTIPLE_CHOICE' || type === 'COMPLEX_MULTIPLE_CHOICE') && (!options || options.length < 2)) {
          // Parse options if provided as optA, optB, optC, optD
          options = [
            { key: 'A', text: row.optA || row.optionA || 'Pilihan A' },
            { key: 'B', text: row.optB || row.optionB || 'Pilihan B' },
            { key: 'C', text: row.optC || row.optionC || '' },
            { key: 'D', text: row.optD || row.optionD || '' }
          ].filter(o => o.text && o.text.trim().length > 0);
        } else if (type === 'TRUE_FALSE' && (!options || options.length === 0)) {
          options = [
            { key: 'TRUE', text: 'Benar' },
            { key: 'FALSE', text: 'Salah' }
          ];
        }

        let correctAnswers: string[] | undefined = undefined;
        if (type === 'COMPLEX_MULTIPLE_CHOICE') {
          if (Array.isArray(row.correctAnswers)) {
            correctAnswers = row.correctAnswers.map((x: any) => String(x).trim().toUpperCase());
          } else if (row.correctAnswer) {
            correctAnswers = String(row.correctAnswer).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
          } else {
            correctAnswers = ['A'];
          }
        }

        const acceptedAnswers = Array.isArray(row.acceptedAnswers)
          ? row.acceptedAnswers
          : (typeof row.acceptedAnswers === 'string' && row.acceptedAnswers.trim()
              ? row.acceptedAnswers.split(',').map((s: string) => s.trim())
              : undefined);

        const newQ = {
          questionNumber: row.questionNumber || row.nomorSoal || undefined,
          subjectId: row.subjectId || defaultSubjectId || '',
          subjectName: row.subjectName || defaultSubjectName || 'Umum',
          gradeLevel: Number(row.gradeLevel) || Number(defaultGradeLevel) || 6,
          type,
          questionText: String(row.questionText).trim(),
          options: options || [],
          imageUrl: row.imageUrl || '',
          weight,
          correctAnswer: String(row.correctAnswer || (correctAnswers ? correctAnswers.join(', ') : '')).trim().toUpperCase(),
          correctAnswers,
          acceptedAnswers,
          rubric: row.rubric || '',
          optionWeights: row.optionWeights || undefined,
          pgkMethod: row.pgkMethod || 'ALL_OR_NOTHING',
          penaltyWrongChoice: Number(row.penaltyWrongChoice) || 0,
          explanation: row.explanation || '',
          status: 'ACTIVE',
          createdAt: new Date().toISOString()
        };

        const persistentId = 'q-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7) + '-' + (i + 1);
        const storedQ = stripUndefinedDeep({
          ...newQ,
          id: persistentId,
          firestoreDocId: persistentId,
          storedId: persistentId
        });
        const localList = getQuestionsStore();
        localList.unshift(storedQ);
        saveQuestionsStore(localList);

        try {
          await setDoc(doc(db, 'questions', persistentId), storedQ);
        } catch (e) {
          console.warn('Firestore bulk import setDoc notice:', e);
        }
        successCount++;
      }

      await logAudit('IMPORT_QUESTIONS', `Import massal: ${successCount} berhasil, ${errorCount} gagal`, 'admin');

      sendJson(res, 200, {
        success: true,
        successCount,
        errorCount,
        errors
      });
      return true;
    }

    // 10. BULK STUDENT IMPORT
    if (url === '/api/admin/bulk-import-students' && req.method === 'POST') {
      if (currentAdminSession?.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses ke fitur ini' });
        return true;
      }

      const body = await parseJsonBody(req);
      const { students } = body;

      if (!Array.isArray(students) || students.length === 0) {
        sendJson(res, 400, { success: false, error: 'Daftar siswa kosong' });
        return true;
      }

      let successCount = 0;
      let errorCount = 0;
      const errors: { row: number; nis?: string; name?: string; reason: string }[] = [];
      const importedStudents: any[] = [];

      // Load existing classes from Firestore to validate Kelas strictly
      const classesList: { id: string; name: string }[] = [];
      try {
        const classesSnap = await getDocs(collection(db, 'classes'));
        classesSnap.forEach(d => {
          const cData = d.data();
          if (cData?.name) {
            classesList.push({ id: d.id, name: String(cData.name) });
          }
        });
      } catch (e) {
        console.warn('Bulk import classes lookup notice:', e);
      }

      const normalizeClassKey = (val: string) =>
        String(val || '').trim().toLowerCase().replace(/[-\s_]+/g, '');

      const resolveClassServer = (rawClassName: string, rawClassId?: string) => {
        if (rawClassId) {
          const byId = classesList.find(c => c.id === String(rawClassId).trim());
          if (byId) return byId;
        }
        const clean = String(rawClassName || '').trim();
        if (!clean) return null;
        const exact = classesList.find(c => c.name.trim().toLowerCase() === clean.toLowerCase());
        if (exact) return exact;
        const norm = normalizeClassKey(clean);
        const matches = classesList.filter(c => normalizeClassKey(c.name) === norm);
        return matches.length === 1 ? matches[0] : null;
      };

      // Build existing NIS set from Firestore (primary source of truth); fall back to local store only if Firestore is unreachable
      const existingNisSet = new Set<string>();
      let firestoreReadOk = false;
      try {
        const existingStudents = await getDocs(collection(db, 'students'));
        existingStudents.forEach(d => {
          const data = d.data();
          if (data?.isDeleted === true) return;
          if (data?.nis !== undefined && data?.nis !== null) {
            const nisNorm = String(data.nis).trim().toLowerCase();
            if (nisNorm) existingNisSet.add(nisNorm);
          }
        });
        firestoreReadOk = true;
      } catch (e) {
        console.warn('Firestore existing students lookup notice:', e);
      }

      const localStudents = getStudentsStore();
      if (!firestoreReadOk) {
        for (const ls of localStudents) {
          if (ls?.isDeleted === true) continue;
          if (ls?.nis) existingNisSet.add(String(ls.nis).trim().toLowerCase());
        }
      }

      const seenInPayload = new Map<string, number>();

      for (let i = 0; i < students.length; i++) {
        const row = students[i] || {};
        const rowNum =
          typeof row.rowNumber === 'number' && Number.isFinite(row.rowNumber) && row.rowNumber > 0
            ? row.rowNumber
            : i + 2;

        const nis = String(row.nis ?? '').trim();
        const name = String(row.name ?? '').trim();
        const rawClass = String(row.className ?? row.rawClassName ?? '').trim();
        const rawPassword = String(row.password ?? '').trim();

        const rowErrors: string[] = [];

        if (!nis) {
          rowErrors.push('NIS tidak boleh kosong');
        } else {
          const nisLower = nis.toLowerCase();
          const prevRow = seenInPayload.get(nisLower);
          if (prevRow !== undefined) {
            rowErrors.push(`NIS "${nis}" duplikat di dalam file (baris ${prevRow})`);
          } else {
            seenInPayload.set(nisLower, rowNum);
          }
          if (existingNisSet.has(nisLower)) {
            rowErrors.push(`NIS "${nis}" sudah terdaftar di database`);
          }
        }

        if (!name) {
          rowErrors.push('Nama Lengkap Siswa tidak boleh kosong');
        }

        const matchedClass = resolveClassServer(rawClass, row.classId);
        if (!rawClass && !row.classId) {
          rowErrors.push('Kelas tidak boleh kosong');
        } else if (classesList.length > 0 && !matchedClass) {
          rowErrors.push(`Kelas "${rawClass}" tidak ditemukan di Data Kelas`);
        }

        let resolvedGender: 'L' | 'P' | null = null;
        if (row.rawGender !== undefined) {
          const gStr = String(row.rawGender || '').trim().toLowerCase();
          if (gStr === 'laki-laki') resolvedGender = 'L';
          else if (gStr === 'perempuan') resolvedGender = 'P';
        } else {
          const gStr = String(row.gender || '').trim().toLowerCase();
          if (gStr === 'laki-laki' || gStr === 'l') resolvedGender = 'L';
          else if (gStr === 'perempuan' || gStr === 'p') resolvedGender = 'P';
        }
        if (!resolvedGender) {
          rowErrors.push('Kolom L/P harus diisi "Laki-laki" atau "Perempuan"');
        }

        if (!rawPassword) {
          rowErrors.push('Password tidak boleh kosong');
        }

        let resolvedIsActive: boolean | null = null;
        if (row.rawStatus !== undefined) {
          const sStr = String(row.rawStatus || '').trim().toLowerCase();
          if (sStr === 'aktif') resolvedIsActive = true;
          else if (sStr === 'nonaktif') resolvedIsActive = false;
        } else if (typeof row.isActive === 'boolean') {
          resolvedIsActive = row.isActive;
        } else if (row.status !== undefined) {
          const sStr = String(row.status || '').trim().toLowerCase();
          if (sStr === 'aktif') resolvedIsActive = true;
          else if (sStr === 'nonaktif') resolvedIsActive = false;
        }
        if (resolvedIsActive === null) {
          rowErrors.push('Status harus diisi "Aktif" atau "Nonaktif"');
        }

        if (rowErrors.length > 0 || !resolvedGender || resolvedIsActive === null) {
          errors.push({
            row: rowNum,
            nis: nis || undefined,
            name: name || undefined,
            reason: rowErrors.join('; ')
          });
          errorCount++;
          continue;
        }

        const nowIso = new Date().toISOString();
        const finalClassId = matchedClass?.id || String(row.classId || '').trim();
        const finalClassName = matchedClass?.name || rawClass;
        const passwordHash = hashPassword(rawPassword);
        const encryptedPassword = encryptStudentPassword(rawPassword);

        // Store hashed password + server-side AES-256-GCM encrypted password (zero plaintext)
        const studentDocData = {
          nis,
          name,
          classId: finalClassId,
          className: finalClassName,
          gender: resolvedGender,
          passwordHash,
          encryptedPassword,
          role: 'STUDENT',
          isActive: resolvedIsActive,
          createdAt: nowIso
        };

        let createdId = '';
        try {
          const docRef = await addDoc(collection(db, 'students'), studentDocData);
          createdId = docRef.id;
        } catch (fsErr: any) {
          console.error(`Firestore bulk student write error for NIS ${nis}:`, fsErr?.message || fsErr);
          errors.push({
            row: rowNum,
            nis,
            name,
            reason: `Gagal menyimpan ke database Firestore: ${fsErr?.message || 'Koneksi database bermasalah'}`
          });
          errorCount++;
          continue;
        }

        const storedRecord = {
          id: createdId,
          ...studentDocData
        };
        localStudents.push(storedRecord);
        importedStudents.push(formatStudentForAdminResponse(storedRecord, true));
        existingNisSet.add(nis.toLowerCase());
        successCount++;
      }

      if (successCount > 0) {
        saveStudentsStore(localStudents);
      }

      await logAudit(
        'IMPORT_STUDENTS',
        `Import massal siswa: ${successCount} berhasil, ${errorCount} gagal`,
        currentAdminSession?.username || 'admin'
      );

      sendJson(res, 200, {
        success: true,
        totalCount: students.length,
        successCount,
        errorCount,
        errors,
        importedStudents
      });
      return true;
    }

    // 11. EXPORT RESULTS TO SAFE CSV
    if (url.startsWith('/api/admin/export-csv') && req.method === 'GET') {
      const urlObj = new URL(rawUrl, 'http://localhost');
      const examId = urlObj.searchParams.get('examId');

      let attemptItems: any[] = [];
      try {
        let attemptsQuery = collection(db, 'attempts');
        let attemptsSnap;

        if (examId) {
          attemptsSnap = await getDocs(query(attemptsQuery, where('examId', '==', examId)));
        } else {
          attemptsSnap = await getDocs(attemptsQuery);
        }
        attemptsSnap.forEach(d => {
          attemptItems.push(d.data());
        });
      } catch (e) {
        // Fallback to local store
      }

      if (attemptItems.length === 0) {
        const local = getAttemptsStore();
        attemptItems = examId ? local.filter((a: any) => a.examId === examId) : local;
      }

      // Resolve per-exam KKM map so each attempt is evaluated against its own exam ID
      const examKkmMap = new Map<string, number | null>();
      try {
        const examsSnap = await getDocs(collection(db, 'exams'));
        examsSnap.forEach(d => {
          examKkmMap.set(d.id, resolveValidKkm(d.data()?.kkm));
        });
      } catch {
        // fallback below
      }
      try {
        const adminStore = getAdminStore();
        (adminStore.exams || []).forEach((ex: any) => {
          if (!examKkmMap.has(ex.id)) {
            examKkmMap.set(ex.id, resolveValidKkm(ex.kkm));
          }
        });
      } catch {
        // ignore
      }

      const headers = [
        'No',
        'NIS',
        'Nama Siswa',
        'Kelas',
        'Judul Ujian',
        'Mata Pelajaran',
        'Waktu Mulai',
        'Waktu Selesai',
        'Status',
        'Terjawab',
        'Jawaban Benar',
        'Jawaban Salah',
        'Tidak Dijawab',
        'Skor Objektif',
        'Skor Uraian',
        'Total Skor Diperoleh',
        'Total Skor Maksimal',
        'Nilai Akhir (0-100)',
        'Nilai KKM',
        'Status KKM',
        'Status Koreksi'
      ];

      const rows: string[] = [headers.join(',')];
      let counter = 1;

      attemptItems.forEach(att => {
        const totalScoreVal = att.totalScore ?? ((att.objectiveScore ?? 0) + (att.manualScore ?? 0));
        const totalMaxVal = att.totalMaxWeight || 100;
        const examKkm = examKkmMap.get(att.examId) ?? null;
        const kkmEval = evaluateKkmServer(
          att.status === 'GRADED' ? (att.finalGrade ?? 0) : null,
          examKkm
        );
        const row = [
          sanitizeCsvCell(counter++),
          sanitizeCsvCell(att.studentNis),
          sanitizeCsvCell(att.studentName),
          sanitizeCsvCell(att.className),
          sanitizeCsvCell(att.examTitle),
          sanitizeCsvCell(att.subjectName),
          sanitizeCsvCell(att.startTime ? new Date(att.startTime).toLocaleString('id-ID') : ''),
          sanitizeCsvCell(att.submittedAt ? new Date(att.submittedAt).toLocaleString('id-ID') : ''),
          sanitizeCsvCell(att.status),
          sanitizeCsvCell(`${att.answeredCount || 0}/${att.totalQuestions || 0}`),
          sanitizeCsvCell(att.correctCount ?? '-'),
          sanitizeCsvCell(att.wrongCount ?? '-'),
          sanitizeCsvCell(att.unansweredCount ?? '-'),
          sanitizeCsvCell(att.objectiveScore ?? 0),
          sanitizeCsvCell(att.manualScore ?? 0),
          sanitizeCsvCell(totalScoreVal),
          sanitizeCsvCell(totalMaxVal),
          sanitizeCsvCell(att.finalGrade ?? 0),
          sanitizeCsvCell(examKkm !== null ? examKkm : 'Belum Diatur'),
          sanitizeCsvCell(att.status === 'GRADED' ? kkmEval.statusLabel : 'Menunggu'),
          sanitizeCsvCell(att.essayGraded ? 'Sudah Dikoreksi' : 'Menunggu Koreksi')
        ];
        rows.push(row.join(','));
      });

      const csvContent = '\uFEFF' + rows.join('\r\n'); // UTF-8 BOM for Excel
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="Rekap_Nilai_CBT_${examId || 'Semua'}_${Date.now()}.csv"`);
      res.end(csvContent);
      return true;
    }

    // 12. GOOGLE ADMIN AUTH SYNCHRONIZATION
    if (url === '/api/auth/google-admin' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const { uid, email, displayName } = body;

      if (!uid || !email) {
        sendJson(res, 400, { error: 'UID dan Email wajib diisi' });
        return true;
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const store = ensureInitialAdmins();

      // Verify if email is authorized as admin (project owner, school admin domain, or registered in store)
      const isOwner =
        cleanEmail === 'kunheryppg2023@gmail.com' ||
        cleanEmail.endsWith('@sdntanjungrejo2.sch.id') ||
        !!store[cleanEmail] ||
        !!store[uid];

      if (!isOwner) {
        sendJson(res, 403, {
          error: `Akun Google (${cleanEmail}) belum terdaftar sebagai Administrator CBT SDN Tanjungrejo 2.`
        });
        return true;
      }

      // Persist / update admin profile in trusted server store
      const username = cleanEmail.split('@')[0];
      const existing = store[cleanEmail] || {};
      store[cleanEmail] = {
        ...existing,
        uid,
        username,
        email: cleanEmail,
        displayName: displayName || existing.displayName || 'Administrator ' + username,
        role: 'ADMIN',
        adminRole: 'ADMIN_UTAMA',
        isActive: true,
        isDefaultPassword: false,
        sessionVersion: Number(existing.sessionVersion) || 1,
        createdAt: existing.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      saveAdminStore(store);

      // Generate trusted session token
      const sessionToken = issueAdminSessionToken(store[cleanEmail]);

      await logAudit('GOOGLE_ADMIN_LOGIN', `Admin Google ${cleanEmail} berhasil login`, cleanEmail);

      sendJson(res, 200, {
        success: true,
        token: sessionToken,
        user: {
          uid,
          username,
          displayName: store[cleanEmail].displayName,
          email: cleanEmail,
          role: 'ADMIN',
          adminRole: 'ADMIN_UTAMA',
          isActive: true,
          isDefaultPassword: false
        }
      });
      return true;
    }

    // 12B. SECONDARY ADMIN MANAGEMENT (ADMIN UTAMA ONLY)
    if (url === '/api/admin/secondary-admins' || url.startsWith('/api/admin/secondary-admins/')) {
      if (!currentAdminSession || currentAdminSession.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses ke fitur ini' });
        return true;
      }

      const store = ensureInitialAdmins();
      const pathParts = url.split('/').filter(Boolean);
      const targetId = pathParts.length >= 4 ? decodeURIComponent(pathParts.slice(3).join('/')) : '';

      if (req.method === 'GET') {
        await syncSecondaryAdminsFromFirestore(store);
        const list = Object.entries(store)
          .filter(([key, val]) => key !== '__meta' && val && typeof val === 'object' && resolveRecordAdminRole(val) === 'ADMIN_KEDUA')
          .map(([key, val]) => sanitizeSecondaryAdmin(key, val));
        sendJson(res, 200, { success: true, accounts: list });
        return true;
      }

      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        const cleanUsername = String(body.username || '').trim().toLowerCase();
        const rawPassword = String(body.password || '');
        const cleanDisplayName = String(body.displayName || 'Admin Kedua CBT').trim();
        const isActive = body.isActive !== false;

        if (!cleanUsername || !/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
          sendJson(res, 400, { success: false, error: 'Username minimal 3 karakter (huruf kecil, angka, titik, garis bawah, atau hubung).' });
          return true;
        }
        if (cleanUsername === 'admin' || cleanUsername === '__meta') {
          sendJson(res, 400, { success: false, error: 'Username tersebut khusus untuk Admin Utama.' });
          return true;
        }
        if (findAdminInStore(store, cleanUsername) || (await isUsernameTakenInFirestore(cleanUsername))) {
          sendJson(res, 409, { success: false, error: `Username "${cleanUsername}" sudah digunakan.` });
          return true;
        }
        if (rawPassword.length < 8) {
          sendJson(res, 400, { success: false, error: 'Password minimal 8 karakter.' });
          return true;
        }

        const newUid = !store.admin2 && cleanUsername === 'admin2'
          ? 'admin2'
          : `admin2_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const nowIso = new Date().toISOString();
        // Force role ADMIN & adminRole ADMIN_KEDUA regardless of client payload
        const newRecord = {
          uid: newUid,
          username: cleanUsername,
          email: `${cleanUsername}@sdntanjungrejo2.sch.id`,
          displayName: cleanDisplayName || 'Admin Kedua CBT',
          passwordHash: hashPassword(rawPassword),
          role: 'ADMIN',
          adminRole: 'ADMIN_KEDUA',
          isActive,
          isDefaultPassword: false,
          sessionVersion: 1,
          createdAt: nowIso,
          updatedAt: nowIso
        };

        store[newUid] = newRecord;
        store.__meta = { ...(store.__meta || {}), admin2Seeded: true };
        saveAdminStore(store);
        await syncAdminRecordToFirestore(newRecord);
        await logAudit('CREATE_SECONDARY_ADMIN', `Membuat akun Admin Kedua: ${cleanUsername}`, currentAdminSession?.username || 'admin');

        sendJson(res, 201, {
          success: true,
          message: 'Akun Admin Kedua berhasil dibuat',
          account: sanitizeSecondaryAdmin(newUid, newRecord)
        });
        return true;
      }

      if (req.method === 'PUT' || req.method === 'PATCH') {
        const body = await parseJsonBody(req);
        const lookupId = targetId || String(body.uid || body.id || body.username || '').trim();
        let matched = findAdminInStore(store, lookupId);

        if (!matched && lookupId) {
          const fsFound = await findAdminInFirestore(lookupId);
          if (fsFound) {
            const uidKey = String(fsFound.uid || lookupId);
            store[uidKey] = {
              ...fsFound,
              uid: uidKey,
              adminRole: resolveRecordAdminRole(fsFound)
            };
            matched = { key: uidKey, record: store[uidKey] };
          }
        }

        if (!matched) {
          sendJson(res, 404, { success: false, error: 'Akun Admin Kedua tidak ditemukan' });
          return true;
        }
        if (resolveRecordAdminRole(matched.record) !== 'ADMIN_KEDUA') {
          sendJson(res, 403, { success: false, error: 'Akun Admin Utama tidak boleh diubah melalui menu ini' });
          return true;
        }
        if (body.adminRole && body.adminRole !== 'ADMIN_KEDUA') {
          sendJson(res, 403, { success: false, error: 'Hak akses Admin Kedua tidak dapat dinaikkan menjadi Admin Utama' });
          return true;
        }

        const record = matched.record;
        let shouldRevokeSessions = false;

        if (body.username !== undefined) {
          const nextUsername = String(body.username).trim().toLowerCase();
          if (!nextUsername || !/^[a-z0-9._-]{3,32}$/.test(nextUsername)) {
            sendJson(res, 400, { success: false, error: 'Username minimal 3 karakter (huruf kecil, angka, titik, garis bawah, atau hubung).' });
            return true;
          }
          if (nextUsername === 'admin' || nextUsername === '__meta') {
            sendJson(res, 400, { success: false, error: 'Username tersebut tidak diizinkan.' });
            return true;
          }
          const collision = findAdminInStore(store, nextUsername);
          const fsCollision = await isUsernameTakenInFirestore(nextUsername, String(record.uid || matched.key));
          if ((collision && collision.key !== matched.key) || fsCollision) {
            sendJson(res, 409, { success: false, error: `Username "${nextUsername}" sudah digunakan.` });
            return true;
          }
          if (nextUsername !== String(record.username).toLowerCase()) {
            record.username = nextUsername;
            record.email = `${nextUsername}@sdntanjungrejo2.sch.id`;
            shouldRevokeSessions = true;
          }
        }

        if (body.displayName !== undefined) {
          const nextDisplay = String(body.displayName).trim();
          if (nextDisplay) record.displayName = nextDisplay;
        }

        if (body.newPassword !== undefined && String(body.newPassword).length > 0) {
          const nextPass = String(body.newPassword);
          if (nextPass.length < 8) {
            sendJson(res, 400, { success: false, error: 'Password baru minimal 8 karakter' });
            return true;
          }
          record.passwordHash = hashPassword(nextPass);
          record.isDefaultPassword = false;
          shouldRevokeSessions = true;
        }

        if (typeof body.isActive === 'boolean') {
          if (record.isActive !== body.isActive && !body.isActive) {
            shouldRevokeSessions = true;
          }
          record.isActive = body.isActive;
        }

        if (shouldRevokeSessions) {
          record.sessionVersion = (Number(record.sessionVersion) || 1) + 1;
          revokeSessionsForAdmin(record.uid || matched.key);
          revokeSessionsForAdmin(record.username);
        }

        record.updatedAt = new Date().toISOString();
        store[matched.key] = record;
        saveAdminStore(store);
        await syncAdminRecordToFirestore(record);

        await logAudit(
          'UPDATE_SECONDARY_ADMIN',
          `Memperbarui akun Admin Kedua (${record.username}) — status ${record.isActive ? 'Aktif' : 'Nonaktif'}`,
          currentAdminSession?.username || 'admin'
        );

        sendJson(res, 200, {
          success: true,
          message: 'Akun Admin Kedua berhasil diperbarui',
          account: sanitizeSecondaryAdmin(matched.key, record)
        });
        return true;
      }

      if (req.method === 'DELETE') {
        const urlObj = new URL(rawUrl, 'http://localhost');
        const body = await parseJsonBody(req).catch(() => ({}));
        const lookupId = targetId || urlObj.searchParams.get('id') || urlObj.searchParams.get('uid') || String(body.uid || body.id || '').trim();
        let matched = findAdminInStore(store, lookupId);

        if (!matched && lookupId) {
          const fsFound = await findAdminInFirestore(lookupId);
          if (fsFound) {
            const uidKey = String(fsFound.uid || lookupId);
            store[uidKey] = {
              ...fsFound,
              uid: uidKey,
              adminRole: resolveRecordAdminRole(fsFound)
            };
            matched = { key: uidKey, record: store[uidKey] };
          }
        }

        if (!matched) {
          sendJson(res, 404, { success: false, error: 'Akun Admin Kedua tidak ditemukan' });
          return true;
        }
        if (resolveRecordAdminRole(matched.record) !== 'ADMIN_KEDUA') {
          sendJson(res, 403, { success: false, error: 'Akun Admin Utama tidak dapat dihapus' });
          return true;
        }

        const deletedUsername = matched.record.username;
        const deletedUid = matched.record.uid || matched.key;
        revokeSessionsForAdmin(deletedUid);
        revokeSessionsForAdmin(deletedUsername);

        delete store[matched.key];
        store.__meta = { ...(store.__meta || {}), admin2Seeded: true };
        saveAdminStore(store);

        try {
          await deleteDoc(doc(db, 'admins', String(deletedUid)));
        } catch {
          // non-fatal
        }

        await logAudit('DELETE_SECONDARY_ADMIN', `Menghapus akun Admin Kedua: ${deletedUsername}`, currentAdminSession?.username || 'admin');

        sendJson(res, 200, {
          success: true,
          message: `Akun Admin Kedua (${deletedUsername}) berhasil dihapus`
        });
        return true;
      }
    }

    // 13. TRUSTED SERVER-SIDE QUESTIONS API (FULL CRUD & SECURE SERVER STORE)
    if (url === '/api/admin/questions' || url.startsWith('/api/admin/questions/')) {
      const urlObj = new URL(rawUrl, 'http://localhost');
      const pathParts = url.split('/').filter(Boolean);
      const pathQuestionId = pathParts.length >= 4 ? decodeURIComponent(pathParts.slice(3).join('/')) : '';

      if (req.method === 'GET') {
        const syncParam = urlObj.searchParams.get('sync');
        let list = getQuestionsStore();
        if (syncParam === 'true' || list.length === 0) {
          list = await syncQuestionsStoreWithFirestore();
        }
        list.sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        sendJson(res, 200, { success: true, questions: list });
        return true;
      }

      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        const validation = validateAndSanitizeQuestionPayload(body, false);
        if (!validation.ok) {
          sendJson(res, 400, { success: false, error: validation.error });
          return true;
        }

        const persistentId =
          body.id && String(body.id).trim()
            ? String(body.id).trim()
            : 'q-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);

        const newQ: Record<string, any> = stripUndefinedDeep<Record<string, any>>({
          ...validation.data,
          id: persistentId,
          firestoreDocId: persistentId,
          storedId: persistentId,
          createdAt: body.createdAt || validation.data.createdAt || new Date().toISOString()
        });

        let firestoreSynced = false;
        let firestoreError = '';
        try {
          await setDoc(doc(db, 'questions', persistentId), newQ);
          firestoreSynced = true;
        } catch (e: any) {
          firestoreError = e?.message || String(e);
          console.warn('Firestore setDoc error on question creation:', firestoreError);
        }

        const list = getQuestionsStore().filter(
          (q: any) => q && q.id !== persistentId && q.firestoreDocId !== persistentId
        );
        list.unshift(newQ);
        saveQuestionsStore(list);

        await logAudit('ADD_QUESTION', `Tambah soal baru: ${String(newQ.questionText || '').replace(/<[^>]*>/g, ' ').trim().substring(0, 40)}`, 'admin');
        sendJson(res, 201, {
          success: true,
          question: newQ,
          firestoreSynced,
          firestoreError: firestoreSynced ? undefined : firestoreError
        });
        return true;
      }

      if (req.method === 'PUT') {
        const body = await parseJsonBody(req);
        const targetId = String(body.id || body.firestoreDocId || body.storedId || pathQuestionId || '').trim();
        if (!targetId) {
          sendJson(res, 400, { success: false, error: 'ID soal wajib disertakan' });
          return true;
        }

        const list = getQuestionsStore();
        const index = list.findIndex(
          q => q.id === targetId || q.firestoreDocId === targetId || q.storedId === targetId
        );

        let existingDoc = index >= 0 ? list[index] : null;
        if (!existingDoc) {
          try {
            const fsSnap = await getDoc(doc(db, 'questions', targetId));
            if (fsSnap.exists()) {
              existingDoc = { id: fsSnap.id, ...fsSnap.data() };
            }
          } catch {
            // ignore
          }
        }

        if (!existingDoc) {
          sendJson(res, 404, { success: false, error: 'Soal tidak ditemukan di bank soal' });
          return true;
        }

        const mergedRaw = { ...existingDoc, ...body };
        const validation = validateAndSanitizeQuestionPayload(mergedRaw, true);
        if (!validation.ok) {
          sendJson(res, 400, { success: false, error: validation.error });
          return true;
        }

        const updatedQ = stripUndefinedDeep({
          ...existingDoc,
          ...validation.data,
          id: existingDoc.id || targetId,
          firestoreDocId: existingDoc.firestoreDocId || targetId,
          storedId: existingDoc.storedId || targetId,
          createdAt: existingDoc.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });

        let firestoreSynced = false;
        let firestoreError = '';
        try {
          await setDoc(doc(db, 'questions', updatedQ.id), updatedQ, { merge: true });
          firestoreSynced = true;
        } catch (e: any) {
          firestoreError = e?.message || String(e);
          console.warn('Firestore setDoc error on question edit:', firestoreError);
        }

        if (index >= 0) {
          list[index] = updatedQ;
        } else {
          list.unshift(updatedQ);
        }
        saveQuestionsStore(list);

        await logAudit('EDIT_QUESTION', `Ubah soal ID: ${targetId}`, 'admin');
        sendJson(res, 200, {
          success: true,
          question: updatedQ,
          firestoreSynced,
          firestoreError: firestoreSynced ? undefined : firestoreError
        });
        return true;
      }

      if (req.method === 'DELETE') {
        const body = await parseJsonBody(req).catch(() => ({}));
        const qId = urlObj.searchParams.get('id') || body.id || pathQuestionId;
        const firestoreDocId = urlObj.searchParams.get('firestoreDocId') || body.firestoreDocId;
        const storedId = urlObj.searchParams.get('storedId') || body.storedId;

        if (!qId && !firestoreDocId && !storedId) {
          sendJson(res, 400, { success: false, error: 'ID soal wajib disertakan' });
          return true;
        }

        const idsToDelete = new Set<string>();
        if (qId && String(qId).trim()) idsToDelete.add(String(qId).trim());
        if (firestoreDocId && String(firestoreDocId).trim()) idsToDelete.add(String(firestoreDocId).trim());
        if (storedId && String(storedId).trim()) idsToDelete.add(String(storedId).trim());

        // 1. Identify matching records in local store (collect all alias IDs and weight before removing)
        const currentList = getQuestionsStore();
        let deletedWeight = 0;
        let deletedFromLocalCount = 0;
        const filtered = currentList.filter(q => {
          if (!q) return false;
          const match =
            idsToDelete.has(String(q.id)) ||
            (q.firestoreDocId && idsToDelete.has(String(q.firestoreDocId))) ||
            (q.storedId && idsToDelete.has(String(q.storedId)));
          if (match) {
            deletedFromLocalCount++;
            if (typeof q.weight === 'number' && !isNaN(q.weight)) {
              deletedWeight = Math.max(deletedWeight, q.weight);
            }
            if (q.id) idsToDelete.add(String(q.id).trim());
            if (q.firestoreDocId) idsToDelete.add(String(q.firestoreDocId).trim());
            if (q.storedId) idsToDelete.add(String(q.storedId).trim());
            return false;
          }
          return true;
        });

        if (deletedFromLocalCount > 0) {
          saveQuestionsStore(filtered);
        }

        // 2. Authoritative deletion in Firestore
        let deletedFromFirestoreCount = 0;
        const firestoreErrors: string[] = [];
        const deletedDocPaths = new Set<string>();

        for (const id of Array.from(idsToDelete)) {
          try {
            const docRef = doc(db, 'questions', id);
            const snap = await getDoc(docRef);
            if (snap.exists()) {
              const snapData = snap.data();
              if (typeof snapData?.weight === 'number' && !isNaN(snapData.weight)) {
                deletedWeight = Math.max(deletedWeight, snapData.weight);
              }
              await deleteDoc(docRef);
              deletedDocPaths.add(id);
              deletedFromFirestoreCount++;
            }
          } catch (e: any) {
            const msg = e?.message || String(e);
            console.warn(`Firestore deleteDoc warning for ${id}:`, msg);
            firestoreErrors.push(msg);
          }
        }

        // Also query by data fields 'id', 'firestoreDocId', 'storedId' in Firestore to purge any matching docs
        for (const field of ['id', 'firestoreDocId', 'storedId']) {
          for (const id of Array.from(idsToDelete)) {
            try {
              const snap = await getDocs(query(collection(db, 'questions'), where(field, '==', id)));
              for (const d of snap.docs) {
                if (!deletedDocPaths.has(d.id)) {
                  const snapData = d.data();
                  if (typeof snapData?.weight === 'number' && !isNaN(snapData.weight)) {
                    deletedWeight = Math.max(deletedWeight, snapData.weight);
                  }
                  await deleteDoc(d.ref);
                  deletedDocPaths.add(d.id);
                  deletedFromFirestoreCount++;
                }
              }
            } catch (e: any) {
              const msg = e?.message || String(e);
              console.warn(`Firestore query-delete (${field}=${id}) warning:`, msg);
              firestoreErrors.push(msg);
            }
          }
        }

        if (firestoreErrors.length > 0 && deletedFromFirestoreCount === 0 && deletedFromLocalCount === 0) {
          sendJson(res, 500, {
            success: false,
            error: `Gagal menghapus soal dari database Firestore: ${firestoreErrors[0]}`
          });
          return true;
        }

        // 3. Clean up dangling question references in exams (preserve all other exam data & questions)
        let updatedExamsCount = 0;
        try {
          const examsSnap = await getDocs(collection(db, 'exams'));
          for (const exDoc of examsSnap.docs) {
            const exData = exDoc.data();
            const rawQIds: string[] = Array.isArray(exData.questionIds) ? exData.questionIds : [];
            const rawSelIds: string[] = Array.isArray(exData.selectedQuestionIds) ? exData.selectedQuestionIds : [];

            const hasInQIds = rawQIds.some(qId => idsToDelete.has(String(qId)));
            const hasInSelIds = rawSelIds.some(qId => idsToDelete.has(String(qId)));

            if (hasInQIds || hasInSelIds) {
              const nextQIds = rawQIds.filter(qId => !idsToDelete.has(String(qId)));
              const nextSelIds = rawSelIds.filter(qId => !idsToDelete.has(String(qId)));
              const removedCount = Math.max(
                rawQIds.length - nextQIds.length,
                rawSelIds.length - nextSelIds.length
              );
              const nextQuestionCount = nextSelIds.length > 0 ? nextSelIds.length : nextQIds.length;
              const currentWeight = typeof exData.totalWeight === 'number' ? exData.totalWeight : 0;
              const nextTotalWeight =
                deletedWeight > 0 && currentWeight > 0
                  ? Math.max(0, currentWeight - deletedWeight * removedCount)
                  : currentWeight;

              await updateDoc(exDoc.ref, {
                questionIds: nextQIds,
                selectedQuestionIds: nextSelIds,
                questionCount: nextQuestionCount,
                totalWeight: nextTotalWeight,
                updatedAt: new Date().toISOString()
              });
              updatedExamsCount++;
            }
          }
        } catch (examErr: any) {
          console.warn('Exam reference cleanup notice on question deletion:', examErr?.message || examErr);
        }

        await logAudit('DELETE_QUESTION', `Hapus soal ID: ${qId || firestoreDocId || storedId}`, 'admin');
        sendJson(res, 200, {
          success: true,
          message: 'Soal berhasil dihapus dari database dan bank soal',
          deletedId: qId || firestoreDocId || storedId,
          deletedFromLocal: deletedFromLocalCount,
          deletedFromFirestore: deletedFromFirestoreCount,
          updatedExamsCount,
          remaining: filtered.length
        });
        return true;
      }
    }

    // 14. TRUSTED SERVER-SIDE STUDENTS API (FULL CRUD & ENCRYPTED CREDENTIAL MANAGEMENT)
    if (url === '/api/admin/students/reset-password' && req.method === 'POST') {
      if (currentAdminSession?.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses ke fitur ini' });
        return true;
      }

      const body = await parseJsonBody(req);
      const targetId = String(body.id || '').trim();
      const targetNis = String(body.nis || '').trim();
      const newPassword = String(body.password || '').trim();

      if (!newPassword) {
        sendJson(res, 400, { success: false, error: 'Password baru wajib diisi' });
        return true;
      }
      if (!targetId && !targetNis) {
        sendJson(res, 400, { success: false, error: 'Identitas siswa wajib disertakan' });
        return true;
      }

      const passwordHash = hashPassword(newPassword);
      const encryptedPassword = encryptStudentPassword(newPassword);
      const nowIso = new Date().toISOString();

      let fsDocId: string | null = null;
      let fsRecord: any = null;
      try {
        if (targetId) {
          const snap = await getDoc(doc(db, 'students', targetId));
          if (snap.exists()) {
            fsDocId = snap.id;
            fsRecord = { id: snap.id, ...snap.data() };
          }
        }
        if (!fsRecord && targetNis) {
          const qSnap = await getDocs(query(collection(db, 'students'), where('nis', '==', targetNis)));
          if (!qSnap.empty) {
            fsDocId = qSnap.docs[0].id;
            fsRecord = { id: fsDocId, ...qSnap.docs[0].data() };
          }
        }
      } catch (e) {
        console.warn('Firestore student lookup notice during reset:', e);
      }

      const list = getStudentsStore();
      const localIndex = list.findIndex(
        s => (targetId && s.id === targetId) || (targetNis && String(s.nis || '').trim().toLowerCase() === targetNis.toLowerCase())
      );

      if (!fsRecord && localIndex < 0) {
        sendJson(res, 404, { success: false, error: 'Data siswa tidak ditemukan' });
        return true;
      }

      if (fsDocId) {
        try {
          await updateDoc(doc(db, 'students', fsDocId), {
            passwordHash,
            encryptedPassword,
            password: deleteField(),
            updatedAt: nowIso
          });
        } catch (e: any) {
          console.error('Firestore student password reset error:', e);
          sendJson(res, 500, {
            success: false,
            error: `Gagal menyimpan perubahan password ke Firestore: ${e?.message || 'Database error'}`
          });
          return true;
        }
      }

      const baseRecord = localIndex >= 0 ? list[localIndex] : fsRecord;
      const updatedRecord: any = {
        ...baseRecord,
        id: fsDocId || baseRecord.id,
        passwordHash,
        encryptedPassword,
        updatedAt: nowIso
      };
      delete updatedRecord.password;

      if (localIndex >= 0) {
        list[localIndex] = updatedRecord;
      } else {
        list.push(updatedRecord);
      }
      saveStudentsStore(list);

      await logAudit(
        'RESET_STUDENT_PASSWORD',
        `Atur ulang password siswa ${updatedRecord.name || ''} (NIS: ${updatedRecord.nis || targetNis})`,
        currentAdminSession?.username || 'admin'
      );

      sendJson(res, 200, {
        success: true,
        student: formatStudentForAdminResponse(updatedRecord, true)
      });
      return true;
    }

    if (url === '/api/admin/students/bulk-delete' && req.method === 'POST') {
      if (currentAdminSession?.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses ke fitur ini' });
        return true;
      }

      const body = await parseJsonBody(req);
      const rawIds: unknown[] = Array.isArray(body.ids) ? body.ids : [];
      const targetIds = Array.from(
        new Set(rawIds.map(v => String(v || '').trim()).filter(Boolean))
      );

      if (targetIds.length === 0) {
        sendJson(res, 400, { success: false, error: 'Pilih minimal satu siswa untuk dihapus.' });
        return true;
      }

      const [stdSnap, attSnap] = await Promise.all([
        getDocs(collection(db, 'students')),
        getDocs(collection(db, 'attempts'))
      ]);

      const attemptStudentIds = new Set<string>();
      const attemptStudentNis = new Set<string>();
      attSnap.forEach(d => {
        const ad = d.data();
        if (ad?.studentId) attemptStudentIds.add(String(ad.studentId));
        if (ad?.studentNis) attemptStudentNis.add(String(ad.studentNis).trim().toLowerCase());
      });
      for (const localAtt of getAttemptsStore()) {
        if (localAtt?.studentId) attemptStudentIds.add(String(localAtt.studentId));
        if (localAtt?.studentNis) attemptStudentNis.add(String(localAtt.studentNis).trim().toLowerCase());
      }

      const fsDocsById = new Map<string, { id: string; data: any }>();
      stdSnap.forEach(d => {
        const data = d.data();
        if (data?.isDeleted !== true) {
          fsDocsById.set(d.id, { id: d.id, data });
        }
      });

      const list = getStudentsStore();
      const targetIdSet = new Set(targetIds);
      const nowIso = new Date().toISOString();
      const adminUsername = currentAdminSession?.username || 'admin';

      let hardDeletedCount = 0;
      let softDeletedCount = 0;
      const processedIds = new Set<string>();

      for (const sId of targetIds) {
        const fsTarget = fsDocsById.get(sId);
        const localTarget = list.find(s => String(s.id) === sId);
        if (!fsTarget && !localTarget) continue;

        const nisLower = String(fsTarget?.data?.nis ?? localTarget?.nis ?? '')
          .trim()
          .toLowerCase();
        const hasAttempts =
          attemptStudentIds.has(sId) || (!!nisLower && attemptStudentNis.has(nisLower));

        if (fsTarget) {
          if (hasAttempts) {
            await updateDoc(doc(db, 'students', fsTarget.id), {
              isDeleted: true,
              isActive: false,
              deletedAt: nowIso,
              deletedBy: adminUsername,
              updatedAt: nowIso
            });
            softDeletedCount++;
          } else {
            await deleteDoc(doc(db, 'students', fsTarget.id));
            hardDeletedCount++;
          }
          processedIds.add(fsTarget.id);
        } else if (localTarget) {
          if (hasAttempts) softDeletedCount++;
          else hardDeletedCount++;
          processedIds.add(sId);
        }
      }

      const nextLocalList = list.filter(s => !targetIdSet.has(String(s.id)));
      saveStudentsStore(nextLocalList);

      const deletedCount = hardDeletedCount + softDeletedCount;
      await logAudit(
        'BULK_DELETE_STUDENTS',
        `Hapus massal ${deletedCount} siswa (${hardDeletedCount} permanen, ${softDeletedCount} soft-delete riwayat ujian)`,
        adminUsername
      );

      sendJson(res, 200, {
        success: true,
        deletedCount,
        hardDeletedCount,
        softDeletedCount,
        message: `${deletedCount} data siswa berhasil dihapus.`
      });
      return true;
    }

    if (url === '/api/admin/students/delete-all' && req.method === 'POST') {
      if (currentAdminSession?.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Hanya Admin Utama yang dapat menghapus seluruh data siswa.' });
        return true;
      }

      const body = await parseJsonBody(req);
      const confirmPhrase = String(body.confirmPhrase || '').trim().toUpperCase();
      if (confirmPhrase !== 'HAPUS SEMUA SISWA') {
        sendJson(res, 400, {
          success: false,
          error: 'Konfirmasi tidak sesuai. Ketik "HAPUS SEMUA SISWA" untuk melanjutkan.'
        });
        return true;
      }

      const [stdSnap, attSnap] = await Promise.all([
        getDocs(collection(db, 'students')),
        getDocs(collection(db, 'attempts'))
      ]);

      const attemptStudentIds = new Set<string>();
      const attemptStudentNis = new Set<string>();
      attSnap.forEach(d => {
        const ad = d.data();
        if (ad?.studentId) attemptStudentIds.add(String(ad.studentId));
        if (ad?.studentNis) attemptStudentNis.add(String(ad.studentNis).trim().toLowerCase());
      });
      for (const localAtt of getAttemptsStore()) {
        if (localAtt?.studentId) attemptStudentIds.add(String(localAtt.studentId));
        if (localAtt?.studentNis) attemptStudentNis.add(String(localAtt.studentNis).trim().toLowerCase());
      }

      const nowIso = new Date().toISOString();
      const adminUsername = currentAdminSession?.username || 'admin';
      let hardDeletedCount = 0;
      let softDeletedCount = 0;

      for (const d of stdSnap.docs) {
        const data = d.data();
        if (data?.isDeleted === true) continue;
        const nisLower = String(data?.nis ?? '').trim().toLowerCase();
        const hasAttempts =
          attemptStudentIds.has(d.id) || (!!nisLower && attemptStudentNis.has(nisLower));

        if (hasAttempts) {
          await updateDoc(doc(db, 'students', d.id), {
            isDeleted: true,
            isActive: false,
            deletedAt: nowIso,
            deletedBy: adminUsername,
            updatedAt: nowIso
          });
          softDeletedCount++;
        } else {
          await deleteDoc(doc(db, 'students', d.id));
          hardDeletedCount++;
        }
      }

      // Clear local students cache only (never touches admin-store, questions, exams, or attempts)
      saveStudentsStore([]);

      const deletedCount = hardDeletedCount + softDeletedCount;
      await logAudit(
        'DELETE_ALL_STUDENTS',
        `Menghapus seluruh data siswa (${deletedCount} siswa: ${hardDeletedCount} permanen, ${softDeletedCount} soft-delete riwayat ujian)`,
        adminUsername
      );

      sendJson(res, 200, {
        success: true,
        deletedCount,
        hardDeletedCount,
        softDeletedCount,
        message: `Seluruh data siswa (${deletedCount} siswa) berhasil dihapus.`
      });
      return true;
    }

    if (url.startsWith('/api/admin/students')) {
      if (currentAdminSession?.adminRole !== 'ADMIN_UTAMA') {
        sendJson(res, 403, { success: false, error: 'Anda tidak memiliki akses ke fitur ini' });
        return true;
      }

      const list = getStudentsStore();

      if (req.method === 'GET') {
        // Use Firestore 'students' collection as the single source of truth so Dashboard and Data Siswa stay 100% in sync.
        // Local students-store.json is used only to supply cached encryptedPassword or as emergency fallback if Firestore fails.
        const localById = new Map<string, any>();
        const localByNis = new Map<string, any>();
        for (const localStd of list) {
          if (localStd?.isDeleted === true) continue;
          if (localStd?.id) localById.set(String(localStd.id), localStd);
          const nisKey = String(localStd?.nis ?? '').trim().toLowerCase();
          if (nisKey) localByNis.set(nisKey, localStd);
        }

        let combined: any[] = [];
        const pendingBackfills: Array<{ id: string; encryptedPassword: string }> = [];
        try {
          const fsSnap = await getDocs(collection(db, 'students'));
          fsSnap.forEach(d => {
            const data = d.data();
            if (data?.isDeleted === true) return;
            const nisKey = String(data?.nis ?? '').trim().toLowerCase();
            const localMatch = localById.get(d.id) || (nisKey ? localByNis.get(nisKey) : undefined);

            let resolvedEnc = data?.encryptedPassword;
            if (!resolvedEnc && localMatch?.encryptedPassword) {
              const dec = decryptStudentPassword(String(localMatch.encryptedPassword));
              if (dec && (!data?.passwordHash || hashPassword(dec) === data.passwordHash)) {
                resolvedEnc = encryptStudentPassword(dec);
                pendingBackfills.push({ id: d.id, encryptedPassword: resolvedEnc });
              }
            }

            combined.push({
              ...(localMatch || {}),
              ...data,
              id: d.id,
              encryptedPassword: resolvedEnc,
              password: data?.password !== undefined ? data.password : localMatch?.password
            });
          });
        } catch (e) {
          console.warn('Firestore students GET fallback to local store:', e);
          combined = list.filter(s => s?.isDeleted !== true);
        }

        if (pendingBackfills.length > 0) {
          await Promise.all(
            pendingBackfills.map(item =>
              updateDoc(doc(db, 'students', item.id), {
                encryptedPassword: item.encryptedPassword,
                password: deleteField()
              }).catch(() => {
                // Non-fatal backfill notice
              })
            )
          );
        }

        combined.sort((a: any, b: any) =>
          String(a.nis ?? '').localeCompare(String(b.nis ?? ''), 'id', {
            numeric: true,
            sensitivity: 'base'
          })
        );
        const formatted = combined.map(s => formatStudentForAdminResponse(s, true));
        sendJson(res, 200, { success: true, students: formatted });
        return true;
      }

      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        const cleanNis = String(body.nis ?? '').trim();
        const cleanName = String(body.name ?? '').trim();
        const cleanPass = String(body.password ?? '').trim();

        if (!cleanNis || !cleanName || !cleanPass) {
          sendJson(res, 400, { success: false, error: 'NIS, Nama Siswa, dan Password wajib diisi' });
          return true;
        }

        // Duplicate NIS check against non-deleted Firestore students
        let duplicateStudentName = '';
        let fsChecked = false;
        try {
          const allSnap = await getDocs(collection(db, 'students'));
          fsChecked = true;
          allSnap.forEach(d => {
            if (duplicateStudentName) return;
            const dData = d.data();
            if (dData?.isDeleted === true) return;
            if (String(dData?.nis ?? '').trim().toLowerCase() === cleanNis.toLowerCase()) {
              duplicateStudentName = String(dData?.name || dData?.nama || cleanNis);
            }
          });
        } catch {
          // fall back to local store check below
        }
        if (!fsChecked) {
          const localDup = list.find(
            s => s?.isDeleted !== true && String(s.nis || '').trim().toLowerCase() === cleanNis.toLowerCase()
          );
          if (localDup) duplicateStudentName = String(localDup.name || cleanNis);
        }
        if (duplicateStudentName) {
          sendJson(res, 409, { success: false, error: `NIS ${cleanNis} sudah digunakan oleh siswa ${duplicateStudentName}` });
          return true;
        }

        const nowIso = new Date().toISOString();
        const passwordHash = hashPassword(cleanPass);
        const encryptedPassword = encryptStudentPassword(cleanPass);

        const studentDocData = {
          nis: cleanNis,
          name: cleanName,
          classId: String(body.classId || '').trim(),
          className: String(body.className || 'Kelas').trim(),
          gender: body.gender === 'P' ? 'P' : 'L',
          passwordHash,
          encryptedPassword,
          role: 'STUDENT',
          isActive: body.isActive !== false,
          createdAt: nowIso
        };

        let createdId = '';
        try {
          const docRef = await addDoc(collection(db, 'students'), studentDocData);
          createdId = docRef.id;
        } catch (e: any) {
          console.error('Firestore add student error:', e);
          sendJson(res, 500, {
            success: false,
            error: `Gagal menyimpan data siswa ke Firestore: ${extractServerErrorMessage(e, 'Database error')}`
          });
          return true;
        }

        const storedStd = { id: createdId, ...studentDocData };
        list.push(storedStd);
        saveStudentsStore(list);

        await logAudit(
          'ADD_STUDENT',
          `Tambah siswa: ${cleanName} (NIS: ${cleanNis})`,
          currentAdminSession?.username || 'admin'
        );
        sendJson(res, 201, {
          success: true,
          student: formatStudentForAdminResponse(storedStd, true)
        });
        return true;
      }

      if (req.method === 'PUT') {
        const body = await parseJsonBody(req);
        const targetId = String(body.id || '').trim();
        const targetNis = String(body.nis || '').trim();
        const nowIso = new Date().toISOString();

        // Lookup in Firestore first
        let fsDocId: string | null = null;
        let fsRecord: any = null;
        let allFsStudents: Array<{ id: string; data: any }> = [];
        try {
          const allSnap = await getDocs(collection(db, 'students'));
          allSnap.forEach(d => {
            const dData = d.data();
            if (dData?.isDeleted === true) return;
            allFsStudents.push({ id: d.id, data: dData });
          });

          if (targetId) {
            const byId = allFsStudents.find(item => item.id === targetId);
            if (byId) {
              fsDocId = byId.id;
              fsRecord = { id: byId.id, ...byId.data };
            }
          }
          if (!fsRecord && targetNis) {
            const byNis = allFsStudents.find(
              item => String(item.data?.nis ?? '').trim().toLowerCase() === targetNis.toLowerCase()
            );
            if (byNis) {
              fsDocId = byNis.id;
              fsRecord = { id: byNis.id, ...byNis.data };
            }
          }
        } catch (e) {
          console.warn('Firestore student lookup notice during PUT:', e);
        }

        const index = list.findIndex(
          s => (targetId && s.id === targetId) || (targetNis && String(s.nis || '').trim().toLowerCase() === targetNis.toLowerCase())
        );

        if (index < 0 && !fsRecord) {
          sendJson(res, 404, { success: false, error: 'Data siswa tidak ditemukan' });
          return true;
        }

        const baseRecord = fsRecord || list[index];
        const nextNis = typeof body.nis === 'string' && body.nis.trim() ? body.nis.trim() : '';
        if (nextNis && allFsStudents.length > 0) {
          const dupOther = allFsStudents.find(
            item =>
              item.id !== (fsDocId || targetId) &&
              String(item.data?.nis ?? '').trim().toLowerCase() === nextNis.toLowerCase()
          );
          if (dupOther) {
            sendJson(res, 409, {
              success: false,
              error: `NIS ${nextNis} sudah digunakan oleh siswa ${dupOther.data?.name || nextNis}`
            });
            return true;
          }
        }

        const allowedPatch: Record<string, any> = { updatedAt: nowIso };
        if (nextNis) allowedPatch.nis = nextNis;
        if (typeof body.name === 'string' && body.name.trim()) allowedPatch.name = body.name.trim();
        if (typeof body.classId === 'string') allowedPatch.classId = body.classId.trim();
        if (typeof body.className === 'string') allowedPatch.className = body.className.trim();
        if (body.gender === 'L' || body.gender === 'P') allowedPatch.gender = body.gender;
        if (typeof body.isActive === 'boolean') allowedPatch.isActive = body.isActive;

        const nextRecord: any = {
          ...baseRecord,
          ...allowedPatch,
          id: fsDocId || baseRecord.id
        };

        const fsUpdate: Record<string, any> = { ...allowedPatch };

        if (typeof body.password === 'string' && body.password.trim()) {
          const cleanPass = body.password.trim();
          const passwordHash = hashPassword(cleanPass);
          const encryptedPassword = encryptStudentPassword(cleanPass);
          nextRecord.passwordHash = passwordHash;
          nextRecord.encryptedPassword = encryptedPassword;
          delete nextRecord.password;

          fsUpdate.passwordHash = passwordHash;
          fsUpdate.encryptedPassword = encryptedPassword;
          fsUpdate.password = deleteField();
        }

        const docIdToUpdate = fsDocId || (targetId && !targetId.startsWith('std-') ? targetId : null);
        if (docIdToUpdate) {
          try {
            await updateDoc(doc(db, 'students', docIdToUpdate), fsUpdate);
          } catch (e: any) {
            console.error('Firestore student update error:', e);
            sendJson(res, 500, {
              success: false,
              error: `Gagal memperbarui data siswa di Firestore: ${extractServerErrorMessage(e, 'Database error')}`
            });
            return true;
          }
        }

        if (index >= 0) {
          list[index] = nextRecord;
        } else {
          list.push(nextRecord);
        }
        saveStudentsStore(list);

        await logAudit(
          'EDIT_STUDENT',
          `Ubah siswa NIS: ${nextRecord.nis}`,
          currentAdminSession?.username || 'admin'
        );
        sendJson(res, 200, {
          success: true,
          student: formatStudentForAdminResponse(nextRecord, true)
        });
        return true;
      }

      if (req.method === 'DELETE') {
        const urlObj = new URL(rawUrl, 'http://localhost');
        const body = await parseJsonBody(req).catch(() => ({}));
        const sId = String(urlObj.searchParams.get('id') || body.id || '').trim();
        if (!sId) {
          sendJson(res, 400, { success: false, error: 'ID siswa wajib disertakan' });
          return true;
        }

        const targetLocal = list.find(s => s.id === sId);
        let targetFsSnap: any = null;
        try {
          if (sId && !sId.startsWith('std-')) {
            const sDoc = await getDoc(doc(db, 'students', sId));
            if (sDoc.exists()) targetFsSnap = sDoc;
          }
          const nisLookup = String(targetFsSnap?.data()?.nis ?? targetLocal?.nis ?? '').trim();
          const attSnap = await getDocs(collection(db, 'attempts'));
          const hasAttempts =
            attSnap.docs.some(d => {
              const ad = d.data();
              return (
                String(ad?.studentId || '') === sId ||
                (nisLookup && String(ad?.studentNis || '').trim().toLowerCase() === nisLookup.toLowerCase())
              );
            }) ||
            getAttemptsStore().some(
              a =>
                String(a?.studentId || '') === sId ||
                (nisLookup && String(a?.studentNis || '').trim().toLowerCase() === nisLookup.toLowerCase())
            );

          const nowIso = new Date().toISOString();
          const adminUsername = currentAdminSession?.username || 'admin';
          let softDeleted = false;

          if (targetFsSnap) {
            if (hasAttempts) {
              await updateDoc(doc(db, 'students', targetFsSnap.id), {
                isDeleted: true,
                isActive: false,
                deletedAt: nowIso,
                deletedBy: adminUsername,
                updatedAt: nowIso
              });
              softDeleted = true;
            } else {
              await deleteDoc(doc(db, 'students', targetFsSnap.id));
            }
          } else if (targetLocal?.nis) {
            const qSnap = await getDocs(query(collection(db, 'students'), where('nis', '==', targetLocal.nis)));
            for (const d of qSnap.docs) {
              if (hasAttempts) {
                await updateDoc(doc(db, 'students', d.id), {
                  isDeleted: true,
                  isActive: false,
                  deletedAt: nowIso,
                  deletedBy: adminUsername,
                  updatedAt: nowIso
                });
                softDeleted = true;
              } else {
                await deleteDoc(doc(db, 'students', d.id));
              }
            }
          }

          const filtered = list.filter(s => s.id !== sId);
          saveStudentsStore(filtered);

          await logAudit(
            'DELETE_STUDENT',
            `Hapus siswa ID: ${sId} (${softDeleted ? 'soft-delete riwayat ujian' : 'permanen'})`,
            adminUsername
          );
          sendJson(res, 200, {
            success: true,
            softDeleted,
            message: softDeleted
              ? 'Data siswa dinonaktifkan & dihapus dari daftar (riwayat ujian tetap dipertahankan).'
              : 'Data siswa berhasil dihapus'
          });
          return true;
        } catch (e: any) {
          console.error('Firestore delete student error:', e);
          sendJson(res, 500, {
            success: false,
            error: `Gagal menghapus data siswa dari Firestore: ${extractServerErrorMessage(e, 'Database error')}`
          });
          return true;
        }
      }
    }

    // 15. TRUSTED SERVER-SIDE AUDIT LOGS API
    if (url === '/api/admin/audit-logs' && req.method === 'GET') {
      const logs = getAuditLogsStore();
      sendJson(res, 200, { success: true, logs });
      return true;
    }

    // 14B. PERSISTENT QUESTION IMAGE UPLOAD & SERVING (LOCAL MULTIPART/FORM-DATA - ZERO POPUP REQUIRED)
    if (url === '/api/admin/upload-image' && req.method === 'POST') {
      const reqContentType = String(req.headers['content-type'] || '').toLowerCase();
      const maxSize = 5 * 1024 * 1024; // 5 MB

      let rawFileName = '';
      let declaredMime = '';
      let fileBuffer: Buffer;

      try {
        if (reqContentType.includes('multipart/form-data')) {
          const parsed = await parseMultipartImageUpload(req, maxSize);
          rawFileName = parsed.fileName;
          declaredMime = parsed.mimeType;
          fileBuffer = parsed.buffer;
        } else {
          const body = await parseJsonBody(req);
          if (!body?.fileBase64) {
            sendJson(res, 400, { success: false, error: 'Data berkas gambar tidak ditemukan.' });
            return true;
          }
          rawFileName = String(body.fileName || `soal_${Date.now()}.png`);
          declaredMime = String(body.mimeType || '').toLowerCase().trim();
          fileBuffer = Buffer.from(String(body.fileBase64), 'base64');
        }
      } catch (parseErr: any) {
        const msg = extractServerErrorMessage(parseErr, 'Gagal membaca berkas gambar.');
        const status = msg.includes('maksimal') || msg.includes('Payload') ? 413 : 400;
        sendJson(res, status, { success: false, error: msg });
        return true;
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        sendJson(res, 400, { success: false, error: 'Berkas gambar kosong atau rusak.' });
        return true;
      }

      if (fileBuffer.length > maxSize) {
        sendJson(res, 413, {
          success: false,
          error: 'Ukuran gambar melebihi batas maksimal 5 MB.'
        });
        return true;
      }

      const detected = detectImageFormatFromBuffer(fileBuffer);
      const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if (!detected || (declaredMime && !allowedMimes.includes(declaredMime))) {
        sendJson(res, 415, {
          success: false,
          error: 'Format gambar tidak didukung. Gunakan file JPG, JPEG, PNG, atau WEBP yang valid.'
        });
        return true;
      }

      const uploadDir = resolveWritableSubDir('uploaded_images');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      const fileId = `cbt_img_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${detected.ext}`;
      const safeOriginalName = String(rawFileName || fileId).replace(/[^a-zA-Z0-9._-]/g, '_');
      const filePath = path.join(uploadDir, fileId);
      const metaPath = path.join(uploadDir, `${fileId}.meta.json`);

      fs.writeFileSync(filePath, fileBuffer);
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            fileId,
            fileName: safeOriginalName,
            mimeType: detected.mimeType,
            size: fileBuffer.length,
            createdAt: new Date().toISOString()
          },
          null,
          2
        )
      );

      await logAudit('QUESTION_IMAGE_UPLOADED', `Upload gambar soal ${safeOriginalName} (${fileId})`, 'admin');

      sendJson(res, 200, {
        success: true,
        fileId,
        fileName: safeOriginalName,
        mimeType: detected.mimeType,
        size: fileBuffer.length,
        imageUrl: `/api/images/${fileId}`
      });
      return true;
    }

    if (url.startsWith('/api/images') && req.method === 'GET') {
      const urlObj = new URL(rawUrl, 'http://localhost');
      let fileId = urlObj.searchParams.get('id') || '';
      if (!fileId) {
        const parts = url.split('/');
        fileId = parts[parts.length - 1] || '';
      }

      if (!fileId || fileId === 'images' || !/^[a-zA-Z0-9._-]+$/.test(fileId)) {
        sendJson(res, 400, { success: false, error: 'ID gambar tidak valid.' });
        return true;
      }

      const uploadDir = resolveWritableSubDir('uploaded_images');
      const cacheDir = resolveWritableSubDir('drive_cache');
      const bundledUploadDir = path.resolve(BUNDLED_SERVER_DIR, 'uploaded_images');
      const bundledCacheDir = path.resolve(BUNDLED_SERVER_DIR, 'drive_cache');
      const candidates = [
        path.join(uploadDir, fileId),
        path.join(cacheDir, fileId),
        path.join(bundledUploadDir, fileId),
        path.join(bundledCacheDir, fileId)
      ];
      const targetPath = candidates.find(p => fs.existsSync(p)) || null;

      if (!targetPath) {
        sendJson(res, 404, { success: false, error: 'Gambar tidak ditemukan.' });
        return true;
      }

      let contentType = 'image/png';
      const metaPath = `${targetPath}.meta.json`;
      try {
        if (fs.existsSync(metaPath)) {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
          if (meta?.mimeType) contentType = meta.mimeType;
        }
      } catch {
        // fallback by extension
        if (fileId.endsWith('.jpg') || fileId.endsWith('.jpeg')) contentType = 'image/jpeg';
        else if (fileId.endsWith('.webp')) contentType = 'image/webp';
      }

      const buffer = fs.readFileSync(targetPath);
      res.statusCode = 200;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(buffer);
      return true;
    }

    // 15. GOOGLE DRIVE IMAGE UPLOAD & PROXY (FOLDER: CBT_BANK_SOAL)
    if (url.startsWith('/api/drive/image')) {
      const urlObj = new URL(rawUrl, 'http://localhost');
      let fileId = urlObj.searchParams.get('fileId') || '';
      if (!fileId) {
        const parts = url.split('/');
        fileId = parts[parts.length - 1] || '';
      }

      if (!fileId || fileId === 'image') {
        sendJson(res, 400, { success: false, error: 'File ID tidak valid' });
        return true;
      }

      const cacheDir = resolveWritableSubDir('drive_cache');
      const cacheFilePath = path.join(cacheDir, fileId);
      const metaFilePath = path.join(cacheDir, `${fileId}.meta.json`);

      // Check if cached locally
      if (fs.existsSync(cacheFilePath)) {
        let contentType = 'image/png';
        try {
          if (fs.existsSync(metaFilePath)) {
            const meta = JSON.parse(fs.readFileSync(metaFilePath, 'utf-8'));
            if (meta.mimeType) contentType = meta.mimeType;
          }
        } catch (e) {}

        const buffer = fs.readFileSync(cacheFilePath);
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.end(buffer);
        return true;
      }

      // If not cached locally, attempt fetch from Google Drive CDN
      try {
        const driveCdnUrl = `https://lh3.googleusercontent.com/d/${fileId}=s1600`;
        const fetchRes = await fetch(driveCdnUrl);
        if (fetchRes.ok) {
          const arrayBuffer = await fetchRes.arrayBuffer();
          const buffer = Buffer.from(arrayBuffer);
          const contentType = fetchRes.headers.get('content-type') || 'image/png';

          if (!fs.existsSync(cacheDir)) {
            fs.mkdirSync(cacheDir, { recursive: true });
          }
          fs.writeFileSync(cacheFilePath, buffer);
          fs.writeFileSync(metaFilePath, JSON.stringify({ mimeType: contentType, cachedAt: new Date().toISOString() }));

          res.statusCode = 200;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          res.end(buffer);
          return true;
        }
      } catch (fetchErr) {
        console.warn('Google Drive CDN fetch notice:', fetchErr);
      }

      // Fallback redirect to direct link
      res.statusCode = 302;
      res.setHeader('Location', `https://lh3.googleusercontent.com/d/${fileId}=s1600`);
      res.end();
      return true;
    }

    if (url === '/api/admin/drive/upload-image' && req.method === 'POST') {
      const authHeader = req.headers['authorization'] || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();

      if (!token) {
        sendJson(res, 401, { success: false, error: 'Otorisasi Google Drive diperlukan. Silakan hubungkan akun Google Anda.' });
        return true;
      }

      const body = await parseJsonBody(req);
      const { fileName, mimeType, fileBase64, fileSize } = body;

      if (!fileBase64) {
        sendJson(res, 400, { success: false, error: 'Data berkas gambar tidak ditemukan.' });
        return true;
      }

      // Validate allowed MIME types
      const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      const cleanMime = String(mimeType || 'image/png').toLowerCase().trim();
      if (!allowedMimes.includes(cleanMime)) {
        sendJson(res, 400, { success: false, error: 'Format gambar tidak didukung. Gunakan JPG, JPEG, PNG, atau WEBP.' });
        return true;
      }

      // Validate 5 MB maximum
      const maxSize = 5 * 1024 * 1024;
      const fileBuffer = Buffer.from(fileBase64, 'base64');
      if (fileBuffer.length > maxSize || (fileSize && Number(fileSize) > maxSize)) {
        sendJson(res, 400, { success: false, error: 'Ukuran gambar melebihi batas maksimal 5 MB.' });
        return true;
      }

      // Step 1: Ensure CBT_BANK_SOAL folder exists (without querying global files.list which causes scope issues)
      const settings = getSettingsStore();
      let folderId = String(settings.cbtBankSoalFolderId || '').trim();

      if (!folderId) {
        try {
          const createFolderRes = await fetch('https://www.googleapis.com/drive/v3/files', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              name: 'CBT_BANK_SOAL',
              mimeType: 'application/vnd.google-apps.folder'
            })
          });

          if (createFolderRes.ok) {
            const newFolderData = await createFolderRes.json();
            if (newFolderData?.id) {
              folderId = newFolderData.id;
              settings.cbtBankSoalFolderId = folderId;
              saveSettingsStore(settings);
            }
          } else {
            const createErr = await createFolderRes.json();
            console.warn('CBT_BANK_SOAL folder creation notice:', createErr);
            if (createFolderRes.status === 401) {
              sendJson(res, 401, { success: false, error: 'Sesi Google Drive telah berakhir. Silakan otorisasi ulang.' });
              return true;
            }
          }
        } catch (folderErr: any) {
          console.warn('Folder creation bypassed:', extractServerErrorMessage(folderErr, 'Folder check skipped'));
        }
      }

      // Step 2: Upload file into CBT_BANK_SOAL folder (or root if folder not available) via Multipart Upload
      let uploadResult: any = null;
      try {
        const boundary = '-------cbt_drive_upload_' + Date.now();
        const delimiter = '\r\n--' + boundary + '\r\n';
        const closeDelim = '\r\n--' + boundary + '--';

        const safeFileName = String(fileName || `soal_${Date.now()}.${cleanMime.split('/')[1] || 'png'}`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const metadata: Record<string, any> = {
          name: safeFileName
        };
        if (folderId) {
          metadata.parents = [folderId];
        }

        const buildMultipartBody = (meta: Record<string, any>) => Buffer.concat([
          Buffer.from(
            delimiter +
            'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
            JSON.stringify(meta) +
            delimiter +
            `Content-Type: ${cleanMime}\r\n\r\n`
          ),
          fileBuffer,
          Buffer.from(closeDelim)
        ]);

        let multipartBody = buildMultipartBody(metadata);

        let uploadRes = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,webContentLink,thumbnailLink',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': `multipart/related; boundary=${boundary}`,
              'Content-Length': String(multipartBody.length)
            },
            body: multipartBody
          }
        );

        // If parent folder ID caused an issue (e.g. invalid parent), retry uploading directly to root
        if (!uploadRes.ok && folderId) {
          console.warn('Upload with parents failed, retrying to root...');
          delete metadata.parents;
          multipartBody = buildMultipartBody(metadata);
          uploadRes = await fetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,webContentLink,thumbnailLink',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': `multipart/related; boundary=${boundary}`,
                'Content-Length': String(multipartBody.length)
              },
              body: multipartBody
            }
          );
        }

        if (!uploadRes.ok) {
          let uploadErr: any = {};
          try {
            const rawErrText = await uploadRes.text();
            uploadErr = rawErrText ? JSON.parse(rawErrText) : {};
          } catch {
            uploadErr = {};
          }
          if (uploadRes.status === 401) {
            sendJson(res, 401, { success: false, error: 'Sesi Google Drive telah berakhir. Silakan otorisasi ulang.' });
            return true;
          }
          throw new Error(extractServerErrorMessage(uploadErr?.error || uploadErr, 'Gagal mengunggah berkas ke Google Drive'));
        }

        const rawUploadText = await uploadRes.text();
        try {
          uploadResult = JSON.parse(rawUploadText);
        } catch {
          throw new Error('Respons Google Drive tidak berformat JSON yang valid.');
        }
      } catch (uploadErr: any) {
        console.error('File upload error:', uploadErr);
        sendJson(res, 500, {
          success: false,
          error: 'Gagal mengunggah ke Google Drive: ' + extractServerErrorMessage(uploadErr, 'Upload gagal')
        });
        return true;
      }

      // Step 3: Grant public read permission (anyone with link can view) so CBT students can load the image
      try {
        await fetch(`https://www.googleapis.com/drive/v3/files/${uploadResult.id}/permissions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            role: 'reader',
            type: 'anyone'
          })
        });
      } catch (permErr) {
        console.warn('Set permission notice:', permErr);
      }

      // Step 4: Cache locally for ultra-fast, zero-delay rendering in app
      const cacheDir = resolveWritableSubDir('drive_cache');
      if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
      }
      const cacheFilePath = path.join(cacheDir, uploadResult.id);
      const metaFilePath = path.join(cacheDir, `${uploadResult.id}.meta.json`);
      fs.writeFileSync(cacheFilePath, fileBuffer);
      fs.writeFileSync(metaFilePath, JSON.stringify({
        mimeType: cleanMime,
        fileName: uploadResult.name,
        size: fileBuffer.length,
        folderId,
        createdAt: new Date().toISOString()
      }));

      await logAudit('DRIVE_IMAGE_UPLOADED', `Upload gambar ${uploadResult.name} ke folder CBT_BANK_SOAL Google Drive`, 'admin');

      sendJson(res, 200, {
        success: true,
        fileId: uploadResult.id,
        driveFileId: uploadResult.id,
        fileName: uploadResult.name,
        folderId,
        imageUrl: `/api/drive/image/${uploadResult.id}`,
        directUrl: `https://lh3.googleusercontent.com/d/${uploadResult.id}=s1600`,
        webViewLink: uploadResult.webViewLink
      });
      return true;
    }

    // 16. SCHOOL & SYSTEM SETTINGS API
    if (url === '/api/admin/settings') {
      if (req.method === 'GET') {
        let currentSettings = getSettingsStore();
        try {
          const snap = await getDoc(doc(db, 'settings', 'general'));
          if (snap.exists()) {
            currentSettings = { ...currentSettings, ...snap.data() };
            saveSettingsStore(currentSettings);
          }
        } catch (e) {
          console.warn('Firestore settings fetch notice:', e);
        }

        sendJson(res, 200, { success: true, settings: currentSettings });
        return true;
      }

      if (req.method === 'POST' || req.method === 'PUT') {
        const body = await parseJsonBody(req);
        const { schoolName, schoolNpsn, schoolAddress, principalName, principalNip, academicYear } = body;

        if (!schoolName || !String(schoolName).trim()) {
          sendJson(res, 400, { success: false, error: 'Nama Sekolah wajib diisi' });
          return true;
        }

        if (!schoolNpsn || !String(schoolNpsn).trim()) {
          sendJson(res, 400, { success: false, error: 'NPSN Sekolah wajib diisi' });
          return true;
        }

        const now = new Date().toISOString();
        const updatedSettings = {
          schoolName: String(schoolName).trim(),
          schoolNpsn: String(schoolNpsn).trim(),
          schoolAddress: schoolAddress ? String(schoolAddress).trim() : '',
          principalName: principalName ? String(principalName).trim() : '',
          principalNip: principalNip ? String(principalNip).trim() : '',
          academicYear: academicYear ? String(academicYear).trim() : '',
          updatedAt: now
        };

        // 1. Persist to Firestore
        try {
          await setDoc(doc(db, 'settings', 'general'), updatedSettings, { merge: true });
        } catch (fsErr) {
          console.warn('Firestore setDoc settings notice:', fsErr);
        }

        // 2. Persist to local server store
        saveSettingsStore(updatedSettings);

        // 3. Log audit
        await logAudit('UPDATE_SCHOOL_SETTINGS', `Memperbarui profil sekolah: ${updatedSettings.schoolName}`, 'admin');

        sendJson(res, 200, {
          success: true,
          message: 'Profil & Identitas Sekolah berhasil diperbarui',
          settings: updatedSettings
        });
        return true;
      }
    }

    sendJson(res, 404, { success: false, error: 'API route not found' });
    return true;
  } catch (error: any) {
    console.error('API Error:', error);
    sendJson(res, 500, { success: false, error: extractServerErrorMessage(error, 'Internal server error') });
    return true;
  }
}

// Utility to shuffle array
function shuffleArray<T>(array: T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Deterministic seeded shuffle per attemptId+questionId so option order persists cleanly across resume/refresh
function deterministicShuffleArray<T>(array: T[], seedStr: string): T[] {
  const result = [...array];
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  for (let i = result.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
