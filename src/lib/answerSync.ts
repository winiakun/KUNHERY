import { db } from './firebase';
import { doc, updateDoc } from 'firebase/firestore';
import { extractErrorMessage } from './adminAuth';

export interface PendingAnswerEntry {
  attemptId: string;
  studentId: string;
  examId: string;
  questionId: string;
  answer: string;
  isFlagged: boolean;
  clientUpdatedAt: string;
}

export type AnswerSyncState = 'idle' | 'saving' | 'saved' | 'offline' | 'retrying';

const answerQueueKey = (studentId: string, examId: string, attemptId: string) =>
  `cbt_answer_queue_${studentId}_${examId}_${attemptId}`;

const questionIndexKey = (studentId: string, examId: string, attemptId: string) =>
  `cbt_last_question_${studentId}_${examId}_${attemptId}`;

export function loadPendingAnswerQueue(
  studentId: string,
  examId: string,
  attemptId: string
): PendingAnswerEntry[] {
  if (!studentId || !examId || !attemptId) return [];
  try {
    const raw = localStorage.getItem(answerQueueKey(studentId, examId, attemptId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item: any) =>
        item &&
        item.attemptId === attemptId &&
        item.studentId === studentId &&
        item.examId === examId &&
        typeof item.questionId === 'string'
    );
  } catch {
    return [];
  }
}

export function savePendingAnswerQueue(
  studentId: string,
  examId: string,
  attemptId: string,
  items: PendingAnswerEntry[]
): void {
  if (!studentId || !examId || !attemptId) return;
  try {
    const key = answerQueueKey(studentId, examId, attemptId);
    if (items.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(items));
    }
  } catch {
    // ignore storage errors
  }
}

export function upsertPendingAnswer(entry: PendingAnswerEntry): PendingAnswerEntry[] {
  const queue = loadPendingAnswerQueue(entry.studentId, entry.examId, entry.attemptId);
  const idx = queue.findIndex(item => item.questionId === entry.questionId);
  if (idx >= 0) {
    // Keep whichever entry is strictly newer
    const existingTime = new Date(queue[idx].clientUpdatedAt || 0).getTime();
    const incomingTime = new Date(entry.clientUpdatedAt || 0).getTime();
    if (incomingTime >= existingTime) {
      queue[idx] = entry;
    }
  } else {
    queue.push(entry);
  }
  savePendingAnswerQueue(entry.studentId, entry.examId, entry.attemptId, queue);
  return queue;
}

export function removeSyncedPendingAnswers(
  studentId: string,
  examId: string,
  attemptId: string,
  syncedItems: PendingAnswerEntry[]
): PendingAnswerEntry[] {
  const current = loadPendingAnswerQueue(studentId, examId, attemptId);
  if (current.length === 0) return [];
  const syncedTimestamps = new Map<string, number>();
  syncedItems.forEach(item => {
    const ts = new Date(item.clientUpdatedAt || 0).getTime();
    const prev = syncedTimestamps.get(item.questionId) || 0;
    if (ts > prev) syncedTimestamps.set(item.questionId, ts);
  });

  // Only remove a queued entry if no newer edit happened while the request was in flight
  const remaining = current.filter(item => {
    const syncedTs = syncedTimestamps.get(item.questionId);
    if (!syncedTs) return true;
    const currentTs = new Date(item.clientUpdatedAt || 0).getTime();
    return currentTs > syncedTs;
  });

  savePendingAnswerQueue(studentId, examId, attemptId, remaining);
  return remaining;
}

export function clearPendingAnswerQueue(
  studentId: string,
  examId: string,
  attemptId: string
): void {
  if (!studentId || !examId || !attemptId) return;
  try {
    localStorage.removeItem(answerQueueKey(studentId, examId, attemptId));
    localStorage.removeItem(questionIndexKey(studentId, examId, attemptId));
  } catch {
    // ignore
  }
}

export function cacheLastQuestionIndex(
  studentId: string,
  examId: string,
  attemptId: string,
  index: number,
  timestampMs?: number
): void {
  if (!studentId || !examId || !attemptId) return;
  try {
    const safeTs = typeof timestampMs === 'number' && Number.isFinite(timestampMs) ? timestampMs : Date.now();
    localStorage.setItem(
      questionIndexKey(studentId, examId, attemptId),
      JSON.stringify({ index, updatedAt: safeTs })
    );
  } catch {
    // ignore
  }
}

