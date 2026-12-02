import { Question, PartAudioMap, getPartRelativeNumber } from '../types/exam';
import { WritingTask, SAMPLE_B1_WRITING_TASKS } from '../types/writing';
import { SpeakingTask, SAMPLE_VSTEP_SPEAKING_TASKS } from '../types/speaking';

export type ExamAuditRuleCode =
  | 'missing_data'
  | 'missing_audio_or_script'
  | 'contradictory_explanation'
  | 'answer_explanation_mismatch'
  | 'missing_explanation_or_evidence';

export interface ExamQualityIssue {
  id: string;
  severity: 'error' | 'warning';
  ruleCode: ExamAuditRuleCode;
  partTabId: number;
  questionId?: number;
  label: string;
  detail: string;
}

export interface ExamQualityReport {
  issues: ExamQualityIssue[];
  errorCount: number;
  warningCount: number;
  ruleCounts: Record<ExamAuditRuleCode, number>;
}

export interface ExamAuditInput {
  testTitle: string;
  audioMode?: 'single' | 'per_part';
  audioUrl?: string;
  partAudioUrls?: PartAudioMap;
  questions: Question[];
  writingTasks?: WritingTask[];
  speakingTasks?: SpeakingTask[];
}

function normalizeAuditText(value?: string | null): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isBlankWritingTask(wt?: WritingTask | null): boolean {
  if (!wt) return true;
  return normalizeAuditText(wt.stimulusText).length === 0;
}

export function isSampleWritingTask(wt?: WritingTask | null): boolean {
  if (!wt || isBlankWritingTask(wt)) return false;
  const sample = SAMPLE_B1_WRITING_TASKS.find((s) => s.partNumber === wt.partNumber);
  if (!sample) return false;
  return normalizeAuditText(wt.stimulusText) === normalizeAuditText(sample.stimulusText);
}

export function isBlankSpeakingTask(st?: SpeakingTask | null): boolean {
  if (!st) return true;
  if (st.partNumber === 1) {
    const clusters = Array.isArray(st.topicClusters) ? st.topicClusters : [];
    const hasAnyQuestion = clusters.some(
      (c) => Array.isArray(c?.questions) && c.questions.some((q) => normalizeAuditText(q).length > 0)
    );
    return !hasAnyQuestion;
  }
  if (st.partNumber === 2) {
    return normalizeAuditText(st.situation).length === 0;
  }
  if (st.partNumber === 3) {
    const hasStatement = normalizeAuditText(st.topicStatement).length > 0;
    const hasCenter =
      normalizeAuditText(st.mindMap?.centralIdea || st.mindMap?.centerTopic).length > 0;
    return !hasStatement && !hasCenter;
  }
  return false;
}

export function isSampleSpeakingTask(st?: SpeakingTask | null): boolean {
  if (!st || isBlankSpeakingTask(st)) return false;
  const sample = SAMPLE_VSTEP_SPEAKING_TASKS.find((s) => s.partNumber === st.partNumber);
  if (!sample) return false;

  if (st.partNumber === 1) {
    const extractQuestions = (task: SpeakingTask) =>
      (task.topicClusters || [])
        .flatMap((c) => c.questions || [])
        .map((q) => normalizeAuditText(q))
        .filter(Boolean)
        .join('||');
    const currentQs = extractQuestions(st);
    const sampleQs = extractQuestions(sample);
    return currentQs.length > 0 && currentQs === sampleQs;
  }

  if (st.partNumber === 2) {
    const currentSit = normalizeAuditText(st.situation);
    const sampleSit = normalizeAuditText(sample.situation);
    return currentSit.length > 0 && currentSit === sampleSit;
  }

  if (st.partNumber === 3) {
    const currentTopic = normalizeAuditText(st.topicStatement);
    const sampleTopic = normalizeAuditText(sample.topicStatement);
    const currentCenter = normalizeAuditText(st.mindMap?.centralIdea || st.mindMap?.centerTopic);
    const sampleCenter = normalizeAuditText(sample.mindMap?.centralIdea || sample.mindMap?.centerTopic);
    return (
      (currentTopic.length > 0 && currentTopic === sampleTopic) ||
      (currentCenter.length > 0 &&
        currentCenter === sampleCenter &&
        (st.mindMap?.nodes || []).map((n) => normalizeAuditText(n)).join('|') ===
          (sample.mindMap?.nodes || []).map((n) => normalizeAuditText(n)).join('|'))
    );
  }

  return false;
}

