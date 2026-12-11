import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  BookOpen,
  Clock,
  FileText,
  CheckCircle2,
  Lock,
  LogOut,
  ChevronRight,
  AlertTriangle,
  GraduationCap,
  RefreshCw,
  PlayCircle,
  Award,
  Check,
  Printer,
  WifiOff
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { downloadVerifiedExamResultPdf } from '../../lib/resultPdf';
import { evaluateKkm, parseValidKkm } from '../../lib/kkm';
import { extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';

interface AttemptResultSummary {
  attemptId?: string;
  status?: string;
  submittedAt?: string | null;
  essayGraded?: boolean;
  hasEssay?: boolean;
  publishResults?: boolean;
  totalScore?: number | null;
  totalMaxWeight?: number | null;
  finalGrade?: number | null;
  expiredReason?: string | null;
  updatedAt?: string;
  startTime?: string;
}

interface InProgressAttemptSummary {
  attemptId: string;
  startTime?: string | null;
  deadlineTime?: string | null;
  serverTime?: string | null;
  answeredCount: number;
  totalQuestions: number;
  currentQuestionNumber: number;
  connectionStatus?: string;
  lastActivityAt?: string | null;
  lastHeartbeatAt?: string | null;
}

interface RawExamItem {
  id: string;
  title: string;
  code?: string;
  subjectId?: string;
  subjectName?: string;
  description?: string;
  durationMinutes: number;
  questionCount?: number;
  selectedQuestionIds?: string[];
  questionIds?: string[];
  kkm?: number | null;
  totalWeight?: number;
  status: string;
  allowedClassIds?: string[];
  maxAttempts?: number;
  publishResults?: boolean;
  createdAt?: string;
  updatedAt?: string;
  hasInProgressAttempt?: boolean;
  inProgressAttempt?: InProgressAttemptSummary | null;
  completedAttempts?: number;
  latestResult?: AttemptResultSummary | null;
}

interface ExamAttemptTracker {
  inProgress: boolean;
  inProgressAttempt: InProgressAttemptSummary | null;
  completedCount: number;
  latestCompleted: AttemptResultSummary | null;
}

function formatRemainingCountdown(deadlineIso: string | null | undefined, serverNowMs: number): string {
  if (!deadlineIso) return '-';
  const deadlineMs = new Date(deadlineIso).getTime();
  if (isNaN(deadlineMs)) return '-';
  const diffSec = Math.max(0, Math.floor((deadlineMs - serverNowMs) / 1000));
  if (diffSec <= 0) return '00:00';
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const StudentExamSelectionView: React.FC = () => {
  const { studentSession, selectStudentExam, logoutStudent } = useAuth();
  const student = studentSession?.student;

  const [exams, setExams] = useState<RawExamItem[]>([]);
  const [subjectsMap, setSubjectsMap] = useState<Record<string, string>>({});
  const [firestoreAttemptsByExam, setFirestoreAttemptsByExam] = useState<
    Record<string, ExamAttemptTracker>
  >({});
  const [apiAttemptsByExam, setApiAttemptsByExam] = useState<
    Record<string, ExamAttemptTracker>
  >({});
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isLoadingExams, setIsLoadingExams] = useState(true);
  const [selectingExamId, setSelectingExamId] = useState<string | null>(null);
  const [printingExamId, setPrintingExamId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  const autoFinalizedIdsRef = useRef<Set<string>>(new Set());
  const autoFinalizeCooldownRef = useRef<Map<string, number>>(new Map());

  const loadApiExamsAndAttempts = useCallback(async () => {
    if (!student?.id) return;
    try {
      const res = await fetch(`/api/student/exams?studentId=${encodeURIComponent(student.id)}`, {
        headers: { Accept: 'application/json' }
      });
      const parsed = await parseSafeJsonResponse<any>(res);
      const data = parsed.data;
      if (parsed.ok && data) {
        if (data?.serverTime) {
          const sTime = new Date(data.serverTime).getTime();
          if (!isNaN(sTime)) {
            setServerClockOffsetMs(sTime - Date.now());
          }
        }
        if (data?.success && Array.isArray(data.exams)) {
          setExams(prev => (prev.length === 0 ? data.exams : prev));
          const nextAttMap: Record<string, ExamAttemptTracker> = {};
          data.exams.forEach((ex: RawExamItem) => {
            if (
              ex.hasInProgressAttempt ||
              ex.inProgressAttempt ||
              (ex.completedAttempts && ex.completedAttempts > 0) ||
              ex.latestResult
            ) {
              nextAttMap[ex.id] = {
                inProgress: !!(ex.hasInProgressAttempt || ex.inProgressAttempt),
                inProgressAttempt: ex.inProgressAttempt || null,
                completedCount: ex.completedAttempts || (ex.latestResult ? 1 : 0),
                latestCompleted: ex.latestResult || null
              };
            }
          });
          setApiAttemptsByExam(nextAttMap);
        }
      }
    } catch {
      // Ignore if running in static build without API server
    } finally {
      setIsLoadingExams(false);
    }
  }, [student?.id]);

  // 1-second timer tick for live countdown on active/disconnected exams
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // 1. Live sync exams, subjects, and current student attempts from Firestore + resilient API sync
  useEffect(() => {
    if (!student?.id) return;

    let gotFirestoreExams = false;
    let isMounted = true;

    const runApiSync = async () => {
      try {
        const res = await fetch(`/api/student/exams?studentId=${encodeURIComponent(student.id)}`, {
          headers: { Accept: 'application/json' }
        });
        const parsed = await parseSafeJsonResponse<any>(res);
        const data = parsed.data;
        if (parsed.ok && data) {
          if (!isMounted) return;
          if (data?.serverTime) {
            const sTime = new Date(data.serverTime).getTime();
            if (!isNaN(sTime)) {
              setServerClockOffsetMs(sTime - Date.now());
            }
          }
          if (data?.success && Array.isArray(data.exams)) {
            if (!gotFirestoreExams) {
              setExams(data.exams);
            }
            const nextAttMap: Record<string, ExamAttemptTracker> = {};
            data.exams.forEach((ex: RawExamItem) => {
              if (
                ex.hasInProgressAttempt ||
                ex.inProgressAttempt ||
                (ex.completedAttempts && ex.completedAttempts > 0) ||
                ex.latestResult
              ) {
                nextAttMap[ex.id] = {
                  inProgress: !!(ex.hasInProgressAttempt || ex.inProgressAttempt),
                  inProgressAttempt: ex.inProgressAttempt || null,
                  completedCount: ex.completedAttempts || (ex.latestResult ? 1 : 0),
                  latestCompleted: ex.latestResult || null
                };
              }
            });
            setApiAttemptsByExam(nextAttMap);
          }
        }
      } catch {
        // Ignore if running in static build without API server
      } finally {
        if (isMounted) setIsLoadingExams(false);
      }
    };

    // Run API sync immediately so local attempts-store / server state stays synchronized too
    runApiSync();

    const unsubExams = onSnapshot(
      collection(db, 'exams'),
      snap => {
        gotFirestoreExams = true;
        const list: RawExamItem[] = [];
        snap.forEach(d => {
          const data = d.data() as any;
          list.push({
            id: d.id,
            title: toSafeText(data.title || data.judul, 'Ujian CBT'),
            code: toSafeText(data.code || data.kode, ''),
            subjectId: toSafeText(data.subjectId, ''),
            subjectName: toSafeText(data.subjectName || data.mataPelajaran, 'Mata Pelajaran'),
            description: toSafeText(data.description || data.petunjuk, ''),
            durationMinutes: Number(data.durationMinutes) || 60,
            questionCount: Number(data.questionCount) || 0,
            selectedQuestionIds: data.selectedQuestionIds || data.questionIds || [],
            questionIds: data.questionIds || [],
            kkm: parseValidKkm(data.kkm),
            totalWeight: typeof data.totalWeight === 'number' ? data.totalWeight : undefined,
            status: toSafeText(data.status, 'DRAFT'),
            allowedClassIds: Array.isArray(data.allowedClassIds) ? data.allowedClassIds : [],
            maxAttempts: Number(data.maxAttempts) || 1,
            publishResults: data.publishResults !== false,
            createdAt: toSafeText(data.createdAt, ''),
            updatedAt: toSafeText(data.updatedAt, '')
          });
        });
        setExams(list);
        setIsLoadingExams(false);
      },
      err => {
        console.warn('Firestore exams listener notice:', err);
        runApiSync();
      }
    );

    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        const map: Record<string, string> = {};
        snap.forEach(d => {
          const s = d.data() as any;
          const safeName = toSafeText(s?.name, '').trim();
          if (safeName) map[d.id] = safeName;
        });
        setSubjectsMap(map);
      },
      err => {
        console.warn('Firestore subjects listener notice:', err);
      }
    );

    const unsubAttempts = onSnapshot(
      query(collection(db, 'attempts'), where('studentId', '==', student.id)),
      snap => {
        const map: Record<string, ExamAttemptTracker> = {};
        snap.forEach(d => {
          const att = d.data() as any;
          // Strict ownership verification: ignore any record not owned by active student
          if (att.studentId !== student.id) return;
          const exId = att.examId;
          if (!exId) return;
          if (!map[exId]) {
            map[exId] = {
              inProgress: false,
              inProgressAttempt: null,
              completedCount: 0,
              latestCompleted: null
            };
          }
          if (att.status === 'IN_PROGRESS') {
            map[exId].inProgress = true;
            const hasAnswersMap = att.answers && typeof att.answers === 'object';
            const answeredCount = hasAnswersMap
              ? Object.values(att.answers).filter(
                  (a: any) => a && typeof a.answer === 'string' && a.answer.trim().length > 0
                ).length
              : typeof att.answeredCount === 'number'
                ? att.answeredCount
                : 0;
            const prevInProg = map[exId].inProgressAttempt;
            const prevTs = prevInProg
              ? new Date(prevInProg.lastActivityAt || prevInProg.lastHeartbeatAt || prevInProg.startTime || 0).getTime()
              : -1;
            const currTs = new Date(att.updatedAt || att.lastActivityAt || att.startTime || 0).getTime();
            if (!prevInProg || currTs >= prevTs) {
              map[exId].inProgressAttempt = {
                attemptId: d.id,
                startTime: att.startTime || null,
                deadlineTime: att.deadlineTime || null,
                answeredCount,
                totalQuestions: att.totalQuestions || att.questionCount || 0,
                currentQuestionNumber: att.currentQuestionNumber || 1,
                connectionStatus: att.connectionStatus || 'ONLINE',
                lastActivityAt: att.lastActivityAt || att.updatedAt || null,
                lastHeartbeatAt: att.lastHeartbeatAt || att.updatedAt || null
              };
            }
          } else if (
            att.status === 'SUBMITTED' ||
            att.status === 'GRADED' ||
            att.status === 'COMPLETED'
          ) {
            map[exId].completedCount += 1;
            const prev = map[exId].latestCompleted;
            const attTime = new Date(att.submittedAt || att.updatedAt || att.startTime || 0).getTime();
            const prevTime = prev
              ? new Date(prev.submittedAt || prev.updatedAt || prev.startTime || 0).getTime()
              : -1;
            if (!prev || attTime >= prevTime) {
              map[exId].latestCompleted = {
                attemptId: d.id,
                status: att.status,
                submittedAt: att.submittedAt || null,
                essayGraded: att.essayGraded !== false,
                hasEssay: !!att.hasEssay,
                publishResults: att.publishResults,
                expiredReason: att.expiredReason || null,
                totalScore:
                  typeof att.totalScore === 'number'
                    ? att.totalScore
                    : typeof att.objectiveScore === 'number'
                      ? att.objectiveScore
                      : null,
                totalMaxWeight: typeof att.totalMaxWeight === 'number' ? att.totalMaxWeight : null,
                finalGrade: typeof att.finalGrade === 'number' ? att.finalGrade : null,
                updatedAt: att.updatedAt || '',
                startTime: att.startTime || ''
              };
            }
          }
        });
        setFirestoreAttemptsByExam(map);
      },
      err => {
        console.warn('Firestore attempts listener notice:', err);
      }
    );

    return () => {
      isMounted = false;
      unsubExams();
      unsubSubjects();
      unsubAttempts();
    };
  }, [student?.id]);

  // Merge Firestore live attempts with API fallback attempts per examId
  const attemptsByExam = useMemo(() => {
    const merged: Record<string, ExamAttemptTracker> = { ...apiAttemptsByExam };
    Object.entries(firestoreAttemptsByExam).forEach(([examId, fsInfo]) => {
      const apiInfo = apiAttemptsByExam[examId];
      if (!apiInfo) {
        merged[examId] = fsInfo;
        return;
      }
      const fsTime = fsInfo.latestCompleted
        ? new Date(
            fsInfo.latestCompleted.submittedAt ||
              fsInfo.latestCompleted.updatedAt ||
              fsInfo.latestCompleted.startTime ||
              0
          ).getTime()
        : -1;
      const apiTime = apiInfo.latestCompleted
        ? new Date(
            apiInfo.latestCompleted.submittedAt ||
              apiInfo.latestCompleted.updatedAt ||
              apiInfo.latestCompleted.startTime ||
              0
          ).getTime()
        : -1;

      const fsInProgTime = fsInfo.inProgressAttempt?.lastActivityAt
        ? new Date(fsInfo.inProgressAttempt.lastActivityAt).getTime()
        : 0;
      const apiInProgTime = apiInfo.inProgressAttempt?.lastActivityAt
        ? new Date(apiInfo.inProgressAttempt.lastActivityAt).getTime()
        : 0;

      const chosenInProg =
        apiInfo.inProgressAttempt && apiInProgTime > fsInProgTime
          ? { ...fsInfo.inProgressAttempt, ...apiInfo.inProgressAttempt }
          : fsInfo.inProgressAttempt || apiInfo.inProgressAttempt;

      // If API already finalized an expired attempt that Firestore snapshot hasn't caught up on, trust completed
      const isFinishedInApi = !apiInfo.inProgress && apiInfo.completedCount > fsInfo.completedCount;

      merged[examId] = {
        inProgress: isFinishedInApi ? false : (fsInfo.inProgress || apiInfo.inProgress),
        inProgressAttempt: isFinishedInApi ? null : chosenInProg,
        completedCount: Math.max(fsInfo.completedCount, apiInfo.completedCount),
        latestCompleted: fsTime >= apiTime ? fsInfo.latestCompleted || apiInfo.latestCompleted : apiInfo.latestCompleted
      };
    });
    return merged;
  }, [firestoreAttemptsByExam, apiAttemptsByExam]);

  // 2. Guard against URL parameter tampering (e.g., ?examId=inactive-exam)
  useEffect(() => {
    if (!student?.id) return;
    const params = new URLSearchParams(window.location.search);
    const requestedExamId = params.get('examId');
    if (!requestedExamId) return;

    let cancelled = false;
    const validateUrlExam = async () => {
      setSelectingExamId(requestedExamId);
      const res = await selectStudentExam(requestedExamId);
      if (cancelled) return;
      if (!res.success) {
        setErrorMessage(
          extractErrorMessage(
            res.error,
            'Akses langsung ke ujian tersebut ditolak karena ujian belum aktif atau tidak tersedia untuk kelas Anda.'
          )
        );
        // Clean invalid query parameter so it doesn't loop
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, '', cleanUrl);
      }
      setSelectingExamId(null);
    };

    validateUrlExam();
    return () => {
      cancelled = true;
    };
  }, [student?.id]);

  const serverNowMs = nowMs + serverClockOffsetMs;

  // Auto-finalize any IN_PROGRESS attempt whose server deadline has expired while offline/logged out
  useEffect(() => {
    if (!student?.id) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    Object.values(attemptsByExam).forEach(tracker => {
      const inProg = tracker.inProgressAttempt;
      if (!tracker.inProgress || !inProg?.attemptId || !inProg?.deadlineTime) return;
      const deadlineMs = new Date(inProg.deadlineTime).getTime();
      if (isNaN(deadlineMs) || serverNowMs < deadlineMs) return;
      if (autoFinalizedIdsRef.current.has(inProg.attemptId)) return;
      const retryAt = autoFinalizeCooldownRef.current.get(inProg.attemptId) || 0;
      if (Date.now() < retryAt) return;
      autoFinalizedIdsRef.current.add(inProg.attemptId);

      fetch('/api/student/submit-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          attemptId: inProg.attemptId,
          studentId: student.id,
          isAutoExpire: true
        })
      })
        .then(res => {
          if (!res.ok) throw new Error('Auto-finalize failed');
          return loadApiExamsAndAttempts();
        })
        .catch(() => {
          // Back off 15 seconds before retrying if offline or server temporarily unreachable
          autoFinalizedIdsRef.current.delete(inProg.attemptId);
          autoFinalizeCooldownRef.current.set(inProg.attemptId, Date.now() + 15000);
        });
    });
  }, [attemptsByExam, serverNowMs, student?.id, loadApiExamsAndAttempts]);

  // 3. Build sorted, enriched exam cards (Active exams first, then newest)
  const sortedExams = useMemo(() => {
    return [...exams]
      .map(ex => {
        const isActive = ex.status === 'ONGOING' || ex.status === 'Aktif';
        const resolvedSubjectName =
          (ex.subjectId && subjectsMap[ex.subjectId]) || ex.subjectName || 'Mata Pelajaran';
        const qIds = ex.selectedQuestionIds?.length
          ? ex.selectedQuestionIds
          : ex.questionIds || [];
        const totalQuestions = qIds.length > 0 ? qIds.length : Number(ex.questionCount) || 0;
        const allowedClassIds = ex.allowedClassIds || [];
        const isClassAllowed =
          allowedClassIds.length === 0 || (!!student?.classId && allowedClassIds.includes(student.classId));
        const attInfo: ExamAttemptTracker = attemptsByExam[ex.id] || {
          inProgress: !!(ex.hasInProgressAttempt || ex.inProgressAttempt),
          inProgressAttempt: ex.inProgressAttempt || null,
          completedCount: ex.completedAttempts || 0,
          latestCompleted: ex.latestResult || null
        };
        const maxAttempts = Number(ex.maxAttempts) || 1;
        const hasCompleted = attInfo.completedCount > 0;
        const isCompletedAll = !attInfo.inProgress && attInfo.completedCount >= maxAttempts;
        const kkm = parseValidKkm(ex.kkm);

        // Evaluate 4 official student statuses strictly from student's own DB attempts:
        // 'SEDANG_DIKERJAKAN' | 'SUDAH_DIKERJAKAN' | 'BELUM_DIKERJAKAN' | 'BELUM_AKTIF'
        let progressState: 'SEDANG_DIKERJAKAN' | 'SUDAH_DIKERJAKAN' | 'BELUM_DIKERJAKAN' | 'BELUM_AKTIF';
        if (isActive && attInfo.inProgress) {
          progressState = 'SEDANG_DIKERJAKAN';
        } else if (hasCompleted) {
          progressState = 'SUDAH_DIKERJAKAN';
        } else if (isActive) {
          progressState = 'BELUM_DIKERJAKAN';
        } else {
          progressState = 'BELUM_AKTIF';
        }

        const inProgMeta = attInfo.inProgressAttempt;
        const lastHbMs = inProgMeta?.lastHeartbeatAt
          ? new Date(inProgMeta.lastHeartbeatAt).getTime()
          : inProgMeta?.lastActivityAt
            ? new Date(inProgMeta.lastActivityAt).getTime()
            : 0;
        const isDisconnectedSession =
          progressState === 'SEDANG_DIKERJAKAN' &&
          (inProgMeta?.connectionStatus === 'OFFLINE' || (lastHbMs > 0 && nowMs - lastHbMs > 30000));

        // Authoritative score calculation matching StudentResultView.tsx (only when SUDAH_DIKERJAKAN)
        const latest = attInfo.latestCompleted;
        const isTimeExpiredClose = latest?.expiredReason === 'WAKTU_HABIS';
        const isPendingEssay =
          !!latest &&
          (latest.essayGraded === false || (!!latest.hasEssay && latest.status === 'SUBMITTED'));
        const isPublished =
          ex.publishResults !== false && (latest ? latest.publishResults !== false : true);
        const canShowScore = progressState === 'SUDAH_DIKERJAKAN' && !!latest && isPublished && !isPendingEssay;

        let displayFinalGrade: number | null = null;
        let displayTotalScore: number | null = null;
        let displayMaxWeight: number | null = null;
        let isPassed: boolean | null = null;
        let kkmStatusLabel = '';

        if (canShowScore && latest) {
          const rawScore = typeof latest.totalScore === 'number' ? latest.totalScore : 0;
          const maxWeight =
            typeof latest.totalMaxWeight === 'number' && latest.totalMaxWeight > 0
              ? latest.totalMaxWeight
              : typeof ex.totalWeight === 'number' && ex.totalWeight > 0
                ? ex.totalWeight
                : 100;
          const computedGrade =
            typeof latest.finalGrade === 'number'
              ? latest.finalGrade
              : maxWeight > 0
                ? Math.round((rawScore / maxWeight) * 100 * 10) / 10
                : 0;

          displayFinalGrade = computedGrade;
          displayTotalScore = rawScore;
          displayMaxWeight = maxWeight;
          const evalRes = evaluateKkm(computedGrade, kkm);
          isPassed = evalRes.isPassed;
          kkmStatusLabel = evalRes.statusLabel;
        }

        return {
          ...ex,
          resolvedSubjectName,
          totalQuestions,
          isActive,
          isClassAllowed,
          hasInProgress: attInfo.inProgress,
          inProgressAttempt: inProgMeta,
          isDisconnectedSession,
          hasCompleted,
          isCompletedAll,
          isTimeExpiredClose,
          kkm,
          hasValidKkm: kkm !== null,
          progressState,
          isPendingEssay,
          isPublished,
          canShowScore,
          latestAttemptId: latest?.attemptId || null,
          displayFinalGrade,
          displayTotalScore,
          displayMaxWeight,
          isPassed,
          kkmStatusLabel
        };
      })
      .sort((a, b) => {
        if (a.progressState === 'SEDANG_DIKERJAKAN' && b.progressState !== 'SEDANG_DIKERJAKAN') return -1;
        if (b.progressState === 'SEDANG_DIKERJAKAN' && a.progressState !== 'SEDANG_DIKERJAKAN') return 1;
        if (a.isActive && !b.isActive) return -1;
        if (!a.isActive && b.isActive) return 1;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
  }, [exams, subjectsMap, attemptsByExam, student?.classId, nowMs]);

  const activeUnfinishedExams = useMemo(
    () => sortedExams.filter(ex => ex.progressState === 'SEDANG_DIKERJAKAN' && ex.isClassAllowed),
    [sortedExams]
  );

  const activeCount = useMemo(
    () => sortedExams.filter(ex => ex.isActive && ex.isClassAllowed && !ex.isCompletedAll).length,
    [sortedExams]
  );

  const handleSelectExam = async (examItem: (typeof sortedExams)[number]) => {
    if (!examItem.isActive) return;

    if (!examItem.isClassAllowed) {
      setErrorMessage(`Ujian "${examItem.title}" khusus untuk kelas lain dan tidak tersedia untuk kelas ${student?.className || 'Anda'}.`);
      return;
    }

    if (examItem.isCompletedAll) {
      setErrorMessage(`Kamu sudah menyelesaikan ujian "${examItem.title}". Batas pengerjaan telah terpenuhi.`);
      return;
    }

    setErrorMessage(null);
    setSelectingExamId(examItem.id);
    const res = await selectStudentExam(examItem.id);
    if (!res.success) {
      setErrorMessage(extractErrorMessage(res.error, 'Gagal memilih mata pelajaran ujian.'));
    }
    setSelectingExamId(null);
  };

  const handlePrintExamResult = async (examItem: (typeof sortedExams)[number]) => {
    if (!student?.id) return;
    if (
      examItem.progressState !== 'SUDAH_DIKERJAKAN' ||
      !examItem.canShowScore ||
      examItem.displayFinalGrade === null
    ) {
      return;
    }
    if (printingExamId) return;

    setErrorMessage(null);
    setPdfNotice(null);
    setPrintingExamId(examItem.id);

    try {
      const savedFilename = await downloadVerifiedExamResultPdf({
        studentId: student.id,
        attemptId: examItem.latestAttemptId,
        examId: examItem.id,
        fallbackNames: {
          studentName: student.name,
          studentNis: student.nis,
          className: student.className,
          subjectName: examItem.resolvedSubjectName,
          examTitle: examItem.title
        }
      });
      setPdfNotice(`Hasil nilai "${toSafeText(examItem.resolvedSubjectName, 'Mata Pelajaran')}" berhasil diunduh: ${savedFilename}`);
    } catch (err: any) {
      setErrorMessage(extractErrorMessage(err, 'Gagal mencetak hasil nilai PDF.'));
    } finally {
      setPrintingExamId(null);
    }
  };

  if (!student) return null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top School & Student Identity Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          {/* School Brand */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-900 text-white flex items-center justify-center shrink-0 shadow-xs">
              <GraduationCap className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-slate-900 truncate tracking-tight">
                CBT SDN TANJUNGREJO 2
              </div>
              <div className="text-xs text-slate-500 truncate">
                Sistem Ujian Berbasis Komputer
              </div>
            </div>
          </div>

          {/* Logged-in Student Info & Logout */}
          <div className="flex items-center gap-3 sm:gap-4 ml-auto">
            <div className="text-right">
              <div className="text-sm font-bold text-slate-900 leading-tight">
                {toSafeText(student.name, 'Siswa')}
              </div>
              <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                NIS: <span className="font-semibold text-slate-800">{toSafeText(student.nis, '-')}</span> •{' '}
                <span className="font-semibold text-blue-900">{toSafeText(student.className, '-')}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowLogoutModal(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-700 hover:text-rose-700 text-xs font-bold transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        {/* Page Heading + Student Summary Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Pilih Mata Pelajaran Ujian
            </h1>
            <p className="text-sm sm:text-base text-slate-600 mt-1.5">
              Silakan pilih mata pelajaran yang akan kamu kerjakan.
            </p>
          </div>

          {/* Student Quick Identity Strip */}
          <div className="grid grid-cols-3 gap-4 sm:gap-6 bg-slate-50 border border-slate-200/80 rounded-xl px-4 py-3 text-xs shrink-0">
            <div>
              <span className="text-slate-500 font-medium block">Nama Siswa</span>
              <span className="font-bold text-slate-900 text-sm block mt-0.5 truncate max-w-[140px]">
                {toSafeText(student.name, 'Siswa')}
              </span>
            </div>
            <div>
              <span className="text-slate-500 font-medium block">NIS</span>
              <span className="font-bold text-slate-900 text-sm font-mono tabular-nums block mt-0.5">
                {toSafeText(student.nis, '-')}
              </span>
            </div>
            <div>
              <span className="text-slate-500 font-medium block">Kelas</span>
              <span className="font-bold text-blue-900 text-sm block mt-0.5">
                {toSafeText(student.className, '-')}
              </span>
            </div>
          </div>
        </div>

        {/* Error & PDF Download Alert Banners */}
        {errorMessage && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1 leading-relaxed">{extractErrorMessage(errorMessage, 'Terjadi kesalahan.')}</div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-rose-500 hover:text-rose-800 text-xs font-bold px-2 py-1 rounded-lg cursor-pointer"
            >
              Tutup
            </button>
          </div>
        )}

        {pdfNotice && (
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="flex-1 leading-relaxed">{toSafeText(pdfNotice, '')}</div>
            <button
              type="button"
              onClick={() => setPdfNotice(null)}
              className="text-emerald-600 hover:text-emerald-900 text-xs font-bold px-2 py-1 rounded-lg cursor-pointer"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Prominent Unfinished Exam Resume Banner */}
        {activeUnfinishedExams.length > 0 && (
          <div className="space-y-3">
            {activeUnfinishedExams.map(unfinished => {
              const meta = unfinished.inProgressAttempt;
              const answeredCnt = meta?.answeredCount ?? 0;
              const totalQ = meta?.totalQuestions || unfinished.totalQuestions;
              const lastQNum = meta?.currentQuestionNumber || 1;
              const remStr = formatRemainingCountdown(meta?.deadlineTime, serverNowMs);
              const isSelectingThis = selectingExamId === unfinished.id;

              return (
                <div
                  key={`resume-banner-${unfinished.id}`}
                  className="bg-blue-950 text-white rounded-2xl p-5 sm:p-6 border border-blue-800 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
                      {unfinished.isDisconnectedSession ? (
                        <WifiOff className="w-4 h-4 text-amber-300 shrink-0" />
                      ) : (
                        <PlayCircle className="w-4 h-4 text-amber-300 shrink-0" />
                      )}
                      <span>
                        Anda Memiliki Ujian yang Belum Selesai{' '}
                        {unfinished.isDisconnectedSession ? '• Terputus / Belum Selesai' : '• Sedang Dikerjakan'}
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-black text-white truncate">
                      {toSafeText(unfinished.resolvedSubjectName, 'Mata Pelajaran')} — {toSafeText(unfinished.title, 'Ujian CBT')}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-blue-200 font-semibold">
                      <span className="tabular-nums">
                        Progres tersimpan: <strong className="text-white">{answeredCnt}/{totalQ} soal terjawab</strong>
                      </span>
                      <span className="tabular-nums">
                        Terakhir di: <strong className="text-white">Soal #{lastQNum}</strong>
                      </span>
                      <span className="tabular-nums">
                        Sisa waktu: <strong className="text-amber-300 font-mono">{remStr}</strong>
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isSelectingThis}
                    onClick={() => handleSelectExam(unfinished)}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 active:bg-amber-500 text-slate-950 text-sm font-black shadow-sm transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0 disabled:opacity-70"
                  >
                    {isSelectingThis ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                        <span>MEMULIHKAN UJIAN...</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-4 h-4 shrink-0" />
                        <span>LANJUTKAN UJIAN</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Quick Summary Helper */}
        {!isLoadingExams && exams.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
            <span>
              Menampilkan <strong className="text-slate-900 tabular-nums">{sortedExams.length}</strong> daftar ujian dari sekolah
            </span>
            <span>
              Ujian siap dikerjakan: <strong className="text-emerald-700 tabular-nums">{activeCount}</strong> mata pelajaran
            </span>
          </div>
        )}

        {/* Loading State */}
        {isLoadingExams ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
            <RefreshCw className="w-8 h-8 text-blue-900 animate-spin mx-auto mb-3" />
            <p className="text-sm font-bold text-slate-800">Memuat daftar mata pelajaran ujian...</p>
            <p className="text-xs text-slate-500 mt-1">Mengambil jadwal terbaru dari server sekolah</p>
          </div>
        ) : sortedExams.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
            <BookOpen className="w-10 h-10 text-slate-300 mx-auto" />
            <h2 className="text-base font-bold text-slate-800">Belum Ada Daftar Ujian</h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Guru atau Admin belum menambahkan jadwal ujian pada Daftar Ujian. Silakan tunggu atau hubungi pengawas ujian.
            </p>
          </div>
        ) : (
          /* Exam Grid */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {sortedExams.map(ex => {
              const isSelectingThis = selectingExamId === ex.id;
              const canClick = ex.isActive && ex.isClassAllowed && !ex.isCompletedAll && !isSelectingThis;

              return (
                <div
                  key={ex.id}
                  onClick={() => {
                    if (canClick) handleSelectExam(ex);
                  }}
                  role={canClick ? 'button' : undefined}
                  tabIndex={canClick ? 0 : undefined}
                  onKeyDown={e => {
                    if (canClick && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleSelectExam(ex);
                    }
                  }}
                  className={`rounded-2xl border p-6 flex flex-col justify-between gap-5 transition-all ${
                    ex.progressState === 'SEDANG_DIKERJAKAN' && canClick
                      ? 'bg-white border-blue-300 shadow-xs hover:border-blue-600 hover:shadow-md cursor-pointer focus:outline-none focus:ring-4 focus:ring-blue-100'
                      : ex.isActive && canClick
                        ? 'bg-white border-emerald-300 shadow-xs hover:border-emerald-600 hover:shadow-md cursor-pointer focus:outline-none focus:ring-4 focus:ring-emerald-100'
                        : ex.progressState === 'SUDAH_DIKERJAKAN'
                          ? 'bg-white border-slate-200 shadow-xs cursor-default'
                          : 'border-slate-200 bg-slate-50/70 opacity-80 cursor-not-allowed'
                  }`}
                >
                  {/* Card Top: Subject & Status */}
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                          ex.progressState === 'SUDAH_DIKERJAKAN'
                            ? ex.canShowScore && ex.isPassed === false
                              ? 'bg-rose-50 border-rose-200 text-rose-700'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : ex.progressState === 'SEDANG_DIKERJAKAN'
                              ? 'bg-blue-50 border-blue-200 text-blue-700'
                              : ex.progressState === 'BELUM_DIKERJAKAN'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-slate-100 border-slate-200 text-slate-400'
                        }`}
                      >
                        <BookOpen
                          className={`w-5 h-5 ${
                            ex.progressState === 'SUDAH_DIKERJAKAN'
                              ? ex.canShowScore && ex.isPassed === false
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                              : ex.progressState === 'SEDANG_DIKERJAKAN'
                                ? 'text-blue-700'
                                : ex.progressState === 'BELUM_DIKERJAKAN'
                                  ? 'text-emerald-700'
                                  : 'text-slate-400'
                          }`}
                        />
                      </div>

                      {ex.progressState === 'SUDAH_DIKERJAKAN' ? (
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-extrabold tracking-wide whitespace-nowrap ${
                            ex.canShowScore && ex.isPassed === false
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : ex.isPendingEssay
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>SUDAH DIKERJAKAN</span>
                        </span>
                      ) : ex.progressState === 'SEDANG_DIKERJAKAN' ? (
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-extrabold tracking-wide whitespace-nowrap ${
                            ex.isDisconnectedSession
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}
                        >
                          {ex.isDisconnectedSession ? (
                            <WifiOff className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>
                            {ex.isDisconnectedSession ? 'TERPUTUS / BELUM SELESAI' : 'SEDANG DIKERJAKAN'}
                          </span>
                        </span>
                      ) : ex.progressState === 'BELUM_DIKERJAKAN' ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 text-xs font-extrabold tracking-wide whitespace-nowrap">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>BELUM DIKERJAKAN</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-extrabold tracking-wide whitespace-nowrap ${
                            ex.status === 'CANCELLED'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>BELUM AKTIF</span>
                        </span>
                      )}
                    </div>

                    <div>
                      <h2
                        className={`text-lg font-extrabold leading-snug ${
                          ex.isActive || ex.hasCompleted ? 'text-slate-900' : 'text-slate-600'
                        }`}
                      >
                        {toSafeText(ex.resolvedSubjectName, 'Mata Pelajaran')}
                      </h2>
                      <p
                        className={`text-sm font-semibold mt-1 leading-relaxed ${
                          ex.isActive || ex.hasCompleted ? 'text-blue-900' : 'text-slate-500'
                        }`}
                      >
                        {toSafeText(ex.title, 'Ujian CBT')}
                      </p>
                    </div>
                  </div>

                  {/* Card Middle: Duration & Question Count */}
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs">
                      <div className="flex items-center gap-2.5">
                        <Clock className={`w-4 h-4 shrink-0 ${ex.isActive ? 'text-blue-900' : 'text-slate-400'}`} />
                        <div>
                          <span className="text-slate-500 block font-medium">Waktu</span>
                          <span className="font-bold text-slate-900 tabular-nums">
                            {ex.durationMinutes} Menit
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <FileText className={`w-4 h-4 shrink-0 ${ex.isActive ? 'text-blue-900' : 'text-slate-400'}`} />
                        <div>
                          <span className="text-slate-500 block font-medium">Jumlah Soal</span>
                          <span className="font-bold text-slate-900 tabular-nums">
                            {ex.totalQuestions} Soal
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Card Status & Nilai Akhir Section */}
                    {ex.progressState === 'SUDAH_DIKERJAKAN' ? (
                      <div
                        className={`rounded-xl border p-3.5 ${
                          ex.canShowScore
                            ? ex.isPassed === true
                              ? 'bg-emerald-50/90 border-emerald-200'
                              : ex.isPassed === false
                                ? 'bg-rose-50/90 border-rose-200'
                                : 'bg-amber-50/70 border-amber-200'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                          <span className="text-slate-500 uppercase tracking-wide">
                            Status Pengerjaan
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-extrabold ${
                              ex.isTimeExpiredClose
                                ? 'bg-amber-100 text-amber-900'
                                : ex.canShowScore
                                  ? ex.isPassed === true
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : ex.isPassed === false
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {ex.isTimeExpiredClose ? 'SUDAH DIKERJAKAN · WAKTU HABIS' : 'SUDAH DIKERJAKAN'}
                          </span>
                        </div>

                        {ex.canShowScore && ex.displayFinalGrade !== null ? (
                          <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 flex items-center justify-between gap-3">
                            <div>
                              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                                NILAI AKHIR
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-extrabold mt-0.5 ${
                                  ex.isPassed === true
                                    ? 'text-emerald-700'
                                    : ex.isPassed === false
                                      ? 'text-rose-700'
                                      : 'text-amber-700'
                                }`}
                              >
                                <Award className="w-3.5 h-3.5 shrink-0" />
                                {ex.hasValidKkm
                                  ? `${ex.kkmStatusLabel} (KKM: ${ex.kkm})`
                                  : 'KKM Belum Diatur'}
                              </span>
                            </div>
                            <div
                              className={`text-2xl sm:text-3xl font-black font-mono tabular-nums tracking-tight ${
                                ex.isPassed === true
                                  ? 'text-emerald-700'
                                  : ex.isPassed === false
                                    ? 'text-rose-700'
                                    : 'text-slate-900'
                              }`}
                            >
                              {ex.displayFinalGrade}
                            </div>
                          </div>
                        ) : !ex.isPublished ? (
                          <div className="mt-2 pt-2 border-t border-slate-200/70 text-xs font-semibold text-slate-600">
                            Nilai dirahasiakan sementara oleh guru
                          </div>
                        ) : (
                          <div className="mt-2 pt-2 border-t border-amber-200/70 text-xs font-semibold text-amber-800">
                            Menunggu koreksi soal uraian oleh guru
                          </div>
                        )}
                      </div>
                    ) : ex.progressState === 'SEDANG_DIKERJAKAN' ? (
                      <div
                        className={`rounded-xl border px-3.5 py-2.5 space-y-1.5 text-xs ${
                          ex.isDisconnectedSession
                            ? 'border-amber-200 bg-amber-50/80'
                            : 'border-blue-200 bg-blue-50/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={ex.isDisconnectedSession ? 'font-semibold text-amber-900' : 'font-semibold text-blue-900'}>
                            Status:
                          </span>
                          <span className={ex.isDisconnectedSession ? 'font-extrabold text-amber-800 tracking-wide' : 'font-extrabold text-blue-700 tracking-wide'}>
                            {ex.isDisconnectedSession ? 'TERPUTUS / BELUM SELESAI' : 'SEDANG DIKERJAKAN'}
                          </span>
                        </div>
                        {ex.inProgressAttempt && (
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[11px] font-semibold text-slate-700 tabular-nums">
                            <span>
                              Terjawab: {ex.inProgressAttempt.answeredCount}/
                              {ex.inProgressAttempt.totalQuestions || ex.totalQuestions}
                            </span>
                            <span className="font-mono font-bold text-blue-900">
                              Sisa: {formatRemainingCountdown(ex.inProgressAttempt.deadlineTime, serverNowMs)}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : ex.progressState === 'BELUM_DIKERJAKAN' ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-600">Status:</span>
                        <span className="font-extrabold text-slate-700 tracking-wide">
                          BELUM DIKERJAKAN
                        </span>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-slate-100/70 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-500">Status:</span>
                        <span className="font-extrabold text-slate-600 tracking-wide">
                          BELUM AKTIF
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Footer: Action Button */}
                  <div className="space-y-2">
                    {ex.progressState === 'SUDAH_DIKERJAKAN' &&
                      ex.canShowScore &&
                      ex.displayFinalGrade !== null && (
                        <button
                          type="button"
                          disabled={printingExamId === ex.id}
                          onClick={e => {
                            e.stopPropagation();
                            handlePrintExamResult(ex);
                          }}
                          className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 text-xs sm:text-sm font-extrabold shadow-xs transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-70 disabled:cursor-wait"
                        >
                          {printingExamId === ex.id ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                              <span>MEMBUAT PDF...</span>
                            </>
                          ) : (
                            <>
                              <Printer className="w-4 h-4 shrink-0" />
                              <span>CETAK HASIL NILAI</span>
                            </>
                          )}
                        </button>
                      )}

                    {ex.isActive ? (
                      ex.isCompletedAll ? (
                        !(
                          ex.progressState === 'SUDAH_DIKERJAKAN' &&
                          ex.canShowScore &&
                          ex.displayFinalGrade !== null
                        ) && (
                          <div className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap">
                            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Sudah Dikerjakan</span>
                          </div>
                        )
                      ) : !ex.isClassAllowed ? (
                        <div className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap">
                          <Lock className="w-4 h-4 shrink-0" />
                          <span>Khusus Kelas Lain</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isSelectingThis}
                          onClick={e => {
                            e.stopPropagation();
                            handleSelectExam(ex);
                          }}
                          className={`min-h-[44px] w-full px-4 py-2.5 rounded-xl text-white text-sm font-bold shadow-xs transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                            ex.hasInProgress
                              ? 'bg-blue-700 hover:bg-blue-800 active:bg-blue-900'
                              : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800'
                          }`}
                        >
                          {isSelectingThis ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                              <span>Membuka Ujian...</span>
                            </>
                          ) : (
                            <>
                              <span>
                                {ex.hasInProgress
                                  ? 'LANJUTKAN UJIAN'
                                  : ex.hasCompleted
                                    ? 'Kerjakan Ulang'
                                    : 'Pilih Mata Pelajaran'}
                              </span>
                              <ChevronRight className="w-4 h-4 shrink-0" />
                            </>
                          )}
                        </button>
                      )
                    ) : ex.hasCompleted ? (
                      !(
                        ex.progressState === 'SUDAH_DIKERJAKAN' &&
                        ex.canShowScore &&
                        ex.displayFinalGrade !== null
                      ) && (
                        <div className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap">
                          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Sudah Dikerjakan</span>
                        </div>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-slate-200/80 text-slate-500 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-not-allowed"
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>Ujian Belum Dibuka</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="py-5 text-center text-xs text-slate-400 border-t border-slate-200/70 bg-white">
        © 2026 SDN Tanjungrejo 2 Kota Malang • CBT / E-Ujian Sekolah
      </footer>

      <ConfirmModal
        isOpen={showLogoutModal}
        title="Keluar dari Akun Siswa?"
        message="Apakah kamu yakin ingin keluar dan kembali ke halaman login siswa?"
        confirmLabel="Ya, Keluar"
        cancelLabel="Batal"
        onConfirm={() => {
          setShowLogoutModal(false);
          logoutStudent();
        }}
        onCancel={() => setShowLogoutModal(false)}
      />
    </div>
  );
};
