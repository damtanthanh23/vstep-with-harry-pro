/**
 * Shared VSTEP Writing Word-Count Cap & Score Normalization Helpers
 * Used by BOTH client heuristic scoring (`src/utils/scoringEngine.ts`)
 * and server AI Writing Examiner (`server/app.ts`) so both produce identical caps.
 */

export interface WritingWordCapInput {
  wordCount: number;
  minWords: number;
  taskFulfilment: number;
  grammar: number;
  vocabulary: number;
  organization: number;
}

export interface WritingWordCapResult {
  taskFulfilment: number;
  grammar: number;
  vocabulary: number;
  organization: number;
  total: number;
  score10: number;
  scoreCap10: number | null;
  capApplied: boolean;
  wordPenaltyReasonVi: string | null;
}

export function countWritingWords(text: string | null | undefined): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z']/g, ''))
    .filter((w) => w.length > 0).length;
}

export function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

export type VstepCefrEstimate = 'Chưa đạt B1' | 'B1' | 'B2' | 'C1';

/**
 * Canonical VSTEP 10-point CEFR band mapping:
 * - < 4.0: Chưa đạt B1
 * - 4.0–5.5: B1
 * - 6.0–8.0: B2
 * - >= 8.5: C1
 */
export function getVstepCefrEstimate(score10: number): VstepCefrEstimate {
  const safe = Number.isFinite(score10) ? score10 : 0;
  if (safe >= 8.5) return 'C1';
  if (safe >= 6.0) return 'B2';
  if (safe >= 4.0) return 'B1';
  return 'Chưa đạt B1';
}

function clampCriterion(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(3, Math.round(value)));
}

/**
 * Applies VSTEP Writing word-count caps strictly proportional to `minWords`:
 * - 0 words -> 0/10
 * - < 20 words -> TF=0, max 1.0/10 (total=1)
 * - < 50% minWords -> TF=0, score10 capped at 2.0/10
 * - 50%..65% minWords -> score10 capped at 3.5/10
 * - 65%..90% minWords -> score10 capped at 6.0/10
 * - >= 90% minWords -> no word-count cap
 */
export function applyWritingWordCountCap(input: WritingWordCapInput): WritingWordCapResult {
  const minRequiredWords = Math.max(1, Math.round(Number(input.minWords) || 120));
  const wordCount = Math.max(0, Math.round(Number(input.wordCount) || 0));

  if (wordCount === 0) {
    return {
      taskFulfilment: 0,
      grammar: 0,
      vocabulary: 0,
      organization: 0,
      total: 0,
      score10: 0,
      scoreCap10: 0,
      capApplied: true,
      wordPenaltyReasonVi: null,
    };
  }

  if (wordCount < 20) {
    return {
      taskFulfilment: 0,
      grammar: 0,
      vocabulary: 1,
      organization: 0,
      total: 1,
      score10: 1.0,
      scoreCap10: 1.0,
      capApplied: true,
      wordPenaltyReasonVi: `Bài viết quá ngắn (${wordCount}/${minRequiredWords} từ — dưới 20 từ), nên tiêu chí Hoàn thành nhiệm vụ bị 0/3 và điểm tối đa bị giới hạn ở 1.0/10.`,
    };
  }

  let taskFulfilment = clampCriterion(input.taskFulfilment);
  const grammar = clampCriterion(input.grammar);
  const vocabulary = clampCriterion(input.vocabulary);
  const organization = clampCriterion(input.organization);

  const wordRatio = wordCount / minRequiredWords;
  const wordPct = Math.round(wordRatio * 100);
  let scoreCap10: number | null = null;
  let wordPenaltyReasonVi: string | null = null;

  if (wordRatio < 0.5) {
    taskFulfilment = 0;
    scoreCap10 = 2.0;
    wordPenaltyReasonVi = `Bài viết mới đạt ${wordCount}/${minRequiredWords} từ (${wordPct}% — dưới 50% yêu cầu tối thiểu), nên tiêu chí Hoàn thành nhiệm vụ bị 0/3 và điểm tối đa bị giới hạn ở 2.0/10.`;
  } else if (wordRatio < 0.65) {
    scoreCap10 = 3.5;
    wordPenaltyReasonVi = `Bài viết mới đạt ${wordCount}/${minRequiredWords} từ (${wordPct}% — trong khoảng 50–65% yêu cầu tối thiểu), nên điểm tối đa bị giới hạn ở 3.5/10.`;
  } else if (wordRatio < 0.9) {
    scoreCap10 = 6.0;
    wordPenaltyReasonVi = `Bài viết mới đạt ${wordCount}/${minRequiredWords} từ (${wordPct}% — chưa đạt 90% yêu cầu tối thiểu), nên điểm tối đa bị giới hạn ở 6.0/10.`;
  }

  const total = taskFulfilment + grammar + vocabulary + organization;
  const uncappedScore10 = roundToHalf((total / 12) * 10);
  const score10 = scoreCap10 !== null ? Math.min(uncappedScore10, scoreCap10) : uncappedScore10;

  return {
    taskFulfilment,
    grammar,
    vocabulary,
    organization,
    total,
    score10,
    scoreCap10,
    capApplied: scoreCap10 !== null && (score10 < uncappedScore10 || wordRatio < 0.5),
    wordPenaltyReasonVi,
  };
}

/**
 * Resolves an attempt's Writing score on the canonical 0-10 VSTEP scale.
 * Prefers `writingScore10` when present; falls back to legacy `writingScore / 24 * 10`.
 */
export function resolveAttemptWritingScore10(
  attempt: { writingScore10?: number; writingScore?: number } | null | undefined
): number | undefined {
  if (!attempt) return undefined;
  if (typeof attempt.writingScore10 === 'number' && Number.isFinite(attempt.writingScore10)) {
    return Math.max(0, Math.min(10, Number(attempt.writingScore10.toFixed(1))));
  }
  if (typeof attempt.writingScore === 'number' && Number.isFinite(attempt.writingScore)) {
    return Math.max(0, Math.min(10, Number(((attempt.writingScore / 24) * 10).toFixed(1))));
  }
  return undefined;
}
