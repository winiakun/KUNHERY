import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  adminFetch,
  isPrimaryAdmin,
  parseSafeJsonResponse,
  hashPasswordClient,
  extractErrorMessage,
  toSafeText
} from '../../lib/adminAuth';
import { db } from '../../lib/firebase';
import {
  collection,
  getDocs,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc
} from 'firebase/firestore';
import type { SecondaryAdminAccount } from '../../types';
import {
  UserCog,
  UserPlus,
  Pencil,
  KeyRound,
  Power,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  X,
  Info
} from 'lucide-react';

interface SecondaryAdminManagerViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

function mapDocToSecondaryAdmin(uid: string, data: Record<string, any>): SecondaryAdminAccount {
  const safeUsername = toSafeText(data.username, uid);
  return {
    uid: toSafeText(data.uid, uid),
    username: safeUsername,
    displayName: toSafeText(data.displayName, 'Admin Kedua CBT'),
    email: toSafeText(data.email, `${safeUsername}@sdntanjungrejo2.sch.id`),
    adminRole: 'ADMIN_KEDUA',
    isActive: data.isActive !== false,
    isDefaultPassword: !!data.isDefaultPassword,
    createdAt: toSafeText(data.createdAt, ''),
    updatedAt: toSafeText(data.updatedAt, '')
  };
}

function resolveDocTier(uid: string, data: Record<string, any>): 'ADMIN_UTAMA' | 'ADMIN_KEDUA' {
  if (data.adminRole === 'ADMIN_KEDUA') return 'ADMIN_KEDUA';
  if (data.adminRole === 'ADMIN_UTAMA') return 'ADMIN_UTAMA';
  const uname = String(data.username || uid).trim().toLowerCase();
  return uname === 'admin2' ? 'ADMIN_KEDUA' : 'ADMIN_UTAMA';
}

