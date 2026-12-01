import React, { useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Headphones,
  BookOpen,
  PenTool,
  Mic,
  Flag,
  Keyboard,
  Menu,
} from 'lucide-react';
import { ExamSection, Question, getPartRelativeNumber } from '../types/exam';
import { WritingSubmission } from '../types/writing';
import { SpeakingSubmission } from '../types/speaking';

interface ExamFooterProps {
  progressPercent: number;
  section: ExamSection;
  partNumber?: 1 | 2 | 3 | 4;
  questionRangeLabel: string;
  partQuestions?: Question[];
  activeQuestionId?: number;
  answers?: Record<number, string>;
  flagged?: Record<number, boolean>;
  isPracticeMode?: boolean;
  selectedParts?: string[];
  onSelectQuestion?: (questionId: number) => void;
  onToggleFlag?: (questionId: number) => void;
  activeWritingTaskIndex?: 0 | 1;
  writingSubmission?: WritingSubmission;
  onSelectWritingTask?: (taskIndex: 0 | 1) => void;
  activeSpeakingPartIndex?: 0 | 1 | 2;
  speakingSubmission?: SpeakingSubmission;
  onSelectSpeakingPart?: (partIndex: 0 | 1 | 2) => void;
  onOpenSummary?: () => void;
  canGoPrev: boolean;
  canGoNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export const ExamFooter: React.FC<ExamFooterProps> = ({
  progressPercent,
  section,
  partNumber = 1,
  partQuestions = [],
  activeQuestionId,
  answers = {},
  flagged = {},
  isPracticeMode = false,
  selectedParts,
  onSelectQuestion,
  onToggleFlag,
  activeWritingTaskIndex = 0,
  writingSubmission,
  onSelectWritingTask,
  activeSpeakingPartIndex = 0,
  speakingSubmission,
  onSelectSpeakingPart,
  onOpenSummary,
  canGoPrev,
  canGoNext,
  onPrev,
  onNext,
}) => {
  const questionBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    let activeKey = '';
    if (section === 'WRITING') {
      activeKey = `W-${activeWritingTaskIndex}`;
    } else if (section === 'SPEAKING') {
      activeKey = `S-${activeSpeakingPartIndex}`;
    } else if (activeQuestionId !== undefined) {
      activeKey = `Q-${activeQuestionId}`;
    }

    const activeEl = activeKey ? questionBtnRefs.current[activeKey] : null;
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [section, activeQuestionId, activeWritingTaskIndex, activeSpeakingPartIndex]);

  const isAnswered = (qId: number) => {
    const val = answers[qId];
    return val !== undefined && val.trim().length > 0;
  };

  const isQuestionCorrect = (q: Question) => {
    const userVal = (answers[q.id] || '').trim().toLowerCase();
    if (!userVal) return false;
    if (Array.isArray(q.correctAnswer)) {
      return q.correctAnswer.some((ans) => userVal === ans.trim().toLowerCase());
    }
    return userVal === (q.correctAnswer || '').trim().toLowerCase();
  };

  const sectionLabel =
    section === 'LISTENING'
      ? `Listening Part ${partNumber}`
      : section === 'READING'
      ? `Reading Passage ${partNumber}`
      : section === 'WRITING'
      ? `Writing Task ${(activeWritingTaskIndex ?? 0) + 1}`
      : `Speaking Part ${(activeSpeakingPartIndex ?? 0) + 1}`;

  const compactPartCode =
    section === 'LISTENING'
      ? `L${partNumber}`
      : section === 'READING'
      ? `R${partNumber}`
      : section === 'WRITING'
      ? `W${(activeWritingTaskIndex ?? 0) + 1}`
      : `S${(activeSpeakingPartIndex ?? 0) + 1}`;

  const visibleWritingIndices: Array<0 | 1> = (() => {
    if (isPracticeMode && selectedParts && selectedParts.length > 0) {
      const filtered = ([0, 1] as const).filter((idx) =>
        selectedParts.includes(`W${idx + 1}`)
      );
      if (filtered.length > 0) return [...filtered];
    }
    return [0, 1];
  })();

  const visibleSpeakingIndices: Array<0 | 1 | 2> = (() => {
    if (isPracticeMode && selectedParts && selectedParts.length > 0) {
      const filtered = ([0, 1, 2] as const).filter((idx) =>
        selectedParts.includes(`S${idx + 1}`)
      );
      if (filtered.length > 0) return [...filtered];
    }
    return [0, 1, 2];
  })();

  const isWritingTaskDone = (taskIdx: 0 | 1) =>
    taskIdx === 0
      ? (writingSubmission?.task1WordCount || 0) > 0
      : (writingSubmission?.task2WordCount || 0) > 0;

