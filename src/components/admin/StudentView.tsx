import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  collection,
  onSnapshot,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  deleteField
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Student, SchoolClass } from '../../types';
import {
  adminFetch,
  parseSafeJsonResponse,
  isPrimaryAdmin,
  hashPasswordClient,
  saveStoredAdminSession,
  getStoredAdminSession,
  extractErrorMessage,
  toSafeText,
  type SafeJsonResult
} from '../../lib/adminAuth';
import { useAuth } from '../../context/AuthContext';
import {
  downloadStudentImportTemplate,
  parseAndValidateStudentFile,
  normalizeClassLookupKey,
  resolveClassMatch,
  type ParsedStudentImportRow,
  type StudentImportSummary,
  type StudentImportErrorItem
} from '../../lib/studentImport';
import {
  Plus,
  Search,
  Upload,
  Download,
  Edit2,
  Trash2,
  CheckCircle,
  XCircle,
  FileSpreadsheet,
  AlertCircle,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
  Sparkles,
  Copy,
  Check,
  FileUp,
  RefreshCw,
  ShieldAlert,
  AlertTriangle,
  Printer
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { PrintCardsModal } from './PrintCardsModal';

interface StudentViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

// Generate random 6-character alphanumeric password (excluding ambiguous characters like 0, O, 1, I)
function generateRandomPassword(length = 6): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let res = '';
  for (let i = 0; i < length; i++) {
    res += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return res;
}

function isStaticSpaFallbackResponse(parsed: SafeJsonResult<any>): boolean {
  return parsed.isSpaFallback || (!parsed.isJson && parsed.isHtml && parsed.status < 500);
}

function mapFirestoreStudentDoc(
  docId: string,
  d: Record<string, any>,
  cachedDisplayPassword?: string | null
): Student {
  const nis = toSafeText(d.nis, '').trim();
  const name = toSafeText(d.name ?? d.nama, '').trim();
  const classId = toSafeText(d.classId ?? d.kelasId, '').trim();
  const className = toSafeText(d.className ?? d.kelas, 'Kelas').trim() || 'Kelas';
  const genderRaw = toSafeText(d.gender ?? d.jenisKelamin, 'L').trim().toUpperCase();
  const gender: 'L' | 'P' = genderRaw === 'P' ? 'P' : 'L';
  const isActive = d.isActive !== false;
  const legacyPlain = toSafeText(d.password, '').trim() || null;
  const displayPassword =
    cachedDisplayPassword !== undefined
      ? toSafeText(cachedDisplayPassword, '').trim() || null
      : legacyPlain;

  return {
    id: toSafeText(docId, ''),
    nis,
    name,
    classId,
    className,
    gender,
    role: 'STUDENT',
    isActive,
    displayPassword,
    needsPasswordReset: !displayPassword,
    createdAt: toSafeText(d.createdAt, ''),
    updatedAt: d.updatedAt ? toSafeText(d.updatedAt, '') || undefined : undefined
  };
}

function sortStudentsByNis(list: Student[]): Student[] {
  return [...list].sort((a, b) =>
    String(a.nis || '').localeCompare(String(b.nis || ''), 'id', {
      numeric: true,
      sensitivity: 'base'
    })
  );
}

export const StudentView: React.FC<StudentViewProps> = ({ onShowToast }) => {
  const { adminUser } = useAuth();
  const canManageStudents = isPrimaryAdmin(adminUser);

  const [students, setStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState<boolean>(true);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [search, setSearch] = useState('');
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');

  // Cache server-decrypted displayPassword by doc ID / NIS so live Firestore snapshots preserve decrypted previews
  const decryptedPasswordCacheRef = useRef<Map<string, string | null>>(new Map());

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [isSavingStudent, setIsSavingStudent] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);

  // Excel / CSV Import Modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedImportFile, setSelectedImportFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [importFileError, setImportFileError] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedStudentImportRow[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<StudentImportSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Form State
  const [formNis, setFormNis] = useState('');
  const [formName, setFormName] = useState('');
  const [formClassId, setFormClassId] = useState('');
  const [formGender, setFormGender] = useState<'L' | 'P'>('L');
  const [formPassword, setFormPassword] = useState('');
  const [showFormPassword, setShowFormPassword] = useState(true);
  const [formIsActive, setFormIsActive] = useState(true);

  // Quick copy feedback & eye visibility toggle for table password
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hiddenPasswordIds, setHiddenPasswordIds] = useState<Record<string, boolean>>({});

  // Dedicated Quick Reset Password modal (especially for legacy hash-only rows)
  const [resetTargetStudent, setResetTargetStudent] = useState<Student | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(true);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  // Bulk selection & mass delete states
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [deleteAllConfirmChecked, setDeleteAllConfirmChecked] = useState(false);
  const [deleteAllConfirmPhrase, setDeleteAllConfirmPhrase] = useState('');
  const [isDeletingAll, setIsDeletingAll] = useState(false);

  // Print Exam Participant Cards Modal
  const [showPrintCardsModal, setShowPrintCardsModal] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const logAuditFirestore = useCallback(
    async (action: string, details: string) => {
      try {
        await addDoc(collection(db, 'auditLogs'), {
          id: 'log-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
          action,
          details,
          user: adminUser?.username || 'admin',
          timestamp: new Date().toISOString()
        });
      } catch {
        // Non-fatal audit log failure
      }
    },
    [adminUser?.username]
  );

  const cacheDisplayPasswords = useCallback((items: Student[]) => {
    for (const item of items) {
      if (item.displayPassword !== undefined) {
        if (item.id) decryptedPasswordCacheRef.current.set(item.id, item.displayPassword ?? null);
        if (item.nis) {
          decryptedPasswordCacheRef.current.set(
            `nis:${String(item.nis).trim().toLowerCase()}`,
            item.displayPassword ?? null
          );
        }
      }
    }
  }, []);

  const fetchStudentsFromServer = useCallback(async () => {
    if (!canManageStudents) return;
    try {
      let res = await adminFetch('/api/admin/students');
      let parsed = await parseSafeJsonResponse(res);

      // If token expired/missing across Republish and Google Admin is signed in, refresh token automatically once
      if (res.status === 401 && auth.currentUser?.email) {
        try {
          const gRes = await fetch('/api/auth/google-admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              uid: auth.currentUser.uid,
              email: auth.currentUser.email,
              displayName: auth.currentUser.displayName || 'Administrator CBT'
            })
          });
          const gParsed = await parseSafeJsonResponse(gRes);
          if (gParsed.isJson && gRes.ok && gParsed.data?.token) {
            const existingSession = getStoredAdminSession();
            if (existingSession) {
              saveStoredAdminSession(existingSession, gParsed.data.token);
            }
            res = await adminFetch('/api/admin/students');
            parsed = await parseSafeJsonResponse(res);
          }
        } catch {
          // Ignore refresh error
        }
      }

      if (parsed.isJson && parsed.ok && Array.isArray(parsed.data?.students)) {
        const serverList: Student[] = parsed.data.students.map((raw: any) =>
          mapFirestoreStudentDoc(
            toSafeText(raw?.id, ''),
            raw || {},
            raw?.displayPassword !== undefined
              ? toSafeText(raw.displayPassword, '').trim() || null
              : undefined
          )
        );
        cacheDisplayPasswords(serverList);
        setStudents(prev => {
          // If Firestore snapshot already loaded, merge decrypted passwords by id/nis so counts always match Firestore
          if (prev.length > 0 && serverList.length === prev.length) {
            const byId = new Map(serverList.map(s => [s.id, s]));
            const byNis = new Map(
              serverList.map(s => [String(s.nis || '').trim().toLowerCase(), s])
            );
            return sortStudentsByNis(
              prev.map(fsItem => {
                const match =
                  byId.get(fsItem.id) ||
                  byNis.get(String(fsItem.nis || '').trim().toLowerCase());
                if (!match) return fsItem;
                return {
                  ...fsItem,
                  displayPassword:
                    match.displayPassword !== undefined
                      ? match.displayPassword
                      : fsItem.displayPassword,
                  needsPasswordReset:
                    match.displayPassword !== undefined
                      ? !match.displayPassword
                      : fsItem.needsPasswordReset
                };
              })
            );
          }
          return sortStudentsByNis(serverList);
        });
        setLoadingStudents(false);
      }
    } catch (apiErr) {
      // Non-fatal in static SPA mode; Firestore onSnapshot keeps students populated
      console.warn('Server students enrichment notice:', apiErr);
    }
  }, [canManageStudents, cacheDisplayPasswords]);

  useEffect(() => {
    if (!canManageStudents) return;
    let isMounted = true;

    const unsubStudents = onSnapshot(
      collection(db, 'students'),
      snap => {
        if (!isMounted) return;
        const list: Student[] = [];
        snap.docs.forEach(d => {
          const data = d.data() || {};
          if (data.isDeleted === true) return;
          const nisKey = `nis:${String(data.nis ?? '').trim().toLowerCase()}`;
          const cached =
            decryptedPasswordCacheRef.current.get(d.id) ??
            decryptedPasswordCacheRef.current.get(nisKey);
          list.push(mapFirestoreStudentDoc(d.id, data, cached));
        });
        setStudents(sortStudentsByNis(list));
        setLoadingStudents(false);
        fetchStudentsFromServer();
      },
      err => {
        console.warn('Firestore students listener notice:', extractErrorMessage(err));
        setLoadingStudents(false);
        fetchStudentsFromServer();
      }
    );

    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      snap => {
        if (!isMounted) return;
        const list: SchoolClass[] = [];
        snap.forEach(d => {
          const data = d.data() || {};
          list.push({
            id: d.id,
            ...data,
            name: toSafeText(data.name, 'Kelas')
          } as SchoolClass);
        });
        list.sort((a, b) => a.gradeLevel - b.gradeLevel || a.name.localeCompare(b.name));
        setClasses(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'classes')
    );

    return () => {
      isMounted = false;
      unsubStudents();
      unsubClasses();
    };
  }, [canManageStudents, fetchStudentsFromServer]);

  // Keep selectedIds pruned when student rows change
  useEffect(() => {
    const validIds = new Set(students.map(s => s.id));
    setSelectedIds(prev => {
      const next = prev.filter(id => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [students]);

  const openAddModal = () => {
    if (!canManageStudents) {
      onShowToast('Anda tidak memiliki akses untuk menambah data siswa.', 'error');
      return;
    }
    setEditingStudent(null);
    setFormNis('');
    setFormName('');
    setFormClassId(classes[0]?.id || '');
    setFormGender('L');
    setFormPassword(generateRandomPassword());
    setShowFormPassword(true);
    setFormIsActive(true);
    setShowAddEditModal(true);
  };

  const openEditModal = (std: Student) => {
    if (!canManageStudents) {
      onShowToast('Anda tidak memiliki akses untuk mengubah data siswa.', 'error');
      return;
    }
    const matchedClass =
      classes.find(c => c.id === std.classId) ||
      resolveClassMatch(std.className || '', classes);
    setEditingStudent(std);
    setFormNis(std.nis);
    setFormName(std.name);
    setFormClassId(matchedClass?.id || std.classId || '');
    setFormGender(std.gender || 'L');
    setFormPassword(std.displayPassword || '');
    setShowFormPassword(true);
    setFormIsActive(std.isActive);
    setShowAddEditModal(true);
  };

  const openResetPasswordModal = (std: Student) => {
    if (!canManageStudents) {
      onShowToast('Anda tidak memiliki akses untuk mengatur ulang password siswa.', 'error');
      return;
    }
    setResetTargetStudent(std);
    setResetPasswordValue(generateRandomPassword());
    setShowResetPassword(true);
  };

  const handleToggleRowPasswordVisibility = (studentId: string) => {
    setHiddenPasswordIds(prev => ({
      ...prev,
      [studentId]: !prev[studentId]
    }));
  };

  const handleCopyPassword = (std: Student) => {
    const plain = std.displayPassword;
    if (!plain) {
      openResetPasswordModal(std);
      return;
    }
    navigator.clipboard.writeText(plain);
    setCopiedId(std.id);
    onShowToast(`Password siswa ${std.name} disalin: ${plain}`, 'info');
    setTimeout(() => {
      setCopiedId(null);
    }, 2000);
  };

  const resetPasswordInFirestore = async (target: Student, cleanPass: string): Promise<Student> => {
    const passwordHash = await hashPasswordClient(cleanPass);
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'students', target.id), {
      passwordHash,
      encryptedPassword: deleteField(),
      password: deleteField(),
      updatedAt: nowIso
    });
    await logAuditFirestore(
      'RESET_STUDENT_PASSWORD',
      `Atur ulang password siswa ${target.name} (NIS: ${target.nis})`
    );
    return {
      ...target,
      displayPassword: null,
      needsPasswordReset: true,
      updatedAt: nowIso
    };
  };

  const handleResetStudentPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageStudents || !resetTargetStudent) return;
    const cleanPass = resetPasswordValue.trim();
    if (!cleanPass) {
      onShowToast('Password baru wajib diisi', 'error');
      return;
    }

    setIsResettingPassword(true);
    try {
      let useFirestoreFallback = false;
      try {
        const res = await adminFetch('/api/admin/students/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: resetTargetStudent.id,
            nis: resetTargetStudent.nis,
            password: cleanPass
          })
        });
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(
              extractErrorMessage(
                parsed.data?.error || parsed.errorMessage,
                'Gagal mengatur ulang password siswa.'
              )
            );
          }
          const updatedStd = parsed.data.student
            ? mapFirestoreStudentDoc(
                toSafeText(parsed.data.student.id, resetTargetStudent.id),
                parsed.data.student,
                parsed.data.student.displayPassword !== undefined
                  ? toSafeText(parsed.data.student.displayPassword, '').trim() || null
                  : undefined
              )
            : undefined;
          if (updatedStd) {
            cacheDisplayPasswords([updatedStd]);
            setStudents(prev =>
              prev.map(s =>
                s.id === updatedStd.id || s.nis === updatedStd.nis ? updatedStd : s
              )
            );
          } else {
            await fetchStudentsFromServer();
          }
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal mengatur ulang password siswa.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        decryptedPasswordCacheRef.current.delete(resetTargetStudent.id);
        decryptedPasswordCacheRef.current.delete(
          `nis:${String(resetTargetStudent.nis || '').trim().toLowerCase()}`
        );
        const updatedStd = await resetPasswordInFirestore(resetTargetStudent, cleanPass);
        setStudents(prev => prev.map(s => (s.id === updatedStd.id ? updatedStd : s)));
      }

      onShowToast(`Password siswa ${resetTargetStudent.name} berhasil diatur ulang`, 'success');
      setResetTargetStudent(null);
      setResetPasswordValue('');
    } catch (err: any) {
      onShowToast('Gagal mengatur ulang password: ' + extractErrorMessage(err, 'Error'), 'error');
    } finally {
      setIsResettingPassword(false);
    }
  };

  const saveStudentInFirestore = async (params: {
    editing: Student | null;
    cleanNis: string;
    cleanName: string;
    classId: string;
    className: string;
    gender: 'L' | 'P';
    isActive: boolean;
    typedPassword: string;
  }) => {
    const { editing, cleanNis, cleanName, classId, className, gender, isActive, typedPassword } =
      params;

    // Duplicate check against live Firestore collection (ignore soft-deleted rows)
    const snap = await getDocs(collection(db, 'students'));
    for (const d of snap.docs) {
      if (editing && d.id === editing.id) continue;
      const dData = d.data();
      if (dData?.isDeleted === true) continue;
      if (String(dData?.nis ?? '').trim().toLowerCase() === cleanNis.toLowerCase()) {
        throw new Error(
          `NIS ${cleanNis} sudah digunakan oleh siswa ${String(dData?.name || dData?.nama || cleanNis)}`
        );
      }
    }

    const nowIso = new Date().toISOString();
    if (editing) {
      const updatePayload: Record<string, any> = {
        nis: cleanNis,
        name: cleanName,
        classId,
        className,
        gender,
        isActive,
        updatedAt: nowIso
      };
      if (typedPassword) {
        updatePayload.passwordHash = await hashPasswordClient(typedPassword);
        updatePayload.encryptedPassword = deleteField();
        updatePayload.password = deleteField();
        decryptedPasswordCacheRef.current.delete(editing.id);
        decryptedPasswordCacheRef.current.delete(`nis:${cleanNis.toLowerCase()}`);
      }
      await updateDoc(doc(db, 'students', editing.id), updatePayload);
      await logAuditFirestore('EDIT_STUDENT', `Ubah siswa: ${cleanName} (NIS: ${cleanNis})`);
    } else {
      const passwordHash = await hashPasswordClient(typedPassword);
      await addDoc(collection(db, 'students'), {
        nis: cleanNis,
        name: cleanName,
        classId,
        className,
        gender,
        passwordHash,
        role: 'STUDENT',
        isActive,
        createdAt: nowIso
      });
      await logAuditFirestore('ADD_STUDENT', `Tambah siswa: ${cleanName} (NIS: ${cleanNis})`);
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageStudents || isSavingStudent) {
      if (!canManageStudents) {
        onShowToast('Anda tidak memiliki akses ke fitur ini.', 'error');
      }
      return;
    }
    if (!formNis.trim() || !formName.trim() || !formClassId) {
      onShowToast('Harap lengkapi semua kolom wajib', 'error');
      return;
    }

    const cleanNis = formNis.trim();
    const cleanName = formName.trim();
    const typedPassword = formPassword.trim();
    if (!editingStudent && !typedPassword) {
      onShowToast('Password siswa wajib diisi', 'error');
      return;
    }

    // Check duplicate NIS in current view list first
    const duplicate = students.find(
      s =>
        String(s.nis || '').trim().toLowerCase() === cleanNis.toLowerCase() &&
        s.id !== editingStudent?.id
    );
    if (duplicate) {
      onShowToast(`NIS ${cleanNis} sudah digunakan oleh siswa ${duplicate.name}`, 'error');
      return;
    }

    const selectedClass = classes.find(c => c.id === formClassId);
    const className =
      selectedClass?.name ||
      (editingStudent && editingStudent.classId === formClassId
        ? editingStudent.className
        : '') ||
      'Kelas';

    const payload: Record<string, any> = {
      nis: cleanNis,
      name: cleanName,
      classId: formClassId,
      className,
      gender: formGender,
      isActive: formIsActive
    };

    if (typedPassword) {
      payload.password = typedPassword;
    }

    setIsSavingStudent(true);
    try {
      let useFirestoreFallback = false;
      try {
        const res = await adminFetch('/api/admin/students', {
          method: editingStudent ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editingStudent ? { id: editingStudent.id, ...payload } : payload)
        });
        const parsed = await parseSafeJsonResponse(res);

        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(
              extractErrorMessage(
                parsed.data?.error || parsed.errorMessage,
                editingStudent
                  ? 'Gagal memperbarui data siswa.'
                  : 'Gagal menambahkan siswa baru.'
              )
            );
          }
          if (parsed.data.student) {
            cacheDisplayPasswords([
              mapFirestoreStudentDoc(
                toSafeText(parsed.data.student.id, ''),
                parsed.data.student,
                parsed.data.student.displayPassword !== undefined
                  ? toSafeText(parsed.data.student.displayPassword, '').trim() || null
                  : undefined
              )
            ]);
          }
          await fetchStudentsFromServer();
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal menyimpan data siswa.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        await saveStudentInFirestore({
          editing: editingStudent,
          cleanNis,
          cleanName,
          classId: formClassId,
          className,
          gender: formGender,
          isActive: formIsActive,
          typedPassword
        });
      }

      onShowToast(
        editingStudent
          ? 'Data siswa & password berhasil diperbarui'
          : 'Siswa baru berhasil ditambahkan beserta password login',
        'success'
      );
      setShowAddEditModal(false);
    } catch (err: any) {
      onShowToast('Gagal menyimpan: ' + extractErrorMessage(err, 'Error'), 'error');
    } finally {
      setIsSavingStudent(false);
    }
  };

  const handleToggleStatus = async (std: Student) => {
    if (!canManageStudents) return;
    const nextActive = !std.isActive;
    try {
      let useFirestoreFallback = false;
      try {
        const res = await adminFetch('/api/admin/students', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: std.id, nis: std.nis, isActive: nextActive })
        });
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(extractErrorMessage(parsed.data?.error || parsed.errorMessage, 'Gagal mengubah status.'));
          }
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal mengubah status.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        await updateDoc(doc(db, 'students', std.id), {
          isActive: nextActive,
          updatedAt: new Date().toISOString()
        });
      }

      setStudents(prev => prev.map(s => (s.id === std.id ? { ...s, isActive: nextActive } : s)));
      onShowToast(
        `Status siswa ${std.name} diubah menjadi ${nextActive ? 'Aktif' : 'Nonaktif'}`,
        'info'
      );
    } catch (err: any) {
      onShowToast('Gagal mengubah status: ' + extractErrorMessage(err, 'Error'), 'error');
    }
  };

  const collectAttemptStudentSetsInFirestore = async () => {
    const attSnap = await getDocs(collection(db, 'attempts'));
    const attemptStudentIds = new Set<string>();
    const attemptStudentNis = new Set<string>();
    attSnap.forEach(d => {
      const ad = d.data();
      if (ad?.studentId) attemptStudentIds.add(String(ad.studentId));
      if (ad?.studentNis) attemptStudentNis.add(String(ad.studentNis).trim().toLowerCase());
    });
    return { attemptStudentIds, attemptStudentNis };
  };

  const handleDeleteStudent = async () => {
    if (!studentToDelete || !canManageStudents) return;
    const deletedTarget = studentToDelete;
    try {
      let useFirestoreFallback = false;
      try {
        const res = await adminFetch(
          `/api/admin/students?id=${encodeURIComponent(deletedTarget.id)}`,
          { method: 'DELETE' }
        );
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(extractErrorMessage(parsed.data?.error || parsed.errorMessage, 'Gagal menghapus siswa.'));
          }
          await fetchStudentsFromServer();
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal menghapus siswa.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        const { attemptStudentIds, attemptStudentNis } =
          await collectAttemptStudentSetsInFirestore();
        const nisLower = String(deletedTarget.nis || '').trim().toLowerCase();
        const hasAttempts =
          attemptStudentIds.has(deletedTarget.id) ||
          (!!nisLower && attemptStudentNis.has(nisLower));
        const nowIso = new Date().toISOString();
        const adminUsername = adminUser?.username || 'admin';

        if (hasAttempts) {
          await updateDoc(doc(db, 'students', deletedTarget.id), {
            isDeleted: true,
            isActive: false,
            deletedAt: nowIso,
            deletedBy: adminUsername,
            updatedAt: nowIso
          });
        } else {
          await deleteDoc(doc(db, 'students', deletedTarget.id));
        }

        await logAuditFirestore(
          'DELETE_STUDENT',
          `Hapus siswa: ${deletedTarget.name} (NIS: ${deletedTarget.nis})${
            hasAttempts ? ' [soft-delete riwayat ujian]' : ''
          }`
        );
      }

      decryptedPasswordCacheRef.current.delete(deletedTarget.id);
      if (deletedTarget.nis) {
        decryptedPasswordCacheRef.current.delete(
          `nis:${String(deletedTarget.nis).trim().toLowerCase()}`
        );
      }
      setSelectedIds(prev => prev.filter(id => id !== deletedTarget.id));
      setStudents(prev => prev.filter(s => s.id !== deletedTarget.id));

      onShowToast(`Data siswa ${deletedTarget.name} telah dihapus`, 'success');
      setShowDeleteModal(false);
      setStudentToDelete(null);
    } catch (err: any) {
      onShowToast('Gagal menghapus siswa: ' + extractErrorMessage(err, 'Error'), 'error');
    }
  };

  const handleDeleteSelectedStudents = async () => {
    if (!canManageStudents || selectedIds.length === 0 || isDeletingBulk) return;
    const idsToDelete = [...selectedIds];
    setIsDeletingBulk(true);

    try {
      let useFirestoreFallback = false;
      let deletedCount = idsToDelete.length;

      try {
        const res = await adminFetch('/api/admin/students/bulk-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: idsToDelete })
        });
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(
              extractErrorMessage(parsed.data?.error || parsed.errorMessage, 'Gagal menghapus siswa terpilih.')
            );
          }
          deletedCount = Number(parsed.data.deletedCount ?? idsToDelete.length);
          await fetchStudentsFromServer();
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal menghapus siswa terpilih.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        const [{ attemptStudentIds, attemptStudentNis }, stdSnap] = await Promise.all([
          collectAttemptStudentSetsInFirestore(),
          getDocs(collection(db, 'students'))
        ]);
        const targetIdSet = new Set(idsToDelete);
        const nowIso = new Date().toISOString();
        const adminUsername = adminUser?.username || 'admin';
        let hardCount = 0;
        let softCount = 0;

        for (const d of stdSnap.docs) {
          if (!targetIdSet.has(d.id)) continue;
          const data = d.data() || {};
          if (data.isDeleted === true) continue;
          const nisLower = String(data.nis ?? '').trim().toLowerCase();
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
            softCount++;
          } else {
            await deleteDoc(doc(db, 'students', d.id));
            hardCount++;
          }
        }

        deletedCount = hardCount + softCount;
        await logAuditFirestore(
          'BULK_DELETE_STUDENTS',
          `Hapus massal ${deletedCount} siswa (${hardCount} permanen, ${softCount} soft-delete riwayat ujian)`
        );
      }

      const deletedSet = new Set(idsToDelete);
      for (const s of students) {
        if (deletedSet.has(s.id)) {
          decryptedPasswordCacheRef.current.delete(s.id);
          if (s.nis) {
            decryptedPasswordCacheRef.current.delete(
              `nis:${String(s.nis).trim().toLowerCase()}`
            );
          }
        }
      }
      setSelectedIds([]);
      setStudents(prev => prev.filter(s => !deletedSet.has(s.id)));
      setShowBulkDeleteModal(false);
      onShowToast(`${deletedCount} data siswa berhasil dihapus`, 'success');
    } catch (err: any) {
      onShowToast('Gagal menghapus siswa terpilih: ' + extractErrorMessage(err, 'Error'), 'error');
    } finally {
      setIsDeletingBulk(false);
    }
  };

  const openDeleteAllModal = () => {
    if (!canManageStudents) {
      onShowToast('Hanya Admin Utama yang dapat menghapus seluruh data siswa.', 'error');
      return;
    }
    if (students.length === 0) {
      onShowToast('Tidak ada data siswa untuk dihapus.', 'info');
      return;
    }
    setDeleteAllConfirmChecked(false);
    setDeleteAllConfirmPhrase('');
    setShowDeleteAllModal(true);
  };

  const handleDeleteAllStudents = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageStudents || isDeletingAll) return;
    if (!deleteAllConfirmChecked || deleteAllConfirmPhrase.trim().toUpperCase() !== 'HAPUS SEMUA SISWA') {
      onShowToast('Harap centang persetujuan dan ketik HAPUS SEMUA SISWA.', 'error');
      return;
    }

    setIsDeletingAll(true);
    try {
      let useFirestoreFallback = false;
      let deletedCount = students.length;

      try {
        const res = await adminFetch('/api/admin/students/delete-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPhrase: deleteAllConfirmPhrase.trim() })
        });
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(
              extractErrorMessage(
                parsed.data?.error || parsed.errorMessage,
                'Gagal menghapus seluruh data siswa.'
              )
            );
          }
          deletedCount = Number(parsed.data.deletedCount ?? students.length);
          await fetchStudentsFromServer();
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(extractErrorMessage(parsed.errorMessage, 'Gagal menghapus seluruh data siswa.'));
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        const [{ attemptStudentIds, attemptStudentNis }, stdSnap] = await Promise.all([
          collectAttemptStudentSetsInFirestore(),
          getDocs(collection(db, 'students'))
        ]);
        const nowIso = new Date().toISOString();
        const adminUsername = adminUser?.username || 'admin';
        let hardCount = 0;
        let softCount = 0;

        for (const d of stdSnap.docs) {
          const data = d.data() || {};
          if (data.isDeleted === true) continue;
          const nisLower = String(data.nis ?? '').trim().toLowerCase();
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
            softCount++;
          } else {
            await deleteDoc(doc(db, 'students', d.id));
            hardCount++;
          }
        }

        deletedCount = hardCount + softCount;
        await logAuditFirestore(
          'DELETE_ALL_STUDENTS',
          `Menghapus seluruh data siswa (${deletedCount} siswa: ${hardCount} permanen, ${softCount} soft-delete riwayat ujian)`
        );
      }

      decryptedPasswordCacheRef.current.clear();
      setSelectedIds([]);
      setStudents([]);
      setCurrentPage(1);
      setShowDeleteAllModal(false);
      setDeleteAllConfirmChecked(false);
      setDeleteAllConfirmPhrase('');
      onShowToast(`Seluruh data siswa (${deletedCount} siswa) berhasil dihapus`, 'success');
    } catch (err: any) {
      onShowToast('Gagal menghapus seluruh data siswa: ' + extractErrorMessage(err, 'Error'), 'error');
    } finally {
      setIsDeletingAll(false);
    }
  };

  const resetImportModalState = () => {
    setSelectedImportFile(null);
    setImportFileError(null);
    setParsedRows([]);
    setImportSummary(null);
    setIsDraggingFile(false);
    setIsParsingFile(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const openImportModal = () => {
    if (!canManageStudents) {
      onShowToast('Anda tidak memiliki akses ke fitur Import Data Siswa.', 'error');
      return;
    }
    resetImportModalState();
    setShowImportModal(true);
  };

  const handleImportFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    setSelectedImportFile(file);
    setImportFileError(null);
    setImportSummary(null);
    setParsedRows([]);
    setIsParsingFile(true);

    try {
      const result = await parseAndValidateStudentFile(file, classes, students);
      if (!result.success) {
        setImportFileError(extractErrorMessage(result.fileError, 'File gagal dibaca.'));
        setParsedRows([]);
      } else {
        setParsedRows(result.rows);
      }
    } catch (err: any) {
      setImportFileError(extractErrorMessage(err, 'Terjadi kesalahan saat membaca file.'));
      setParsedRows([]);
    } finally {
      setIsParsingFile(false);
    }
  };

  const executeImportInFirestore = async (
    validRows: ParsedStudentImportRow[]
  ): Promise<{ successCount: number; runtimeErrors: StudentImportErrorItem[] }> => {
    const existingSnap = await getDocs(collection(db, 'students'));
    const existingNisSet = new Set<string>();
    existingSnap.forEach(d => {
      const dData = d.data();
      if (dData?.isDeleted === true) return;
      const n = String(dData?.nis ?? '').trim().toLowerCase();
      if (n) existingNisSet.add(n);
    });

    const classesSnap = await getDocs(collection(db, 'classes'));
    const liveClasses: SchoolClass[] = classesSnap.docs.map(
      d => ({ id: d.id, ...d.data() } as SchoolClass)
    );

    let successCount = 0;
    const runtimeErrors: StudentImportErrorItem[] = [];

    for (const row of validRows) {
      const cleanNis = String(row.nis ?? '').trim();
      const nisLower = cleanNis.toLowerCase();
      if (existingNisSet.has(nisLower)) {
        runtimeErrors.push({
          row: row.rowNumber,
          nis: cleanNis,
          name: row.name,
          reason: `NIS "${cleanNis}" sudah terdaftar di database`
        });
        continue;
      }

      const matchedClass =
        liveClasses.find(c => c.id === row.matchedClassId) ||
        resolveClassMatch(row.matchedClassName || row.rawClassName, liveClasses);

      if (liveClasses.length > 0 && !matchedClass) {
        runtimeErrors.push({
          row: row.rowNumber,
          nis: cleanNis,
          name: row.name,
          reason: `Kelas "${row.rawClassName || row.matchedClassName}" tidak ditemukan di Data Kelas`
        });
        continue;
      }

      try {
        const passwordHash = await hashPasswordClient(row.password);
        await addDoc(collection(db, 'students'), {
          nis: cleanNis,
          name: row.name.trim(),
          classId: matchedClass?.id || row.matchedClassId,
          className: matchedClass?.name || row.matchedClassName,
          gender: row.gender === 'P' ? 'P' : 'L',
          passwordHash,
          role: 'STUDENT',
          isActive: row.isActive !== false,
          createdAt: new Date().toISOString()
        });
        existingNisSet.add(nisLower);
        successCount++;
      } catch (rowErr: any) {
        runtimeErrors.push({
          row: row.rowNumber,
          nis: cleanNis,
          name: row.name,
          reason: `Gagal menyimpan ke database: ${extractErrorMessage(rowErr, 'Error')}`
        });
      }
    }

    await logAuditFirestore(
      'IMPORT_STUDENTS',
      `Import massal siswa: ${successCount} berhasil, ${runtimeErrors.length} gagal`
    );

    return { successCount, runtimeErrors };
  };

  const handleExecuteImport = async () => {
    if (!canManageStudents) {
      onShowToast('Anda tidak memiliki akses untuk melakukan import data siswa.', 'error');
      return;
    }

    const validRows = parsedRows.filter(r => r.isValid);
    const invalidRows = parsedRows.filter(r => !r.isValid);

    if (validRows.length === 0) {
      onShowToast('Tidak ada data siswa yang valid untuk diimpor.', 'error');
      return;
    }

    const preValidationErrors: StudentImportErrorItem[] = invalidRows.map(r => ({
      row: r.rowNumber,
      nis: r.nis || undefined,
      name: r.name || undefined,
      reason: r.errors.join('; ')
    }));

    setIsImporting(true);
    setImportFileError(null);

    try {
      const payloadStudents = validRows.map(r => ({
        rowNumber: r.rowNumber,
        nis: r.nis,
        name: r.name,
        classId: r.matchedClassId,
        className: r.matchedClassName,
        rawGender: r.rawGender,
        gender: r.gender,
        password: r.password,
        rawStatus: r.rawStatus,
        isActive: r.isActive
      }));

      let successCount = 0;
      let runtimeErrors: StudentImportErrorItem[] = [];
      let useFirestoreFallback = false;

      try {
        const res = await adminFetch('/api/admin/bulk-import-students', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ students: payloadStudents })
        });
        const parsed = await parseSafeJsonResponse(res);

        if (parsed.isJson) {
          if (!parsed.ok || !parsed.data?.success) {
            throw new Error(
              extractErrorMessage(
                parsed.data?.error || parsed.errorMessage,
                'Gagal memproses import data siswa di server.'
              )
            );
          }
          successCount = Number(parsed.data.successCount || 0);
          runtimeErrors = Array.isArray(parsed.data.errors) ? parsed.data.errors : [];
          if (Array.isArray(parsed.data.importedStudents)) {
            cacheDisplayPasswords(
              parsed.data.importedStudents.map((raw: any) =>
                mapFirestoreStudentDoc(
                  toSafeText(raw?.id, ''),
                  raw || {},
                  raw?.displayPassword !== undefined
                    ? toSafeText(raw.displayPassword, '').trim() || null
                    : undefined
                )
              )
            );
          }
          await fetchStudentsFromServer();
        } else if (isStaticSpaFallbackResponse(parsed)) {
          useFirestoreFallback = true;
        } else {
          throw new Error(
            extractErrorMessage(parsed.errorMessage, 'Gagal memproses import data siswa di server.')
          );
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          useFirestoreFallback = true;
        } else {
          throw err;
        }
      }

      if (useFirestoreFallback) {
        const fallbackRes = await executeImportInFirestore(validRows);
        successCount = fallbackRes.successCount;
        runtimeErrors = fallbackRes.runtimeErrors;
      }

      const combinedErrors = [...preValidationErrors, ...runtimeErrors].sort(
        (a, b) => a.row - b.row
      );

      const summary: StudentImportSummary = {
        totalInFile: parsedRows.length,
        successCount,
        errorCount: combinedErrors.length,
        errors: combinedErrors
      };
      setImportSummary(summary);
      setParsedRows([]);

      if (summary.successCount > 0 && summary.errorCount === 0) {
        onShowToast(`Berhasil mengimpor ${summary.successCount} data siswa!`, 'success');
      } else if (summary.successCount > 0 && summary.errorCount > 0) {
        onShowToast(
          `Import selesai: ${summary.successCount} berhasil, ${summary.errorCount} gagal.`,
          'warning'
        );
      } else {
        onShowToast('Tidak ada data siswa yang berhasil diimpor.', 'error');
      }
    } catch (err: any) {
      onShowToast(extractErrorMessage(err, 'Terjadi kesalahan saat memproses import siswa.'), 'error');
    } finally {
      setIsImporting(false);
    }
  };

  const handleDownloadTemplateExcel = () => {
    downloadStudentImportTemplate(classes);
    onShowToast('Template Excel (.xlsx) berhasil diunduh', 'info');
  };

  // Build class filter options combining master classes + any distinct student className values
  const classFilterOptions = useMemo(() => {
    const options: Array<{ value: string; label: string; normKey: string }> = [];
    const seenNormKeys = new Set<string>();

    for (const c of classes) {
      const normKey = normalizeClassLookupKey(c.name);
      options.push({ value: c.id, label: c.name, normKey });
      if (normKey) seenNormKeys.add(normKey);
    }

    for (const std of students) {
      const cName = String(std.className || '').trim();
      if (!cName) continue;
      const normKey = normalizeClassLookupKey(cName);
      if (normKey && !seenNormKeys.has(normKey)) {
        seenNormKeys.add(normKey);
        options.push({ value: `name:${normKey}`, label: cName, normKey });
      }
    }

    return options;
  }, [classes, students]);

  // Filter students safely
  const filteredStudents = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();
    const selectedOption =
      selectedClassId === 'ALL'
        ? null
        : classFilterOptions.find(opt => opt.value === selectedClassId) || null;

    return students.filter(std => {
      const stdName = String(std.name || '').toLowerCase();
      const stdNis = String(std.nis || '').toLowerCase();
      const stdClassName = String(std.className || '').toLowerCase();

      const matchSearch =
        !cleanSearch ||
        stdName.includes(cleanSearch) ||
        stdNis.includes(cleanSearch) ||
        stdClassName.includes(cleanSearch);

      const matchClass =
        selectedClassId === 'ALL' ||
        std.classId === selectedClassId ||
        (!!selectedOption?.normKey &&
          normalizeClassLookupKey(std.className || '') === selectedOption.normKey);

      return matchSearch && matchClass;
    });
  }, [students, search, selectedClassId, classFilterOptions]);

  const activeStudentsCount = useMemo(
    () => students.filter(s => s.isActive).length,
    [students]
  );

  const totalPages = Math.ceil(filteredStudents.length / pageSize) || 1;
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedStudents = filteredStudents.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize
  );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedStudentsForPrint = useMemo(
    () => students.filter(s => selectedIdSet.has(s.id)),
    [students, selectedIdSet]
  );
  const displayedStudentIds = useMemo(
    () => paginatedStudents.map(s => s.id),
    [paginatedStudents]
  );
  const allDisplayedSelected =
    displayedStudentIds.length > 0 &&
    displayedStudentIds.every(id => selectedIdSet.has(id));
  const someDisplayedSelected =
    displayedStudentIds.some(id => selectedIdSet.has(id)) && !allDisplayedSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someDisplayedSelected;
    }
  }, [someDisplayedSelected]);

  const handleToggleSelectAllDisplayed = () => {
    if (displayedStudentIds.length === 0) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allDisplayedSelected) {
        for (const id of displayedStudentIds) next.delete(id);
      } else {
        for (const id of displayedStudentIds) next.add(id);
      }
      return Array.from(next);
    });
  };

  const handleToggleSelectRow = (studentId: string) => {
    setSelectedIds(prev =>
      prev.includes(studentId)
        ? prev.filter(id => id !== studentId)
        : [...prev, studentId]
    );
  };

  if (!canManageStudents) {
    return (
      <div className="max-w-lg mx-auto mt-10 bg-white rounded-3xl border border-rose-200 shadow-xs p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h3 className="text-base font-black text-slate-900">Akses Ditolak</h3>
        <p className="text-xs text-slate-500">
          Anda tidak memiliki hak akses untuk mengelola atau mengimpor Data Siswa.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        {/* Search & Filter */}
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Cari berdasarkan NIS atau Nama Siswa..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 font-medium"
            />
          </div>

          <div className="relative">
            <select
              value={selectedClassId}
              onChange={e => {
                setSelectedClassId(e.target.value);
                setCurrentPage(1);
              }}
              className="pl-3.5 pr-8 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-medium focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700 cursor-pointer"
            >
              <option value="ALL">Semua Kelas ({students.length})</option>
              {classFilterOptions.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <span className="text-xs font-semibold text-slate-500 px-1">
            Total: <strong className="text-slate-800">{students.length}</strong> siswa ({activeStudentsCount} aktif)
          </span>
        </div>

        {/* Action Buttons */}
        {canManageStudents && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (students.length === 0) {
                  onShowToast('Belum ada data siswa untuk dicetak.', 'info');
                  return;
                }
                setShowPrintCardsModal(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer shadow-2xs"
            >
              <Printer className="w-4 h-4 text-blue-800" />
              <span>CETAK KARTU</span>
            </button>
            <button
              type="button"
              onClick={openImportModal}
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer shadow-2xs"
            >
              <Upload className="w-4 h-4 text-blue-800" />
              <span>IMPORT DATA SISWA</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Siswa</span>
            </button>
          </div>
        )}
      </div>

      {/* Table Card */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Bulk Selection & Mass Action Bar */}
        {canManageStudents && (
          <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-slate-600">
                Terpilih:{' '}
                <strong className={selectedIds.length > 0 ? 'text-blue-900' : 'text-slate-800'}>
                  {selectedIds.length} siswa dipilih
                </strong>
              </span>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Batal pilihan
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedIds.length === 0 || isDeletingBulk}
                onClick={() => setShowBulkDeleteModal(true)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  HAPUS SISWA TERPILIH{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
                </span>
              </button>
              <button
                type="button"
                disabled={students.length === 0 || isDeletingAll}
                onClick={openDeleteAllModal}
                className="px-3.5 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold text-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>HAPUS SELURUH DATA SISWA</span>
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 pl-4 pr-2 w-10">
                  <input
                    ref={selectAllCheckboxRef}
                    type="checkbox"
                    checked={allDisplayedSelected}
                    disabled={displayedStudentIds.length === 0}
                    onChange={handleToggleSelectAllDisplayed}
                    aria-label="Pilih semua siswa pada halaman ini"
                    title="Pilih / batal pilih semua siswa yang tampil"
                    className="w-4 h-4 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer disabled:opacity-40"
                  />
                </th>
                <th className="py-3.5 px-4">No</th>
                <th className="py-3.5 px-4">NIS</th>
                <th className="py-3.5 px-4">Nama Lengkap Siswa</th>
                <th className="py-3.5 px-4">Kelas</th>
                <th className="py-3.5 px-4">L/P</th>
                <th className="py-3.5 px-4">Password</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingStudents && students.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    Memuat data siswa dari database...
                  </td>
                </tr>
              ) : paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    {students.length === 0
                      ? 'Belum ada data siswa di database.'
                      : 'Tidak ada data siswa yang sesuai pencarian atau filter.'}
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((std, idx) => (
                  <tr
                    key={std.id}
                    className={`transition-colors ${
                      selectedIdSet.has(std.id) ? 'bg-blue-50/50 hover:bg-blue-50/80' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-3.5 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={selectedIdSet.has(std.id)}
                        onChange={() => handleToggleSelectRow(std.id)}
                        aria-label={`Pilih siswa ${std.name}`}
                        className="w-4 h-4 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer"
                      />
                    </td>
                    <td className="py-3.5 px-4 text-slate-400 font-mono">
                      {(safeCurrentPage - 1) * pageSize + idx + 1}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-900 font-mono">
                      {toSafeText(std.nis, '-')}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-slate-800">
                      {toSafeText(std.name, 'Siswa')}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-900 font-bold text-xs border border-blue-200/60">
                        {toSafeText(std.className, 'Kelas') || 'Kelas'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-slate-600">
                      {std.gender === 'P' ? 'Perempuan' : 'Laki-laki'}
                    </td>
                    {/* Password column */}
                    <td className="py-3.5 px-4">
                      {toSafeText(std.displayPassword, '') ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyPassword(std)}
                            className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 font-mono font-bold text-xs text-slate-800 transition-all cursor-pointer"
                            title="Klik untuk menyalin password"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-700 transition-colors shrink-0" />
                            <span>
                              {hiddenPasswordIds[std.id] ? '••••••' : toSafeText(std.displayPassword, '••••••')}
                            </span>
                            {copiedId === std.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <Copy className="w-3 h-3 text-slate-300 group-hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleRowPasswordVisibility(std.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-900 hover:bg-blue-50 transition-colors cursor-pointer"
                            title={
                              hiddenPasswordIds[std.id]
                                ? 'Tampilkan password'
                                : 'Sembunyikan password'
                            }
                            aria-label={
                              hiddenPasswordIds[std.id]
                                ? 'Tampilkan password'
                                : 'Sembunyikan password'
                            }
                          >
                            {hiddenPasswordIds[std.id] ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono font-bold text-xs text-slate-400 select-none"
                            title="Password lama belum memiliki salinan terenkripsi. Klik ikon reset atau Edit untuk menetapkan password baru."
                          >
                            <KeyRound className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                            <span>••••••</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => openResetPasswordModal(std)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-900 hover:bg-blue-50 transition-colors cursor-pointer"
                            title="Tetapkan password baru siswa"
                            aria-label="Tetapkan password baru siswa"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(std)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                          std.isActive
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                        }`}
                        title="Klik untuk ubah status aktif"
                      >
                        {std.isActive ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        <span>{std.isActive ? 'Aktif' : 'Nonaktif'}</span>
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(std)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-900 hover:bg-blue-50 transition-colors cursor-pointer"
                          title="Edit Data & Reset Password"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStudentToDelete(std);
                            setShowDeleteModal(true);
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Hapus Siswa"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {filteredStudents.length > pageSize && (
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
            <span>
              Menampilkan {(safeCurrentPage - 1) * pageSize + 1} -{' '}
              {Math.min(safeCurrentPage * pageSize, filteredStudents.length)} dari{' '}
              {filteredStudents.length} siswa
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeCurrentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
              >
                Sebelumnya
              </button>
              <span className="font-bold text-slate-800 px-2">
                {safeCurrentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safeCurrentPage >= totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
              >
                Selanjutnya
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Student Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">
                  {editingStudent ? 'Edit Data & Password Siswa' : 'Tambah Siswa Baru'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingStudent ? 'Atur identitas atau reset password siswa' : 'Daftarkan identitas dan buatkan password ujian'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddEditModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nomor Induk Siswa (NIS) *
                </label>
                <input
                  type="text"
                  value={formNis}
                  onChange={e => setFormNis(e.target.value)}
                  placeholder="Contoh: 2024001"
                  required
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-mono focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nama Lengkap Siswa *
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="Contoh: Kun Aguesro"
                  required
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-medium focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              {/* Password field with show/hide and random generator */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Password Login Siswa {editingStudent ? '' : '*'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const newPass = generateRandomPassword();
                      setFormPassword(newPass);
                      setShowFormPassword(true);
                      onShowToast(`Password baru diacak: ${newPass}`, 'info');
                    }}
                    className="text-xs font-bold text-blue-900 hover:text-blue-700 flex items-center gap-1.5 cursor-pointer transition-colors bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200/60"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Acak Password</span>
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showFormPassword ? 'text' : 'password'}
                    value={formPassword}
                    onChange={e => setFormPassword(e.target.value)}
                    placeholder={
                      editingStudent
                        ? 'Kosongkan jika tidak ingin ubah password'
                        : 'Contoh: TR2025 atau 123456'
                    }
                    required={!editingStudent}
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-mono font-bold text-slate-900 focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFormPassword(!showFormPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    tabIndex={-1}
                    title={showFormPassword ? 'Sembunyikan password' : 'Lihat password'}
                  >
                    {showFormPassword ? <EyeOff className="w-4 h-4 text-slate-500" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Password ini dicatat pada Kartu Login Siswa untuk masuk ke ujian CBT.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Kelas *
                  </label>
                  <select
                    value={formClassId}
                    onChange={e => setFormClassId(e.target.value)}
                    required
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium focus:ring-4 focus:ring-blue-100 focus:border-blue-700 cursor-pointer"
                  >
                    {editingStudent &&
                      editingStudent.classId &&
                      !classes.some(c => c.id === editingStudent.classId) && (
                        <option value={editingStudent.classId}>
                          {toSafeText(editingStudent.className, 'Kelas Tersimpan') || 'Kelas Tersimpan'}
                        </option>
                      )}
                    {classes.map(c => (
                      <option key={c.id} value={c.id}>
                        {toSafeText(c.name, 'Kelas')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Jenis Kelamin
                  </label>
                  <select
                    value={formGender}
                    onChange={e => setFormGender(e.target.value as 'L' | 'P')}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium focus:ring-4 focus:ring-blue-100 focus:border-blue-700 cursor-pointer"
                  >
                    <option value="L">Laki-laki</option>
                    <option value="P">Perempuan</option>
                  </select>
                </div>
              </div>

              <div className="pt-2">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={e => setFormIsActive(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 border-slate-300 focus:ring-blue-900 cursor-pointer"
                  />
                  <span>Siswa Berstatus Aktif (Dapat mengikuti ujian)</span>
                </label>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddEditModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingStudent}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingStudent ? 'Menyimpan...' : 'Simpan Data Siswa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Reset Password Modal for Legacy Hash-Only Student Passwords */}
      {resetTargetStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">Atur Ulang Password Siswa</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {toSafeText(resetTargetStudent.name, 'Siswa')} (NIS:{' '}
                  <span className="font-mono font-bold">{toSafeText(resetTargetStudent.nis, '-')}</span>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTargetStudent(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleResetStudentPassword} className="p-6 space-y-4">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Password baru akan disimpan menggunakan hash untuk verifikasi login serta enkripsi aman agar dapat dilihat oleh Admin Utama.
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Password Baru *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const generated = generateRandomPassword();
                      setResetPasswordValue(generated);
                      setShowResetPassword(true);
                    }}
                    className="text-xs font-bold text-blue-900 hover:text-blue-700 flex items-center gap-1.5 cursor-pointer bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200/60"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Acak Password</span>
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showResetPassword ? 'text' : 'password'}
                    value={resetPasswordValue}
                    onChange={e => setResetPasswordValue(e.target.value)}
                    placeholder="Masukkan password baru"
                    required
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-mono font-bold text-slate-900 focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword(!showResetPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    tabIndex={-1}
                    title={showResetPassword ? 'Sembunyikan password' : 'Lihat password'}
                  >
                    {showResetPassword ? (
                      <EyeOff className="w-4 h-4 text-slate-500" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setResetTargetStudent(null)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isResettingPassword}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isResettingPassword ? 'Menyimpan...' : 'Simpan Password Baru'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Excel / CSV Import Modal */}
      {showImportModal && canManageStudents && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-900 flex items-center justify-center border border-blue-200/70">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base">Import Data Siswa</h3>
                  <p className="text-xs text-slate-500">
                    Unggah file Excel (.xlsx) atau CSV (.csv) sesuai template kolom resmi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
              {/* Template Download & Format Info */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-blue-50/90 border border-blue-200/80 rounded-2xl text-xs text-blue-950">
                <div className="space-y-1">
                  <p className="font-bold text-blue-900">
                    Format Kolom Wajib (Baris 1 = Header, Baris 2+ = Data Siswa):
                  </p>
                  <p className="font-mono text-[11px] text-blue-800">
                    NIS | Nama Lengkap Siswa | Kelas | L/P | Password | Status
                  </p>
                  <p className="text-[11px] text-blue-800/90">
                    L/P diisi <span className="font-bold">Laki-laki</span> / <span className="font-bold">Perempuan</span> • Status diisi <span className="font-bold">Aktif</span> / <span className="font-bold">Nonaktif</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplateExcel}
                  className="px-4 py-2.5 rounded-xl bg-blue-900 text-white font-bold hover:bg-blue-800 transition-colors flex items-center gap-2 shrink-0 cursor-pointer shadow-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>DOWNLOAD TEMPLATE EXCEL</span>
                </button>
              </div>

              {/* File Upload / Drag & Drop Zone */}
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={e => handleImportFileSelected(e.target.files?.[0])}
                  className="hidden"
                />
                <div
                  onDragOver={e => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={e => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) handleImportFileSelected(dropped);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all cursor-pointer ${
                    isDraggingFile
                      ? 'border-blue-600 bg-blue-50/70'
                      : 'border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30'
                  }`}
                >
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-blue-900 shadow-2xs">
                      <FileUp className="w-5 h-5" />
                    </div>
                    {selectedImportFile ? (
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-slate-900">
                          File terpilih: <span className="text-blue-900">{selectedImportFile.name}</span>{' '}
                          <span className="text-slate-400 font-normal">
                            ({(selectedImportFile.size / 1024).toFixed(1)} KB)
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Klik area ini atau seret file baru untuk mengganti file
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-slate-800">
                          Klik untuk memilih file atau seret file ke sini
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Format didukung: <span className="font-bold text-slate-700">.xlsx</span> (Excel) dan{' '}
                          <span className="font-bold text-slate-700">.csv</span> (Maks. 10 MB)
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {selectedImportFile && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={resetImportModalState}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reset Pilihan File</span>
                    </button>
                  </div>
                )}
              </div>

              {isParsingFile && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 font-medium text-center">
                  Membaca dan memvalidasi isi file...
                </div>
              )}

              {/* File-level Error */}
              {importFileError && (
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">File Tidak Dapat Diproses</p>
                    <p className="mt-0.5">{extractErrorMessage(importFileError, 'File gagal dibaca.')}</p>
                  </div>
                </div>
              )}

              {/* Preview Table with Per-Row Validation */}
              {parsedRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">
                      Pratinjau Data Siswa ({parsedRows.length} Baris)
                    </span>
                    <div className="flex items-center gap-2 text-[11px] font-bold">
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Valid: {parsedRows.filter(r => r.isValid).length}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">
                        Gagal Validasi: {parsedRows.filter(r => !r.isValid).length}
                      </span>
                    </div>
                  </div>

                  {parsedRows.some(r => !r.isValid) && parsedRows.some(r => r.isValid) && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Sebagian baris tidak memenuhi validasi. Hanya baris berstatus <strong>Valid</strong> yang akan disimpan, sementara baris gagal akan dilewati dan dilaporkan.
                      </span>
                    </div>
                  )}

                  {parsedRows.every(r => !r.isValid) && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        Seluruh baris dalam file gagal validasi. Perbaiki isi file sesuai keterangan error di tabel sebelum melakukan import.
                      </span>
                    </div>
                  )}

                  <div className="max-h-64 overflow-auto rounded-2xl border border-slate-200 text-xs">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 font-bold text-slate-600 z-10">
                        <tr>
                          <th className="p-2.5">Baris</th>
                          <th className="p-2.5">NIS</th>
                          <th className="p-2.5">Nama Lengkap Siswa</th>
                          <th className="p-2.5">Kelas</th>
                          <th className="p-2.5">L/P</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Validasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedRows.map(r => (
                          <tr
                            key={`${r.rowNumber}-${r.nis}`}
                            className={r.isValid ? 'hover:bg-slate-50' : 'bg-rose-50/40'}
                          >
                            <td className="p-2.5 font-mono text-slate-500">{r.rowNumber}</td>
                            <td className="p-2.5 font-mono font-bold text-slate-900">
                              {toSafeText(r.nis, '') || <span className="text-rose-500 italic">(kosong)</span>}
                            </td>
                            <td className="p-2.5 font-medium text-slate-800">
                              {toSafeText(r.name, '') || <span className="text-rose-500 italic">(kosong)</span>}
                            </td>
                            <td className="p-2.5 text-slate-700">
                              {toSafeText(r.matchedClassName || r.rawClassName, '') || (
                                <span className="text-rose-500 italic">(kosong)</span>
                              )}
                            </td>
                            <td className="p-2.5 text-slate-700">
                              {r.gender === 'L'
                                ? 'Laki-laki'
                                : r.gender === 'P'
                                  ? 'Perempuan'
                                  : toSafeText(r.rawGender, '') || <span className="text-rose-500 italic">(kosong)</span>}
                            </td>
                            <td className="p-2.5">
                              {r.isActive === true ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                  Aktif
                                </span>
                              ) : r.isActive === false ? (
                                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[11px]">
                                  Nonaktif
                                </span>
                              ) : (
                                <span className="text-rose-600 font-semibold">
                                  {toSafeText(r.rawStatus, '') || '(kosong)'}
                                </span>
                              )}
                            </td>
                            <td className="p-2.5">
                              {r.isValid ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                  <CheckCircle className="w-3 h-3" />
                                  <span>Valid</span>
                                </span>
                              ) : (
                                <div className="text-[11px] text-rose-700 font-semibold space-y-0.5">
                                  {r.errors.map((errMsg, errIdx) => (
                                    <div key={errIdx}>• {extractErrorMessage(errMsg, 'Baris tidak valid')}</div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Post-Import Result Summary */}
              {importSummary && (
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-slate-900 text-sm">Ringkasan Hasil Import</h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-white border border-slate-200">
                      <div className="text-slate-500 font-medium">Jumlah Data dalam File</div>
                      <div className="text-lg font-black text-slate-900 mt-0.5">
                        {importSummary.totalInFile}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-emerald-700 font-medium">Berhasil Diimpor</div>
                      <div className="text-lg font-black text-emerald-800 mt-0.5">
                        {importSummary.successCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                      <div className="text-rose-700 font-medium">Gagal Diimpor</div>
                      <div className="text-lg font-black text-rose-800 mt-0.5">
                        {importSummary.errorCount}
                      </div>
                    </div>
                  </div>

                  {importSummary.errors.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1.5 max-h-48 overflow-y-auto">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Daftar Baris yang Gagal ({importSummary.errors.length}):</span>
                      </div>
                      <ul className="list-disc list-inside space-y-1 pl-1">
                        {importSummary.errors.map((err, i) => (
                          <li key={i}>
                            <span className="font-bold">Baris {toSafeText(err.row, '-')}</span>
                            {err.nis ? <span className="font-mono"> (NIS: {toSafeText(err.nis, '-')})</span> : null}:{' '}
                            {extractErrorMessage(err.reason, 'Baris gagal diimpor')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={parsedRows.filter(r => r.isValid).length === 0 || isImporting || isParsingFile}
                  onClick={handleExecuteImport}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {isImporting
                      ? 'Mengimpor Data...'
                      : `IMPORT SEKARANG (${parsedRows.filter(r => r.isValid).length} Valid)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (Single Student) */}
      <ConfirmModal
        isOpen={showDeleteModal}
        title="Hapus Data Siswa?"
        message={`Apakah Anda yakin ingin menghapus data siswa ${toSafeText(studentToDelete?.name, 'Siswa')} (NIS: ${toSafeText(studentToDelete?.nis, '-')})? Data nilai/riwayat ujian tetap aman dan tidak akan terhapus.`}
        confirmLabel="Ya, Hapus Siswa"
        isDestructive={true}
        onConfirm={handleDeleteStudent}
        onCancel={() => {
          setShowDeleteModal(false);
          setStudentToDelete(null);
        }}
      />

      {/* Bulk Delete Selected Students Confirmation Modal */}
      <ConfirmModal
        isOpen={showBulkDeleteModal}
        title={`Hapus ${selectedIds.length} Siswa Terpilih?`}
        message={`Anda akan menghapus ${selectedIds.length} data siswa yang dipilih. Siswa yang memiliki riwayat ujian akan dinonaktifkan secara aman (soft delete) agar nilai & laporan ujian tetap utuh, sedangkan akun tanpa riwayat ujian akan dihapus permanen.`}
        confirmLabel={isDeletingBulk ? 'Menghapus...' : `Ya, Hapus ${selectedIds.length} Siswa`}
        isDestructive={true}
        onConfirm={handleDeleteSelectedStudents}
        onCancel={() => {
          if (!isDeletingBulk) setShowBulkDeleteModal(false);
        }}
      />

      {/* Delete All Students Double-Confirmation Modal */}
      {showDeleteAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-rose-200 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 border-b border-rose-100 bg-rose-50/70 flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 border border-rose-200">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <h3 className="font-black text-slate-900 text-base">
                  Hapus Seluruh Data Siswa?
                </h3>
                <p className="text-xs text-rose-800 mt-1">
                  Tindakan ini akan menghapus seluruh <strong>{students.length} data siswa</strong> dari daftar siswa aktif CBT.
                </p>
              </div>
              <button
                type="button"
                disabled={isDeletingAll}
                onClick={() => setShowDeleteAllModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleDeleteAllStudents} className="p-6 space-y-4">
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                <p className="font-bold">Perlindungan Relasi Data:</p>
                <p>
                  Akun <strong>Admin Utama</strong>, <strong>Admin Kedua</strong>, <strong>Bank Soal</strong>, <strong>Jadwal Ujian</strong>, dan <strong>Nilai/Riwayat Ujian</strong> tidak akan dihapus.
                </p>
              </div>

              <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAllConfirmChecked}
                  onChange={e => setDeleteAllConfirmChecked(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded text-rose-600 border-slate-300 focus:ring-rose-600 cursor-pointer shrink-0"
                />
                <span>
                  Saya menyadari tindakan ini akan menghapus seluruh data siswa yang terdaftar dan tidak dapat dibatalkan.
                </span>
              </label>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Ketik <span className="font-mono text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">HAPUS SEMUA SISWA</span> untuk konfirmasi:
                </label>
                <input
                  type="text"
                  value={deleteAllConfirmPhrase}
                  onChange={e => setDeleteAllConfirmPhrase(e.target.value)}
                  placeholder="HAPUS SEMUA SISWA"
                  autoComplete="off"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-rose-600 focus:ring-4 focus:ring-rose-100 text-sm font-mono font-bold text-slate-900"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={isDeletingAll}
                  onClick={() => setShowDeleteAllModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    isDeletingAll ||
                    !deleteAllConfirmChecked ||
                    deleteAllConfirmPhrase.trim().toUpperCase() !== 'HAPUS SEMUA SISWA'
                  }
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-md transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isDeletingAll ? 'Menghapus...' : 'Hapus Seluruh Data Siswa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Print Exam Participant Cards Modal */}
      <PrintCardsModal
        isOpen={showPrintCardsModal}
        onClose={() => setShowPrintCardsModal(false)}
        allStudents={students}
        selectedStudents={selectedStudentsForPrint}
        onRefreshPasswords={fetchStudentsFromServer}
        onShowToast={onShowToast}
      />
    </div>
  );
};