export const SecondaryAdminManagerView: React.FC<SecondaryAdminManagerViewProps> = ({
  onShowToast
}) => {
  const { adminUser } = useAuth();
  const primaryAdmin = isPrimaryAdmin(adminUser);

  const [accounts, setAccounts] = useState<SecondaryAdminAccount[]>([]);
  const [loading, setLoading] = useState(true);

  // Create Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createUsername, setCreateUsername] = useState('');
  const [createDisplayName, setCreateDisplayName] = useState('Admin Kedua CBT');
  const [createPassword, setCreatePassword] = useState('');
  const [createConfirmPassword, setCreateConfirmPassword] = useState('');
  const [createIsActive, setCreateIsActive] = useState(true);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Edit Username Modal state
  const [editingAccount, setEditingAccount] = useState<SecondaryAdminAccount | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isUpdatingUsername, setIsUpdatingUsername] = useState(false);

  // Change Password Modal state
  const [passwordTarget, setPasswordTarget] = useState<SecondaryAdminAccount | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  // Toggle status loading state
  const [togglingUid, setTogglingUid] = useState<string | null>(null);

  // Delete Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<SecondaryAdminAccount | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Firestore fallback helpers (only invoked when static hosting serves SPA HTML instead of /api/*)
  const listSecondaryAdminsFromFirestore = async (): Promise<SecondaryAdminAccount[]> => {
    const snap = await getDocs(collection(db, 'admins'));
    const list: SecondaryAdminAccount[] = [];
    snap.forEach(d => {
      const data = d.data();
      if (resolveDocTier(d.id, data) === 'ADMIN_KEDUA') {
        list.push(mapDocToSecondaryAdmin(d.id, data));
      }
    });
    return list;
  };

  const logAuditFirestore = async (action: string, details: string) => {
    try {
      await addDoc(collection(db, 'auditLogs'), {
        id: 'log-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
        action,
        details,
        user: adminUser?.username || 'admin',
        timestamp: new Date().toISOString()
      });
    } catch {
      // Non-fatal
    }
  };

  const createSecondaryAdminInFirestore = async (payload: {
    username: string;
    displayName: string;
    password: string;
    isActive: boolean;
  }): Promise<SecondaryAdminAccount> => {
    const cleanUsername = payload.username.trim().toLowerCase();
    const allSnap = await getDocs(collection(db, 'admins'));
    let hasAnyAdmin2 = false;
    for (const d of allSnap.docs) {
      const data = d.data();
      const uname = String(data.username || d.id).trim().toLowerCase();
      if (uname === cleanUsername || d.id.toLowerCase() === cleanUsername) {
        throw new Error(`Username "${cleanUsername}" sudah digunakan.`);
      }
      if (d.id === 'admin2') hasAnyAdmin2 = true;
    }

    const newUid =
      !hasAnyAdmin2 && cleanUsername === 'admin2'
        ? 'admin2'
        : `admin2_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const passwordHash = await hashPasswordClient(payload.password);

    const record = {
      uid: newUid,
      username: cleanUsername,
      email: `${cleanUsername}@sdntanjungrejo2.sch.id`,
      displayName: payload.displayName.trim() || 'Admin Kedua CBT',
      passwordHash,
      role: 'ADMIN',
      adminRole: 'ADMIN_KEDUA' as const,
      isActive: payload.isActive,
      isDefaultPassword: false,
      sessionVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await setDoc(doc(db, 'admins', newUid), record);
    await logAuditFirestore('CREATE_SECONDARY_ADMIN', `Membuat akun Admin Kedua: ${cleanUsername}`);
    return mapDocToSecondaryAdmin(newUid, record);
  };

  const findSecondaryAdminDocInFirestore = async (uidOrUsername: string) => {
    const direct = await getDoc(doc(db, 'admins', uidOrUsername));
    if (direct.exists()) return direct;
    const allSnap = await getDocs(collection(db, 'admins'));
    for (const d of allSnap.docs) {
      const data = d.data();
      if (
        String(data.uid || '') === uidOrUsername ||
        String(data.username || '').toLowerCase() === uidOrUsername.toLowerCase()
      ) {
        return d;
      }
    }
    return null;
  };

  const loadAccounts = async () => {
    if (!primaryAdmin) return;
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/secondary-admins');
      const parsed = await parseSafeJsonResponse<{
        success?: boolean;
        accounts?: SecondaryAdminAccount[];
        error?: string;
      }>(res);

      if (parsed.isJson && parsed.data) {
        if (parsed.ok && parsed.data.success && Array.isArray(parsed.data.accounts)) {
          setAccounts(parsed.data.accounts);
        } else {
          onShowToast(
            extractErrorMessage(parsed.data.error || parsed.errorMessage, 'Gagal memuat daftar akun Admin Kedua'),
            'error'
          );
        }
        return;
      }

      if (parsed.isSpaFallback) {
        const fsAccounts = await listSecondaryAdminsFromFirestore();
        setAccounts(fsAccounts);
        return;
      }

      onShowToast(
        extractErrorMessage(parsed.errorMessage, 'Gagal memuat daftar akun Admin Kedua'),
        'error'
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          const fsAccounts = await listSecondaryAdminsFromFirestore();
          setAccounts(fsAccounts);
          return;
        } catch (fsErr: any) {
          onShowToast(extractErrorMessage(fsErr, 'Gagal menghubungi server'), 'error');
          return;
        }
      }
      onShowToast(extractErrorMessage(err, 'Gagal menghubungi server'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAccounts();
  }, [primaryAdmin]);

  if (!primaryAdmin) {
    return (
      <div className="max-w-lg mx-auto mt-12 bg-white rounded-3xl border border-rose-200 shadow-sm p-8 text-center space-y-3">
        <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-black text-slate-900">Anda tidak memiliki akses ke halaman ini</h2>
        <p className="text-xs text-slate-500">
          Menu Manajemen Admin Kedua hanya dapat diakses oleh Admin Utama.
        </p>
      </div>
    );
  }

  // A. Membuat Admin Kedua
  const openCreateModal = () => {
    setCreateUsername(accounts.length === 0 ? 'admin2' : '');
    setCreateDisplayName('Admin Kedua CBT');
    setCreatePassword('');
    setCreateConfirmPassword('');
    setCreateIsActive(true);
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setCreateError(null);

    const cleanUsername = createUsername.trim().toLowerCase();
    if (!cleanUsername || !/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      setCreateError('Username minimal 3 karakter (huruf kecil, angka, titik, garis bawah, atau hubung).');
      return;
    }
    if (cleanUsername === 'admin' || cleanUsername === '__meta') {
      setCreateError('Username "admin" khusus untuk Admin Utama dan tidak boleh digunakan.');
      return;
    }
    if (accounts.some(acc => toSafeText(acc.username, '').toLowerCase() === cleanUsername)) {
      setCreateError(`Username "${cleanUsername}" sudah digunakan oleh akun lain.`);
      return;
    }
    if (createPassword.length < 8) {
      setCreateError('Password minimal 8 karakter.');
      return;
    }
    if (createPassword !== createConfirmPassword) {
      setCreateError('Konfirmasi password tidak cocok dengan password.');
      return;
    }

    setIsCreating(true);
    try {
      const payload = {
        username: cleanUsername,
        displayName: createDisplayName.trim() || 'Admin Kedua CBT',
        password: createPassword,
        isActive: createIsActive
      };

      const res = await adminFetch('/api/admin/secondary-admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const parsed = await parseSafeJsonResponse<{
        success?: boolean;
        account?: SecondaryAdminAccount;
        error?: string;
      }>(res);

      if (parsed.isJson && parsed.data) {
        if (!parsed.ok || !parsed.data.success) {
          setCreateError(
            extractErrorMessage(parsed.data.error || parsed.errorMessage, 'Gagal membuat akun Admin Kedua.')
          );
          return;
        }
        setShowCreateModal(false);
        onShowToast(`Akun Admin Kedua @${cleanUsername} berhasil dibuat.`, 'success');
        await loadAccounts();
        return;
      }

      if (parsed.isSpaFallback) {
        await createSecondaryAdminInFirestore(payload);
        setShowCreateModal(false);
        onShowToast(`Akun Admin Kedua @${cleanUsername} berhasil dibuat.`, 'success');
        await loadAccounts();
        return;
      }

      setCreateError(
        extractErrorMessage(
          parsed.errorMessage,
          'Server tidak mengembalikan respons JSON yang valid saat membuat akun.'
        )
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          await createSecondaryAdminInFirestore({
            username: cleanUsername,
            displayName: createDisplayName.trim() || 'Admin Kedua CBT',
            password: createPassword,
            isActive: createIsActive
          });
          setShowCreateModal(false);
          onShowToast(`Akun Admin Kedua @${cleanUsername} berhasil dibuat.`, 'success');
          await loadAccounts();
          return;
        } catch (fsErr: any) {
          setCreateError(extractErrorMessage(fsErr, 'Gagal menyimpan akun Admin Kedua.'));
          return;
        }
      }
      setCreateError(extractErrorMessage(err, 'Gagal menghubungi server.'));
    } finally {
      setIsCreating(false);
    }
  };

  // B. Mengubah Username
  const openEditModal = (acc: SecondaryAdminAccount) => {
    setEditingAccount(acc);
    setEditUsername(acc.username);
    setEditDisplayName(acc.displayName);
    setEditError(null);
  };

  const updateUsernameInFirestore = async (
    target: SecondaryAdminAccount,
    cleanUsername: string,
    cleanDisplayName: string
  ) => {
    const allSnap = await getDocs(collection(db, 'admins'));
    for (const d of allSnap.docs) {
      if (d.id === target.uid || String(d.data().uid || '') === target.uid) continue;
      const uname = String(d.data().username || d.id).trim().toLowerCase();
      if (uname === cleanUsername || d.id.toLowerCase() === cleanUsername) {
        throw new Error(`Username "${cleanUsername}" sudah digunakan.`);
      }
    }
    const targetDoc = await findSecondaryAdminDocInFirestore(target.uid);
    if (!targetDoc) throw new Error('Akun Admin Kedua tidak ditemukan.');
    const data = targetDoc.data();
    if (resolveDocTier(targetDoc.id, data) !== 'ADMIN_KEDUA') {
      throw new Error('Akun Admin Utama tidak boleh diubah melalui menu ini.');
    }
    await updateDoc(targetDoc.ref, {
      username: cleanUsername,
      email: `${cleanUsername}@sdntanjungrejo2.sch.id`,
      displayName: cleanDisplayName,
      sessionVersion: (Number(data.sessionVersion) || 1) + 1,
      updatedAt: new Date().toISOString()
    });
    await logAuditFirestore('UPDATE_SECONDARY_ADMIN', `Memperbarui username Admin Kedua menjadi ${cleanUsername}`);
  };

  const handleUpdateUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || isUpdatingUsername) return;
    setEditError(null);

    const cleanUsername = editUsername.trim().toLowerCase();
    const cleanDisplayName = editDisplayName.trim() || 'Admin Kedua CBT';
    if (!cleanUsername || !/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      setEditError('Username minimal 3 karakter (huruf kecil, angka, titik, garis bawah, atau hubung).');
      return;
    }
    if (cleanUsername === 'admin' || cleanUsername === '__meta') {
      setEditError('Username "admin" khusus untuk Admin Utama.');
      return;
    }
    if (
      accounts.some(
        acc => acc.uid !== editingAccount.uid && toSafeText(acc.username, '').toLowerCase() === cleanUsername
      )
    ) {
      setEditError(`Username "${cleanUsername}" sudah digunakan.`);
      return;
    }

    setIsUpdatingUsername(true);
    try {
      const res = await adminFetch(
        `/api/admin/secondary-admins/${encodeURIComponent(editingAccount.uid)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: cleanUsername,
            displayName: cleanDisplayName
          })
        }
      );
      const parsed = await parseSafeJsonResponse<{ success?: boolean; error?: string }>(res);

      if (parsed.isJson && parsed.data) {
        if (!parsed.ok || !parsed.data.success) {
          setEditError(
            extractErrorMessage(
              parsed.data.error || parsed.errorMessage,
              'Gagal memperbarui username Admin Kedua.'
            )
          );
          return;
        }
        setEditingAccount(null);
        onShowToast(`Username Admin Kedua berhasil diperbarui menjadi @${cleanUsername}.`, 'success');
        await loadAccounts();
        return;
      }

      if (parsed.isSpaFallback) {
        await updateUsernameInFirestore(editingAccount, cleanUsername, cleanDisplayName);
        setEditingAccount(null);
        onShowToast(`Username Admin Kedua berhasil diperbarui menjadi @${cleanUsername}.`, 'success');
        await loadAccounts();
        return;
      }

      setEditError(
        extractErrorMessage(parsed.errorMessage, 'Server tidak mengembalikan respons JSON yang valid.')
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          await updateUsernameInFirestore(editingAccount, cleanUsername, cleanDisplayName);
          setEditingAccount(null);
          onShowToast(`Username Admin Kedua berhasil diperbarui menjadi @${cleanUsername}.`, 'success');
          await loadAccounts();
          return;
        } catch (fsErr: any) {
          setEditError(extractErrorMessage(fsErr, 'Gagal memperbarui username Admin Kedua.'));
          return;
        }
      }
      setEditError(extractErrorMessage(err, 'Gagal menghubungi server.'));
    } finally {
      setIsUpdatingUsername(false);
    }
  };

  // C. Mengubah Password
  const openPasswordModal = (acc: SecondaryAdminAccount) => {
    setPasswordTarget(acc);
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordError(null);
  };

  const updatePasswordInFirestore = async (target: SecondaryAdminAccount, nextPass: string) => {
    const targetDoc = await findSecondaryAdminDocInFirestore(target.uid);
    if (!targetDoc) throw new Error('Akun Admin Kedua tidak ditemukan.');
    const data = targetDoc.data();
    if (resolveDocTier(targetDoc.id, data) !== 'ADMIN_KEDUA') {
      throw new Error('Akun Admin Utama tidak boleh diubah melalui menu ini.');
    }
    const passwordHash = await hashPasswordClient(nextPass);
    await updateDoc(targetDoc.ref, {
      passwordHash,
      isDefaultPassword: false,
      sessionVersion: (Number(data.sessionVersion) || 1) + 1,
      updatedAt: new Date().toISOString()
    });
    await logAuditFirestore('UPDATE_SECONDARY_ADMIN', `Mengubah password Admin Kedua (${target.username})`);
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget || isSavingPassword) return;
    setPasswordError(null);

    if (newPassword.length < 8) {
      setPasswordError('Password baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('Konfirmasi password baru tidak cocok.');
      return;
    }

    setIsSavingPassword(true);
    try {
      const res = await adminFetch(
        `/api/admin/secondary-admins/${encodeURIComponent(passwordTarget.uid)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword })
        }
      );
      const parsed = await parseSafeJsonResponse<{ success?: boolean; error?: string }>(res);

      if (parsed.isJson && parsed.data) {
        if (!parsed.ok || !parsed.data.success) {
          setPasswordError(
            extractErrorMessage(
              parsed.data.error || parsed.errorMessage,
              'Gagal mengubah password Admin Kedua.'
            )
          );
          return;
        }
        const targetName = passwordTarget.username;
        setPasswordTarget(null);
        onShowToast(`Password akun @${targetName} berhasil diperbarui.`, 'success');
        await loadAccounts();
        return;
      }

      if (parsed.isSpaFallback) {
        await updatePasswordInFirestore(passwordTarget, newPassword);
        const targetName = passwordTarget.username;
        setPasswordTarget(null);
        onShowToast(`Password akun @${targetName} berhasil diperbarui.`, 'success');
        await loadAccounts();
        return;
      }

      setPasswordError(
        extractErrorMessage(parsed.errorMessage, 'Server tidak mengembalikan respons JSON yang valid.')
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          await updatePasswordInFirestore(passwordTarget, newPassword);
          const targetName = passwordTarget.username;
          setPasswordTarget(null);
          onShowToast(`Password akun @${targetName} berhasil diperbarui.`, 'success');
          await loadAccounts();
          return;
        } catch (fsErr: any) {
          setPasswordError(extractErrorMessage(fsErr, 'Gagal mengubah password Admin Kedua.'));
          return;
        }
      }
      setPasswordError(extractErrorMessage(err, 'Gagal menghubungi server.'));
    } finally {
      setIsSavingPassword(false);
    }
  };

  // D. Mengaktifkan & Menonaktifkan Akun
  const toggleStatusInFirestore = async (acc: SecondaryAdminAccount, nextActive: boolean) => {
    const targetDoc = await findSecondaryAdminDocInFirestore(acc.uid);
    if (!targetDoc) throw new Error('Akun Admin Kedua tidak ditemukan.');
    const data = targetDoc.data();
    if (resolveDocTier(targetDoc.id, data) !== 'ADMIN_KEDUA') {
      throw new Error('Akun Admin Utama tidak boleh diubah melalui menu ini.');
    }
    await updateDoc(targetDoc.ref, {
      isActive: nextActive,
      sessionVersion: (Number(data.sessionVersion) || 1) + (nextActive ? 0 : 1),
      updatedAt: new Date().toISOString()
    });
    await logAuditFirestore(
      'UPDATE_SECONDARY_ADMIN',
      `Mengubah status akun Admin Kedua (${acc.username}) menjadi ${nextActive ? 'Aktif' : 'Nonaktif'}`
    );
  };

  const handleToggleStatus = async (acc: SecondaryAdminAccount) => {
    setTogglingUid(acc.uid);
    const nextActive = !acc.isActive;
    try {
      const res = await adminFetch(
        `/api/admin/secondary-admins/${encodeURIComponent(acc.uid)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: nextActive })
        }
      );
      const parsed = await parseSafeJsonResponse<{ success?: boolean; error?: string }>(res);

      if (parsed.isJson && parsed.data) {
        if (!parsed.ok || !parsed.data.success) {
          onShowToast(
            extractErrorMessage(
              parsed.data.error || parsed.errorMessage,
              'Gagal mengubah status akun Admin Kedua.'
            ),
            'error'
          );
          return;
        }
        onShowToast(
          `Akun @${acc.username} berhasil ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
          nextActive ? 'success' : 'warning'
        );
        await loadAccounts();
        return;
      }

      if (parsed.isSpaFallback) {
        await toggleStatusInFirestore(acc, nextActive);
        onShowToast(
          `Akun @${acc.username} berhasil ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
          nextActive ? 'success' : 'warning'
        );
        await loadAccounts();
        return;
      }

      onShowToast(
        extractErrorMessage(parsed.errorMessage, 'Gagal mengubah status akun Admin Kedua.'),
        'error'
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          await toggleStatusInFirestore(acc, nextActive);
          onShowToast(
            `Akun @${acc.username} berhasil ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
            nextActive ? 'success' : 'warning'
          );
          await loadAccounts();
          return;
        } catch (fsErr: any) {
          onShowToast(
            extractErrorMessage(fsErr, 'Gagal mengubah status akun Admin Kedua.'),
            'error'
          );
          return;
        }
      }
      onShowToast(extractErrorMessage(err, 'Gagal menghubungi server.'), 'error');
    } finally {
      setTogglingUid(null);
    }
  };

  // E. Menghapus Akun
  const deleteAccountInFirestore = async (target: SecondaryAdminAccount) => {
    const targetDoc = await findSecondaryAdminDocInFirestore(target.uid);
    if (!targetDoc) throw new Error('Akun Admin Kedua tidak ditemukan.');
    if (resolveDocTier(targetDoc.id, targetDoc.data()) !== 'ADMIN_KEDUA') {
      throw new Error('Akun Admin Utama tidak dapat dihapus.');
    }
    await deleteDoc(targetDoc.ref);
    await logAuditFirestore('DELETE_SECONDARY_ADMIN', `Menghapus akun Admin Kedua: ${target.username}`);
  };

  const handleDeleteAccount = async () => {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await adminFetch(
        `/api/admin/secondary-admins/${encodeURIComponent(deleteTarget.uid)}`,
        { method: 'DELETE' }
      );
      const parsed = await parseSafeJsonResponse<{ success?: boolean; error?: string }>(res);

      if (parsed.isJson && parsed.data) {
        if (!parsed.ok || !parsed.data.success) {
          onShowToast(
            extractErrorMessage(
              parsed.data.error || parsed.errorMessage,
              'Gagal menghapus akun Admin Kedua.'
            ),
            'error'
          );
          return;
        }
        onShowToast(`Akun Admin Kedua @${deleteTarget.username} telah dihapus.`, 'success');
        setDeleteTarget(null);
        await loadAccounts();
        return;
      }

      if (parsed.isSpaFallback) {
        await deleteAccountInFirestore(deleteTarget);
        onShowToast(`Akun Admin Kedua @${deleteTarget.username} telah dihapus.`, 'success');
        setDeleteTarget(null);
        await loadAccounts();
        return;
      }

      onShowToast(
        extractErrorMessage(parsed.errorMessage, 'Gagal menghapus akun Admin Kedua.'),
        'error'
      );
    } catch (err: any) {
      if (err instanceof TypeError) {
        try {
          await deleteAccountInFirestore(deleteTarget);
          onShowToast(`Akun Admin Kedua @${deleteTarget.username} telah dihapus.`, 'success');
          setDeleteTarget(null);
          await loadAccounts();
          return;
        } catch (fsErr: any) {
          onShowToast(
            extractErrorMessage(fsErr, 'Gagal menghapus akun Admin Kedua.'),
            'error'
          );
          return;
        }
      }
      onShowToast(extractErrorMessage(err, 'Gagal menghubungi server.'), 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Info Hak Akses Admin Kedua */}
      <div className="bg-blue-50/80 border border-blue-200 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-2xl bg-blue-900 text-amber-300 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-black text-slate-900">
              Hak Akses Terbatas Admin Kedua
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Akun Admin Kedua hanya dapat mengakses menu{' '}
              <span className="font-bold text-slate-900">Dashboard</span>,{' '}
              <span className="font-bold text-slate-900">Memantau Siswa Ujian</span>,{' '}
              <span className="font-bold text-slate-900">Laporan</span>, dan{' '}
              <span className="font-bold text-slate-900">About</span> (bersifat lihat/ekspor saja, tanpa mengubah soal, ujian, siswa, nilai, maupun pengaturan).
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shrink-0 self-start sm:self-center shadow-sm"
        >
          <UserPlus className="w-4 h-4" />
          <span>Buat Admin Kedua</span>
        </button>
      </div>

      {/* Daftar Akun Admin Kedua */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-50 text-indigo-900 border border-indigo-200">
              <UserCog className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Daftar Akun Admin Kedua</h3>
              <p className="text-xs text-slate-500">
                Kelola username, password, status aktif/nonaktif, dan penghapusan akun pengawas CBT
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
            {accounts.length} Akun
          </span>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="space-y-3">
              <div className="h-20 bg-slate-100 rounded-2xl animate-pulse" />
              <div className="h-20 bg-slate-100 rounded-2xl animate-pulse" />
            </div>
          ) : accounts.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-dashed border-slate-200 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <UserCog className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-slate-800">Belum Ada Akun Admin Kedua</p>
                <p className="text-xs text-slate-500 mt-1">
                  Klik tombol &quot;Buat Admin Kedua&quot; untuk membuat akun administrator terbatas baru.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Buat Admin Kedua</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {accounts.map(acc => (
                <div
                  key={acc.uid}
                  className={`p-4 sm:p-5 rounded-2xl border transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                    acc.isActive
                      ? 'border-slate-200 bg-slate-50/70'
                      : 'border-rose-200 bg-rose-50/40'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-slate-900">{toSafeText(acc.displayName, 'Admin Kedua')}</span>
                      <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-800">
                        @{toSafeText(acc.username, '-')}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          acc.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{acc.isActive ? 'Aktif' : 'Nonaktif'}</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>Menu: Dashboard, Memantau Siswa Ujian, Laporan, About</span>
                      <span>•</span>
                      <span>
                        {acc.updatedAt
                          ? `Diperbarui: ${new Date(acc.updatedAt).toLocaleString('id-ID')}`
                          : acc.createdAt
                            ? `Dibuat: ${new Date(acc.createdAt).toLocaleString('id-ID')}`
                            : 'Akun sistem'}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(acc)}
                      className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-blue-700" />
                      <span>Ubah Username</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openPasswordModal(acc)}
                      className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                      <span>Ubah Password</span>
                    </button>

                    <button
                      type="button"
                      disabled={togglingUid === acc.uid}
                      onClick={() => handleToggleStatus(acc)}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                        acc.isActive
                          ? 'bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-800'
                          : 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{acc.isActive ? 'Nonaktifkan' : 'Aktifkan'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(acc)}
                      className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Catatan Keamanan */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-start gap-3 text-xs text-slate-600">
        <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
        <p>
          Perubahan username, password, status nonaktif, atau penghapusan akun Admin Kedua langsung mencabut sesi login yang sedang berjalan pada akun tersebut. Akun Admin Utama (<code className="font-mono font-bold text-slate-800">admin</code>) tetap memiliki akses penuh dan tidak terpengaruh.
        </p>
      </div>

      {/* Modal A: Membuat Admin Kedua */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <UserPlus className="w-5 h-5 text-amber-400" />
                <h3 className="text-sm font-extrabold">Buat Akun Admin Kedua</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAccount} className="p-6 space-y-4">
              {createError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {extractErrorMessage(createError, 'Gagal membuat akun Admin Kedua.')}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Username *
                </label>
                <input
                  type="text"
                  value={createUsername}
                  onChange={e => setCreateUsername(e.target.value)}
                  placeholder="Contoh: admin2 atau pengawas1"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Nama Tampilan
                </label>
                <input
                  type="text"
                  value={createDisplayName}
                  onChange={e => setCreateDisplayName(e.target.value)}
                  placeholder="Admin Kedua CBT"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Password (Minimal 8 Karakter) *
                </label>
                <input
                  type="password"
                  value={createPassword}
                  onChange={e => setCreatePassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Konfirmasi Password *
                </label>
                <input
                  type="password"
                  value={createConfirmPassword}
                  onChange={e => setCreateConfirmPassword(e.target.value)}
                  placeholder="Ulangi password"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createIsActive}
                  onChange={e => setCreateIsActive(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-900"
                />
                <span className="text-xs font-bold text-slate-700">Akun Aktif (diizinkan login)</span>
              </label>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isCreating ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal B: Mengubah Username */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Pencil className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-extrabold">Ubah Username Admin Kedua</h3>
                  <p className="text-[11px] text-slate-300">Akun saat ini: @{toSafeText(editingAccount.username, '-')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateUsername} className="p-6 space-y-4">
              {editError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {extractErrorMessage(editError, 'Gagal memperbarui username.')}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Username Baru *
                </label>
                <input
                  type="text"
                  value={editUsername}
                  onChange={e => setEditUsername(e.target.value)}
                  placeholder="Masukkan username baru"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Nama Tampilan
                </label>
                <input
                  type="text"
                  value={editDisplayName}
                  onChange={e => setEditDisplayName(e.target.value)}
                  placeholder="Admin Kedua CBT"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingAccount(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingUsername}
                  className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isUpdatingUsername ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal C: Mengubah Password */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-extrabold">Ubah Password Admin Kedua</h3>
                  <p className="text-[11px] text-slate-300">@{toSafeText(passwordTarget.username, '-')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdatePassword} className="p-6 space-y-4">
              {passwordError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {extractErrorMessage(passwordError, 'Gagal mengubah password.')}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Password Baru (Minimal 8 Karakter) *
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Konfirmasi Password Baru *
                </label>
                <input
                  type="password"
                  value={confirmNewPassword}
                  onChange={e => setConfirmNewPassword(e.target.value)}
                  placeholder="Ulangi password baru"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:outline-none focus:ring-4 focus:ring-blue-100"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingPassword}
                  className="px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingPassword ? 'Menyimpan...' : 'Simpan Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal E: Konfirmasi Hapus Akun */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-rose-200 overflow-hidden p-6 space-y-4">
            <h3 className="text-base font-black text-rose-950">Hapus Akun Admin Kedua?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Apakah Anda yakin ingin menghapus akun <strong>@{toSafeText(deleteTarget.username, '-')}</strong> ({toSafeText(deleteTarget.displayName, 'Admin Kedua')})? Akun yang dihapus tidak lagi dapat digunakan untuk login.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteAccount}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? 'Menghapus...' : 'Ya, Hapus Akun'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