  const isSpeakingPartDone = (partIdx: 0 | 1 | 2) =>
    partIdx === 0
      ? (speakingSubmission?.part1WordCount || 0) > 0 ||
        Boolean(speakingSubmission?.part1AudioUrl || speakingSubmission?.part1AudioDataUrl)
      : partIdx === 1
      ? (speakingSubmission?.part2WordCount || 0) > 0 ||
        Boolean(speakingSubmission?.part2AudioUrl || speakingSubmission?.part2AudioDataUrl)
      : (speakingSubmission?.part3WordCount || 0) > 0 ||
        Boolean(speakingSubmission?.part3AudioUrl || speakingSubmission?.part3AudioDataUrl);

  const answeredInCurrentPart =
    section === 'WRITING'
      ? visibleWritingIndices.filter((idx) => isWritingTaskDone(idx)).length
      : section === 'SPEAKING'
      ? visibleSpeakingIndices.filter((idx) => isSpeakingPartDone(idx)).length
      : partQuestions.filter((q) => isAnswered(q.id)).length;

  const totalInCurrentPart =
    section === 'WRITING'
      ? visibleWritingIndices.length
      : section === 'SPEAKING'
      ? visibleSpeakingIndices.length
      : partQuestions.length;

  const sectionBadgeStyle =
    section === 'LISTENING'
      ? 'bg-[#1CB0F6] border-[#1899D6] border-b-[#0E74A5]'
      : section === 'READING'
      ? 'bg-[#2B6600] border-[#1E4700] border-b-[#132E00]'
      : section === 'WRITING'
      ? 'bg-[#A560E8] border-[#8438C8] border-b-[#6826A6]'
      : 'bg-[#FF4B4B] border-[#EA2B2B] border-b-[#C91D1D]';

  const isCurrentFlagged = activeQuestionId ? !!flagged[activeQuestionId] : false;

