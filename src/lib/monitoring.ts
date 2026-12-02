import { db } from './firebase';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import type { MonitoringActivityType } from '../types';

export interface MonitoringEventPayload {
  eventId: string;
  attemptId: string;
  studentId: string;
  studentNis: string;
  studentName: string;
  classId?: string;
  className?: string;
  examId: string;
  examTitle?: string;
  subjectName?: string;
  activityType: MonitoringActivityType;
  description: string;
  isViolation: boolean;
  connectionStatus?: 'ONLINE' | 'OFFLINE' | 'FINISHED';
  questionNumber?: number;
  answeredCount?: number;
  occurredAt?: string;
  replaceExisting?: boolean;
}

const queueKey = (attemptId: string) => `cbt_monitoring_queue_${attemptId}`;
export const unloadKey = (attemptId: string) => `cbt_last_unload_${attemptId}`;
export const activeAttemptKey = (studentId: string, examId: string) =>
  `cbt_running_attempt_${studentId}_${examId}`;

export function sanitizeMonitoringEventId(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

export function createMonitoringEventId(attemptId: string, activityType: MonitoringActivityType): string {
  const rand = Math.random().toString(36).substring(2, 7);
  return sanitizeMonitoringEventId(`${attemptId}_${activityType}_${Date.now()}_${rand}`);
}

export function enqueueMonitoringEvent(evt: MonitoringEventPayload): void {
  try {
    const key = queueKey(evt.attemptId);
    const raw = localStorage.getItem(key);
    const list: MonitoringEventPayload[] = raw ? JSON.parse(raw) : [];
    const safeId = sanitizeMonitoringEventId(evt.eventId);
    const idx = list.findIndex(item => sanitizeMonitoringEventId(item.eventId) === safeId);
    if (idx >= 0) {
      if (evt.replaceExisting) {
        list[idx] = { ...list[idx], ...evt };
      }
    } else {
      list.push(evt);
    }
    localStorage.setItem(key, JSON.stringify(list.slice(-100)));
  } catch {
    // ignore storage errors
  }
}

async function writeMonitoringEventToFirestore(evt: MonitoringEventPayload): Promise<boolean> {
  const safeId = sanitizeMonitoringEventId(evt.eventId);
  const nowIso = new Date().toISOString();
  const occurredAt = evt.occurredAt || nowIso;

  try {
    const logRef = doc(db, 'monitoringLogs', safeId);
    const existingSnap = await getDoc(logRef);

    const attRef = doc(db, 'attempts', evt.attemptId);
    const attSnap = await getDoc(attRef);
    const attData = attSnap.exists() ? (attSnap.data() as any) : null;

    if (existingSnap.exists()) {
      if (evt.replaceExisting) {
        await setDoc(
          logRef,
          {
            activityType: evt.activityType,
            description: evt.description,
            updatedAt: nowIso
          },
          { merge: true }
        );
        if (attSnap.exists()) {
          await updateDoc(attRef, {
            lastActivityDescription: evt.description,
            updatedAt: nowIso
          });
        }
      }
      return true;
    }

    const prevViolations = Number(attData?.violationCount) || 0;
    const violationIncrement = evt.isViolation ? 1 : 0;
    const newViolationCount = prevViolations + violationIncrement;

    await setDoc(logRef, {
      id: safeId,
      eventId: safeId,
      attemptId: evt.attemptId,
      studentId: evt.studentId,
      studentNis: evt.studentNis,
      studentName: evt.studentName,
      classId: evt.classId || '',
      className: evt.className || '',
      examId: evt.examId,
      examTitle: evt.examTitle || '',
      subjectName: evt.subjectName || '',
      activityType: evt.activityType,
      description: evt.description,
      isViolation: evt.isViolation,
      violationIncrement,
      violationCountAfter: newViolationCount,
      questionNumber: evt.questionNumber ?? attData?.currentQuestionNumber ?? 1,
      answeredCount: evt.answeredCount ?? attData?.answeredCount ?? 0,
      occurredAt,
      createdAt: nowIso
    });

    if (attSnap.exists()) {
      const isFinished = attData?.status && attData.status !== 'IN_PROGRESS';
      let nextConn = evt.connectionStatus || attData?.connectionStatus || 'ONLINE';
      if (isFinished || evt.activityType === 'EXAM_SUBMITTED') {
        nextConn = 'FINISHED';
      } else if (evt.activityType === 'CONNECTION_LOST') {
        nextConn = 'OFFLINE';
      } else if (
        evt.activityType === 'CONNECTION_RESTORED' ||
        evt.activityType === 'TAB_RETURN' ||
        evt.activityType === 'EXAM_STARTED' ||
        evt.activityType === 'EXAM_RESUMED'
      ) {
        nextConn = 'ONLINE';
      }

      const patch: Record<string, any> = {
        violationCount: newViolationCount,
        connectionStatus: nextConn,
        lastActivityAt: occurredAt,
        lastActivityDescription: evt.description,
        updatedAt: nowIso
      };
      if (nextConn === 'ONLINE') {
        patch.lastHeartbeatAt = nowIso;
      }
      if (typeof evt.questionNumber === 'number') {
        patch.currentQuestionNumber = evt.questionNumber;
      }
      if (typeof evt.answeredCount === 'number') {
        patch.answeredCount = evt.answeredCount;
      }
      await updateDoc(attRef, patch);
    }

    return true;
  } catch (err) {
    console.warn('Firestore direct monitoring fallback error:', err);
    return false;
  }
}

export async function recordMonitoringEvent(evt: MonitoringEventPayload): Promise<boolean> {
  const payload: MonitoringEventPayload = {
    ...evt,
    eventId: sanitizeMonitoringEventId(evt.eventId),
    occurredAt: evt.occurredAt || new Date().toISOString()
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueMonitoringEvent(payload);
    return false;
  }

  try {
    const res = await fetch('/api/student/monitoring-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      keepalive: true
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      return true;
    }
  } catch {
    // Fallback to direct Firestore
  }

  const fsOk = await writeMonitoringEventToFirestore(payload);
  if (!fsOk) {
    enqueueMonitoringEvent(payload);
  }
  return fsOk;
}

export async function flushMonitoringQueue(attemptId: string): Promise<void> {
  if (!attemptId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const key = queueKey(attemptId);
  let queued: MonitoringEventPayload[] = [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) queued = parsed;
  } catch {
    return;
  }

  if (queued.length === 0) return;

  // Try batch upload via API first
  try {
    const res = await fetch('/api/student/monitoring-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ events: queued })
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      localStorage.removeItem(key);
      return;
    }
  } catch {
    // Fallback item by item to Firestore
  }

  const remaining: MonitoringEventPayload[] = [];
  for (const item of queued) {
    const ok = await writeMonitoringEventToFirestore(item);
    if (!ok) {
      remaining.push(item);
    }
  }

  try {
    if (remaining.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(remaining));
    }
  } catch {
    // ignore
  }
}

