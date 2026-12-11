import React, { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Exam, Subject, SchoolClass, Question, ExamStatus } from '../../types';
import {
  Plus,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Clock,
  Calendar,
  Users,
  FileText,
  Sliders,
  Play,
  CheckCircle2,
  XCircle,
  Eye,
  Trash2,
  Edit2,
  AlertCircle
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { parseValidKkm } from '../../lib/kkm';
import { extractErrorMessage, toSafeText } from '../../lib/adminAuth';

interface ExamManagerViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

// Random token generator (6 uppercase alphanumeric characters)
function generateRandomToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // exclude 0/O, 1/I to prevent student confusion
  let token = '';
  for (let i = 0; i < 6; i++) {
    token += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return token;
}

export const ExamManagerView: React.FC<ExamManagerViewProps> = ({ onShowToast }) => {
  const [exams, setExams] = useState<Exam[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [examToDelete, setExamToDelete] = useState<Exam | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Form State
  const [formTitle, setFormTitle] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formSubjectId, setFormSubjectId] = useState('');
  const [formAllowedClassIds, setFormAllowedClassIds] = useState<string[]>([]);
  const [formSelectedQuestionIds, setFormSelectedQuestionIds] = useState<string[]>([]);
  const [formDurationMinutes, setFormDurationMinutes] = useState<number>(60);
  const [formToken, setFormToken] = useState('');
  const [formIsTokenActive, setFormIsTokenActive] = useState(true);
  const [formStartTime, setFormStartTime] = useState('');
  const [formEndTime, setFormEndTime] = useState('');
  const [formStatus, setFormStatus] = useState<ExamStatus>('ONGOING');
  const [formShuffleQuestions, setFormShuffleQuestions] = useState(false);
  const [formShuffleOptions, setFormShuffleOptions] = useState(false);
  const [formPublishResults, setFormPublishResults] = useState(true);
  const [formPublishReview, setFormPublishReview] = useState(false);
  const [formKkm, setFormKkm] = useState<string>('75');
  const [formMaxAttempts, setFormMaxAttempts] = useState<number>(1);

  useEffect(() => {
    const unsubExams = onSnapshot(
      collection(db, 'exams'),
      snap => {
        const list: Exam[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Exam);
        });
        list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setExams(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'exams')
    );

    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        const list: Subject[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Subject);
        });
        setSubjects(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'subjects')
    );

    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      snap => {
        const list: SchoolClass[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as SchoolClass);
        });
        setClasses(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'classes')
    );

    const unsubQuestions = onSnapshot(
      collection(db, 'questions'),
      snap => {
        const list: Question[] = [];
        snap.forEach(d => {
          list.push({ ...d.data(), id: d.id } as Question);
        });
        setQuestions(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'questions')
    );

    return () => {
      unsubExams();
      unsubSubjects();
      unsubClasses();
      unsubQuestions();
    };
  }, []);

  const openAddModal = () => {
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    setEditingExam(null);
    setFormTitle('');
    setFormCode('UJIAN-' + Math.floor(100 + Math.random() * 900));
    setFormDescription(
      'Petunjuk: Bacalah doa sebelum mengerjakan soal. Kerjakan soal secara mandiri dan jujur.'
    );
    setFormSubjectId(subjects[0]?.id || '');
    setFormAllowedClassIds(classes.map(c => c.id));
    setFormSelectedQuestionIds([]);
    setFormDurationMinutes(60);
    setFormToken(generateRandomToken());
    setFormIsTokenActive(true);
    setFormStartTime(now.toISOString().slice(0, 16));
    setFormEndTime(end.toISOString().slice(0, 16));
    setFormStatus('ONGOING');
    setFormShuffleQuestions(false);
    setFormShuffleOptions(false);
    setFormPublishResults(true);
    setFormPublishReview(false);
    setFormKkm('75');
    setFormMaxAttempts(1);
    setShowAddEditModal(true);
  };

  const openEditModal = (ex: Exam) => {
    setEditingExam(ex);
    setFormTitle(ex.title);
    setFormCode(ex.code || '');
    setFormDescription(ex.description || '');
    setFormSubjectId(ex.subjectId);
    setFormAllowedClassIds(ex.allowedClassIds || []);
    setFormSelectedQuestionIds(ex.selectedQuestionIds || ex.questionIds || []);
    setFormDurationMinutes(ex.durationMinutes || 60);
    setFormToken(ex.token || generateRandomToken());
    setFormIsTokenActive(ex.isTokenActive ?? true);
    setFormStartTime(ex.startTime ? ex.startTime.slice(0, 16) : '');
    setFormEndTime(ex.endTime ? ex.endTime.slice(0, 16) : '');
    setFormStatus(ex.status);
    setFormShuffleQuestions(!!ex.shuffleQuestions);
    setFormShuffleOptions(!!ex.shuffleOptions);
    setFormPublishResults(ex.publishResults !== false);
    setFormPublishReview(!!ex.publishReview);
    const existingKkm = parseValidKkm(ex.kkm);
    setFormKkm(existingKkm !== null ? String(existingKkm) : '');
    setFormMaxAttempts(ex.maxAttempts || 1);
    setShowAddEditModal(true);
  };

  // Toggle allowed class
  const handleToggleClass = (classId: string) => {
    setFormAllowedClassIds(prev =>
      prev.includes(classId) ? prev.filter(id => id !== classId) : [...prev, classId]
    );
  };

  // Toggle question selection
  const handleToggleQuestion = (qId: string) => {
    setFormSelectedQuestionIds(prev =>
      prev.includes(qId) ? prev.filter(id => id !== qId) : [...prev, qId]
    );
  };

  // Select all questions for current subject
  const handleSelectAllQuestions = () => {
    const relevant = questions.filter(q => !formSubjectId || q.subjectId === formSubjectId);
    const ids = relevant.map(q => q.id);
    setFormSelectedQuestionIds(ids);
  };

  // Total weight of selected questions
  const totalWeight = formSelectedQuestionIds.reduce((sum, qId) => {
    const q = questions.find(item => item.id === qId);
    return sum + (q?.weight || 10);
  }, 0);

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formSubjectId) {
      onShowToast('Judul dan Mata Pelajaran wajib diisi', 'error');
      return;
    }

    if (formSelectedQuestionIds.length === 0) {
      onShowToast('Pilih minimal 1 butir soal untuk ujian ini', 'error');
      return;
    }

    if (formKkm.trim() === '') {
      onShowToast('Nilai KKM wajib diisi', 'error');
      return;
    }

    const parsedKkm = parseValidKkm(formKkm);
    if (parsedKkm === null) {
      onShowToast('Nilai KKM harus berupa angka antara 0 sampai 100', 'error');
      return;
    }

    const currentSub = subjects.find(s => s.id === formSubjectId);
    const subjectName = currentSub ? currentSub.name : 'Mata Pelajaran';

    const payload: any = {
      title: formTitle.trim(),
      code: formCode.trim(),
      description: formDescription.trim(),
      subjectId: formSubjectId,
      subjectName,
      allowedClassIds: formAllowedClassIds,
      questionIds: formSelectedQuestionIds,
      selectedQuestionIds: formSelectedQuestionIds,
      questionCount: formSelectedQuestionIds.length,
      durationMinutes: Number(formDurationMinutes) || 60,
      token: formToken.trim().toUpperCase(),
      isTokenActive: formIsTokenActive,
      startTime: formStartTime ? new Date(formStartTime).toISOString() : new Date().toISOString(),
      endTime: formEndTime ? new Date(formEndTime).toISOString() : '',
      status: formStatus,
      shuffleQuestions: formShuffleQuestions,
      shuffleOptions: formShuffleOptions,
      publishResults: formPublishResults,
      publishReview: formPublishReview,
      kkm: parsedKkm,
      maxAttempts: Number(formMaxAttempts) || 1,
      totalWeight,
      updatedAt: new Date().toISOString()
    };

    try {
      if (editingExam) {
        await updateDoc(doc(db, 'exams', editingExam.id), payload);
        onShowToast('Jadwal ujian berhasil diperbarui', 'success');
      } else {
        payload.createdAt = new Date().toISOString();
        await addDoc(collection(db, 'exams'), payload);
        onShowToast('Ujian baru berhasil dibuat dan diterbitkan', 'success');
      }
      setShowAddEditModal(false);
    } catch (err: any) {
      onShowToast('Gagal menyimpan ujian: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleQuickStatusChange = async (ex: Exam, newStatus: ExamStatus) => {
    if (newStatus === 'ONGOING' && parseValidKkm(ex.kkm) === null) {
      onShowToast(
        'Ujian ini belum memiliki Nilai KKM. Harap isi Nilai KKM terlebih dahulu melalui Edit Ujian sebelum digunakan kembali.',
        'error'
      );
      openEditModal(ex);
      return;
    }
    try {
      await updateDoc(doc(db, 'exams', ex.id), {
        status: newStatus,
        updatedAt: new Date().toISOString()
      });
      onShowToast(`Status ujian ${toSafeText(ex.title, '')} diubah menjadi ${newStatus}`, 'info');
    } catch (err: any) {
      onShowToast('Gagal mengubah status: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleRegenerateToken = async (ex: Exam) => {
    const newToken = generateRandomToken();
    try {
      await updateDoc(doc(db, 'exams', ex.id), {
        token: newToken,
        updatedAt: new Date().toISOString()
      });
      onShowToast(`Token baru dibuat: ${newToken}`, 'success');
    } catch (err: any) {
      onShowToast('Gagal membuat token baru: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleToggleTokenActive = async (ex: Exam) => {
    if (!ex.isTokenActive && parseValidKkm(ex.kkm) === null) {
      onShowToast(
        'Ujian ini belum memiliki Nilai KKM. Harap isi Nilai KKM terlebih dahulu melalui Edit Ujian sebelum membuka token.',
        'error'
      );
      openEditModal(ex);
      return;
    }
    try {
      await updateDoc(doc(db, 'exams', ex.id), {
        isTokenActive: !ex.isTokenActive,
        updatedAt: new Date().toISOString()
      });
      onShowToast(
        `Token ujian ${toSafeText(ex.token, '')} sekarang ${!ex.isTokenActive ? 'Aktif' : 'Dinonaktifkan'}`,
        'info'
      );
    } catch (err: any) {
      onShowToast('Gagal mengubah status token: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleDeleteExam = async () => {
    if (!examToDelete) return;
    try {
      await deleteDoc(doc(db, 'exams', examToDelete.id));
      onShowToast(`Ujian ${toSafeText(examToDelete.title, '')} berhasil dihapus`, 'success');
      setShowDeleteModal(false);
      setExamToDelete(null);
    } catch (err: any) {
      onShowToast('Gagal menghapus ujian: ' + extractErrorMessage(err, 'Terjadi kesalahan.'), 'error');
    }
  };

  const handleCopyToken = (tok: string) => {
    navigator.clipboard.writeText(tok);
    setCopiedToken(tok);
    onShowToast(`Token ${tok} disalin ke clipboard`, 'info');
    setTimeout(() => setCopiedToken(null), 2000);
  };

  // Status badge style helper
  const getStatusBadge = (status: ExamStatus) => {
    switch (status) {
      case 'ONGOING':
        return <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold uppercase">Berlangsung</span>;
      case 'SCHEDULED':
        return <span className="px-2.5 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-extrabold uppercase">Terjadwal</span>;
      case 'FINISHED':
        return <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-extrabold uppercase">Selesai</span>;
      case 'DRAFT':
        return <span className="px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase">Draf</span>;
      case 'CANCELLED':
        return <span className="px-2.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-extrabold uppercase">Dibatalkan</span>;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">Manajemen Ujian & Sesi CBT</h3>
          <p className="text-xs text-slate-500">Konfigurasi jadwal, alokasi waktu, token masuk siswa, dan butir soal</p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Ujian Baru</span>
        </button>
      </div>

      {/* Exam Cards List */}
      <div className="space-y-4">
        {exams.length === 0 ? (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 text-sm">
            Belum ada ujian yang dibuat. Silakan klik tombol di atas untuk membuat jadwal ujian.
          </div>
        ) : (
          exams.map(ex => {
            const allowedClassesDisplay = classes
              .filter(c => ex.allowedClassIds?.includes(c.id))
              .map(c => c.name)
              .join(', ') || 'Semua Kelas';

            return (
              <div
                key={ex.id}
                className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xs hover:border-blue-300 transition-all space-y-4"
              >
                {/* Header Row */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {getStatusBadge(ex.status)}
                      <span className="font-mono text-xs font-bold text-slate-400">
                        {toSafeText(ex.code, 'NO-CODE')}
                      </span>
                      <span className="text-xs font-bold text-blue-900">
                        • {toSafeText(ex.subjectName, 'Mata Pelajaran')}
                      </span>
                    </div>
                    <h4 className="text-lg font-black text-slate-900">{toSafeText(ex.title, 'Ujian CBT')}</h4>
                  </div>

                  {/* Token Pill & Actions */}
                  <div className="flex items-center gap-2 bg-slate-50 p-2 rounded-2xl border border-slate-200 shrink-0">
                    <div className="px-3 py-1">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest block">TOKEN SESI</span>
                      <div className="flex items-center gap-2">
                        <span className={`text-xl font-black font-mono tracking-widest ${ex.isTokenActive ? 'text-blue-950' : 'text-slate-400 line-through'}`}>
                          {toSafeText(ex.token, '-')}
                        </span>
                        {!ex.isTokenActive && (
                          <span className="text-[10px] text-rose-600 font-bold">(Nonaktif)</span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCopyToken(toSafeText(ex.token, ''))}
                      className="p-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white transition-colors cursor-pointer"
                      title="Salin Token"
                    >
                      {copiedToken === ex.token ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRegenerateToken(ex)}
                      className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-blue-900 transition-colors cursor-pointer"
                      title="Buat Token Acak Baru"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-100 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                    <div>
                      <span className="text-slate-400 block text-[10px] uppercase font-bold">Durasi Ujian</span>
                      <span className="font-bold text-slate-900">{Number(ex.durationMinutes) || 0} Menit</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    <div>
                      <span className="text-slate-400 block text-[10px] uppercase font-bold">Jumlah Soal</span>
                      <span className="font-bold text-slate-900">{(ex.selectedQuestionIds || ex.questionIds || []).length} Soal ({Number(ex.totalWeight) || 0} Poin)</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-slate-400 block text-[10px] uppercase font-bold">Kelas Diizinkan</span>
                      <span className="font-bold text-slate-900 truncate block">{toSafeText(allowedClassesDisplay, 'Semua Kelas')}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                    <div>
                      <span className="text-slate-400 block text-[10px] uppercase font-bold">Nilai KKM</span>
                      {parseValidKkm(ex.kkm) !== null ? (
                        <span className="font-bold text-blue-900">≥ {parseValidKkm(ex.kkm)}</span>
                      ) : (
                        <span className="font-bold text-amber-700">Belum Diatur</span>
                      )}
                    </div>
                  </div>
                </div>

                {parseValidKkm(ex.kkm) === null && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Ujian lama ini belum memiliki nilai KKM. Harap isi <strong>Nilai KKM</strong> melalui Edit Ujian sebelum digunakan kembali.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditModal(ex)}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] shrink-0 cursor-pointer"
                    >
                      Isi KKM
                    </button>
                  </div>
                )}

                {/* Bottom Actions Row */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs">
                  {/* Status Switcher Buttons */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500 font-medium">Ubah Status:</span>
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(ex, 'ONGOING')}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors ${
                        ex.status === 'ONGOING'
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      Mulai (Aktif)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(ex, 'FINISHED')}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors ${
                        ex.status === 'FINISHED'
                          ? 'bg-slate-700 text-white border-slate-800'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Tutup Sesi
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleTokenActive(ex)}
                      className="px-2.5 py-1 rounded-lg font-bold border bg-white border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      {ex.isTokenActive ? 'Kunci Token' : 'Buka Token'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(ex)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-900 font-bold transition-colors flex items-center gap-1.5"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit Ujian</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExamToDelete(ex);
                        setShowDeleteModal(true);
                      }}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      title="Hapus Ujian"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Exam Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 max-h-[92vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">
                  {editingExam ? 'Edit Pengaturan Ujian' : 'Buat Jadwal Ujian Baru'}
                </h3>
                <p className="text-xs text-slate-500">Konfigurasi sesi CBT, token, dan pemilihan soal</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddEditModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveExam} className="p-6 space-y-5 overflow-y-auto flex-1">
              {/* Exam Title & Code */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Judul Ujian *
                  </label>
                  <input
                    type="text"
                    value={formTitle}
                    onChange={e => setFormTitle(e.target.value)}
                    placeholder="Contoh: Penilaian Harian Bersama Matematika"
                    required
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-bold focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Kode Ujian
                  </label>
                  <input
                    type="text"
                    value={formCode}
                    onChange={e => setFormCode(e.target.value.toUpperCase())}
                    placeholder="PHB-MTK-01"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-mono font-bold focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                  />
                </div>
              </div>

              {/* Subject, Duration, KKM & Token */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Mata Pelajaran *
                  </label>
                  <select
                    value={formSubjectId}
                    onChange={e => setFormSubjectId(e.target.value)}
                    required
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:ring-4 focus:ring-blue-100"
                  >
                    {subjects.map(s => (
                      <option key={s.id} value={s.id}>
                        {toSafeText(s.name, 'Mata Pelajaran')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Durasi (Menit) *
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={formDurationMinutes}
                    onChange={e => setFormDurationMinutes(Number(e.target.value))}
                    required
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold font-mono focus:ring-4 focus:ring-blue-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Nilai KKM *
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={formKkm}
                    onChange={e => setFormKkm(e.target.value)}
                    placeholder="0 - 100"
                    required
                    className={`w-full px-4 py-2.5 rounded-xl border text-sm font-bold font-mono focus:ring-4 focus:ring-blue-100 ${
                      editingExam && formKkm.trim() === ''
                        ? 'border-amber-400 bg-amber-50 text-amber-950'
                        : 'border-slate-200 bg-slate-50 text-slate-900'
                    }`}
                  />
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    Nilai minimum yang harus dicapai siswa agar dinyatakan lulus KKM.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Token Sesi Ujian *
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={10}
                      value={formToken}
                      onChange={e => setFormToken(e.target.value.toUpperCase())}
                      required
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm font-black font-mono tracking-widest text-blue-900 focus:ring-4 focus:ring-blue-100"
                    />
                    <button
                      type="button"
                      onClick={() => setFormToken(generateRandomToken())}
                      className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                      title="Acak Token Baru"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {editingExam && parseValidKkm(editingExam.kkm) === null && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Ujian lama ini belum memiliki Nilai KKM. Silakan isi Nilai KKM (0–100) agar ujian dapat digunakan kembali sebagai acuan kelulusan siswa.
                  </span>
                </div>
              )}

              {/* Allowed Classes Multi-select */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Kelas yang Berhak Mengikuti Ujian:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {classes.map(c => {
                    const checked = formAllowedClassIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`p-2.5 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-2 transition-colors ${
                          checked
                            ? 'bg-blue-50 border-blue-400 text-blue-950'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleClass(c.id)}
                          className="w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                        />
                        <span>{toSafeText(c.name, 'Kelas')}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Question Selection from Bank */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Pilih Butir Soal ({formSelectedQuestionIds.length} Soal Dipilih • Total Bobot: {totalWeight} Poin)
                    </label>
                    <span className="text-[11px] text-slate-500">
                      Pilihlah butir soal dari bank soal yang sesuai untuk dimasukkan ke lembar ujian ini.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAllQuestions}
                    className="text-xs font-bold text-blue-900 hover:underline"
                  >
                    Pilih Semua Soal Mapel Ini
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs">
                  {questions
                    .filter(q => !formSubjectId || q.subjectId === formSubjectId)
                    .map(q => {
                      const isSelected = formSelectedQuestionIds.includes(q.id);
                      return (
                        <label
                          key={q.id}
                          className={`p-3 flex items-start gap-3 cursor-pointer hover:bg-slate-50 transition-colors ${
                            isSelected ? 'bg-blue-50/50' : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleQuestion(q.id)}
                            className="mt-0.5 w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-0.5">
                              <span className="font-bold text-slate-900">Kelas {toSafeText(q.gradeLevel, '-')}</span>
                              <span className="text-slate-400">•</span>
                              <span className="font-bold text-blue-900">
                                {q.type === 'COMPLEX_MULTIPLE_CHOICE'
                                  ? 'Pilihan Ganda Kompleks (PGK)'
                                  : q.type === 'MULTIPLE_CHOICE'
                                  ? 'Pilihan Ganda'
                                  : q.type === 'MULTIPLE_TRUE_FALSE'
                                  ? 'Multiple True / False'
                                  : q.type === 'TRUE_FALSE'
                                  ? 'Benar/Salah'
                                  : q.type === 'SHORT_ANSWER'
                                  ? 'Isian Singkat'
                                  : 'Uraian'}
                              </span>
                              <span className="text-slate-400">•</span>
                              <span className="font-bold text-emerald-700">{toSafeText(q.weight, '0')} Poin</span>
                            </div>
                            <p className="text-slate-700 truncate">{toSafeText(q.questionText, '')}</p>
                          </div>
                        </label>
                      );
                    })}
                </div>
              </div>

              {/* Toggles & Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formShuffleQuestions}
                    onChange={e => setFormShuffleQuestions(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                  />
                  <span>Acak Urutan Soal Tiap Siswa</span>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formShuffleOptions}
                    onChange={e => setFormShuffleOptions(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                  />
                  <span>Acak Pilihan Jawaban (A, B, C, D)</span>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formPublishResults}
                    onChange={e => setFormPublishResults(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                  />
                  <span>Tampilkan Nilai Langsung ke Siswa</span>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsTokenActive}
                    onChange={e => setFormIsTokenActive(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900 focus:ring-blue-900"
                  />
                  <span>Token Aktif (Izinkan Siswa Masuk)</span>
                </label>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddEditModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer"
                >
                  Simpan & Terbitkan Ujian
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={showDeleteModal}
        title="Hapus Jadwal Ujian?"
        message={`Apakah Anda yakin ingin menghapus ujian ${examToDelete?.title}?`}
        confirmLabel="Ya, Hapus Ujian"
        isDestructive={true}
        onConfirm={handleDeleteExam}
        onCancel={() => {
          setShowDeleteModal(false);
          setExamToDelete(null);
        }}
      />
    </div>
  );
};
