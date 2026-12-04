import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  ClipboardList,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Play,
  Target,
  BookOpen,
  RefreshCw,
} from 'lucide-react';
import {
  ASSIGNMENT_MODE_LABELS,
  AssignmentDisplayStatus,
  StudentAssignmentItem,
  VOCAB_ASSIGNMENTS_UPDATED_EVENT,
  computeAssignmentDisplayStatus,
  fetchActiveAssignmentsForStudent,
  formatAssignmentCountdown,
  formatAssignmentDateTime,
} from '../../../services/vocabAssignmentService';
import { generateDefault15TopicDecks } from '../../../data/b1Official15TopicsData';

interface VocabAssignedTasksCardProps {
  userId?: string | null;
  onOpenDeck: (deckId: string) => void;
  deckTitleMap?: Record<string, string>;
  compact?: boolean;
}

const STATUS_BADGE_CONFIG: Record<
  AssignmentDisplayStatus,
  { label: string; className: string }
> = {
  not_started: {
    label: 'Chưa làm',
    className:
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600',
  },
  in_progress: {
    label: 'Đang làm',
    className:
      'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-700',
  },
  passed: {
    label: 'Đạt',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700',
  },
  overdue: {
    label: 'Quá hạn',
    className:
      'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-700',
  },
};

export const VocabAssignedTasksCard: React.FC<VocabAssignedTasksCardProps> = ({
  userId,
  onOpenDeck,
  deckTitleMap,
  compact = false,
}) => {
  const [items, setItems] = useState<StudentAssignmentItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const fallbackDeckTitles = useMemo(() => {
    const map: Record<string, string> = {};
    try {
      generateDefault15TopicDecks().forEach((d) => {
        map[d.id] = d.title || d.name || d.id;
      });
    } catch {
      // Ignore fallback error
    }
    try {
      if (typeof window !== 'undefined') {
        const raw = localStorage.getItem('vstep_vocab_catalog_cache_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as { sets?: Array<{ id?: string; title?: string }> };
          if (Array.isArray(parsed?.sets)) {
            parsed.sets.forEach((s) => {
              if (s?.id && s?.title) map[s.id] = s.title;
            });
          }
        }
      }
    } catch {
      // Ignore cache read error
    }
    return map;
  }, []);

  const resolveDeckTitle = useCallback(
    (deckId: string) => deckTitleMap?.[deckId] || fallbackDeckTitles[deckId] || deckId,
    [deckTitleMap, fallbackDeckTitles]
  );

  const loadAssignments = useCallback(async () => {
    if (!userId || userId === 'guest') {
      setItems([]);
      return;
    }
    setIsLoading(true);
    try {
      const list = await fetchActiveAssignmentsForStudent(userId);
      setItems(list);
    } catch {
      // Keep previous list on transient error
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUpdated = () => {
      loadAssignments();
    };
    window.addEventListener(VOCAB_ASSIGNMENTS_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(VOCAB_ASSIGNMENTS_UPDATED_EVENT, handleUpdated);
  }, [loadAssignments]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!userId || userId === 'guest') return null;
  if (!isLoading && items.length === 0) return null;

  const pendingCount = items.filter(
    (it) => computeAssignmentDisplayStatus(it.assignment, it.progress, nowMs) !== 'passed'
  ).length;

  return (
    <section
      aria-label="Bài từ vựng được giao"
      className={`rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 ${
        compact ? 'p-4' : 'p-4 sm:p-5'
      } space-y-3`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center shrink-0">
            <ClipboardList className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight">
                Bài từ vựng được giao
              </h3>
              <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-black bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                {pendingCount > 0 ? `${pendingCount} chưa đạt` : `${items.length} bài`}
              </span>
            </div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Hoàn thành đúng bộ từ và đạt tỷ lệ chính xác yêu cầu trước hạn chót.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadAssignments}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60"
          title="Cập nhật danh sách bài được giao"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Làm mới</span>
        </button>
      </div>

      {/* Loading skeleton */}
      {isLoading && items.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[0, 1].map((k) => (
            <div
              key={k}
              className="h-24 rounded-2xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map(({ assignment, progress }) => {
            const liveStatus = computeAssignmentDisplayStatus(assignment, progress, nowMs);
            const badge = STATUS_BADGE_CONFIG[liveStatus];
            const countdown = formatAssignmentCountdown(assignment.dueAt, nowMs);
            const primaryDeckId = assignment.deckIds[0];
            const isOverdue = liveStatus === 'overdue';
            const isPassed = liveStatus === 'passed';

            return (
              <div
                key={assignment.id}
                className={`rounded-2xl p-3.5 border-2 transition-colors flex flex-col justify-between gap-3 ${
                  isOverdue
                    ? 'bg-rose-50/60 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/80'
                    : isPassed
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-800/70'
                    : 'bg-slate-50/80 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="space-y-2">
                  {/* Top row: title & status badge */}
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-black text-slate-900 dark:text-white leading-snug">
                      {assignment.title}
                    </h4>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black border shrink-0 ${badge.className}`}
                    >
                      {isPassed && <CheckCircle2 className="h-3 w-3" />}
                      {isOverdue && <AlertTriangle className="h-3 w-3" />}
                      <span>{badge.label}</span>
                    </span>
                  </div>

                  {/* Metadata row: deadline + countdown */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300">
                      <Clock className="h-3.5 w-3.5 text-slate-400" />
                      <span>Hạn: {formatAssignmentDateTime(assignment.dueAt)}</span>
                    </span>
                    <span
                      className={`font-black ${
                        isOverdue
                          ? 'text-rose-600 dark:text-rose-400'
                          : isPassed
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {isPassed ? 'Đã hoàn thành' : countdown}
                    </span>
                  </div>

                  {/* Requirement details: mode + minAccuracy + progress */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Target className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                      <span>Đạt từ {assignment.minAccuracy}%</span>
                    </span>
                    <span>•</span>
                    <span>{ASSIGNMENT_MODE_LABELS[assignment.mode] || assignment.mode}</span>
                    {progress && progress.sessions > 0 && (
                      <>
                        <span>•</span>
                        <span className="text-slate-700 dark:text-slate-200">
                          Tốt nhất: {progress.bestAccuracy}% ({progress.sessions} lượt)
                        </span>
                      </>
                    )}
                  </div>

                  {/* Deck chips if multiple decks */}
                  {assignment.deckIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {assignment.deckIds.map((dId) => (
                        <button
                          key={dId}
                          type="button"
                          onClick={() => onOpenDeck(dId)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors cursor-pointer max-w-full"
                          title={`Mở bộ từ: ${resolveDeckTitle(dId)}`}
                        >
                          <BookOpen className="h-3 w-3 text-indigo-500 shrink-0" />
                          <span className="truncate max-w-[180px] sm:max-w-[220px]">
                            {resolveDeckTitle(dId)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Action row */}
                <div className="flex items-center justify-end pt-1">
                  {primaryDeckId && (
                    <button
                      type="button"
                      onClick={() => onOpenDeck(primaryDeckId)}
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer active:translate-y-0.5 w-full sm:w-auto ${
                        isOverdue
                          ? 'bg-[#FF4B4B] hover:bg-[#EA2B2B] text-white border-b-2 border-[#C81E1E]'
                          : isPassed
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-b-2 border-emerald-800'
                          : 'bg-[#58CC02] hover:bg-[#46A302] text-white border-b-2 border-[#3C8C02]'
                      }`}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>{isPassed ? 'Ôn lại bài' : 'Làm bài'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
