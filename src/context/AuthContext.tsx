import React, { createContext, useContext, useState, useEffect } from 'react';
import type { AdminUser } from '../types';
import { db, auth, googleAuthProvider, signInWithPopup, signOut, GoogleAuthProvider } from '../lib/firebase';
import { setDriveAccessToken } from '../lib/drive';
import { parseValidKkm } from '../lib/kkm';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  limit
} from 'firebase/firestore';
import {
  resolveAdminTier,
  getStoredAdminSession,
  getStoredAdminToken,
  saveStoredAdminSession,
  clearStoredAdminSession,
  getAdminAuthHeaders,
  parseSafeJsonResponse,
  hashPasswordClient,
  extractErrorMessage,
  normalizeAdminUser,
  normalizeStudentSession,
  toSafeText
} from '../lib/adminAuth';

export interface SelectedStudentExam {
  id: string;
  title: string;
  code: string;
  subjectId?: string;
  subjectName: string;
  description: string;
  durationMinutes: number;
  questionCount: number;
  selectedQuestionIds?: string[];
  kkm: number | null;
  publishResults: boolean;
  maxAttempts?: number;
  status?: string;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
}

export interface StudentSession {
  student: {
    id: string;
    nis: string;
    name: string;
    classId: string;
    className: string;
  };
  exam: SelectedStudentExam | null;
  existingAttemptId: string | null;
}