  const renderQuestionBoxes = () => (
    <div className="flex items-center gap-1.5 flex-nowrap shrink-0 pr-2">
      {section === 'WRITING' ? (
        visibleWritingIndices.map((taskIdx) => {
          const relNum = taskIdx + 1;
          const isCurrent = activeWritingTaskIndex === taskIdx;
          const done = isWritingTaskDone(taskIdx);

          return (
            <button
              key={taskIdx}
              ref={(el) => {
                questionBtnRefs.current[`W-${taskIdx}`] = el;
              }}
              type="button"
              data-inline-trigger="true"
              onClick={() => onSelectWritingTask && onSelectWritingTask(taskIdx)}
              className={`relative shrink-0 flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-xs transition-all cursor-pointer border-2 border-b-4 active:border-b-0 active:translate-y-0.5 ${
                done
                  ? 'bg-[#CE82FF] text-white border-[#A560E8] border-b-[#8438C8] font-black'
                  : 'bg-white text-[#8438C8] border-[#E5E5E5] border-b-[#CECECE] hover:bg-[#F3E5FF] font-black'
              } ${
                isCurrent
                  ? 'ring-3 ring-[#FFC800] scale-105 z-10 font-black !border-[#FFC800]'
                  : ''
              }`}
              title={`Writing Task ${relNum} (${done ? 'Đã viết' : 'Chưa viết'})`}
              aria-label={`Writing Task ${relNum} (${done ? 'Đã viết' : 'Chưa viết'})`}
            >
              <span>{relNum}</span>
            </button>
          );
        })
      ) : section === 'SPEAKING' ? (
        visibleSpeakingIndices.map((partIdx) => {
          const relNum = partIdx + 1;
          const isCurrent = activeSpeakingPartIndex === partIdx;
          const done = isSpeakingPartDone(partIdx);

          return (
            <button
              key={partIdx}
              ref={(el) => {
                questionBtnRefs.current[`S-${partIdx}`] = el;
              }}
              type="button"
              data-inline-trigger="true"
              onClick={() => onSelectSpeakingPart && onSelectSpeakingPart(partIdx)}
              className={`relative shrink-0 flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-xs transition-all cursor-pointer border-2 border-b-4 active:border-b-0 active:translate-y-0.5 ${
                done
                  ? 'bg-[#FF4B4B] text-white border-[#EA2B2B] border-b-[#C91D1D] font-black'
                  : 'bg-white text-[#EA2B2B] border-[#E5E5E5] border-b-[#CECECE] hover:bg-[#FFDFE0] font-black'
              } ${
                isCurrent
                  ? 'ring-3 ring-[#FFC800] scale-105 z-10 font-black !border-[#FFC800]'
                  : ''
              }`}
              title={`Speaking Part ${relNum} (${done ? 'Đã trả lời / ghi âm' : 'Chưa làm'})`}
              aria-label={`Speaking Part ${relNum} (${done ? 'Đã trả lời / ghi âm' : 'Chưa làm'})`}
            >
              <span>{relNum}</span>
            </button>
          );
        })
      ) : (
        partQuestions.map((q) => {
          const relNum = getPartRelativeNumber(q.id, partQuestions);
          const answered = isAnswered(q.id);
          const isCurrent = activeQuestionId === q.id;
          const isFlagged = !!flagged[q.id];
          const isCorrect = answered ? isQuestionCorrect(q) : false;

          let boxStyle = '';
          if (isPracticeMode && answered) {
            if (isCorrect) {
              boxStyle =
                'bg-[#2B6600] text-white border-2 border-[#46A302] border-b-4 border-b-[#132E00] font-black';
            } else {
              boxStyle =
                'bg-[#FF4B4B] text-white border-2 border-[#EA2B2B] border-b-4 border-b-[#C91D1D] font-black';
            }
          } else if (answered) {
            boxStyle =
              section === 'LISTENING'
                ? 'bg-[#1CB0F6] text-white border-2 border-[#1899D6] border-b-4 border-b-[#0E74A5] font-black'
                : 'bg-[#2B6600] text-white border-2 border-white/60 border-b-4 border-b-[#132E00] font-black';
          } else {
            boxStyle =
              'bg-white text-[#3C3C3C] border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] hover:bg-lime-50 font-black';
          }

          const activeHighlight = isCurrent
            ? 'ring-3 ring-[#FFC800] scale-105 z-10 font-black !border-[#FFC800]'
            : 'active:border-b-0 active:translate-y-0.5';

          const statusText =
            isPracticeMode && answered
              ? isCorrect
                ? 'Đúng'
                : 'Sai'
              : answered
              ? 'Đã làm'
              : 'Chưa làm';

          return (
            <button
              key={q.id}
              ref={(el) => {
                questionBtnRefs.current[`Q-${q.id}`] = el;
              }}
              type="button"
              data-inline-trigger="true"
              onClick={() => onSelectQuestion && onSelectQuestion(q.id)}
              className={`relative shrink-0 flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-xs transition-all cursor-pointer ${boxStyle} ${activeHighlight}`}
              title={`Câu ${relNum} (${statusText})${isFlagged ? ' - Đã gắn cờ (Phím F)' : ''}`}
              aria-label={`Câu ${relNum} (${statusText})${isFlagged ? ' - Đã gắn cờ (Phím F)' : ''}`}
            >
              <span className="flex items-center justify-center gap-0.5">
                <span>{relNum}</span>
                {isPracticeMode && answered && (
                  <span className="text-xs leading-none opacity-90 font-mono">
                    {isCorrect ? '✓' : '✗'}
                  </span>
                )}
              </span>
              {isFlagged && (
                <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-[#FF9600] ring-2 ring-white" />
              )}
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <footer className="fixed bottom-0 left-0 right-0 z-30 bg-[#58CC02] text-white shadow-lg border-t-2 border-[#46A302] select-none safe-area-exam-pb">
      <div className="flex flex-col md:flex-row md:h-15 md:items-center md:justify-between gap-1 md:gap-4 px-2.5 sm:px-6 py-1.5 md:py-0">
        {/* Left & Center: Desktop Part Badge + Dedicated Horizontally Scrollable Question Strip */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Desktop Full Part Badge (>= 768px) */}
          <div
            className={`hidden md:flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black tracking-wide text-white border-2 border-b-4 ${sectionBadgeStyle}`}
          >
            {section === 'LISTENING' ? (
              <Headphones className="h-3.5 w-3.5 text-white shrink-0" />
            ) : section === 'READING' ? (
              <BookOpen className="h-3.5 w-3.5 text-white shrink-0" />
            ) : section === 'WRITING' ? (
              <PenTool className="h-3.5 w-3.5 text-white shrink-0" />
            ) : (
              <Mic className="h-3.5 w-3.5 text-white shrink-0" />
            )}
            <span className="whitespace-nowrap">{sectionLabel}</span>
            {totalInCurrentPart > 0 && (
              <span className="ml-0.5 rounded-md bg-black/25 px-1.5 py-0.5 font-mono text-xs text-white">
                {answeredInCurrentPart}/{totalInCurrentPart}
              </span>
            )}
          </div>

          {/* Dedicated Horizontally Scrollable Question Number Track */}
          <div className="flex-1 min-w-0 overflow-x-auto no-scrollbar py-0.5">
            {renderQuestionBoxes()}
          </div>
        </div>

        {/* Bottom Mobile Row (< 768px) / Right Desktop Controls (>= 768px) */}
        <div className="shrink-0 flex items-center justify-between md:justify-end gap-2 sm:gap-2.5">
          {/* Mobile Compact Part Badge (e.g. L3 · 0/15) + ☰ Tổng quan Button */}
          <div className="flex md:hidden items-center gap-1.5 min-w-0">
            <div
              className={`shrink-0 inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-black tracking-wide text-white border-2 border-b-3 tabular-nums whitespace-nowrap ${sectionBadgeStyle}`}
            >
              <span>{compactPartCode}</span>
              {totalInCurrentPart > 0 && (
                <>
                  <span className="opacity-70">·</span>
                  <span className="font-mono">
                    {answeredInCurrentPart}/{totalInCurrentPart}
                  </span>
                </>
              )}
            </div>

            {onOpenSummary && (
              <button
                type="button"
                data-inline-trigger="true"
                onClick={onOpenSummary}
                className="inline-flex h-9 min-h-[36px] items-center gap-1.5 rounded-xl bg-white/20 hover:bg-white/30 px-2.5 text-xs font-black text-white border-2 border-white/30 border-b-3 border-b-black/25 active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer whitespace-nowrap"
                title="Mở Bảng Tổng Quan câu hỏi"
              >
                <Menu className="h-4 w-4 shrink-0" />
                <span>Tổng quan</span>
              </button>
            )}
          </div>

          {/* Desktop Quick Flag Button */}
          {section !== 'WRITING' && section !== 'SPEAKING' && activeQuestionId && onToggleFlag && (
            <button
              type="button"
              onClick={() => onToggleFlag(activeQuestionId)}
              className={`hidden md:inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-black border-2 border-b-4 active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer ${
                isCurrentFlagged
                  ? 'bg-[#FFC800] text-[#3C3C3C] border-[#E5B400] border-b-[#B8860B]'
                  : 'bg-white/20 text-white border-white/30 border-b-black/30 hover:bg-white/30'
              }`}
              title="Gắn cờ câu hỏi đang chọn để xem lại sau (Phím tắt: F)"
            >
              <Flag className={`h-3.5 w-3.5 ${isCurrentFlagged ? 'fill-[#3C3C3C] text-[#3C3C3C]' : ''}`} />
              <span className="hidden sm:inline">{isCurrentFlagged ? 'Đã gắn cờ (F)' : 'Gắn cờ (F)'}</span>
            </button>
          )}

          {/* Desktop Keyboard Shortcut Hint (hidden on touch devices too) */}
          {section !== 'WRITING' && section !== 'SPEAKING' && (
            <div
              className="hidden xl:flex hide-on-touch items-center gap-1.5 bg-black/15 px-2.5 py-1 rounded-xl border border-white/15 text-xs font-extrabold text-lime-50"
              title="Phím tắt bàn phím trong phòng thi: Phím 1–4 hoặc A–D để chọn đáp án, Phím F để gắn cờ câu hỏi, Mũi tên ←/→ để chuyển câu, Phím Space để Phát/Dừng Audio"
            >
              <Keyboard className="h-3.5 w-3.5 text-[#FFC800] shrink-0" />
              <span>A–D/1–4: Chọn · F: Cờ · ←/→: Câu</span>
            </div>
          )}

          {/* Desktop Progress Pill */}
          <div className="hidden md:flex items-center gap-2 bg-black/15 px-2.5 py-1 rounded-xl border border-white/15">
            <div className="w-16 h-2 rounded-full bg-black/25 overflow-hidden">
              <div
                className="h-full rounded-full bg-white transition-all duration-300"
                style={{ width: `${Math.max(4, progressPercent)}%` }}
              />
            </div>
            <span className="text-[11px] font-black tabular-nums">{progressPercent}%</span>
          </div>

          {/* Prev & Next Part Buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-inline-trigger="true"
              onClick={onPrev}
              disabled={!canGoPrev}
              className={`flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl bg-white/20 border-2 border-white/30 border-b-4 border-b-black/30 transition-all ${
                canGoPrev
                  ? 'hover:bg-white hover:text-[#46A302] active:border-b-0 active:translate-y-1 cursor-pointer'
                  : 'opacity-40 cursor-not-allowed'
              }`}
              title="Phần trước"
              aria-label="Phần trước"
            >
              <ChevronLeft className="h-5 w-5 stroke-[2.5]" />
            </button>

            <button
              type="button"
              data-inline-trigger="true"
              onClick={onNext}
              disabled={!canGoNext}
              className={`flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl bg-white text-[#46A302] shadow-sm border-2 border-lime-200 border-b-4 border-b-lime-400 transition-all ${
                canGoNext
                  ? 'hover:bg-lime-50 active:border-b-0 active:translate-y-1 cursor-pointer'
                  : 'opacity-40 cursor-not-allowed'
              }`}
              title="Phần tiếp theo"
              aria-label="Phần tiếp theo"
            >
              <ChevronRight className="h-5 w-5 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
};

