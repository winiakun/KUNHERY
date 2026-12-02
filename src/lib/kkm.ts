export type KkmStatusLabel = 'LULUS KKM' | 'TIDAK LULUS KKM' | 'KKM Belum Diatur' | 'Menunggu';

export interface KkmEvaluation {
  kkm: number | null;
  hasKkm: boolean;
  isPassed: boolean | null;
  statusLabel: KkmStatusLabel;
}

/**
 * Parses and validates an exam KKM value (must be finite number in [0, 100]).
 * Preserves 0 as a valid KKM and returns null for missing/invalid legacy values.
 */
export function parseValidKkm(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

/**
 * Evaluates student finalGrade against the specific exam's KKM.
 * Rule:
 * - finalGrade >= kkm -> LULUS KKM
 * - finalGrade < kkm  -> TIDAK LULUS KKM
 */
export function evaluateKkm(
  finalGrade: number | null | undefined,
  kkmRaw: unknown
): KkmEvaluation {
  const kkm = parseValidKkm(kkmRaw);
  if (kkm === null) {
    return {
      kkm: null,
      hasKkm: false,
      isPassed: null,
      statusLabel: 'KKM Belum Diatur'
    };
  }

  if (typeof finalGrade !== 'number' || !Number.isFinite(finalGrade)) {
    return {
      kkm,
      hasKkm: true,
      isPassed: null,
      statusLabel: 'Menunggu'
    };
  }

  const isPassed = finalGrade >= kkm;
  return {
    kkm,
    hasKkm: true,
    isPassed,
    statusLabel: isPassed ? 'LULUS KKM' : 'TIDAK LULUS KKM'
  };
}
