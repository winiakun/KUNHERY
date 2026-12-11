import React, { useState, useEffect } from 'react';
import {
  Database,
  Sparkles,
  Trash2,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Users,
  BookOpen,
  FileQuestion,
  FileSpreadsheet,
  GraduationCap,
  Copy,
  Check,
  ShieldAlert,
  Loader2,
  ArrowRight
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import { adminFetch, extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';

interface DatabaseSettingsViewProps {
  onShowToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning', title?: string) => void;
  onNavigateToExam?: () => void;
  onNavigateToStudents?: () => void;
}

interface DatabaseStats {
  students: number;
  classes: number;
  subjects: number;
  questions: number;
  exams: number;
  attempts: number;
}

interface DummyStudentInfo {
  nis: string;
  name: string;
  password: string;
  className: string;
}

export const DatabaseSettingsView: React.FC<DatabaseSettingsViewProps> = ({
  onShowToast,
  onNavigateToExam,
  onNavigateToStudents
}) => {
  // Database stats state
  const [stats, setStats] = useState<DatabaseStats>({
    students: 0,
    classes: 0,
    subjects: 0,
    questions: 0,
    exams: 0,
    attempts: 0
  });
  const [isLoadingStats, setIsLoadingStats] = useState(false);

  // Seeder state
  const [isSeeding, setIsSeeding] = useState(false);
  const [seededData, setSeededData] = useState<{
    examTitle: string;
    token: string;
    durationMinutes: number;
    className: string;
    subjectName: string;
    students: DummyStudentInfo[];
  } | null>(null);

  // Reset modal & state
  const [showResetModal, setShowResetModal] = useState(false);
  const [confirmationInput, setConfirmationInput] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  // Quick copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Fetch real-time counts from collections
  useEffect(() => {
    // Listen to real-time collections for reactive counts
    const unsubStudents = onSnapshot(collection(db, 'students'), snap => {
      const nonDeleted = snap.docs.filter(d => !d.data()?.isDeleted).length;
      setStats(prev => ({ ...prev, students: nonDeleted }));
    }, () => {});

    const unsubClasses = onSnapshot(collection(db, 'classes'), snap => {
      setStats(prev => ({ ...prev, classes: snap.size }));
    }, () => {});

    const unsubSubjects = onSnapshot(collection(db, 'subjects'), snap => {
      setStats(prev => ({ ...prev, subjects: snap.size }));
    }, () => {});

    const unsubQuestions = onSnapshot(collection(db, 'questions'), snap => {
      setStats(prev => ({ ...prev, questions: snap.size }));
    }, () => {});

    const unsubExams = onSnapshot(collection(db, 'exams'), snap => {
      setStats(prev => ({ ...prev, exams: snap.size }));
    }, () => {});

    const unsubAttempts = onSnapshot(collection(db, 'attempts'), snap => {
      setStats(prev => ({ ...prev, attempts: snap.size }));
    }, () => {});

    return () => {
      unsubStudents();
      unsubClasses();
      unsubSubjects();
      unsubQuestions();
      unsubExams();
      unsubAttempts();
    };
  }, []);

  const fetchServerStats = async () => {
    setIsLoadingStats(true);
    try {
      const res = await adminFetch('/api/admin/database/stats');
      const parsed = await parseSafeJsonResponse(res);
      if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.stats) {
        setStats(parsed.data.stats);
        onShowToast('Statistik database berhasil diperbarui', 'info');
      }
    } catch (err: any) {
      console.warn('Stats fetch notice:', err);
    } finally {
      setIsLoadingStats(false);
    }
  };

  // 1. Generate Dummy Data
  const handleGenerateDummyData = async () => {
    setIsSeeding(true);
    setSeededData(null);

    try {
      const res = await adminFetch('/api/admin/database/seed-dummy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const parsed = await parseSafeJsonResponse(res);
      const data = parsed.data;

      if (!parsed.isJson || !res.ok || !data?.success) {
        throw new Error(extractErrorMessage(data?.error || parsed.errorMessage, 'Gagal membuat data uji coba.'));
      }

      setSeededData(data.data);
      onShowToast(
        'Data uji coba berhasil dibuat! 5 Siswa dummy, 1 Mapel, 5 Soal, dan 1 Ujian Aktif telah siap.',
        'success',
        'Injeksi Data Berhasil'
      );
    } catch (err: any) {
      onShowToast(extractErrorMessage(err, 'Terjadi kesalahan saat menyuntikkan data uji coba.'), 'error');
    } finally {
      setIsSeeding(false);
    }
  };

  // 2. Reset All Data
  const handleExecuteReset = async () => {
    if (confirmationInput.trim().toUpperCase() !== 'HAPUS') {
      onShowToast("Ketik 'HAPUS' persis untuk mengonfirmasi penghapusan data", 'warning');
      return;
    }

    setIsResetting(true);

    try {
      const res = await adminFetch('/api/admin/database/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const parsed = await parseSafeJsonResponse(res);
      const data = parsed.data;

      if (!parsed.isJson || !res.ok || !data?.success) {
        throw new Error(extractErrorMessage(data?.error || parsed.errorMessage, 'Gagal mengosongkan database.'));
      }

      setSeededData(null);
      setShowResetModal(false);
      setConfirmationInput('');
      setStats({
        students: 0,
        classes: 0,
        subjects: 0,
        questions: 0,
        exams: 0,
        attempts: 0
      });

      onShowToast(
        'Seluruh data siswa, kelas, mata pelajaran, bank soal, ujian, dan nilai berhasil dibersihkan.',
        'success',
        'Database Dikosongkan'
      );
    } catch (err: any) {
      onShowToast(extractErrorMessage(err, 'Terjadi kesalahan saat mengosongkan database.'), 'error');
    } finally {
      setIsResetting(false);
    }
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-6 rounded-3xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-blue-900 text-amber-300 flex items-center justify-center shadow-md shadow-blue-900/20 shrink-0">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-900">Pengaturan & Manajemen Database</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Kendali basis data Firebase CBT: injeksi data simulasi uji coba dan pembersihan database
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchServerStats}
          disabled={isLoadingStats}
          className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 disabled:opacity-50"
          title="Segarkan statistik data"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStats ? 'animate-spin' : ''}`} />
          <span>Segarkan Statistik</span>
        </button>
      </div>

      {/* Database Quick Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Data Siswa
            </span>
            <span className="text-lg font-black text-slate-900">{stats.students}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Data Kelas
            </span>
            <span className="text-lg font-black text-slate-900">{stats.classes}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-900 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Mata Pelajaran
            </span>
            <span className="text-lg font-black text-slate-900">{stats.subjects}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center shrink-0">
            <FileQuestion className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Bank Soal
            </span>
            <span className="text-lg font-black text-slate-900">{stats.questions}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-900 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Jadwal Ujian
            </span>
            <span className="text-lg font-black text-slate-900">{stats.exams}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-900 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">
              Hasil / Attempt
            </span>
            <span className="text-lg font-black text-slate-900">{stats.attempts}</span>
          </div>
        </div>
      </div>

      {/* Main 2 Feature Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CARD 1: GENERATE DUMMY DATA */}
        <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-7 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-blue-100/80 text-blue-900 flex items-center justify-center shadow-inner">
                <Sparkles className="w-6 h-6 text-blue-900" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Buat Data Uji Coba (Generate Dummy Data)
                </h3>
                <p className="text-xs text-slate-500">
                  Suntikkan kumpulan data simulasi lengkap ke Firebase untuk uji coba instan
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Fitur ini akan secara otomatis membuat paket data siap uji coba ke dalam database Firebase.
              Sangat praktis untuk demonstrasi, pengujian aliran login siswa, pengerjaan soal, hingga kalkulasi nilai:
            </p>

            {/* Checklist of what will be generated */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5 text-xs text-slate-700">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>5 Data Siswa Dummy:</strong> Budi, Ani, Citra, Dedi, dan Eka di Kelas 6-A lengkap dengan NIS (2024101 - 2024105) dan Password default (<code className="font-mono bg-slate-200/70 px-1 py-0.5 rounded text-[11px]">123456</code>).
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>1 Mata Pelajaran Baru:</strong> "Ilmu Pengetahuan Alam - Uji Coba" (Kode: IPA-DEMO).
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>5 Butir Soal Uji Coba:</strong> 4 Soal Pilihan Ganda & 1 Pilihan Ganda Kompleks (PGK) dengan kunci jawaban dan bobot masing-masing 20 poin.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>1 Jadwal Ujian Aktif:</strong> Berstatus <span className="font-bold text-emerald-700">"ONGOING"</span> dengan Token <code className="font-mono font-bold bg-blue-100 text-blue-900 px-1.5 py-0.5 rounded">DEMO25</code> sehingga siswa dummy bisa langsung login dan mengerjakan.
                </span>
              </div>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={handleGenerateDummyData}
              disabled={isSeeding}
              className="w-full py-3.5 px-5 rounded-2xl bg-blue-900 hover:bg-blue-800 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-blue-900/20 transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSeeding ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                  <span>Menyuntikkan Data ke Firebase...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>Buat Data Uji Coba Sekarang</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* CARD 2: RESET ALL DATA (DANGER) */}
        <div className="bg-white rounded-3xl border border-rose-200 shadow-xs p-6 sm:p-7 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shadow-inner">
                <AlertTriangle className="w-6 h-6 text-rose-600" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-rose-950">
                  Kosongkan Database (Reset All Data)
                </h3>
                <p className="text-xs text-rose-600">
                  Pembersihan total seluruh data transaksi, bank soal, dan peserta ujian
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Gunakan fungsi ini jika Anda ingin memulai ulang atau membersihkan seluruh data sisa pengujian.
              Tindakan ini menghapus data secara menyeluruh dari Firebase Firestore:
            </p>

            <div className="p-4 rounded-2xl bg-rose-50/60 border border-rose-200 text-xs text-rose-900 space-y-2">
              <div className="flex items-center gap-2 font-bold text-rose-800">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Peringatan Penting & Permanen:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-slate-700 pl-1">
                <li>Menghapus seluruh koleksi <strong>Data Siswa</strong> & kredensial password.</li>
                <li>Menghapus seluruh <strong>Mata Pelajaran</strong> & <strong>Data Kelas</strong>.</li>
                <li>Menghapus seluruh <strong>Bank Soal</strong> (termasuk PG, PGK, Benar/Salah, & Uraian).</li>
                <li>Menghapus seluruh <strong>Jadwal Ujian</strong> dan <strong>Riwayat Hasil Nilai Siswa</strong>.</li>
              </ul>
              <p className="text-[11px] font-semibold text-rose-700 pt-1 border-t border-rose-200/60">
                Data yang sudah dihapus tidak dapat dipulihkan kembali. Anda akan diminta mengetik konfirmasi keamanan.
              </p>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => {
                setConfirmationInput('');
                setShowResetModal(true);
              }}
              className="w-full py-3.5 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-rose-600/20 transition-all flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4 text-white" />
              <span>Kosongkan Seluruh Database</span>
            </button>
          </div>
        </div>
      </div>

      {/* SEEDED CREDENTIALS PREVIEW CARD */}
      {seededData && (
        <div className="bg-emerald-50/80 rounded-3xl border border-emerald-200 p-6 sm:p-7 space-y-5 animate-in fade-in zoom-in-95">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-emerald-200/70">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold shrink-0">
                <Check className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-black text-emerald-950">Data Uji Coba Berhasil Disuntikkan!</h4>
                <p className="text-xs text-emerald-800">
                  Gunakan kredensial akun siswa dummy di bawah untuk langsung mencoba login pada halaman siswa
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-emerald-300 text-xs font-mono font-bold text-emerald-900">
              <span className="text-slate-400 font-sans text-[10px]">TOKEN UJIAN:</span>
              <span className="text-sm font-black text-blue-900 tracking-wider">{toSafeText(seededData.token, '-')}</span>
            </div>
          </div>

          {/* Exam Summary Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-white border border-emerald-200/80 text-xs">
            <div>
              <span className="text-slate-400 font-bold block text-[10px] uppercase">Jadwal Ujian Aktif</span>
              <span className="font-extrabold text-slate-900">{toSafeText(seededData.examTitle, '-')}</span>
            </div>
            <div>
              <span className="text-slate-400 font-bold block text-[10px] uppercase">Mata Pelajaran & Kelas</span>
              <span className="font-extrabold text-blue-900">{toSafeText(seededData.subjectName, '-')} • {toSafeText(seededData.className, '-')}</span>
            </div>
            <div>
              <span className="text-slate-400 font-bold block text-[10px] uppercase">Durasi & Status</span>
              <span className="font-extrabold text-emerald-700">{toSafeText(seededData.durationMinutes, '0')} Menit (ONGOING)</span>
            </div>
          </div>

          {/* Dummy Students Table */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-emerald-950 uppercase tracking-wider block">
              Daftar Kredensial Siswa Dummy (Siap Login):
            </span>
            <div className="overflow-x-auto rounded-2xl border border-emerald-200 bg-white">
              <table className="w-full text-xs text-left">
                <thead className="bg-emerald-100/50 text-emerald-950 font-bold border-b border-emerald-200">
                  <tr>
                    <th className="px-4 py-3">Nama Siswa</th>
                    <th className="px-4 py-3 font-mono">NIS (Username)</th>
                    <th className="px-4 py-3 font-mono">Password</th>
                    <th className="px-4 py-3">Kelas</th>
                    <th className="px-4 py-3 text-right">Aksi Cepat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-100 text-slate-700">
                  {(Array.isArray(seededData.students) ? seededData.students : []).map(s => {
                    const nisText = toSafeText(s.nis, '-');
                    const nameText = toSafeText(s.name, '-');
                    const pwText = toSafeText(s.password, '-');
                    const clsText = toSafeText(s.className, '-');
                    const isCopied = copiedKey === nisText;
                    return (
                      <tr key={nisText} className="hover:bg-emerald-50/40 transition-colors">
                        <td className="px-4 py-3 font-bold text-slate-900">{nameText}</td>
                        <td className="px-4 py-3 font-mono font-bold text-blue-900">{nisText}</td>
                        <td className="px-4 py-3 font-mono font-medium text-slate-600">{pwText}</td>
                        <td className="px-4 py-3 font-medium">{clsText}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleCopy(`NIS: ${nisText}\nPassword: ${pwText}`, nisText)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold text-[11px] transition-colors inline-flex items-center gap-1 cursor-pointer"
                            title="Salin NIS dan Password"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-700" />
                                <span>Tersalin!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Salin Kredensial</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI RESET SELURUH DATABASE */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            {/* Header Modal */}
            <div className="p-6 bg-rose-50 border-b border-rose-100 flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-rose-600/20">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-rose-950">
                  Konfirmasi Pengosongan Database
                </h3>
                <p className="text-xs text-rose-800">
                  Tindakan ini sangat berbahaya dan menghapus semua data secara permanen
                </p>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 text-xs text-slate-600">
              <p className="leading-relaxed font-medium">
                Apakah Anda yakin? Seluruh data ujian, siswa, kelas, mata pelajaran, bank soal, dan riwayat nilai akan <strong>dihapus permanen</strong> dari Firebase!
              </p>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  Ketik <span className="font-mono text-rose-600 font-extrabold text-sm">'HAPUS'</span> untuk melanjutkan:
                </label>
                <input
                  type="text"
                  value={confirmationInput}
                  onChange={e => setConfirmationInput(e.target.value)}
                  placeholder="Ketik HAPUS di sini..."
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-4 focus:ring-rose-100 focus:border-rose-600 transition-all placeholder:text-slate-400"
                />
              </div>

              {confirmationInput && confirmationInput.trim().toUpperCase() !== 'HAPUS' && (
                <p className="text-[11px] text-rose-600 font-medium">
                  Teks konfirmasi belum sesuai. Ketik persis kata <strong>HAPUS</strong>.
                </p>
              )}
            </div>

            {/* Modal Actions */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowResetModal(false);
                  setConfirmationInput('');
                }}
                disabled={isResetting}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>

              <button
                type="button"
                onClick={handleExecuteReset}
                disabled={confirmationInput.trim().toUpperCase() !== 'HAPUS' || isResetting}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-600/20 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isResetting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus Bersih Data...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Permanen Seluruh Data</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
