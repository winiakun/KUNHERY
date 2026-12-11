import React, { useState, useEffect } from 'react';
import { doc, getDoc, setDoc, collection, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { seedInitialSchoolData } from '../../lib/sampleData';
import type { AuditLog } from '../../types';
import { adminFetch, parseSafeJsonResponse, extractErrorMessage, toSafeText } from '../../lib/adminAuth';
import {
  KeyRound,
  ShieldCheck,
  Building,
  History,
  Sparkles,
  Save
} from 'lucide-react';

interface SettingsViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onShowToast }) => {
  const { adminUser, changeAdminPassword } = useAuth();

  // School Setting form
  const [schoolName, setSchoolName] = useState('SDN TANJUNGREJO 2');
  const [schoolNpsn, setSchoolNpsn] = useState('20533816');
  const [schoolAddress, setSchoolAddress] = useState(
    'Jl. Mergan Lori No. 2, Tanjungrejo, Kec. Sukun, Kota Malang, Jawa Timur 65147'
  );
  const [principalName, setPrincipalName] = useState('Drs. H. Bambang Sutrisno, M.Pd.');
  const [principalNip, setPrincipalNip] = useState('196805121992031004');
  const [academicYear, setAcademicYear] = useState('2024/2025');
  const [isSavingSchool, setIsSavingSchool] = useState(false);

  // Password Change form
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  // Audit Logs
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [isSeeding, setIsSeeding] = useState(false);

