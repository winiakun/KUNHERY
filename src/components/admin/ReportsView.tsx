import React, { useState, useEffect, useMemo } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Attempt, Exam, SchoolClass } from '../../types';
import { evaluateKkm, parseValidKkm } from '../../lib/kkm';
import { adminFetch, extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';
import {
  BarChart3,
  Download,
  Printer,
  Search,
  Filter,
  Award,
  TrendingUp,
  Users,
  CheckCircle,
  FileSpreadsheet,
  ArrowUpDown
} from 'lucide-react';

type ReportSortOption =
  | 'DEFAULT'
  | 'NIS_ASC'
  | 'NIS_DESC'
  | 'NAME_ASC'
  | 'NAME_DESC'
  | 'GRADE_ASC'
  | 'GRADE_DESC';

function compareNisNatural(aRaw: unknown, bRaw: unknown, dir: 'ASC' | 'DESC'): number {
  const a = String(aRaw ?? '').trim();
  const b = String(bRaw ?? '').trim();
  const aEmpty = !a || a === '-';
  const bEmpty = !b || b === '-';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  const cmp = a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  const resolved = cmp !== 0 ? cmp : a.localeCompare(b, 'id');
  return dir === 'ASC' ? resolved : -resolved;
}

function compareNameAlpha(aRaw: unknown, bRaw: unknown, dir: 'ASC' | 'DESC'): number {
  const a = String(aRaw ?? '').trim();
  const b = String(bRaw ?? '').trim();
  const aEmpty = !a || a === '-';
  const bEmpty = !b || b === '-';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  const cmp = a.localeCompare(b, 'id', { sensitivity: 'base' });
  const resolved = cmp !== 0 ? cmp : a.localeCompare(b, 'id');
  return dir === 'ASC' ? resolved : -resolved;
}

function getNumericFinalGrade(att: Attempt): number | null {
  if (att.status !== 'GRADED') return null;
  if (typeof att.finalGrade !== 'number' || !Number.isFinite(att.finalGrade)) return null;
  return att.finalGrade;
}

interface ReportsViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ onShowToast }) => {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [schoolProfile, setSchoolProfile] = useState({
    schoolName: 'SEKOLAH DASAR NEGERI TANJUNGREJO 2',
    schoolNpsn: '20533816',
    schoolAddress: 'Jl. Mergan Lori No. 2, Tanjungrejo, Kec. Sukun, Kota Malang, Jawa Timur 65147',
    principalName: 'Drs. H. Bambang Sutrisno, M.Pd.',
    principalNip: '196805121992031004'
  });

  // Filter & Sorting
  const [selectedExamId, setSelectedExamId] = useState<string>('ALL');
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [sortOption, setSortOption] = useState<ReportSortOption>('DEFAULT');

  useEffect(() => {
    const unsubAttempts = onSnapshot(
      collection(db, 'attempts'),
      snap => {
        const list: Attempt[] = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() } as Attempt);
        });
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

    const unsubSettings = onSnapshot(doc(db, 'settings', 'general'), snap => {
      if (snap.exists()) {
        const d = snap.data();
        setSchoolProfile(prev => ({
          ...prev,
          schoolName: toSafeText(d.schoolName, '') || prev.schoolName,
          schoolNpsn: toSafeText(d.schoolNpsn, '') || prev.schoolNpsn,
          schoolAddress: toSafeText(d.schoolAddress, '') || prev.schoolAddress,
          principalName: toSafeText(d.principalName, '') || prev.principalName,
          principalNip: toSafeText(d.principalNip, '') || prev.principalNip
        }));
      }
    });

