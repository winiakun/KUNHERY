/**
 * Core CBT Grading Engine for SDN TANJUNGREJO 2
 * Evaluates questions strictly based on the exact weight points configured in Bank Soal.
 *
 * Scoring Rules:
 * 1. Each question has its own weight point from Bank Soal.
 * 2. If student answer is CORRECT, award the question's full weight points.
 * 3. If student answer is WRONG, award 0 points.
 * 4. If question is UNANSWERED (empty), award 0 points.
 * 5. Total score is the exact sum of earned weight points.
 * 6. Detailed breakdown tracks totalScore, totalMaxWeight, correctCount, wrongCount, and unansweredCount.
 */

export interface QuestionData {
  id: string;
  type: 'MULTIPLE_CHOICE' | 'COMPLEX_MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'MULTIPLE_TRUE_FALSE' | 'SHORT_ANSWER' | 'ESSAY';
  questionText: string;
  weight: number;
  correctAnswer?: string;
  correctAnswers?: string[];
  acceptedAnswers?: string[];
  statements?: { key: string; text?: string; correctAnswer?: string; score: number }[];
  pgkMethod?: 'ALL_OR_NOTHING' | 'PARTIAL_WITH_PENALTY' | 'POINTS_PER_OPTION';
  penaltyWrongChoice?: number;
  optionWeights?: Record<string, number>;
}

export interface StudentAnswerData {
  answer: string;
  isFlagged?: boolean;
}

export interface GradingResult {
  objectiveScore: number;
  manualScore: number;
  totalScore: number;
  totalMaxWeight: number;
  finalGrade: number; // Scaled 0 - 100 for secondary display
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  questionCount: number;
  hasEssay: boolean;
  essayGraded: boolean;
  status: 'GRADED' | 'SUBMITTED';
  details: Record<string, {
    earnedWeight: number;
    maxWeight: number;
    isCorrect: boolean;
    isUnanswered: boolean;
    type: string;
  }>;
}