  useEffect(() => {
    // 1. Fetch school setting
    async function fetchSettings() {
      try {
        const snap = await getDoc(doc(db, 'settings', 'general'));
        if (snap.exists()) {
          const data = snap.data();
          if (data.schoolName !== undefined) setSchoolName(data.schoolName);
          if (data.schoolNpsn !== undefined) setSchoolNpsn(data.schoolNpsn);
          if (data.schoolAddress !== undefined) setSchoolAddress(data.schoolAddress);
          if (data.principalName !== undefined) setPrincipalName(data.principalName);
          if (data.principalNip !== undefined) setPrincipalNip(data.principalNip);
          if (data.academicYear !== undefined) setAcademicYear(data.academicYear);
          return;
        }
      } catch (err) {
        console.warn('Firestore settings getDoc notice:', err);
      }

      // Fallback to server API
      try {
        const res = await adminFetch('/api/admin/settings');
        const parsed = await parseSafeJsonResponse(res);
        if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.settings) {
          const data = parsed.data.settings;
          if (data.schoolName !== undefined) setSchoolName(toSafeText(data.schoolName, ''));
          if (data.schoolNpsn !== undefined) setSchoolNpsn(toSafeText(data.schoolNpsn, ''));
          if (data.schoolAddress !== undefined) setSchoolAddress(toSafeText(data.schoolAddress, ''));
          if (data.principalName !== undefined) setPrincipalName(toSafeText(data.principalName, ''));
          if (data.principalNip !== undefined) setPrincipalNip(toSafeText(data.principalNip, ''));
          if (data.academicYear !== undefined) setAcademicYear(toSafeText(data.academicYear, ''));
        }
      } catch (apiErr) {
        console.error('API settings fetch error:', apiErr);
      }
    }
    fetchSettings();

    // 2. Listen to audit logs
    const unsubLogs = onSnapshot(
      collection(db, 'auditLogs'),
      snap => {
        const list: AuditLog[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as AuditLog);
        });
        list.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
        setLogs(list.slice(0, 20));
      },
      async (err) => {
        console.warn('Firestore auditLogs listener notice:', err?.message || err);
        try {
          const res = await adminFetch('/api/admin/audit-logs');
          const parsed = await parseSafeJsonResponse(res);
          if (parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.logs)) {
            setLogs(parsed.data.logs);
          }
        } catch (apiErr) {
          console.error('Error fetching audit logs from server API:', apiErr);
        }
      }
    );

    return () => unsubLogs();
  }, []);

  const handleSaveSchoolInfo = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanSchoolName = schoolName.trim();
    const cleanSchoolNpsn = schoolNpsn.trim();
    const cleanAddress = schoolAddress ? schoolAddress.trim() : '';
    const cleanPrincipalName = principalName ? principalName.trim() : '';
    const cleanPrincipalNip = principalNip ? principalNip.trim() : '';
    const cleanAcademicYear = academicYear ? academicYear.trim() : '';

    if (!cleanSchoolName) {
      onShowToast('Nama Sekolah wajib diisi', 'error');
      return;
    }

    if (!cleanSchoolNpsn) {
      onShowToast('NPSN Sekolah wajib diisi', 'error');
      return;
    }

    setIsSavingSchool(true);
    const nowStr = new Date().toISOString();
    const payload = {
      schoolName: cleanSchoolName,
      schoolNpsn: cleanSchoolNpsn,
      schoolAddress: cleanAddress,
      principalName: cleanPrincipalName,
      principalNip: cleanPrincipalNip,
      academicYear: cleanAcademicYear,
      updatedAt: nowStr
    };

    let saved = false;

    // 1. Save to Firestore using setDoc with merge: true
    try {
      await setDoc(doc(db, 'settings', 'general'), payload, { merge: true });
      saved = true;
    } catch (fsErr: any) {
      console.warn('Firestore setDoc notice, attempting backend API sync:', fsErr);
    }

    // 2. Sync to Backend API
    try {
      const res = await adminFetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const parsed = await parseSafeJsonResponse(res);
      if (res.ok && parsed.isJson && parsed.data?.success) {
        saved = true;
      }
    } catch (apiErr) {
      console.warn('Backend API settings sync error:', apiErr);
    }

    if (!saved) {
      setIsSavingSchool(false);
      onShowToast('Gagal menyimpan profil sekolah. Periksa koneksi basis data.', 'error');
      return;
    }

    // 3. Verify persistence from database
    try {
      const verifySnap = await getDoc(doc(db, 'settings', 'general'));
      if (verifySnap.exists()) {
        const verified = verifySnap.data();
        setSchoolName(verified.schoolName || cleanSchoolName);
        setSchoolNpsn(verified.schoolNpsn || cleanSchoolNpsn);
        setSchoolAddress(verified.schoolAddress ?? cleanAddress);
        setPrincipalName(verified.principalName ?? cleanPrincipalName);
        setPrincipalNip(verified.principalNip ?? cleanPrincipalNip);
        setAcademicYear(verified.academicYear ?? cleanAcademicYear);
      }
    } catch (e) {
      console.warn('Verification notice:', e);
    }

    setIsSavingSchool(false);
    onShowToast('Profil & Identitas Sekolah berhasil disimpan ke basis data', 'success');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oldPassword || !newPassword) {
      onShowToast('Harap masukkan password lama dan password baru', 'error');
      return;
    }

    if (newPassword.length < 8) {
      onShowToast('Password baru minimal 8 karakter', 'error');
      return;
    }

    if (newPassword !== confirmPassword) {
      onShowToast('Konfirmasi password tidak cocok', 'error');
      return;
    }

    setIsSavingPassword(true);
    const res = await changeAdminPassword(oldPassword, newPassword);
    setIsSavingPassword(false);

    if (res.success) {
      onShowToast('Password akun admin berhasil diubah! Peringatan keamanan telah dinonaktifkan.', 'success');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } else {
      onShowToast(extractErrorMessage(res.error, 'Gagal mengubah password'), 'error');
    }
  };

  const handleRunSeeder = async () => {
    setIsSeeding(true);
    const res = await seedInitialSchoolData();
    setIsSeeding(false);
    if (res.success) {
      onShowToast(res.message, 'success');
    } else {
      onShowToast(res.message, 'error');
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. School Information Card */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-50 text-blue-900 border border-blue-200">
              <Building className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Profil & Identitas Sekolah</h3>
              <p className="text-xs text-slate-500">Kop surat dan tanda tangan cetak laporan rekap nilai</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveSchoolInfo} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Nama Sekolah *
              </label>
              <input
                type="text"
                value={schoolName}
                onChange={e => setSchoolName(e.target.value)}
                required
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold focus:ring-4 focus:ring-blue-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                NPSN Sekolah *
              </label>
              <input
                type="text"
                value={schoolNpsn}
                onChange={e => setSchoolNpsn(e.target.value)}
                required
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:ring-4 focus:ring-blue-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Alamat Lengkap Sekolah
            </label>
            <input
              type="text"
              value={schoolAddress}
              onChange={e => setSchoolAddress(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:ring-4 focus:ring-blue-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Nama Kepala Sekolah
              </label>
              <input
                type="text"
                value={principalName}
                onChange={e => setPrincipalName(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-semibold focus:ring-4 focus:ring-blue-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                NIP Kepala Sekolah
              </label>
              <input
                type="text"
                value={principalNip}
                onChange={e => setPrincipalNip(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono focus:ring-4 focus:ring-blue-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Tahun Ajaran Aktif
              </label>
              <input
                type="text"
                value={academicYear}
                onChange={e => setAcademicYear(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono font-bold focus:ring-4 focus:ring-blue-100"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={isSavingSchool}
              className="px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 active:bg-blue-950 text-white font-bold text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSavingSchool ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Menyimpan ke Server...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Simpan Profil Sekolah</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* 2. Admin Security & Password Change */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-50 text-amber-900 border border-amber-200">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Keamanan & Ubah Password Admin</h3>
              <p className="text-xs text-slate-500">
                Ganti password bawaan <code className="font-mono font-bold text-slate-900">12345678</code> sebelum penggunaan produksi
              </p>
            </div>
          </div>

          {adminUser?.isDefaultPassword ? (
            <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
              Password Bawaan Aktif
            </span>
          ) : (
            <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Aman</span>
            </span>
          )}
        </div>

        <form onSubmit={handleChangePassword} className="p-6 space-y-4 max-w-lg">
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Password Lama *
            </label>
            <input
              type="password"
              value={oldPassword}
              onChange={e => setOldPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:ring-4 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Password Baru (Minimal 8 Karakter) *
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              placeholder="Minimal 8 karakter unik"
              required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:ring-4 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Konfirmasi Password Baru *
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              placeholder="Ulangi password baru"
              required
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono focus:ring-4 focus:ring-blue-100"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSavingPassword}
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span>{isSavingPassword ? 'Memperbarui...' : 'Perbarui Password Admin'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 3. Seeder / Demo Data Tool */}
      <div className="p-6 rounded-3xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>Alat Pengujian / Demo CBT SDN Tanjungrejo 2</span>
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Buat otomatis kelas 4-6, mata pelajaran (Matematika & IPAS), siswa demo (NIS: 2024001 s/d 2024006), dan ujian aktif token TR2025 jika belum ada.
          </p>
        </div>
        <button
          type="button"
          disabled={isSeeding}
          onClick={handleRunSeeder}
          className="shrink-0 px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Sparkles className="w-4 h-4 text-blue-700" />
          <span>{isSeeding ? 'Memproses...' : 'Muat Data Percobaan'}</span>
        </button>
      </div>

      {/* 4. Audit Log Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-purple-50 text-purple-900 border border-purple-200">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Log Aktivitas & Audit Keamanan</h3>
            <p className="text-xs text-slate-500">Catatan riwayat tindakan administratif penting di sistem</p>
          </div>
        </div>

        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
              <tr>
                <th className="py-2.5 px-4">Waktu</th>
                <th className="py-2.5 px-4">Pengguna</th>
                <th className="py-2.5 px-4">Tindakan</th>
                <th className="py-2.5 px-4">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400">
                    Belum ada catatan log aktivitas.
                  </td>
                </tr>
              ) : (
                logs.map(lg => (
                  <tr key={lg.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500">
                      {lg.timestamp ? toSafeText(new Date(lg.timestamp), '-') : '-'}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-slate-900">@{toSafeText(lg.user, 'admin')}</td>
                    <td className="py-2.5 px-4 font-mono text-blue-900 font-bold">{toSafeText(lg.action, '-')}</td>
                    <td className="py-2.5 px-4 text-slate-600">{toSafeText(lg.details, '-')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
