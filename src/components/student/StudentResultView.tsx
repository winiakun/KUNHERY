import React, { useState, useEffect } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { downloadVerifiedExamResultPdf } from '../../lib/resultPdf';
import { evaluateKkm, parseValidKkm } from '../../lib/kkm';
import { extractErrorMessage, toSafeText } from '../../lib/adminAuth';
import {
  CheckCircle2,
  Award,
  BookOpen,
  Clock,
  LogOut,
  CheckCircle,
  ArrowLeft,
  FileDown,
  Loader2,
  AlertCircle
} from 'lucide-react';

interface StudentResultViewProps {
  completionData: any;
  onFinish: () => void;
}

export const StudentResultView: React.FC<StudentResultViewProps> = ({ completionData, onFinish }) => {
  const { studentSession, logoutStudent, clearSelectedExam } = useAuth();

  const student = completionData?.student;
  const exam = completionData?.exam;
  const result = completionData?.result;

  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfSuccessName, setPdfSuccessName] = useState<string | null>(null);

  const handleBackToSubjects = () => {
    clearSelectedExam();
    onFinish();
  };

  const handleExit = () => {
    logoutStudent();
    onFinish();
  };

  // Determine whether results should be published
  // Priority: result.publishResults -> exam.publishResults -> true (default)
  const publishResults = result?.publishResults !== undefined
    ? Boolean(result.publishResults)
    : (exam?.publishResults !== undefined ? Boolean(exam.publishResults) : true);

  const totalScore = typeof result?.totalScore === 'number'
    ? result.totalScore
    : (typeof result?.objectiveScore === 'number' ? result.objectiveScore : (typeof result?.score === 'number' ? result.score : 0));

  const totalMaxWeight = typeof result?.totalMaxWeight === 'number' && result.totalMaxWeight > 0
    ? result.totalMaxWeight
    : (typeof exam?.totalWeight === 'number' && exam.totalWeight > 0 ? exam.totalWeight : 100);

  const questionCount = result?.questionCount || exam?.questionCount || 0;
  const correctCount = typeof result?.correctCount === 'number' ? result.correctCount : 0;
  const unansweredCount = typeof result?.unansweredCount === 'number'
    ? result.unansweredCount
    : (typeof result?.answeredCount === 'number' ? Math.max(0, questionCount - result.answeredCount) : 0);
  const wrongCount = typeof result?.wrongCount === 'number'
    ? result.wrongCount
    : Math.max(0, questionCount - correctCount - unansweredCount);

  const percentage = typeof result?.finalGrade === 'number'
    ? result.finalGrade
    : (totalMaxWeight > 0 ? Math.round((totalScore / totalMaxWeight) * 100 * 10) / 10 : 0);
  const isPendingEssay = result?.essayGraded === false || (!result?.essayGraded && result?.hasEssay);
  const isCompletedResult = result?.status !== 'IN_PROGRESS';
  const canDownloadPdf = publishResults && !isPendingEssay && isCompletedResult;

  const [liveExamKkm, setLiveExamKkm] = useState<number | null>(() => {
    return parseValidKkm(result?.kkm) ?? parseValidKkm(exam?.kkm);
  });

  useEffect(() => {
    const initial = parseValidKkm(result?.kkm) ?? parseValidKkm(exam?.kkm);
    setLiveExamKkm(initial);

    const examId = exam?.id;
    if (!examId) return;

    const unsub = onSnapshot(
      doc(db, 'exams', examId),
      snap => {
        if (snap.exists()) {
          setLiveExamKkm(parseValidKkm(snap.data()?.kkm));
        }
      },
      () => {
        // fallback cleanly to initial value
      }
    );
    return () => unsub();
  }, [exam?.id, exam?.kkm, result?.kkm]);

  const kkmEval = evaluateKkm(percentage, liveExamKkm);

  const submittedDateStr = result?.submittedAt
    ? new Date(result.submittedAt).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : new Date().toLocaleString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

  const handleDownloadPdf = async () => {
    if (!canDownloadPdf || isGeneratingPdf) return;
    const activeStudentId = studentSession?.student?.id || student?.id || '';
    const activeAttemptId = result?.attemptId || completionData?.attemptId || '';
    const activeExamId = exam?.id || '';

    setPdfError(null);
    setPdfSuccessName(null);
    setIsGeneratingPdf(true);

    try {
      const savedFilename = await downloadVerifiedExamResultPdf({
        studentId: activeStudentId,
        attemptId: activeAttemptId,
        examId: activeExamId,
        fallbackNames: {
          studentName: student?.name,
          studentNis: student?.nis,
          className: student?.className,
          subjectName: exam?.subjectName,
          examTitle: exam?.title
        }
      });
      setPdfSuccessName(savedFilename);
    } catch (err: any) {
      setPdfError(extractErrorMessage(err, 'Gagal membuat dokumen PDF hasil ujian.'));
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-10 px-4">
      <div className="max-w-xl w-full bg-white rounded-3xl shadow-xl border border-slate-100 overflow-hidden text-center">
        {/* Top Banner */}
        <div className="bg-gradient-to-b from-blue-900 to-blue-950 text-white p-8 sm:p-10 relative">
          <div className="w-20 h-20 rounded-3xl bg-emerald-500 text-white flex items-center justify-center mx-auto mb-4 shadow-lg shadow-emerald-500/30 border-4 border-white/20 animate-in zoom-in-75">
            <CheckCircle2 className="w-10 h-10" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Ujian Berhasil Dikumpulkan!
          </h1>
          <p className="text-blue-200 text-sm mt-2">
            Terima kasih, lembar jawaban Anda telah tersimpan dengan aman di server SDN Tanjungrejo 2 Kota Malang.
          </p>
        </div>

        {/* Content Body */}
        <div className="p-6 sm:p-8 space-y-6">
          {/* Grade or Status Card */}
          {publishResults ? (
            <div className="p-6 sm:p-8 rounded-3xl bg-slate-50 border border-slate-200/80 space-y-6">
              {isPendingEssay ? (
                <div className="space-y-4">
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    <Clock className="w-4 h-4" />
                    <span>Menunggu Koreksi Soal Uraian</span>
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-widest block">
                      TOTAL SKOR SEMENTARA (SOAL OBJEKTIF)
                    </span>
                    <div className="text-5xl font-black text-slate-900 font-mono tracking-tight mt-1">
                      {totalScore}
                      <span className="text-2xl font-bold text-slate-400"> / {totalMaxWeight} Poin</span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
                    Ujian ini memuat soal uraian yang sedang diperiksa oleh guru. Nilai total akhir dan laporan PDF akan tersedia setelah koreksi selesai.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-widest block">
                    TOTAL SKOR YANG DIPEROLEH SISWA
                  </span>
                  <div className="flex items-baseline justify-center gap-1.5">
                    <span className="text-5xl sm:text-6xl font-black text-blue-950 font-mono tracking-tight">
                      {totalScore}
                    </span>
                    <span className="text-2xl sm:text-3xl font-extrabold text-slate-400 font-mono">
                      / {totalMaxWeight}
                    </span>
                    <span className="text-sm font-bold text-slate-500 ml-1">Poin</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md mx-auto pt-2">
                    <div className="bg-white rounded-2xl border border-blue-200 px-4 py-3 text-center shadow-2xs">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                        Nilai Akhir Siswa
                      </span>
                      <span className="font-mono text-2xl font-black text-blue-950 tabular-nums mt-0.5 block">
                        {percentage}
                      </span>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 text-center shadow-2xs">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                        Nilai KKM Ujian
                      </span>
                      <span className="font-mono text-2xl font-black text-slate-800 tabular-nums mt-0.5 block">
                        {kkmEval.hasKkm ? kkmEval.kkm : 'Belum Diatur'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    {kkmEval.hasKkm ? (
                      <span
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-extrabold tracking-wide ${
                          kkmEval.isPassed
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-rose-100 text-rose-800 border border-rose-300'
                        }`}
                      >
                        <Award className="w-4 h-4 shrink-0" />
                        <span>{kkmEval.statusLabel}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>KKM Belum Diatur oleh Admin</span>
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 font-medium pt-1">
                    Skor dihitung murni berdasarkan akumulasi bobot poin dari setiap soal yang dijawab dengan benar
                  </p>
                </div>
              )}

              {/* Rincian Hasil Penilaian (5 Informasi Wajib) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 text-xs">
                {/* 1. Total Skor Diperoleh */}
                <div className="bg-blue-50/80 border border-blue-200/80 rounded-2xl p-3 text-center flex flex-col justify-center">
                  <span className="text-slate-500 font-medium block mb-1">Skor Diperoleh</span>
                  <span className="font-mono font-black text-blue-900 text-base sm:text-lg">
                    {totalScore} <span className="text-xs font-bold text-blue-700">Poin</span>
                  </span>
                </div>

                {/* 2. Total Skor Maksimal */}
                <div className="bg-slate-100/80 border border-slate-200/80 rounded-2xl p-3 text-center flex flex-col justify-center">
                  <span className="text-slate-500 font-medium block mb-1">Skor Maksimal</span>
                  <span className="font-mono font-black text-slate-800 text-base sm:text-lg">
                    {totalMaxWeight} <span className="text-xs font-bold text-slate-600">Poin</span>
                  </span>
                </div>

                {/* 3. Jawaban Benar */}
                <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-2xl p-3 text-center flex flex-col justify-center">
                  <span className="text-emerald-700 font-medium block mb-1">Jawaban Benar</span>
                  <span className="font-mono font-black text-emerald-700 text-base sm:text-lg">
                    {correctCount} <span className="text-xs font-bold">Soal</span>
                  </span>
                </div>

                {/* 4. Jawaban Salah */}
                <div className="bg-rose-50/80 border border-rose-200/80 rounded-2xl p-3 text-center flex flex-col justify-center">
                  <span className="text-rose-700 font-medium block mb-1">Jawaban Salah</span>
                  <span className="font-mono font-black text-rose-700 text-base sm:text-lg">
                    {wrongCount} <span className="text-xs font-bold">Soal</span>
                  </span>
                </div>
              </div>

              {/* 5. Jumlah Soal Tidak Dijawab & Total Soal */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="bg-amber-50/70 border border-amber-200/70 rounded-2xl p-3 flex items-center justify-between px-4">
                  <div className="flex items-center gap-2 text-amber-800">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    <span className="font-medium">Soal Tidak Dijawab:</span>
                  </div>
                  <span className="font-mono font-black text-amber-900 text-sm">
                    {unansweredCount} Soal
                  </span>
                </div>
                <div className="bg-slate-100/70 border border-slate-200/70 rounded-2xl p-3 flex items-center justify-between px-4">
                  <div className="flex items-center gap-2 text-slate-600">
                    <span className="w-2 h-2 rounded-full bg-slate-400" />
                    <span className="font-medium">Total Seluruh Soal:</span>
                  </div>
                  <span className="font-mono font-black text-slate-900 text-sm">
                    {questionCount} Soal
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-3xl bg-blue-50/60 border border-blue-200/70 text-blue-950">
              <BookOpen className="w-8 h-8 text-blue-900 mx-auto mb-2" />
              <h3 className="text-base font-bold">Hasil Nilai Dirahasiakan Sementara</h3>
              <p className="text-xs text-slate-600 mt-2 max-w-sm mx-auto leading-relaxed">
                Pengawas atau Guru mengonfigurasi ujian ini untuk menampilkan nilai secara terpusat setelah seluruh rangkaian pelaksanaan ujian sekolah selesai.
              </p>
              <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
                <CheckCircle className="w-3.5 h-3.5 text-blue-700" />
                <span>Jawaban Anda Telah Tersimpan di Server</span>
              </div>
            </div>
          )}

          {/* Student & Exam Details */}
          <div className="text-left bg-slate-50 rounded-2xl p-4 text-xs space-y-2 border border-slate-200/60">
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Nama Siswa:</span>
              <span className="font-bold text-slate-900">{toSafeText(student?.name, '-')}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">NIS / Kelas:</span>
              <span className="font-bold text-slate-900">{toSafeText(student?.nis, '-')} • {toSafeText(student?.className, '-')}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Mata Pelajaran:</span>
              <span className="font-bold text-slate-900">{toSafeText(exam?.subjectName, '-')}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Judul Ujian:</span>
              <span className="font-bold text-slate-900">{toSafeText(exam?.title, '-')}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-500">Waktu Pengumpulan:</span>
              <span className="font-bold text-slate-700">{toSafeText(submittedDateStr, '-')}</span>
            </div>
          </div>

          {/* PDF Feedback Banners */}
          {pdfError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2.5 text-left">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{extractErrorMessage(pdfError, 'Gagal membuat dokumen PDF.')}</span>
            </div>
          )}
          {pdfSuccessName && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-start gap-2.5 text-left">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Dokumen PDF berhasil diunduh: <span className="font-mono font-bold">{toSafeText(pdfSuccessName, 'Hasil_Ujian.pdf')}</span>
              </span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-3">
            {canDownloadPdf && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isGeneratingPdf}
                className="w-full py-3.5 px-6 rounded-2xl bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 font-extrabold text-sm sm:text-base shadow-md shadow-amber-500/20 transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-70 disabled:cursor-wait"
              >
                {isGeneratingPdf ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                    <span>MEMBUAT DOKUMEN PDF...</span>
                  </>
                ) : (
                  <>
                    <FileDown className="w-5 h-5 shrink-0" />
                    <span>DOWNLOAD HASIL UJIAN (PDF)</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleBackToSubjects}
              className="w-full py-3.5 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm sm:text-base shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
              <span>Kembali ke Pilih Mata Pelajaran</span>
            </button>

            <button
              type="button"
              onClick={handleExit}
              className="w-full py-4 px-6 rounded-2xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-base shadow-lg shadow-blue-900/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-5 h-5" />
              <span>Keluar & Kembali ke Halaman Utama</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