const SELF_CONTRADICT_REGEX =
  /không liên quan|không thể xác nhận|không có đáp án đúng|cả bốn phương án đều|cả 4 phương án đều|cả bốn phương án|cả 4 phương án|không tìm thấy đáp án|không đủ thông tin để chọn|lỗi đề|mâu thuẫn|không khớp với đáp án/i;

// Matches explicit answer claims such as "Đáp án A", "Đáp án đúng là B", "Chọn C", "Correct answer: D"
const EXPLICIT_ANSWER_GLOBAL_REGEX =
  /(?:đáp án(?:\s*đúng)?(?:\s*là)?|chọn(?:\s*đáp án)?|correct\s*answer(?:\s*is)?)\s*[:\-]?\s*\(?([A-D])\)?(?=\s|$|[.,;:!?)])/gi;

// Negation phrases immediately following "Đáp án X ..." when explaining why a distractor is wrong
const DISTRACTOR_NEGATION_FOLLOWUP_REGEX =
  /^\s*(?:sai|không đúng|không chính xác|không phải|bị loại|loại|nhiễu|gây nhiễu|chưa đúng|chưa chính xác|không phù hợp|is wrong|is incorrect|is not)/i;

/**
 * Extracts an explicitly stated correct answer letter (A-D) from explanation text,
 * ignoring distractor elimination phrases like "Đáp án A sai vì...".
 */
export function extractClaimedAnswerFromExplanation(expText: string): string | null {
  if (!expText) return null;
  const matches = expText.matchAll(EXPLICIT_ANSWER_GLOBAL_REGEX);
  for (const m of matches) {
    const letter = (m[1] || '').toUpperCase();
    if (!letter) continue;
    const matchEnd = (m.index ?? 0) + m[0].length;
    const trailing = expText.slice(matchEnd, matchEnd + 36);
    if (DISTRACTOR_NEGATION_FOLLOWUP_REGEX.test(trailing)) {
      continue;
    }
    return letter;
  }
  return null;
}

/**
 * Pure read-only exam quality auditor.
 * NEVER mutates questions or correctAnswer — produces errors/warnings for manual teacher review only.
 */
