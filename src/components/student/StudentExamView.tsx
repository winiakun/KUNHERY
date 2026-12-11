import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../lib/firebase';
import { collection, doc, getDocs, getDoc, updateDoc, addDoc, onSnapshot, query, where } from 'firebase/firestore';
import { gradeExamAttempt, QuestionData } from '../../lib/grading';
import { parseValidKkm } from '../../lib/kkm';
import { extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';
import {
  Clock,
  CheckCircle,
  HelpCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Sparkles,
  Send,
  RefreshCw,
  Check,
  WifiOff
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { FormattedContent } from '../common/FormattedContent';
import {
  activeAttemptKey,
  createMonitoringEventId,
  flushMonitoringQueue,
  MonitoringEventPayload,
  recordMonitoringEvent,
  sendMonitoringHeartbeat,
  sendMonitoringUnloadBeacon,
  unloadKey
} from '../../lib/monitoring';
import {
  AnswerSyncState,
  PendingAnswerEntry,
  cacheLastQuestionIndex,
  clearPendingAnswerQueue,
  getCachedLastQuestionState,
  loadPendingAnswerQueue,
  sendUnloadAnswerBeacon,
  syncPendingAnswersToServer,
  upsertPendingAnswer
} from '../../lib/answerSync';

interface QuestionItem {
  id: string;
  type: 'MULTIPLE_CHOICE' | 'COMPLEX_MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'MULTIPLE_TRUE_FALSE' | 'SHORT_ANSWER' | 'ESSAY';
  questionNumber?: number | string;
  questionText: string;
  imageUrl?: string;
  driveFileId?: string;
  weight: number;
  options?: { key: string; text: string; score?: number }[];
  statements?: { key: string; text: string; score?: number }[];
  acceptedAnswers?: string[];
}

interface StudentExamViewProps {
  onExamCompleted: (resultData: any) => void;
}

function shuffleList<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function deterministicShuffleList<T>(arr: T[], seedStr: string): T[] {
  const copy = [...arr];
  let seed = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    seed ^= seedStr.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const nextRand = () => {
    seed += 0x6d2b79f5;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const StudentExamView: React.FC<StudentExamViewProps> = ({ onExamCompleted }) => {
  const { studentSession, setStudentSession, updateExistingAttemptId, clearSelectedExam, logoutStudent } = useAuth();

  // State machine: 'CONFIRMATION' -> 'EXAM_RUNNING' -> 'SUBMITTING'
  const [examState, setExamState] = useState<'CONFIRMATION' | 'EXAM_RUNNING' | 'SUBMITTING'>('CONFIRMATION');
  const [agreedInstructions, setAgreedInstructions] = useState(false);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [isResumingSession, setIsResumingSession] = useState<boolean>(() => !!studentSession?.existingAttemptId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmationError, setConfirmationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [agreementWarning, setAgreementWarning] = useState<string | null>(null);
  const [isExamStillActive, setIsExamStillActive] = useState<boolean>(true);

  // Exam questions and attempt
  const [attemptId, setAttemptId] = useState<string>('');
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, { answer: string; isFlagged: boolean; updatedAt?: string }>>({});

  // Timer
  const [deadlineTime, setDeadlineTime] = useState<number | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);

  // Online & Honest Sync Status
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncState, setSyncState] = useState<AnswerSyncState>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle'
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);

  // Font size setting: 'normal' | 'large' | 'huge'
  const [fontSize, setFontSize] = useState<'normal' | 'large' | 'huge'>('large');

  // Finish exam modal
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  // Per-question debounce timers for text autosave
  const textDebounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const answersRef = useRef<Record<string, { answer: string; isFlagged: boolean; updatedAt?: string }>>({});
  const syncLockRef = useRef<boolean>(false);
  const reSyncNeededRef = useRef<boolean>(false);
  const autoResumeKeyRef = useRef<string | null>(null);
  const serverClockOffsetMsRef = useRef<number>(0);

  const getServerSyncedNowMs = useCallback(() => Date.now() + serverClockOffsetMsRef.current, []);
  const getServerSyncedIso = useCallback(() => new Date(Date.now() + serverClockOffsetMsRef.current).toISOString(), []);

  // Monitoring state & deduplication refs
  const isSubmittingRef = useRef<boolean>(false);
  const isUnloadingRef = useRef<boolean>(false);
  const isAwayRef = useRef<boolean>(false);
  const lastViolationAtRef = useRef<number>(0);
  const lastUnloadTsRef = useRef<number>(0);
  const currentIndexRef = useRef<number>(0);
  const answeredCountRef = useRef<number>(0);
  const sessionStartedLoggedRef = useRef<boolean>(false);

  // Reconcile page reload / previous unload immediately on mount
  useEffect(() => {
    const sId = studentSession?.student?.id;
    const eId = studentSession?.exam?.id;
    if (!sId || !eId) return;

    try {
      const savedAttemptId = localStorage.getItem(activeAttemptKey(sId, eId));
      if (!savedAttemptId) return;

      const rawUnload = localStorage.getItem(unloadKey(savedAttemptId));
      if (rawUnload) {
        const parsed = JSON.parse(rawUnload);
        const navEntries = typeof performance !== 'undefined' ? performance.getEntriesByType('navigation') : [];
        const navType = (navEntries[0] as PerformanceNavigationTiming | undefined)?.type;
        const isReload = navType === 'reload';

        if (parsed?.event) {
          const evt: MonitoringEventPayload = parsed.event;
          recordMonitoringEvent({
            ...evt,
            activityType: isReload ? 'PAGE_REFRESH' : evt.activityType,
            description: isReload ? 'Halaman ujian di-refresh.' : evt.description,
            replaceExisting: true,
            connectionStatus: 'ONLINE'
          });
        }
        localStorage.removeItem(unloadKey(savedAttemptId));
      }

      flushMonitoringQueue(savedAttemptId);
    } catch {
      // ignore storage errors
    }
  }, [studentSession?.student?.id, studentSession?.exam?.id]);

  // 0. Live-sync selected exam status & details while on CONFIRMATION screen
  useEffect(() => {
    const selectedExamId = studentSession?.exam?.id;
    if (!selectedExamId || examState !== 'CONFIRMATION') return;

    const unsubExam = onSnapshot(
      doc(db, 'exams', selectedExamId),
      async snap => {
        if (!snap.exists()) {
          setIsExamStillActive(false);
          setConfirmationError('Ujian ini tidak lagi tersedia atau telah dihapus oleh Admin.');
          return;
        }
        const exData = snap.data() as any;
        const activeNow = exData.status === 'ONGOING' || exData.status === 'Aktif';
        setIsExamStillActive(activeNow);
        if (!activeNow) {
          setConfirmationError('Ujian ini berstatus BELUM AKTIF atau telah ditutup oleh Admin/Guru. Silakan kembali dan pilih ujian yang aktif.');
        } else {
          setConfirmationError(null);
        }

        let liveSubName = toSafeText(exData.subjectName || studentSession.exam?.subjectName, 'Mata Pelajaran');
        if (exData.subjectId) {
          try {
            const subSnap = await getDoc(doc(db, 'subjects', exData.subjectId));
            if (subSnap.exists() && subSnap.data()?.name) {
              liveSubName = toSafeText(subSnap.data().name, liveSubName);
            }
          } catch {
            // ignore
          }
        }

        const qList = exData.selectedQuestionIds || exData.questionIds || [];
        setStudentSession(prev => {
          if (!prev || !prev.exam || prev.exam.id !== selectedExamId) return prev;
          const updated = {
            ...prev,
            exam: {
              ...prev.exam,
              title: toSafeText(exData.title, prev.exam.title),
              code: toSafeText(exData.code, prev.exam.code),
              subjectId: toSafeText(exData.subjectId, prev.exam.subjectId),
              subjectName: liveSubName,
              description: toSafeText(exData.description, prev.exam.description),
              durationMinutes: Number(exData.durationMinutes) || prev.exam.durationMinutes,
              questionCount: qList.length > 0 ? qList.length : (Number(exData.questionCount) || prev.exam.questionCount),
              selectedQuestionIds: qList,
              kkm: parseValidKkm(exData.kkm) ?? prev.exam.kkm,
              publishResults: exData.publishResults !== false,
              status: toSafeText(exData.status, prev.exam.status)
            }
          };
          try {
            sessionStorage.setItem('cbt_student_session', JSON.stringify(updated));
            localStorage.setItem('cbt_student_session', JSON.stringify(updated));
          } catch {
            // ignore
          }
          return updated;
        });
      },
      err => {
        console.warn('Confirmation exam live sync warning:', err);
      }
    );

    return () => unsubExam();
  }, [studentSession?.exam?.id, examState]);

  // Keep answersRef synced for immediate flushes
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  // Flush pending answer queue for the active attempt
  const flushPendingAnswerQueue = useCallback(
    async (targetAttemptId?: string) => {
      const resolvedAttemptId = targetAttemptId || attemptId;
      const studentId = studentSession?.student?.id;
      const examId = studentSession?.exam?.id;
      if (!resolvedAttemptId || !studentId || !examId) return;

      const queue = loadPendingAnswerQueue(studentId, examId, resolvedAttemptId);
      setPendingSyncCount(queue.length);
      if (queue.length === 0) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        setSyncState('offline');
        return;
      }

      if (syncLockRef.current) {
        reSyncNeededRef.current = true;
        return;
      }

      syncLockRef.current = true;
      setSyncState('saving');

      try {
        const res = await syncPendingAnswersToServer({
          studentId,
          examId,
          attemptId: resolvedAttemptId,
          items: queue,
          questionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current
        });

        const remaining = loadPendingAnswerQueue(studentId, examId, resolvedAttemptId);
        setPendingSyncCount(remaining.length);

        if (res.serverTime) {
          const parsedServerMs = new Date(res.serverTime).getTime();
          if (!isNaN(parsedServerMs)) {
            serverClockOffsetMsRef.current = parsedServerMs - Date.now();
          }
        }

        if (res.ok) {
          setIsOnline(true);
          if (remaining.length === 0) {
            setSyncState('saved');
          } else {
            reSyncNeededRef.current = true;
          }
        } else if (res.alreadySubmitted) {
          clearPendingAnswerQueue(studentId, examId, resolvedAttemptId);
          updateExistingAttemptId(null);
          clearSelectedExam();
        } else if (res.timeExpired) {
          setSyncState('retrying');
          setSecondsRemaining(0);
          setDeadlineTime(Date.now() - 1000);
        } else if (res.offline) {
          setIsOnline(false);
          setSyncState('offline');
        } else {
          setSyncState('retrying');
        }
      } finally {
        syncLockRef.current = false;
        if (reSyncNeededRef.current) {
          reSyncNeededRef.current = false;
          setTimeout(() => {
            flushPendingAnswerQueue(resolvedAttemptId);
          }, 150);
        }
      }
    },
    [attemptId, studentSession?.student?.id, studentSession?.exam?.id, updateExistingAttemptId, clearSelectedExam]
  );

  // Helper: Build completion object when server reports attempt already expired on start/resume
  const completeFromExpiredServerResult = useCallback(
    (resultPayload: any) => {
      const sId = studentSession?.student?.id;
      const eId = studentSession?.exam?.id;
      const aId = resultPayload?.attemptId || attemptId;
      if (sId && eId && aId) {
        clearPendingAnswerQueue(sId, eId, aId);
        try {
          localStorage.removeItem(activeAttemptKey(sId, eId));
          localStorage.removeItem(unloadKey(aId));
        } catch {
          // ignore
        }
      }
      updateExistingAttemptId(null);
      const livePublish = resultPayload?.publishResults !== false;
      const liveKkm = parseValidKkm(resultPayload?.kkm) ?? parseValidKkm(studentSession?.exam?.kkm);
      onExamCompleted({
        student: studentSession?.student,
        exam: {
          ...studentSession?.exam,
          kkm: liveKkm,
          publishResults: livePublish
        },
        result: {
          ...resultPayload,
          kkm: liveKkm,
          attemptId: aId,
          publishResults: livePublish
        },
        isAutoExpire: true
      });
    },
    [attemptId, studentSession, updateExistingAttemptId, onExamCompleted]
  );

  // 1. Start or Resume Exam Request (Handles Routing & Transition to Exam Running)
  const executeStartOrResumeExam = useCallback(
    async (options?: { isAutoResume?: boolean }) => {
      const isAutoResume = !!options?.isAutoResume;

      if (!isAutoResume && !agreedInstructions) {
        setAgreementWarning('Harap centang persetujuan tata tertib dan petunjuk ujian terlebih dahulu sebelum memulai!');
        return;
      }

      if (!studentSession?.exam) {
        setConfirmationError('Sesi ujian tidak valid atau mata pelajaran belum dipilih. Silakan pilih mata pelajaran kembali.');
        setIsResumingSession(false);
        return;
      }

      if (!isAutoResume && !isExamStillActive) {
        setConfirmationError('Ujian ini berstatus BELUM AKTIF atau sudah ditutup. Kamu tidak dapat memulai ujian ini.');
        return;
      }

      setAgreementWarning(null);
      setConfirmationError(null);
      setIsStartingExam(true);

      const studentId = studentSession.student.id;
      const examId = studentSession.exam.id;
      let started = false;
      let rejectedByServer = false;

      const applyRestoredSession = (params: {
        resolvedAttemptId: string;
        qList: QuestionItem[];
        authoritativeDeadlineMs: number;
        serverAnswersRaw: Record<string, any>;
        serverQuestionNumber?: number;
        serverAttemptUpdatedAt?: string | null;
      }) => {
        const {
          resolvedAttemptId,
          qList,
          authoritativeDeadlineMs,
          serverAnswersRaw,
          serverQuestionNumber,
          serverAttemptUpdatedAt
        } = params;

        const restoredAnswers: Record<string, { answer: string; isFlagged: boolean; updatedAt?: string }> = {};
        const serverTimestamps: Record<string, number> = {};

        if (serverAnswersRaw && typeof serverAnswersRaw === 'object') {
          Object.keys(serverAnswersRaw).forEach(qId => {
            const entry = serverAnswersRaw[qId];
            restoredAnswers[qId] = {
              answer: toSafeText(entry?.answer, ''),
              isFlagged: !!entry?.isFlagged,
              updatedAt: entry?.updatedAt ? toSafeText(entry.updatedAt, '') || undefined : undefined
            };
            const ts = entry?.updatedAt ? new Date(entry.updatedAt).getTime() : 0;
            if (!isNaN(ts)) serverTimestamps[qId] = ts;
          });
        }

        // Overlay ONLY strictly newer unsynced local queue entries (never overwrite newer server data)
        const queued = loadPendingAnswerQueue(studentId, examId, resolvedAttemptId);
        queued.forEach(item => {
          const clientTs = new Date(item.clientUpdatedAt || 0).getTime();
          const serverTs = serverTimestamps[item.questionId] || 0;
          if (clientTs >= serverTs || !(item.questionId in restoredAnswers)) {
            restoredAnswers[item.questionId] = {
              answer: item.answer,
              isFlagged: item.isFlagged,
              updatedAt: item.clientUpdatedAt
            };
          }
        });

        // Restore last opened question position safely:
        // Use local cached position if strictly newer than database update (e.g. sudden crash/offline nav),
        // otherwise use authoritative database currentQuestionNumber.
        const cachedState = getCachedLastQuestionState(studentId, examId, resolvedAttemptId);
        const serverUpdatedMs = serverAttemptUpdatedAt ? new Date(serverAttemptUpdatedAt).getTime() : 0;
        const maxIdx = Math.max(0, qList.length - 1);
        let restoredIndex = 0;

        if (
          cachedState &&
          cachedState.updatedAt > 0 &&
          (!serverUpdatedMs || cachedState.updatedAt > serverUpdatedMs)
        ) {
          restoredIndex = Math.min(maxIdx, cachedState.index);
        } else if (typeof serverQuestionNumber === 'number' && serverQuestionNumber >= 1) {
          restoredIndex = Math.min(maxIdx, serverQuestionNumber - 1);
        } else if (cachedState) {
          restoredIndex = Math.min(maxIdx, cachedState.index);
        }

        const restoredAnsweredCount = qList.filter(
          q => restoredAnswers[q.id]?.answer && restoredAnswers[q.id].answer.trim().length > 0
        ).length;

        answersRef.current = restoredAnswers;
        answeredCountRef.current = restoredAnsweredCount;
        setAttemptId(resolvedAttemptId);
        setQuestions(qList);
        setCurrentIndex(restoredIndex);
        currentIndexRef.current = restoredIndex;
        setDeadlineTime(authoritativeDeadlineMs);
        setSecondsRemaining(Math.max(0, Math.floor((authoritativeDeadlineMs - Date.now()) / 1000)));
        setAnswers(restoredAnswers);
        setSubmitError(null);
        setPendingSyncCount(queued.length);
        setSyncState(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'offline'
            : queued.length > 0
              ? 'saving'
              : Object.keys(restoredAnswers).length > 0
                ? 'saved'
                : 'idle'
        );
        updateExistingAttemptId(resolvedAttemptId);
        setIsResumingSession(false);
        setExamState('EXAM_RUNNING');

        if (queued.length > 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
          setTimeout(() => {
            flushPendingAnswerQueue(resolvedAttemptId);
          }, 100);
        }
      };

      try {
        const res = await fetch('/api/student/start-exam', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ studentId, examId })
        });

        const parsed = await parseSafeJsonResponse(res);
        const data = parsed.isJson ? parsed.data : null;

        if (parsed.isJson && parsed.ok && data?.success) {
          if (data.timeExpired && data.result) {
            completeFromExpiredServerResult(data.result);
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          const deadline = new Date(data.deadlineTime).getTime();
          const serverNow = new Date(data.serverTime).getTime();
          const clientDiff = Date.now() - serverNow;
          if (!isNaN(serverNow)) {
            serverClockOffsetMsRef.current = serverNow - Date.now();
          }
          const authoritativeDeadline = deadline + clientDiff;

          applyRestoredSession({
            resolvedAttemptId: toSafeText(data.attemptId, ''),
            qList: Array.isArray(data.questions) ? data.questions : [],
            authoritativeDeadlineMs: authoritativeDeadline,
            serverAnswersRaw: data.answers || {},
            serverQuestionNumber: data.currentQuestionNumber,
            serverAttemptUpdatedAt: data.attemptUpdatedAt || null
          });
          started = true;
        } else if (
          parsed.isJson &&
          !parsed.ok &&
          (parsed.status === 400 || parsed.status === 401 || parsed.status === 403 || parsed.status === 404) &&
          data?.success === false
        ) {
          rejectedByServer = true;
          if (parsed.status === 403 && (data?.alreadyCompleted || isAutoResume)) {
            updateExistingAttemptId(null);
          }
          setConfirmationError(
            extractErrorMessage(
              data?.error || data?.message || parsed.errorMessage,
              'Tidak dapat memulai ujian karena validasi server menolak.'
            )
          );
        }
      } catch {
        // In static production or offline, continue to direct Firestore
      }

      if (!started && !rejectedByServer) {
        try {
          const examDocSnap = await getDoc(doc(db, 'exams', examId));
          if (!examDocSnap.exists()) {
            setConfirmationError('Ujian tidak ditemukan di database sekolah.');
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          const examData = examDocSnap.data() as any;
          const activeNow = examData.status === 'ONGOING' || examData.status === 'Aktif';
          if (!activeNow) {
            setConfirmationError('Ujian ini berstatus BELUM AKTIF atau telah ditutup. Kamu tidak dapat memulai ujian ini.');
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          if (examData.allowedClassIds && examData.allowedClassIds.length > 0) {
            if (!examData.allowedClassIds.includes(studentSession.student.classId)) {
              setConfirmationError(`Kelas Anda (${studentSession.student.className}) tidak terdaftar untuk mengikuti ujian ini.`);
              setIsStartingExam(false);
              setIsResumingSession(false);
              return;
            }
          }

          let existingAttemptDoc: { id: string; data: any } | null = null;
          let existingAttemptUpdatedMs = -1;
          let completedAttemptsCount = 0;
          const attSnap = await getDocs(
            query(
              collection(db, 'attempts'),
              where('studentId', '==', studentId),
              where('examId', '==', examId)
            )
          );
          attSnap.forEach(d => {
            const att = d.data();
            if (att.status === 'IN_PROGRESS') {
              const attMs = new Date(att.updatedAt || att.lastActivityAt || att.startTime || 0).getTime();
              if (!existingAttemptDoc || attMs > existingAttemptUpdatedMs) {
                existingAttemptDoc = { id: d.id, data: att };
                existingAttemptUpdatedMs = attMs;
              }
            } else if (att.status === 'SUBMITTED' || att.status === 'GRADED' || att.status === 'COMPLETED') {
              completedAttemptsCount += 1;
            }
          });

          const maxAttempts = Number(examData.maxAttempts) || 1;
          if (!existingAttemptDoc && completedAttemptsCount >= maxAttempts) {
            setConfirmationError(`Anda sudah menyelesaikan ujian ini (${examData.title}). Batas pengerjaan (${maxAttempts} kali) telah terpenuhi.`);
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          const targetQuestionIds: string[] = examData.selectedQuestionIds || examData.questionIds || [];
          if (targetQuestionIds.length === 0) {
            setConfirmationError('Belum ada soal ujian yang ditautkan pada ujian ini.');
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          let orderedQuestionIds: string[] = [];
          if (existingAttemptDoc && Array.isArray((existingAttemptDoc as any).data.questionOrder) && (existingAttemptDoc as any).data.questionOrder.length > 0) {
            orderedQuestionIds = (existingAttemptDoc as any).data.questionOrder;
          } else if (existingAttemptDoc && Array.isArray((existingAttemptDoc as any).data.questionIds) && (existingAttemptDoc as any).data.questionIds.length > 0) {
            orderedQuestionIds = (existingAttemptDoc as any).data.questionIds;
          } else {
            orderedQuestionIds = examData.shuffleQuestions
              ? shuffleList([...targetQuestionIds])
              : [...targetQuestionIds];
          }

          const resolvedAttemptSeed = existingAttemptDoc ? (existingAttemptDoc as any).id : `${studentId}_${examId}`;
          const qList: QuestionItem[] = [];
          for (const qId of orderedQuestionIds) {
            const qSnap = await getDoc(doc(db, 'questions', qId));
            if (qSnap.exists()) {
              const d = qSnap.data() as any;
              const rawOpts = Array.isArray(d.options) ? [...d.options] : [];
              qList.push({
                id: qSnap.id,
                type: d.type || 'MULTIPLE_CHOICE',
                questionText: toSafeText(d.questionText, ''),
                imageUrl: toSafeText(d.imageUrl, '') || undefined,
                driveFileId: toSafeText(d.driveFileId, '') || undefined,
                weight: Number(d.weight) || 20,
                options: examData.shuffleOptions
                  ? deterministicShuffleList(rawOpts, `${resolvedAttemptSeed}:${qSnap.id}`)
                  : rawOpts,
                statements: d.statements
                  ? d.statements.map((s: any) => ({
                      key: toSafeText(s.key, ''),
                      text: toSafeText(s.text, ''),
                      score: Number(s.score) || 0
                    }))
                  : undefined
              });
            }
          }

          if (qList.length === 0) {
            setConfirmationError('Belum ada soal ujian yang tersedia untuk sesi ini.');
            setIsStartingExam(false);
            setIsResumingSession(false);
            return;
          }

          if (existingAttemptDoc) {
            const exAtt = existingAttemptDoc as { id: string; data: any };
            const restoredDeadline = exAtt.data.deadlineTime
              ? new Date(exAtt.data.deadlineTime).getTime()
              : Date.now() + (Number(examData.durationMinutes) || 45) * 60 * 1000;

            applyRestoredSession({
              resolvedAttemptId: exAtt.id,
              qList,
              authoritativeDeadlineMs: restoredDeadline,
              serverAnswersRaw: exAtt.data.answers || {},
              serverQuestionNumber: exAtt.data.currentQuestionNumber,
              serverAttemptUpdatedAt: exAtt.data.lastActivityAt || exAtt.data.updatedAt || exAtt.data.startTime || null
            });
          } else {
            const durationMinutes = Number(examData.durationMinutes) || studentSession.exam.durationMinutes || 45;
            const nowMs = Date.now();
            let deadlineMs = nowMs + durationMinutes * 60 * 1000;
            if (examData.endTime) {
              const hardEndMs = new Date(examData.endTime).getTime();
              if (!isNaN(hardEndMs) && hardEndMs > nowMs && hardEndMs < deadlineMs) {
                deadlineMs = hardEndMs;
              }
            }

            const attemptRef = await addDoc(collection(db, 'attempts'), {
              studentId,
              studentNis: studentSession.student.nis,
              studentName: studentSession.student.name,
              classId: studentSession.student.classId,
              className: studentSession.student.className,
              examId,
              examTitle: examData.title || studentSession.exam.title,
              subjectName: studentSession.exam.subjectName,
              status: 'IN_PROGRESS',
              startTime: new Date(nowMs).toISOString(),
              deadlineTime: new Date(deadlineMs).toISOString(),
              answers: {},
              objectiveScore: 0,
              manualScore: 0,
              totalScore: 0,
              finalGrade: 0,
              essayGraded: false,
              questionIds: orderedQuestionIds,
              questionOrder: orderedQuestionIds,
              totalQuestions: qList.length,
              answeredCount: 0,
              violationCount: 0,
              connectionStatus: 'ONLINE',
              currentQuestionNumber: 1,
              lastHeartbeatAt: new Date(nowMs).toISOString(),
              lastActivityAt: new Date(nowMs).toISOString(),
              lastActivityDescription: 'Siswa mulai mengerjakan ujian.',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });

            applyRestoredSession({
              resolvedAttemptId: attemptRef.id,
              qList,
              authoritativeDeadlineMs: deadlineMs,
              serverAnswersRaw: {},
              serverQuestionNumber: 1
            });
          }
        } catch (fsErr) {
          console.error('Direct Firestore start-exam error:', fsErr);
          setConfirmationError('Terjadi gangguan koneksi ke server. Silakan coba beberapa saat lagi atau hubungi guru.');
        }
      }

      setIsResumingSession(false);
      setIsStartingExam(false);
    },
    [
      agreedInstructions,
      studentSession,
      isExamStillActive,
      updateExistingAttemptId,
      flushPendingAnswerQueue,
      completeFromExpiredServerResult
    ]
  );

  // Automatic Resume when existingAttemptId is present (from LANJUTKAN UJIAN or F5 reload mid-exam)
  // Keyed strictly by examId:existingAttemptId so live exam onSnapshot updates never trigger duplicate resume calls
  useEffect(() => {
    const eId = studentSession?.exam?.id;
    const existingId = studentSession?.existingAttemptId;
    if (!eId || !existingId) {
      autoResumeKeyRef.current = null;
      return;
    }
    const targetKey = `${eId}:${existingId}`;
    if (examState === 'CONFIRMATION' && autoResumeKeyRef.current !== targetKey) {
      autoResumeKeyRef.current = targetKey;
      setIsResumingSession(true);
      executeStartOrResumeExam({ isAutoResume: true });
    }
  }, [examState, studentSession?.exam?.id, studentSession?.existingAttemptId, executeStartOrResumeExam]);

  // 2. Countdown Timer (server-authoritative deadline)
  useEffect(() => {
    if (examState !== 'EXAM_RUNNING' || !deadlineTime) return;

    const tick = () => {
      const remaining = Math.max(0, Math.floor((deadlineTime - Date.now()) / 1000));
      setSecondsRemaining(remaining);
      return remaining;
    };

    if (tick() <= 0) {
      handleFinalSubmit(true);
      return;
    }

    const interval = setInterval(() => {
      if (tick() <= 0) {
        clearInterval(interval);
        handleFinalSubmit(true);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [examState, deadlineTime]);

  // Format seconds to mm:ss or hh:mm:ss
  const formatTime = (secs: number) => {
    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    const seconds = secs % 60;

    const pad = (n: number) => String(n).padStart(2, '0');
    if (hours > 0) {
      return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
    }
    return `${pad(minutes)}:${pad(seconds)}`;
  };

  // 3. Auto Save Queue & Sync Helpers
  const enqueueAnswerUpdate = useCallback(
    (qId: string, answerVal: string, flaggedVal: boolean, syncImmediately: boolean, updatedAtIso?: string) => {
      const studentId = studentSession?.student?.id;
      const examId = studentSession?.exam?.id;
      if (!attemptId || !studentId || !examId) return;

      const entry: PendingAnswerEntry = {
        attemptId,
        studentId,
        examId,
        questionId: qId,
        answer: answerVal,
        isFlagged: flaggedVal,
        clientUpdatedAt: updatedAtIso || getServerSyncedIso()
      };

      const nextQueue = upsertPendingAnswer(entry);
      setPendingSyncCount(nextQueue.length);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        setSyncState('offline');
        return;
      }

      if (syncImmediately) {
        flushPendingAnswerQueue(attemptId);
      } else {
        setSyncState('saving');
      }
    },
    [attemptId, studentSession?.student?.id, studentSession?.exam?.id, flushPendingAnswerQueue, getServerSyncedIso]
  );

  // Flush any pending per-question text debounce timers synchronously into localStorage queue
  const flushAllTextDebounces = useCallback(() => {
    const timers = textDebounceTimersRef.current;
    const studentId = studentSession?.student?.id;
    const examId = studentSession?.exam?.id;
    let flushedAny = false;

    Object.keys(timers).forEach(qId => {
      if (timers[qId]) {
        clearTimeout(timers[qId]);
        delete timers[qId];
        flushedAny = true;
        if (attemptId && studentId && examId) {
          const val = answersRef.current[qId];
          upsertPendingAnswer({
            attemptId,
            studentId,
            examId,
            questionId: qId,
            answer: val?.answer || '',
            isFlagged: !!val?.isFlagged,
            clientUpdatedAt: val?.updatedAt || getServerSyncedIso()
          });
        }
      }
    });

    if (flushedAny && attemptId && studentId && examId) {
      const q = loadPendingAnswerQueue(studentId, examId, attemptId);
      setPendingSyncCount(q.length);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        flushPendingAnswerQueue(attemptId);
      }
    }
  }, [attemptId, studentSession?.student?.id, studentSession?.exam?.id, flushPendingAnswerQueue, getServerSyncedIso]);

  // Handle Option selection (Multiple choice or True/False)
  const handleSelectOption = (key: string) => {
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const nowIso = getServerSyncedIso();
    const currentFlagged = answers[currentQ.id]?.isFlagged || false;
    const newAnswers = {
      ...answers,
      [currentQ.id]: {
        answer: key,
        isFlagged: currentFlagged,
        updatedAt: nowIso
      }
    };
    answersRef.current = newAnswers;
    setAnswers(newAnswers);
    enqueueAnswerUpdate(currentQ.id, key, currentFlagged, true, nowIso);
  };

  // Handle PGK (Complex Multiple Choice) option toggle
  const handleTogglePgkOption = (key: string) => {
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const currentFlagged = answers[currentQ.id]?.isFlagged || false;
    const rawAnswer = answers[currentQ.id]?.answer || '';

    let selectedKeys: string[] = [];
    if (rawAnswer) {
      try {
        const parsed = JSON.parse(rawAnswer);
        if (Array.isArray(parsed)) selectedKeys = parsed;
        else selectedKeys = rawAnswer.split(',').map(s => s.trim()).filter(Boolean);
      } catch {
        selectedKeys = rawAnswer.split(',').map(s => s.trim()).filter(Boolean);
      }
    }

    let newSelected: string[];
    if (selectedKeys.includes(key)) {
      newSelected = selectedKeys.filter(k => k !== key);
    } else {
      newSelected = [...selectedKeys, key].sort();
    }

    const nowIso = getServerSyncedIso();
    const answerStr = newSelected.join(',');
    const newAnswers = {
      ...answers,
      [currentQ.id]: {
        answer: answerStr,
        isFlagged: currentFlagged,
        updatedAt: nowIso
      }
    };
    answersRef.current = newAnswers;
    setAnswers(newAnswers);
    enqueueAnswerUpdate(currentQ.id, answerStr, currentFlagged, true, nowIso);
  };

  // Handle Multiple True / False statement answer (Independent True/False per statement)
  const handleMultipleTrueFalseAnswer = (stmtKey: string, choice: 'TRUE' | 'FALSE') => {
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const currentFlagged = answers[currentQ.id]?.isFlagged || false;
    const rawAnswer = answers[currentQ.id]?.answer || '';

    let currentMap: Record<string, string> = {};
    if (rawAnswer) {
      try {
        const parsed = JSON.parse(rawAnswer);
        if (typeof parsed === 'object' && parsed !== null) {
          currentMap = { ...parsed };
        }
      } catch {
        // Fallback
      }
    }

    currentMap[stmtKey] = choice;
    const nowIso = getServerSyncedIso();
    const answerStr = JSON.stringify(currentMap);

    const newAnswers = {
      ...answers,
      [currentQ.id]: {
        answer: answerStr,
        isFlagged: currentFlagged,
        updatedAt: nowIso
      }
    };
    answersRef.current = newAnswers;
    setAnswers(newAnswers);
    enqueueAnswerUpdate(currentQ.id, answerStr, currentFlagged, true, nowIso);
  };

  // Handle Essay & Short Answer text change (immediate local queue + per-question debounce server sync)
  const handleEssayChange = (text: string) => {
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const qId = currentQ.id;
    const nowIso = getServerSyncedIso();
    const currentFlagged = answers[qId]?.isFlagged || false;
    const newAnswers = {
      ...answers,
      [qId]: {
        answer: text,
        isFlagged: currentFlagged,
        updatedAt: nowIso
      }
    };
    answersRef.current = newAnswers;
    setAnswers(newAnswers);

    // Immediately safeguard in local queue before debounce timer so browser close/refresh never loses keystrokes
    enqueueAnswerUpdate(qId, text, currentFlagged, false, nowIso);

    if (textDebounceTimersRef.current[qId]) {
      clearTimeout(textDebounceTimersRef.current[qId]);
    }
    textDebounceTimersRef.current[qId] = setTimeout(() => {
      delete textDebounceTimersRef.current[qId];
      flushPendingAnswerQueue(attemptId);
    }, 500);
  };

  // Flush current question's text immediately on blur or navigation
  const handleNavigateQuestion = (targetIndex: number) => {
    flushAllTextDebounces();
    setCurrentIndex(targetIndex);
  };

  // Toggle Flag (Ragu-ragu)
  const handleToggleFlag = () => {
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    if (textDebounceTimersRef.current[currentQ.id]) {
      clearTimeout(textDebounceTimersRef.current[currentQ.id]);
      delete textDebounceTimersRef.current[currentQ.id];
    }

    const nowIso = getServerSyncedIso();
    const currentAnswer = answers[currentQ.id]?.answer || '';
    const newFlagged = !(answers[currentQ.id]?.isFlagged || false);

    const nextAnswers = {
      ...answers,
      [currentQ.id]: {
        answer: currentAnswer,
        isFlagged: newFlagged,
        updatedAt: nowIso
      }
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    enqueueAnswerUpdate(currentQ.id, currentAnswer, newFlagged, true, nowIso);
  };

  // 4. Final Submit (flushes pending debounces + sends normalized finalAnswers snapshot)
  const handleFinalSubmit = async (isAutoExpire = false) => {
    if (!attemptId || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    setExamState('SUBMITTING');
    setShowSubmitModal(false);

    flushAllTextDebounces();

    const sId = studentSession?.student?.id;
    const eId = studentSession?.exam?.id;
    const submitNowIso = getServerSyncedIso();
    const finalAnswersSnapshot: Record<string, { questionId: string; answer: string; isFlagged: boolean; updatedAt: string }> = {};
    Object.entries(answersRef.current).forEach(([qId, entry]) => {
      finalAnswersSnapshot[qId] = {
        questionId: qId,
        answer: entry?.answer || '',
        isFlagged: !!entry?.isFlagged,
        updatedAt: entry?.updatedAt || submitNowIso
      };
    });

    if (sId && eId && typeof navigator !== 'undefined' && navigator.onLine) {
      const pending = loadPendingAnswerQueue(sId, eId, attemptId);
      if (pending.length > 0) {
        await syncPendingAnswersToServer({
          studentId: sId,
          examId: eId,
          attemptId,
          items: pending,
          questionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current
        }).catch(() => {});
      }
    }

    let submitted = false;
    try {
      const res = await fetch('/api/student/submit-exam', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          attemptId,
          studentId: sId,
          isAutoExpire,
          finalAnswers: finalAnswersSnapshot
        })
      });

      const parsed = await parseSafeJsonResponse(res);
      const data = parsed.isJson ? parsed.data : null;

      if (parsed.isJson && parsed.ok && data?.success) {
        if (sId && eId) {
          clearPendingAnswerQueue(sId, eId, attemptId);
          try {
            localStorage.removeItem(activeAttemptKey(sId, eId));
          } catch {
            // ignore
          }
        }
        try {
          localStorage.removeItem(unloadKey(attemptId));
        } catch {
          // ignore
        }
        updateExistingAttemptId(null);

        const livePublish = data.publishResults !== false;
        const liveKkm = parseValidKkm(data.kkm) ?? parseValidKkm(studentSession?.exam?.kkm);
        onExamCompleted({
          student: studentSession?.student,
          exam: {
            ...studentSession?.exam,
            kkm: liveKkm,
            publishResults: livePublish
          },
          result: {
            ...data,
            kkm: liveKkm,
            attemptId: data.attemptId || attemptId,
            publishResults: livePublish
          },
          isAutoExpire
        });
        submitted = true;
        return;
      }
    } catch {
      // In static production or offline, continue to direct Firestore
    }

    if (!submitted) {
      try {
        const nowStr = new Date().toISOString();
        const examId = studentSession?.exam?.id;

        // 1. Fetch live exam configuration to get publishResults and KKM directly from Firestore
        let livePublishResults = true;
        let liveKkm: number | null = parseValidKkm(studentSession?.exam?.kkm);
        if (examId) {
          try {
            const exSnap = await getDoc(doc(db, 'exams', examId));
            if (exSnap.exists()) {
              const exData = exSnap.data();
              livePublishResults = exData.publishResults !== false;
              liveKkm = parseValidKkm(exData.kkm);
            }
          } catch (e) {
            console.warn('Could not read exam for publishResults, using session:', e);
            livePublishResults = studentSession?.exam?.publishResults !== false;
          }
        }

        // 2. Fetch question keys and weights from Firestore to grade accurately without hardcoding
        const gradingQuestions: QuestionData[] = [];
        for (const q of questions) {
          try {
            const qSnap = await getDoc(doc(db, 'questions', q.id));
            if (qSnap.exists()) {
              gradingQuestions.push({ id: qSnap.id, ...qSnap.data() } as QuestionData);
            } else {
              gradingQuestions.push(q as QuestionData);
            }
          } catch {
            gradingQuestions.push(q as QuestionData);
          }
        }

        // 3. Compute objective score, complex PGK, and check essay status
        const gradeResult = gradeExamAttempt(gradingQuestions, finalAnswersSnapshot);

        await updateDoc(doc(db, 'attempts', attemptId), {
          status: gradeResult.status,
          submittedAt: nowStr,
          answers: finalAnswersSnapshot,
          objectiveScore: gradeResult.objectiveScore,
          manualScore: gradeResult.manualScore,
          totalScore: gradeResult.totalScore,
          totalMaxWeight: gradeResult.totalMaxWeight,
          finalGrade: gradeResult.finalGrade,
          essayGraded: gradeResult.essayGraded,
          hasEssay: gradeResult.hasEssay,
          correctCount: gradeResult.correctCount,
          wrongCount: gradeResult.wrongCount,
          unansweredCount: gradeResult.unansweredCount,
          questionCount: gradeResult.questionCount,
          totalQuestions: gradeResult.questionCount,
          publishResults: livePublishResults,
          expiredReason: isAutoExpire ? 'WAKTU_HABIS' : null,
          connectionStatus: 'FINISHED',
          lastActivityAt: nowStr,
          lastActivityDescription: isAutoExpire
            ? 'Waktu ujian habis — jawaban dikumpulkan otomatis oleh sistem.'
            : 'Menyelesaikan dan mengumpulkan ujian.',
          updatedAt: nowStr
        });

        await recordMonitoringEvent({
          eventId: `submit_${attemptId}`,
          attemptId,
          studentId: studentSession?.student.id || '',
          studentNis: studentSession?.student.nis || '',
          studentName: studentSession?.student.name || 'Siswa',
          classId: studentSession?.student.classId,
          className: studentSession?.student.className,
          examId: examId || '',
          examTitle: studentSession?.exam?.title,
          subjectName: studentSession?.exam?.subjectName,
          activityType: 'EXAM_SUBMITTED',
          description: isAutoExpire
            ? 'Waktu ujian habis — dikumpulkan otomatis.'
            : 'Menyelesaikan dan mengumpulkan ujian.',
          isViolation: false,
          connectionStatus: 'FINISHED',
          answeredCount: gradeResult.questionCount - gradeResult.unansweredCount,
          occurredAt: nowStr
        });

        if (sId && eId) {
          clearPendingAnswerQueue(sId, eId, attemptId);
          try {
            localStorage.removeItem(activeAttemptKey(sId, eId));
            localStorage.removeItem(unloadKey(attemptId));
          } catch {
            // ignore
          }
        }
        updateExistingAttemptId(null);

        onExamCompleted({
          student: studentSession?.student,
          exam: {
            ...studentSession?.exam,
            kkm: liveKkm,
            publishResults: livePublishResults
          },
          result: {
            success: true,
            attemptId,
            kkm: liveKkm,
            status: gradeResult.status,
            essayGraded: gradeResult.essayGraded,
            hasEssay: gradeResult.hasEssay,
            objectiveScore: gradeResult.objectiveScore,
            manualScore: gradeResult.manualScore,
            totalScore: gradeResult.totalScore,
            totalMaxWeight: gradeResult.totalMaxWeight,
            finalGrade: livePublishResults ? gradeResult.finalGrade : null,
            publishResults: livePublishResults,
            correctCount: gradeResult.correctCount,
            wrongCount: gradeResult.wrongCount,
            unansweredCount: gradeResult.unansweredCount,
            questionCount: gradeResult.questionCount,
            submittedAt: nowStr
          },
          isAutoExpire
        });
      } catch (fsErr) {
        console.error('Final submit Firestore error:', fsErr);
        setSubmitError('Koneksi terputus saat mengumpulkan: Gagal terhubung ke server. Jawaban Anda tetap aman, silakan klik "Kumpulkan Ujian" kembali.');
        isSubmittingRef.current = false;
        setIsSubmitting(false);
        setExamState('EXAM_RUNNING');
      }
    }
  };

  // Count answered, unanswered, flagged
  const answeredCount = questions.filter(
    q => answers[q.id]?.answer && answers[q.id].answer.trim().length > 0
  ).length;
  const flaggedCount = questions.filter(q => answers[q.id]?.isFlagged).length;
  const unansweredCount = questions.length - answeredCount;

  // Keep refs synced for event listeners
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    answeredCountRef.current = answeredCount;
  }, [answeredCount]);

  // 5. Real-time Exam Monitoring Listeners (Visibility API, Pagehide/Refresh, Online/Offline, Heartbeat)
  useEffect(() => {
    if (examState !== 'EXAM_RUNNING' || !attemptId || !studentSession?.student || !studentSession?.exam) {
      return;
    }

    const student = studentSession.student;
    const exam = studentSession.exam;
    isSubmittingRef.current = false;
    isUnloadingRef.current = false;
    isAwayRef.current = false;

    try {
      localStorage.setItem(activeAttemptKey(student.id, exam.id), attemptId);
    } catch {
      // ignore
    }

    const baseInfo = {
      attemptId,
      studentId: student.id,
      studentNis: student.nis,
      studentName: student.name,
      classId: student.classId,
      className: student.className,
      examId: exam.id,
      examTitle: exam.title,
      subjectName: exam.subjectName
    };

    // Reconcile any lingering unload marker & flush queued offline events
    try {
      const rawUnload = localStorage.getItem(unloadKey(attemptId));
      if (rawUnload) {
        const parsed = JSON.parse(rawUnload);
        if (parsed?.event) {
          recordMonitoringEvent({
            ...parsed.event,
            connectionStatus: 'ONLINE'
          });
        }
        localStorage.removeItem(unloadKey(attemptId));
      }
    } catch {
      // ignore
    }
    flushMonitoringQueue(attemptId);

    // Log EXAM_STARTED (once per attemptId) or EXAM_RESUMED (without cheating flag)
    const startedStorageKey = `cbt_started_logged_${attemptId}`;
    let alreadyStarted = false;
    try {
      alreadyStarted = !!localStorage.getItem(startedStorageKey);
    } catch {
      // ignore
    }

    if (!sessionStartedLoggedRef.current) {
      sessionStartedLoggedRef.current = true;
      if (!alreadyStarted && !studentSession?.existingAttemptId) {
        try {
          localStorage.setItem(startedStorageKey, '1');
        } catch {
          // ignore
        }
        recordMonitoringEvent({
          ...baseInfo,
          eventId: `start_${attemptId}`,
          activityType: 'EXAM_STARTED',
          description: 'Siswa mulai mengerjakan ujian.',
          isViolation: false,
          connectionStatus: navigator.onLine ? 'ONLINE' : 'OFFLINE',
          questionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current
        });
      } else {
        try {
          localStorage.setItem(startedStorageKey, '1');
        } catch {
          // ignore
        }
        recordMonitoringEvent({
          ...baseInfo,
          eventId: createMonitoringEventId(attemptId, 'EXAM_RESUMED'),
          activityType: 'EXAM_RESUMED',
          description: 'Siswa login kembali dan melanjutkan ujian.',
          isViolation: false,
          connectionStatus: navigator.onLine ? 'ONLINE' : 'OFFLINE',
          questionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current
        });
      }
    }

    let tabSwitchTimer: ReturnType<typeof setTimeout> | null = null;
    let unloadResetTimer: ReturnType<typeof setTimeout> | null = null;

    const handleVisibilityChange = () => {
      if (isSubmittingRef.current) return;

      if (document.visibilityState === 'hidden') {
        if (isUnloadingRef.current || isAwayRef.current) return;

        if (tabSwitchTimer) clearTimeout(tabSwitchTimer);
        // Short 120ms guard avoids double-counting when beforeunload/pagehide also fires on reload/close
        tabSwitchTimer = setTimeout(() => {
          if (
            isSubmittingRef.current ||
            isUnloadingRef.current ||
            isAwayRef.current ||
            document.visibilityState !== 'hidden'
          ) {
            return;
          }
          const nowMs = Date.now();
          if (nowMs - lastViolationAtRef.current < 1500) return;

          lastViolationAtRef.current = nowMs;
          isAwayRef.current = true;

          recordMonitoringEvent({
            ...baseInfo,
            eventId: createMonitoringEventId(attemptId, 'TAB_SWITCH'),
            activityType: 'TAB_SWITCH',
            description: 'Berpindah ke tab browser lain.',
            isViolation: true,
            connectionStatus: navigator.onLine ? 'ONLINE' : 'OFFLINE',
            questionNumber: currentIndexRef.current + 1,
            answeredCount: answeredCountRef.current
          });
        }, 120);
      } else if (document.visibilityState === 'visible') {
        if (tabSwitchTimer) {
          clearTimeout(tabSwitchTimer);
          tabSwitchTimer = null;
        }
        if (isAwayRef.current) {
          isAwayRef.current = false;
          recordMonitoringEvent({
            ...baseInfo,
            eventId: createMonitoringEventId(attemptId, 'TAB_RETURN'),
            activityType: 'TAB_RETURN',
            description: 'Kembali ke halaman ujian.',
            isViolation: false,
            connectionStatus: navigator.onLine ? 'ONLINE' : 'OFFLINE',
            questionNumber: currentIndexRef.current + 1,
            answeredCount: answeredCountRef.current
          });
        }
      }
    };

    const handleUnloadOnce = () => {
      if (isSubmittingRef.current) return;

      if (tabSwitchTimer) {
        clearTimeout(tabSwitchTimer);
        tabSwitchTimer = null;
      }

      isUnloadingRef.current = true;
      if (unloadResetTimer) clearTimeout(unloadResetTimer);
      unloadResetTimer = setTimeout(() => {
        isUnloadingRef.current = false;
      }, 2500);

      // Persist any pending debounced text edits immediately and dispatch beacon
      const timers = textDebounceTimersRef.current;
      Object.keys(timers).forEach(qId => {
        if (timers[qId]) {
          clearTimeout(timers[qId]);
          delete timers[qId];
          const val = answersRef.current[qId];
          upsertPendingAnswer({
            attemptId,
            studentId: student.id,
            examId: exam.id,
            questionId: qId,
            answer: val?.answer || '',
            isFlagged: !!val?.isFlagged,
            clientUpdatedAt: val?.updatedAt || getServerSyncedIso()
          });
        }
      });

      const pendingItems = loadPendingAnswerQueue(student.id, exam.id, attemptId);
      if (pendingItems.length > 0) {
        sendUnloadAnswerBeacon({
          studentId: student.id,
          examId: exam.id,
          attemptId,
          items: pendingItems,
          questionNumber: currentIndexRef.current + 1
        });
      }

      const nowMs = Date.now();
      // Deduplicate beforeunload + pagehide firing for the exact same navigation/refresh
      if (nowMs - lastUnloadTsRef.current < 1500) return;
      lastUnloadTsRef.current = nowMs;

      // Accidental exit / browser close / computer shutdown must NOT be counted as cheating violation
      sendMonitoringUnloadBeacon({
        ...baseInfo,
        eventId: createMonitoringEventId(attemptId, 'PAGE_EXIT'),
        activityType: 'PAGE_EXIT',
        description: 'Sesi terputus atau keluar dari halaman ujian.',
        isViolation: false,
        connectionStatus: 'OFFLINE',
        questionNumber: currentIndexRef.current + 1,
        answeredCount: answeredCountRef.current,
        occurredAt: new Date(nowMs).toISOString()
      });
    };

    const handleOffline = () => {
      if (isSubmittingRef.current) return;
      setIsOnline(false);
      setSyncState('offline');
      recordMonitoringEvent({
        ...baseInfo,
        eventId: createMonitoringEventId(attemptId, 'CONNECTION_LOST'),
        activityType: 'CONNECTION_LOST',
        description: 'Koneksi internet terputus (offline).',
        isViolation: false,
        connectionStatus: 'OFFLINE',
        questionNumber: currentIndexRef.current + 1,
        answeredCount: answeredCountRef.current,
        occurredAt: new Date().toISOString()
      });
    };

    const handleOnline = () => {
      if (isSubmittingRef.current) return;
      setIsOnline(true);
      flushPendingAnswerQueue(attemptId);
      flushMonitoringQueue(attemptId).finally(() => {
        recordMonitoringEvent({
          ...baseInfo,
          eventId: createMonitoringEventId(attemptId, 'CONNECTION_RESTORED'),
          activityType: 'CONNECTION_RESTORED',
          description: 'Koneksi internet tersambung kembali (online).',
          isViolation: false,
          connectionStatus: 'ONLINE',
          questionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current,
          occurredAt: new Date().toISOString()
        });
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleUnloadOnce);
    window.addEventListener('pagehide', handleUnloadOnce);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    // Retry unsynced answers every 5 seconds while online
    const answerRetryInterval = setInterval(() => {
      if (isSubmittingRef.current) return;
      if (navigator.onLine) {
        const pending = loadPendingAnswerQueue(student.id, exam.id, attemptId);
        if (pending.length > 0) {
          flushPendingAnswerQueue(attemptId);
        }
      }
    }, 5000);

    // Lightweight heartbeat every 20 seconds while exam runs
    const heartbeatInterval = setInterval(() => {
      if (isSubmittingRef.current) return;
      if (navigator.onLine) {
        flushMonitoringQueue(attemptId);
        sendMonitoringHeartbeat({
          attemptId,
          studentId: student.id,
          currentQuestionNumber: currentIndexRef.current + 1,
          answeredCount: answeredCountRef.current,
          connectionStatus: 'ONLINE'
        });
      }
    }, 20000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleUnloadOnce);
      window.removeEventListener('pagehide', handleUnloadOnce);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      clearInterval(answerRetryInterval);
      clearInterval(heartbeatInterval);
      if (tabSwitchTimer) clearTimeout(tabSwitchTimer);
      if (unloadResetTimer) clearTimeout(unloadResetTimer);
    };
  }, [examState, attemptId, studentSession?.student?.id, studentSession?.exam?.id, flushPendingAnswerQueue]);

  // 6. Sync active question number smoothly & cache last index locally (server-aligned timestamp)
  useEffect(() => {
    if (examState !== 'EXAM_RUNNING' || !attemptId) return;
    if (studentSession?.student?.id && studentSession?.exam?.id) {
      cacheLastQuestionIndex(
        studentSession.student.id,
        studentSession.exam.id,
        attemptId,
        currentIndex,
        getServerSyncedNowMs()
      );
    }
    if (!navigator.onLine) return;
    const t = setTimeout(() => {
      sendMonitoringHeartbeat({
        attemptId,
        studentId: studentSession?.student?.id,
        currentQuestionNumber: currentIndex + 1,
        answeredCount: answeredCountRef.current,
        connectionStatus: 'ONLINE'
      });
    }, 500);
    return () => clearTimeout(t);
  }, [currentIndex, examState, attemptId, studentSession?.student?.id, studentSession?.exam?.id, getServerSyncedNowMs]);

  const currentQ = questions[currentIndex];

  // ----------------------------------------------------
  // SCREEN 0: AUTO-RESUME LOADING OVERLAY
  // ----------------------------------------------------
  if (examState === 'CONFIRMATION' && isResumingSession) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center px-4 py-12">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-8 sm:p-10 max-w-md w-full text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-900 text-amber-300 flex items-center justify-center mx-auto shadow-sm">
            <RefreshCw className="w-7 h-7 animate-spin" />
          </div>
          <h2 className="text-lg font-extrabold text-slate-900">
            Memulihkan Sesi Ujian Anda...
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Mengambil jawaban tersimpan, posisi nomor soal terakhir, dan sisa waktu dari server sekolah.
          </p>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // SCREEN 1: PRE-EXAM CONFIRMATION & INSTRUCTIONS
  // ----------------------------------------------------
  if (examState === 'CONFIRMATION') {
    return (
      <div className="max-w-3xl mx-auto py-10 px-4">
        <div className="bg-white rounded-3xl shadow-xl border border-slate-100 overflow-hidden">
          {/* Header */}
          <div className="bg-blue-900 text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-3 text-amber-300 text-xs font-bold uppercase tracking-wider mb-2">
                <Sparkles className="w-4 h-4" />
                <span>Konfirmasi Persiapan Ujian</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black">{toSafeText(studentSession?.exam?.title, 'Ujian CBT')}</h1>
              <p className="text-blue-200 text-sm mt-1">Mata Pelajaran: {toSafeText(studentSession?.exam?.subjectName, '-')}</p>
            </div>

            <button
              type="button"
              onClick={clearSelectedExam}
              disabled={isStartingExam}
              className="self-start px-3.5 py-2 rounded-xl bg-blue-800/80 hover:bg-blue-800 text-blue-100 hover:text-white text-xs font-bold border border-blue-700/70 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Ganti Mata Pelajaran</span>
            </button>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {/* Student Info Card */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Nama Peserta</span>
                <span className="text-base font-bold text-slate-900">{toSafeText(studentSession?.student?.name, 'Siswa')}</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Nomor Induk Siswa (NIS)</span>
                <span className="text-base font-bold text-slate-900 font-mono">{toSafeText(studentSession?.student?.nis, '-')}</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Kelas</span>
                <span className="text-base font-bold text-blue-900">{toSafeText(studentSession?.student?.className, 'Kelas')}</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Alokasi Waktu</span>
                <span className="text-base font-bold text-emerald-700">
                  {toSafeText(studentSession?.exam?.durationMinutes, '45')} Menit
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Jumlah Soal</span>
                <span className="text-base font-bold text-slate-900">
                  {studentSession?.exam?.questionCount ?? 0} Butir Soal
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">Nilai KKM</span>
                <span className="text-base font-bold text-blue-950">
                  {typeof studentSession?.exam?.kkm === 'number'
                    ? `≥ ${studentSession.exam.kkm}`
                    : 'Belum diatur'}
                </span>
              </div>
            </div>

            {/* Exam Instructions */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Petunjuk Pengerjaan Soal:</h3>
              <ul className="text-sm text-slate-600 space-y-2.5 list-disc list-inside bg-amber-50/50 p-4 rounded-2xl border border-amber-200/60 leading-relaxed">
                <li>Berdoalah kepada Tuhan Yang Maha Esa sebelum memulai mengerjakan soal.</li>
                <li>Waktu pengerjaan akan langsung berjalan otomatis saat tombol <strong>Mulai Ujian</strong> ditekan.</li>
                <li>Pilihlah salah satu jawaban yang paling tepat untuk soal pilihan ganda atau benar/salah.</li>
                <li>Jawabanmu tersimpan secara otomatis di server sekolah setiap kali memilih opsi.</li>
                <li>Jika merasa ragu-ragu dengan jawaban, kamu dapat menekan tombol <strong>Ragu-ragu</strong>.</li>
                <li>Pastikan semua soal telah terjawab sebelum menekan tombol <strong>Selesaikan Ujian</strong>.</li>
                <li>Dilarang berbuat curang, membuka tab lain, atau bertanya kepada teman.</li>
              </ul>
            </div>

            {/* Agreement Checkbox */}
            <div className={`p-4 rounded-2xl border-2 transition-all ${
              agreementWarning
                ? 'border-rose-400 bg-rose-50/70 ring-4 ring-rose-100'
                : agreedInstructions
                ? 'border-blue-900/40 bg-blue-50/60'
                : 'border-blue-900/10 bg-blue-50/30 hover:bg-blue-50/60'
            }`}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedInstructions}
                  onChange={e => {
                    setAgreedInstructions(e.target.checked);
                    if (e.target.checked) setAgreementWarning(null);
                  }}
                  className="w-5 h-5 mt-0.5 rounded-md text-blue-900 border-slate-300 focus:ring-blue-900 cursor-pointer"
                />
                <div className="flex-1">
                  <span className="text-sm font-semibold text-slate-800 leading-snug block">
                    Saya telah membaca dan memahami seluruh petunjuk ujian di atas, serta bersedia mengerjakan ujian ini secara mandiri dan jujur.
                  </span>
                  {agreementWarning && (
                    <div className="flex items-center gap-1.5 mt-2.5 text-xs font-bold text-rose-700 bg-white/80 p-2 rounded-xl border border-rose-200">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                      <span>{extractErrorMessage(agreementWarning, 'Harap setujui petunjuk ujian.')}</span>
                    </div>
                  )}
                </div>
              </label>
            </div>

            {/* Network / Confirmation Error Notice */}
            {confirmationError && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600" />
                <span className="flex-1">{extractErrorMessage(confirmationError, 'Terjadi kesalahan saat memulai ujian.')}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowLogoutModal(true)}
                disabled={isStartingExam}
                className="w-full sm:w-auto px-5 py-3 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <LogOut className="w-4 h-4" />
                <span>Batal & Keluar</span>
              </button>

              <button
                type="button"
                onClick={() => executeStartOrResumeExam({ isAutoResume: false })}
                disabled={isStartingExam || !isExamStillActive}
                className={`w-full sm:w-auto px-8 py-4 rounded-2xl font-bold text-base shadow-lg transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isStartingExam
                    ? 'bg-blue-800 text-white cursor-wait opacity-90'
                    : agreedInstructions
                    ? 'bg-blue-900 hover:bg-blue-800 active:bg-blue-950 text-white shadow-blue-900/25 hover:shadow-xl'
                    : 'bg-blue-900 hover:bg-blue-800 text-white shadow-blue-900/20'
                }`}
              >
                {isStartingExam ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin text-amber-300" />
                    <span>Memuat Ujian...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {studentSession?.existingAttemptId
                        ? 'Lanjutkan Ujian Sekarang'
                        : 'Mulai Kerjakan Ujian Sekarang'}
                    </span>
                    <ChevronRight className="w-5 h-5" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <ConfirmModal
          isOpen={showLogoutModal}
          title="Batalkan Ujian?"
          message="Apakah Anda yakin ingin keluar dan membatalkan persiapan ujian ini?"
          confirmLabel="Ya, Keluar"
          onConfirm={logoutStudent}
          onCancel={() => setShowLogoutModal(false)}
        />
      </div>
    );
  }

  // ----------------------------------------------------
  // SCREEN 2: ACTIVE EXAM EXECUTION
  // ----------------------------------------------------
  const isTimeCritical = secondsRemaining <= 60;
  const isTimeWarning = secondsRemaining <= 300 && !isTimeCritical;

  const fontClasses = {
    normal: 'text-base leading-relaxed',
    large: 'text-lg sm:text-xl leading-relaxed',
    huge: 'text-xl sm:text-2xl leading-relaxed'
  };

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Top Floating App Bar */}
      <header className="sticky top-0 z-40 bg-blue-950 text-white shadow-md border-b border-blue-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3">
          {/* Brand & Participant */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-800 flex items-center justify-center font-black text-amber-300 text-sm shrink-0 border border-blue-700">
              TR2
            </div>
            <div className="min-w-0">
              <div className="font-extrabold text-sm sm:text-base truncate tracking-tight">
                {toSafeText(studentSession?.student?.name, 'Siswa')}
              </div>
              <div className="text-xs text-blue-300 truncate">
                NIS: {toSafeText(studentSession?.student?.nis, '-')} • {toSafeText(studentSession?.student?.className, 'Kelas')}
              </div>
            </div>
          </div>

          {/* Center Title (hidden on small mobile) */}
          <div className="hidden md:block text-center min-w-0 flex-1 px-4">
            <div className="text-xs font-semibold text-blue-300 uppercase tracking-wider truncate">
              {toSafeText(studentSession?.exam?.subjectName, '-')}
            </div>
            <div className="text-sm font-bold text-white truncate">
              {toSafeText(studentSession?.exam?.title, 'Ujian CBT')}
            </div>
          </div>

          {/* Right Tools: Font size & Countdown Timer */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Font Size Selector */}
            <div className="hidden sm:flex items-center bg-blue-900/60 rounded-xl p-0.5 border border-blue-800">
              <button
                type="button"
                onClick={() => setFontSize('normal')}
                className={`px-2 py-1 text-xs font-bold rounded-lg transition-colors ${
                  fontSize === 'normal' ? 'bg-blue-700 text-white' : 'text-blue-300 hover:text-white'
                }`}
                title="Ukuran Font Normal"
              >
                A
              </button>
              <button
                type="button"
                onClick={() => setFontSize('large')}
                className={`px-2 py-1 text-xs font-bold rounded-lg transition-colors ${
                  fontSize === 'large' ? 'bg-blue-700 text-white' : 'text-blue-300 hover:text-white'
                }`}
                title="Ukuran Font Besar"
              >
                A+
              </button>
              <button
                type="button"
                onClick={() => setFontSize('huge')}
                className={`px-2 py-1 text-xs font-bold rounded-lg transition-colors ${
                  fontSize === 'huge' ? 'bg-blue-700 text-white' : 'text-blue-300 hover:text-white'
                }`}
                title="Ukuran Font Sangat Besar"
              >
                A++
              </button>
            </div>

            {/* Countdown Badge */}
            <div
              className={`flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl font-mono font-bold text-sm sm:text-base border transition-all ${
                isTimeCritical
                  ? 'bg-rose-600 text-white border-rose-500 animate-pulse'
                  : isTimeWarning
                  ? 'bg-amber-500 text-slate-950 border-amber-400 font-extrabold'
                  : 'bg-blue-900 text-amber-300 border-blue-800'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span>{formatTime(secondsRemaining)}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-4">
        {submitError && (
          <div className="p-3.5 sm:p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{extractErrorMessage(submitError, 'Gagal mengumpulkan ujian.')}</span>
            </div>
            <button
              type="button"
              onClick={() => setSubmitError(null)}
              className="text-rose-600 hover:text-rose-900 text-xs font-bold px-2 py-1 rounded-lg cursor-pointer shrink-0"
            >
              Tutup
            </button>
          </div>
        )}

        {(!isOnline || syncState === 'offline') && (
          <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5">
              <WifiOff className="w-5 h-5 text-amber-700 shrink-0" />
              <span>
                <strong>Koneksi terputus</strong> — Jawaban Anda sementara disimpan di perangkat
                {pendingSyncCount > 0 ? ` (${pendingSyncCount} jawaban menunggu sinkron)` : ''} dan akan dikirim otomatis ke server saat koneksi tersambung kembali.
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* LEFT 3 COLS: QUESTION BOX */}
          <div className="lg:col-span-3 space-y-4">
            {/* Question Card */}
            <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
              {/* Question Header */}
              <div className="p-4 sm:p-6 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-blue-900 text-white font-extrabold text-sm flex items-center justify-center">
                    {currentIndex + 1}
                  </span>
                  <div>
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
                      Soal Nomor {currentIndex + 1} dari {questions.length}
                    </span>
                    <span className="text-xs font-medium text-slate-700">
                      Tipe: {
                        currentQ?.type === 'COMPLEX_MULTIPLE_CHOICE'
                          ? 'Pilihan Ganda Kompleks (PGK)'
                          : currentQ?.type === 'MULTIPLE_CHOICE'
                          ? 'Pilihan Ganda'
                          : currentQ?.type === 'TRUE_FALSE'
                          ? 'Benar / Salah'
                          : currentQ?.type === 'MULTIPLE_TRUE_FALSE'
                          ? 'Multiple True / False'
                          : currentQ?.type === 'SHORT_ANSWER'
                          ? 'Isian Singkat'
                          : 'Uraian'
                      } • Bobot {currentQ?.weight} Poin
                    </span>
                  </div>
                </div>

                {/* Honest Server Autosave Status Pill */}
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  {syncState === 'saved' && (
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                      <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Jawaban tersimpan</span>
                    </span>
                  )}
                  {syncState === 'saving' && (
                    <span className="inline-flex items-center gap-1.5 text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-200">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>Menyimpan...</span>
                    </span>
                  )}
                  {syncState === 'offline' && (
                    <span className="inline-flex items-center gap-1.5 text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-300">
                      <WifiOff className="w-3.5 h-3.5 shrink-0" />
                      <span>Koneksi terputus</span>
                    </span>
                  )}
                  {syncState === 'retrying' && (
                    <button
                      type="button"
                      onClick={() => flushPendingAnswerQueue(attemptId)}
                      className="inline-flex items-center gap-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1 rounded-full border border-rose-200 cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Gagal menyimpan, mencoba kembali</span>
                    </button>
                  )}
                  {syncState === 'idle' && (
                    <span className="inline-flex items-center gap-1.5 text-slate-600 bg-slate-100 px-3 py-1 rounded-full border border-slate-200">
                      <CheckCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="hidden sm:inline">Auto-save aktif</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Question Body */}
              <div className="p-6 sm:p-8">
                {(currentQ?.imageUrl || currentQ?.driveFileId) && (
                  <div className="mb-6 max-h-72 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-center p-2">
                    <img
                      src={currentQ.imageUrl || `/api/drive/image/${currentQ.driveFileId}`}
                      alt="Ilustrasi Soal"
                      className="max-h-72 object-contain rounded-lg"
                      onError={(e) => {
                        if (currentQ?.driveFileId && !e.currentTarget.src.includes('googleusercontent.com')) {
                          e.currentTarget.src = `https://lh3.googleusercontent.com/d/${currentQ.driveFileId}=s1600`;
                        }
                      }}
                    />
                  </div>
                )}

                <div className={`font-semibold text-slate-900 mb-6 ${fontClasses[fontSize]}`}>
                  <FormattedContent content={currentQ?.questionText || ''} />
                </div>

                {/* PGK Instructions Banner */}
                {currentQ?.type === 'COMPLEX_MULTIPLE_CHOICE' && (
                  <div className="mb-6 p-4 rounded-2xl bg-purple-50 border border-purple-200/80 text-purple-950 flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-extrabold text-xs uppercase tracking-wider text-purple-700">Pilihan Ganda Kompleks</div>
                      <p className="text-xs sm:text-sm font-semibold text-purple-900 mt-0.5">Pilih semua jawaban yang benar (bisa lebih dari satu jawaban).</p>
                    </div>
                  </div>
                )}

                {/* Answer Options: PGK (Complex Multiple Choice with Checkboxes) */}
                {currentQ?.type === 'COMPLEX_MULTIPLE_CHOICE' && currentQ.options && (
                  <div className="space-y-3 mb-6">
                    {currentQ.options.map(opt => {
                      const rawAnswer = answers[currentQ.id]?.answer || '';
                      let selectedKeys: string[] = [];
                      if (rawAnswer) {
                        try {
                          const parsed = JSON.parse(rawAnswer);
                          if (Array.isArray(parsed)) selectedKeys = parsed;
                          else selectedKeys = rawAnswer.split(',').map(s => s.trim()).filter(Boolean);
                        } catch {
                          selectedKeys = rawAnswer.split(',').map(s => s.trim()).filter(Boolean);
                        }
                      }
                      const isSelected = selectedKeys.includes(opt.key);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleTogglePgkOption(opt.key)}
                          className={`w-full p-4 sm:p-5 rounded-2xl border-2 text-left transition-all flex items-start gap-4 cursor-pointer ${
                            isSelected
                              ? 'bg-purple-50/80 border-purple-700 ring-4 ring-purple-100 shadow-sm'
                              : 'bg-white border-slate-200 hover:border-purple-300 hover:bg-purple-50/20'
                          }`}
                        >
                          <div
                            className={`w-6 h-6 mt-0.5 rounded-lg border-2 flex items-center justify-center transition-all shrink-0 ${
                              isSelected
                                ? 'bg-purple-700 border-purple-700 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
                          </div>
                          <span
                            className={`w-8 h-8 rounded-xl font-bold text-xs shrink-0 flex items-center justify-center transition-colors ${
                              isSelected
                                ? 'bg-purple-200 text-purple-950 font-black'
                                : 'bg-slate-100 text-slate-700 border border-slate-300'
                            }`}
                          >
                            {opt.key}
                          </span>
                          <div className={`flex-1 pt-1 font-medium text-slate-800 ${fontClasses[fontSize]}`}>
                            <FormattedContent content={opt.text} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Answer Options: Standard Single Choice */}
                {currentQ?.type === 'MULTIPLE_CHOICE' && currentQ.options && (
                  <div className="space-y-3">
                    {currentQ.options.map(opt => {
                      const isSelected = answers[currentQ.id]?.answer === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleSelectOption(opt.key)}
                          className={`w-full p-4 sm:p-5 rounded-2xl border-2 text-left transition-all flex items-start gap-4 cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50/80 border-blue-700 ring-4 ring-blue-100 shadow-sm'
                              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                          }`}
                        >
                          <span
                            className={`w-9 h-9 rounded-xl font-bold text-sm shrink-0 flex items-center justify-center transition-colors ${
                              isSelected
                                ? 'bg-blue-900 text-white'
                                : 'bg-slate-100 text-slate-700 border border-slate-300'
                            }`}
                          >
                            {opt.key}
                          </span>
                          <div className={`flex-1 pt-1 font-medium text-slate-800 ${fontClasses[fontSize]}`}>
                            <FormattedContent content={opt.text} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* True/False Options */}
                {currentQ?.type === 'TRUE_FALSE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => handleSelectOption('TRUE')}
                      className={`p-5 rounded-2xl border-2 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-2 ${
                        answers[currentQ.id]?.answer === 'TRUE'
                          ? 'bg-emerald-50 border-emerald-600 ring-4 ring-emerald-100 shadow-sm'
                          : 'bg-white border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/20'
                      }`}
                    >
                      <span className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center text-lg">
                        ✓
                      </span>
                      <span className="text-lg font-bold text-slate-900">BENAR</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectOption('FALSE')}
                      className={`p-5 rounded-2xl border-2 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-2 ${
                        answers[currentQ.id]?.answer === 'FALSE'
                          ? 'bg-rose-50 border-rose-600 ring-4 ring-rose-100 shadow-sm'
                          : 'bg-white border-slate-200 hover:border-rose-300 hover:bg-rose-50/20'
                      }`}
                    >
                      <span className="w-10 h-10 rounded-full bg-rose-100 text-rose-800 font-bold flex items-center justify-center text-lg">
                        ✕
                      </span>
                      <span className="text-lg font-bold text-slate-900">SALAH</span>
                    </button>
                  </div>
                )}

                {/* Multiple True / False (Benar / Salah Majemuk per Pernyataan) */}
                {currentQ?.type === 'MULTIPLE_TRUE_FALSE' && currentQ.statements && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200 text-teal-950 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center shrink-0 font-bold text-xs">
                        TF
                      </div>
                      <div className="text-xs sm:text-sm font-semibold text-teal-950">
                        Tentukan pilihan <strong className="text-emerald-700">Benar</strong> atau <strong className="text-rose-700">Salah</strong> untuk setiap butir pernyataan di bawah ini secara mandiri.
                      </div>
                    </div>

                    <div className="space-y-3">
                      {currentQ.statements.map((stmt) => {
                        const rawAnswer = answers[currentQ.id]?.answer || '';
                        let currentMap: Record<string, string> = {};
                        if (rawAnswer) {
                          try {
                            const parsed = JSON.parse(rawAnswer);
                            if (typeof parsed === 'object' && parsed !== null) currentMap = parsed;
                          } catch {}
                        }
                        const currentChoice = currentMap[stmt.key]; // 'TRUE' | 'FALSE' | undefined

                        return (
                          <div
                            key={stmt.key}
                            className="p-4 sm:p-5 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-300 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs"
                          >
                            <div className="flex items-start gap-3.5 flex-1 min-w-0">
                              <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 font-bold text-xs shrink-0 flex items-center justify-center border border-slate-300 mt-0.5">
                                {stmt.key}
                              </span>
                              <div className={`flex-1 font-medium text-slate-800 ${fontClasses[fontSize]}`}>
                                <FormattedContent content={stmt.text} />
                              </div>
                            </div>

                            <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMultipleTrueFalseAnswer(stmt.key, 'TRUE')}
                                className={`px-4 py-2.5 rounded-xl border-2 font-bold text-xs sm:text-sm flex items-center gap-2 transition-all cursor-pointer ${
                                  currentChoice === 'TRUE'
                                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm ring-4 ring-emerald-100'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800'
                                }`}
                              >
                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${
                                  currentChoice === 'TRUE' ? 'bg-white text-emerald-700 font-black' : 'border border-slate-400'
                                }`}>
                                  ✓
                                </span>
                                <span>Benar (True)</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleMultipleTrueFalseAnswer(stmt.key, 'FALSE')}
                                className={`px-4 py-2.5 rounded-xl border-2 font-bold text-xs sm:text-sm flex items-center gap-2 transition-all cursor-pointer ${
                                  currentChoice === 'FALSE'
                                    ? 'bg-rose-600 border-rose-600 text-white shadow-sm ring-4 ring-rose-100'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-800'
                                }`}
                              >
                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${
                                  currentChoice === 'FALSE' ? 'bg-white text-rose-700 font-black' : 'border border-slate-400'
                                }`}>
                                  ✕
                                </span>
                                <span>Salah (False)</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Short Answer Input */}
                {currentQ?.type === 'SHORT_ANSWER' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
                      Ketikkan Jawaban Singkat Anda:
                    </label>
                    <input
                      type="text"
                      value={answers[currentQ.id]?.answer || ''}
                      onChange={e => handleEssayChange(e.target.value)}
                      onBlur={() => flushAllTextDebounces()}
                      placeholder="Ketik jawaban singkat di sini..."
                      className={`w-full p-4 rounded-2xl border-2 border-slate-200 focus:border-blue-900 focus:outline-none focus:ring-4 focus:ring-blue-100 transition-all font-sans placeholder:text-slate-400 ${fontClasses[fontSize]}`}
                    />
                    <div className="flex items-center justify-between text-xs text-slate-500 mt-2">
                      <span>Jawaban otomatis tersimpan saat Anda mengetik</span>
                    </div>
                  </div>
                )}

                {/* Essay Textarea */}
                {currentQ?.type === 'ESSAY' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
                      Ketikkan Jawaban Uraian Anda:
                    </label>
                    <textarea
                      rows={6}
                      value={answers[currentQ.id]?.answer || ''}
                      onChange={e => handleEssayChange(e.target.value)}
                      onBlur={() => flushAllTextDebounces()}
                      placeholder="Tuliskan jawaban Anda secara runtut dan jelas di sini..."
                      className={`w-full p-4 rounded-2xl border-2 border-slate-200 focus:border-blue-900 focus:outline-none focus:ring-4 focus:ring-blue-100 transition-all font-sans placeholder:text-slate-400 ${fontClasses[fontSize]}`}
                    />
                    <div className="flex items-center justify-between text-xs text-slate-500 mt-2">
                      <span>Jawaban otomatis tersimpan saat Anda mengetik</span>
                      <span>{(answers[currentQ.id]?.answer || '').length} Karakter</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Question Controls */}
              <div className="p-4 sm:p-6 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => handleNavigateQuestion(Math.max(0, currentIndex - 1))}
                  className="px-5 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-bold text-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Sebelumnya</span>
                </button>

                {/* Flag Checkbox Button */}
                <button
                  type="button"
                  onClick={handleToggleFlag}
                  className={`px-4 py-3 rounded-xl border text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    answers[currentQ?.id]?.isFlagged
                      ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-sm'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                  }`}
                >
                  <HelpCircle className="w-4 h-4" />
                  <span>{answers[currentQ?.id]?.isFlagged ? 'Ditandai Ragu-ragu' : 'Ragu-ragu'}</span>
                </button>

                {currentIndex < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => handleNavigateQuestion(Math.min(questions.length - 1, currentIndex + 1))}
                    className="px-6 py-3 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-sm transition-all shadow-md shadow-blue-900/20 flex items-center gap-2 cursor-pointer"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      flushAllTextDebounces();
                      setShowSubmitModal(true);
                    }}
                    className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition-all shadow-md shadow-emerald-600/25 flex items-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>Selesaikan Ujian</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT 1 COL: QUESTION PALETTE */}
          <div className="lg:col-span-1 space-y-4">
            <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 sticky top-20">
              <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100">
                <h3 className="font-extrabold text-slate-900 text-sm">Daftar Nomor Soal</h3>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {answeredCount}/{questions.length} Terjawab
                </span>
              </div>

              {/* Number Buttons Grid */}
              <div className="grid grid-cols-5 gap-2 max-h-72 overflow-y-auto pr-1">
                {questions.map((q, idx) => {
                  const ans = answers[q.id];
                  const isAnswered = ans?.answer && ans.answer.trim().length > 0;
                  const isFlagged = ans?.isFlagged;
                  const isCurrent = idx === currentIndex;

                  let btnStyle = 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'; // unanswered default

                  if (isFlagged) {
                    btnStyle = 'bg-amber-400 text-slate-950 border-amber-500 font-black shadow-xs';
                  } else if (isAnswered) {
                    btnStyle = 'bg-blue-900 text-white border-blue-950 font-bold';
                  }

                  if (isCurrent) {
                    btnStyle += ' ring-3 ring-blue-400 ring-offset-2';
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleNavigateQuestion(idx)}
                      className={`h-11 rounded-xl text-sm border font-mono transition-all flex items-center justify-center cursor-pointer ${btnStyle}`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Color Legend */}
              <div className="mt-5 pt-4 border-t border-slate-100 space-y-2 text-xs">
                <div className="flex items-center gap-2 text-slate-600">
                  <span className="w-3.5 h-3.5 rounded-md bg-blue-900 shrink-0" />
                  <span>Sudah Dijawab ({answeredCount})</span>
                </div>
                <div className="flex items-center gap-2 text-slate-600">
                  <span className="w-3.5 h-3.5 rounded-md bg-amber-400 shrink-0" />
                  <span>Ragu-ragu ({flaggedCount})</span>
                </div>
                <div className="flex items-center gap-2 text-slate-600">
                  <span className="w-3.5 h-3.5 rounded-md bg-slate-100 border border-slate-300 shrink-0" />
                  <span>Belum Dijawab ({unansweredCount})</span>
                </div>
              </div>

              {/* Finish Exam Button */}
              <div className="mt-6 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    flushAllTextDebounces();
                    setShowSubmitModal(true);
                  }}
                  className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Kumpulkan Ujian</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Confirmation Modal to Finish Exam */}
      <ConfirmModal
        isOpen={showSubmitModal}
        title="Selesaikan & Kumpulkan Ujian?"
        message={`Rekapitulasi pengerjaan Anda:
• Sudah Dijawab: ${answeredCount} soal
• Belum Dijawab: ${unansweredCount} soal
• Ditandai Ragu-ragu: ${flaggedCount} soal

${
  unansweredCount > 0
    ? `Peringatan: Masih ada ${unansweredCount} soal yang belum Anda jawab. Apakah Anda benar-benar yakin ingin mengumpulkan sekarang?`
    : 'Semua soal telah terjawab. Apakah Anda ingin mengakhiri ujian ini?'
}`}
        confirmLabel="Ya, Kumpulkan Ujian"
        cancelLabel="Kembali Mengerjakan"
        isDestructive={false}
        onConfirm={() => handleFinalSubmit(false)}
        onCancel={() => setShowSubmitModal(false)}
      />
    </div>
  );
};
