import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Attempt, Exam, MonitoringLog, SchoolClass, Subject } from '../../types';
import { adminFetch, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';
import {
  Activity,
  Monitor,
  Users,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  WifiOff,
  Search,
  Eye,
  Clock,
  X,
  BookOpen,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';

interface ExamMonitoringViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

type MonitorHealth = 'NORMAL' | 'WARNING' | 'DISCONNECTED' | 'FINISHED';

const HEARTBEAT_STALE_MS = 45_000;

function formatClockDot(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
}

function formatDateTimeLabel(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return `${d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })} · ${formatClockDot(iso)}`;
}

function formatCountdown(deadlineIso: string | undefined, nowMs: number, status: string): string {
  if (status !== 'IN_PROGRESS') return 'Selesai';
  if (!deadlineIso) return '-';
  const deadlineMs = new Date(deadlineIso).getTime();
  if (isNaN(deadlineMs)) return '-';
  const diffSec = Math.max(0, Math.floor((deadlineMs - nowMs) / 1000));
  if (diffSec === 0) return '00:00';
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function evaluateHealth(attempt: Attempt, nowMs: number): {
  health: MonitorHealth;
  isDisconnected: boolean;
  label: string;
} {
  if (attempt.status !== 'IN_PROGRESS') {
    return { health: 'FINISHED', isDisconnected: false, label: 'Selesai' };
  }

  const lastHbMs = attempt.lastHeartbeatAt
    ? new Date(attempt.lastHeartbeatAt).getTime()
    : attempt.updatedAt
    ? new Date(attempt.updatedAt).getTime()
    : 0;
  const isStaleHeartbeat = lastHbMs > 0 && nowMs - lastHbMs > HEARTBEAT_STALE_MS;
  const isOffline = attempt.connectionStatus === 'OFFLINE' || isStaleHeartbeat;

  if (isOffline) {
    return { health: 'DISCONNECTED', isDisconnected: true, label: 'Terputus / Belum Selesai' };
  }

  const violations = Number(attempt.violationCount) || 0;
  if (violations > 0) {
    return { health: 'WARNING', isDisconnected: false, label: 'Perlu Diperiksa' };
  }

  return { health: 'NORMAL', isDisconnected: false, label: 'Normal' };
}

export const ExamMonitoringView: React.FC<ExamMonitoringViewProps> = ({ onShowToast }) => {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Filters
  const [search, setSearch] = useState('');
  const [selectedExamId, setSelectedExamId] = useState<string>('ALL');
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [healthFilter, setHealthFilter] = useState<'ALL' | MonitorHealth>('ALL');

  // Detail modal state
  const [detailAttemptId, setDetailAttemptId] = useState<string | null>(null);
  const [detailLogs, setDetailLogs] = useState<MonitoringLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // 1-second local clock tick for live remaining time & stale heartbeat detection
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Real-time Firestore listeners
  useEffect(() => {
    const unsubAttempts = onSnapshot(
      collection(db, 'attempts'),
      snap => {
        const list: Attempt[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as Attempt));
        // Sort active sessions first, then by updatedAt desc
        list.sort((a, b) => {
          const aActive = a.status === 'IN_PROGRESS' ? 1 : 0;
          const bActive = b.status === 'IN_PROGRESS' ? 1 : 0;
          if (aActive !== bActive) return bActive - aActive;
          return new Date(b.updatedAt || b.startTime || 0).getTime() - new Date(a.updatedAt || a.startTime || 0).getTime();
        });
        setAttempts(list);
        setLoading(false);
      },
      async err => {
        console.warn('Firestore monitoring attempts listener error:', err);
        try {
          const res = await adminFetch('/api/admin/monitoring');
          const parsed = await parseSafeJsonResponse<any>(res);
          if (parsed.ok && parsed.data?.attempts) {
            setAttempts(parsed.data.attempts);
          }
        } catch {
          handleFirestoreError(err, OperationType.GET, 'attempts');
        } finally {
          setLoading(false);
        }
      }
    );

    const unsubExams = onSnapshot(
      collection(db, 'exams'),
      snap => {
        const list: Exam[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as Exam));
        setExams(list);
      },
      err => console.warn('Exams listener warning:', err)
    );

    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      snap => {
        const list: SchoolClass[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as SchoolClass));
        setClasses(list);
      },
      err => console.warn('Classes listener warning:', err)
    );

    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        const list: Subject[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as Subject));
        setSubjects(list);
      },
      err => console.warn('Subjects listener warning:', err)
    );

    return () => {
      unsubAttempts();
      unsubExams();
      unsubClasses();
      unsubSubjects();
    };
  }, []);

  // Live listener for selected student's monitoringLogs in Detail modal
  useEffect(() => {
    if (!detailAttemptId) {
      setDetailLogs([]);
      return;
    }

    setLoadingLogs(true);
    const logsQuery = query(collection(db, 'monitoringLogs'), where('attemptId', '==', detailAttemptId));

    const unsubLogs = onSnapshot(
      logsQuery,
      snap => {
        const logs: MonitoringLog[] = [];
        snap.forEach(d => logs.push({ id: d.id, ...d.data() } as MonitoringLog));
        logs.sort(
          (a, b) =>
            new Date(a.occurredAt || a.createdAt || 0).getTime() -
            new Date(b.occurredAt || b.createdAt || 0).getTime()
        );
        setDetailLogs(logs);
        setLoadingLogs(false);
      },
      async () => {
        // Fallback to server API
        try {
          const res = await adminFetch(`/api/admin/monitoring/logs?attemptId=${encodeURIComponent(detailAttemptId)}`);
          const parsed = await parseSafeJsonResponse<any>(res);
          if (parsed.ok && Array.isArray(parsed.data?.logs)) {
            setDetailLogs(parsed.data.logs);
          }
        } catch {
          onShowToast('Gagal memuat riwayat aktivitas siswa.', 'error');
        } finally {
          setLoadingLogs(false);
        }
      }
    );

    return () => unsubLogs();
  }, [detailAttemptId]);

  const examMap = useMemo(() => {
    const map = new Map<string, Exam>();
    exams.forEach(e => map.set(e.id, e));
    return map;
  }, [exams]);

  const subjectMap = useMemo(() => {
    const map = new Map<string, Subject>();
    subjects.forEach(s => map.set(s.id, s));
    return map;
  }, [subjects]);

  // Scoped attempts (optionally filtered by Exam / Class for summary + table)
  const scopedAttempts = useMemo(() => {
    return attempts.filter(att => {
      if (selectedExamId !== 'ALL' && att.examId !== selectedExamId) return false;
      if (selectedClassId !== 'ALL' && att.classId !== selectedClassId) return false;
      return true;
    });
  }, [attempts, selectedExamId, selectedClassId]);

  // Live summary metrics
  const summary = useMemo(() => {
    let inProgressCount = 0;
    let finishedCount = 0;
    let violationStudentsCount = 0;
    let disconnectedCount = 0;

    scopedAttempts.forEach(att => {
      const { isDisconnected } = evaluateHealth(att, nowMs);
      if (att.status === 'IN_PROGRESS') {
        inProgressCount += 1;
      } else {
        finishedCount += 1;
      }
      if ((Number(att.violationCount) || 0) > 0) {
        violationStudentsCount += 1;
      }
      if (isDisconnected) {
        disconnectedCount += 1;
      }
    });

    return {
      inProgressCount,
      finishedCount,
      violationStudentsCount,
      disconnectedCount
    };
  }, [scopedAttempts, nowMs]);

  // Final filtered rows for the 11-column table
  const filteredAttempts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedAttempts.filter(att => {
      if (q) {
        const matchName = toSafeText(att.studentName, '').toLowerCase().includes(q);
        const matchNis = toSafeText(att.studentNis, '').toLowerCase().includes(q);
        if (!matchName && !matchNis) return false;
      }
      if (healthFilter !== 'ALL') {
        const { health } = evaluateHealth(att, nowMs);
        if (health !== healthFilter) return false;
      }
      return true;
    });
  }, [scopedAttempts, search, healthFilter, nowMs]);

  const detailAttempt = useMemo(
    () => attempts.find(a => a.id === detailAttemptId) || null,
    [attempts, detailAttemptId]
  );

  const resolveSubjectName = (att: Attempt): string => {
    const ex = examMap.get(att.examId);
    if (ex?.subjectId && subjectMap.get(ex.subjectId)?.name) {
      return toSafeText(subjectMap.get(ex.subjectId)!.name, '-');
    }
    return toSafeText(att.subjectName || ex?.subjectName, '-');
  };

  const resolveExamTitle = (att: Attempt): string => {
    const ex = examMap.get(att.examId);
    return toSafeText(att.examTitle || ex?.title, '-');
  };

  const resolveTotalQuestions = (att: Attempt): number => {
    if (typeof att.totalQuestions === 'number' && att.totalQuestions > 0) return att.totalQuestions;
    if (typeof att.questionCount === 'number' && att.questionCount > 0) return att.questionCount;
    const ex = examMap.get(att.examId);
    if (ex) {
      return ex.selectedQuestionIds?.length || ex.questionIds?.length || ex.questionCount || 0;
    }
    return 0;
  };

  const resolveAnsweredCount = (att: Attempt): number => {
    if (typeof att.answeredCount === 'number') return att.answeredCount;
    if (att.answers && typeof att.answers === 'object') {
      return Object.values(att.answers).filter((a: any) => a?.answer && String(a.answer).trim().length > 0).length;
    }
    return 0;
  };

  const handleManualSync = async () => {
    try {
      const res = await adminFetch('/api/admin/monitoring');
      const parsed = await parseSafeJsonResponse<any>(res);
      if (parsed.ok && Array.isArray(parsed.data?.attempts)) {
        const incomingAttempts = parsed.data.attempts;
        setAttempts(prev => {
          const map = new Map<string, Attempt>();
          prev.forEach(a => map.set(a.id, a));
          incomingAttempts.forEach((a: Attempt) => map.set(a.id, a));
          return Array.from(map.values()).sort((a, b) => {
            const aActive = a.status === 'IN_PROGRESS' ? 1 : 0;
            const bActive = b.status === 'IN_PROGRESS' ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            return new Date(b.updatedAt || b.startTime || 0).getTime() - new Date(a.updatedAt || a.startTime || 0).getTime();
          });
        });
        onShowToast('Data pemantauan berhasil disinkronkan.', 'info');
      }
    } catch {
      onShowToast('Pemantauan live tersambung langsung ke database.', 'info');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Status Context Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-800 flex items-center justify-center shrink-0">
            <Monitor className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">Dashboard Monitoring Ujian Real-Time</h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Live
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau progres soal, status koneksi, dan catatan aktivitas siswa selama ujian berlangsung tanpa refresh manual.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleManualSync}
          className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Sinkronkan Sekarang</span>
        </button>
      </div>

      {/* 4 Live Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setHealthFilter(prev => (prev === 'NORMAL' ? 'ALL' : 'NORMAL'))}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer ${
            healthFilter === 'NORMAL' ? 'border-emerald-500 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500">Sedang Mengerjakan</span>
            <Activity className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-3xl font-extrabold text-emerald-700 font-mono tabular-nums">
            {summary.inProgressCount}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Siswa aktif saat ini</span>
        </button>

        <button
          type="button"
          onClick={() => setHealthFilter(prev => (prev === 'FINISHED' ? 'ALL' : 'FINISHED'))}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer ${
            healthFilter === 'FINISHED' ? 'border-slate-500 ring-2 ring-slate-200' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500">Sudah Selesai</span>
            <CheckCircle2 className="w-4 h-4 text-slate-600" />
          </div>
          <div className="text-3xl font-extrabold text-slate-800 font-mono tabular-nums">
            {summary.finishedCount}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Ujian telah dikumpulkan</span>
        </button>

        <button
          type="button"
          onClick={() => setHealthFilter(prev => (prev === 'WARNING' ? 'ALL' : 'WARNING'))}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer ${
            healthFilter === 'WARNING' ? 'border-amber-500 ring-2 ring-amber-100' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500">Catatan Pelanggaran</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-3xl font-extrabold text-amber-700 font-mono tabular-nums">
            {summary.violationStudentsCount}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Siswa memiliki catatan</span>
        </button>

        <button
          type="button"
          onClick={() => setHealthFilter(prev => (prev === 'DISCONNECTED' ? 'ALL' : 'DISCONNECTED'))}
          className={`text-left p-5 rounded-2xl bg-white border transition-all cursor-pointer ${
            healthFilter === 'DISCONNECTED' ? 'border-rose-500 ring-2 ring-rose-100' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500">Koneksi Terputus</span>
            <WifiOff className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-3xl font-extrabold text-rose-700 font-mono tabular-nums">
            {summary.disconnectedCount}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Offline atau butuh sambung ulang</span>
        </button>
      </div>

      {/* Filters & Status Indicator Legend */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Search Input */}
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari nama siswa atau NIS..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>

          {/* Exam Filter */}
          <div className="md:col-span-4">
            <select
              value={selectedExamId}
              onChange={e => setSelectedExamId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 bg-white focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Semua Ujian ({exams.length})</option>
              {exams.map(ex => {
                const subName = toSafeText(ex.subjectName, '');
                const exTitle = toSafeText(ex.title, 'Ujian CBT');
                return (
                  <option key={ex.id} value={ex.id}>
                    {subName ? `${subName} — ` : ''}{exTitle}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Class Filter */}
          <div className="md:col-span-3">
            <select
              value={selectedClassId}
              onChange={e => setSelectedClassId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 bg-white focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Semua Kelas ({classes.length})</option>
              {classes.map(cls => (
                <option key={cls.id} value={cls.id}>
                  {toSafeText(cls.name, 'Kelas')}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status Filter Tabs + Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
            {[
              { id: 'ALL', label: 'Semua Status' },
              { id: 'NORMAL', label: 'Hijau · Normal' },
              { id: 'WARNING', label: 'Kuning · Perlu Diperiksa' },
              { id: 'DISCONNECTED', label: 'Merah · Terputus' },
              { id: 'FINISHED', label: 'Abu-abu · Selesai' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHealthFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  healthFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              Normal
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              Perlu Diperiksa
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
              Koneksi Terputus
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
              Selesai
            </span>
          </div>
        </div>
      </div>

      {/* Main 11-Column Live Student Monitoring Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-10 space-y-3">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-11 bg-slate-100 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filteredAttempts.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-800">Belum Ada Data Sesi Ujian</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Siswa yang mulai mengerjakan ujian atau telah menyelesaikan ujian akan muncul di sini secara langsung.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <th className="py-3.5 px-3 text-center whitespace-nowrap">No</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Nama Siswa</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">NIS</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Kelas</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Mata Pelajaran</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Nama Ujian</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Progres Soal</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Sisa Waktu</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Status Koneksi</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap">Pelanggaran</th>
                  <th className="py-3.5 px-3 text-center whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                {filteredAttempts.map((att, index) => {
                  const { health, isDisconnected, label: healthLabel } = evaluateHealth(att, nowMs);
                  const totalQ = resolveTotalQuestions(att);
                  const answeredQ = resolveAnsweredCount(att);
                  const progressPct = totalQ > 0 ? Math.min(100, Math.round((answeredQ / totalQ) * 100)) : 0;
                  const violationCount = Number(att.violationCount) || 0;
                  const remainingStr = formatCountdown(att.deadlineTime, nowMs, att.status);

                  const indicatorConfig = {
                    NORMAL: {
                      dot: 'bg-emerald-500',
                      text: 'text-emerald-700',
                      rowBg: ''
                    },
                    WARNING: {
                      dot: 'bg-amber-500',
                      text: 'text-amber-700',
                      rowBg: 'bg-amber-50/30'
                    },
                    DISCONNECTED: {
                      dot: 'bg-rose-600',
                      text: 'text-rose-700',
                      rowBg: 'bg-rose-50/40'
                    },
                    FINISHED: {
                      dot: 'bg-slate-400',
                      text: 'text-slate-600',
                      rowBg: ''
                    }
                  }[health];

                  return (
                    <tr
                      key={att.id}
                      className={`hover:bg-slate-50/80 transition-colors ${indicatorConfig.rowBg}`}
                    >
                      {/* 1. Nomor */}
                      <td className="py-3 px-3 text-center font-mono tabular-nums text-xs text-slate-500">
                        {index + 1}
                      </td>

                      {/* 2. Nama siswa + status indicator */}
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900 leading-snug">{toSafeText(att.studentName, 'Siswa')}</div>
                        <div className={`inline-flex items-center gap-1.5 text-[11px] font-semibold mt-0.5 ${indicatorConfig.text}`}>
                          <span className={`w-2 h-2 rounded-full shrink-0 ${indicatorConfig.dot}`} />
                          <span>{healthLabel}</span>
                        </div>
                      </td>

                      {/* 3. NIS */}
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                        {toSafeText(att.studentNis, '-')}
                      </td>

                      {/* 4. Kelas */}
                      <td className="py-3 px-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {toSafeText(att.className, '-')}
                      </td>

                      {/* 5. Mata pelajaran */}
                      <td className="py-3 px-3 text-xs font-semibold text-blue-900 whitespace-nowrap">
                        {resolveSubjectName(att)}
                      </td>

                      {/* 6. Nama ujian */}
                      <td className="py-3 px-3 text-xs text-slate-700 max-w-[200px] truncate" title={resolveExamTitle(att)}>
                        {resolveExamTitle(att)}
                      </td>

                      {/* 7. Progres pengerjaan soal */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums font-bold text-slate-900 text-xs">
                            {answeredQ}/{totalQ}
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                            ({progressPct}%)
                          </span>
                        </div>
                        <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                          <div
                            className={`h-full rounded-full ${
                              health === 'FINISHED' ? 'bg-slate-500' : 'bg-blue-700'
                            }`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </td>

                      {/* 8. Sisa waktu ujian */}
                      <td className="py-3 px-3 font-mono tabular-nums text-xs font-bold whitespace-nowrap">
                        <span
                          className={
                            att.status !== 'IN_PROGRESS'
                              ? 'text-slate-500 font-semibold'
                              : remainingStr.startsWith('00:')
                              ? 'text-rose-700'
                              : 'text-slate-800'
                          }
                        >
                          {remainingStr}
                        </span>
                      </td>

                      {/* 9. Status koneksi */}
                      <td className="py-3 px-3 whitespace-nowrap text-xs">
                        {att.status !== 'IN_PROGRESS' ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
                            <span>Selesai</span>
                          </span>
                        ) : isDisconnected ? (
                          <span className="inline-flex items-center gap-1.5 text-rose-700 font-bold">
                            <WifiOff className="w-3.5 h-3.5 text-rose-600" />
                            <span>Terputus</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                            <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Terhubung</span>
                          </span>
                        )}
                      </td>

                      {/* 10. Jumlah catatan pelanggaran */}
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={`text-sm font-extrabold ${
                            violationCount >= 3
                              ? 'text-rose-700'
                              : violationCount > 0
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {violationCount}
                        </span>
                      </td>

                      {/* 11. Tombol Detail */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailAttemptId(att.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Detail</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Student Detail Monitoring Modal */}
      {detailAttempt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold text-blue-300 uppercase tracking-wider block">
                  Detail Pemantauan Siswa Ujian
                </span>
                <h3 className="text-lg font-extrabold truncate">{toSafeText(detailAttempt.studentName, 'Siswa')}</h3>
                <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="font-mono tabular-nums">NIS {toSafeText(detailAttempt.studentNis, '-')}</span>
                  <span aria-hidden="true">·</span>
                  <span>{toSafeText(detailAttempt.className, '-')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailAttemptId(null)}
                className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Tutup Detail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 overflow-y-auto space-y-6">
              {/* Session Info Grid */}
              {(() => {
                const { health, isDisconnected, label: healthLabel } = evaluateHealth(detailAttempt, nowMs);
                const totalQ = resolveTotalQuestions(detailAttempt);
                const answeredQ = resolveAnsweredCount(detailAttempt);
                const currentQNum = detailAttempt.currentQuestionNumber || 1;
                const violationTotal = Number(detailAttempt.violationCount) || 0;
                const remainingStr = formatCountdown(detailAttempt.deadlineTime, nowMs, detailAttempt.status);

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200 text-xs">
                    <div className="col-span-2">
                      <span className="text-slate-500 block mb-0.5">Mata Pelajaran</span>
                      <span className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span>{resolveSubjectName(detailAttempt)}</span>
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-slate-500 block mb-0.5">Nama Ujian</span>
                      <span className="font-bold text-slate-900 text-sm block truncate">
                        {resolveExamTitle(detailAttempt)}
                      </span>
                    </div>

                    <div>
                      <span className="text-slate-500 block mb-0.5">Waktu Mulai</span>
                      <span className="font-semibold text-slate-900 font-mono tabular-nums">
                        {formatDateTimeLabel(detailAttempt.startTime)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block mb-0.5">Sisa Waktu</span>
                      <span className="font-bold text-slate-900 font-mono tabular-nums flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{remainingStr}</span>
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block mb-0.5">Soal Dikerjakan</span>
                      <span className="font-bold text-blue-900 font-mono tabular-nums">
                        {detailAttempt.status === 'IN_PROGRESS'
                          ? `Soal #${currentQNum} dari ${totalQ}`
                          : 'Sudah Selesai'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block mb-0.5">Sudah Dijawab</span>
                      <span className="font-bold text-slate-900 font-mono tabular-nums">
                        {answeredQ} / {totalQ} soal
                      </span>
                    </div>

                    <div className="col-span-2">
                      <span className="text-slate-500 block mb-0.5">Status Koneksi & Kondisi</span>
                      <span
                        className={`inline-flex items-center gap-1.5 font-bold ${
                          health === 'DISCONNECTED'
                            ? 'text-rose-700'
                            : health === 'WARNING'
                            ? 'text-amber-700'
                            : health === 'FINISHED'
                            ? 'text-slate-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {isDisconnected ? (
                          <WifiOff className="w-3.5 h-3.5" />
                        ) : (
                          <Wifi className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {detailAttempt.status !== 'IN_PROGRESS'
                            ? 'Ujian Selesai'
                            : isDisconnected
                            ? 'Koneksi Terputus (Offline)'
                            : `Terhubung (Online) · ${healthLabel}`}
                        </span>
                      </span>
                    </div>

                    <div className="col-span-2">
                      <span className="text-slate-500 block mb-0.5">Total Catatan Pelanggaran</span>
                      <span
                        className={`font-extrabold text-sm font-mono tabular-nums ${
                          violationTotal > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {violationTotal} pelanggaran
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Notice on fair interpretation */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <span>
                  Catatan aktivitas membantu pengawasan ujian di dalam browser siswa. Ujian tidak otomatis dibatalkan berdasarkan catatan pelanggaran tanpa pemeriksaan oleh pengawas.
                </span>
              </div>

              {/* Chronological Activity Timeline */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-bold text-slate-900">Riwayat Aktivitas & Kejadian</h4>
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {detailLogs.length} catatan
                  </span>
                </div>

                {loadingLogs ? (
                  <div className="space-y-2">
                    {[1, 2, 3].map(i => (
                      <div key={i} className="h-10 bg-slate-100 rounded-xl animate-pulse" />
                    ))}
                  </div>
                ) : detailLogs.length === 0 ? (
                  <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                    Belum ada catatan aktivitas rinci yang terekam untuk sesi ujian ini.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                    {detailLogs.map(log => {
                      const timeLabel = formatClockDot(log.occurredAt || log.createdAt);
                      const isConnectionEvent =
                        log.activityType === 'CONNECTION_LOST' || log.activityType === 'CONNECTION_RESTORED';

                      return (
                        <div
                          key={log.id}
                          className={`px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm ${
                            log.isViolation
                              ? 'bg-amber-50/50'
                              : isConnectionEvent
                              ? 'bg-rose-50/30'
                              : 'bg-white'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span className="font-mono tabular-nums font-bold text-slate-700 shrink-0">
                              {timeLabel}
                            </span>
                            <span className="text-slate-400 shrink-0">-</span>
                            <div className="min-w-0">
                              <span className={log.isViolation ? 'font-semibold text-slate-900' : 'text-slate-700'}>
                                {toSafeText(log.description, '-')}
                              </span>
                              {log.isViolation && log.violationCountAfter > 0 && (
                                <span className="ml-1.5 font-semibold text-amber-800">
                                  (pelanggaran {log.violationCountAfter})
                                </span>
                              )}
                            </div>
                          </div>

                          {log.questionNumber ? (
                            <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                              Soal #{log.questionNumber}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setDetailAttemptId(null)}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
