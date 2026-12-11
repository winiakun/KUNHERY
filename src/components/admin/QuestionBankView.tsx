import React, { useState, useEffect, useRef } from 'react';
import {
  collection,
  onSnapshot,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  doc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Question, Subject, QuestionType } from '../../types';
import { adminFetch, extractErrorMessage, parseSafeJsonResponse, toSafeText } from '../../lib/adminAuth';
import {
  Plus,
  Search,
  Filter,
  Upload,
  Download,
  Edit2,
  Trash2,
  Eye,
  CheckCircle,
  HelpCircle,
  Image as ImageIcon,
  FolderKanban,
  AlertCircle,
  X,
  Check,
  PlusCircle,
  MinusCircle,
  Sparkles,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  LayoutGrid,
  List
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { RichTextEditor } from './RichTextEditor';
import { FormattedContent } from '../common/FormattedContent';

interface OptionRow {
  key: string;
  text: string;
  score: number;
}

interface StatementRow {
  key: string;
  text: string;
  correctAnswer: 'TRUE' | 'FALSE';
  score: number;
}

interface QuestionBankViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const QuestionBankView: React.FC<QuestionBankViewProps> = ({ onShowToast }) => {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('ALL');
  const [selectedGrade, setSelectedGrade] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<string>('ALL');

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [questionToDelete, setQuestionToDelete] = useState<Question | null>(null);
  const [previewQuestion, setPreviewQuestion] = useState<Question | null>(null);

  // Bulk Import Modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importMode, setImportMode] = useState<'CSV' | 'JSON'>('CSV');
  const [importText, setImportText] = useState('');
  const [parsedImportRows, setParsedImportRows] = useState<any[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<any[]>([]);

  // Form State
  const [formQuestionNumber, setFormQuestionNumber] = useState<number | string>(1);
  const [formSubjectId, setFormSubjectId] = useState('');
  const [formGradeLevel, setFormGradeLevel] = useState<number>(6);
  const [formType, setFormType] = useState<QuestionType>('MULTIPLE_CHOICE');
  const [formQuestionText, setFormQuestionText] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formDriveFileId, setFormDriveFileId] = useState('');
  const [formWeight, setFormWeight] = useState<number>(5);
  const [formCorrectAnswer, setFormCorrectAnswer] = useState('B');
  const [formExplanation, setFormExplanation] = useState('');
  const [formAcceptedAnswers, setFormAcceptedAnswers] = useState('');
  const [formRubric, setFormRubric] = useState('');

  // Unified Options (A, B, C, D) with Rich Text and Scores
  const [formOptions, setFormOptions] = useState<OptionRow[]>([
    { key: 'A', text: '', score: 0 },
    { key: 'B', text: '', score: 5 },
    { key: 'C', text: '', score: 0 },
    { key: 'D', text: '', score: 0 }
  ]);

  // Multiple True / False Statements (Dynamic statements: A, B, C, D, etc.)
  const [formStatements, setFormStatements] = useState<StatementRow[]>([
    { key: 'A', text: '', correctAnswer: 'TRUE', score: 5 },
    { key: 'B', text: '', correctAnswer: 'FALSE', score: 5 }
  ]);

  // PGK (Pilihan Ganda Kompleks) Specific States
  const [formPgkCorrectAnswers, setFormPgkCorrectAnswers] = useState<string[]>(['B']);
  const [formPgkMethod, setFormPgkMethod] = useState<'ALL_OR_NOTHING' | 'PARTIAL_WITH_PENALTY' | 'POINTS_PER_OPTION'>('ALL_OR_NOTHING');
  const [formPgkPenalty, setFormPgkPenalty] = useState<number>(0);
  const [formPgkOptionWeights, setFormPgkOptionWeights] = useState<Record<string, number>>({});

  // Scroll ref for floating button
  const modalScrollRef = useRef<HTMLDivElement>(null);
  const scrollToTop = () => {
    if (modalScrollRef.current) {
      modalScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // View Mode & CBT Question Navigator State
  const [viewMode, setViewMode] = useState<'navigator' | 'list'>('navigator');
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [showInfoBanner, setShowInfoBanner] = useState(true);
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const hasRichContent = (html: unknown): boolean => {
    if (html === null || html === undefined) return false;
    const raw = String(html);
    if (/<img\b/i.test(raw)) return true;
    const plain = raw
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\u200B/g, '')
      .trim();
    return plain.length > 0;
  };

  const stripUndefined = <T,>(value: T): T => {
    if (Array.isArray(value)) {
      return value.map(item => stripUndefined(item)) as unknown as T;
    }
    if (value !== null && typeof value === 'object') {
      const cleaned: Record<string, any> = {};
      for (const [k, v] of Object.entries(value as Record<string, any>)) {
        if (v !== undefined) {
          cleaned[k] = stripUndefined(v);
        }
      }
      return cleaned as T;
    }
    return value;
  };

  // Pagination (for list mode)
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  useEffect(() => {
    // Initial sync between backend store and Firestore
    adminFetch('/api/admin/questions?sync=true').catch(() => {});

    const unsubQuestions = onSnapshot(
      collection(db, 'questions'),
      snap => {
        const list: Question[] = [];
        snap.forEach(d => {
          const data = d.data();
          list.push({
            ...data,
            id: d.id, // Primary permanent document ID
            firestoreDocId: d.id,
            storedId: data.id || d.id
          } as Question);
        });
        list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setQuestions(list);
      },
      async (err) => {
        console.warn('Firestore questions listener notice:', extractErrorMessage(err));
        try {
          const res = await adminFetch('/api/admin/questions');
          const parsed = await parseSafeJsonResponse(res);
          if (parsed.isJson && parsed.ok && parsed.data?.success && Array.isArray(parsed.data?.questions)) {
            setQuestions(parsed.data.questions);
          }
        } catch (apiErr) {
          console.error('Error fetching questions from server API:', apiErr);
        }
      }
    );

    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      snap => {
        const list: Subject[] = [];
        snap.forEach(d => {
          const dData = d.data() || {};
          list.push({
            id: d.id,
            ...dData,
            name: toSafeText(dData.name, 'Mata Pelajaran')
          } as Subject);
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setSubjects(list);
      },
      err => handleFirestoreError(err, OperationType.GET, 'subjects')
    );

    return () => {
      unsubQuestions();
      unsubSubjects();
    };
  }, []);

  // Ensure default subject is selected when subjects load after modal opens
  useEffect(() => {
    if (showAddEditModal && !editingQuestion && !formSubjectId && subjects.length > 0) {
      const preferred =
        selectedSubjectId !== 'ALL' && subjects.some(s => s.id === selectedSubjectId)
          ? selectedSubjectId
          : subjects[0].id;
      setFormSubjectId(preferred);
    }
  }, [showAddEditModal, editingQuestion, formSubjectId, subjects, selectedSubjectId]);

  const openAddModal = () => {
    const defaultSubId =
      selectedSubjectId !== 'ALL' && subjects.some(s => s.id === selectedSubjectId)
        ? selectedSubjectId
        : (subjects[0]?.id || '');

    setEditingQuestion(null);
    setFormQuestionNumber(questions.length + 1);
    setFormSubjectId(defaultSubId);
    setFormGradeLevel(6);
    setFormType('MULTIPLE_CHOICE');
    setFormQuestionText('');
    setFormImageUrl('');
    setFormDriveFileId('');
    setFormWeight(5);
    setFormCorrectAnswer('B');
    setFormExplanation('');
    setFormAcceptedAnswers('');
    setFormRubric('');

    setFormOptions([
      { key: 'A', text: '', score: 0 },
      { key: 'B', text: '', score: 5 },
      { key: 'C', text: '', score: 0 },
      { key: 'D', text: '', score: 0 }
    ]);
    setFormStatements([
      { key: 'A', text: '', correctAnswer: 'TRUE', score: 5 },
      { key: 'B', text: '', correctAnswer: 'FALSE', score: 5 }
    ]);
    setFormPgkCorrectAnswers(['B']);
    setFormPgkMethod('ALL_OR_NOTHING');
    setFormPgkPenalty(0);
    setFormPgkOptionWeights({});
    setShowAddEditModal(true);
  };

  const openEditModal = (q: Question) => {
    setEditingQuestion(q);
    setFormQuestionNumber(q.questionNumber ?? (questions.findIndex(item => item.id === q.id) + 1));
    setFormSubjectId(q.subjectId);
    setFormGradeLevel(q.gradeLevel || 6);
    setFormType(q.type);
    setFormQuestionText(q.questionText || '');
    setFormImageUrl(q.imageUrl || '');
    setFormDriveFileId(q.driveFileId || '');
    setFormWeight(q.weight || 5);
    setFormExplanation(q.explanation || '');
    setFormAcceptedAnswers(q.acceptedAnswers ? q.acceptedAnswers.join(', ') : '');
    setFormRubric(q.rubric || '');

    if (q.type === 'MULTIPLE_CHOICE') {
      const qCorrect = (q.correctAnswer || 'A').toUpperCase();
      setFormCorrectAnswer(qCorrect);
      const rawOpts = q.options && q.options.length > 0 ? q.options : [
        { key: 'A', text: '' },
        { key: 'B', text: '' },
        { key: 'C', text: '' },
        { key: 'D', text: '' }
      ];
      setFormOptions(rawOpts.map(o => ({
        key: o.key,
        text: o.text || '',
        score: typeof o.score === 'number'
          ? o.score
          : (q.optionWeights?.[o.key] ?? (o.key === qCorrect ? (q.weight || 5) : 0))
      })));
    } else if (q.type === 'COMPLEX_MULTIPLE_CHOICE') {
      const rawOpts = q.options && q.options.length >= 2 ? q.options : [
        { key: 'A', text: '' },
        { key: 'B', text: '' },
        { key: 'C', text: '' },
        { key: 'D', text: '' }
      ];
      const parsedCorrect = q.correctAnswers || (q.correctAnswer ? q.correctAnswer.split(',').map(s => s.trim().toUpperCase()) : ['A']);
      setFormPgkCorrectAnswers(parsedCorrect);
      setFormPgkMethod(q.pgkMethod || 'ALL_OR_NOTHING');
      setFormPgkPenalty(q.penaltyWrongChoice || 0);
      setFormPgkOptionWeights(q.optionWeights || {});
      setFormOptions(rawOpts.map(o => ({
        key: o.key,
        text: o.text || '',
        score: typeof o.score === 'number'
          ? o.score
          : (q.optionWeights?.[o.key] ?? (parsedCorrect.includes(o.key) ? (q.weight || 5) : 0))
      })));
    } else if (q.type === 'MULTIPLE_TRUE_FALSE') {
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const rawStmts = q.statements && q.statements.length > 0 ? q.statements : [
        { key: 'A', text: '', correctAnswer: 'TRUE' as const, score: 5 },
        { key: 'B', text: '', correctAnswer: 'FALSE' as const, score: 5 }
      ];
      setFormStatements(rawStmts.map((s, idx) => ({
        key: s.key || letters[idx] || `S${idx + 1}`,
        text: s.text || '',
        correctAnswer: (s.correctAnswer === 'FALSE' ? 'FALSE' : 'TRUE') as 'TRUE' | 'FALSE',
        score: typeof s.score === 'number' ? s.score : 5
      })));
      setFormOptions([]);
    } else if (q.type === 'TRUE_FALSE') {
      const qCorrect = (q.correctAnswer || 'TRUE').toUpperCase();
      setFormCorrectAnswer(qCorrect);
      setFormOptions([
        { key: 'TRUE', text: 'Benar', score: qCorrect === 'TRUE' ? (q.weight || 5) : 0 },
        { key: 'FALSE', text: 'Salah', score: qCorrect === 'FALSE' ? (q.weight || 5) : 0 }
      ]);
    } else if (q.type === 'SHORT_ANSWER') {
      setFormCorrectAnswer(q.correctAnswer || '');
      setFormOptions([]);
    } else {
      setFormCorrectAnswer(q.correctAnswer || '');
      setFormOptions([]);
    }

    setShowAddEditModal(true);
  };

  const handleSelectRadioKey = (key: string) => {
    setFormCorrectAnswer(key);
    const weightNum = Number(formWeight) || 5;
    setFormOptions(prev => prev.map(opt => ({
      ...opt,
      score: opt.key === key ? weightNum : 0
    })));
  };

  const handleTogglePgkKey = (key: string) => {
    setFormPgkCorrectAnswers(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key].sort()
    );
  };

  const handleUpdateOptionText = (index: number, text: string) => {
    setFormOptions(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], text };
      return copy;
    });
  };

  const handleUpdateOptionScore = (index: number, score: number) => {
    setFormOptions(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], score: Math.max(0, score) };
      return copy;
    });
  };

  const handleAddOption = () => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const nextKey = letters[formOptions.length] || `OPT${formOptions.length + 1}`;
    setFormOptions(prev => [...prev, { key: nextKey, text: '', score: 0 }]);
  };

  const handleRemoveOption = (indexToRemove: number) => {
    if (formOptions.length <= 2) {
      onShowToast('Soal harus memiliki minimal 2 pilihan jawaban', 'warning');
      return;
    }
    const removedKey = formOptions[indexToRemove].key;
    const remaining = formOptions.filter((_, idx) => idx !== indexToRemove);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const rekeyed = remaining.map((opt, idx) => ({
      key: letters[idx] || `OPT${idx + 1}`,
      text: opt.text,
      score: opt.score
    }));
    setFormOptions(rekeyed);
    if (formCorrectAnswer === removedKey) {
      setFormCorrectAnswer(rekeyed[0]?.key || 'A');
    }
    setFormPgkCorrectAnswers(prev => prev.filter(k => k !== removedKey));
  };

  // Multiple True / False Handlers
  const handleAddStatement = () => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const nextKey = letters[formStatements.length] || `S${formStatements.length + 1}`;
    setFormStatements(prev => {
      const next = [...prev, { key: nextKey, text: '', correctAnswer: 'TRUE' as const, score: 5 }];
      const totalScore = next.reduce((sum, s) => sum + (Number(s.score) || 0), 0);
      setFormWeight(totalScore);
      return next;
    });
  };

  const handleRemoveStatement = (indexToRemove: number) => {
    if (formStatements.length <= 1) {
      onShowToast('Soal harus memiliki minimal 1 pernyataan', 'warning');
      return;
    }
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    setFormStatements(prev => {
      const remaining = prev.filter((_, idx) => idx !== indexToRemove);
      const rekeyed = remaining.map((s, idx) => ({
        ...s,
        key: letters[idx] || `S${idx + 1}`
      }));
      const totalScore = rekeyed.reduce((sum, s) => sum + (Number(s.score) || 0), 0);
      setFormWeight(totalScore);
      return rekeyed;
    });
  };

  const handleUpdateStatementText = (index: number, text: string) => {
    setFormStatements(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], text };
      return copy;
    });
  };

  const handleUpdateStatementKey = (index: number, correctAnswer: 'TRUE' | 'FALSE') => {
    setFormStatements(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], correctAnswer };
      return copy;
    });
  };

  const handleUpdateStatementScore = (index: number, score: number) => {
    setFormStatements(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], score: Math.max(0, score) };
      const totalScore = copy.reduce((sum, s) => sum + (Number(s.score) || 0), 0);
      setFormWeight(totalScore);
      return copy;
    });
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!formSubjectId) {
      onShowToast(
        subjects.length === 0
          ? 'Belum ada mata pelajaran. Tambahkan mata pelajaran terlebih dahulu di menu Mata Pelajaran.'
          : 'Harap pilih mata pelajaran terlebih dahulu',
        'error'
      );
      return;
    }

    if (!hasRichContent(formQuestionText)) {
      onShowToast('Harap isi uraian teks atau gambar pertanyaan', 'error');
      return;
    }

    if (formType !== 'MULTIPLE_TRUE_FALSE') {
      const weightNum = Number(formWeight);
      if (!Number.isFinite(weightNum) || weightNum <= 0) {
        onShowToast('Bobot nilai harus berupa angka valid dan lebih dari 0', 'error');
        return;
      }
    }

    const currentSub = subjects.find(s => s.id === formSubjectId);
    const subjectName = currentSub ? currentSub.name : 'Mata Pelajaran';

    const payload: Record<string, any> = {
      subjectId: formSubjectId,
      subjectName,
      gradeLevel: Number(formGradeLevel) || 6,
      type: formType,
      questionText: formQuestionText.trim(),
      imageUrl: formImageUrl.trim() || '',
      weight: Number(formWeight) || 5,
      explanation: formExplanation.trim() || '',
      status: 'ACTIVE',
      updatedAt: new Date().toISOString()
    };

    const trimmedQNum = String(formQuestionNumber ?? '').trim();
    if (trimmedQNum) {
      payload.questionNumber = trimmedQNum;
    }
    const trimmedDriveId = formDriveFileId.trim();
    if (trimmedDriveId) {
      payload.driveFileId = trimmedDriveId;
    }

    if (formType === 'MULTIPLE_CHOICE') {
      const validOptions = formOptions.filter(o => hasRichContent(o.text));
      if (validOptions.length < 2) {
        onShowToast('Pilihan ganda harus memiliki minimal 2 pilihan jawaban yang terisi', 'error');
        return;
      }
      const chosenKey = formCorrectAnswer.trim().toUpperCase();
      const chosenOpt = formOptions.find(o => o.key === chosenKey);
      if (!chosenKey || !chosenOpt) {
        onShowToast('Harap pilih salah satu kunci jawaban pilihan ganda', 'error');
        return;
      }
      if (!hasRichContent(chosenOpt.text)) {
        onShowToast(`Opsi kunci jawaban (${chosenKey}) masih kosong, harap isi uraian jawabannya`, 'error');
        return;
      }

      payload.options = formOptions.map(o => ({
        key: o.key,
        text: o.text.trim(),
        score: Number(o.score) || 0
      }));
      payload.correctAnswer = chosenKey;
      const optionWeights: Record<string, number> = {};
      formOptions.forEach(o => {
        optionWeights[o.key] = Number(o.score) || 0;
      });
      payload.optionWeights = optionWeights;
    } else if (formType === 'COMPLEX_MULTIPLE_CHOICE') {
      const validOptions = formOptions.filter(o => hasRichContent(o.text));
      if (validOptions.length < 2) {
        onShowToast('Soal PGK harus memiliki minimal 2 pilihan jawaban yang terisi', 'error');
        return;
      }
      if (formPgkCorrectAnswers.length === 0) {
        onShowToast('Harap tetapkan minimal satu jawaban benar untuk soal PGK', 'error');
        return;
      }
      for (const k of formPgkCorrectAnswers) {
        const opt = formOptions.find(o => o.key === k);
        if (!opt || !hasRichContent(opt.text)) {
          onShowToast(`Opsi kunci jawaban PGK (${k}) belum diisi teks jawabannya`, 'error');
          return;
        }
      }

      payload.options = formOptions.map(o => ({
        key: o.key,
        text: o.text.trim(),
        score: Number(o.score) || 0
      }));
      payload.correctAnswers = formPgkCorrectAnswers;
      payload.correctAnswer = formPgkCorrectAnswers.join(', ');
      payload.pgkMethod = formPgkMethod;
      payload.penaltyWrongChoice = Math.max(0, Number(formPgkPenalty) || 0);
      const optionWeights: Record<string, number> = {};
      formOptions.forEach(o => {
        optionWeights[o.key] = Number(o.score) || 0;
      });
      payload.optionWeights = optionWeights;
    } else if (formType === 'MULTIPLE_TRUE_FALSE') {
      if (formStatements.length === 0) {
        onShowToast('Multiple True / False harus memiliki minimal 1 pernyataan', 'error');
        return;
      }
      for (let i = 0; i < formStatements.length; i++) {
        const stmt = formStatements[i];
        if (!hasRichContent(stmt.text)) {
          onShowToast(`Pernyataan ${stmt.key} belum memiliki uraian teks`, 'error');
          return;
        }
        if (Number(stmt.score) <= 0 || !Number.isFinite(Number(stmt.score))) {
          onShowToast(`Skor untuk pernyataan ${stmt.key} harus lebih dari 0`, 'error');
          return;
        }
      }

      payload.statements = formStatements.map(s => ({
        key: s.key,
        text: s.text.trim(),
        correctAnswer: s.correctAnswer,
        score: Number(s.score) || 0
      }));
      const totalScore = formStatements.reduce((sum, s) => sum + (Number(s.score) || 0), 0);
      payload.weight = totalScore;
      payload.correctAnswer = formStatements.map(s => `${s.key}: ${s.correctAnswer === 'TRUE' ? 'Benar' : 'Salah'}`).join(', ');
    } else if (formType === 'TRUE_FALSE') {
      const tfKey = formCorrectAnswer.trim().toUpperCase() === 'FALSE' ? 'FALSE' : 'TRUE';
      const weightNum = Number(formWeight) || 5;
      const tfOptions =
        formOptions.length >= 2 && formOptions.some(o => o.key === 'TRUE')
          ? formOptions.slice(0, 2).map(o => ({
              key: o.key,
              text: o.text.trim() || (o.key === 'TRUE' ? 'Benar' : 'Salah'),
              score: Number.isFinite(Number(o.score)) ? Math.max(0, Number(o.score)) : (o.key === tfKey ? weightNum : 0)
            }))
          : [
              { key: 'TRUE', text: 'Benar', score: tfKey === 'TRUE' ? weightNum : 0 },
              { key: 'FALSE', text: 'Salah', score: tfKey === 'FALSE' ? weightNum : 0 }
            ];
      payload.options = tfOptions;
      payload.correctAnswer = tfKey;
      const optionWeights: Record<string, number> = {};
      tfOptions.forEach(o => {
        optionWeights[o.key] = Number(o.score) || 0;
      });
      payload.optionWeights = optionWeights;
    } else if (formType === 'SHORT_ANSWER') {
      const primaryKey = formCorrectAnswer.trim();
      if (!primaryKey) {
        onShowToast('Harap isi kunci jawaban teks utama untuk soal Isian Singkat', 'error');
        return;
      }
      payload.correctAnswer = primaryKey;
      const acceptedList = formAcceptedAnswers
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      payload.acceptedAnswers = acceptedList;
    } else if (formType === 'ESSAY') {
      const rubricText = (formRubric || formCorrectAnswer).trim();
      if (!rubricText) {
        onShowToast('Harap isi pedoman penskoran / rubrik koreksi untuk soal Uraian', 'error');
        return;
      }
      payload.correctAnswer = formCorrectAnswer.trim() || rubricText;
      payload.rubric = rubricText;
    }

    setIsSaving(true);
    try {
      if (editingQuestion) {
        const targetId = editingQuestion.id;
        const cleanUpdatePayload = stripUndefined({
          ...payload,
          id: targetId,
          firestoreDocId: targetId,
          storedId: targetId
        });

        let apiHandledJson = false;
        let firestoreSyncedOnServer = false;
        let savedQuestion: Question | null = null;

        try {
          const res = await adminFetch('/api/admin/questions', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(cleanUpdatePayload)
          });
          const parsed = await parseSafeJsonResponse(res);

          if (parsed.isJson && parsed.data && typeof parsed.data === 'object') {
            apiHandledJson = true;
            const data = parsed.data;
            if (!parsed.ok || data.success !== true) {
              throw new Error(extractErrorMessage(data?.error || data?.message || parsed.errorMessage, `Server menolak pembaruan soal (HTTP ${res.status})`));
            }
            firestoreSyncedOnServer = data.firestoreSynced === true;
            if (data.question) {
              savedQuestion = data.question as Question;
            }
          }
        } catch (apiErr: any) {
          if (apiHandledJson) {
            throw apiErr;
          }
          console.warn('API update notice, continuing with direct Firestore update:', extractErrorMessage(apiErr));
        }

        let clientFirestoreSuccess = false;
        let clientFirestoreError: any = null;
        if (!apiHandledJson || !firestoreSyncedOnServer) {
          try {
            await setDoc(doc(db, 'questions', targetId), cleanUpdatePayload, { merge: true });
            clientFirestoreSuccess = true;
          } catch (fbErr: any) {
            clientFirestoreError = fbErr;
            console.warn('Firestore setDoc(merge) notice on edit:', extractErrorMessage(fbErr));
          }
        }

        if (!apiHandledJson && !clientFirestoreSuccess) {
          throw new Error(extractErrorMessage(clientFirestoreError, 'Gagal memperbarui soal ke database Firestore.'));
        }

        const mergedLocal = (savedQuestion || { ...editingQuestion, ...cleanUpdatePayload, id: targetId }) as Question;
        setQuestions(prev => prev.map(q => (q.id === targetId ? mergedLocal : q)));
        onShowToast('Soal berhasil diperbarui', 'success');
        setShowAddEditModal(false);

        if (apiHandledJson) {
          try {
            const refreshRes = await adminFetch('/api/admin/questions', { headers: { Accept: 'application/json' } });
            const refreshParsed = await parseSafeJsonResponse(refreshRes);
            if (refreshParsed.isJson && refreshParsed.ok && refreshParsed.data?.success && Array.isArray(refreshParsed.data.questions)) {
              setQuestions(refreshParsed.data.questions);
            }
          } catch {
            // ignore background refresh
          }
        }
      } else {
        const newId = 'q-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
        const newPayload = stripUndefined({
          ...payload,
          id: newId,
          firestoreDocId: newId,
          storedId: newId,
          createdAt: new Date().toISOString()
        });

        let apiHandledJson = false;
        let firestoreSyncedOnServer = false;
        let savedQuestion: Question | null = null;

        // 1. Save to backend server store (+ Firestore sync)
        try {
          const res = await adminFetch('/api/admin/questions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(newPayload)
          });
          const parsed = await parseSafeJsonResponse(res);

          if (parsed.isJson && parsed.data && typeof parsed.data === 'object') {
            apiHandledJson = true;
            const data = parsed.data;
            if (!parsed.ok || data.success !== true) {
              throw new Error(extractErrorMessage(data?.error || data?.message || parsed.errorMessage, `Server menolak penambahan soal (HTTP ${res.status})`));
            }
            firestoreSyncedOnServer = data.firestoreSynced === true;
            if (data.question) {
              savedQuestion = data.question as Question;
            }
          }
        } catch (apiErr: any) {
          if (apiHandledJson) {
            throw apiErr;
          }
          console.warn('API save notice, falling back to direct Firestore:', extractErrorMessage(apiErr));
        }

        // 2. Ensure Firestore document exists (authoritative when API is static or server Firestore write failed)
        let clientFirestoreSuccess = false;
        let clientFirestoreError: any = null;
        if (!apiHandledJson || !firestoreSyncedOnServer) {
          try {
            await setDoc(doc(db, 'questions', newId), newPayload);
            clientFirestoreSuccess = true;
          } catch (fbErr: any) {
            clientFirestoreError = fbErr;
            console.warn('Firestore setDoc notice on creation:', extractErrorMessage(fbErr));
          }
        }

        if (!apiHandledJson && !clientFirestoreSuccess) {
          throw new Error(extractErrorMessage(clientFirestoreError, 'Gagal menyimpan soal ke database Firestore.'));
        }

        if (apiHandledJson && !firestoreSyncedOnServer && !clientFirestoreSuccess && clientFirestoreError) {
          console.warn('Saved in server store but Firestore sync failed:', extractErrorMessage(clientFirestoreError));
        }

        const createdRecord = (savedQuestion || newPayload) as Question;
        setQuestions(prev => {
          const filtered = prev.filter(q => q.id !== createdRecord.id);
          return [createdRecord, ...filtered];
        });
        setActiveQuestionId(createdRecord.id);
        onShowToast('Soal baru berhasil ditambahkan ke bank soal', 'success');
        setShowAddEditModal(false);

        if (apiHandledJson) {
          try {
            const refreshRes = await adminFetch('/api/admin/questions', { headers: { Accept: 'application/json' } });
            const refreshParsed = await parseSafeJsonResponse(refreshRes);
            if (refreshParsed.isJson && refreshParsed.ok && refreshParsed.data?.success && Array.isArray(refreshParsed.data.questions)) {
              setQuestions(refreshParsed.data.questions);
            }
          } catch {
            // ignore background refresh
          }
        }
      }
    } catch (err: any) {
      onShowToast('Gagal menyimpan soal: ' + extractErrorMessage(err, 'Terjadi kesalahan saat menyimpan'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteQuestion = async () => {
    if (!questionToDelete || isDeleting) return;
    const target = questionToDelete;
    const targetId = String(target.id || '').trim();
    const firestoreDocId = String((target as any).firestoreDocId || targetId).trim();
    const storedId = String((target as any).storedId || '').trim();

    if (!targetId && !firestoreDocId && !storedId) {
      onShowToast('ID butir soal tidak valid atau kosong', 'error');
      setShowDeleteModal(false);
      setQuestionToDelete(null);
      return;
    }

    const allTargetIds = new Set<string>(
      [targetId, firestoreDocId, storedId].filter(val => val && val.length > 0)
    );

    // Remember adjacent question in navigator before deletion for smooth focus transition
    const currentNavIdx = navigatorQuestions.findIndex(q => allTargetIds.has(String(q.id)));
    const nextFallbackQuestion =
      currentNavIdx >= 0
        ? navigatorQuestions[currentNavIdx + 1] || navigatorQuestions[currentNavIdx - 1] || null
        : null;

    setIsDeleting(true);

    try {
      // 1. Attempt Authoritative Backend Deletion via API
      const queryParams = new URLSearchParams();
      if (targetId) queryParams.set('id', targetId);
      if (firestoreDocId && firestoreDocId !== targetId) {
        queryParams.set('firestoreDocId', firestoreDocId);
      }
      if (storedId && storedId !== targetId) {
        queryParams.set('storedId', storedId);
      }

      let apiHandledJson = false;
      let nonJsonFallbackReason = '';

      try {
        const res = await adminFetch(`/api/admin/questions?${queryParams.toString()}`, {
          method: 'DELETE',
          headers: { Accept: 'application/json' }
        });

        const parsed = await parseSafeJsonResponse(res);

        if (parsed.isJson && parsed.data && typeof parsed.data === 'object') {
          // Real JSON response from API server
          apiHandledJson = true;
          const data = parsed.data;
          if (!parsed.ok || data.success !== true) {
            throw new Error(
              extractErrorMessage(
                data?.error || data?.message || parsed.errorMessage,
                `Server menolak penghapusan soal (HTTP ${res.status})`
              )
            );
          }
        } else {
          // Non-JSON response (e.g. static hosting SPA fallback returning index.html with HTTP 200)
          nonJsonFallbackReason = parsed.errorMessage || `Endpoint API mengembalikan respons non-JSON (HTTP ${res.status})`;
          console.warn('DELETE /api/admin/questions returned non-JSON, switching to direct Firestore deletion:', nonJsonFallbackReason);
        }
      } catch (apiErr: any) {
        // Re-throw genuine backend validation/rejection errors immediately
        if (apiHandledJson) {
          throw apiErr;
        }
        nonJsonFallbackReason = extractErrorMessage(apiErr, 'Endpoint API tidak dapat dijangkau');
        console.warn('API delete unreachable, falling back to direct Firestore deletion:', nonJsonFallbackReason);
      }

      // 2. Direct Firestore deletion (authoritative when API is in static/non-JSON mode, idempotent verification otherwise)
      let directFirestoreDeleted = false;
      let directFirestoreError: any = null;

      for (const id of Array.from(allTargetIds)) {
        try {
          await deleteDoc(doc(db, 'questions', id));
          directFirestoreDeleted = true;
        } catch (fbErr: any) {
          console.warn(`Direct Firestore deleteDoc notice for ${id}:`, extractErrorMessage(fbErr));
          if (!directFirestoreError) directFirestoreError = fbErr;
        }
      }

      // Also purge any Firestore docs whose data fields match target IDs when running direct fallback
      if (!apiHandledJson) {
        for (const field of ['id', 'firestoreDocId', 'storedId']) {
          for (const id of Array.from(allTargetIds)) {
            try {
              const snap = await getDocs(query(collection(db, 'questions'), where(field, '==', id)));
              for (const d of snap.docs) {
                await deleteDoc(d.ref);
                directFirestoreDeleted = true;
              }
            } catch (qErr: any) {
              if (!directFirestoreError) directFirestoreError = qErr;
            }
          }
        }

        // Clean up dangling references in exams without affecting other exam data
        try {
          const examsSnap = await getDocs(collection(db, 'exams'));
          const deletedWeight = typeof target.weight === 'number' && !isNaN(target.weight) ? target.weight : 0;
          for (const exDoc of examsSnap.docs) {
            const exData = exDoc.data();
            const rawQIds: string[] = Array.isArray(exData.questionIds) ? exData.questionIds : [];
            const rawSelIds: string[] = Array.isArray(exData.selectedQuestionIds) ? exData.selectedQuestionIds : [];
            const hasInQIds = rawQIds.some(qId => allTargetIds.has(String(qId)));
            const hasInSelIds = rawSelIds.some(qId => allTargetIds.has(String(qId)));

            if (hasInQIds || hasInSelIds) {
              const nextQIds = rawQIds.filter(qId => !allTargetIds.has(String(qId)));
              const nextSelIds = rawSelIds.filter(qId => !allTargetIds.has(String(qId)));
              const removedCount = Math.max(
                rawQIds.length - nextQIds.length,
                rawSelIds.length - nextSelIds.length
              );
              const nextQuestionCount = nextSelIds.length > 0 ? nextSelIds.length : nextQIds.length;
              const currentWeight = typeof exData.totalWeight === 'number' ? exData.totalWeight : 0;
              const nextTotalWeight =
                deletedWeight > 0 && currentWeight > 0
                  ? Math.max(0, currentWeight - deletedWeight * removedCount)
                  : currentWeight;

              await updateDoc(exDoc.ref, {
                questionIds: nextQIds,
                selectedQuestionIds: nextSelIds,
                questionCount: nextQuestionCount,
                totalWeight: nextTotalWeight,
                updatedAt: new Date().toISOString()
              });
            }
          }
        } catch (examCleanErr: any) {
          console.warn('Direct Firestore exam cleanup notice:', examCleanErr?.message);
        }

        if (!directFirestoreDeleted && directFirestoreError) {
          throw new Error(
            `${extractErrorMessage(directFirestoreError, 'Gagal menghapus soal dari Firestore')} (${nonJsonFallbackReason})`
          );
        }
      }

      // 3. Immediately purge from local state so it instantly disappears from UI without manual reload
      setQuestions(prev =>
        prev.filter(q => {
          if (!q) return false;
          if (allTargetIds.has(String(q.id))) return false;
          if ((q as any).firestoreDocId && allTargetIds.has(String((q as any).firestoreDocId))) return false;
          if ((q as any).storedId && allTargetIds.has(String((q as any).storedId))) return false;
          return true;
        })
      );

      if (activeQuestionId && allTargetIds.has(String(activeQuestionId))) {
        setActiveQuestionId(nextFallbackQuestion ? nextFallbackQuestion.id : null);
      }

      // 4. Refresh full questions list from backend API only when API server is active and returns JSON
      if (apiHandledJson) {
        try {
          const refreshRes = await adminFetch('/api/admin/questions', {
            headers: { Accept: 'application/json' }
          });
          const refreshParsed = await parseSafeJsonResponse(refreshRes);
          if (refreshParsed.isJson && refreshParsed.ok && refreshParsed.data?.success && Array.isArray(refreshParsed.data.questions)) {
            setQuestions(refreshParsed.data.questions);
          }
        } catch (refreshErr) {
          console.error('Error refreshing questions list after deletion:', refreshErr);
        }
      }

      // 5. Success notification ONLY after database confirmation
      onShowToast('Soal berhasil dihapus dari bank soal', 'success');

      setShowDeleteModal(false);
      setQuestionToDelete(null);
    } catch (err: any) {
      console.error('handleDeleteQuestion error:', err);
      onShowToast('Gagal menghapus butir soal: ' + extractErrorMessage(err, 'Terjadi kesalahan sistem'), 'error');
      setShowDeleteModal(false);
      setQuestionToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDuplicateQuestion = async (sourceQuestion: Question) => {
    if (isDuplicating) return;
    setIsDuplicating(true);
    try {
      const newId = 'q-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
      const nextNum = questions.length + 1;
      const duplicatedPayload = stripUndefined({
        ...sourceQuestion,
        id: newId,
        firestoreDocId: newId,
        storedId: newId,
        questionNumber: nextNum,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      let apiHandledJson = false;
      let firestoreSyncedOnServer = false;
      try {
        const res = await adminFetch('/api/admin/questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(duplicatedPayload)
        });
        const parsed = await parseSafeJsonResponse(res);
        if (parsed.isJson && parsed.data && typeof parsed.data === 'object') {
          apiHandledJson = true;
          const data = parsed.data;
          if (!parsed.ok || data.success !== true) {
            throw new Error(extractErrorMessage(data?.error || data?.message || parsed.errorMessage, `Server menolak duplikasi soal (HTTP ${res.status})`));
          }
          firestoreSyncedOnServer = data.firestoreSynced === true;
        }
      } catch (apiErr: any) {
        if (apiHandledJson) throw apiErr;
        console.warn('Duplicate API notice:', extractErrorMessage(apiErr));
      }

      let clientFirestoreSaved = false;
      if (!apiHandledJson || !firestoreSyncedOnServer) {
        try {
          await setDoc(doc(db, 'questions', newId), duplicatedPayload);
          clientFirestoreSaved = true;
        } catch (fbErr) {
          console.warn('Duplicate Firestore notice:', fbErr);
        }
      }

      if (apiHandledJson || clientFirestoreSaved) {
        setQuestions(prev => [duplicatedPayload as Question, ...prev.filter(q => q.id !== newId)]);
        setActiveQuestionId(newId);
        onShowToast('Soal berhasil diduplikasi ke bank soal', 'success');
        if (apiHandledJson) {
          try {
            const refreshRes = await adminFetch('/api/admin/questions', { headers: { Accept: 'application/json' } });
            const refreshParsed = await parseSafeJsonResponse(refreshRes);
            if (refreshParsed.isJson && refreshParsed.ok && refreshParsed.data?.success && Array.isArray(refreshParsed.data.questions)) {
              setQuestions(refreshParsed.data.questions);
            }
          } catch {
            // ignore
          }
        }
      } else {
        onShowToast('Gagal menduplikasi soal ke database', 'error');
      }
    } catch (err: any) {
      onShowToast('Gagal menduplikasi soal: ' + extractErrorMessage(err, 'Kesalahan sistem'), 'error');
    } finally {
      setIsDuplicating(false);
    }
  };

  // Parse Bulk Import
  const handleParseImportText = (text: string, mode: 'CSV' | 'JSON') => {
    setImportText(text);
    setImportErrors([]);

    if (!text.trim()) {
      setParsedImportRows([]);
      return;
    }

    if (mode === 'JSON') {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          setParsedImportRows(parsed);
        } else {
          setImportErrors([{ row: 0, reason: 'Root JSON harus berupa array [] objek soal' }]);
        }
      } catch (e: any) {
        setImportErrors([{ row: 0, reason: 'Format JSON tidak valid: ' + extractErrorMessage(e, 'Syntax JSON salah') }]);
      }
    } else {
      // CSV parser
      const lines = text.trim().split('\n');
      const rows: any[] = [];
      const firstLine = lines[0].toLowerCase();
      const startIndex = firstLine.includes('pertanyaan') || firstLine.includes('question') ? 1 : 0;

      for (let i = startIndex; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        const cols = line.split(';').length >= 4 ? line.split(';') : line.split(',');
        const clean = cols.map(c => c.trim().replace(/^["']|["']$/g, ''));

        rows.push({
          row: i + 1,
          questionText: clean[0] || '',
          type: (clean[1] || 'MULTIPLE_CHOICE').toUpperCase(),
          optA: clean[2] || '',
          optB: clean[3] || '',
          optC: clean[4] || '',
          optD: clean[5] || '',
          correctAnswer: (clean[6] || 'A').toUpperCase(),
          weight: Number(clean[7]) || 10
        });
      }
      setParsedImportRows(rows);
    }
  };

  const handleExecuteBulkImport = async () => {
    if (parsedImportRows.length === 0) return;
    setIsImporting(true);

    try {
      const defaultSub = subjects[0];
      const res = await adminFetch('/api/admin/bulk-import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questions: parsedImportRows,
          defaultSubjectId: defaultSub?.id || '',
          defaultSubjectName: defaultSub?.name || 'Umum',
          defaultGradeLevel: 6
        })
      });
      const parsed = await parseSafeJsonResponse(res);
      const data = parsed.isJson ? parsed.data : null;
      setIsImporting(false);

      if (parsed.isJson && parsed.ok && data?.success) {
        onShowToast(
          `Impor soal selesai! Berhasil: ${Number(data.successCount) || 0}, Gagal: ${Number(data.errorCount) || 0}`,
          Number(data.errorCount) > 0 ? 'warning' : 'success'
        );
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          setImportErrors(data.errors);
        } else {
          setShowImportModal(false);
          setImportText('');
          setParsedImportRows([]);
        }
      } else {
        onShowToast(extractErrorMessage(data?.error || parsed.errorMessage, 'Gagal memproses impor'), 'error');
      }
    } catch (err: any) {
      setIsImporting(false);
      onShowToast('Kesalahan jaringan: ' + extractErrorMessage(err, 'Gagal menghubungi server'), 'error');
    }
  };

  const downloadQuestionCsvTemplate = () => {
    const csvHeader = 'questionText,type,optA,optB,optC,optD,correctAnswer,weight\r\n';
    const sampleRows =
      'Ibu kota provinsi Jawa Timur adalah ...,MULTIPLE_CHOICE,Malang,Surabaya,Kediri,Blitar,B,10\r\n' +
      'Matahari terbit dari sebelah barat dan tenggelam di sebelah timur.,TRUE_FALSE,,,FALSE,10\r\n' +
      'Sebutkan 3 macam sifat benda cair beserta contohnya!,ESSAY,,,,Cair mengalir dan mengikuti wadah,20\r\n';

    const blob = new Blob(['\uFEFF' + csvHeader + sampleRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'template_import_soal_sdn_tanjungrejo2.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Filter questions
  const filteredQuestions = questions.filter(q => {
    const matchSearch =
      toSafeText(q.questionText, '').toLowerCase().includes(search.toLowerCase()) ||
      toSafeText(q.subjectName, '').toLowerCase().includes(search.toLowerCase());
    const matchSubject = selectedSubjectId === 'ALL' || q.subjectId === selectedSubjectId;
    const matchGrade = selectedGrade === 'ALL' || String(q.gradeLevel) === selectedGrade;
    const matchType = selectedType === 'ALL' || q.type === selectedType;

    return matchSearch && matchSubject && matchGrade && matchType;
  });

  const totalPages = Math.ceil(filteredQuestions.length / pageSize) || 1;

  // Automatically adjust currentPage if out of bounds after deletion or filter change
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const paginatedQuestions = filteredQuestions.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Ordered questions for the CBT Question Navigator (ascending by questionNumber, fallback createdAt)
  const navigatorQuestions = [...filteredQuestions].sort((a, b) => {
    const numA = Number(a.questionNumber);
    const numB = Number(b.questionNumber);
    const hasNumA = !isNaN(numA) && numA > 0;
    const hasNumB = !isNaN(numB) && numB > 0;
    if (hasNumA && hasNumB && numA !== numB) {
      return numA - numB;
    }
    if (hasNumA && !hasNumB) return -1;
    if (!hasNumA && hasNumB) return 1;
    return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
  });

  // Sync activeQuestionId cleanly when filter/delete changes
  useEffect(() => {
    if (navigatorQuestions.length === 0) {
      if (activeQuestionId !== null) setActiveQuestionId(null);
      return;
    }
    const exists = navigatorQuestions.some(q => q.id === activeQuestionId);
    if (!exists) {
      setActiveQuestionId(navigatorQuestions[0].id);
    }
  }, [navigatorQuestions, activeQuestionId]);

  const activeIndex = navigatorQuestions.length > 0
    ? Math.max(0, navigatorQuestions.findIndex(q => q.id === activeQuestionId))
    : -1;
  const activeQuestion = activeIndex >= 0 ? navigatorQuestions[activeIndex] : null;

  const getQuestionTypeMeta = (type: QuestionType) => {
    switch (type) {
      case 'MULTIPLE_CHOICE':
        return {
          short: 'PG',
          label: 'Pilihan Ganda',
          badgeClass: 'bg-red-600 text-white',
          pillClass: 'bg-sky-50 text-sky-800 border border-sky-200'
        };
      case 'COMPLEX_MULTIPLE_CHOICE':
        return {
          short: 'PGK',
          label: 'Pilihan Ganda Kompleks',
          badgeClass: 'bg-purple-600 text-white',
          pillClass: 'bg-purple-50 text-purple-800 border border-purple-200'
        };
      case 'MULTIPLE_TRUE_FALSE':
        return {
          short: 'MTF',
          label: 'Multiple True / False',
          badgeClass: 'bg-teal-600 text-white',
          pillClass: 'bg-teal-50 text-teal-800 border border-teal-200'
        };
      case 'TRUE_FALSE':
        return {
          short: 'BS',
          label: 'Benar / Salah',
          badgeClass: 'bg-emerald-700 text-white',
          pillClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200'
        };
      case 'SHORT_ANSWER':
        return {
          short: 'IS',
          label: 'Isian Singkat',
          badgeClass: 'bg-sky-600 text-white',
          pillClass: 'bg-sky-50 text-sky-800 border border-sky-200'
        };
      case 'ESSAY':
      default:
        return {
          short: 'ES',
          label: 'Esai / Uraian',
          badgeClass: 'bg-indigo-600 text-white',
          pillClass: 'bg-amber-50 text-amber-800 border border-amber-200'
        };
    }
  };

  // Summary metrics for current package / filtered view
  const pgCount = navigatorQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length;
  const pgkCount = navigatorQuestions.filter(q => q.type === 'COMPLEX_MULTIPLE_CHOICE').length;
  const otherTypeCount = navigatorQuestions.length - pgCount - pgkCount;
  const totalMaxWeight = navigatorQuestions.reduce((sum, q) => sum + (Number(q.weight) || 0), 0);

  return (
    <div className="space-y-6">
      {/* Search & Filters Bar */}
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
            placeholder="Cari teks pertanyaan atau kata kunci..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
          />
        </div>

        {/* Dropdown Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Mapel */}
          <select
            value={selectedSubjectId}
            onChange={e => {
              setSelectedSubjectId(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Mapel</option>
            {subjects.map(s => (
              <option key={s.id} value={s.id}>
                {toSafeText(s.name, 'Mapel')}
              </option>
            ))}
          </select>

          {/* Grade Level */}
          <select
            value={selectedGrade}
            onChange={e => {
              setSelectedGrade(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Kelas</option>
            {[1, 2, 3, 4, 5, 6].map(g => (
              <option key={g} value={String(g)}>
                Kelas {g}
              </option>
            ))}
          </select>

          {/* Type */}
          <select
            value={selectedType}
            onChange={e => {
              setSelectedType(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:ring-4 focus:ring-blue-100 cursor-pointer"
          >
            <option value="ALL">Semua Tipe Soal</option>
            <option value="MULTIPLE_CHOICE">Pilihan Ganda</option>
            <option value="COMPLEX_MULTIPLE_CHOICE">Pilihan Ganda Kompleks (PGK)</option>
            <option value="MULTIPLE_TRUE_FALSE">Multiple True / False</option>
            <option value="TRUE_FALSE">Benar / Salah</option>
            <option value="SHORT_ANSWER">Isian Singkat</option>
            <option value="ESSAY">Uraian</option>
          </select>

          {/* View Mode Toggle */}
          <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('navigator')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'navigator'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Tampilan Navigator Nomor Soal CBT"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Navigator</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Tampilan Daftar Soal"
            >
              <List className="w-3.5 h-3.5" />
              <span>Daftar</span>
            </button>
          </div>

          {/* Bulk Import */}
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Impor Massal</span>
          </button>

          {/* Add Question */}
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs shadow-md shadow-blue-900/20 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Soal</span>
          </button>
        </div>
      </div>

      {/* CBT NAVIGATOR MODE (Split View: Active Question Left + Circular Number Navigator Right) */}
      {viewMode === 'navigator' && (
        <div className="space-y-5">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-amber-50/50 border border-amber-200/80 rounded-xl p-4 text-center">
              <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">TOTAL SOAL</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{navigatorQuestions.length}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-center">
              <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">PILIHAN GANDA</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{pgCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-center">
              <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                {otherTypeCount > 0 ? 'PGK & TIPE LAINNYA' : 'PILIHAN GANDA KOMPLEKS'}
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {otherTypeCount > 0 ? pgkCount + otherTypeCount : pgkCount}
              </div>
            </div>
            <div className="bg-amber-50/50 border border-amber-200/80 rounded-xl p-4 text-center">
              <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">MAKSIMUM SKOR</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{totalMaxWeight}</div>
            </div>
          </div>

          {/* Info Banner */}
          {showInfoBanner && (
            <div className="bg-sky-50 border border-sky-200/90 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs text-sky-900">
              <div className="flex items-start gap-2.5">
                <Info className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-sky-950 block mb-0.5">Informasi</span>
                  <p className="leading-relaxed">
                    Untuk menambahkan soal pada paket soal ini, klik pada tombol <strong>Tambah Soal</strong> atau <strong>Impor Massal</strong> di kanan atas. Klik pada lingkaran nomor soal di sebelah kanan untuk langsung menampilkan butir soal yang sesuai.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInfoBanner(false)}
                className="p-1 rounded-lg text-sky-600 hover:bg-sky-100 cursor-pointer shrink-0"
                title="Tutup informasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {navigatorQuestions.length === 0 || !activeQuestion ? (
            <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 text-sm space-y-3">
              <p>Belum ada butir soal yang cocok dengan filter saat ini.</p>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-900 text-white text-xs font-bold hover:bg-blue-800 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Soal Baru</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT PANEL: Active Question Content */}
              <div className="lg:col-span-7 xl:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                {/* Question Top Toolbar */}
                <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-base font-extrabold text-slate-900 tabular-nums">
                      {activeIndex + 1}.
                    </span>
                    <span className={`px-2.5 py-1 rounded-md text-xs font-bold ${getQuestionTypeMeta(activeQuestion.type).pillClass}`}>
                      {getQuestionTypeMeta(activeQuestion.type).label}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDuplicateQuestion(activeQuestion)}
                      disabled={isDuplicating}
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      title="Duplikasi soal ini ke bank soal"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{isDuplicating ? 'Menduplikasi...' : 'Duplikasi Soal'}</span>
                    </button>
                    <span className="text-xs text-slate-500 font-medium hidden sm:inline">
                      {toSafeText(activeQuestion.subjectName, 'Mapel') || 'Mapel'} · Kelas {toSafeText(activeQuestion.gradeLevel, '-')} · Bobot {toSafeText(activeQuestion.weight, '0')} Poin
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={activeIndex <= 0}
                      onClick={() => {
                        if (activeIndex > 0) {
                          setActiveQuestionId(navigatorQuestions[activeIndex - 1].id);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeIndex >= navigatorQuestions.length - 1}
                      onClick={() => {
                        if (activeIndex < navigatorQuestions.length - 1) {
                          setActiveQuestionId(navigatorQuestions[activeIndex + 1].id);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Question Body */}
                <div className="p-5 sm:p-6 space-y-5">
                  {/* Optional attached image */}
                  {(activeQuestion.imageUrl || activeQuestion.driveFileId) && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex justify-center">
                      <img
                        src={activeQuestion.imageUrl || `/api/drive/image/${activeQuestion.driveFileId}`}
                        alt="Ilustrasi Soal"
                        className="max-h-72 object-contain rounded-lg"
                        onError={(e) => {
                          if (activeQuestion.driveFileId && !e.currentTarget.src.includes('googleusercontent.com')) {
                            e.currentTarget.src = `https://lh3.googleusercontent.com/d/${activeQuestion.driveFileId}=s1600`;
                          }
                        }}
                      />
                    </div>
                  )}

                  {/* Question Stem */}
                  <div className="text-sm sm:text-[15px] font-medium text-slate-900 leading-relaxed">
                    <FormattedContent content={activeQuestion.questionText} />
                  </div>

                  {/* Options List: PG / PGK / Benar-Salah */}
                  {(activeQuestion.type === 'MULTIPLE_CHOICE' ||
                    activeQuestion.type === 'COMPLEX_MULTIPLE_CHOICE' ||
                    activeQuestion.type === 'TRUE_FALSE') &&
                    activeQuestion.options && (
                      <div className="space-y-3 pt-1">
                        {activeQuestion.options.map(opt => {
                          const isCorrect =
                            activeQuestion.type === 'COMPLEX_MULTIPLE_CHOICE'
                              ? (activeQuestion.correctAnswers || []).includes(opt.key) ||
                                (activeQuestion.correctAnswer || '').split(',').map(s => s.trim()).includes(opt.key)
                              : opt.key === activeQuestion.correctAnswer;
                          const optionScore =
                            typeof opt.score === 'number'
                              ? opt.score
                              : activeQuestion.optionWeights?.[opt.key] ??
                                (isCorrect ? activeQuestion.weight : 0);

                          return (
                            <div
                              key={opt.key}
                              className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                                isCorrect
                                  ? 'bg-sky-50/50 border-sky-200'
                                  : 'bg-white border-slate-100 hover:bg-slate-50/60'
                              }`}
                            >
                              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                <span
                                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border ${
                                    isCorrect
                                      ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                                      : 'bg-white text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {opt.key === 'TRUE' ? 'B' : opt.key === 'FALSE' ? 'S' : opt.key}
                                </span>
                                <div className="text-sm text-slate-800 pt-1 min-w-0 flex-1">
                                  <div className="flex items-start gap-1.5">
                                    <span className="font-bold text-slate-900 shrink-0">
                                      {opt.key === 'TRUE' ? 'Benar' : opt.key === 'FALSE' ? 'Salah' : opt.key}.
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <FormattedContent content={opt.text} />
                                    </div>
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 tabular-nums ${
                                  optionScore > 0
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-amber-500 text-white'
                                }`}
                              >
                                Skor: {optionScore}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                  {/* Multiple True / False Table */}
                  {activeQuestion.type === 'MULTIPLE_TRUE_FALSE' && activeQuestion.statements && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 grid grid-cols-12 gap-2">
                        <div className="col-span-1 text-center">No</div>
                        <div className="col-span-7">Pernyataan</div>
                        <div className="col-span-2 text-center">Kunci</div>
                        <div className="col-span-2 text-right">Skor</div>
                      </div>
                      <div className="divide-y divide-slate-200">
                        {activeQuestion.statements.map(stmt => (
                          <div key={stmt.key} className="px-4 py-3 text-xs grid grid-cols-12 gap-2 items-center">
                            <div className="col-span-1 text-center font-mono font-bold text-teal-800">{stmt.key}</div>
                            <div className="col-span-7 text-slate-800 font-medium">
                              <FormattedContent content={stmt.text} />
                            </div>
                            <div className="col-span-2 text-center">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                  stmt.correctAnswer === 'TRUE'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {stmt.correctAnswer === 'TRUE' ? 'Benar' : 'Salah'}
                              </span>
                            </div>
                            <div className="col-span-2 text-right font-mono font-bold text-slate-700 tabular-nums">
                              {stmt.score}p
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Short Answer */}
                  {activeQuestion.type === 'SHORT_ANSWER' && (
                    <div className="p-4 rounded-xl bg-sky-50/70 border border-sky-200 text-xs space-y-1.5">
                      <span className="font-bold text-sky-900 block">Kunci Jawaban Singkat:</span>
                      <div className="font-mono font-bold text-sky-800 bg-white px-3 py-2 rounded-lg border border-sky-200 inline-block">
                        {toSafeText(activeQuestion.correctAnswer, '-')}
                      </div>
                      {activeQuestion.acceptedAnswers && activeQuestion.acceptedAnswers.length > 0 && (
                        <div className="text-slate-600 pt-1">
                          Variasi diterima: <span className="font-semibold">{activeQuestion.acceptedAnswers.map(a => toSafeText(a, '')).filter(Boolean).join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Essay */}
                  {activeQuestion.type === 'ESSAY' && (
                    <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs space-y-1.5">
                      <span className="font-bold text-amber-900 block">Pedoman Penskoran / Rubrik Esai:</span>
                      <p className="text-slate-800 whitespace-pre-line leading-relaxed">
                        {toSafeText(activeQuestion.rubric || activeQuestion.correctAnswer, 'Dinilai secara manual oleh guru.') || 'Dinilai secara manual oleh guru.'}
                      </p>
                    </div>
                  )}

                  {/* Optional Explanation */}
                  {toSafeText(activeQuestion.explanation, '') && (
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                      <strong className="text-slate-900 block mb-1">Pembahasan:</strong>
                      {toSafeText(activeQuestion.explanation, '')}
                    </div>
                  )}
                </div>

                {/* Question Footer Action Bar */}
                <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(activeQuestion)}
                      className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestionToDelete(activeQuestion);
                        setShowDeleteModal(true);
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewQuestion(activeQuestion)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Pratinjau</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-slate-600 font-medium">
                    <span>
                      Kunci:{' '}
                      <strong className="font-mono text-emerald-700">
                        {Array.isArray(activeQuestion.correctAnswers)
                          ? activeQuestion.correctAnswers.map(a => toSafeText(a, '')).filter(Boolean).join(', ')
                          : toSafeText(activeQuestion.correctAnswer, '-')}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      Bobot: <strong className="text-slate-900">{toSafeText(activeQuestion.weight, '0')} Poin</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* RIGHT PANEL: Circular Question Navigator (NOMOR SOAL) */}
              <div className="lg:col-span-5 xl:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden lg:sticky lg:top-6">
                <div className="bg-sky-50 border-b border-sky-100 px-4 py-3 text-center">
                  <h3 className="text-sm font-extrabold text-slate-900 tracking-wide uppercase">
                    NOMOR SOAL
                  </h3>
                </div>

                <div className="p-4 space-y-4">
                  {/* Petunjuk */}
                  <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-100 text-xs text-sky-900 leading-relaxed">
                    <strong className="font-bold">Petunjuk.</strong> Klik nomor soal untuk langsung menampilkan butir soal terkait. Lingkaran hitam menandakan soal yang sedang aktif, sedangkan lingkaran kuning menandakan soal belum dipilih.
                  </div>

                  {/* Circular Number Grid (supports 20, 50, 100+ with smooth scroll) */}
                  <div className="max-h-[440px] overflow-y-auto pr-1 pt-2 pb-1">
                    <div className="grid grid-cols-5 sm:grid-cols-6 gap-x-2.5 gap-y-4">
                      {navigatorQuestions.map((q, idx) => {
                        const isActive = q.id === activeQuestion.id;
                        const typeMeta = getQuestionTypeMeta(q.type);
                        const paddedNum = String(idx + 1).padStart(2, '0');

                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => setActiveQuestionId(q.id)}
                            title={`Soal ${idx + 1} (${typeMeta.label})`}
                            aria-label={`Pilih soal nomor ${idx + 1}, jenis ${typeMeta.label}`}
                            aria-current={isActive ? 'true' : undefined}
                            className={`relative w-11 h-11 mx-auto rounded-full flex items-center justify-center text-xs font-extrabold tabular-nums transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                              isActive
                                ? 'bg-slate-950 text-white border-2 border-slate-950 shadow-md scale-105'
                                : 'bg-[#FAD476] hover:bg-[#F5C542] text-slate-900 border border-[#D4A024] hover:scale-105'
                            }`}
                          >
                            <span>{paddedNum}</span>
                            <span
                              className={`absolute -top-1.5 -right-1.5 min-w-[22px] h-[18px] px-1 rounded-full text-[9px] font-extrabold tracking-tight flex items-center justify-center shadow-xs border border-white leading-none ${typeMeta.badgeClass}`}
                            >
                              {typeMeta.short}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Legend */}
                  <div className="pt-3 border-t border-slate-100 space-y-2.5 text-[11px] text-slate-600">
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-full bg-slate-950 inline-block shrink-0" />
                        <span className="font-semibold text-slate-800">Aktif / Dipilih</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-full bg-[#FAD476] border border-[#D4A024] inline-block shrink-0" />
                        <span className="font-semibold text-slate-800">Belum Dipilih</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px] font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white font-bold">PG</span>
                        <span>Pilihan Ganda</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-purple-600 text-white font-bold">PGK</span>
                        <span>PG Kompleks</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-teal-600 text-white font-bold">MTF</span>
                        <span>True/False</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-700 text-white font-bold">BS</span>
                        <span>Benar/Salah</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-sky-600 text-white font-bold">IS</span>
                        <span>Isian</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white font-bold">ES</span>
                        <span>Esai</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CLASSIC LIST MODE (Optional Toggle) */}
      {viewMode === 'list' && (
        <>
          {/* Question Cards List */}
          <div className="space-y-3">
        {paginatedQuestions.length === 0 ? (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 text-sm">
            Tidak ada soal yang cocok dengan kriteria filter saat ini.
          </div>
        ) : (
          paginatedQuestions.map((q, idx) => (
            <div
              key={q.id}
              className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs hover:border-blue-300 transition-all flex flex-col sm:flex-row items-start justify-between gap-4"
            >
              <div className="space-y-2 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono text-xs font-bold flex items-center justify-center">
                    {toSafeText(q.questionNumber, '') || (currentPage - 1) * pageSize + idx + 1}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-900 font-bold text-xs border border-blue-200/60">
                    {toSafeText(q.subjectName, 'Mapel') || 'Mapel'}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-xs">
                    Kelas {toSafeText(q.gradeLevel, '-')}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-bold ${
                      q.type === 'COMPLEX_MULTIPLE_CHOICE'
                        ? 'bg-purple-100 text-purple-900 border border-purple-200'
                        : q.type === 'MULTIPLE_CHOICE'
                        ? 'bg-blue-50 text-blue-800 border border-blue-200'
                        : q.type === 'MULTIPLE_TRUE_FALSE'
                        ? 'bg-teal-50 text-teal-800 border border-teal-200'
                        : q.type === 'TRUE_FALSE'
                        ? 'bg-emerald-50 text-emerald-800'
                        : q.type === 'SHORT_ANSWER'
                        ? 'bg-sky-50 text-sky-800 border border-sky-200'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {q.type === 'COMPLEX_MULTIPLE_CHOICE'
                      ? 'Pilihan Ganda Kompleks (PGK)'
                      : q.type === 'MULTIPLE_CHOICE'
                      ? 'Pilihan Ganda'
                      : q.type === 'MULTIPLE_TRUE_FALSE'
                      ? 'Multiple True / False'
                      : q.type === 'TRUE_FALSE'
                      ? 'Benar / Salah'
                      : q.type === 'SHORT_ANSWER'
                      ? 'Isian Singkat'
                      : 'Uraian'}
                  </span>
                  <span className="text-xs font-bold text-slate-500">
                    Bobot: {q.weight} Poin
                  </span>
                </div>

                <div className="text-sm font-semibold text-slate-900 line-clamp-2">
                  <FormattedContent content={q.questionText} />
                </div>

                {/* Option summary if multiple choice or PGK */}
                {(q.type === 'MULTIPLE_CHOICE' || q.type === 'COMPLEX_MULTIPLE_CHOICE') && q.options && (
                  <div className="flex flex-wrap gap-2 text-xs pt-1">
                    {q.options.map(opt => {
                      const isCorrect = q.type === 'COMPLEX_MULTIPLE_CHOICE'
                        ? (q.correctAnswers || []).includes(opt.key) || q.correctAnswer?.includes(opt.key)
                        : opt.key === q.correctAnswer;
                      return (
                        <span
                          key={opt.key}
                          className={`px-2 py-1 rounded-lg border font-medium flex items-center gap-1 ${
                            isCorrect
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          <strong>{opt.key}:</strong>
                          <FormattedContent content={opt.text} />
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Statement summary if Multiple True / False */}
                {q.type === 'MULTIPLE_TRUE_FALSE' && q.statements && (
                  <div className="space-y-1.5 pt-1 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.statements.map(stmt => (
                        <div
                          key={stmt.key}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-5 h-5 rounded-md bg-teal-800 text-white font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                              {stmt.key}
                            </span>
                            <span className="truncate text-slate-700 font-medium">
                              <FormattedContent content={stmt.text} />
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                stmt.correctAnswer === 'TRUE'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {stmt.correctAnswer === 'TRUE' ? 'Benar' : 'Salah'}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 font-semibold">
                              ({stmt.score}p)
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Answer key info for admin */}
                <div className="text-xs text-slate-500 pt-1 flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-slate-700">Kunci Jawaban:</span>
                  <span className="font-mono font-bold text-emerald-700 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200">
                    {Array.isArray(q.correctAnswers)
                      ? q.correctAnswers.map(a => toSafeText(a, '')).filter(Boolean).join(', ')
                      : toSafeText(q.correctAnswer, '-')}
                  </span>
                  {q.type === 'COMPLEX_MULTIPLE_CHOICE' && (
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200 font-semibold">
                      Metode:{' '}
                      {q.pgkMethod === 'PARTIAL_WITH_PENALTY'
                        ? `Parsial (Penalti: -${q.penaltyWrongChoice || 0})`
                        : q.pgkMethod === 'POINTS_PER_OPTION'
                        ? 'Bobot per Opsi'
                        : 'Nilai Penuh / Nol'}
                    </span>
                  )}
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() => setPreviewQuestion(q)}
                  className="p-2 rounded-xl text-slate-600 hover:text-blue-900 hover:bg-blue-50 transition-colors"
                  title="Pratinjau Soal"
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(q)}
                  className="p-2 rounded-xl text-slate-600 hover:text-blue-900 hover:bg-blue-50 transition-colors"
                  title="Edit Soal"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionToDelete(q);
                    setShowDeleteModal(true);
                  }}
                  className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  title="Hapus Soal"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pagination Footer */}
      {filteredQuestions.length > pageSize && (
        <div className="p-4 rounded-2xl border border-slate-200 bg-white flex items-center justify-between text-xs text-slate-500">
          <span>
            Menampilkan {(currentPage - 1) * pageSize + 1} -{' '}
            {Math.min(currentPage * pageSize, filteredQuestions.length)} dari {filteredQuestions.length} soal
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
        </>
      )}

      {/* Add / Edit Question Modal */}
      {showAddEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div
            ref={modalScrollRef}
            className="bg-white rounded-2xl sm:rounded-3xl max-w-5xl w-full shadow-2xl border border-slate-200 overflow-y-auto max-h-[94vh] flex flex-col relative animate-in fade-in zoom-in-95"
          >
            {/* Floating Orange Scroll-to-Top Button (Matches image_f931b170.png) */}
            <button
              type="button"
              onClick={scrollToTop}
              className="fixed sm:absolute bottom-6 right-6 z-40 w-11 h-11 rounded-lg bg-[#FF8C00] hover:bg-[#E67E00] text-white shadow-xl flex items-center justify-center transition-all cursor-pointer hover:scale-105 active:scale-95"
              title="Kembali ke Atas"
            >
              <ChevronUp className="w-6 h-6 stroke-[3]" />
            </button>

            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white/95 backdrop-blur-sm z-20 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-blue-900 text-white flex items-center justify-center font-bold text-sm">
                  {formQuestionNumber || 1}
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {editingQuestion ? 'Edit Soal Ujian' : 'Tambah Soal Baru'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Formulir Bank Soal CBT SDN Tanjungrejo 2 Kota Malang
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddEditModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveQuestion} noValidate className="p-4 sm:p-6 space-y-6 flex-1">
              {/* Top Metadata Row: Subject, Grade, Weight */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 bg-slate-50/70 rounded-2xl border border-slate-200/80 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Mata Pelajaran *
                  </label>
                  <select
                    value={formSubjectId}
                    onChange={e => setFormSubjectId(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 focus:ring-4 focus:ring-blue-100"
                  >
                    <option value="">-- Pilih Mata Pelajaran --</option>
                    {subjects.map(s => (
                      <option key={s.id} value={s.id}>
                        {toSafeText(s.name, 'Mapel')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Tingkat Kelas *
                  </label>
                  <select
                    value={formGradeLevel}
                    onChange={e => setFormGradeLevel(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 focus:ring-4 focus:ring-blue-100"
                  >
                    {[1, 2, 3, 4, 5, 6].map(num => (
                      <option key={num} value={num}>
                        Kelas {num}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Bobot Nilai (Poin) *
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={1000}
                    step="any"
                    value={formWeight}
                    onChange={e => {
                      const w = Number(e.target.value) || 0;
                      setFormWeight(w);
                      if (formType === 'MULTIPLE_CHOICE' || formType === 'TRUE_FALSE') {
                        setFormOptions(prev => prev.map(opt => ({
                          ...opt,
                          score: opt.key === formCorrectAnswer ? w : opt.score
                        })));
                      }
                    }}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono font-bold text-slate-900 focus:ring-4 focus:ring-blue-100"
                  />
                </div>
              </div>

              {/* SECTION A: FORM UTAMA SOAL (Matches image_3e059875.png) */}
              <div className="space-y-4">
                {/* Row 1: Nomor Soal */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
                  <label className="w-28 shrink-0 text-sm font-semibold text-slate-900">
                    Nomor Soal
                  </label>
                  <div className="w-28">
                    <input
                      type="text"
                      value={formQuestionNumber}
                      onChange={e => setFormQuestionNumber(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                      placeholder="1"
                    />
                  </div>
                </div>

                {/* Row 2: Jenis Soal */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
                  <label className="w-28 shrink-0 text-sm font-semibold text-slate-900">
                    Jenis Soal
                  </label>
                  <div className="w-full max-w-sm">
                    <select
                      value={formType}
                      onChange={e => {
                        const t = e.target.value as QuestionType;
                        setFormType(t);
                        const hasMcOptions =
                          formOptions.length >= 2 &&
                          formOptions.some(o => o.key === 'A');
                        const defaultMcOpts = (selectedKey: string) => [
                          { key: 'A', text: hasMcOptions ? (formOptions[0]?.text || '') : '', score: selectedKey === 'A' ? (Number(formWeight) || 5) : 0 },
                          { key: 'B', text: hasMcOptions ? (formOptions[1]?.text || '') : '', score: selectedKey === 'B' ? (Number(formWeight) || 5) : 0 },
                          { key: 'C', text: hasMcOptions ? (formOptions[2]?.text || '') : '', score: selectedKey === 'C' ? (Number(formWeight) || 5) : 0 },
                          { key: 'D', text: hasMcOptions ? (formOptions[3]?.text || '') : '', score: selectedKey === 'D' ? (Number(formWeight) || 5) : 0 }
                        ];

                        if (t === 'TRUE_FALSE') {
                          setFormCorrectAnswer('TRUE');
                          setFormOptions([
                            { key: 'TRUE', text: 'Benar', score: Number(formWeight) || 5 },
                            { key: 'FALSE', text: 'Salah', score: 0 }
                          ]);
                        } else if (t === 'MULTIPLE_CHOICE') {
                          setFormCorrectAnswer('A');
                          setFormOptions(defaultMcOpts('A'));
                        } else if (t === 'COMPLEX_MULTIPLE_CHOICE') {
                          if (!hasMcOptions) {
                            setFormOptions(defaultMcOpts('A'));
                          }
                          if (formPgkCorrectAnswers.length === 0) setFormPgkCorrectAnswers(['A']);
                        } else if (t === 'MULTIPLE_TRUE_FALSE') {
                          if (formStatements.length === 0) {
                            setFormStatements([
                              { key: 'A', text: '', correctAnswer: 'TRUE', score: 5 },
                              { key: 'B', text: '', correctAnswer: 'FALSE', score: 5 }
                            ]);
                          }
                          const totalScore = formStatements.reduce((sum, s) => sum + (Number(s.score) || 0), 0) || 10;
                          setFormWeight(totalScore);
                        } else {
                          setFormCorrectAnswer('');
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-sky-400 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-200"
                    >
                      <option value="MULTIPLE_CHOICE">Pilihan Ganda</option>
                      <option value="COMPLEX_MULTIPLE_CHOICE">Pilihan Ganda Kompleks</option>
                      <option value="MULTIPLE_TRUE_FALSE">Multiple True / False</option>
                      <option value="TRUE_FALSE">Benar / Salah</option>
                      <option value="SHORT_ANSWER">Isian Singkat</option>
                      <option value="ESSAY">Uraian</option>
                    </select>
                  </div>
                </div>

                {/* Row 3: Uraian Soal */}
                <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-6">
                  <label className="w-28 shrink-0 text-sm font-semibold text-slate-900 pt-2">
                    Uraian Soal
                  </label>
                  <div className="flex-1 w-full">
                    <RichTextEditor
                      value={formQuestionText}
                      onChange={setFormQuestionText}
                      placeholder="Perangkat komputer yang dapat dilihat dan disentuh secara langsung disebut ...."
                      minHeight="140px"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION B & C: AREA JAWABAN & SKOR TABEL (Matches image_f931b170.png) */}
              {(formType === 'MULTIPLE_CHOICE' || formType === 'COMPLEX_MULTIPLE_CHOICE' || formType === 'TRUE_FALSE') && (
                <div className="space-y-4 pt-4 border-t border-slate-200">
                  {/* PGK Settings banner if applicable */}
                  {formType === 'COMPLEX_MULTIPLE_CHOICE' && (
                    <div className="p-4 rounded-2xl bg-purple-50/60 border border-purple-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-purple-900 uppercase tracking-wider">
                          Pengaturan Penilaian Pilihan Ganda Kompleks (PGK)
                        </span>
                        <button
                          type="button"
                          onClick={handleAddOption}
                          className="inline-flex items-center gap-1 text-xs font-bold text-purple-700 bg-purple-100 hover:bg-purple-200 px-3 py-1 rounded-lg cursor-pointer"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Tambah Opsi</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Metode Penilaian</label>
                          <select
                            value={formPgkMethod}
                            onChange={e => setFormPgkMethod(e.target.value as any)}
                            className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white font-medium"
                          >
                            <option value="ALL_OR_NOTHING">A. Nilai Penuh atau Nol (All-or-Nothing)</option>
                            <option value="PARTIAL_WITH_PENALTY">B. Parsial Berdasarkan Jawaban Benar (Penalti Salah)</option>
                            <option value="POINTS_PER_OPTION">C. Bobot per Opsi Jawaban (Skor Jawaban)</option>
                          </select>
                        </div>
                        {formPgkMethod === 'PARTIAL_WITH_PENALTY' && (
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">Penalti Pilihan Salah (Poin Pengurang)</label>
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              value={formPgkPenalty}
                              onChange={e => setFormPgkPenalty(Math.max(0, Number(e.target.value)))}
                              className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white font-mono font-bold"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {formType === 'MULTIPLE_CHOICE' && (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500 font-medium">
                        Pilih radio button pada kolom <strong>Kunci?</strong> untuk menentukan jawaban benar. Skor terisi otomatis sesuai bobot soal ({formWeight} poin) dan dapat disesuaikan.
                      </span>
                      <button
                        type="button"
                        onClick={handleAddOption}
                        className="inline-flex items-center gap-1 text-xs font-bold text-blue-900 bg-blue-50 hover:bg-blue-100 px-3 py-1 rounded-lg cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>Tambah Opsi</span>
                      </button>
                    </div>
                  )}

                  {/* Exact Table Layout Matching image_f931b170.png */}
                  <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                    {/* Header */}
                    <div className="bg-[#f8f9fa] border-b border-slate-200 px-4 py-3 text-xs font-bold text-slate-800 flex items-center">
                      <div className="w-16 sm:w-20 text-center shrink-0">Kunci?</div>
                      <div className="w-16 sm:w-24 text-center shrink-0">Jawaban</div>
                      <div className="flex-1 px-3">Uraian Jawaban</div>
                      <div className="w-28 sm:w-36 text-center sm:text-right shrink-0 pr-2">Skor Jawaban</div>
                    </div>

                    {/* Rows */}
                    <div className="divide-y divide-slate-200 bg-white">
                      {formOptions.map((opt, idx) => {
                        const isChecked = formType === 'COMPLEX_MULTIPLE_CHOICE'
                          ? formPgkCorrectAnswers.includes(opt.key)
                          : formCorrectAnswer === opt.key;

                        return (
                          <div
                            key={opt.key}
                            className={`p-3 sm:p-4 flex flex-col sm:flex-row sm:items-start gap-3 transition-colors ${
                              isChecked ? 'bg-amber-50/20' : 'hover:bg-slate-50/40'
                            }`}
                          >
                            {/* Column 1: Kunci? */}
                            <div className="w-16 sm:w-20 shrink-0 flex items-center justify-center pt-2 sm:pt-4">
                              {formType === 'COMPLEX_MULTIPLE_CHOICE' ? (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => handleTogglePgkKey(opt.key)}
                                  className="w-5 h-5 rounded text-blue-900 border-slate-300 focus:ring-blue-700 cursor-pointer"
                                />
                              ) : (
                                <label className="cursor-pointer relative flex items-center justify-center">
                                  <input
                                    type="radio"
                                    name="cbtCorrectKeyRadio"
                                    checked={isChecked}
                                    onChange={() => handleSelectRadioKey(opt.key)}
                                    className="sr-only"
                                  />
                                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                                    isChecked ? 'border-slate-800 bg-white' : 'border-slate-300 bg-white hover:border-slate-400'
                                  }`}>
                                    {isChecked && (
                                      <div className="w-2.5 h-2.5 rounded-full bg-slate-900" />
                                    )}
                                  </div>
                                </label>
                              )}
                            </div>

                            {/* Column 2: Jawaban (A, B, C, D) */}
                            <div className="w-16 sm:w-24 shrink-0 flex items-center justify-center pt-2 sm:pt-4">
                              <span className="font-bold text-slate-800 text-sm">
                                {opt.key === 'TRUE' ? 'Benar' : opt.key === 'FALSE' ? 'Salah' : opt.key}
                              </span>
                            </div>

                            {/* Column 3: Uraian Jawaban (RichTextEditor per option) */}
                            <div className="flex-1 w-full min-w-0">
                              <RichTextEditor
                                value={opt.text}
                                onChange={val => handleUpdateOptionText(idx, val)}
                                placeholder={`Teks pilihan ${opt.key}...`}
                                minHeight="90px"
                              />
                              {formOptions.length > 2 && formType !== 'TRUE_FALSE' && (
                                <div className="flex justify-end pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveOption(idx)}
                                    className="text-[11px] text-rose-600 hover:text-rose-800 hover:underline flex items-center gap-1 cursor-pointer"
                                  >
                                    <MinusCircle className="w-3 h-3" />
                                    <span>Hapus Pilihan {opt.key}</span>
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Column 4: Skor Jawaban (Numeric input) */}
                            <div className="w-28 sm:w-36 shrink-0 flex sm:justify-end pt-2 sm:pt-4">
                              <input
                                type="number"
                                min={0}
                                step={0.5}
                                value={opt.score}
                                onChange={e => handleUpdateOptionScore(idx, Number(e.target.value))}
                                className="w-24 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-center font-mono font-medium text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-500"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION C-2: MULTIPLE TRUE / FALSE STATEMENTS TABLE */}
              {formType === 'MULTIPLE_TRUE_FALSE' && (
                <div className="space-y-4 pt-4 border-t border-slate-200">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                        Tabel Pernyataan Multiple True / False
                      </h4>
                      <p className="text-xs text-slate-500">
                        Pilih <strong>Benar</strong> atau <strong>Salah</strong> pada kolom kunci jawaban untuk setiap baris pernyataan. Tentukan skor poin masing-masing.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg">
                        Total: {formStatements.reduce((sum, s) => sum + (Number(s.score) || 0), 0)} Poin
                      </span>
                      <button
                        type="button"
                        onClick={handleAddStatement}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 px-3 py-1.5 rounded-lg shadow-2xs transition-colors cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>Tambah Pernyataan</span>
                      </button>
                    </div>
                  </div>

                  {/* 4-Column Table */}
                  <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs bg-white">
                    {/* Header */}
                    <div className="bg-[#f8f9fa] border-b border-slate-200 px-4 py-3 text-xs font-bold text-slate-800 flex items-center">
                      <div className="w-36 text-center shrink-0">Kunci Jawaban</div>
                      <div className="w-16 text-center shrink-0">Jawaban</div>
                      <div className="flex-1 px-3">Uraian Pernyataan</div>
                      <div className="w-28 text-center shrink-0">Skor Jawaban</div>
                      <div className="w-10 text-center shrink-0">Aksi</div>
                    </div>

                    {/* Rows */}
                    <div className="divide-y divide-slate-200">
                      {formStatements.map((stmt, idx) => (
                        <div
                          key={stmt.key}
                          className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-start gap-3 hover:bg-slate-50/40 transition-colors"
                        >
                          {/* Column 1: Kunci Jawaban (Radio button or toggle Benar / Salah) */}
                          <div className="w-36 shrink-0 flex items-center justify-center gap-1.5 pt-2 sm:pt-4">
                            <button
                              type="button"
                              onClick={() => handleUpdateStatementKey(idx, 'TRUE')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer ${
                                stmt.correctAnswer === 'TRUE'
                                  ? 'bg-emerald-600 border-emerald-700 text-white shadow-2xs'
                                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              <Check className={`w-3 h-3 ${stmt.correctAnswer === 'TRUE' ? 'opacity-100' : 'opacity-0'}`} />
                              <span>Benar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateStatementKey(idx, 'FALSE')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer ${
                                stmt.correctAnswer === 'FALSE'
                                  ? 'bg-rose-600 border-rose-700 text-white shadow-2xs'
                                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              <X className={`w-3 h-3 ${stmt.correctAnswer === 'FALSE' ? 'opacity-100' : 'opacity-0'}`} />
                              <span>Salah</span>
                            </button>
                          </div>

                          {/* Column 2: Jawaban (A, B, C, D...) */}
                          <div className="w-16 shrink-0 flex items-center justify-center pt-2 sm:pt-4">
                            <span className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 font-mono text-sm font-bold flex items-center justify-center">
                              {stmt.key}
                            </span>
                          </div>

                          {/* Column 3: Uraian Pernyataan (RichTextEditor) */}
                          <div className="flex-1 min-w-0">
                            <RichTextEditor
                              value={stmt.text}
                              onChange={val => handleUpdateStatementText(idx, val)}
                              placeholder={`Tulis uraian pernyataan ${stmt.key}...`}
                              minHeight="90px"
                            />
                          </div>

                          {/* Column 4: Skor Jawaban (Numeric input) */}
                          <div className="w-28 shrink-0 flex items-center justify-center pt-2 sm:pt-4">
                            <div className="relative">
                              <input
                                type="number"
                                min={0.5}
                                step={0.5}
                                value={stmt.score}
                                onChange={e => handleUpdateStatementScore(idx, Number(e.target.value))}
                                className="w-24 px-3 py-1.5 pr-8 rounded-lg border border-slate-300 bg-white text-center font-mono font-bold text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-100 focus:border-teal-600"
                              />
                              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                                p
                              </span>
                            </div>
                          </div>

                          {/* Column 5: Action (Delete) */}
                          <div className="w-10 shrink-0 flex items-center justify-center pt-2 sm:pt-4">
                            <button
                              type="button"
                              onClick={() => handleRemoveStatement(idx)}
                              disabled={formStatements.length <= 1}
                              title="Hapus Pernyataan"
                              className={`p-1.5 rounded-lg transition-colors ${
                                formStatements.length <= 1
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer'
                              }`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Below table: Add button and summary */}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={handleAddStatement}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-3.5 py-2 rounded-xl transition-colors cursor-pointer"
                    >
                      <PlusCircle className="w-4 h-4" />
                      <span>+ Tambah Pernyataan</span>
                    </button>
                    <span className="text-xs text-slate-500 italic">
                      * Bobot soal otomatis dihitung dari jumlah seluruh skor pernyataan ({formStatements.reduce((sum, s) => sum + (Number(s.score) || 0), 0)} poin).
                    </span>
                  </div>
                </div>
              )}

              {/* SECTION D: ISIAN SINGKAT */}
              {formType === 'SHORT_ANSWER' && (
                <div className="space-y-4 pt-4 border-t border-slate-200 bg-sky-50/50 p-4 rounded-2xl border border-sky-100">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider mb-1">
                      Kunci Jawaban Teks Utama *
                    </label>
                    <input
                      type="text"
                      value={formCorrectAnswer}
                      onChange={e => setFormCorrectAnswer(e.target.value)}
                      placeholder="Contoh: Fotosintesis"
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl border border-sky-200 bg-white text-sm font-semibold focus:ring-4 focus:ring-sky-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider mb-1">
                      Variasi Jawaban Diterima (Dipisahkan tanda koma)
                    </label>
                    <input
                      type="text"
                      value={formAcceptedAnswers}
                      onChange={e => setFormAcceptedAnswers(e.target.value)}
                      placeholder="Contoh: fotosintesa, proses fotosintesis"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:ring-4 focus:ring-sky-100"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Pencocokan jawaban otomatis bersifat fleksibel (tidak membedakan huruf besar/kecil).
                    </p>
                  </div>
                </div>
              )}

              {/* SECTION E: URAIAN (ESSAY) */}
              {formType === 'ESSAY' && (
                <div className="space-y-3 pt-4 border-t border-slate-200 bg-amber-50/50 p-4 rounded-2xl border border-amber-100">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Pedoman Penskoran / Rubrik Koreksi Guru *
                    </label>
                    <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                      Penilaian Manual oleh Guru
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={formRubric || formCorrectAnswer}
                    onChange={e => {
                      setFormRubric(e.target.value);
                      setFormCorrectAnswer(e.target.value);
                    }}
                    placeholder="Contoh kriteria skor: Sebutkan minimal 3 organ pencernaan (skor 3), jika 2 (skor 2), jika 1 (skor 1)..."
                    required
                    className="w-full p-3 rounded-xl border border-amber-200 bg-white text-xs font-medium"
                  />
                </div>
              )}

              {/* Explanation / Pembahasan */}
              <div className="pt-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Pembahasan / Penjelasan Soal (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={formExplanation}
                  onChange={e => setFormExplanation(e.target.value)}
                  placeholder="Pembahasan yang dapat dipelajari siswa setelah ujian selesai..."
                  className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:bg-white"
                />
              </div>

              {/* Modal Footer Buttons */}
              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3 sticky bottom-0 bg-white/95 backdrop-blur-sm py-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShowAddEditModal(false)}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md shadow-blue-900/20 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSaving ? 'Menyimpan...' : editingQuestion ? 'Simpan Perubahan' : 'Simpan Soal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 max-h-[90vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">Impor Soal Massal (CSV / JSON)</h3>
                <p className="text-xs text-slate-500">
                  Dukung format CSV baris atau format JSON terstruktur
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-blue-50 border border-blue-200/80 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportMode('CSV')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-colors ${
                      importMode === 'CSV' ? 'bg-blue-900 text-white' : 'bg-white text-slate-700'
                    }`}
                  >
                    Format CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('JSON')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-colors ${
                      importMode === 'JSON' ? 'bg-blue-900 text-white' : 'bg-white text-slate-700'
                    }`}
                  >
                    Format JSON
                  </button>
                </div>

                <button
                  type="button"
                  onClick={downloadQuestionCsvTemplate}
                  className="px-3 py-1.5 rounded-xl bg-blue-900 text-white font-bold hover:bg-blue-800 transition-colors flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Template CSV</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Tempelkan Isi Dokumen {importMode}:
                </label>
                <textarea
                  rows={6}
                  value={importText}
                  onChange={e => handleParseImportText(e.target.value, importMode)}
                  placeholder={
                    importMode === 'CSV'
                      ? 'questionText,type,optA,optB,optC,optD,correctAnswer,weight\nIbu kota Jawa Timur adalah ...,MULTIPLE_CHOICE,Malang,Surabaya,Kediri,Blitar,B,10'
                      : '[{"questionText": "...", "type": "MULTIPLE_CHOICE", "options": [{"key":"A","text":"..."},{"key":"B","text":"..."}], "correctAnswer": "A", "weight": 10}]'
                  }
                  className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-700"
                />
              </div>

              {/* Preview table */}
              {parsedImportRows.length > 0 && (
                <div>
                  <div className="text-xs font-bold text-slate-800 mb-2">
                    Pratinjau {parsedImportRows.length} Soal Terbaca:
                  </div>
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 text-xs">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 font-bold text-slate-600">
                        <tr>
                          <th className="p-2">No</th>
                          <th className="p-2">Pertanyaan</th>
                          <th className="p-2">Tipe</th>
                          <th className="p-2">Kunci</th>
                          <th className="p-2">Bobot</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedImportRows.map((r, i) => (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="p-2 font-mono text-slate-400">{i + 1}</td>
                            <td className="p-2 font-medium truncate max-w-xs">{toSafeText(r.questionText, '-')}</td>
                            <td className="p-2">{toSafeText(r.type, '-')}</td>
                            <td className="p-2 font-mono font-bold text-emerald-700">{toSafeText(r.correctAnswer, '-')}</td>
                            <td className="p-2 font-mono">{toSafeText(r.weight, '0')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Errors report */}
              {importErrors.length > 0 && (
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-rose-600" />
                    <span>Kesalahan Format Impor:</span>
                  </div>
                  {importErrors.map((err, i) => (
                    <div key={i}>
                      {typeof err === 'string'
                        ? err
                        : `${err?.row > 0 ? `Baris ${err.row}: ` : ''}${extractErrorMessage(err?.reason || err, 'Format baris tidak valid')}`}
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={parsedImportRows.length === 0 || isImporting}
                  onClick={handleExecuteBulkImport}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 shadow-md transition-all cursor-pointer disabled:opacity-40"
                >
                  {isImporting ? 'Menyimpan ke Database...' : `Simpan ${parsedImportRows.length} Soal ke Bank Soal`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Question Preview Modal */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-amber-300 uppercase tracking-widest block">
                  PRATINJAU TAMPILAN CBT
                </span>
                <h4 className="text-base font-extrabold">{toSafeText(previewQuestion.subjectName, 'Mata Pelajaran')}</h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewQuestion(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold">
                <span>Kelas {previewQuestion.gradeLevel}</span>
                <span>•</span>
                <span>Bobot {previewQuestion.weight} Poin</span>
                <span>•</span>
                <span>
                  Tipe:{' '}
                  {previewQuestion.type === 'COMPLEX_MULTIPLE_CHOICE'
                    ? 'Pilihan Ganda Kompleks (PGK)'
                    : previewQuestion.type === 'MULTIPLE_CHOICE'
                    ? 'Pilihan Ganda'
                    : previewQuestion.type === 'MULTIPLE_TRUE_FALSE'
                    ? 'Multiple True / False'
                    : previewQuestion.type === 'TRUE_FALSE'
                    ? 'Benar / Salah'
                    : previewQuestion.type === 'SHORT_ANSWER'
                    ? 'Isian Singkat'
                    : 'Uraian'}
                </span>
              </div>

              <div className="text-base font-bold text-slate-900">
                <FormattedContent content={previewQuestion.questionText} />
              </div>

              {/* Multiple True / False Preview */}
              {previewQuestion.type === 'MULTIPLE_TRUE_FALSE' && previewQuestion.statements && (
                <div className="space-y-3 pt-2">
                  <div className="text-xs font-semibold text-teal-900 bg-teal-50 p-2.5 rounded-xl border border-teal-200">
                    Instruksi: Siswa menentukan Benar (True) atau Salah (False) untuk setiap baris pernyataan secara mandiri.
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                    <div className="bg-[#f8f9fa] border-b border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-800 grid grid-cols-12 gap-2">
                      <div className="col-span-3 text-center">Kunci Jawaban</div>
                      <div className="col-span-1 text-center">Baris</div>
                      <div className="col-span-6">Uraian Pernyataan</div>
                      <div className="col-span-2 text-right">Skor Poin</div>
                    </div>
                    <div className="divide-y divide-slate-200 bg-white">
                      {previewQuestion.statements.map(stmt => (
                        <div key={stmt.key} className="px-4 py-3 text-xs grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-3 text-center">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                stmt.correctAnswer === 'TRUE'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  : 'bg-rose-50 text-rose-800 border-rose-300'
                              }`}
                            >
                              {stmt.correctAnswer === 'TRUE' ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3 text-rose-600" />}
                              <span>{stmt.correctAnswer === 'TRUE' ? 'Benar (True)' : 'Salah (False)'}</span>
                            </span>
                          </div>
                          <div className="col-span-1 text-center font-mono font-bold text-teal-900">
                            {stmt.key}
                          </div>
                          <div className="col-span-6 font-medium text-slate-800">
                            <FormattedContent content={stmt.text} />
                          </div>
                          <div className="col-span-2 text-right font-mono font-bold text-slate-700">
                            {stmt.score} Poin
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Short Answer Preview */}
              {previewQuestion.type === 'SHORT_ANSWER' && (
                <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs">
                  <span className="font-bold text-sky-900 block mb-1">Kunci Jawaban Singkat:</span>
                  <span className="font-mono font-bold text-sky-800 bg-white px-2 py-1 rounded border border-sky-200">
                    {toSafeText(previewQuestion.correctAnswer, '-')}
                  </span>
                  {previewQuestion.acceptedAnswers && previewQuestion.acceptedAnswers.length > 0 && (
                    <div className="mt-2 text-slate-600">
                      Variasi diterima: {previewQuestion.acceptedAnswers.map(a => toSafeText(a, '')).filter(Boolean).join(', ')}
                    </div>
                  )}
                </div>
              )}

              {/* Multiple Choice Preview */}
              {previewQuestion.type === 'MULTIPLE_CHOICE' && previewQuestion.options && (
                <div className="space-y-2 pt-2">
                  {previewQuestion.options.map(opt => (
                    <div
                      key={opt.key}
                      className={`p-3 rounded-xl border flex items-center gap-3 text-sm ${
                        opt.key === previewQuestion.correctAnswer
                          ? 'bg-emerald-50 border-emerald-300 font-bold text-emerald-950'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <span className="w-6 h-6 rounded-lg bg-slate-200 flex items-center justify-center font-bold text-xs">
                        {opt.key}
                      </span>
                      <div className="flex-1">
                        <FormattedContent content={opt.text} />
                      </div>
                      {typeof opt.score === 'number' && (
                        <span className="text-xs font-mono font-semibold text-slate-500">
                          {opt.score} Poin
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Complex Multiple Choice (PGK) Preview */}
              {previewQuestion.type === 'COMPLEX_MULTIPLE_CHOICE' && previewQuestion.options && (
                <div className="space-y-2 pt-2">
                  <div className="text-xs font-semibold text-purple-900 bg-purple-50 p-2.5 rounded-xl border border-purple-200">
                    Instruksi: Siswa dapat memilih lebih dari satu jawaban yang benar (Checkbox).
                  </div>
                  {previewQuestion.options.map(opt => {
                    const isCorrect = (previewQuestion.correctAnswers || []).includes(opt.key) || previewQuestion.correctAnswer?.includes(opt.key);
                    return (
                      <div
                        key={opt.key}
                        className={`p-3 rounded-xl border flex items-center gap-3 text-sm ${
                          isCorrect
                            ? 'bg-emerald-50 border-emerald-300 font-bold text-emerald-950'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded border flex items-center justify-center text-xs ${
                            isCorrect ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isCorrect && '✓'}
                        </div>
                        <span className="w-6 h-6 rounded-lg bg-slate-200 flex items-center justify-center font-bold text-xs">
                          {opt.key}
                        </span>
                        <div className="flex-1">
                          <FormattedContent content={opt.text} />
                        </div>
                        {isCorrect && (
                          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                            Kunci Benar
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {toSafeText(previewQuestion.explanation, '') && (
                <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                  <strong className="block mb-1">Pembahasan:</strong>
                  {toSafeText(previewQuestion.explanation, '')}
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={() => setPreviewQuestion(null)}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold text-xs"
                >
                  Tutup Pratinjau
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={showDeleteModal}
        title="Hapus Soal dari Bank Soal?"
        message="Apakah Anda yakin ingin menghapus butir soal ini? Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Ya, Hapus Soal"
        isDestructive={true}
        isLoading={isDeleting}
        onConfirm={handleDeleteQuestion}
        onCancel={() => {
          if (isDeleting) return;
          setShowDeleteModal(false);
          setQuestionToDelete(null);
        }}
      />
    </div>
  );
};