export function auditExamQuality(input: ExamAuditInput): ExamQualityReport {
  const {
    testTitle,
    audioMode = 'single',
    audioUrl = '',
    partAudioUrls = {},
    questions = [],
    writingTasks = [],
    speakingTasks,
  } = input;

  const issues: ExamQualityIssue[] = [];

  if (!String(testTitle || '').trim()) {
    issues.push({
      id: 'meta-title',
      severity: 'error',
      ruleCode: 'missing_data',
      partTabId: 1,
      label: 'Cấu hình chung',
      detail: 'Chưa nhập Tên bộ đề thi.',
    });
  }

  if (audioMode === 'single') {
    if (!String(audioUrl || '').trim()) {
      issues.push({
        id: 'audio-single',
        severity: 'warning',
        ruleCode: 'missing_audio_or_script',
        partTabId: 1,
        label: 'File nghe Listening',
        detail: 'Chưa tải lên file MP3 chung cho phần Nghe (hệ thống sẽ đọc bằng giọng TTS dự phòng).',
      });
    }
  } else {
    ([1, 2, 3] as const).forEach((pNum) => {
      const key = `part${pNum}` as keyof PartAudioMap;
      if (!String(partAudioUrls[key] || '').trim()) {
        issues.push({
          id: `audio-p${pNum}`,
          severity: 'warning',
          ruleCode: 'missing_audio_or_script',
          partTabId: pNum,
          label: `Audio Listening Part ${pNum}`,
          detail: `Chưa có file MP3 riêng cho Listening Part ${pNum}.`,
        });
      }
    });
  }

  // Check Reading Passages 1-4
  ([1, 2, 3, 4] as const).forEach((pNum) => {
    const tabId = pNum + 4; // R1=5, R2=6, R3=7, R4=8
    const sampleQ = questions.find((q) => q.section === 'READING' && q.partNumber === pNum);
    const paras = sampleQ?.readingArticle?.paragraphs || [];
    const joinedLen = paras.join(' ').trim().length;
    if (joinedLen < 40) {
      issues.push({
        id: `reading-passage-${pNum}`,
        severity: 'error',
        ruleCode: 'missing_data',
        partTabId: tabId,
        questionId: sampleQ?.id,
        label: `Reading Passage ${pNum}`,
        detail: `Chưa nhập nội dung văn bản bài đọc cho Passage ${pNum}.`,
      });
    }
  });

  // Check each question (strictly read-only, NEVER modifies correctAnswer)
  questions.forEach((q) => {
    const tabId = q.section === 'LISTENING' ? q.partNumber : q.partNumber + 4;
    const relNum = getPartRelativeNumber(q.id, questions);
    const qLabel = `${
      q.section === 'LISTENING' ? `Listening P${q.partNumber}` : `Reading P${q.partNumber}`
    } · Câu ${relNum}`;

    const hasPrompt = (q.prompt || q.notesData?.label || '').trim().length > 0;
    if (!hasPrompt) {
      issues.push({
        id: `q-${q.id}-prompt`,
        severity: 'error',
        ruleCode: 'missing_data',
        partTabId: tabId,
        questionId: q.id,
        label: qLabel,
        detail: 'Thiếu nội dung câu hỏi (Prompt đang để trống).',
      });
    }

    const hasAns = Array.isArray(q.correctAnswer)
      ? q.correctAnswer.some((a) => String(a || '').trim().length > 0)
      : String(q.correctAnswer || '').trim().length > 0;
    if (!hasAns) {
      issues.push({
        id: `q-${q.id}-ans`,
        severity: 'error',
        ruleCode: 'missing_data',
        partTabId: tabId,
        questionId: q.id,
        label: qLabel,
        detail: 'Chưa chọn đáp án đúng (Correct Answer).',
      });
    }

    if (q.options && q.options.length > 0) {
      const emptyOpts = q.options.filter((o) => !(o.text || '').trim()).map((o) => o.id);
      if (emptyOpts.length > 0) {
        issues.push({
          id: `q-${q.id}-opts`,
          severity: 'error',
          ruleCode: 'missing_data',
          partTabId: tabId,
          questionId: q.id,
          label: qLabel,
          detail: `Phương án ${emptyOpts.join(', ')} đang bị bỏ trống nội dung.`,
        });
      }
    }

    if (q.section === 'LISTENING' && !(q.audioScript || '').trim()) {
      issues.push({
        id: `q-${q.id}-script`,
        severity: 'warning',
        ruleCode: 'missing_audio_or_script',
        partTabId: tabId,
        questionId: q.id,
        label: qLabel,
        detail: 'Chưa có Audio Script (Lời thoại giải thích).',
      });
    }

    const expText = (q.explanation || '').trim();
    const evidenceText = (q.evidenceQuote || '').trim();

    // Rule (c): Missing explanation OR missing evidenceQuote (WARNING only)
    if (!expText || !evidenceText) {
      const missingParts: string[] = [];
      if (!expText) missingParts.push('lời giải thích (Explanation)');
      if (!evidenceText) missingParts.push('trích dẫn bằng chứng (Evidence Quote)');
      issues.push({
        id: `q-${q.id}-missing-exp-evidence`,
        severity: 'warning',
        ruleCode: 'missing_explanation_or_evidence',
        partTabId: tabId,
        questionId: q.id,
        label: qLabel,
        detail: `Thiếu ${missingParts.join(' và ')} — nên bổ sung để học viên dễ đối chiếu.`,
      });
    }

    if (expText.length > 0) {
      // Rule (a): Self-contradictory explanation (WARNING only)
      if (SELF_CONTRADICT_REGEX.test(expText)) {
        issues.push({
          id: `q-${q.id}-contradict`,
          severity: 'warning',
          ruleCode: 'contradictory_explanation',
          partTabId: tabId,
          questionId: q.id,
          label: qLabel,
          detail:
            'Cảnh báo: Lời giải thích có cụm từ tự mâu thuẫn / báo không có đáp án phù hợp — giáo viên cần kiểm tra thủ công.',
        });
      }

      // Rule (b): Explanation explicitly states "Đáp án X" different from saved correctAnswer (WARNING only)
      const claimedLetter = extractClaimedAnswerFromExplanation(expText);
      const normalizedCorrect = Array.isArray(q.correctAnswer)
        ? String(q.correctAnswer[0] || '').trim().toUpperCase()
        : String(q.correctAnswer || '').trim().toUpperCase();

      if (
        claimedLetter &&
        normalizedCorrect.length === 1 &&
        ['A', 'B', 'C', 'D'].includes(normalizedCorrect) &&
        claimedLetter !== normalizedCorrect
      ) {
        issues.push({
          id: `q-${q.id}-key-mismatch`,
          severity: 'warning',
          ruleCode: 'answer_explanation_mismatch',
          partTabId: tabId,
          questionId: q.id,
          label: qLabel,
          detail: `Cảnh báo lệch đáp án: Giải thích ghi "Đáp án ${claimedLetter}" nhưng đáp án đang lưu là "${normalizedCorrect}" — giáo viên cần rà soát thủ công (không tự động sửa).`,
        });
      }
    }
  });

  // Check Writing Tasks 1 & 2
  writingTasks.forEach((wt) => {
    const tabId = wt.partNumber === 1 ? 9 : 10;
    if (isBlankWritingTask(wt)) {
      issues.push({
        id: `writing-${wt.partNumber}`,
        severity: 'error',
        ruleCode: 'missing_data',
        partTabId: tabId,
        label: `Writing Task ${wt.partNumber}`,
        detail: `Chưa nhập đề bài (Stimulus Text) cho Writing Task ${wt.partNumber}.`,
      });
    } else if (isSampleWritingTask(wt)) {
      issues.push({
        id: `writing-sample-${wt.partNumber}`,
        severity: 'error',
        ruleCode: 'missing_data',
        partTabId: tabId,
        label: `Writing Task ${wt.partNumber}`,
        detail: `Đề còn dùng Writing mẫu (Task ${wt.partNumber}) — vui lòng nhập đề riêng trước khi xuất bản.`,
      });
    }
  });

  // Check Speaking Parts 1, 2 & 3 when speakingTasks is provided
  if (Array.isArray(speakingTasks)) {
    ([1, 2, 3] as const).forEach((pNum) => {
      const tabId = 10 + pNum; // S1=11, S2=12, S3=13
      const st = speakingTasks.find((t) => t.partNumber === pNum);
      if (!st || isBlankSpeakingTask(st)) {
        issues.push({
          id: `speaking-${pNum}`,
          severity: 'error',
          ruleCode: 'missing_data',
          partTabId: tabId,
          label: `Speaking Part ${pNum}`,
          detail: `Chưa nhập nội dung đề bài cho Speaking Part ${pNum}.`,
        });
      } else if (isSampleSpeakingTask(st)) {
        issues.push({
          id: `speaking-sample-${pNum}`,
          severity: 'error',
          ruleCode: 'missing_data',
          partTabId: tabId,
          label: `Speaking Part ${pNum}`,
          detail: `Đề còn dùng Speaking mẫu (Part ${pNum}) — vui lòng nhập đề riêng trước khi xuất bản.`,
        });
      }
    });
  }

  const ruleCounts: Record<ExamAuditRuleCode, number> = {
    missing_data: 0,
    missing_audio_or_script: 0,
    contradictory_explanation: 0,
    answer_explanation_mismatch: 0,
    missing_explanation_or_evidence: 0,
  };

  let errorCount = 0;
  let warningCount = 0;
  issues.forEach((item) => {
    if (item.severity === 'error') errorCount++;
    else warningCount++;
    ruleCounts[item.ruleCode]++;
  });

  return {
    issues,
    errorCount,
    warningCount,
    ruleCounts,
  };
}