export function sendMonitoringUnloadBeacon(evt: MonitoringEventPayload): void {
  const payload: MonitoringEventPayload = {
    ...evt,
    eventId: sanitizeMonitoringEventId(evt.eventId),
    occurredAt: evt.occurredAt || new Date().toISOString()
  };

  try {
    localStorage.setItem(
      unloadKey(evt.attemptId),
      JSON.stringify({
        event: payload,
        ts: Date.now()
      })
    );
  } catch {
    // ignore
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const sent = navigator.sendBeacon('/api/student/monitoring-event', blob);
      if (sent) return;
    }
  } catch {
    // ignore
  }

  // Fallback queue + keepalive fetch
  enqueueMonitoringEvent(payload);
  try {
    fetch('/api/student/monitoring-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => {
      // ignore
    });
  } catch {
    // ignore
  }
}

export async function sendMonitoringHeartbeat(params: {
  attemptId: string;
  studentId?: string;
  currentQuestionNumber: number;
  answeredCount: number;
  connectionStatus?: 'ONLINE' | 'OFFLINE';
}): Promise<void> {
  if (!params.attemptId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  try {
    const res = await fetch('/api/student/monitoring-heartbeat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(params)
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      return;
    }
  } catch {
    // Fallback to direct Firestore
  }

  try {
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'attempts', params.attemptId), {
      lastHeartbeatAt: nowIso,
      connectionStatus: params.connectionStatus || 'ONLINE',
      currentQuestionNumber: params.currentQuestionNumber,
      answeredCount: params.answeredCount,
      updatedAt: nowIso
    });
  } catch {
    // Non-fatal
  }
}
