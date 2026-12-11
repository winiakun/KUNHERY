import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, query } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { seedInitialSchoolData } from '../../lib/sampleData';
import {
  Users,
  Building2,
  BookOpen,
  FolderKanban,
  FileSpreadsheet,
  CheckSquare,
  Clock,
  Sparkles,
  KeyRound,
  Copy,
  Check,
  ArrowRight,
  TrendingUp,
  AlertCircle
} from 'lucide-react';
import { AdminMenuTab } from './AdminSidebar';
import { useAuth } from '../../context/AuthContext';
import { adminFetch, isPrimaryAdmin, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';

interface DashboardViewProps {
  onNavigate: (tab: AdminMenuTab) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate, onShowToast }) => {
  const { adminUser } = useAuth();
  const primaryAdmin = isPrimaryAdmin(adminUser);
  const [stats, setStats] = useState({
    activeStudents: 0,
    classes: 0,
    subjects: 0,
    questions: 0,
    scheduledExams: 0,
    ongoingExams: 0,
    finishedExams: 0,
    submittedAttempts: 0,
    averageScore: 0,
    pendingEssayReviews: 0
  });

  const [ongoingExamsList, setOngoingExamsList] = useState<any[]>([]);
  const [recentAttempts, setRecentAttempts] = useState<any[]>([]);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // 1. Listen to students
    const unsubStudents = onSnapshot(
      collection(db, 'students'),
      snap => {
        const active = snap.docs.filter(d => {
          const data = d.data();
          return data.isActive && !data.isDeleted;
        }).length;
        setStats(prev => ({ ...prev, activeStudents: active }));
      },
      err => handleFirestoreError(err, OperationType.GET, 'students')
    );

    // 2. Listen to classes
    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      snap => {
        setStats(prev => ({ ...prev, classes: snap.docs.length }));
      },
      err => handleFirestoreError(err, OperationType.GET, 'classes')
    );

    // 3. Listen to subjects
    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        setStats(prev => ({ ...prev, subjects: snap.docs.length }));
      },
      err => handleFirestoreError(err, OperationType.GET, 'subjects')
    );

    // 4. Listen to questions
    const unsubQuestions = onSnapshot(
      collection(db, 'questions'),
      snap => {
        setStats(prev => ({ ...prev, questions: snap.docs.length }));
      },
      async (err) => {
        console.warn('Firestore questions listener notice:', err?.message || err);
        if (!primaryAdmin) return;
        try {
          const res = await adminFetch('/api/admin/questions');
          const parsed = await parseSafeJsonResponse(res);
          if (parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.questions)) {
            setStats(prev => ({ ...prev, questions: parsed.data.questions.length }));
          }
        } catch (apiErr) {
          console.error('Error fetching questions count from server API:', apiErr);
        }
      }
    );

    // 5. Listen to exams
    const unsubExams = onSnapshot(
      collection(db, 'exams'),
      snap => {
        let scheduled = 0;
        let ongoing = 0;
        let finished = 0;
        const ongoingList: any[] = [];

        snap.docs.forEach(docSnap => {
          const ex: any = { id: docSnap.id, ...docSnap.data() };
          if (ex.status === 'SCHEDULED') scheduled++;
          else if (ex.status === 'ONGOING') {
            ongoing++;
            ongoingList.push(ex);
          } else if (ex.status === 'FINISHED') finished++;
        });

        setOngoingExamsList(ongoingList);
        setStats(prev => ({
          ...prev,
          scheduledExams: scheduled,
          ongoingExams: ongoing,
          finishedExams: finished
        }));
      },
      err => handleFirestoreError(err, OperationType.GET, 'exams')
    );

    // 6. Listen to attempts
    const unsubAttempts = onSnapshot(
      collection(db, 'attempts'),
      snap => {
        let submitted = 0;
        let totalScoreSum = 0;
        let gradedCount = 0;
        let pendingEssays = 0;

        const attemptsList: any[] = [];

        snap.docs.forEach(docSnap => {
          const att: any = { id: docSnap.id, ...docSnap.data() };
          attemptsList.push(att);

          if (att.status === 'SUBMITTED' || att.status === 'GRADED') {
            submitted++;
          }
          if (att.status === 'GRADED' && typeof att.finalGrade === 'number') {
            totalScoreSum += att.finalGrade;
            gradedCount++;
          }
          if (att.status === 'SUBMITTED' && !att.essayGraded) {
            pendingEssays++;
          }
        });

        // Sort by updatedAt descending
        attemptsList.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
        setRecentAttempts(attemptsList.slice(0, 5));

        const avg = gradedCount > 0 ? Math.round((totalScoreSum / gradedCount) * 10) / 10 : 0;
        setStats(prev => ({
          ...prev,
          submittedAttempts: submitted,
          averageScore: avg,
          pendingEssayReviews: pendingEssays
        }));
        setLoading(false);
      },
      err => handleFirestoreError(err, OperationType.GET, 'attempts')
    );

    return () => {
      unsubStudents();
      unsubClasses();
      unsubSubjects();
      unsubQuestions();
      unsubExams();
      unsubAttempts();
    };
  }, []);

  const handleCopyToken = (token: string) => {
    navigator.clipboard.writeText(token);
    setCopiedToken(token);
    onShowToast(`Token ${token} disalin ke clipboard`, 'info');
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleSeedData = async () => {
    setIsSeeding(true);
    const res = await seedInitialSchoolData();
    setIsSeeding(false);
    if (res.success) {
      onShowToast(res.message, 'success');
    } else {
      onShowToast(res.message, 'error');
    }
  };

  const isEmptyDatabase =
    stats.activeStudents === 0 &&
    stats.classes === 0 &&
    stats.questions === 0 &&
    stats.ongoingExams === 0;

  return (
    <div className="space-y-6">
      {/* Empty Database Call to Action (Admin Utama only) */}
      {primaryAdmin && isEmptyDatabase && !loading && (
        <div className="p-6 rounded-3xl bg-gradient-to-r from-blue-900 via-indigo-900 to-blue-950 text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="space-y-2 text-center sm:text-left">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-400 text-slate-950">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Database Masih Kosong</span>
            </div>
            <h3 className="text-xl font-black">Mulai Penyiapan Data CBT SDN Tanjungrejo 2</h3>
            <p className="text-xs text-blue-200 max-w-xl">
              Anda dapat memasukkan data secara manual atau menekan tombol di samping untuk langsung mengisi data kelas, mata pelajaran, siswa, bank soal, dan jadwal ujian standar SDN Tanjungrejo 2.
            </p>
          </div>
          <button
            type="button"
            disabled={isSeeding}
            onClick={handleSeedData}
            className="shrink-0 px-6 py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm shadow-lg transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isSeeding ? (
              <div className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>Siapkan Data Awal Otomatis</span>
          </button>
        </div>
      )}

      {/* Main KPI Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 sm:gap-4">
        {/* Siswa Aktif */}
        <div
          onClick={primaryAdmin ? () => onNavigate('students') : undefined}
          className={`p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs transition-all group ${
            primaryAdmin ? 'hover:border-blue-400 hover:shadow-md cursor-pointer' : ''
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Siswa Aktif</span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-800 group-hover:bg-blue-100 transition-colors">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-900 font-mono">
            {stats.activeStudents}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Peserta didik terdaftar</span>
        </div>

        {/* Bank Soal */}
        <div
          onClick={primaryAdmin ? () => onNavigate('question-bank') : undefined}
          className={`p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs transition-all group ${
            primaryAdmin ? 'hover:border-indigo-400 hover:shadow-md cursor-pointer' : ''
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Bank Soal</span>
            <div className="p-2 rounded-xl bg-indigo-50 text-indigo-800 group-hover:bg-indigo-100 transition-colors">
              <FolderKanban className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-900 font-mono">
            {stats.questions}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">PG, B/S, & Uraian</span>
        </div>

        {/* Ujian Berlangsung */}
        <div
          onClick={() => onNavigate(primaryAdmin ? 'exams' : 'monitoring')}
          className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-emerald-400 hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Berlangsung</span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-800 group-hover:bg-emerald-100 transition-colors">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-emerald-700 font-mono">
            {stats.ongoingExams}
          </div>
          <span className="text-[11px] text-emerald-600 mt-1 block font-medium">Sesi aktif saat ini</span>
        </div>

        {/* Peserta Mengumpulkan */}
        <div
          onClick={() => onNavigate(primaryAdmin ? 'grading' : 'reports')}
          className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-purple-400 hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Terkumpul</span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-800 group-hover:bg-purple-100 transition-colors">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-900 font-mono">
            {stats.submittedAttempts}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Lembar ujian diserahkan</span>
        </div>

        {/* Rata-rata Nilai */}
        <div
          onClick={() => onNavigate('reports')}
          className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-amber-400 hover:shadow-md transition-all cursor-pointer group col-span-2 sm:col-span-1"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Rata-rata CBT</span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-800 group-hover:bg-amber-100 transition-colors">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-blue-950 font-mono">
            {stats.averageScore > 0 ? stats.averageScore : '0.0'}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Skala 0 - 100</span>
        </div>
      </div>

      {/* Secondary Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-white border border-slate-200 text-xs">
        <div className="flex items-center gap-3">
          <Building2 className="w-4 h-4 text-slate-400" />
          <div>
            <span className="text-slate-500 block">Total Kelas:</span>
            <span className="font-bold text-slate-900">{stats.classes} Rombel</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <BookOpen className="w-4 h-4 text-slate-400" />
          <div>
            <span className="text-slate-500 block">Mata Pelajaran:</span>
            <span className="font-bold text-slate-900">{stats.subjects} Mapel</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Clock className="w-4 h-4 text-amber-500" />
          <div>
            <span className="text-slate-500 block">Ujian Terjadwal:</span>
            <span className="font-bold text-slate-900">{stats.scheduledExams} Ujian</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <CheckSquare className="w-4 h-4 text-emerald-600" />
          <div>
            <span className="text-slate-500 block">Koreksi Tertunda:</span>
            <span className={`font-bold ${stats.pendingEssayReviews > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
              {stats.pendingEssayReviews} Uraian
            </span>
          </div>
        </div>
      </div>

      {/* Active Ongoing Exam Showcase & Recent Attempts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Ongoing Exam Highlight (Left 2 cols) */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Sesi Ujian Sedang Berlangsung</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate(primaryAdmin ? 'exams' : 'monitoring')}
              className="text-xs font-semibold text-blue-900 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>{primaryAdmin ? 'Semua Ujian' : 'Pantau Ujian'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {ongoingExamsList.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-3xl border border-slate-200">
              <Clock className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h4 className="text-sm font-bold text-slate-800">Tidak Ada Ujian yang Sedang Berlangsung</h4>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                {primaryAdmin
                  ? 'Aktifkan salah satu jadwal ujian di menu Daftar Ujian untuk membagikan token kepada siswa.'
                  : 'Saat ini belum ada sesi ujian aktif yang sedang berlangsung.'}
              </p>
              {primaryAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('exams')}
                  className="mt-4 px-4 py-2 rounded-xl bg-blue-900 text-white text-xs font-bold hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  Buka Manajemen Ujian
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {ongoingExamsList.map(exam => (
                <div
                  key={exam.id}
                  className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase tracking-wider">
                        Sedang Berjalan
                      </span>
                      <span className="text-xs text-slate-500 font-medium">
                        {toSafeText(exam.subjectName, 'Mata Pelajaran')}
                      </span>
                    </div>
                    <h4 className="text-base font-bold text-slate-900">{toSafeText(exam.title, 'Ujian CBT')}</h4>
                    <p className="text-xs text-slate-500">
                      Durasi: {Number(exam.durationMinutes) || 0} Menit • {Array.isArray(exam.questionIds) ? exam.questionIds.length : 0} Soal
                    </p>
                  </div>

                  {/* Token Box */}
                  <div className="flex items-center gap-2 bg-slate-50 p-2 rounded-2xl border border-slate-200 shrink-0">
                    <div className="px-3 py-1 text-center">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">TOKEN SESI</span>
                      <span className="text-lg font-black text-blue-950 font-mono tracking-widest">
                        {toSafeText(exam.token, '-')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyToken(toSafeText(exam.token, ''))}
                      className="p-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white transition-colors cursor-pointer"
                      title="Salin Token"
                    >
                      {copiedToken === exam.token ? (
                        <Check className="w-4 h-4 text-emerald-300" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Submissions Feed (Right 1 col) */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm">Aktivitas Terakhir</h3>
            <button
              type="button"
              onClick={() => onNavigate(primaryAdmin ? 'grading' : 'reports')}
              className="text-xs font-semibold text-blue-900 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>{primaryAdmin ? 'Lihat Rekap' : 'Lihat Laporan'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
            {recentAttempts.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-xs">
                Belum ada aktivitas pengerjaan siswa.
              </div>
            ) : (
              recentAttempts.map(att => (
                <div
                  key={att.id}
                  className="p-3 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-bold text-slate-900 truncate">{toSafeText(att.studentName, 'Siswa')}</div>
                    <div className="text-slate-500 text-[11px] truncate">
                      {toSafeText(att.className, '-')} • {toSafeText(att.examTitle, 'Ujian CBT')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {att.status === 'GRADED' ? (
                      <span className="font-black text-blue-900 font-mono text-sm block">
                        {toSafeText(att.finalGrade, '0')}
                      </span>
                    ) : att.status === 'SUBMITTED' ? (
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold text-[10px]">
                        Terkumpul
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-bold text-[10px]">
                        Mengerjakan
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