    return () => {
      unsubAttempts();
      unsubExams();
      unsubClasses();
      unsubSettings();
    };
  }, []);

  // Filter attempts
  const filteredAttempts = attempts.filter(att => {
    const matchSearch =
      toSafeText(att.studentName, '').toLowerCase().includes(search.toLowerCase()) ||
      toSafeText(att.studentNis, '').toLowerCase().includes(search.toLowerCase());
    const matchExam = selectedExamId === 'ALL' || att.examId === selectedExamId;
    const matchClass = selectedClassId === 'ALL' || att.classId === selectedClassId;

    return matchSearch && matchExam && matchClass;
  });

  // Sort filtered attempts (immediately updates table & Cetak Rekap)
  const sortedAttempts = useMemo(() => {
    if (sortOption === 'DEFAULT') return filteredAttempts;
    return [...filteredAttempts].sort((a, b) => {
      if (sortOption === 'NIS_ASC') return compareNisNatural(a.studentNis, b.studentNis, 'ASC');
      if (sortOption === 'NIS_DESC') return compareNisNatural(a.studentNis, b.studentNis, 'DESC');
      if (sortOption === 'NAME_ASC') return compareNameAlpha(a.studentName, b.studentName, 'ASC');
      if (sortOption === 'NAME_DESC') return compareNameAlpha(a.studentName, b.studentName, 'DESC');

      if (sortOption === 'GRADE_ASC' || sortOption === 'GRADE_DESC') {
        const aGrade = getNumericFinalGrade(a);
        const bGrade = getNumericFinalGrade(b);
        if (aGrade === null && bGrade === null) return 0;
        if (aGrade === null) return 1;
        if (bGrade === null) return -1;
        return sortOption === 'GRADE_ASC' ? aGrade - bGrade : bGrade - aGrade;
      }
      return 0;
    });
  }, [filteredAttempts, sortOption]);

  // Map examId -> Exam so KKM is always resolved per exam ID
  const examsMap = useMemo(() => {
    const map = new Map<string, Exam>();
    exams.forEach(ex => map.set(ex.id, ex));
    return map;
  }, [exams]);

  // Calculate statistics
  const gradedAttempts = filteredAttempts.filter(
    a => a.status === 'GRADED' && typeof a.finalGrade === 'number'
  );
  const grades = gradedAttempts.map(a => a.finalGrade);

  const totalParticipants = filteredAttempts.length;
  const avgScore = grades.length > 0 ? Math.round((grades.reduce((a, b) => a + b, 0) / grades.length) * 10) / 10 : 0;
  const maxScore = grades.length > 0 ? Math.max(...grades) : 0;
  const minScore = grades.length > 0 ? Math.min(...grades) : 0;

  // Per-exam KKM passing rate
  const currentExam = exams.find(e => e.id === selectedExamId);
  const currentExamKkm = parseValidKkm(currentExam?.kkm);
  const gradedWithValidKkm = gradedAttempts.filter(a => parseValidKkm(examsMap.get(a.examId)?.kkm) !== null);
  const passedCount = gradedWithValidKkm.filter(a => {
    const examKkm = examsMap.get(a.examId)?.kkm;
    return evaluateKkm(a.finalGrade, examKkm).isPassed === true;
  }).length;
  const passRate =
    gradedWithValidKkm.length > 0
      ? Math.round((passedCount / gradedWithValidKkm.length) * 100)
      : 0;

  const handleExportCsv = async () => {
    const url = `/api/admin/export-csv${selectedExamId !== 'ALL' ? `?examId=${selectedExamId}` : ''}`;
    try {
      const res = await adminFetch(url);
      if (!res.ok) {
        const parsed = await parseSafeJsonResponse<any>(res);
        onShowToast(
          parsed.errorMessage || extractErrorMessage(parsed.data?.error, 'Gagal mengekspor laporan CSV.'),
          'error'
        );
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Rekap_Nilai_CBT_${selectedExamId !== 'ALL' ? selectedExamId : 'Semua'}_${Date.now()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      onShowToast('Mengunduh rekap nilai format CSV aman...', 'info');
    } catch {
      onShowToast('Gagal menghubungi server saat mengunduh CSV.', 'error');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 print:hidden">
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 flex-1">
          {/* Exam Filter */}
          <select
            value={selectedExamId}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer max-w-xs truncate"
          >
            <option value="ALL">Semua Ujian ({exams.length})</option>
            {exams.map(ex => (
              <option key={ex.id} value={ex.id}>
                {toSafeText(ex.title, 'Ujian CBT')}
              </option>
            ))}
          </select>

          {/* Class Filter */}
          <select
            value={selectedClassId}
            onChange={e => setSelectedClassId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Kelas</option>
            {classes.map(c => (
              <option key={c.id} value={c.id}>
                {toSafeText(c.name, 'Kelas')}
              </option>
            ))}
          </select>

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari nama / NIS..."
              className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-4 focus:ring-blue-100"
            />
          </div>

          {/* Sort Dropdown */}
          <div className="relative flex items-center">
            <ArrowUpDown className="w-3.5 h-3.5 absolute left-3 text-slate-400 pointer-events-none" />
            <select
              aria-label="Urutkan data laporan"
              value={sortOption}
              onChange={e => setSortOption(e.target.value as ReportSortOption)}
              className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
            >
              <option value="DEFAULT">Urutan Asli</option>
              <optgroup label="NIS">
                <option value="NIS_ASC">NIS: Terkecil ke Terbesar</option>
                <option value="NIS_DESC">NIS: Terbesar ke Terkecil</option>
              </optgroup>
              <optgroup label="Nama Siswa">
                <option value="NAME_ASC">Nama Siswa: A sampai Z</option>
                <option value="NAME_DESC">Nama Siswa: Z sampai A</option>
              </optgroup>
              <optgroup label="Nilai Akhir">
                <option value="GRADE_ASC">Nilai Akhir: Terendah ke Tertinggi</option>
                <option value="GRADE_DESC">Nilai Akhir: Tertinggi ke Terendah</option>
              </optgroup>
            </select>
          </div>
        </div>

        {/* Export & Print Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer shadow-xs"
          >
            <Download className="w-4 h-4" />
            <span>Ekspor CSV (Aman Formula)</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs transition-colors flex items-center gap-2 cursor-pointer shadow-xs"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak Rekap</span>
          </button>
        </div>
      </div>

      {/* Analytics KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5 print:hidden">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
            TOTAL PESERTA
          </span>
          <div className="text-2xl font-black text-slate-900 font-mono">{totalParticipants}</div>
          <span className="text-[11px] text-slate-500">Siswa mengikuti</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
            RATA-RATA KELAS
          </span>
          <div className="text-2xl font-black text-blue-900 font-mono">{avgScore}</div>
          <span className="text-[11px] text-slate-500">Skala 0 - 100</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
            NILAI TERTINGGI
          </span>
          <div className="text-2xl font-black text-emerald-700 font-mono">{maxScore}</div>
          <span className="text-[11px] text-emerald-600 font-medium">Skor terbaik</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
            NILAI TERENDAH
          </span>
          <div className="text-2xl font-black text-rose-700 font-mono">{minScore}</div>
          <span className="text-[11px] text-rose-600 font-medium">Perlu bimbingan</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs col-span-2 sm:col-span-1">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
            KELULUSAN KKM{' '}
            {selectedExamId !== 'ALL' && currentExamKkm !== null ? `(≥ ${currentExamKkm})` : '(PER UJIAN)'}
          </span>
          <div className="text-2xl font-black text-blue-950 font-mono">{passRate}%</div>
          <span className="text-[11px] text-slate-500">
            {passedCount} dari {gradedWithValidKkm.length} lulus KKM
          </span>
        </div>
      </div>

      {/* Printable Sheet Container */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-8 space-y-5 print:rounded-none print:border-none print:shadow-none print:p-0 print:space-y-4">
        {/* Print Letterhead (KOP LAPORAN RESMI) */}
        <div>
          <div className="flex items-center gap-5 pb-4">
            <img
              src="/assets/aistudio/LOGO_SUSU_GEMOY.jpg_48e45721.jpeg?v=2"
              alt="Logo SDN Tanjungrejo 2"
              width={88}
              height={88}
              loading="eager"
              decoding="sync"
              className="w-20 h-20 sm:w-[88px] sm:h-[88px] print:w-20 print:h-20 object-contain shrink-0"
            />
            <div className="flex-1 text-left">
              <p className="text-sm sm:text-base font-bold uppercase tracking-wide text-slate-800 leading-snug">
                Pemerintah Kota Malang
              </p>
              <p className="text-sm sm:text-base font-bold uppercase tracking-wide text-slate-800 leading-snug">
                Dinas Pendidikan Dan Kebudayaan
              </p>
              <h1 className="text-xl sm:text-2xl font-black uppercase tracking-wide text-slate-950 leading-tight mt-0.5">
                SDN Tanjungrejo 2
              </h1>
            </div>
          </div>
          {/* Garis pembatas resmi di bawah kop laporan */}
          <div className="border-b-[3px] border-slate-900" />
          <div className="mt-[2px] border-b border-slate-900" />

          <div className="pt-3 text-center">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900">
              LAPORAN REKAPITULASI NILAI UJIAN BERBASIS KOMPUTER (CBT)
            </h2>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {selectedExamId !== 'ALL' && currentExam ? `Ujian: ${toSafeText(currentExam.title, '-')}` : 'Semua Ujian'}
              {' • '}
              {selectedClassId !== 'ALL'
                ? `Kelas: ${toSafeText(classes.find(c => c.id === selectedClassId)?.name, '-')}`
                : 'Semua Kelas'}
              {search.trim() ? ` • Filter Pencarian: "${search.trim()}"` : ''}
            </p>
          </div>
        </div>

        {/* Table of Results */}
        <div className="overflow-x-auto print:overflow-visible">
          <table className="print-rekap-table w-full text-left border-collapse text-xs print:text-[11px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase tracking-wider text-[10px] print:bg-slate-200 print:text-slate-950 print:text-[10px]">
                <th className="py-2.5 px-3 print:py-2 print:px-2 print:border print:border-slate-700 text-center w-10">
                  No
                </th>
                <th className="py-2.5 px-3 print:py-2 print:px-2.5 print:border print:border-slate-700 whitespace-nowrap">
                  NIS
                </th>
                <th className="py-2.5 px-3 print:py-2 print:px-2.5 print:border print:border-slate-700">
                  Nama Siswa
                </th>
                <th className="py-2.5 px-3 print:py-2 print:px-2.5 print:border print:border-slate-700 whitespace-nowrap">
                  Kelas
                </th>
                <th className="py-2.5 px-3 print:py-2 print:px-2.5 print:border print:border-slate-700">
                  Mata Pelajaran
                </th>
                <th className="py-2.5 px-3 text-center print:py-2 print:px-2.5 print:border print:border-slate-700 whitespace-nowrap">
                  Terjawab
                </th>
                <th className="py-2.5 px-3 text-center print:hidden">Skor PG</th>
                <th className="py-2.5 px-3 text-center print:hidden">Skor Uraian</th>
                <th className="py-2.5 px-3 text-center print:hidden">Total Skor</th>
                <th className="py-2.5 px-3 text-center print:py-2 print:px-2.5 print:border print:border-slate-700 whitespace-nowrap">
                  Nilai Akhir
                </th>
                <th className="py-2.5 px-3 text-center print:hidden">Nilai KKM</th>
                <th className="py-2.5 px-3 text-center print:py-2 print:px-2.5 print:border print:border-slate-700 whitespace-nowrap">
                  Status KKM
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 print:divide-y-0">
              {sortedAttempts.length === 0 ? (
                <>
                  <tr className="print:hidden">
                    <td colSpan={12} className="py-8 text-center text-slate-400">
                      Belum ada data nilai pada filter ini.
                    </td>
                  </tr>
                  <tr className="hidden print:table-row">
                    <td colSpan={8} className="py-6 text-center text-slate-500 border border-slate-500">
                      Belum ada data nilai pada filter ini.
                    </td>
                  </tr>
                </>
              ) : (
                sortedAttempts.map((att, idx) => {
                  const grade = att.finalGrade ?? 0;
                  const linkedExam = examsMap.get(att.examId);
                  const examKkm = parseValidKkm(linkedExam?.kkm);
                  const kkmEval = evaluateKkm(
                    att.status === 'GRADED' ? grade : null,
                    examKkm
                  );
                  const earnedTotal = att.totalScore ?? ((att.objectiveScore ?? 0) + (att.manualScore ?? 0));
                  const maxWeight = att.totalMaxWeight || 100;
                  const answeredCount = att.answeredCount ?? 0;
                  const totalQuestions = att.totalQuestions || att.questionCount || 0;
                  return (
                    <tr key={att.id} className="hover:bg-slate-50 print:hover:bg-transparent">
                      <td className="py-2 px-3 font-mono text-slate-500 text-center print:py-1.5 print:px-2 print:border print:border-slate-400 print:text-slate-900">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-900 print:py-1.5 print:px-2.5 print:border print:border-slate-400 whitespace-nowrap">
                        {toSafeText(att.studentNis, '-')}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-800 print:py-1.5 print:px-2.5 print:border print:border-slate-400 print:text-slate-950">
                        {toSafeText(att.studentName, 'Siswa')}
                      </td>
                      <td className="py-2 px-3 print:py-1.5 print:px-2.5 print:border print:border-slate-400 print:text-slate-900 whitespace-nowrap">
                        {toSafeText(att.className, '-')}
                      </td>
                      <td className="py-2 px-3 print:py-1.5 print:px-2.5 print:border print:border-slate-400 print:text-slate-900">
                        {toSafeText(linkedExam?.subjectName || att.subjectName, '-')}
                      </td>
                      <td className="py-2 px-3 text-center font-mono print:py-1.5 print:px-2.5 print:border print:border-slate-400 print:text-slate-900 whitespace-nowrap">
                        {answeredCount}/{totalQuestions}
                      </td>
                      <td className="py-2 px-3 text-center font-mono print:hidden">{toSafeText(att.objectiveScore ?? 0, '0')}</td>
                      <td className="py-2 px-3 text-center font-mono print:hidden">{toSafeText(att.manualScore ?? 0, '0')}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-blue-950 print:hidden">
                        {att.status === 'GRADED' ? (
                          <span>
                            {earnedTotal}
                            <span className="text-[10px] text-slate-400 font-normal"> / {maxWeight}</span>
                          </span>
                        ) : '-'}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-black text-slate-950 text-sm print:text-xs print:py-1.5 print:px-2.5 print:border print:border-slate-400">
                        {att.status === 'GRADED' ? toSafeText(grade, '0') : '-'}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold print:hidden">
                        {examKkm !== null ? (
                          <span className="text-slate-700">{examKkm}</span>
                        ) : (
                          <span className="text-amber-700 text-[10px] font-sans">Belum Diatur</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center print:py-1.5 print:px-2.5 print:border print:border-slate-400 whitespace-nowrap">
                        {att.status !== 'GRADED' ? (
                          <span className="text-slate-400 text-[10px] italic print:text-slate-700">Koreksi</span>
                        ) : !kkmEval.hasKkm ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold text-amber-800 bg-amber-50 whitespace-nowrap print:bg-transparent print:p-0">
                            KKM Belum Diatur
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold whitespace-nowrap print:px-1.5 print:py-0.5 ${
                              kkmEval.isPassed
                                ? 'text-emerald-800 bg-emerald-100 print:border print:border-emerald-300'
                                : 'text-rose-800 bg-rose-100 print:border print:border-rose-300'
                            }`}
                          >
                            {kkmEval.statusLabel}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Signature Section for Print */}
        <div className="print-avoid-break pt-8 border-t border-slate-200 print:border-t-0 print:pt-6 grid grid-cols-2 gap-8 text-xs text-slate-700">
          <div className="space-y-16">
            <p>
              Mengetahui,<br />
              <strong>Kepala {toSafeText(schoolProfile.schoolName, 'SDN Tanjungrejo 2')}</strong>
            </p>
            <div>
              <p className="font-bold underline text-slate-900">{toSafeText(schoolProfile.principalName, '-')}</p>
              <p className="text-slate-500 text-[11px]">NIP. {toSafeText(schoolProfile.principalNip, '-')}</p>
            </div>
          </div>

          <div className="space-y-16 text-right">
            <p>
              Kota Malang, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}<br />
              <strong>Guru Pengawas CBT</strong>
            </p>
            <div>
              <p className="font-bold underline text-slate-900">Administrator CBT Sekolah</p>
              <p className="text-slate-500 text-[11px]">NIP. -</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