export function gradeExamAttempt(
  questions: QuestionData[],
  answers: Record<string, StudentAnswerData | string | undefined>,
  essayFeedbacks?: Record<string, { score: number; feedback?: string }>
): GradingResult {
  let objectiveScore = 0;
  let manualScore = 0;
  let totalMaxWeight = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  let hasEssay = false;
  const details: GradingResult['details'] = {};

  for (const q of questions) {
    // Strictly read authentic weight from Bank Soal
    const weight = typeof q.weight === 'number' && !isNaN(q.weight)
      ? q.weight
      : (Number(q.weight) >= 0 ? Number(q.weight) : 5);
    totalMaxWeight += weight;

    // Normalize student answer
    const rawAnswer = answers[q.id];
    let studentAns = '';
    if (typeof rawAnswer === 'object' && rawAnswer !== null) {
      studentAns = (rawAnswer as StudentAnswerData).answer ?? '';
    } else if (typeof rawAnswer === 'string') {
      studentAns = rawAnswer;
    }

    const isRawEmpty = studentAns === undefined || studentAns === null || String(studentAns).trim() === '';

    let earned = 0;
    let isCorrect = false;
    let isUnanswered = false;

    if (q.type === 'MULTIPLE_CHOICE') {
      if (isRawEmpty) {
        isUnanswered = true;
        earned = 0;
      } else {
        const cleanCorrect = String(q.correctAnswer || '').trim().toUpperCase();
        const cleanStudent = String(studentAns).trim().toUpperCase();

        if (q.optionWeights && typeof q.optionWeights[cleanStudent] === 'number') {
          earned = q.optionWeights[cleanStudent];
          if (cleanStudent === cleanCorrect || earned >= weight * 0.99) {
            isCorrect = true;
          }
        } else if (cleanStudent === cleanCorrect) {
          earned = weight;
          isCorrect = true;
        } else {
          earned = 0;
          isCorrect = false;
        }
      }
      objectiveScore += earned;
    } else if (q.type === 'TRUE_FALSE') {
      if (isRawEmpty) {
        isUnanswered = true;
        earned = 0;
      } else {
        const cleanCorrect = String(q.correctAnswer || '').trim().toUpperCase();
        const cleanStudent = String(studentAns).trim().toUpperCase();

        if (cleanStudent === cleanCorrect) {
          earned = weight;
          isCorrect = true;
        } else {
          earned = 0;
          isCorrect = false;
        }
      }
      objectiveScore += earned;
    } else if (q.type === 'SHORT_ANSWER') {
      if (isRawEmpty) {
        isUnanswered = true;
        earned = 0;
      } else {
        const studentClean = String(studentAns).trim().toLowerCase();
        const correctClean = String(q.correctAnswer || '').trim().toLowerCase();
        const accepted = (q.acceptedAnswers || []).map(a => String(a).trim().toLowerCase()).filter(Boolean);

        if (studentClean && (studentClean === correctClean || accepted.includes(studentClean))) {
          earned = weight;
          isCorrect = true;
        } else {
          earned = 0;
          isCorrect = false;
        }
      }
      objectiveScore += earned;
    } else if (q.type === 'COMPLEX_MULTIPLE_CHOICE') {
      let chosenList: string[] = [];
      if (!isRawEmpty) {
        try {
          const parsed = JSON.parse(studentAns);
          if (Array.isArray(parsed)) {
            chosenList = parsed.map(x => String(x).trim().toUpperCase());
          } else {
            chosenList = String(studentAns).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
          }
        } catch {
          chosenList = String(studentAns).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
        }
      }

      if (chosenList.length === 0) {
        isUnanswered = true;
        earned = 0;
      } else {
        const chosenSet = new Set(chosenList);
        const correctList: string[] = (q.correctAnswers || (q.correctAnswer ? [q.correctAnswer] : []))
          .map(x => String(x).trim().toUpperCase())
          .filter(Boolean);
        const correctSet = new Set(correctList);
        const pgkMethod = q.pgkMethod || 'ALL_OR_NOTHING';

        if (pgkMethod === 'ALL_OR_NOTHING') {
          const allCorrect = correctList.length > 0 &&
            correctList.every(k => chosenSet.has(k)) &&
            chosenList.every(k => correctSet.has(k));

          if (allCorrect) {
            earned = weight;
            isCorrect = true;
          } else {
            earned = 0;
            isCorrect = false;
          }
        } else if (pgkMethod === 'PARTIAL_WITH_PENALTY') {
          const numCorrect = correctList.length;
          if (numCorrect > 0) {
            let correctChosen = 0;
            let wrongChosen = 0;

            chosenSet.forEach(k => {
              if (correctSet.has(k)) correctChosen++;
              else wrongChosen++;
            });

            const penalty = Math.max(0, Number(q.penaltyWrongChoice) || 0);
            const raw = (correctChosen / numCorrect) * weight - (wrongChosen * penalty);
            earned = Math.max(0, Math.min(weight, Math.round(raw * 100) / 100));
            if (earned >= weight * 0.99) {
              isCorrect = true;
            } else if (earned > 0) {
              isCorrect = true;
            }
          }
        } else if (pgkMethod === 'POINTS_PER_OPTION') {
          const optionWeights = q.optionWeights || {};
          let sum = 0;
          chosenSet.forEach(k => {
            if (typeof optionWeights[k] === 'number') sum += optionWeights[k];
          });
          earned = Math.max(0, Math.min(weight, Math.round(sum * 100) / 100));
          if (earned >= weight * 0.99) {
            isCorrect = true;
          } else if (earned > 0) {
            isCorrect = true;
          }
        }
      }
      objectiveScore += earned;
    } else if (q.type === 'MULTIPLE_TRUE_FALSE') {
      const statements = q.statements || [];
      let studentStatementMap: Record<string, string> = {};
      if (typeof studentAns === 'object' && studentAns !== null) {
        studentStatementMap = studentAns as Record<string, string>;
      } else if (!isRawEmpty) {
        try {
          const parsed = JSON.parse(studentAns);
          if (typeof parsed === 'object' && parsed !== null) {
            studentStatementMap = parsed;
          }
        } catch {
          // ignore
        }
      }

      const answeredKeys = Object.keys(studentStatementMap).filter(k => !!studentStatementMap[k]);
      if (answeredKeys.length === 0) {
        isUnanswered = true;
        earned = 0;
      } else {
        let totalEarned = 0;
        let allStatementsCorrect = statements.length > 0;

        for (const stmt of statements) {
          const stmtKey = stmt.key;
          const correctVal = String(stmt.correctAnswer || 'TRUE').trim().toUpperCase();
          const studentVal = String(studentStatementMap[stmtKey] || '').trim().toUpperCase();
          const stmtScore = Number(stmt.score) || 0;

          if (studentVal && studentVal === correctVal) {
            totalEarned += stmtScore;
          } else {
            allStatementsCorrect = false;
          }
        }

        earned = Math.min(weight, totalEarned);
        if (allStatementsCorrect && statements.length > 0) {
          isCorrect = true;
        } else if (earned > 0) {
          isCorrect = true;
        } else {
          isCorrect = false;
        }
      }
      objectiveScore += earned;
    } else if (q.type === 'ESSAY') {
      hasEssay = true;
      if (isRawEmpty) {
        isUnanswered = true;
        earned = 0;
      } else {
        // Teacher manual grading mechanism
        if (essayFeedbacks && essayFeedbacks[q.id]) {
          const teacherScore = Number(essayFeedbacks[q.id].score) || 0;
          earned = Math.max(0, Math.min(weight, teacherScore));
          manualScore += earned;
          if (earned > 0) isCorrect = true;
        } else {
          earned = 0;
          // Pending teacher review
        }
      }
    }

    if (isUnanswered) {
      unansweredCount++;
    } else if (isCorrect) {
      correctCount++;
    } else {
      wrongCount++;
    }

    details[q.id] = {
      earnedWeight: earned,
      maxWeight: weight,
      isCorrect,
      isUnanswered,
      type: q.type
    };
  }

  const totalScore = objectiveScore + manualScore;
  const finalGrade = totalMaxWeight > 0
    ? Math.round((totalScore / totalMaxWeight) * 100 * 10) / 10
    : 0;

  const essayGraded = !hasEssay || (!!essayFeedbacks && Object.keys(essayFeedbacks).length > 0);
  const status: GradingResult['status'] = (hasEssay && !essayGraded) ? 'SUBMITTED' : 'GRADED';

  return {
    objectiveScore,
    manualScore,
    totalScore,
    totalMaxWeight,
    finalGrade,
    correctCount,
    wrongCount,
    unansweredCount,
    questionCount: questions.length,
    hasEssay,
    essayGraded,
    status,
    details
  };
}
