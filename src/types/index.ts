/**
 * Data types and interfaces for CBT / E-UJIAN SDN TANJUNGREJO 2
 */

export type Role = 'ADMIN' | 'TEACHER' | 'STUDENT';

export type AdminTier = 'ADMIN_UTAMA' | 'ADMIN_KEDUA';

export type QuestionType =
  | 'MULTIPLE_CHOICE'
  | 'COMPLEX_MULTIPLE_CHOICE'
  | 'TRUE_FALSE'
  | 'MULTIPLE_TRUE_FALSE'
  | 'SHORT_ANSWER'
  | 'ESSAY';

export type PgkGradingMethod = 'ALL_OR_NOTHING' | 'PARTIAL_WITH_PENALTY' | 'POINTS_PER_OPTION';

export type ExamStatus = 'DRAFT' | 'SCHEDULED' | 'ONGOING' | 'FINISHED' | 'CANCELLED';

export type AttemptStatus = 'IN_PROGRESS' | 'SUBMITTED' | 'GRADED';

export interface AdminUser {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: Role;
  adminRole?: AdminTier;
  isActive?: boolean;
  isDefaultPassword: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface SecondaryAdminAccount {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  adminRole: 'ADMIN_KEDUA';
  isActive: boolean;
  isDefaultPassword: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface Student {
  id: string;
  nis: string;
  name: string;
  classId: string;
  className: string;
  gender: 'L' | 'P'; // Laki-laki | Perempuan
  password?: string;
  passwordHash?: string;
  displayPassword?: string | null;
  needsPasswordReset?: boolean;
  role?: Role;
  isActive: boolean;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SchoolClass {
  id: string;
  name: string; // e.g. "Kelas 6-A"
  gradeLevel: number; // 1 - 6
  academicYear: string; // e.g. "2024/2025"
  isActive: boolean;
  createdAt: string;
}

export interface Subject {
  id: string;
  code: string; // e.g. "MTK", "BIND", "IPAS"
  name: string; // e.g. "Matematika", "Bahasa Indonesia"
  isActive: boolean;
  createdAt: string;
}

export interface QuestionOption {
  key: string; // "A", "B", "C", "D"
  text: string;
  score?: number;
}

export interface StatementItem {
  id?: string;
  key: string; // "A", "B", "C", "D", ...
  text: string;
  correctAnswer: 'TRUE' | 'FALSE';
  score: number;
}

export interface Question {
  id: string;
  questionNumber?: number | string;
  subjectId: string;
  subjectName: string;
  gradeLevel: number; // 1 to 6
  type: QuestionType;
  questionText: string;
  options?: QuestionOption[]; // for MULTIPLE_CHOICE, COMPLEX_MULTIPLE_CHOICE, or TRUE_FALSE
  statements?: StatementItem[]; // for MULTIPLE_TRUE_FALSE
  imageUrl?: string;
  driveFileId?: string;
  weight: number; // default 10
  correctAnswer?: string; // "A", "B", "TRUE", "FALSE", or key idea for essay / short answer
  correctAnswers?: string[]; // for COMPLEX_MULTIPLE_CHOICE (PGK), e.g. ["A", "C"]
  acceptedAnswers?: string[]; // for SHORT_ANSWER variations
  rubric?: string; // for ESSAY scoring rubric
  pgkMethod?: PgkGradingMethod; // ALL_OR_NOTHING | PARTIAL_WITH_PENALTY | POINTS_PER_OPTION
  penaltyWrongChoice?: number; // deduction per wrong choice selected (default 0)
  optionWeights?: Record<string, number>; // for POINTS_PER_OPTION or custom option scores
  explanation?: string;
  status: 'ACTIVE' | 'INACTIVE';
  firestoreDocId?: string;
  storedId?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Exam {
  id: string;
  title: string;
  code: string;
  description: string;
  subjectId: string;
  subjectName: string;
  allowedClassIds: string[]; // class IDs eligible
  questionIds: string[]; // selected question IDs from question bank
  selectedQuestionIds?: string[]; // explicit alias for selected question IDs
  questionCount?: number;
  durationMinutes: number;
  token: string;
  isTokenActive: boolean;
  startTime: string; // ISO string
  endTime: string; // ISO string
  status: ExamStatus;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  publishResults: boolean;
  publishReview: boolean;
  maxAttempts: number;
  kkm?: number | null; // KKM per exam (0-100), optional for legacy exams
  totalWeight: number;
  createdAt: string;
  updatedAt?: string;
}

export interface StudentAnswer {
  questionId: string;
  answer: string;
  isFlagged?: boolean; // Ragu-ragu
  updatedAt: string;
}

export interface EssayFeedback {
  questionId: string;
  score: number;
  feedback?: string;
  gradedBy?: string;
  gradedAt?: string;
}

export interface Attempt {
  id: string;
  examId: string;
  examTitle: string;
  subjectName: string;
  studentId: string;
  studentNis: string;
  studentName: string;
  classId: string;
  className: string;
  startTime: string;
  deadlineTime: string;
  submittedAt?: string;
  status: AttemptStatus;
  answers: Record<string, StudentAnswer>; // questionId -> answer
  objectiveScore: number;
  manualScore: number;
  totalScore: number;
  totalMaxWeight?: number;
  finalGrade: number; // 0 - 100
  essayGraded: boolean;
  essayFeedbacks?: Record<string, EssayFeedback>;
  totalQuestions: number;
  answeredCount: number;
  correctCount?: number;
  wrongCount?: number;
  unansweredCount?: number;
  questionCount?: number;
  questionOrder?: string[];
  hasEssay?: boolean;
  expiredReason?: string;
  violationCount?: number;
  connectionStatus?: 'ONLINE' | 'OFFLINE' | 'FINISHED';
  lastHeartbeatAt?: string;
  currentQuestionNumber?: number;
  lastActivityAt?: string;
  lastActivityDescription?: string;
  updatedAt: string;
}

export type MonitoringActivityType =
  | 'EXAM_STARTED'
  | 'EXAM_RESUMED'
  | 'TAB_SWITCH'
  | 'TAB_RETURN'
  | 'PAGE_EXIT'
  | 'PAGE_REFRESH'
  | 'CONNECTION_LOST'
  | 'CONNECTION_RESTORED'
  | 'EXAM_SUBMITTED';

export interface MonitoringLog {
  id: string;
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
  violationIncrement: number;
  violationCountAfter: number;
  questionNumber?: number;
  answeredCount?: number;
  occurredAt: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  action: string;
  details: string;
  user: string;
  timestamp: string;
}

export interface SchoolSetting {
  id?: string;
  schoolName: string;
  schoolNpsn: string;
  schoolAddress: string;
  principalName: string;
  principalNip: string;
  academicYear: string;
  allowStudentReview: boolean;
  updatedAt: string;
}
