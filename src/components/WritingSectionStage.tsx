import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  PenTool,
  CheckCircle2,
  Info,
  ChevronRight,
  Sparkles,
  Clock,
  Play,
  Pause,
  RotateCcw,
  BookOpen,
  PlusCircle,
  CheckSquare,
  Languages,
  Wand2,
  Loader2,
  Volume2,
  Check,
  Copy,
  AlertTriangle,
} from 'lucide-react';
import { WritingTask, WritingSubmission, SAMPLE_B1_WRITING_TASKS } from '../types/writing';
import { examAudioManager } from '../utils/audioManager';
import { useAuth } from '../context/AuthContext';
import { formatAiErrorMessage, parseAiResponseError } from '../utils/aiErrorHelper';
import { aiFetch, isAiTimeoutError } from '../utils/aiFetch';
import { getVstepCefrEstimate, VstepCefrEstimate } from '../../shared/writingWordCap';

interface InStageWritingCoachResult {
  overallBand10: number;
  cefrEstimate: VstepCefrEstimate | string;
  criteria: {
    taskFulfillment: number;
    organization: number;
    vocabulary: number;
    grammar: number;
  };
  summaryVi: string;
  sentenceCorrections: Array<{
    original: string;
    improved: string;
    reasonVi: string;
  }>;
  upgradedSample: string;
}

interface WritingSectionStageProps {
  tasks?: WritingTask[];
  submission: WritingSubmission;
  activeTaskIndex?: number;
  onTaskIndexChange?: (idx: 0 | 1) => void;
  isReviewMode?: boolean;
  mode?: 'exam' | 'practice';
  selectedParts?: string[];
  nextSectionLabel?: string;
  onChange: (submission: WritingSubmission) => void;
  onProceedToReview: () => void;
}

interface PhraseCategory {
  label: string;
  band: 'B1' | 'B2' | 'C1';
  phrases: { en: string; vi: string }[];
}

const TASK1_PHRASE_BANK: PhraseCategory[] = [
  {
    label: 'Mở đầu thư & Hỏi thăm',
    band: 'B1',
    phrases: [
      {
        en: 'Dear [Name],\n\nI hope this email finds you and your family in good health and high spirits. ',
        vi: 'Lời chào & hỏi thăm sức khỏe trang trọng/thân mật',
      },
      {
        en: 'It was such a pleasure to receive your last letter. I am writing this email to share some exciting news with you. ',
        vi: 'Vui mừng khi nhận thư & nêu lý do viết phản hồi',
      },
    ],
  },
  {
    label: 'Trả lời yêu cầu & Đưa lời khuyên',
    band: 'B2',
    phrases: [
      {
        en: 'Regarding your question about..., I would strongly recommend that you consider... ',
        vi: 'Trả lời câu hỏi trong đề & đưa ra gợi ý B2',
      },
      {
        en: 'From my personal experience, it would be a great idea if you could... because it allows you to... ',
        vi: 'Đưa lời khuyên dựa trên trải nghiệm cá nhân',
      },
      {
        en: 'Furthermore, another important point worth mentioning is that... ',
        vi: 'Bổ sung ý thứ 2/thứ 3 trong bức thư',
      },
    ],
  },
  {
    label: 'Kết thư & Hẹn gặp lại',
    band: 'B2',
    phrases: [
      {
        en: '\n\nPlease let me know if you need any further information. I look forward to hearing from you soon.\n\nWarm regards,\n[Your Name]',
        vi: 'Kết thư chuẩn VSTEP B1–B2 hoàn chỉnh',
      },
    ],
  },
];

const TASK2_PHRASE_BANK: PhraseCategory[] = [
  {
    label: 'Mở bài học thuật (Introduction)',
    band: 'B2',
    phrases: [
      {
        en: 'In recent years, the issue of ... has attracted considerable public attention and sparked heated debate. ',
        vi: 'Câu dẫn nhập chủ đề xã hội chuẩn B2–C1',
      },
      {
        en: 'While some people argue that ..., I firmly believe that this trend brings both significant benefits and potential drawbacks. ',
        vi: 'Câu luận điểm (Thesis Statement) cân bằng 2 mặt',
      },
    ],
  },
  {
    label: 'Triển khai Luận điểm (Body Paragraphs)',
    band: 'B2',
    phrases: [
      {
        en: '\n\nOn the one hand, there are several compelling reasons why ... First and foremost, ... ',
        vi: 'Mở đoạn thân bài 1 + Luận điểm chính đầu tiên',
      },
      {
        en: 'Moreover, a clear illustration of this is that ... As a result, individuals and society as a whole can benefit greatly from ... ',
        vi: 'Đưa dẫn chứng thực tế & phân tích hệ quả',
      },
      {
        en: '\n\nOn the other hand, despite the aforementioned advantages, we should not overlook the negative impacts of ... ',
        vi: 'Chuyển đoạn phản biện / mặt đối lập mượt mà',
      },
    ],
  },
  {
    label: 'Cấu trúc ăn điểm C1 & Kết luận',
    band: 'C1',
    phrases: [
      {
        en: 'Not only does this phenomenon enhance ..., but it also plays a pivotal role in fostering ... ',
        vi: 'Cấu trúc đảo ngữ Not only... but also ăn điểm C1',
      },
      {
        en: '\n\nIn conclusion, taking all the aforementioned factors into account, I am convinced that ... Only by combining joint efforts can we achieve sustainable results.',
        vi: 'Kết bài tổng kết sắc bén kèm thông điệp hành động',
      },
    ],
  },
];

