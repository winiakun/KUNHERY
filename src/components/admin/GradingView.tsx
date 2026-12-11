import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot, doc, getDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Attempt, Exam, Question, SchoolClass } from '../../types';
import { evaluateKkm, parseValidKkm } from '../../lib/kkm';
import { adminFetch, extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';
import {
  CheckSquare,
  Search,
  Filter,
  Clock,
  Award,
  Edit3,
  CheckCircle,
  AlertTriangle,
  User,
  BookOpen,
  Calendar,
  X
} from 'lucide-react';

interface GradingViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const GradingView: React.FC<GradingViewProps> = ({ onShowToast }) => {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);

  // Filter
  const [search, setSearch] = useState('');
  const [selectedExamId, setSelectedExamId] = useState<string>('ALL');
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'NEED_GRADING' | 'GRADED'>('ALL');
  const [kkmFilter, setKkmFilter] = useState<'ALL' | 'LULUS_KKM' | 'TIDAK_LULUS_KKM'>('ALL');

  // Correction Modal
  const [activeAttempt, setActiveAttempt] = useState<Attempt | null>(null);
  const [examQuestions, setExamQuestions] = useState<Question[]>([]);
  const [essayFeedbacks, setEssayFeedbacks] = useState<Record<string, { score: number; feedback: string }>>({});
  const [isSavingGrade, setIsSavingGrade] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    const unsubAttempts = onSnapshot(
      collection(db, 'attempts'),
      snap => {
        const list: Attempt[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Attempt);
        });
        // Sort by submittedAt or updatedAt desc
        list.sort(
          (a, b) =>
            new Date(b.submittedAt || b.updatedAt || 0).getTime() -
            new Date(a.submittedAt || a.updatedAt || 0).getTime()
        );
        setAttempts(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'attempts')
    );

    const unsubExams = onSnapshot(
      collection(db, 'exams'),
      snap => {
        const list: Exam[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Exam);
        });
        setExams(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'exams')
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

    return () => {
      unsubAttempts();
      unsubExams();
      unsubClasses();
    };
  }, []);

  // Open Essay Correction Modal
  const handleOpenCorrection = async (att: Attempt) => {
    setActiveAttempt(att);
    setIsSavingGrade(true);

    try {
      // Fetch exam questions
      const examSnap = await getDoc(doc(db, 'exams', att.examId));
      if (!examSnap.exists()) {
        onShowToast('Ujian tidak ditemukan', 'error');
        setIsSavingGrade(false);
        return;
      }

      const qIds: string[] = examSnap.data().questionIds || [];
      const loadedQuestions: Question[] = [];

      for (const qId of qIds) {
        const qSnap = await getDoc(doc(db, 'questions', qId));
        if (qSnap.exists()) {
          loadedQuestions.push({ id: qSnap.id, ...qSnap.data() } as Question);
        }
      }

      setExamQuestions(loadedQuestions);

      // Initialize feedback state
      const existingFb = att.essayFeedbacks || {};
      const initialFeedback: Record<string, { score: number; feedback: string }> = {};

      loadedQuestions.forEach(q => {
        if (q.type === 'ESSAY') {
          initialFeedback[q.id] = {
            score: existingFb[q.id]?.score ?? 0,
            feedback: existingFb[q.id]?.feedback || ''
          };
        }
      });

      setEssayFeedbacks(initialFeedback);
    } catch (err: any) {
      onShowToast('Gagal memuat butir soal: ' + extractErrorMessage(err, 'Gagal memuat butir soal.'), 'error');
    } finally {
      setIsSavingGrade(false);
    }
  };

  const handleScoreChange = (qId: string, val: number, maxWeight: number) => {
    const safeVal = Math.min(Math.max(0, val), maxWeight);
    setEssayFeedbacks(prev => ({
      ...prev,
      [qId]: {
        ...prev[qId],
        score: safeVal
      }
    }));
  };

  const handleFeedbackTextChange = (qId: string, text: string) => {
    setEssayFeedbacks(prev => ({
      ...prev,
      [qId]: {
        ...prev[qId],
        feedback: text
      }
    }));
  };

  const handleSaveGrades = async () => {
    if (!activeAttempt) return;
    setIsSavingGrade(true);

    try {
      const res = await adminFetch('/api/admin/grade-essay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptId: activeAttempt.id,
          feedbacks: essayFeedbacks
        })
      });
      const parsed = await parseSafeJsonResponse<any>(res);
      const data = parsed.data;
      setIsSavingGrade(false);

      if (parsed.ok && data?.success) {
        onShowToast(
          `Koreksi berhasil disimpan! Total Nilai Akhir: ${toSafeText(data.finalGrade, '0')}`,
          'success'
        );
        setActiveAttempt(null);
      } else {
        onShowToast(
          parsed.errorMessage || extractErrorMessage(data?.error, 'Gagal menyimpan nilai'),
          'error'
        );
      }
    } catch (err: any) {
      setIsSavingGrade(false);
      onShowToast('Kesalahan koneksi: ' + extractErrorMessage(err, 'Gagal menghubungi server'), 'error');
    }
  };

  // Map examId -> Exam so each attempt always resolves its own exam's KKM
  const examsMap = useMemo(() => {
    const map = new Map<string, Exam>();
    exams.forEach(ex => map.set(ex.id, ex));
    return map;
  }, [exams]);

  // Filter attempts
  const filteredAttempts = attempts.filter(att => {
    const matchSearch =
      toSafeText(att.studentName, '').toLowerCase().includes(search.toLowerCase()) ||
      toSafeText(att.studentNis, '').toLowerCase().includes(search.toLowerCase());
    const matchExam = selectedExamId === 'ALL' || att.examId === selectedExamId;
    const matchClass = selectedClassId === 'ALL' || att.classId === selectedClassId;
    const matchStatus =
      statusFilter === 'ALL'
        ? true
        : statusFilter === 'NEED_GRADING'
        ? att.status === 'SUBMITTED' && !att.essayGraded
        : att.status === 'GRADED';

    const examObj = examsMap.get(att.examId);
    const kkmEval = evaluateKkm(att.status === 'GRADED' ? att.finalGrade : null, examObj?.kkm);
    const matchKkm =
      kkmFilter === 'ALL'
        ? true
        : kkmFilter === 'LULUS_KKM'
        ? att.status === 'GRADED' && kkmEval.isPassed === true
        : att.status === 'GRADED' && kkmEval.isPassed === false;

    return matchSearch && matchExam && matchClass && matchStatus && matchKkm;
  });

  const totalPages = Math.ceil(filteredAttempts.length / pageSize) || 1;
  const paginatedAttempts = filteredAttempts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Compute live preview of score & KKM inside modal
  const essayQuestions = examQuestions.filter(q => q.type === 'ESSAY');
  const currentObjectiveScore = activeAttempt?.objectiveScore || 0;
  const currentManualScore = Object.values(essayFeedbacks).reduce((sum, item) => sum + (Number(item.score) || 0), 0);
  const totalScorePreview = currentObjectiveScore + currentManualScore;
  const totalMaxWeight = (activeAttempt as any)?.totalMaxWeight || 100;
  const finalGradePreview = totalMaxWeight > 0 ? Math.round((totalScorePreview / totalMaxWeight) * 100 * 100) / 100 : 0;
  const modalExam = activeAttempt ? examsMap.get(activeAttempt.examId) : undefined;
  const modalKkmEval = evaluateKkm(finalGradePreview, modalExam?.kkm);

  return (
    <div className="space-y-6">
      {/* Top Header & Filters */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Cari NIS atau Nama Siswa..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
          />
        </div>

        {/* Dropdowns */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Exam Filter */}
          <select
            value={selectedExamId}
            onChange={e => {
              setSelectedExamId(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer max-w-xs truncate"
          >
            <option value="ALL">Semua Ujian</option>
            {exams.map(ex => (
              <option key={ex.id} value={ex.id}>
                {toSafeText(ex.title, 'Ujian CBT')}
              </option>
            ))}
          </select>

          {/* Class Filter */}
          <select
            value={selectedClassId}
            onChange={e => {
              setSelectedClassId(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Kelas</option>
            {classes.map(c => (
              <option key={c.id} value={c.id}>
                {toSafeText(c.name, 'Kelas')}
              </option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={e => {
              setStatusFilter(e.target.value as any);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Status</option>
            <option value="NEED_GRADING">Menunggu Koreksi Uraian</option>
            <option value="GRADED">Sudah Dinilai (Final)</option>
          </select>

          {/* KKM Filter */}
          <select
            value={kkmFilter}
            onChange={e => {
              setKkmFilter(e.target.value as any);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Status KKM</option>
            <option value="LULUS_KKM">LULUS KKM</option>
            <option value="TIDAK_LULUS_KKM">TIDAK LULUS KKM</option>
          </select>
        </div>
      </div>

      {/* Submissions Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">No</th>
                <th className="py-3.5 px-4">Nama Siswa (NIS)</th>
                <th className="py-3.5 px-4">Kelas</th>
                <th className="py-3.5 px-4">Mata Pelajaran / Ujian</th>
                <th className="py-3.5 px-4">Waktu Selesai</th>
                <th className="py-3.5 px-4 text-center">Skor</th>
                <th className="py-3.5 px-4 text-center">Nilai Akhir</th>
                <th className="py-3.5 px-4 text-center">Nilai KKM</th>
                <th className="py-3.5 px-4 text-center">Status KKM</th>
                <th className="py-3.5 px-4">Status Koreksi</th>
                <th className="py-3.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedAttempts.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    Tidak ada lembar pengerjaan siswa yang sesuai filter.
                  </td>
                </tr>
              ) : (
                paginatedAttempts.map((att, idx) => {
                  const linkedExam = examsMap.get(att.examId);
                  const examKkm = parseValidKkm(linkedExam?.kkm);
                  const kkmEval = evaluateKkm(
                    att.status === 'GRADED' ? att.finalGrade : null,
                    examKkm
                  );

                  return (
                    <tr key={att.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 text-slate-400 font-mono">
                        {(currentPage - 1) * pageSize + idx + 1}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{toSafeText(att.studentName, 'Siswa')}</div>
                        <div className="text-[11px] text-slate-400 font-mono">NIS: {toSafeText(att.studentNis, '-')}</div>
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-700">
                        {toSafeText(att.className, '-')}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">
                          {toSafeText(linkedExam?.subjectName || att.subjectName, '-')}
                        </div>
                        <div className="text-[11px] text-slate-500 max-w-xs truncate">
                          {toSafeText(linkedExam?.title || att.examTitle, '-')}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 font-mono text-xs">
                        {att.submittedAt
                          ? new Date(att.submittedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
                          : 'Sedang Berjalan'}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono text-xs text-slate-700">
                        {att.status === 'GRADED' ? (
                          <div>
                            <span className="font-bold text-slate-900">
                              {toSafeText(att.totalScore ?? ((att.objectiveScore ?? 0) + (att.manualScore ?? 0)), '0')}
                            </span>
                            <span className="text-slate-400"> / {toSafeText(att.totalMaxWeight || 100, '100')}</span>
                            <div className="text-[10px] text-slate-400">
                              PG: {toSafeText(att.objectiveScore ?? 0, '0')} • U: {toSafeText(att.manualScore ?? 0, '0')}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">-</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {att.status === 'GRADED' ? (
                          <span className="font-black text-blue-950 font-mono text-base">
                            {toSafeText(att.finalGrade, '0')}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-xs italic">Menunggu</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono font-bold">
                        {examKkm !== null ? (
                          <span className="text-slate-800">{examKkm}</span>
                        ) : (
                          <span className="text-[11px] text-amber-700 font-sans">Belum Diatur</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {att.status !== 'GRADED' ? (
                          <span className="text-slate-400 text-xs italic">Menunggu</span>
                        ) : !kkmEval.hasKkm ? (
                          <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold whitespace-nowrap">
                            KKM Belum Diatur
                          </span>
                        ) : kkmEval.isPassed ? (
                          <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-extrabold whitespace-nowrap">
                            LULUS KKM
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-extrabold whitespace-nowrap">
                            TIDAK LULUS KKM
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {att.status === 'IN_PROGRESS' ? (
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-bold">
                            Sedang Mengerjakan
                          </span>
                        ) : att.essayGraded ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1 w-fit">
                            <CheckCircle className="w-3 h-3 text-emerald-600" />
                            <span>Final</span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1 w-fit">
                            <AlertTriangle className="w-3 h-3 text-amber-600" />
                            <span>Perlu Koreksi</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenCorrection(att)}
                          className="px-3 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs transition-colors flex items-center gap-1.5 ml-auto cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Koreksi / Nilai</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {filteredAttempts.length > pageSize && (
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
            <span>
              Menampilkan {(currentPage - 1) * pageSize + 1} -{' '}
              {Math.min(currentPage * pageSize, filteredAttempts.length)} dari {filteredAttempts.length} data
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
              >
                Sebelumnya
              </button>
              <span className="font-bold text-slate-800 px-2">
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
              >
                Selanjutnya
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Manual Essay Correction Modal */}
      {activeAttempt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 max-h-[92vh] flex flex-col">
            {/* Header */}
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div>
                <span className="text-[10px] font-bold text-amber-300 uppercase tracking-widest block">
                  LEMBAR KOREKSI UJIAN SISWA
                </span>
                <h4 className="text-lg font-black">{toSafeText(activeAttempt.studentName, 'Siswa')} ({toSafeText(activeAttempt.studentNis, '-')})</h4>
                <p className="text-xs text-slate-400">
                  {toSafeText(activeAttempt.className, '-')} • {toSafeText(activeAttempt.examTitle, '-')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveAttempt(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            {/* Score Calculator Sticky Bar */}
            <div className="px-6 py-3 bg-blue-50 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
              <div className="flex items-center gap-4">
                <div>
                  <span className="text-slate-500 block">Skor Objektif (PG & B/S):</span>
                  <span className="font-black text-slate-900 font-mono text-sm">{currentObjectiveScore} Poin</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Skor Uraian Guru:</span>
                  <span className="font-black text-blue-900 font-mono text-sm">+{currentManualScore} Poin</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Skor Akumulasi:</span>
                  <span className="font-black text-emerald-800 font-mono text-sm">{totalScorePreview} / {totalMaxWeight} Poin</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-slate-600 font-bold uppercase text-[11px]">Skor Diperoleh:</span>
                <span className="text-2xl font-black text-blue-950 font-mono bg-white px-3 py-1 rounded-xl border border-blue-200">
                  {totalScorePreview} <span className="text-xs font-semibold text-slate-400">/ {totalMaxWeight}</span>
                </span>
                <span className="text-xs bg-blue-100 text-blue-900 font-bold px-2.5 py-1 rounded-lg">
                  Nilai: {finalGradePreview}
                </span>
                <span className="text-xs bg-white text-slate-700 font-bold px-2.5 py-1 rounded-lg border border-slate-200">
                  KKM: {modalKkmEval.hasKkm ? modalKkmEval.kkm : 'Belum Diatur'}
                </span>
                {modalKkmEval.hasKkm && (
                  <span
                    className={`text-xs font-extrabold px-2.5 py-1 rounded-lg border ${
                      modalKkmEval.isPassed
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-rose-100 text-rose-800 border-rose-300'
                    }`}
                  >
                    {modalKkmEval.statusLabel}
                  </span>
                )}
              </div>
            </div>

            {/* Essay Questions List */}
            <div className="p-6 space-y-6 overflow-y-auto flex-1">
              {essayQuestions.length === 0 ? (
                <div className="py-8 text-center text-slate-400 text-xs">
                  Ujian ini tidak memiliki soal bertipe uraian. Semua nilai dinilai otomatis dari pilihan ganda.
                </div>
              ) : (
                essayQuestions.map((q, idx) => {
                  const studentAnsObj = activeAttempt.answers?.[q.id];
                  const studentAnswerText = toSafeText(studentAnsObj?.answer, '') || '(Siswa tidak menjawab pertanyaan ini)';
                  const currentScore = essayFeedbacks[q.id]?.score ?? 0;
                  const currentFeedback = essayFeedbacks[q.id]?.feedback || '';

                  return (
                    <div
                      key={q.id}
                      className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-900">
                          Soal Uraian #{idx + 1}
                        </span>
                        <span className="font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                          Bobot Maksimal: {toSafeText(q.weight, '0')} Poin
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-slate-900 whitespace-pre-line bg-white p-3 rounded-xl border border-slate-200">
                        {toSafeText(q.questionText, '-')}
                      </div>

                      {toSafeText(q.correctAnswer, '') && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                          <strong>Pedoman Kunci / Rubrik:</strong> {toSafeText(q.correctAnswer, '')}
                        </div>
                      )}

                      {/* Student Written Response */}
                      <div>
                        <span className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">
                          Jawaban Siswa:
                        </span>
                        <div className="p-3.5 rounded-xl bg-white border-2 border-blue-900/20 text-slate-800 text-sm whitespace-pre-line font-medium leading-relaxed">
                          {studentAnswerText}
                        </div>
                      </div>

                      {/* Input Score & Feedback */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                            Beri Nilai (0 - {q.weight}) *
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={q.weight}
                            step={1}
                            value={currentScore}
                            onChange={e => handleScoreChange(q.id, Number(e.target.value), q.weight)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono font-black text-base text-blue-950 focus:ring-4 focus:ring-blue-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                            Catatan / Komentar Guru (Opsional)
                          </label>
                          <input
                            type="text"
                            value={currentFeedback}
                            onChange={e => handleFeedbackTextChange(q.id, e.target.value)}
                            placeholder="Contoh: Jawaban cukup tepat, langkah 2 kurang lengkap..."
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:ring-4 focus:ring-blue-100"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setActiveAttempt(null)}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={isSavingGrade}
                onClick={handleSaveGrades}
                className="px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer disabled:opacity-50"
              >
                {isSavingGrade ? 'Menyimpan...' : 'Simpan Nilai & Publikasikan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
