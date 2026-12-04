import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Volume2,
  Search,
  Layers,
  CheckCircle2,
  HelpCircle,
  Headphones,
  Keyboard,
  Puzzle,
  Sparkles,
  Play,
  Plus,
  Edit3,
  Trash2,
  FileSpreadsheet,
  X,
  AlertCircle,
  Settings,
  FolderPlus,
  BookOpen,
  StickyNote,
  Quote,
} from 'lucide-react';
import {
  NormalizedVocabItem,
  REWARD_CONFIG,
  fisherYatesShuffle,
  generateQuizQuestionForItem,
} from '../../../utils/vocabEngine';
import {
  UserVocabPartitionState,
  toggleWordKnownDirect,
} from '../../../services/vocabStorageService';
import { UserVocabDeck } from '../../../types/vocab';
import { playDictionaryAudio } from '../../../utils/dictionaryAudio';
import { RunnerMode } from './VocabGameRunner';

const VOCAB_SESSION_PREFS_KEY = 'vstep_vocab_session_prefs_v1';

interface VocabSessionPrefs {
  statusFilter: 'all' | 'known' | 'unknown';
  maxCount: number;
  order: 'source' | 'random';
}

const DEFAULT_SESSION_PREFS: VocabSessionPrefs = {
  statusFilter: 'unknown',
  maxCount: 20,
  order: 'random',
};

function loadSessionPrefs(): VocabSessionPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_SESSION_PREFS };
    }
    const raw = window.localStorage.getItem(VOCAB_SESSION_PREFS_KEY);
    if (!raw) return { ...DEFAULT_SESSION_PREFS };
    const parsed = JSON.parse(raw) as Partial<VocabSessionPrefs>;
    const validStatus =
      parsed.statusFilter === 'all' ||
      parsed.statusFilter === 'known' ||
      parsed.statusFilter === 'unknown'
        ? parsed.statusFilter
        : DEFAULT_SESSION_PREFS.statusFilter;
    const validCounts = [10, 20, 50, 100, 0];
    const validMaxCount =
      typeof parsed.maxCount === 'number' && validCounts.includes(parsed.maxCount)
        ? parsed.maxCount
        : DEFAULT_SESSION_PREFS.maxCount;
    const validOrder =
      parsed.order === 'source' || parsed.order === 'random'
        ? parsed.order
        : DEFAULT_SESSION_PREFS.order;
    return {
      statusFilter: validStatus,
      maxCount: validMaxCount,
      order: validOrder,
    };
  } catch {
    return { ...DEFAULT_SESSION_PREFS };
  }
}

function saveSessionPrefs(prefs: VocabSessionPrefs): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VOCAB_SESSION_PREFS_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota/private mode errors
  }
}

export interface VocabDeckDetailViewProps {
  deckId: string;
  deckTitle: string;
  deckSubtitle?: string;
  items: NormalizedVocabItem[];
  vocabState: UserVocabPartitionState;
  onVocabStateChange: (nextState: UserVocabPartitionState) => void;
  isPersonalDeck?: boolean;
  onBack: () => void;
  onLaunchSession: (params: {
    mode: RunnerMode;
    subMode?: string;
    selectedItems: NormalizedVocabItem[];
    distractorPool: NormalizedVocabItem[];
  }) => void;
  onOpenSrsForDeck: () => void;
  onOpenGameSettings?: () => void;
  questionTimeSeconds?: number;
  onOpenQuickImport?: () => void;
  onOpenAiModal?: () => void;
  onAddManualWord?: (wordData: {
    word: string;
    phonetic: string;
    partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
    meaningVi: string;
    exampleEn: string;
    exampleVi: string;
  }) => void;
  onUpdateManualWord?: (
    wordId: string,
    wordData: {
      word: string;
      phonetic: string;
      partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
      meaningVi: string;
      exampleEn: string;
      exampleVi: string;
    }
  ) => void;
  onDeleteManualWord?: (wordId: string) => void;
  personalDecks?: UserVocabDeck[];
  onCopyWordToPersonalDeck?: (params: {
    targetDeckId?: string;
    newDeckTitle?: string;
    item: NormalizedVocabItem;
  }) => { ok: boolean; duplicate?: boolean; deckId?: string; deckTitle?: string };
}