export const WritingSectionStage: React.FC<WritingSectionStageProps> = ({
  tasks = SAMPLE_B1_WRITING_TASKS,
  submission,
  activeTaskIndex: controlledIndex,
  onTaskIndexChange,
  isReviewMode = false,
  mode = 'practice',
  selectedParts,
  nextSectionLabel,
  onChange,
  onProceedToReview,
}) => {
  const { userProfile } = useAuth();
  const visibleTaskIndices = useMemo<Array<0 | 1>>(() => {
    if (mode === 'practice' && selectedParts && selectedParts.length > 0) {
      const filtered: Array<0 | 1> = [];
      if (selectedParts.includes('W1')) filtered.push(0);
      if (selectedParts.includes('W2')) filtered.push(1);
      if (filtered.length > 0) return filtered;
    }
    return [0, 1];
  }, [mode, selectedParts]);

  const [internalTaskIndex, setInternalTaskIndex] = useState<0 | 1>(
    () => visibleTaskIndices[0] ?? 0
  );
  const [showSampleAnswer, setShowSampleAnswer] = useState(false);
  const [showPhraseBank, setShowPhraseBank] = useState(true);
  const [showPromptTips, setShowPromptTips] = useState(false);
  const rawActiveTaskIndex = (controlledIndex !== undefined ? controlledIndex : internalTaskIndex) as 0 | 1;
  const activeTaskIndex: 0 | 1 = visibleTaskIndices.includes(rawActiveTaskIndex)
    ? rawActiveTaskIndex
    : visibleTaskIndices[0];

  const taskPromptTopRef = useRef<HTMLDivElement | null>(null);
  const prevActiveTaskRef = useRef<0 | 1>(activeTaskIndex);

  useEffect(() => {
    if (!visibleTaskIndices.includes(rawActiveTaskIndex)) {
      const fallbackIdx = visibleTaskIndices[0];
      setInternalTaskIndex(fallbackIdx);
      onTaskIndexChange?.(fallbackIdx);
    }
  }, [visibleTaskIndices, rawActiveTaskIndex, onTaskIndexChange]);

  useEffect(() => {
    if (prevActiveTaskRef.current !== activeTaskIndex) {
      prevActiveTaskRef.current = activeTaskIndex;
      if (taskPromptTopRef.current) {
        taskPromptTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, [activeTaskIndex]);

  // In-Stage AI Writing Coach state (per task index 0 | 1)
  const [coachResultByTask, setCoachResultByTask] = useState<
    Record<number, InStageWritingCoachResult | null>
  >({});
  const [isCoaching, setIsCoaching] = useState<boolean>(false);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [confirmUnderMinWords, setConfirmUnderMinWords] = useState<boolean>(false);
  const [appliedCorrections, setAppliedCorrections] = useState<Record<string, boolean>>({});
  const [copiedUpgradedSample, setCopiedUpgradedSample] = useState<boolean>(false);

  // Per-task countdown timer: Task 1 = 20 mins (1200s), Task 2 = 40 mins (2400s)
  const [task1SecondsLeft, setTask1SecondsLeft] = useState<number>(20 * 60);
  const [task2SecondsLeft, setTask2SecondsLeft] = useState<number>(40 * 60);
  const [isTaskTimerRunning, setIsTaskTimerRunning] = useState<boolean>(!isReviewMode);

  useEffect(() => {
    if (isReviewMode || !isTaskTimerRunning) return;
    const interval = window.setInterval(() => {
      if (activeTaskIndex === 0) {
        setTask1SecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      } else {
        setTask2SecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeTaskIndex, isTaskTimerRunning, isReviewMode]);

  // Local controlled text state to eliminate dropped keystrokes & render loops with App.tsx autosave
  const [localTask1Text, setLocalTask1Text] = useState<string>(submission.task1Text || '');
  const [localTask2Text, setLocalTask2Text] = useState<string>(submission.task2Text || '');
  const localTextsRef = useRef({
    task1Text: submission.task1Text || '',
    task2Text: submission.task2Text || '',
  });
  const lastEmittedRef = useRef({
    task1Text: submission.task1Text || '',
    task2Text: submission.task2Text || '',
  });
  const submissionRef = useRef<WritingSubmission>(submission);
  const onChangeRef = useRef(onChange);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coachAbortRef = useRef<AbortController | null>(null);

  submissionRef.current = submission;
  onChangeRef.current = onChange;

  const countWords = useCallback((text: string): number => {
    return text
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0).length;
  }, []);

  // Sync from parent ONLY when submission genuinely changes externally (e.g. test switch or draft restore)
  useEffect(() => {
    const incoming1 = submission.task1Text || '';
    const incoming2 = submission.task2Text || '';
    if (incoming1 !== lastEmittedRef.current.task1Text) {
      lastEmittedRef.current.task1Text = incoming1;
      localTextsRef.current.task1Text = incoming1;
      setLocalTask1Text((prev) => (prev === incoming1 ? prev : incoming1));
    }
    if (incoming2 !== lastEmittedRef.current.task2Text) {
      lastEmittedRef.current.task2Text = incoming2;
      localTextsRef.current.task2Text = incoming2;
      setLocalTask2Text((prev) => (prev === incoming2 ? prev : incoming2));
    }
  }, [submission.task1Text, submission.task2Text]);

  const flushToParent = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const t1 = localTextsRef.current.task1Text;
    const t2 = localTextsRef.current.task2Text;
    if (
      t1 === lastEmittedRef.current.task1Text &&
      t2 === lastEmittedRef.current.task2Text
    ) {
      return;
    }
    lastEmittedRef.current = { task1Text: t1, task2Text: t2 };
    onChangeRef.current({
      ...submissionRef.current,
      task1Text: t1,
      task1WordCount: countWords(t1),
      task2Text: t2,
      task2WordCount: countWords(t2),
    });
  }, [countWords]);

  useEffect(() => {
    return () => {
      flushToParent();
      coachAbortRef.current?.abort();
    };
  }, [flushToParent]);

  const setActiveTaskIndex = (idx: 0 | 1) => {
    flushToParent();
    setInternalTaskIndex(idx);
    setCoachError(null);
    onTaskIndexChange?.(idx);
  };

  const activeTasks = tasks && tasks.length >= 2 ? tasks : SAMPLE_B1_WRITING_TASKS;
  const task = activeTasks[activeTaskIndex] || activeTasks[0];

  const currentText = activeTaskIndex === 0 ? localTask1Text : localTask2Text;
  const activeCoachResult = coachResultByTask[activeTaskIndex] || null;

  const updateCurrentTaskText = (newText: string, immediate = false) => {
    if (isReviewMode) return;
    if (activeTaskIndex === 0) {
      localTextsRef.current.task1Text = newText;
      setLocalTask1Text(newText);
    } else {
      localTextsRef.current.task2Text = newText;
      setLocalTask2Text(newText);
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (immediate) {
      flushToParent();
    } else {
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        flushToParent();
      }, 500);
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    updateCurrentTaskText(e.target.value, false);
  };

  const handleInsertPhrase = (phraseEn: string) => {
    if (isReviewMode || mode === 'exam') return;
    const trimmed = currentText.trimEnd();
    const separator =
      trimmed.length === 0
        ? ''
        : phraseEn.startsWith('\n')
        ? ''
        : ' ';
    updateCurrentTaskText(`${trimmed}${separator}${phraseEn}`, true);
  };

  const handleRunAiCoach = async (forceUnderMinWords: boolean = false) => {
    if (isCoaching) return;
    flushToParent();
    const trimmed = currentText.trim();
    const words = countWords(trimmed);
    const minRequired = task.minWords || (task.partNumber === 1 ? 120 : 250);
    if (words < 10) {
      setConfirmUnderMinWords(false);
      setCoachError(
        'Bạn vui lòng viết tối thiểu 10 từ tiếng Anh trước khi bấm Chấm thử & Sửa lỗi AI.'
      );
      return;
    }
    if (words < minRequired && !forceUnderMinWords) {
      setCoachError(null);
      setConfirmUnderMinWords(true);
      return;
    }

    setConfirmUnderMinWords(false);
    setIsCoaching(true);
    setCoachError(null);
    coachAbortRef.current?.abort();
    const controller = new AbortController();
    coachAbortRef.current = controller;

    try {
      const response = await aiFetch('/api/ai/coach-writing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskNumber: task.partNumber,
          promptText: `${task.instruction || ''}\n${task.stimulusText || ''}`.trim(),
          studentText: trimmed,
          minWords: minRequired,
          sampleAnswer: task.sampleAnswer || '',
        }),
      });
      if (!response.ok) {
        const msg = await parseAiResponseError(
          response,
          userProfile?.role,
          'Máy chủ chấm AI Writing tạm thời bận.'
        );
        throw new Error(msg);
      }
      const data: InStageWritingCoachResult = await response.json();
      setCoachResultByTask((prev) => ({
        ...prev,
        [activeTaskIndex]: data,
      }));
    } catch (err: any) {
      if (isAiTimeoutError(err)) {
        setCoachError(formatAiErrorMessage({ error: err, role: userProfile?.role, isTimeout: true }));
      } else if (err?.name === 'AbortError') {
        // Superseded by a newer coach request or unmount — stay silent
      } else {
        setCoachError(
          err?.message ||
            formatAiErrorMessage({ error: err, role: userProfile?.role, isNetworkError: true })
        );
      }
    } finally {
      if (coachAbortRef.current === controller) {
        coachAbortRef.current = null;
      }
      setIsCoaching(false);
    }
  };

  const handleApplyCorrection = (original: string, improved: string, corrKey: string) => {
    if (isReviewMode) return;
    const origTrim = original.trim();
    const impTrim = improved.trim();
    if (!impTrim) return;

    let updatedText = currentText;
    if (origTrim && currentText.includes(origTrim)) {
      updatedText = currentText.replace(origTrim, impTrim);
    } else {
      updatedText = currentText.trim()
        ? `${currentText.trim()}\n${impTrim}`
        : impTrim;
    }
    updateCurrentTaskText(updatedText, true);
    setAppliedCorrections((prev) => ({ ...prev, [corrKey]: true }));
  };

  const task1WordCount = useMemo(() => countWords(localTask1Text), [localTask1Text, countWords]);
  const task2WordCount = useMemo(() => countWords(localTask2Text), [localTask2Text, countWords]);
  const wordCount = activeTaskIndex === 0 ? task1WordCount : task2WordCount;
  const isUnder = wordCount < task.minWords;

  const currentTimerSeconds = activeTaskIndex === 0 ? task1SecondsLeft : task2SecondsLeft;
  const formatTaskTimer = (sec: number): string => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleResetTaskTimer = () => {
    if (activeTaskIndex === 0) {
      setTask1SecondsLeft(20 * 60);
    } else {
      setTask2SecondsLeft(40 * 60);
    }
  };

  // Real-Time VSTEP Writing Structure Analyzer
  const structureChecks = useMemo(() => {
    const text = currentText.trim();
    const lower = text.toLowerCase();
    const paragraphs = text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    if (activeTaskIndex === 0) {
      // Task 1: Letter / Email
      const hasGreeting = /^(dear|hi|hello)\b/i.test(text);
      const hasPurpose =
        /\b(writing|write|hope you|how are you|received your|thank you for|reply to|response to|let you know)\b/i.test(
          lower
        );
      const hasParagraphs = paragraphs.length >= 3;
      const hasSignOff =
        /\b(regards|wishes|sincerely|faithfully|love|take care|yours|see you soon|hearing from you)\b/i.test(
          lower
        );

      return [
        { label: 'Lời chào mở thư (Dear...)', done: hasGreeting },
        { label: 'Mục đích viết thư rõ ràng', done: hasPurpose },
        { label: `Chia đoạn hợp lý (${paragraphs.length}/3+ đoạn)`, done: hasParagraphs },
        { label: 'Lời kết thư (Best regards...)', done: hasSignOff },
      ];
    } else {
      // Task 2: Essay
      const hasIntro = wordCount >= 30 && paragraphs.length >= 1;
      const hasBodyParagraphs = paragraphs.length >= 3;
      const linkingMatches =
        lower.match(
          /\b(however|furthermore|moreover|therefore|in addition|on the other hand|firstly|secondly|first of all|consequently|nevertheless|although|despite|for instance|for example|as a result)\b/g
        ) || [];
      const hasLinkingWords = linkingMatches.length >= 3;
      const hasConclusion =
        /\b(in conclusion|to sum up|all in all|to conclude|in summary|overall|taking everything into account)\b/i.test(
          lower
        );

      return [
        { label: 'Mở bài dẫn nhập chủ đề', done: hasIntro },
        { label: `Bố cục ≥ 3 đoạn (${paragraphs.length} đoạn)`, done: hasBodyParagraphs },
        { label: `Từ nối học thuật (${linkingMatches.length}/3+ từ)`, done: hasLinkingWords },
        { label: 'Kết bài (In conclusion...)', done: hasConclusion },
      ];
    }
  }, [currentText, activeTaskIndex, wordCount]);

  const activePhraseBank = activeTaskIndex === 0 ? TASK1_PHRASE_BANK : TASK2_PHRASE_BANK;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
      {/* Official VSTEP Writing Paper Header Banner */}
      <div className="mb-6 rounded-3xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-5 shadow-xs flex flex-col lg:flex-row items-center justify-between gap-4">
        <div className="text-center lg:text-left">
          <div className="inline-flex items-center gap-2.5 rounded-2xl bg-[#F3E5FF] dark:bg-purple-950/60 border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] px-5 py-1.5 mb-2">
            <h2 className="text-xl sm:text-2xl font-black tracking-[0.15em] text-[#8438C8] dark:text-purple-200 uppercase">
              WRITING
            </h2>
            <span
              className={`rounded-lg px-2 py-0.5 text-xs font-black uppercase tracking-wider ${
                mode === 'exam'
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#8438C8] text-white'
              }`}
            >
              {mode === 'exam' ? 'Chế độ Thi thử' : 'Chế độ Luyện tập'}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center lg:justify-start gap-3 text-xs font-black text-[#4B4B4B] dark:text-slate-300">
            <span>
              Time allotted:{' '}
              {(visibleTaskIndices.includes(0) ? 20 : 0) +
                (visibleTaskIndices.includes(1) ? 40 : 0)}{' '}
              minutes
            </span>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span>
              Number of {visibleTaskIndices.length === 1 ? 'task' : 'tasks'}:{' '}
              {visibleTaskIndices.length}
            </span>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span className="text-[#8438C8] dark:text-purple-300">
              {visibleTaskIndices.length === 1
                ? `Luyện riêng Writing Task ${visibleTaskIndices[0] + 1}`
                : 'Điểm Writing = (Task 1 + Task 2 × 2) / 3'}
            </span>
          </div>
        </div>

        {/* Per-Task Recommended Countdown Timer + Task Selector Tabs */}
        <div className="flex flex-col sm:flex-row lg:flex-col items-center lg:items-end gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {/* Independent Task 1 (20m) / Task 2 (40m) Countdown Timer */}
            {!isReviewMode && (
              <div
                className={`inline-flex items-center gap-2 rounded-2xl border-2 border-b-4 px-3.5 py-2 text-xs font-black tabular-nums transition-colors ${
                  currentTimerSeconds <= 180
                    ? 'border-rose-400 border-b-rose-600 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 animate-pulse'
                    : 'border-purple-200 border-b-purple-300 dark:border-purple-800 bg-purple-50/70 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200'
                }`}
                title="Đồng hồ bấm giờ khuyến nghị riêng cho từng Task (Task 1: 20 phút, Task 2: 40 phút)"
              >
                <Clock className="h-4 w-4 text-[#A560E8]" />
                <span>
                  Giờ Task {task.partNumber}: {formatTaskTimer(currentTimerSeconds)}
                </span>
                <button
                  type="button"
                  onClick={() => setIsTaskTimerRunning((prev) => !prev)}
                  className="p-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-purple-100 dark:hover:bg-slate-700 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-slate-700 cursor-pointer"
                  title={isTaskTimerRunning ? 'Tạm dừng đồng hồ Task' : 'Tiếp tục đếm ngược'}
                 aria-label={isTaskTimerRunning ? 'Tạm dừng đồng hồ Task' : 'Tiếp tục đếm ngược'}>
                  {isTaskTimerRunning ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  onClick={handleResetTaskTimer}
                  className="p-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-purple-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 border border-purple-200 dark:border-slate-700 cursor-pointer"
                  title="Đặt lại đồng hồ Task này"
                 aria-label="Đặt lại đồng hồ Task này">
                  <RotateCcw className="h-3 w-3" />
                </button>
              </div>
            )}

            {visibleTaskIndices.map((idx) => {
              const t = activeTasks[idx] || activeTasks[0];
              const words = idx === 0 ? task1WordCount : task2WordCount;
              const meetsCriteria = words >= t.minWords;

              return (
                <button
                  key={t.id || idx}
                  type="button"
                  onClick={() => setActiveTaskIndex(idx)}
                  className={`flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-black transition-all cursor-pointer ${
                    activeTaskIndex === idx
                      ? 'btn-duo-purple'
                      : 'btn-duo-white text-[#4B4B4B] dark:text-slate-200'
                  }`}
                >
                  <span>
                    Task {t.partNumber} ({t.partNumber === 1 ? '20 phút · ≥120 từ' : '40 phút · ≥250 từ'})
                  </span>
                  {meetsCriteria && (
                    <CheckCircle2
                      className={`h-4 w-4 ${
                        activeTaskIndex === idx ? 'text-white' : 'text-[#58CC02]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#777777] dark:text-slate-400">
            <Info className="h-3.5 w-3.5 text-[#A560E8]" />
            <span>
              {mode === 'exam'
                ? 'Chế độ Thi thử chuẩn VSTEP: Đã ẩn bài mẫu & gợi ý cụm từ để đánh giá thực lực'
                : 'Chế độ Luyện tập: Hỗ trợ kiểm tra cấu trúc bài viết, kho cụm từ B1–C1 & bài viết mẫu'}
            </span>
          </div>
        </div>
      </div>

      {/* Main Task Arena */}
      <div
        ref={taskPromptTopRef}
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start scroll-mt-20"
      >
        {/* Left Column: Authentic VSTEP Paper Task Prompt & Dashed Stimulus Box */}
        <div className="lg:col-span-5 rounded-3xl border-2 border-slate-200 dark:border-slate-800 bg-[#FCFDFD] dark:bg-slate-900 p-6 shadow-xs space-y-4">
          {/* Official VSTEP Book Task Badge */}
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="inline-flex items-center gap-2 rounded-r-full rounded-l-md bg-slate-800 dark:bg-slate-700 pl-3 pr-4 py-1 text-white shadow-xs">
              <span className="italic font-serif font-bold text-sm tracking-wide">Task</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-slate-900 font-black text-xs">
                {task.partNumber}
              </span>
            </div>
            <span className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
              {task.partNumber === 1 ? 'Trọng số 1/3 · ~20 phút' : 'Trọng số 2/3 · ~40 phút'}
            </span>
          </div>

          <div className="space-y-2 font-serif text-slate-900 dark:text-slate-100">
            {!(task.instruction || '').toLowerCase().includes('you should spend about') && (
              <p className="text-sm font-bold leading-relaxed">
                You should spend about {task.partNumber === 1 ? '20' : '40'} minutes on this task.
              </p>
            )}
            <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
              {task.instruction}
            </p>
          </div>

          {/* Optional Stimulus Image */}
          {task.imageUrl && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2 text-center">
              <img
                src={task.imageUrl}
                alt={task.imageCaption || task.title}
                className="mx-auto max-h-60 w-auto rounded-xl object-contain" loading="lazy" decoding="async" />
              {task.imageCaption && (
                <p className="mt-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 italic">
                  {task.imageCaption}
                </p>
              )}
            </div>
          )}

          {/* Authentic VSTEP Dashed Gray Box (matches official exam paper image) */}
          {task.stimulusText && (
            <div className="rounded-none border-2 border-dashed border-slate-500 dark:border-slate-500 bg-slate-100/90 dark:bg-slate-800/80 p-5 text-sm font-serif italic text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-line shadow-2xs">
              {task.stimulusText}
            </div>
          )}

          {/* Official Footer Requirement Line */}
          <p className="font-serif text-sm font-bold text-slate-900 dark:text-white pt-1">
            You should write at least {task.minWords} words.
          </p>

          {/* Mandatory Content Points / Guidance (Visible in Practice & Review Mode) */}
          {(isReviewMode || mode === 'practice') &&
            task.bulletPoints &&
            task.bulletPoints.some((b) => b.trim().length > 0) && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Languages className="h-3.5 w-3.5 text-[#58CC02]" />
                    <span>Gợi ý triển khai ý (Checklist chấm điểm VSTEP):</span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowPromptTips((prev) => !prev)}
                    className="text-[11px] font-black text-[#1CB0F6] hover:underline cursor-pointer"
                  >
                    {showPromptTips ? 'Thu gọn mẹo' : 'Mẹo phân bổ thời gian'}
                  </button>
                </div>
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                  {task.bulletPoints
                    .filter((pt) => pt.trim().length > 0)
                    .map((pt, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime-100 dark:bg-lime-900 text-xs font-black text-[#2E7D32] dark:text-lime-200 mt-0.5">
                          {i + 1}
                        </span>
                        <span className="font-medium">{pt}</span>
                      </li>
                    ))}
                </ul>

                {showPromptTips && (
                  <div className="mt-3 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 text-[11px] text-sky-900 dark:text-sky-200 space-y-1">
                    <div className="font-black uppercase tracking-wider text-sky-700 dark:text-sky-300">
                      Chiến thuật phân bổ {task.partNumber === 1 ? '20 phút (Task 1)' : '40 phút (Task 2)'}:
                    </div>
                    {task.partNumber === 1 ? (
                      <p className="leading-relaxed">
                        • <strong>3 phút đầu:</strong> Xác định người nhận, mức độ trang trọng (Formal/Informal) và 3 câu hỏi chính trong đề.<br />
                        • <strong>14 phút viết:</strong> Mỗi yêu cầu trong đề tách thành 1 đoạn ngắn (2–3 câu).<br />
                        • <strong>3 phút cuối:</strong> Kiểm tra lỗi chia thì, dấu phẩy sau lời chào và tổng số từ ≥ 120 từ.
                      </p>
                    ) : (
                      <p className="leading-relaxed">
                        • <strong>5 phút lập dàn ý:</strong> Chọn rõ quan điểm và 2 luận điểm chính kèm ví dụ thực tế.<br />
                        • <strong>30 phút viết bài:</strong> Chia 4 đoạn rõ ràng (Intro → Body 1 → Body 2 → Conclusion).<br />
                        • <strong>5 phút soát lỗi:</strong> Rà soát sự hòa hợp chủ ngữ - động từ, từ nối học thuật và đủ ≥ 250 từ.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* Sample Answer Toggle ONLY in Practice Mode & Review Mode */}
          {(isReviewMode || mode === 'practice') && task.sampleAnswer && (
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSampleAnswer((prev) => !prev)}
                className="w-full inline-flex items-center justify-between rounded-2xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] bg-[#F3E5FF]/60 dark:bg-purple-950/40 px-4 py-2.5 text-xs font-black text-[#8438C8] dark:text-purple-200 hover:bg-[#F3E5FF] active:border-b-2 active:translate-y-0.5 transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#A560E8]" />
                  <span>{showSampleAnswer ? 'Ẩn bài viết mẫu' : 'Xem bài viết mẫu chuẩn VSTEP B2–C1'}</span>
                </span>
                <span className="text-[11px] font-black text-[#8438C8] dark:text-purple-300 underline">
                  {showSampleAnswer ? 'Thu gọn' : 'Bấm để xem'}
                </span>
              </button>

              {showSampleAnswer && (
                <div className="rounded-2xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] bg-[#F3E5FF]/40 dark:bg-purple-950/60 p-4 text-xs text-slate-900 dark:text-purple-100 space-y-2 shadow-xs transition-all animate-fadeIn">
                  <div className="flex items-center justify-between font-black text-[#8438C8] dark:text-purple-300 uppercase tracking-wider text-[11px]">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-[#A560E8]" />
                      Bài viết mẫu chuẩn VSTEP (Sample Answer)
                    </span>
                    <span className="rounded-md bg-[#CE82FF]/30 px-2 py-0.5 text-xs font-mono text-[#8438C8]">
                      B2 – C1 Band
                    </span>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed font-medium bg-white/90 dark:bg-slate-900/70 p-3 rounded-xl border border-[#CE82FF]">
                    {task.sampleAnswer}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Writing Editor, Live Structure Checklist & Phrase Bank */}
        <div className="lg:col-span-7 rounded-3xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs flex flex-col justify-between min-h-[480px]">
          <div className="space-y-4">
            {/* Header with Live Counter & In-Stage AI Coach Button */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <PenTool className="h-4 w-4 text-[#A560E8]" />
                <span>Bài làm Writing Task {task.partNumber} của bạn</span>
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {!isReviewMode && mode === 'practice' && (
                  <button
                    type="button"
                    onClick={() => handleRunAiCoach(false)}
                    disabled={isCoaching}
                    className="btn-duo-purple inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black cursor-pointer disabled:opacity-60"
                    title="Chấm thử ngay bài viết Task này theo 4 tiêu chí VSTEP kèm sửa lỗi câu & bài mẫu nâng band"
                   aria-label="Chấm thử ngay bài viết Task này theo 4 tiêu chí VSTEP kèm sửa lỗi câu & bài mẫu nâng band">
                    {isCoaching ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>AI đang chấm, có thể mất 20–40 giây...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Chấm thử &amp; Sửa lỗi AI (4 Tiêu chí)</span>
                      </>
                    )}
                  </button>
                )}

                <span
                  className={`rounded-xl px-3 py-1 font-mono text-xs font-black border-2 border-b-3 tabular-nums ${
                    wordCount >= task.minWords
                      ? 'bg-[#D7FFB8] text-[#2B6600] border-[#58CC02] border-b-[#46A302]'
                      : isUnder
                      ? 'bg-[#FFF4E5] text-[#E58700] border-[#FF9600] border-b-[#E58700]'
                      : 'bg-[#FFDFE0] text-[#EA2B2B] border-[#FF4B4B] border-b-[#EA2B2B]'
                  }`}
                >
                  {wordCount} / tối thiểu {task.minWords} từ
                </span>
              </div>
            </div>

            {/* Live VSTEP Structure Checklist (Practice & Review Mode) */}
            {(isReviewMode || mode === 'practice') && (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-black text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-1.5 uppercase tracking-wider">
                    <CheckSquare className="h-3.5 w-3.5 text-[#58CC02]" />
                    <span>Kiểm tra cấu trúc bài viết VSTEP (Tự động):</span>
                  </span>
                  <span className="text-[#46A302] dark:text-[#58CC02] tabular-nums">
                    Đạt {structureChecks.filter((c) => c.done).length}/{structureChecks.length} tiêu chí
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {structureChecks.map((chk, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-bold border transition-all ${
                        chk.done
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <CheckCircle2
                        className={`h-3.5 w-3.5 shrink-0 ${
                          chk.done ? 'text-[#58CC02]' : 'text-slate-300 dark:text-slate-600'
                        }`}
                      />
                      <span className="truncate" title={chk.label}>
                        {chk.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 1-Click Academic Phrase Bank (Practice Mode Only) */}
            {!isReviewMode && mode === 'practice' && (
              <div className="rounded-2xl border border-purple-200 dark:border-purple-900/60 bg-purple-50/40 dark:bg-purple-950/20 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase tracking-wider text-[#8438C8] dark:text-purple-300 flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-[#A560E8]" />
                    <span>Kho Cụm Từ Ăn Điểm B1–B2–C1 (Bấm 1 chạm để chèn vào bài)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPhraseBank((prev) => !prev)}
                    className="text-[11px] font-black text-[#8438C8] dark:text-purple-300 hover:underline cursor-pointer"
                  >
                    {showPhraseBank ? 'Thu gọn' : 'Mở kho cụm từ'}
                  </button>
                </div>

                {showPhraseBank && (
                  <div className="space-y-2 pt-1">
                    {activePhraseBank.map((cat, cIdx) => (
                      <div key={cIdx} className="space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-black text-slate-500 dark:text-slate-400">
                          <span className="px-1.5 py-0.5 rounded bg-purple-200/70 dark:bg-purple-900 text-[#8438C8] dark:text-purple-200">
                            {cat.band}
                          </span>
                          <span>{cat.label}:</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {cat.phrases.map((p, pIdx) => (
                            <button
                              key={pIdx}
                              type="button"
                              onClick={() => handleInsertPhrase(p.en)}
                              className="group inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-purple-100/70 dark:hover:bg-purple-900/50 border border-purple-200 dark:border-purple-800 px-2.5 py-1.5 text-left text-[11px] transition-all cursor-pointer shadow-2xs"
                              title={`Chèn mẫu câu: "${p.en.trim()}"`}
                             aria-label={`Chèn mẫu câu: "${p.en.trim()}"`}>
                              <PlusCircle className="h-3.5 w-3.5 text-[#A560E8] shrink-0 group-hover:scale-110 transition-transform" />
                              <div>
                                <span className="font-bold text-slate-800 dark:text-slate-100 block leading-snug">
                                  {p.en.trim().slice(0, 62)}
                                  {p.en.trim().length > 62 ? '...' : ''}
                                </span>
                                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block">
                                  {p.vi}
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="relative rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 transition-all focus-within:border-[#CE82FF] focus-within:bg-white dark:focus-within:bg-slate-900">
              <textarea
                rows={15}
                readOnly={isReviewMode}
                value={currentText}
                onChange={(e) => {
                  handleTextChange(e);
                  if (confirmUnderMinWords) setConfirmUnderMinWords(false);
                }}
                onBlur={flushToParent}
                placeholder={
                  activeTaskIndex === 0
                    ? 'Dear Uncle Hung,\n\nI hope you and your family are doing well. I am writing this email in response to...'
                    : 'In recent years, traffic congestion in major Vietnamese cities has become a pressing issue...'
                }
                className="block w-full rounded-t-[14px] border-0 bg-transparent p-3.5 sm:p-4 font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-100 outline-hidden resize-none"
              />
              {/* Single-line sticky live word counter cleanly docked at the bottom of the Writing frame */}
              <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:static flex flex-nowrap items-center justify-between gap-2 rounded-b-[14px] border-t border-slate-200/90 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-3 py-2 pointer-events-none">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap truncate">
                  {wordCount >= task.minWords ? (
                    <>
                      <span className="sm:hidden">✓ Đủ độ dài</span>
                      <span className="hidden sm:inline">✓ Đã đạt độ dài tối thiểu</span>
                    </>
                  ) : (
                    `Còn thiếu ${Math.max(0, task.minWords - wordCount)} từ`
                  )}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 sm:px-2.5 py-0.5 font-mono text-[11px] sm:text-xs font-black tabular-nums border transition-colors ${
                    wordCount >= task.minWords
                      ? 'bg-[#D7FFB8] text-[#2B6600] border-[#58CC02] dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-700'
                      : 'bg-[#FFF4E5] text-[#D97706] border-[#FF9600] dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-700'
                  }`}
                >
                  {wordCount >= task.minWords && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                  <span className="sm:hidden">
                    {wordCount} / {task.minWords} từ
                  </span>
                  <span className="hidden sm:inline">
                    {wordCount} / tối thiểu {task.minWords} từ
                  </span>
                </span>
              </div>
            </div>

            {confirmUnderMinWords && !isCoaching && (
              <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 p-3 text-xs font-bold text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    Bài chưa đủ {task.minWords || (task.partNumber === 1 ? 120 : 250)} từ – VSTEP sẽ trừ điểm Task Fulfilment.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmUnderMinWords(false)}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-black cursor-pointer"
                  >
                    Viết thêm
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunAiCoach(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-black cursor-pointer"
                  >
                    Vẫn chấm
                  </button>
                </div>
              </div>
            )}

            {coachError && (
              <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-3 text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 flex-wrap">
                <span>{coachError}</span>
                <button
                  type="button"
                  disabled={isCoaching}
                  onClick={() => handleRunAiCoach(true)}
                  className="shrink-0 rounded-xl border border-amber-400 dark:border-amber-600 bg-white dark:bg-amber-900/50 px-3 py-1 text-xs font-black text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Thử lại
                </button>
              </div>
            )}

            {/* In-Stage AI Writing Coach Panel (4 Criteria + Sentence Corrections + Upgraded B2-C1 Sample) */}
            {activeCoachResult && (
              <div className="rounded-3xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] bg-purple-50/50 dark:bg-purple-950/30 p-4 sm:p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-purple-200/80 dark:border-purple-800/80 pb-3">
                  <div>
                    <span className="text-xs font-black uppercase tracking-wider text-[#8438C8] dark:text-purple-300 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[#A560E8]" />
                      KẾT QUẢ CHẤM THỬ AI — WRITING TASK {task.partNumber}
                    </span>
                    <p className="mt-1 text-xs font-bold text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeCoachResult.summaryVi}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#CE82FF] px-3.5 py-2 text-center">
                      <span className="block text-xs font-black uppercase text-slate-400">
                        Điểm dự kiến
                      </span>
                      <span className="font-mono text-lg font-black text-[#8438C8] dark:text-purple-300 tabular-nums">
                        {activeCoachResult.overallBand10.toFixed(1)}/10
                      </span>
                    </div>
                    {(() => {
                      const cefrLabel = getVstepCefrEstimate(activeCoachResult.overallBand10);
                      const isBelowB1 = activeCoachResult.overallBand10 < 4.0;
                      return (
                        <div
                          className={`rounded-2xl px-3.5 py-2 text-center ${
                            isBelowB1
                              ? 'bg-slate-700 text-white'
                              : 'bg-[#8438C8] text-white'
                          }`}
                        >
                          <span className="block text-xs font-black uppercase opacity-80">
                            Trình độ
                          </span>
                          <span
                            className={`font-mono font-black tabular-nums ${
                              isBelowB1 ? 'text-xs sm:text-sm' : 'text-lg'
                            }`}
                          >
                            {cefrLabel}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* 4 Criteria Breakdown (/3.0 each) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    {
                      label: 'Task Fulfillment',
                      vi: 'Đáp ứng đề',
                      val: activeCoachResult.criteria.taskFulfillment,
                    },
                    {
                      label: 'Organization',
                      vi: 'Mạch lạc & liên kết',
                      val: activeCoachResult.criteria.organization,
                    },
                    {
                      label: 'Vocabulary',
                      vi: 'Từ vựng học thuật',
                      val: activeCoachResult.criteria.vocabulary,
                    },
                    {
                      label: 'Grammar',
                      vi: 'Ngữ pháp & cấu trúc',
                      val: activeCoachResult.criteria.grammar,
                    },
                  ].map((c, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800/80 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px] font-black text-slate-700 dark:text-slate-200">
                        <span className="truncate">{c.label}</span>
                        <span className="font-mono text-[#8438C8] dark:text-purple-300 tabular-nums">
                          {c.val.toFixed(1)}/3.0
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#A560E8]"
                          style={{ width: `${Math.min(100, Math.round((c.val / 3) * 100))}%` }}
                        />
                      </div>
                      <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {c.vi}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Sentence-by-sentence corrections with 1-click Apply */}
                {activeCoachResult.sentenceCorrections &&
                  activeCoachResult.sentenceCorrections.length > 0 && (
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        Sửa lỗi từng câu &amp; Nâng cấp diễn đạt ({activeCoachResult.sentenceCorrections.length} gợi ý):
                      </h4>
                      <div className="space-y-2">
                        {activeCoachResult.sentenceCorrections.map((item, idx) => {
                          const corrKey = `${activeTaskIndex}-${idx}-${item.improved.slice(0, 20)}`;
                          const isApplied = Boolean(appliedCorrections[corrKey]);

                          return (
                            <div
                              key={idx}
                              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                            >
                              <div className="text-xs space-y-1">
                                <div className="text-rose-600 dark:text-rose-400 line-through font-medium">
                                  {item.original}
                                </div>
                                <div className="text-emerald-700 dark:text-emerald-300 font-black">
                                  → {item.improved}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                  💡 {item.reasonVi}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => examAudioManager.speakText(item.improved)}
                                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                                    title="Nghe phát âm câu đã nâng cấp"
                                  >
                                    <Volume2 className="h-3 w-3 text-[#1CB0F6]" />
                                    <span>Nghe</span>
                                  </button>
                                  {!isReviewMode && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleApplyCorrection(item.original, item.improved, corrKey)
                                      }
                                      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-black cursor-pointer transition-colors ${
                                        isApplied
                                          ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                                          : 'bg-[#8438C8] hover:bg-[#7229B5] text-white'
                                      }`}
                                    >
                                      <Check className="h-3 w-3" />
                                      <span>
                                        {isApplied ? 'Đã áp dụng vào bài' : 'Áp dụng câu sửa vào bài'}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Upgraded Band B2-C1 Full Sample */}
                {activeCoachResult.upgradedSample && (
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#CE82FF] p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-[#8438C8] dark:text-purple-300 flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-[#A560E8]" />
                        <span>Bài viết nâng cấp chuẩn Band B2–C1 hoàn chỉnh:</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            examAudioManager.speakText(activeCoachResult.upgradedSample)
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/50 px-2.5 py-1 text-[11px] font-black text-[#8438C8] dark:text-purple-200 hover:bg-purple-100 cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Nghe bài mẫu</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard
                              ?.writeText(activeCoachResult.upgradedSample)
                              .catch(() => {});
                            setCopiedUpgradedSample(true);
                            setTimeout(() => setCopiedUpgradedSample(false), 2000);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                         aria-label="Sao chép nội dung">
                          {copiedUpgradedSample ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Đã sao chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Sao chép</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <p className="whitespace-pre-line text-xs leading-relaxed font-medium text-slate-800 dark:text-slate-200 bg-purple-50/40 dark:bg-slate-800/70 p-3.5 rounded-xl border border-purple-100 dark:border-slate-700">
                      {activeCoachResult.upgradedSample}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {!isReviewMode && (() => {
            const currentPos = visibleTaskIndices.indexOf(activeTaskIndex);
            const prevVisibleTask = currentPos > 0 ? visibleTaskIndices[currentPos - 1] : null;
            const nextVisibleTask =
              currentPos >= 0 && currentPos < visibleTaskIndices.length - 1
                ? visibleTaskIndices[currentPos + 1]
                : null;

            return (
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                {prevVisibleTask !== null ? (
                  <button
                    type="button"
                    onClick={() => setActiveTaskIndex(prevVisibleTask)}
                    className="btn-duo-white rounded-2xl px-4 py-2.5 text-xs font-black cursor-pointer"
                  >
                    Quay lại Writing Task {prevVisibleTask + 1}
                  </button>
                ) : (
                  <div />
                )}

                {nextVisibleTask !== null ? (
                  <button
                    type="button"
                    onClick={() => setActiveTaskIndex(nextVisibleTask)}
                    className="btn-duo-purple inline-flex items-center gap-1.5 rounded-2xl px-5 py-3 text-xs font-black cursor-pointer"
                  >
                    <span>Chuyển sang Writing Task {nextVisibleTask + 1}</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      flushToParent();
                      onProceedToReview();
                    }}
                    className="btn-duo-green inline-flex items-center gap-1.5 rounded-2xl px-6 py-3 text-xs font-black cursor-pointer"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{nextSectionLabel || 'Hoàn tất Writing / Chuyển tiếp'}</span>
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