export function getCachedLastQuestionState(
  studentId: string,
  examId: string,
  attemptId: string
): { index: number; updatedAt: number } | null {
  if (!studentId || !examId || !attemptId) return null;
  try {
    const raw = localStorage.getItem(questionIndexKey(studentId, examId, attemptId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.index === 'number' && parsed.index >= 0) {
      return {
        index: parsed.index,
        updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getCachedLastQuestionIndex(
  studentId: string,
  examId: string,
  attemptId: string
): number | null {
  const state = getCachedLastQuestionState(studentId, examId, attemptId);
  return state ? state.index : null;
}

export interface SyncBatchResult {
  ok: boolean;
  offline?: boolean;
  alreadySubmitted?: boolean;
  timeExpired?: boolean;
  error?: string;
  savedAt?: string;
  serverTime?: string;
}

export async function syncPendingAnswersToServer(params: {
  studentId: string;
  examId: string;
  attemptId: string;
  items: PendingAnswerEntry[];
  questionNumber: number;
  answeredCount: number;
}): Promise<SyncBatchResult> {
  const { studentId, examId, attemptId, items, questionNumber, answeredCount } = params;
  if (!attemptId || !studentId || items.length === 0) {
    return { ok: true };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, offline: true };
  }

  try {
    const res = await fetch('/api/student/save-answer', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        attemptId,
        studentId,
        examId,
        questionNumber,
        pendingAnswers: items.map(item => ({
          questionId: item.questionId,
          answer: item.answer,
          isFlagged: item.isFlagged,
          clientUpdatedAt: item.clientUpdatedAt
        }))
      })
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        removeSyncedPendingAnswers(studentId, examId, attemptId, items);
        return { ok: true, savedAt: data.savedAt, serverTime: data.serverTime };
      }
      if (data?.alreadySubmitted) {
        return { ok: false, alreadySubmitted: true, error: extractErrorMessage(data.error, 'Ujian sudah dikumpulkan.') };
      }
      if (data?.timeExpired) {
        return { ok: false, timeExpired: true, error: extractErrorMessage(data.error, 'Waktu ujian telah habis.') };
      }
      return {
        ok: false,
        error: extractErrorMessage(data?.error, `Server error (${res.status})`)
      };
    }
  } catch {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, offline: true };
    }
    // If API route unreachable (e.g. static deploy), try direct Firestore below
  }

  // Static deployment fallback: direct Firestore dot-notation update (only when online)
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, offline: true };
  }

  try {
    const nowIso = new Date().toISOString();
    const patch: Record<string, any> = {
      answeredCount,
      currentQuestionNumber: questionNumber,
      connectionStatus: 'ONLINE',
      lastHeartbeatAt: nowIso,
      updatedAt: nowIso
    };
    items.forEach(item => {
      patch[`answers.${item.questionId}`] = {
        questionId: item.questionId,
        answer: item.answer,
        isFlagged: item.isFlagged,
        updatedAt: item.clientUpdatedAt || nowIso
      };
    });
    await updateDoc(doc(db, 'attempts', attemptId), patch);
    removeSyncedPendingAnswers(studentId, examId, attemptId, items);
    return { ok: true, savedAt: nowIso };
  } catch (err: any) {
    return {
      ok: false,
      offline: typeof navigator !== 'undefined' && !navigator.onLine,
      error: err?.message || 'Gagal menyimpan ke server'
    };
  }
}

export function sendUnloadAnswerBeacon(params: {
  studentId: string;
  examId: string;
  attemptId: string;
  items: PendingAnswerEntry[];
  questionNumber: number;
}): void {
  if (!params.attemptId || !params.studentId || params.items.length === 0) return;
  try {
    const payload = JSON.stringify({
      attemptId: params.attemptId,
      studentId: params.studentId,
      examId: params.examId,
      questionNumber: params.questionNumber,
      pendingAnswers: params.items.map(item => ({
        questionId: item.questionId,
        answer: item.answer,
        isFlagged: item.isFlagged,
        clientUpdatedAt: item.clientUpdatedAt
      }))
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon('/api/student/save-answer', blob)) {
        return;
      }
    }
    fetch('/api/student/save-answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {
      // remains in localStorage queue for next resume
    });
  } catch {
    // ignore
  }
}