export const VocabDeckDetailView: React.FC<VocabDeckDetailViewProps> = ({
  deckId,
  deckTitle,
  deckSubtitle,
  items,
  vocabState,
  onVocabStateChange,
  isPersonalDeck = false,
  onBack,
  onLaunchSession,
  onOpenSrsForDeck,
  onOpenGameSettings,
  questionTimeSeconds = 30,
  onOpenQuickImport,
  onOpenAiModal,
  onAddManualWord,
  onUpdateManualWord,
  onDeleteManualWord,
  personalDecks = [],
  onCopyWordToPersonalDeck,
}) => {
  // Session Customization State (persisted in vstep_vocab_session_prefs_v1)
  const initialPrefsRef = useRef<VocabSessionPrefs | null>(null);
  if (!initialPrefsRef.current) {
    initialPrefsRef.current = loadSessionPrefs();
  }
  const preferredStatusFilterRef = useRef<'all' | 'known' | 'unknown'>(
    initialPrefsRef.current.statusFilter
  );

  const [sessionStatusFilter, setSessionStatusFilter] = useState<'all' | 'known' | 'unknown'>(
    initialPrefsRef.current.statusFilter
  );
  const [sessionMaxCount, setSessionMaxCount] = useState<number>(
    initialPrefsRef.current.maxCount
  ); // 10, 20, 50, 100, 0 (All)
  const [sessionOrder, setSessionOrder] = useState<'source' | 'random'>(
    initialPrefsRef.current.order
  );
  const [autoFallbackAllNotice, setAutoFallbackAllNotice] = useState<boolean>(false);

  // Sub-modals for mode options
  const [activeSubModeModal, setActiveSubModeModal] = useState<
    'flashcard' | 'quiz' | 'special' | null
  >(null);

  // Independent Word Table Search & Filter (Section 3.4)
  const [tableSearch, setTableSearch] = useState<string>('');
  const [tableStatusFilter, setTableStatusFilter] = useState<'all' | 'known' | 'unknown'>('all');
  const [playingWordId, setPlayingWordId] = useState<string | null>(null);

  // Word Detail Popup & Add-to-My-Deck State
  const [detailWordItem, setDetailWordItem] = useState<NormalizedVocabItem | null>(null);
  const [showAddToDeckPanel, setShowAddToDeckPanel] = useState<boolean>(false);
  const [addToDeckMode, setAddToDeckMode] = useState<'existing' | 'new'>('existing');
  const [selectedTargetDeckId, setSelectedTargetDeckId] = useState<string>('');
  const [newDeckNameInput, setNewDeckNameInput] = useState<string>('');
  const [addToDeckFeedback, setAddToDeckFeedback] = useState<{
    type: 'success' | 'duplicate' | 'error';
    message: string;
  } | null>(null);

  // Manual Word Add/Edit Modal State
  const [editingWordModal, setEditingWordModal] = useState<{
    mode: 'add' | 'edit';
    wordId?: string;
    word: string;
    phonetic: string;
    partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
    meaningVi: string;
    exampleEn: string;
    exampleVi: string;
  } | null>(null);

  // Compute deck known count & percentage
  const { totalCount, knownCount, unknownCount, knownPercent } = useMemo(() => {
    const total = items.length;
    if (total === 0) return { totalCount: 0, knownCount: 0, unknownCount: 0, knownPercent: 0 };
    let known = 0;
    items.forEach((it) => {
      if (vocabState.knownMap[it.wordKey]?.isKnown) {
        known++;
      }
    });
    return {
      totalCount: total,
      knownCount: known,
      unknownCount: Math.max(0, total - known),
      knownPercent: Math.round((known / total) * 100),
    };
  }, [items, vocabState.knownMap]);

  // Re-sync preferred status when switching to another deck
  useEffect(() => {
    const saved = loadSessionPrefs();
    preferredStatusFilterRef.current = saved.statusFilter;
    setSessionStatusFilter(saved.statusFilter);
    setSessionMaxCount(saved.maxCount);
    setSessionOrder(saved.order);
    setAutoFallbackAllNotice(false);
  }, [deckId]);

  // Smart fallback: if deck has 0 unknown words while filter is 'unknown', switch to 'all' & show notice
  useEffect(() => {
    if (totalCount > 0 && unknownCount === 0 && sessionStatusFilter === 'unknown') {
      setSessionStatusFilter('all');
      setAutoFallbackAllNotice(true);
    } else if (unknownCount > 0 && autoFallbackAllNotice) {
      setAutoFallbackAllNotice(false);
    }
  }, [totalCount, unknownCount, sessionStatusFilter, autoFallbackAllNotice]);

  // Close Word Detail Popup on Escape key
  useEffect(() => {
    if (!detailWordItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDetailWordItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailWordItem]);

  const handleSelectSessionStatus = (nextStatus: 'all' | 'known' | 'unknown') => {
    preferredStatusFilterRef.current = nextStatus;
    saveSessionPrefs({
      statusFilter: nextStatus,
      maxCount: sessionMaxCount,
      order: sessionOrder,
    });
    if (nextStatus === 'unknown' && totalCount > 0 && unknownCount === 0) {
      setSessionStatusFilter('all');
      setAutoFallbackAllNotice(true);
    } else {
      setSessionStatusFilter(nextStatus);
      setAutoFallbackAllNotice(false);
    }
  };

  const handleSelectSessionMaxCount = (nextMax: number) => {
    setSessionMaxCount(nextMax);
    saveSessionPrefs({
      statusFilter: preferredStatusFilterRef.current,
      maxCount: nextMax,
      order: sessionOrder,
    });
  };

  const handleSelectSessionOrder = (nextOrder: 'source' | 'random') => {
    setSessionOrder(nextOrder);
    saveSessionPrefs({
      statusFilter: preferredStatusFilterRef.current,
      maxCount: sessionMaxCount,
      order: nextOrder,
    });
  };

  const openWordDetailPopup = (item: NormalizedVocabItem) => {
    setDetailWordItem(item);
    setShowAddToDeckPanel(false);
    setAddToDeckFeedback(null);
    setNewDeckNameInput('');
    if (personalDecks.length > 0) {
      setAddToDeckMode('existing');
      setSelectedTargetDeckId((prev) =>
        personalDecks.some((d) => d.id === prev) ? prev : personalDecks[0].id
      );
    } else {
      setAddToDeckMode('new');
      setSelectedTargetDeckId('');
    }
  };

  const handleConfirmAddWordToMyDeck = () => {
    if (!detailWordItem || !onCopyWordToPersonalDeck) return;
    if (addToDeckMode === 'new') {
      const cleanName = newDeckNameInput.trim();
      if (!cleanName) {
        setAddToDeckFeedback({
          type: 'error',
          message: 'Vui lòng nhập tên bộ từ mới.',
        });
        return;
      }
      const res = onCopyWordToPersonalDeck({
        newDeckTitle: cleanName,
        item: detailWordItem,
      });
      if (res.ok) {
        setAddToDeckFeedback({
          type: 'success',
          message: `Đã tạo bộ "${res.deckTitle}" và thêm từ "${detailWordItem.word}".`,
        });
        setNewDeckNameInput('');
        if (res.deckId) {
          setSelectedTargetDeckId(res.deckId);
          setAddToDeckMode('existing');
        }
      }
      return;
    }

    const targetId = selectedTargetDeckId || personalDecks[0]?.id;
    if (!targetId) {
      setAddToDeckFeedback({
        type: 'error',
        message: 'Bạn chưa có bộ cá nhân nào. Hãy chọn "Tạo bộ mới".',
      });
      return;
    }

    const res = onCopyWordToPersonalDeck({
      targetDeckId: targetId,
      item: detailWordItem,
    });
    if (res.duplicate) {
      setAddToDeckFeedback({
        type: 'duplicate',
        message: 'Đã có trong bộ',
      });
    } else if (res.ok) {
      setAddToDeckFeedback({
        type: 'success',
        message: `Đã thêm "${detailWordItem.word}" vào bộ "${res.deckTitle}".`,
      });
    } else {
      setAddToDeckFeedback({
        type: 'error',
        message: 'Không thể thêm vào bộ này. Vui lòng thử lại.',
      });
    }
  };

  // Compute candidate items matching Session Customization Filter
  const filteredSessionPool = useMemo(() => {
    return items.filter((it) => {
      const isKnown = Boolean(vocabState.knownMap[it.wordKey]?.isKnown);
      if (sessionStatusFilter === 'known') return isKnown;
      if (sessionStatusFilter === 'unknown') return !isKnown;
      return true;
    });
  }, [items, vocabState.knownMap, sessionStatusFilter]);

  const selectedSessionCount = useMemo(() => {
    if (sessionMaxCount === 0) return filteredSessionPool.length;
    return Math.min(sessionMaxCount, filteredSessionPool.length);
  }, [filteredSessionPool.length, sessionMaxCount]);

  // Build final ordered session items when launching a game
  const prepareSessionItems = (): NormalizedVocabItem[] => {
    const basePool =
      sessionOrder === 'random' ? fisherYatesShuffle(filteredSessionPool) : [...filteredSessionPool];
    if (sessionMaxCount === 0) return basePool;
    return basePool.slice(0, sessionMaxCount);
  };

  // Eligibility checks for Quiz / Cloze / Match
  const eligibility = useMemo(() => {
    const distractorCandidates = items.length >= 2 ? items : filteredSessionPool;
    let quizEligibleCount = 0;
    let clozeEligibleCount = 0;

    filteredSessionPool.forEach((it, idx) => {
      if (generateQuizQuestionForItem(it, distractorCandidates, 'word_to_meaning', idx)) {
        quizEligibleCount++;
      }
      if (
        it.cloze &&
        generateQuizQuestionForItem(it, distractorCandidates, 'context_cloze', idx)
      ) {
        clozeEligibleCount++;
      }
    });

    return {
      canStartAny: selectedSessionCount >= 1,
      canStartQuiz: selectedSessionCount >= 1 && quizEligibleCount >= 1,
      canStartCloze: selectedSessionCount >= 1 && clozeEligibleCount >= 1,
      canStartMatch: selectedSessionCount >= 2,
      quizEligibleCount,
      clozeEligibleCount,
    };
  }, [items, filteredSessionPool, selectedSessionCount]);

  // Filtered rows for the Word Table below
  const tableRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return items.filter((it) => {
      const isKnown = Boolean(vocabState.knownMap[it.wordKey]?.isKnown);
      if (tableStatusFilter === 'known' && !isKnown) return false;
      if (tableStatusFilter === 'unknown' && isKnown) return false;
      if (q) {
        const matchW = it.word.toLowerCase().includes(q);
        const matchM = it.meaningVi.toLowerCase().includes(q);
        const matchEx = it.exampleEn.toLowerCase().includes(q);
        if (!matchW && !matchM && !matchEx) return false;
      }
      return true;
    });
  }, [items, vocabState.knownMap, tableSearch, tableStatusFilter]);

  const handleToggleKnownRow = (item: NormalizedVocabItem) => {
    const next = toggleWordKnownDirect(vocabState, deckId, item.id, item.contentVersion);
    onVocabStateChange(next);
  };

  const handleTriggerLaunch = (mode: RunnerMode, subMode?: string) => {
    const chosen = prepareSessionItems();
    if (chosen.length === 0) return;

    // If launching context_cloze, filter to items that have valid cloze
    const finalItems =
      mode === 'quiz' && subMode === 'context_cloze'
        ? chosen.filter((it) => Boolean(it.cloze))
        : chosen;

    if (finalItems.length === 0) return;
    setActiveSubModeModal(null);
    onLaunchSession({
      mode,
      subMode,
      selectedItems: finalItems,
      distractorPool: items,
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. Deck Header & Overall Progress */}
      <div className="bg-white border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={onBack}
              className="btn-duo-white inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black mb-1 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[#58CC02]" />
              Quay lại danh sách bộ từ
            </button>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">{deckTitle}</h1>
            {deckSubtitle && <p className="text-xs sm:text-sm font-bold text-slate-500">{deckSubtitle}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenSrsForDeck}
              className="btn-duo-blue inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
            >
              <Layers className="w-4 h-4" />
              Học ngắt quãng (SRS)
            </button>

            {isPersonalDeck && onAddManualWord && (
              <button
                type="button"
                onClick={() =>
                  setEditingWordModal({
                    mode: 'add',
                    word: '',
                    phonetic: '',
                    partOfSpeech: 'n',
                    meaningVi: '',
                    exampleEn: '',
                    exampleVi: '',
                  })
                }
                className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Thêm từ mới
              </button>
            )}

            {isPersonalDeck && onOpenQuickImport && (
              <button
                type="button"
                onClick={onOpenQuickImport}
                className="btn-duo-white inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#58CC02]" />
                Nhập/Xuất CSV & JSON
              </button>
            )}

            {isPersonalDeck && onOpenAiModal && (
              <button
                type="button"
                onClick={onOpenAiModal}
                className="btn-duo-purple inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Tạo từ bằng AI
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="pt-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-4">
              <span className="font-bold text-slate-600">
                Tổng số từ: <strong className="font-black text-slate-900">{totalCount}</strong>
              </span>
              <span className="text-[#46A302] font-black">
                Đã thuộc: <strong>{knownCount}</strong>/{totalCount} từ
              </span>
            </div>
            <span className="font-black text-[#46A302] bg-[#D7FFB8] px-3 py-0.5 rounded-xl border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-xs">
              {knownPercent}% hoàn thành
            </span>
          </div>
          <div className="w-full h-4 bg-slate-100 rounded-full overflow-hidden border-2 border-[#E5E5E5] p-0.5">
            <div
              className="h-full bg-[#58CC02] rounded-full transition-all duration-300"
              style={{ width: `${knownPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* 2. Session Customization Block (Tùy chỉnh lượt học) */}
      <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
              Tùy chỉnh phạm vi lượt học
            </h2>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Áp dụng chung cho cả 6 chế độ luyện tập bên dưới
            </p>
          </div>
          <span className="px-3.5 py-1 rounded-xl bg-[#DDF4FF] dark:bg-sky-950/60 text-[#1899D6] dark:text-sky-300 border-2 border-[#1CB0F6] dark:border-sky-700 border-b-3 border-b-[#1899D6] dark:border-b-sky-800 text-xs font-black">
            {selectedSessionCount}/{totalCount} từ được chọn
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Status Filter */}
          <div className="space-y-1.5">
            <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              1. Trạng thái từ:
            </label>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1.5 rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700">
              {(
                [
                  { id: 'all', label: 'Toàn bộ' },
                  { id: 'unknown', label: 'Chưa thuộc' },
                  { id: 'known', label: 'Đã thuộc' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleSelectSessionStatus(st.id)}
                  className={`py-2 px-2 rounded-xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                    sessionStatusFilter === st.id
                      ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Max Count */}
          <div className="space-y-1.5">
            <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              2. Số từ tối đa:
            </label>
            <div className="grid grid-cols-5 gap-1 bg-slate-100 dark:bg-slate-800 p-1.5 rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700">
              {(
                [
                  { val: 10, label: '10' },
                  { val: 20, label: '20' },
                  { val: 50, label: '50' },
                  { val: 100, label: '100' },
                  { val: 0, label: 'Tất cả' },
                ] as const
              ).map((cnt) => (
                <button
                  key={cnt.val}
                  type="button"
                  onClick={() => handleSelectSessionMaxCount(cnt.val)}
                  className={`py-2 px-1 rounded-xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                    sessionMaxCount === cnt.val
                      ? 'bg-[#1CB0F6] text-white border-2 border-[#1CB0F6] border-b-3 border-b-[#1899D6]'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cnt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Order Mode */}
          <div className="space-y-1.5">
            <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              3. Thứ tự câu hỏi:
            </label>
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1.5 rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700">
              <button
                type="button"
                onClick={() => handleSelectSessionOrder('source')}
                className={`py-2 px-2 rounded-xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                  sessionOrder === 'source'
                    ? 'bg-[#FF9600] text-white border-2 border-[#FF9600] border-b-3 border-b-[#E58700]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Theo thứ tự nguồn
              </button>
              <button
                type="button"
                onClick={() => handleSelectSessionOrder('random')}
                className={`py-2 px-2 rounded-xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                  sessionOrder === 'random'
                    ? 'bg-[#FF9600] text-white border-2 border-[#FF9600] border-b-3 border-b-[#E58700]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Ngẫu nhiên (Shuffle)
              </button>
            </div>
          </div>
        </div>

        {autoFallbackAllNotice && (
          <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Bạn đã thuộc hết, đang ôn toàn bộ</span>
          </div>
        )}

        {selectedSessionCount === 0 && (
          <div className="p-3.5 rounded-2xl bg-[#FFF5D6] dark:bg-amber-950/50 border-2 border-[#FFC800] dark:border-amber-700 border-b-4 border-b-[#E5B400] dark:border-b-amber-800 text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#FF9600] shrink-0" />
            <span>
              Không có từ vựng nào khớp với trạng thái &ldquo;
              {sessionStatusFilter === 'known' ? 'Đã thuộc' : 'Chưa thuộc'}&rdquo;. Hãy chuyển sang
              &ldquo;Toàn bộ&rdquo; để bắt đầu học.
            </span>
          </div>
        )}
      </div>

      {/* 3. 6 Mandatory Study Mode Cards (Duolingo 3D Tactile Tiles) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 px-1">
          <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
            <span>Chọn chế độ học</span>
          </h2>
          {onOpenGameSettings && (
            <button
              type="button"
              onClick={onOpenGameSettings}
              title="Cài đặt game & âm thanh"
              aria-label="Cài đặt game và âm thanh"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-800 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-extrabold transition-all cursor-pointer active:border-b-2 active:translate-y-0.5 shrink-0"
            >
              <Settings className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <span className="hidden sm:inline">Cài đặt game</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Card 1: Flashcard (Beetle Purple) */}
        <button
          type="button"
          disabled={!eligibility.canStartAny}
          onClick={() => setActiveSubModeModal('flashcard')}
          className="group text-left p-5 rounded-3xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] bg-gradient-to-br from-[#F3E5FF]/60 to-white hover:bg-[#F3E5FF]/80 active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#CE82FF] border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] text-white flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#F3E5FF] border-2 border-[#CE82FF] border-b-3 border-b-[#A560E8] text-[#A560E8] text-xs font-black">
              +{REWARD_CONFIG.flashcard} điểm/thẻ
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#A560E8]">
              1. Thẻ từ (Flashcard)
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              Lật thẻ Anh → Việt hoặc Việt → Anh, gõ kiểm tra nhanh và tự đánh giá Quên / Thuộc.
            </p>
          </div>
        </button>

        {/* Card 2: Trắc nghiệm (Fox Orange) */}
        <button
          type="button"
          disabled={!eligibility.canStartQuiz}
          onClick={() => setActiveSubModeModal('quiz')}
          className="group text-left p-5 rounded-3xl border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] bg-gradient-to-br from-[#FFF5D6]/70 to-white hover:bg-[#FFF5D6] active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#FF9600] border-2 border-[#FF9600] border-b-4 border-b-[#E58700] text-white flex items-center justify-center">
              <HelpCircle className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#FFF5D6] border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-[#FF9600] text-xs font-black">
              +{REWARD_CONFIG.quiz} điểm/câu
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#FF9600]">
              2. Trắc nghiệm (Quiz)
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              3 chế độ: Từ → Nghĩa, Nghĩa → Từ, hoặc Điền khuyết ngữ cảnh (Cloze) trong{' '}
              {questionTimeSeconds} giây.
            </p>
          </div>
        </button>

        {/* Card 3: Nghe & Gõ (Macaw Blue) */}
        <button
          type="button"
          disabled={!eligibility.canStartAny}
          onClick={() => handleTriggerLaunch('dictation')}
          className="group text-left p-5 rounded-3xl border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6] bg-gradient-to-br from-[#DDF4FF]/60 to-white hover:bg-[#DDF4FF]/80 active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#1CB0F6] border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6] text-white flex items-center justify-center">
              <Headphones className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#DDF4FF] border-2 border-[#1CB0F6] border-b-3 border-b-[#1899D6] text-[#1899D6] text-xs font-black">
              +{REWARD_CONFIG.dictation} điểm/câu
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#1899D6]">
              3. Nghe & Gõ từ (Dictation)
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              Nghe phát âm chuẩn với 3 tốc độ (0.75x, 1x, 1.25x) và gõ lại chính xác từ vựng.
            </p>
          </div>
        </button>

        {/* Card 4: Gõ từ (Feather Green) */}
        <button
          type="button"
          disabled={!eligibility.canStartAny}
          onClick={() => handleTriggerLaunch('spell')}
          className="group text-left p-5 rounded-3xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] bg-gradient-to-br from-[#D7FFB8]/55 to-white hover:bg-[#D7FFB8]/75 active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#58CC02] border-2 border-[#58CC02] border-b-4 border-b-[#46A302] text-white flex items-center justify-center">
              <Keyboard className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#D7FFB8] border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-[#46A302] text-xs font-black">
              +{REWARD_CONFIG.spell} điểm/câu
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#46A302]">
              4. Gõ từ vựng (Spelling)
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              Nhìn nghĩa tiếng Việt và câu ví dụ khuyết từ để gõ lại từ tiếng Anh kèm 3 mức gợi ý.
            </p>
          </div>
        </button>

        {/* Card 5: Ghép cặp (Sky Blue) */}
        <button
          type="button"
          disabled={!eligibility.canStartMatch}
          onClick={() => handleTriggerLaunch('match')}
          className="group text-left p-5 rounded-3xl border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6] bg-gradient-to-br from-sky-50 to-white hover:bg-sky-100/70 active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#1CB0F6] border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6] text-white flex items-center justify-center">
              <Puzzle className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#DDF4FF] border-2 border-[#1CB0F6] border-b-3 border-b-[#1899D6] text-[#1899D6] text-xs font-black">
              +{REWARD_CONFIG.match} điểm/cặp
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#1899D6]">
              5. Ghép cặp (Matching)
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              Ghép nhanh tối đa 8 cặp từ/vòng với 5 tim mạng sống. Yêu cầu tối thiểu 2 từ.
            </p>
          </div>
        </button>

        {/* Card 6: Đặc biệt (Cardinal Red) */}
        <button
          type="button"
          disabled={!eligibility.canStartAny}
          onClick={() => setActiveSubModeModal('special')}
          className="group text-left p-5 rounded-3xl border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] bg-gradient-to-br from-[#FFDADC]/60 to-white hover:bg-[#FFDADC]/80 active:border-b-2 active:translate-y-0.5 disabled:opacity-45 transition-all flex flex-col justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#FF4B4B] border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] text-white flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#FFDADC] border-2 border-[#FF4B4B] border-b-3 border-b-[#EA2B2B] text-[#EA2B2B] text-xs font-black">
              +10 đến +20 điểm
            </span>
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 group-hover:text-[#EA2B2B]">
              6. Chế độ Đặc biệt
            </h3>
            <p className="text-xs font-bold text-slate-600 mt-1 leading-relaxed">
              Hỗn hợp (Mixed +20đ), Flappy Bird từ vựng (+20đ), và Giải cứu khỉ khỏi Yeti (+10đ).
            </p>
          </div>
        </button>
        </div>
      </div>

      {/* 4. Word List Table (Danh sách từ vựng trong bộ) */}
      <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Danh sách từ vựng trong bộ ({tableRows.length}/{totalCount})
            </h2>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Bấm vào một dòng để xem chi tiết &amp; thêm vào bộ cá nhân. Bật công tắc &ldquo;Đã thuộc&rdquo;
              để ghi nhận tiến độ (SRS Lv0).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Tìm từ hoặc nghĩa trong bảng..."
                className="pl-9 pr-3 py-2 text-xs sm:text-sm font-bold border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-2xl bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:border-[#58CC02]"
              />
            </div>

            <select
              value={tableStatusFilter}
              onChange={(e) => setTableStatusFilter(e.target.value as any)}
              className="px-3.5 py-2 text-xs sm:text-sm font-black border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-2xl bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-hidden focus:border-[#58CC02]"
            >
              <option value="all">Hiển thị: Tất cả</option>
              <option value="unknown">Hiển thị: Chưa thuộc</option>
              <option value="known">Hiển thị: Đã thuộc</option>
            </select>
          </div>
        </div>

        <div className="border-2 border-[#E5E5E5] dark:border-slate-700 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 border-b-2 border-[#E5E5E5] dark:border-slate-700 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-3 w-12 text-center">Loa</th>
                  <th className="py-3 px-3">Từ vựng &amp; IPA</th>
                  <th className="py-3 px-3">Nghĩa tiếng Việt</th>
                  <th className="py-3 px-3">Câu ví dụ</th>
                  <th className="py-3 px-3 text-center w-28">Đã thuộc</th>
                  {isPersonalDeck && <th className="py-3 px-3 text-right w-24">Sửa/Xóa</th>}
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-[#F0F0F0] dark:divide-slate-800 text-sm">
                {tableRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isPersonalDeck ? 6 : 5}
                      className="py-10 text-center font-bold text-slate-400 dark:text-slate-500"
                    >
                      Không có từ vựng nào khớp với bộ lọc hiển thị.
                    </td>
                  </tr>
                ) : (
                  tableRows.map((item) => {
                    const isKnown = Boolean(vocabState.knownMap[item.wordKey]?.isKnown);
                    return (
                      <tr
                        key={item.wordKey}
                        onClick={() => openWordDetailPopup(item)}
                        className={`transition cursor-pointer ${
                          isKnown
                            ? 'bg-[#D7FFB8]/35 dark:bg-emerald-950/30 hover:bg-[#D7FFB8]/60 dark:hover:bg-emerald-950/50'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <td
                          className="py-3 px-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPlayingWordId(item.id);
                              playDictionaryAudio(item.word, {
                                customAudioUrl: item.audioUrl,
                                volumePercent: vocabState.audioVolumePercent || 85,
                                onEnd: () => setPlayingWordId(null),
                                onError: () => setPlayingWordId(null),
                              });
                            }}
                            className={`p-2 rounded-xl border-2 border-b-3 transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                              playingWordId === item.id
                                ? 'bg-[#FFF5D6] text-[#FF9600] border-[#FFC800] border-b-[#E5B400] scale-110'
                                : 'bg-[#DDF4FF]/70 dark:bg-sky-950/60 text-[#1899D6] dark:text-sky-300 border-[#1CB0F6] dark:border-sky-700 border-b-[#1899D6] dark:border-b-sky-800 hover:bg-[#DDF4FF] dark:hover:bg-sky-900/60'
                            }`}
                            title={playingWordId === item.id ? 'Đang phát âm...' : 'Bấm để nghe phát âm tiếng Anh chuẩn'}
                            aria-label={playingWordId === item.id ? 'Đang phát âm...' : 'Bấm để nghe phát âm tiếng Anh chuẩn'}
                          >
                            <Volume2
                              className={`w-4 h-4 ${
                                playingWordId === item.id ? 'animate-bounce text-[#FF9600]' : ''
                              }`}
                            />
                          </button>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-black text-slate-900 dark:text-white">
                              {item.word}
                            </span>
                            {item.phonetic && (
                              <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">
                                {item.phonetic}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-900 text-xs md:text-[10px] font-black uppercase text-slate-600 dark:text-slate-300">
                              {item.partOfSpeech}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-black text-slate-800 dark:text-slate-200">
                          {item.meaningVi}
                        </td>
                        <td className="py-3 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 max-w-md">
                          {item.exampleEn ? (
                            <div>
                              <span className="italic">&ldquo;{item.exampleEn}&rdquo;</span>
                              {item.exampleVi && (
                                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                                  → {item.exampleVi}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td
                          className="py-3 px-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isKnown}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleKnownRow(item);
                            }}
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                              isKnown ? 'bg-[#58CC02]' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                            title={isKnown ? 'Đã thuộc (Bấm để bỏ đánh dấu)' : 'Đánh dấu Đã thuộc'}
                            aria-label={isKnown ? 'Đã thuộc (Bấm để bỏ đánh dấu)' : 'Đánh dấu Đã thuộc'}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                                isKnown ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </td>
                        {isPersonalDeck && (
                          <td
                            className="py-3 px-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              {onUpdateManualWord && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingWordModal({
                                      mode: 'edit',
                                      wordId: item.id,
                                      word: item.word,
                                      phonetic: item.phonetic,
                                      partOfSpeech: item.partOfSpeech,
                                      meaningVi: item.meaningVi,
                                      exampleEn: item.exampleEn,
                                      exampleVi: item.exampleVi,
                                    });
                                  }}
                                  className="btn-duo-white p-1.5 rounded-xl text-slate-600 hover:text-[#1899D6] cursor-pointer"
                                  title="Sửa từ này"
                                  aria-label="Sửa từ này"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              {onDeleteManualWord && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteManualWord(item.id);
                                  }}
                                  className="btn-duo-white p-1.5 rounded-xl text-[#EA2B2B] hover:bg-rose-50 cursor-pointer"
                                  title="Xóa từ này"
                                  aria-label="Xóa từ này"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Submode Modal 1: Flashcard Direction */}
      {activeSubModeModal === 'flashcard' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b-2 border-[#F0F0F0] pb-3">
              <h3 className="font-black text-slate-900 text-base">
                Chọn chiều lật Thẻ từ (Flashcard)
              </h3>
              <button
                type="button"
                onClick={() => setActiveSubModeModal(null)}
                className="btn-duo-white p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => handleTriggerLaunch('flashcard', 'en_to_vn')}
                className="w-full p-4 rounded-2xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] hover:bg-[#F3E5FF]/80 bg-[#F3E5FF]/50 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              >
                <div className="font-black text-slate-900 text-sm">
                  1. Tiếng Anh → Tiếng Việt (EN → VN)
                </div>
                <p className="text-xs font-bold text-slate-600 mt-1">
                  Mặt trước hiển thị từ tiếng Anh, phiên âm & âm thanh. Mặt sau hiển thị nghĩa tiếng
                  Việt.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleTriggerLaunch('flashcard', 'vn_to_en')}
                className="w-full p-4 rounded-2xl border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] hover:bg-[#F3E5FF]/80 bg-[#F3E5FF]/50 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              >
                <div className="font-black text-slate-900 text-sm">
                  2. Tiếng Việt → Tiếng Anh (VN → EN)
                </div>
                <p className="text-xs font-bold text-slate-600 mt-1">
                  Mặt trước chỉ hiển thị nghĩa tiếng Việt & câu ví dụ ẩn từ để bạn tự nhớ lại từ
                  tiếng Anh.
                </p>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submode Modal 2: Quiz Submode Selection */}
      {activeSubModeModal === 'quiz' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b-2 border-[#F0F0F0] pb-3">
              <h3 className="font-black text-slate-900 text-base">
                Chọn kiểu câu hỏi Trắc nghiệm (Quiz)
              </h3>
              <button
                type="button"
                onClick={() => setActiveSubModeModal(null)}
                className="btn-duo-white p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => handleTriggerLaunch('quiz', 'word_to_meaning')}
                className="w-full p-4 rounded-2xl border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] hover:bg-[#FFF5D6] bg-[#FFF5D6]/60 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              >
                <div className="font-black text-slate-900 text-sm">1. Từ → Nghĩa</div>
                <p className="text-xs font-bold text-slate-600 mt-1">
                  Nhìn từ tiếng Anh (kèm IPA & âm thanh), chọn nghĩa tiếng Việt chính xác.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleTriggerLaunch('quiz', 'meaning_to_word')}
                className="w-full p-4 rounded-2xl border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] hover:bg-[#FFF5D6] bg-[#FFF5D6]/60 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              >
                <div className="font-black text-slate-900 text-sm">2. Nghĩa → Từ</div>
                <p className="text-xs font-bold text-slate-600 mt-1">
                  Nhìn nghĩa tiếng Việt (ẩn IPA đáp án), chọn từ tiếng Anh chính xác.
                </p>
              </button>

              <button
                type="button"
                disabled={!eligibility.canStartCloze}
                onClick={() => handleTriggerLaunch('quiz', 'context_cloze')}
                className="w-full p-4 rounded-2xl border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] hover:bg-[#FFF5D6] bg-[#FFF5D6]/60 disabled:opacity-45 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              >
                <div className="font-black text-slate-900 text-sm">
                  3. Ngữ cảnh điền khuyết (Cloze) ({eligibility.clozeEligibleCount} câu hợp lệ)
                </div>
                <p className="text-xs font-bold text-slate-600 mt-1">
                  Điền từ còn thiếu vào chỗ trống &ldquo;_____&rdquo; trong câu ví dụ tiếng Anh.
                </p>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submode Modal 3: Special Modes (Mixed, Flappy Bird, Monkey Rescue) */}
      {activeSubModeModal === 'special' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b-2 border-[#F0F0F0] pb-3">
              <h3 className="font-black text-slate-900 text-base">
                Chọn Chế độ Học Đặc biệt
              </h3>
              <button
                type="button"
                onClick={() => setActiveSubModeModal(null)}
                className="btn-duo-white p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                onClick={() => handleTriggerLaunch('mixed')}
                className="w-full p-4 rounded-2xl border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6] hover:bg-[#DDF4FF] bg-[#DDF4FF]/60 text-left transition-all active:border-b-2 active:translate-y-0.5 flex items-center justify-between gap-3 cursor-pointer"
              >
                <div>
                  <div className="font-black text-slate-900 text-sm">
                    1. Chế độ Hỗn hợp (Mixed Mode)
                  </div>
                  <p className="text-xs font-bold text-slate-600 mt-1">
                    Kết hợp luân phiên Trắc nghiệm, Gõ từ và Nghe gõ từ trong cùng một lượt học.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-white border-2 border-[#1CB0F6] border-b-3 border-b-[#1899D6] text-[#1899D6] text-xs font-black shrink-0">
                  +{REWARD_CONFIG.mixed}đ/câu
                </span>
              </button>

              <button
                type="button"
                disabled={!eligibility.canStartQuiz}
                onClick={() => handleTriggerLaunch('flappy')}
                className="w-full p-4 rounded-2xl border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] hover:bg-[#FFDADC] bg-[#FFDADC]/60 disabled:opacity-45 text-left transition-all active:border-b-2 active:translate-y-0.5 flex items-center justify-between gap-3 cursor-pointer"
              >
                <div>
                  <div className="font-black text-slate-900 text-sm">
                    2. Flappy Bird Từ Vựng (5 mạng)
                  </div>
                  <p className="text-xs font-bold text-slate-600 mt-1">
                    Điều khiển chim bay qua ống nước và trả lời câu hỏi từ vựng (có hỗ trợ chế độ Tự
                    bay).
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-white border-2 border-[#FF4B4B] border-b-3 border-b-[#EA2B2B] text-[#EA2B2B] text-xs font-black shrink-0">
                  +{REWARD_CONFIG.flappy}đ/câu
                </span>
              </button>

              <div className="p-4 rounded-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] bg-[#D7FFB8]/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-black text-slate-900 text-sm">
                    3. Giải cứu khỉ khỏi Yeti (Monkey Rescue)
                  </div>
                  <span className="px-3 py-1 rounded-xl bg-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-[#46A302] text-xs font-black">
                    +{REWARD_CONFIG.monkey}đ/câu
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-700">
                  Giữ khoảng cách an toàn (100m, đúng +15m, sai -10m). Chọn hình thức trả lời:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={!eligibility.canStartQuiz}
                    onClick={() => handleTriggerLaunch('monkey', 'quiz')}
                    className="btn-duo-green py-2.5 px-3 rounded-xl disabled:opacity-45 text-xs font-black cursor-pointer"
                  >
                    Chế độ Trắc nghiệm (Yeti 2 m/s)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTriggerLaunch('monkey', 'spell')}
                    className="btn-duo-blue py-2.5 px-3 rounded-xl text-xs font-black cursor-pointer"
                  >
                    Chế độ Gõ từ (Yeti 1 m/s)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manual Add/Edit Word Modal */}
      {editingWordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b-2 border-[#F0F0F0] pb-3">
              <h3 className="font-black text-slate-900 text-base">
                {editingWordModal.mode === 'add' ? 'Thêm từ vựng mới' : 'Chỉnh sửa từ vựng'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingWordModal(null)}
                className="btn-duo-white p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-black text-slate-700 mb-1">
                    Từ / Cụm từ tiếng Anh *
                  </label>
                  <input
                    type="text"
                    value={editingWordModal.word}
                    onChange={(e) =>
                      setEditingWordModal((prev) => (prev ? { ...prev, word: e.target.value } : null))
                    }
                    className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-black focus:outline-hidden focus:border-[#58CC02]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1">Từ loại</label>
                  <select
                    value={editingWordModal.partOfSpeech}
                    onChange={(e) =>
                      setEditingWordModal((prev) =>
                        prev ? { ...prev, partOfSpeech: e.target.value as any } : null
                      )
                    }
                    className="w-full px-3 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-black bg-white focus:outline-hidden focus:border-[#58CC02]"
                  >
                    <option value="n">n (Danh từ)</option>
                    <option value="v">v (Động từ)</option>
                    <option value="adj">adj (Tính từ)</option>
                    <option value="adv">adv (Trạng từ)</option>
                    <option value="phr">phr (Cụm từ)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1">
                    Nghĩa tiếng Việt *
                  </label>
                  <input
                    type="text"
                    value={editingWordModal.meaningVi}
                    onChange={(e) =>
                      setEditingWordModal((prev) =>
                        prev ? { ...prev, meaningVi: e.target.value } : null
                      )
                    }
                    className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-bold focus:outline-hidden focus:border-[#58CC02]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1">
                    Phiên âm IPA (Tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={editingWordModal.phonetic}
                    onChange={(e) =>
                      setEditingWordModal((prev) =>
                        prev ? { ...prev, phonetic: e.target.value } : null
                      )
                    }
                    placeholder="/.../"
                    className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-mono font-bold focus:outline-hidden focus:border-[#58CC02]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 mb-1">
                  Câu ví dụ tiếng Anh
                </label>
                <input
                  type="text"
                  value={editingWordModal.exampleEn}
                  onChange={(e) =>
                    setEditingWordModal((prev) =>
                      prev ? { ...prev, exampleEn: e.target.value } : null
                    )
                  }
                  className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-bold focus:outline-hidden focus:border-[#58CC02]"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 mb-1">
                  Dịch nghĩa câu ví dụ
                </label>
                <input
                  type="text"
                  value={editingWordModal.exampleVi}
                  onChange={(e) =>
                    setEditingWordModal((prev) =>
                      prev ? { ...prev, exampleVi: e.target.value } : null
                    )
                  }
                  className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] text-sm font-bold focus:outline-hidden focus:border-[#58CC02]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t-2 border-[#F0F0F0]">
              <button
                type="button"
                onClick={() => setEditingWordModal(null)}
                className="btn-duo-white px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!editingWordModal.word.trim() || !editingWordModal.meaningVi.trim()}
                onClick={() => {
                  if (!editingWordModal) return;
                  const payload = {
                    word: editingWordModal.word.trim(),
                    phonetic: editingWordModal.phonetic.trim(),
                    partOfSpeech: editingWordModal.partOfSpeech,
                    meaningVi: editingWordModal.meaningVi.trim(),
                    exampleEn: editingWordModal.exampleEn.trim(),
                    exampleVi: editingWordModal.exampleVi.trim(),
                  };
                  if (editingWordModal.mode === 'add' && onAddManualWord) {
                    onAddManualWord(payload);
                  } else if (
                    editingWordModal.mode === 'edit' &&
                    editingWordModal.wordId &&
                    onUpdateManualWord
                  ) {
                    onUpdateManualWord(editingWordModal.wordId, payload);
                  }
                  setEditingWordModal(null);
                }}
                className="btn-duo-green px-5 py-2.5 rounded-2xl disabled:opacity-40 text-xs font-black cursor-pointer"
              >
                Lưu từ vựng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Word Detail Popup Modal (Lệnh 13) */}
      {detailWordItem && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setDetailWordItem(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="vocab-word-detail-title"
        >
          <div
            className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setPlayingWordId(detailWordItem.id);
                    playDictionaryAudio(detailWordItem.word, {
                      customAudioUrl: detailWordItem.audioUrl,
                      volumePercent: vocabState.audioVolumePercent || 85,
                      onEnd: () => setPlayingWordId(null),
                      onError: () => setPlayingWordId(null),
                    });
                  }}
                  aria-label={`Nghe phát âm từ ${detailWordItem.word}`}
                  title="Nghe phát âm"
                  className={`mt-0.5 w-11 h-11 rounded-2xl border-2 flex items-center justify-center shrink-0 transition cursor-pointer ${
                    playingWordId === detailWordItem.id
                      ? 'bg-amber-50 dark:bg-amber-900/40 border-amber-400 text-amber-600 dark:text-amber-300'
                      : 'bg-sky-50 dark:bg-sky-900/40 border-sky-200 dark:border-sky-800 text-sky-600 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60'
                  }`}
                >
                  <Volume2 className="w-5 h-5" />
                </button>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3
                      id="vocab-word-detail-title"
                      className="text-lg sm:text-xl font-black text-slate-900 dark:text-white break-words"
                    >
                      {detailWordItem.word}
                    </h3>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-black uppercase text-slate-700 dark:text-slate-300">
                      {detailWordItem.partOfSpeech}
                    </span>
                  </div>
                  {detailWordItem.phonetic && (
                    <div className="text-xs sm:text-sm font-mono font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                      {detailWordItem.phonetic}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDetailWordItem(null)}
                aria-label="Đóng chi tiết từ vựng"
                className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Meaning */}
              <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 p-4">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 mb-1">
                  Nghĩa tiếng Việt
                </div>
                <div className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  {detailWordItem.meaningVi}
                </div>
              </div>

              {/* Example + Translation */}
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Quote className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Ví dụ</span>
                </div>
                {detailWordItem.exampleEn ? (
                  <>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-relaxed italic">
                      &ldquo;{detailWordItem.exampleEn}&rdquo;
                    </p>
                    {detailWordItem.exampleVi && (
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                        → {detailWordItem.exampleVi}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-400 dark:text-slate-500">Chưa có câu ví dụ.</p>
                )}
              </div>

              {/* Collocations */}
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Collocations</span>
                </div>
                {detailWordItem.collocations && detailWordItem.collocations.trim() ? (
                  <div className="flex flex-wrap gap-1.5">
                    {detailWordItem.collocations
                      .split(/[,;]+/)
                      .map((c) => c.trim())
                      .filter(Boolean)
                      .map((col, idx) => (
                        <span
                          key={`${col}_${idx}`}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800/80 text-xs font-bold text-indigo-800 dark:text-indigo-200"
                        >
                          {col}
                        </span>
                      ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Chưa có collocations cho từ này.
                  </p>
                )}
              </div>

              {/* Notes */}
              <div className="rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/70 p-4 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Ghi chú</span>
                </div>
                {detailWordItem.note && detailWordItem.note.trim() ? (
                  <p className="text-xs sm:text-sm text-amber-950 dark:text-amber-100 leading-relaxed">
                    {detailWordItem.note}
                  </p>
                ) : (
                  <p className="text-xs text-amber-700/70 dark:text-amber-300/60">
                    Chưa có ghi chú.
                  </p>
                )}
              </div>

              {/* Add to My Deck Inline Panel */}
              {onCopyWordToPersonalDeck && showAddToDeckPanel && (
                <div className="rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-extrabold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                      <FolderPlus className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>Chọn bộ cá nhân hoặc tạo bộ mới</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 bg-white dark:bg-slate-900 p-1 rounded-xl border border-teal-200/80 dark:border-teal-800">
                    <button
                      type="button"
                      onClick={() => {
                        setAddToDeckMode('existing');
                        setAddToDeckFeedback(null);
                      }}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                        addToDeckMode === 'existing'
                          ? 'bg-teal-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Bộ có sẵn ({personalDecks.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddToDeckMode('new');
                        setAddToDeckFeedback(null);
                      }}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                        addToDeckMode === 'new'
                          ? 'bg-teal-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Tạo bộ mới
                    </button>
                  </div>

                  {addToDeckMode === 'existing' ? (
                    personalDecks.length === 0 ? (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Bạn chưa có bộ cá nhân nào. Hãy chuyển sang &ldquo;Tạo bộ mới&rdquo;.
                      </p>
                    ) : (
                      <select
                        value={selectedTargetDeckId}
                        onChange={(e) => {
                          setSelectedTargetDeckId(e.target.value);
                          setAddToDeckFeedback(null);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-bold text-slate-900 dark:text-white focus:outline-hidden focus:border-teal-500"
                      >
                        {personalDecks.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title || d.name} ({(d.items || []).length} từ)
                          </option>
                        ))}
                      </select>
                    )
                  ) : (
                    <input
                      type="text"
                      value={newDeckNameInput}
                      onChange={(e) => {
                        setNewDeckNameInput(e.target.value);
                        setAddToDeckFeedback(null);
                      }}
                      placeholder="Nhập tên bộ từ mới (vd: Từ hay nhầm B1)..."
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:border-teal-500"
                    />
                  )}

                  {addToDeckFeedback && (
                    <div
                      className={`p-2.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                        addToDeckFeedback.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                          : addToDeckFeedback.type === 'duplicate'
                          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                          : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {addToDeckFeedback.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{addToDeckFeedback.message}</span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleConfirmAddWordToMyDeck}
                      disabled={
                        (addToDeckMode === 'existing' && personalDecks.length === 0) ||
                        (addToDeckMode === 'new' && !newDeckNameInput.trim())
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 dark:bg-teal-500 dark:hover:bg-teal-400 text-white dark:text-slate-950 text-xs font-extrabold disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>
                        {addToDeckMode === 'new' ? 'Tạo bộ & Thêm từ' : 'Lưu vào bộ đã chọn'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
              {onCopyWordToPersonalDeck ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddToDeckPanel((prev) => !prev);
                    setAddToDeckFeedback(null);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 dark:bg-teal-500 dark:hover:bg-teal-400 text-white dark:text-slate-950 text-xs sm:text-sm font-extrabold transition cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>{showAddToDeckPanel ? 'Ẩn chọn bộ' : 'Thêm vào bộ của tôi'}</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => setDetailWordItem(null)}
                className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