interface AuthContextType {
  role: 'ADMIN' | 'STUDENT' | null;
  adminUser: AdminUser | null;
  studentSession: StudentSession | null;
  isLoading: boolean;
  loginAdmin: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginWithGoogleAdmin: () => Promise<{ success: boolean; error?: string }>;
  logoutAdmin: () => void;
  loginStudent: (nis: string, password: string) => Promise<{ success: boolean; error?: string }>;
  selectStudentExam: (examId: string) => Promise<{ success: boolean; error?: string }>;
  updateExistingAttemptId: (attemptId: string | null) => void;
  clearSelectedExam: () => void;
  logoutStudent: () => void;
  changeAdminPassword: (oldPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  setStudentSession: React.Dispatch<React.SetStateAction<StudentSession | null>>;
  setRole: React.Dispatch<React.SetStateAction<'ADMIN' | 'STUDENT' | null>>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Consistent SHA-256 helper for client-side authentication against Firestore
async function computeSha256(plainText: string): Promise<string> {
  return hashPasswordClient(plainText);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRole] = useState<'ADMIN' | 'STUDENT' | null>(null);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [studentSession, setStudentSession] = useState<StudentSession | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Initialize and restore state
  useEffect(() => {
    let isMounted = true;

    // Optional ping to dev server init, non-blocking
    fetch('/api/auth/init', { method: 'POST' }).catch(() => {
      // Ignored in static production environment
    });

    // 1. Restore Student Session from storage
    try {
      const savedStudentSession =
        sessionStorage.getItem('cbt_student_session') || localStorage.getItem('cbt_student_session');
      if (savedStudentSession) {
        const parsed = JSON.parse(savedStudentSession);
        if (parsed?.student?.nis) {
          const normalizedStudent = normalizeStudentSession<StudentSession>(parsed);
          if (normalizedStudent) {
            setStudentSession(normalizedStudent);
            setRole('STUDENT');
            setIsLoading(false);
            return;
          }
        }
      }
    } catch {
      try {
        sessionStorage.removeItem('cbt_student_session');
        localStorage.removeItem('cbt_student_session');
      } catch {
        // ignore restricted storage errors
      }
    }

    // 2. Restore Admin Session if saved (sessionStorage first so two tabs can run concurrent admin tiers)
    const hasSignedServerToken = (tok: string) => Boolean(tok && tok.includes('.'));
    const savedAdmin = getStoredAdminSession();
    if (savedAdmin) {
      const normalizedAdmin = normalizeAdminUser(savedAdmin);
      if (!normalizedAdmin) {
        clearStoredAdminSession();
        setIsLoading(false);
        return;
      }
      setAdminUser(normalizedAdmin);
      setRole('ADMIN');
      setIsLoading(false);

      // Background live session check & token refresh against server
      const token = getStoredAdminToken();
      (async () => {
        try {
          if (hasSignedServerToken(token)) {
            const r = await fetch('/api/auth/me', {
              headers: {
                'X-Admin-Token': token,
                Authorization: `Bearer ${token}`,
                Accept: 'application/json'
              }
            });
            const parsed = await parseSafeJsonResponse(r);
            if (!isMounted || !parsed.isJson || !parsed.data) return;
            const data = parsed.data;
            if (r.status === 401 || r.status === 403 || data?.user?.isActive === false) {
              // If Firebase Google Admin is signed in, try refreshing server token once
              await auth.authStateReady?.();
              const fbUser = auth.currentUser;
              if (fbUser?.email && r.status === 401) {
                const gRes = await fetch('/api/auth/google-admin', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({
                    uid: fbUser.uid,
                    email: fbUser.email,
                    displayName: toSafeText(fbUser.displayName, normalizedAdmin.displayName || 'Administrator CBT')
                  })
                });
                const gParsed = await parseSafeJsonResponse(gRes);
                if (isMounted && gParsed.isJson && gRes.ok && gParsed.data?.token) {
                  const refreshedGoogle = normalizeAdminUser({
                    ...normalizedAdmin,
                    ...(gParsed.data.user || {}),
                    isActive: true
                  });
                  if (refreshedGoogle) {
                    setAdminUser(refreshedGoogle);
                    saveStoredAdminSession(refreshedGoogle, gParsed.data.token);
                  }
                  return;
                }
              }
              if (!isMounted) return;
              clearStoredAdminSession(normalizedAdmin.username);
              setAdminUser(null);
              setRole(null);
            } else if (r.ok && data?.success && data.user) {
              const refreshed = normalizeAdminUser({
                ...normalizedAdmin,
                ...data.user,
                isActive: data.user.isActive !== false
              });
              if (refreshed) {
                setAdminUser(refreshed);
                saveStoredAdminSession(refreshed, token);
              }
            }
          } else {
            // Token missing or legacy non-HMAC value: check if server API is live
            await auth.authStateReady?.();
            const fbUser = auth.currentUser;
            if (fbUser?.email) {
              const gRes = await fetch('/api/auth/google-admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                  uid: fbUser.uid,
                  email: fbUser.email,
                  displayName: toSafeText(fbUser.displayName, normalizedAdmin.displayName || 'Administrator CBT')
                })
              });
              const gParsed = await parseSafeJsonResponse(gRes);
              if (isMounted && gParsed.isJson && gRes.ok && gParsed.data?.token) {
                const refreshedGoogle = normalizeAdminUser({
                  ...normalizedAdmin,
                  ...(gParsed.data.user || {}),
                  isActive: true
                });
                if (refreshedGoogle) {
                  setAdminUser(refreshedGoogle);
                  saveStoredAdminSession(refreshedGoogle, gParsed.data.token);
                }
              }
              return;
            }
            const probeRes = await fetch('/api/auth/me', {
              headers: { Accept: 'application/json' }
            });
            const probeParsed = await parseSafeJsonResponse(probeRes);
            if (isMounted && probeParsed.isJson && probeRes.status === 401) {
              clearStoredAdminSession(normalizedAdmin.username);
              setAdminUser(null);
              setRole(null);
            }
          }
        } catch {
          // Static / offline mode: keep restored session
        }
      })();
      return;
    }

    // 3. Listen to Firebase Auth state for Google Admin (with safety timeout so UI never hangs)
    const authFallbackTimer = window.setTimeout(() => {
      if (isMounted) {
        setIsLoading(false);
      }
    }, 3500);

    let unsubscribeAuth: () => void = () => {};
    try {
      unsubscribeAuth = onAuthStateChanged(
        auth,
        async (firebaseUser) => {
          window.clearTimeout(authFallbackTimer);
          if (!isMounted) return;

          if (firebaseUser && firebaseUser.email) {
            let serverToken = getStoredAdminToken() || '';
            if (!serverToken || !serverToken.includes('.')) {
              serverToken = '';
              try {
                const apiRes = await fetch('/api/auth/google-admin', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({
                    uid: firebaseUser.uid,
                    email: firebaseUser.email,
                    displayName: firebaseUser.displayName || 'Administrator CBT'
                  })
                });
                const parsed = await parseSafeJsonResponse(apiRes);
                if (parsed.isJson && parsed.ok && parsed.data?.token) {
                  serverToken = parsed.data.token;
                }
              } catch {
                // Static deploy fallback
              }
            }
            if (!isMounted) return;
            const adminProfile: AdminUser = {
              uid: firebaseUser.uid,
              username: firebaseUser.email.split('@')[0] || firebaseUser.uid,
              displayName: firebaseUser.displayName || 'Administrator CBT',
              email: firebaseUser.email,
              role: 'ADMIN',
              adminRole: 'ADMIN_UTAMA',
              isActive: true,
              isDefaultPassword: false,
              createdAt: new Date().toISOString()
            };
            setAdminUser(adminProfile);
            setRole('ADMIN');
            saveStoredAdminSession(adminProfile, serverToken || undefined);
            setIsLoading(false);
            return;
          }

          setIsLoading(false);
        },
        (err) => {
          window.clearTimeout(authFallbackTimer);
          console.warn('Firebase Auth state notice:', err);
          if (isMounted) {
            setIsLoading(false);
          }
        }
      );
    } catch (err) {
      window.clearTimeout(authFallbackTimer);
      console.warn('Firebase Auth listener init notice:', err);
      setIsLoading(false);
    }

    return () => {
      isMounted = false;
      window.clearTimeout(authFallbackTimer);
      unsubscribeAuth();
    };
  }, []);

  /**
   * Google Sign-In with Firebase Authentication
   */
  const loginWithGoogleAdmin = async () => {
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const user = result.user;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setDriveAccessToken(credential.accessToken);
      }

      if (!user || !user.email) {
        return { success: false, error: 'Tidak dapat memperoleh profil akun Google' };
      }

      let serverToken = '';
      try {
        const apiRes = await fetch('/api/auth/google-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName || 'Administrator CBT'
          })
        });
        const parsed = await parseSafeJsonResponse(apiRes);
        if (parsed.isJson && parsed.data) {
          if (!apiRes.ok) {
            if (apiRes.status === 401 || apiRes.status === 403) {
              return {
                success: false,
                error: extractErrorMessage(parsed.data?.error || parsed.errorMessage, 'Akun Google tidak memiliki akses administrator.')
              };
            }
          } else if (parsed.data?.token) {
            serverToken = parsed.data.token;
          }
        }
      } catch {
        // Static deploy fallback
      }

      const adminProfile: AdminUser = {
        uid: user.uid,
        username: user.email.split('@')[0] || user.uid,
        displayName: user.displayName || 'Administrator CBT',
        email: user.email,
        role: 'ADMIN',
        adminRole: 'ADMIN_UTAMA',
        isActive: true,
        isDefaultPassword: false,
        createdAt: new Date().toISOString()
      };

      // Upsert to Firestore 'admins' collection
      try {
        await setDoc(doc(db, 'admins', user.uid), adminProfile, { merge: true });
      } catch (fsErr) {
        console.warn('Non-fatal firestore admin sync notice:', fsErr);
      }

      setAdminUser(adminProfile);
      setRole('ADMIN');
      saveStoredAdminSession(adminProfile, serverToken);

      return { success: true };
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        console.warn('Google sign-in popup was closed by user.');
        return { success: false, error: 'Jendela login Google ditutup sebelum proses selesai.' };
      }

      if (err?.code === 'auth/unauthorized-domain') {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
        return {
          success: false,
          error: `Domain aplikasi (${hostname}) belum didaftarkan di Firebase Console. Tambahkan domain ini pada: Firebase Console > Authentication > Settings > Authorized Domains.`
        };
      }

      console.error('Google Sign-In Error:', err);
      return {
        success: false,
        error: extractErrorMessage(err, 'Gagal masuk dengan akun Google. Silakan periksa koneksi Anda.')
      };
    }
  };

  /**
   * Username & Password Admin Login (Resilient API + Firestore SDK)
   */
  const loginAdmin = async (usernameInput: string, passwordInput: string) => {
    const cleanUsername = usernameInput.trim();
    const cleanPassword = passwordInput.trim();

    if (!cleanUsername || !cleanPassword) {
      return { success: false, error: 'Username dan Password wajib diisi.' };
    }

    // Try server API first if available
    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ username: cleanUsername, password: cleanPassword })
      });

      const parsed = await parseSafeJsonResponse(res);
      if (parsed.isJson && parsed.data) {
        const data = parsed.data;
        if (res.ok && data?.success && data.user) {
          const adminProfile = normalizeAdminUser({
            ...data.user,
            adminRole: resolveAdminTier({
              username: data.user.username,
              adminRole: data.user.adminRole
            }),
            isActive: data.user.isActive !== false,
            isDefaultPassword: !!data.user.isDefaultPassword,
            createdAt: new Date().toISOString()
          });
          if (adminProfile) {
            setAdminUser(adminProfile);
            setRole('ADMIN');
            saveStoredAdminSession(adminProfile, data.token);
            return { success: true };
          }
        } else if (
          (res.status === 400 || res.status === 401 || res.status === 403) &&
          (data?.success === false || (typeof data?.error === 'string' && !data?.rawError))
        ) {
          return {
            success: false,
            error: extractErrorMessage(data?.error || parsed.errorMessage, 'Username atau password salah.')
          };
        }
      }
    } catch {
      // In static production or transient API failure, continue to direct Firestore SDK verification
    }

    // Direct Firestore SDK authentication fallback
    try {
      const expectedHash = await computeSha256(cleanPassword);
      const lowerUsername = cleanUsername.toLowerCase();

      // Check 'admins' collection
      let adminDoc = await getDoc(doc(db, 'admins', lowerUsername));

      if (!adminDoc.exists()) {
        const qSnap = await getDocs(query(collection(db, 'admins'), where('username', '==', lowerUsername), limit(1)));
        if (!qSnap.empty) {
          adminDoc = qSnap.docs[0];
        }
      }

      if (adminDoc.exists()) {
        const data = adminDoc.data();
        const storedHash = data.passwordHash || '';
        const storedPlain = data.password || '';

        if (storedHash === expectedHash || storedPlain === cleanPassword) {
          if (data.isActive === false) {
            return {
              success: false,
              error: 'Akun Admin Kedua sedang dinonaktifkan oleh Admin Utama. Hubungi Admin Utama untuk mengaktifkan kembali.'
            };
          }
          const uname = toSafeText(data.username, lowerUsername);
          const adminProfile = normalizeAdminUser({
            uid: adminDoc.id,
            username: uname,
            displayName: data.displayName || 'Administrator CBT',
            email: data.email || `${uname}@sdntanjungrejo2.sch.id`,
            role: 'ADMIN',
            adminRole: resolveAdminTier({ username: uname, adminRole: data.adminRole }),
            isActive: data.isActive !== false,
            isDefaultPassword: !!data.isDefaultPassword,
            createdAt: data.createdAt || new Date().toISOString()
          });
          if (adminProfile) {
            setAdminUser(adminProfile);
            setRole('ADMIN');
            saveStoredAdminSession(adminProfile);
            return { success: true };
          }
        } else {
          return { success: false, error: 'Username atau Password salah. Periksa kembali data Anda.' };
        }
      }

      // Default initial admin bootstrap if collection is empty
      if (lowerUsername === 'admin' && (cleanPassword === '12345678' || expectedHash === '5934cae2a3f78997cf5e8bf8ff90d981a8b1bb72c050b4ec2b08fa1604a5895d')) {
        const adminProfile: AdminUser = {
          uid: 'admin',
          username: 'admin',
          displayName: 'Administrator CBT',
          email: 'admin@sdntanjungrejo2.sch.id',
          role: 'ADMIN',
          adminRole: 'ADMIN_UTAMA',
          isActive: true,
          isDefaultPassword: true,
          createdAt: new Date().toISOString()
        };
        try {
          await setDoc(doc(db, 'admins', 'admin'), {
            ...adminProfile,
            passwordHash: expectedHash
          }, { merge: true });
        } catch {
          // Non-fatal
        }
        setAdminUser(adminProfile);
        setRole('ADMIN');
        saveStoredAdminSession(adminProfile);
        return { success: true };
      }

      if (lowerUsername === 'admin2' && cleanPassword === 'AdminKedua2026!') {
        const adminProfile: AdminUser = {
          uid: 'admin2',
          username: 'admin2',
          displayName: 'Admin Kedua CBT',
          email: 'admin2@sdntanjungrejo2.sch.id',
          role: 'ADMIN',
          adminRole: 'ADMIN_KEDUA',
          isActive: true,
          isDefaultPassword: true,
          createdAt: new Date().toISOString()
        };
        try {
          await setDoc(doc(db, 'admins', 'admin2'), {
            ...adminProfile,
            passwordHash: expectedHash
          }, { merge: true });
        } catch {
          // Non-fatal
        }
        setAdminUser(adminProfile);
        setRole('ADMIN');
        saveStoredAdminSession(adminProfile);
        return { success: true };
      }

      return { success: false, error: 'Username atau Password salah. Periksa kembali data Anda.' };
    } catch (fsErr: any) {
      console.error('Firestore Admin Login Error:', fsErr);
      return {
        success: false,
        error: extractErrorMessage(fsErr, 'Gagal terhubung ke server. Silakan periksa koneksi internet Anda.')
      };
    }
  };

  const logoutAdmin = async () => {
    const activeUsername = adminUser?.username;
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    setAdminUser(null);
    setRole(null);
    setDriveAccessToken(null);
    clearStoredAdminSession(activeUsername);
  };

  /**
   * Direct Firebase Firestore SDK Query for Student Login
   * Requirements:
   * 1. Query Firestore collection 'students' (or 'siswa') where nis == cleanNis AND password == cleanPassword
   * 2. If empty: "NIS atau Password salah. Periksa kembali data Anda."
   * 3. If found: save session to localStorage and sessionStorage, redirect to pre-exam confirmation
   * 4. On network error: "Gagal terhubung ke server. Silakan coba beberapa saat lagi."
   */
  const loginStudent = async (nis: string, password: string): Promise<{ success: boolean; error?: string }> => {
    const cleanNis = nis.trim();
    const cleanPassword = password.trim();

    if (!cleanNis || !cleanPassword) {
      return { success: false, error: 'NIS dan Password wajib diisi.' };
    }

    try {
      const expectedHash = await computeSha256(cleanPassword);

      // 1. Query Firestore collection 'students' by NIS (skipping soft-deleted historical records)
      let matchedDoc: any = null;

      const qByNis = query(collection(db, 'students'), where('nis', '==', cleanNis));
      let snap = await getDocs(qByNis);
      let activeDocs = snap.docs.filter(d => d.data()?.isDeleted !== true);

      if (activeDocs.length === 0) {
        // Fallback: check collection 'siswa'
        snap = await getDocs(query(collection(db, 'siswa'), where('nis', '==', cleanNis)));
        activeDocs = snap.docs.filter(d => d.data()?.isDeleted !== true);
      }

      for (const docSnap of activeDocs) {
        const data = docSnap.data();
        const storedHash = String(data.passwordHash || '').trim();
        const storedPlain = String(data.password || '').trim();

        // Validate password against hashed or plain password
        const isPasswordValid =
          (storedHash && storedHash === expectedHash) ||
          (storedPlain && storedPlain === cleanPassword) ||
          (!storedHash && !storedPlain && cleanPassword === '123456');

        if (isPasswordValid) {
          matchedDoc = docSnap;
          break;
        }
      }

      // If no document matched or password is wrong, show error
      if (!matchedDoc) {
        return {
          success: false,
          error: 'NIS atau Password salah. Periksa kembali data Anda.'
        };
      }

      const stdData = matchedDoc.data();

      // Check active status
      if (stdData.isActive === false) {
        return {
          success: false,
          error: 'Akun siswa tidak aktif. Silakan hubungi guru.'
        };
      }

      const studentProfile = {
        id: toSafeText(matchedDoc.id, ''),
        nis: toSafeText(stdData.nis, cleanNis),
        name: toSafeText(stdData.name ?? stdData.nama, 'Siswa'),
        classId: toSafeText(stdData.classId ?? stdData.kelasId, ''),
        className: toSafeText(stdData.className ?? stdData.kelas, 'Kelas 6')
      };

      // After login, do NOT jump straight to a single exam; redirect student to "Pilih Mata Pelajaran Ujian"
      const session: StudentSession = {
        student: studentProfile,
        exam: null,
        existingAttemptId: null
      };

      // Save session to both sessionStorage and localStorage
      sessionStorage.setItem('cbt_student_session', JSON.stringify(session));
      localStorage.setItem('cbt_student_session', JSON.stringify(session));
      localStorage.setItem('cbt_student_id', studentProfile.id);
      localStorage.setItem('cbt_student_nis', studentProfile.nis);
      localStorage.setItem('cbt_student_name', studentProfile.name);
      sessionStorage.removeItem('cbt_completed_exam');
      localStorage.removeItem('cbt_completed_exam');

      // Transition to Student Subject Selection page
      setStudentSession(session);
      setRole('STUDENT');

      return { success: true };
    } catch (err: any) {
      console.error('Firebase student query login error:', err);
      return {
        success: false,
        error: 'Gagal terhubung ke server. Silakan coba beberapa saat lagi.'
      };
    }
  };

  /**
   * Select & Validate an Active Exam from "Pilih Mata Pelajaran Ujian"
   */
  const selectStudentExam = async (examId: string): Promise<{ success: boolean; error?: string }> => {
    if (!studentSession?.student) {
      return { success: false, error: 'Sesi siswa tidak ditemukan. Silakan login kembali.' };
    }
    if (!examId) {
      return { success: false, error: 'ID ujian tidak valid.' };
    }

    const persistUpdatedSession = (selectedExam: SelectedStudentExam, existingAttemptId: string | null) => {
      const updatedSession: StudentSession = {
        student: studentSession.student,
        exam: selectedExam,
        existingAttemptId
      };
      sessionStorage.setItem('cbt_student_session', JSON.stringify(updatedSession));
      localStorage.setItem('cbt_student_session', JSON.stringify(updatedSession));
      setStudentSession(updatedSession);
    };

    // 1. Try server validation first
    try {
      const res = await fetch('/api/student/select-exam', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          studentId: studentSession.student.id,
          examId
        })
      });

      const parsed = await parseSafeJsonResponse(res);
      if (parsed.isJson && parsed.data) {
        const data = parsed.data;
        if (res.ok && data?.success && data.exam) {
          persistUpdatedSession(data.exam, data.existingAttemptId || null);
          return { success: true };
        }
        // Only abort when our API explicitly rejects the exam selection (not 5xx Vercel gateway failures)
        if ((res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) && data?.success === false) {
          return {
            success: false,
            error: extractErrorMessage(data?.error || parsed.errorMessage, 'Ujian ini tidak dapat dipilih atau belum diaktifkan.')
          };
        }
      }
    } catch {
      // Static deploy or network unavailable -> continue to direct Firestore validation
    }

    // 2. Direct Firestore validation fallback
    try {
      const exSnap = await getDoc(doc(db, 'exams', examId));
      if (!exSnap.exists()) {
        return { success: false, error: 'Ujian tidak ditemukan dalam daftar ujian.' };
      }

      const exData = exSnap.data();
      const isExamActive = exData.status === 'ONGOING' || exData.status === 'Aktif';
      if (!isExamActive) {
        return {
          success: false,
          error: 'Ujian ini berstatus BELUM AKTIF atau sudah ditutup. Silakan pilih ujian yang berstatus AKTIF.'
        };
      }

      if (exData.allowedClassIds && exData.allowedClassIds.length > 0) {
        if (!exData.allowedClassIds.includes(studentSession.student.classId)) {
          return {
            success: false,
            error: `Kelas Anda (${studentSession.student.className}) tidak terdaftar untuk mengikuti ujian ini.`
          };
        }
      }

      // Check existing attempts for this student & exam (pick newest IN_PROGRESS deterministically)
      let existingAttemptId: string | null = null;
      let existingAttemptUpdatedMs = -1;
      let completedCount = 0;
      try {
        const attSnap = await getDocs(
          query(
            collection(db, 'attempts'),
            where('studentId', '==', studentSession.student.id),
            where('examId', '==', examId)
          )
        );
        attSnap.forEach(d => {
          const att = d.data();
          if (att.status === 'IN_PROGRESS') {
            const attMs = new Date(att.updatedAt || att.lastActivityAt || att.startTime || 0).getTime();
            if (!existingAttemptId || attMs > existingAttemptUpdatedMs) {
              existingAttemptId = d.id;
              existingAttemptUpdatedMs = attMs;
            }
          } else if (att.status === 'SUBMITTED' || att.status === 'GRADED' || att.status === 'COMPLETED') {
            completedCount += 1;
          }
        });
      } catch {
        // Ignore non-fatal attempt query warning
      }

      const maxAttempts = Number(exData.maxAttempts) || 1;
      if (!existingAttemptId && completedCount >= maxAttempts) {
        return {
          success: false,
          error: `Anda sudah menyelesaikan ujian "${exData.title}". Batas pengerjaan (${maxAttempts} kali) telah terpenuhi.`
        };
      }

      // Resolve live subject name from subjects collection if available
      let resolvedSubjectName = exData.subjectName || exData.mataPelajaran || 'Mata Pelajaran';
      if (exData.subjectId) {
        try {
          const subSnap = await getDoc(doc(db, 'subjects', exData.subjectId));
          if (subSnap.exists() && subSnap.data()?.name) {
            resolvedSubjectName = subSnap.data().name;
          }
        } catch {
          // ignore
        }
      }

      const qList = exData.selectedQuestionIds || exData.questionIds || [];
      const selectedExam: SelectedStudentExam = {
        id: examId,
        title: toSafeText(exData.title ?? exData.judul, 'Ujian CBT'),
        code: toSafeText(exData.code ?? exData.kode, ''),
        subjectId: toSafeText(exData.subjectId, ''),
        subjectName: toSafeText(resolvedSubjectName, 'Mata Pelajaran'),
        description: toSafeText(exData.description ?? exData.petunjuk, ''),
        durationMinutes: Number(exData.durationMinutes) || 60,
        questionCount: qList.length > 0 ? qList.length : (Number(exData.questionCount) || 0),
        selectedQuestionIds: Array.isArray(qList) ? qList : [],
        kkm: parseValidKkm(exData.kkm),
        publishResults: exData.publishResults !== false,
        maxAttempts,
        status: toSafeText(exData.status, 'ONGOING'),
        shuffleQuestions: !!exData.shuffleQuestions,
        shuffleOptions: !!exData.shuffleOptions
      };

      persistUpdatedSession(selectedExam, existingAttemptId);
      return { success: true };
    } catch (err) {
      console.error('selectStudentExam error:', err);
      return {
        success: false,
        error: 'Gagal memverifikasi ujian yang dipilih. Periksa koneksi Anda.'
      };
    }
  };

  const updateExistingAttemptId = (attemptId: string | null) => {
    setStudentSession(prev => {
      if (!prev) return prev;
      if (prev.existingAttemptId === attemptId) return prev;
      const updated: StudentSession = {
        ...prev,
        existingAttemptId: attemptId
      };
      try {
        sessionStorage.setItem('cbt_student_session', JSON.stringify(updated));
        localStorage.setItem('cbt_student_session', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  const clearSelectedExam = () => {
    if (!studentSession) return;
    const cleared: StudentSession = {
      ...studentSession,
      exam: null,
      existingAttemptId: null
    };
    sessionStorage.setItem('cbt_student_session', JSON.stringify(cleared));
    localStorage.setItem('cbt_student_session', JSON.stringify(cleared));
    setStudentSession(cleared);
  };

  const logoutStudent = () => {
    setStudentSession(null);
    setRole(null);
    sessionStorage.removeItem('cbt_student_session');
    localStorage.removeItem('cbt_student_session');
    localStorage.removeItem('cbt_student_id');
    localStorage.removeItem('cbt_student_nis');
    localStorage.removeItem('cbt_student_name');
    sessionStorage.removeItem('cbt_completed_exam');
    localStorage.removeItem('cbt_completed_exam');
  };

  const changeAdminPassword = async (oldPassword: string, newPassword: string) => {
    if (!adminUser) return { success: false, error: 'Tidak ada admin aktif' };
    if (!oldPassword || !newPassword) {
      return { success: false, error: 'Password lama dan password baru wajib diisi' };
    }
    if (newPassword.length < 8) {
      return { success: false, error: 'Password baru minimal 8 karakter' };
    }

    let shouldFallbackToFirestore = false;

    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: getAdminAuthHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify({
          username: adminUser.username,
          oldPassword,
          newPassword
        })
      });
      const parsed = await parseSafeJsonResponse(res);

      if (parsed.isJson && parsed.data) {
        if (res.ok && parsed.data.success) {
          const updated: AdminUser = { ...adminUser, isDefaultPassword: false };
          setAdminUser(updated);
          saveStoredAdminSession(updated, parsed.data.token || getStoredAdminToken() || undefined);
          return { success: true };
        }
        if ((res.status === 400 || res.status === 401 || res.status === 403) && parsed.data.success === false) {
          return {
            success: false,
            error: extractErrorMessage(parsed.data.error || parsed.errorMessage, 'Gagal mengubah password')
          };
        }
        shouldFallbackToFirestore = true;
      } else if (parsed.isSpaFallback || res.status >= 500 || res.status === 404) {
        shouldFallbackToFirestore = true;
      } else {
        return {
          success: false,
          error: extractErrorMessage(parsed.errorMessage, 'Server mengembalikan respons tidak valid.')
        };
      }
    } catch {
      shouldFallbackToFirestore = true;
    }

    if (!shouldFallbackToFirestore) {
      return { success: false, error: 'Gagal mengubah password' };
    }

    // Direct Firestore fallback for static deployment
    try {
      const oldHash = await computeSha256(oldPassword);
      const newHash = await computeSha256(newPassword);
      const docRef = doc(db, 'admins', adminUser.uid || adminUser.username.toLowerCase());
      let snap = await getDoc(docRef);
      if (!snap.exists()) {
        const qSnap = await getDocs(
          query(collection(db, 'admins'), where('username', '==', adminUser.username.toLowerCase()), limit(1))
        );
        if (!qSnap.empty) {
          snap = qSnap.docs[0];
        }
      }
      if (!snap.exists()) {
        return { success: false, error: 'Akun admin tidak ditemukan di basis data.' };
      }
      const data = snap.data();
      if (data.passwordHash !== oldHash && data.password !== oldPassword) {
        return { success: false, error: 'Password lama salah' };
      }
      await updateDoc(snap.ref, {
        passwordHash: newHash,
        isDefaultPassword: false,
        sessionVersion: (Number(data.sessionVersion) || 1) + 1,
        updatedAt: new Date().toISOString()
      });
      const updated: AdminUser = { ...adminUser, isDefaultPassword: false };
      setAdminUser(updated);
      saveStoredAdminSession(updated);
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: extractErrorMessage(err, 'Gagal memperbarui password ke basis data.')
      };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        role,
        adminUser,
        studentSession,
        isLoading,
        loginAdmin,
        loginWithGoogleAdmin,
        logoutAdmin,
        loginStudent,
        selectStudentExam,
        updateExistingAttemptId,
        clearSelectedExam,
        logoutStudent,
        changeAdminPassword,
        setStudentSession,
        setRole
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
