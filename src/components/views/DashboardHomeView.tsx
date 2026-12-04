import React, { useState, useEffect, useMemo } from 'react';
import { resolveAttemptWritingScore10 } from '../../../shared/writingWordCap';
import {
  Flame,
  BookOpen,
  Headphones,
  FileText,
  BookmarkCheck,
  ArrowRight,
  Play,
  Sparkles,
  Edit3,
  Clock,
  Layers,
  Trash2,
  BarChart2,
  Award,
  PenTool,
  CheckCircle2,
  RefreshCw,
  Quote,
  Check,
  Target,
  Tag,
  Mic,
  Search,
  LayoutGrid,
  List,
  ArrowUpDown,
  GripVertical,
  AlertTriangle,
} from 'lucide-react';
import {
  TestMetadata,
  InProgressAttempt,
  isDraftTest,
  UserTargetScores,
  UserExamAttempt,
} from '../../types/exam';
import { NavTabType } from '../navigation/Sidebar';
import { useAuth } from '../../context/AuthContext';
import {
  getStreakStatus,
  recordStudyActivity,
  STREAK_UPDATED_EVENT,
  ComputedStreakStatus,
} from '../../services/streakService';
import { loadUserVocabState } from '../../services/vocabStorageService';
import { OFFICIAL_15_B1_TOPICS } from '../../data/b1Official15TopicsData';
import {
  getMistakeRecords,
  MISTAKES_UPDATED_EVENT,
  syncMistakesWithCloud,
  MistakeRecord,
} from '../../services/mistakeService';
import { fetchUserAttempts } from '../../services/examService';
import {
  getDailyQuote,
  getRandomDifferentQuote,
  getTimeOfDayGreeting,
  getSavedNickname,
  StudyQuote,
  VIETNAMESE_STUDY_QUOTES,
} from '../../data/vietnameseStudyQuotes';
import {
  DEFAULT_EXAM_CATEGORIES,
  getAllExamCategories,
  getEffectiveTestCategory,
  subscribeToCustomExamTags,
} from '../../services/categoryTagService';
import { ZodiacPixelMascot } from './ZodiacPixelMascot';
import { CompactExamCard } from '../CompactExamCard';
import { VocabAssignedTasksCard } from './vocab/VocabAssignedTasksCard';
import {
  ExamSortMode,
  ExamViewMode,
  ExamOrderConfig,
  getSavedExamViewMode,
  saveExamViewMode,
  getLocalExamOrderConfig,
  saveExamOrderToCloud,
  togglePinTestOnCloud,
  subscribeToExamOrderConfig,
  sortTestsList,
  compareTestsNaturally,
} from '../../services/examOrderService';

const TARGET_SCORES_STORAGE_KEY = 'langcert_target_scores_v1';

type VstepTargetLevel = 'B1' | 'B2' | 'C1';

const LEVEL_TARGET_PRESETS: Record<VstepTargetLevel, UserTargetScores> = {
  B1: { overall: 4.0, listening: 4.0, reading: 4.0, writing: 4.0, speaking: 4.0 },
  B2: { overall: 6.0, listening: 6.0, reading: 6.0, writing: 6.0, speaking: 6.0 },
  C1: { overall: 8.5, listening: 8.5, reading: 8.5, writing: 8.5, speaking: 8.5 },
};

const DEFAULT_TARGET_SCORES: UserTargetScores = { ...LEVEL_TARGET_PRESETS.B2 };

function roundToHalfScore(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 6.0;
  return Math.round(Math.max(0, Math.min(10, num)) * 2) / 2;
}

function clampVstepScore10(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(Math.max(0, Math.min(10, num)) * 2) / 2;
}

function isLegacyUnconvertedScores(obj: any): boolean {
  if (!obj || typeof obj !== 'object') return false;
  // Detect old 50-point scale data (e.g., listening: 50 -> 10.0 while others were 4.0)
  const vals = [obj.overall, obj.listening, obj.reading, obj.writing, obj.speaking]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));
  return vals.some((v) => v > 10);
}

function sanitizeVstepTargetScores(raw: any): UserTargetScores | null {
  if (!raw || typeof raw !== 'object') return null;
  if (isLegacyUnconvertedScores(raw) && !raw.updatedAt) {
    return null;
  }
  const hasAnyValid =
    typeof raw.overall === 'number' &&
    raw.overall > 0 &&
    typeof raw.listening === 'number' &&
    typeof raw.reading === 'number' &&
    typeof raw.writing === 'number';
  if (!hasAnyValid) return null;

  const fallbackUniform = roundToHalfScore(raw.overall <= 10 ? raw.overall : 6.0);
  const listening =
    raw.listening <= 10 && raw.listening > 0
      ? roundToHalfScore(raw.listening)
      : fallbackUniform;
  const reading =
    raw.reading <= 10 && raw.reading > 0
      ? roundToHalfScore(raw.reading)
      : fallbackUniform;
  const writing =
    raw.writing <= 10 && raw.writing > 0
      ? roundToHalfScore(raw.writing)
      : fallbackUniform;
  const speaking =
    typeof raw.speaking === 'number' && raw.speaking <= 10 && raw.speaking > 0
      ? roundToHalfScore(raw.speaking)
      : fallbackUniform;
  const overall = roundToHalfScore((listening + reading + writing + speaking) / 4);
  return {
    overall,
    listening,
    reading,
    writing,
    speaking,
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

function loadSavedTargetScores(
  uid?: string,
  profileScores?: UserTargetScores
): { scores: UserTargetScores; hasSaved: boolean } {
  const fromProfile = sanitizeVstepTargetScores(profileScores);
  if (fromProfile) {
    return { scores: fromProfile, hasSaved: true };
  }
  try {
    const raw = localStorage.getItem(`${TARGET_SCORES_STORAGE_KEY}_${uid || 'guest'}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      const fromLocal = sanitizeVstepTargetScores(parsed);
      if (fromLocal) {
        return { scores: fromLocal, hasSaved: true };
      }
    }
  } catch {
    // ignore
  }
  return { scores: DEFAULT_TARGET_SCORES, hasSaved: false };
}

interface DashboardHomeViewProps {
  tests: TestMetadata[];
  onStartTest: (testId: string) => void;
  onSelectMode: (mode: 'exam' | 'practice') => void;
  onNavigateTab: (tab: NavTabType) => void;
  onEditTest: (testId: string) => void;
  onRequestDeleteTest?: (testId: string, testTitle: string) => void;
  onOpenHistory?: (testId?: string) => void;
  onOpenProfile?: () => void;
  onResumeInProgress?: (testId: string) => void;
  onRestartTest?: (testId: string) => void;
  onSelectVocabForTest?: (testId: string) => void;
  onOpenVocabDeck?: (deckId: string) => void;
  inProgressMap?: Record<string, InProgressAttempt>;
  completedScoresMap?: Record<string, number>;
  testAttemptSummariesMap?: Record<string, import('../../types/exam').TestAttemptCardSummary>;
  streakDays?: number;
}

export const DashboardHomeView: React.FC<DashboardHomeViewProps> = ({
  tests,
  onStartTest,
  onSelectMode,
  onNavigateTab,
  onEditTest,
  onRequestDeleteTest,
  onOpenHistory,
  onOpenProfile,
  onResumeInProgress,
  onRestartTest,
  onSelectVocabForTest,
  onOpenVocabDeck,
  inProgressMap = {},
  completedScoresMap = {},
  testAttemptSummariesMap = {},
}) => {
  const { canManageExams, currentUser, userProfile, updateUserProfileData } = useAuth();
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<ExamViewMode>(() => getSavedExamViewMode());
  const [sortMode, setSortMode] = useState<ExamSortMode>('custom');
  const [examOrderConfig, setExamOrderConfig] = useState<ExamOrderConfig>(() =>
    getLocalExamOrderConfig()
  );
  const [isReorderMode, setIsReorderMode] = useState<boolean>(false);
  const [draggedTestId, setDraggedTestId] = useState<string | null>(null);
  const [dragOverTestId, setDragOverTestId] = useState<string | null>(null);
  const [orderSyncNotice, setOrderSyncNotice] = useState<string>('');
  const [customTags, setCustomTags] = useState<string[]>(() => getAllExamCategories());
  const [streakStatus, setStreakStatus] = useState<ComputedStreakStatus>(() => getStreakStatus());

  // Greeting & Daily Quote States
  const defaultAccountName =
    userProfile?.nickname ||
    userProfile?.displayName ||
    currentUser?.displayName ||
    (currentUser?.email ? currentUser.email.split('@')[0] : 'Học viên VSTEP');

  const [nickname, setNickname] = useState<string>(() =>
    userProfile?.nickname || getSavedNickname(currentUser?.uid, defaultAccountName)
  );
  const [currentQuote, setCurrentQuote] = useState<StudyQuote>(() => getDailyQuote());
  const [isQuoteSpinning, setIsQuoteSpinning] = useState<boolean>(false);
  const [greetingInfo, setGreetingInfo] = useState(() => getTimeOfDayGreeting());

  // Goal Board (Bảng Mục Tiêu) States
  const initialGoalState = useMemo(
    () => loadSavedTargetScores(currentUser?.uid, userProfile?.targetScores),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [targetScores, setTargetScores] = useState<UserTargetScores>(initialGoalState.scores);
  const [hasSavedTargetScores, setHasSavedTargetScores] = useState<boolean>(
    initialGoalState.hasSaved
  );
  const [selectedPresetLevel, setSelectedPresetLevel] = useState<VstepTargetLevel>('B2');
  const [isEditingGoals, setIsEditingGoals] = useState<boolean>(false);

  // Daily Study Mission real-time metrics (SRS Due, Unmastered Mistakes, Historical Attempts)
  const [dueSrsCount, setDueSrsCount] = useState<number>(0);
  const [enrolledSrsCount, setEnrolledSrsCount] = useState<number>(0);
  const [unmasteredMistakesCount, setUnmasteredMistakesCount] = useState<number>(0);
  const [masteredMistakesCount, setMasteredMistakesCount] = useState<number>(0);
  const [allMistakeRecords, setAllMistakeRecords] = useState<MistakeRecord[]>([]);
  const [userAttemptsHistory, setUserAttemptsHistory] = useState<UserExamAttempt[]>([]);
  const [isLoadingCloudStats, setIsLoadingCloudStats] = useState<boolean>(() =>
    Boolean(currentUser?.uid && currentUser.uid !== 'guest')
  );
  const [showSkillAnalytics, setShowSkillAnalytics] = useState<boolean>(true);
  const officialVocabCounts = useMemo(() => {
    const topicCount = OFFICIAL_15_B1_TOPICS.length;
    const wordCount = OFFICIAL_15_B1_TOPICS.reduce(
      (sum, topic) => sum + (Array.isArray(topic.words) ? topic.words.length : 0),
      0
    );
    return { topicCount, wordCount };
  }, []);

  useEffect(() => {
    const uid = currentUser?.uid || 'guest';
    const refreshDailyMissionData = () => {
      try {
        const vocabState = loadUserVocabState(uid);
        const now = Date.now();
        const srsRecords = Object.values(vocabState.srsMap || {}).filter(
          (r) => r && r.enrolled && !r.suspended
        );
        setEnrolledSrsCount(srsRecords.length);
        setDueSrsCount(
          srsRecords.filter((r) => r.dueAt !== null && r.dueAt <= now).length
        );
      } catch {
        setDueSrsCount(0);
      }

      try {
        const mistakes = getMistakeRecords(uid);
        setAllMistakeRecords(mistakes);
        setUnmasteredMistakesCount(mistakes.filter((m) => !m.mastered).length);
        setMasteredMistakesCount(mistakes.filter((m) => m.mastered).length);
      } catch {
        setUnmasteredMistakesCount(0);
      }
    };

    let active = true;
    refreshDailyMissionData();
    const isSignedIn = Boolean(uid && uid !== 'guest');
    if (isSignedIn) {
      setIsLoadingCloudStats(true);
    } else {
      setIsLoadingCloudStats(false);
    }

    const attemptsPromise = fetchUserAttempts(uid)
      .then((list) => {
        if (!active) return;
        if (Array.isArray(list)) {
          setUserAttemptsHistory(
            [...list].sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0))
          );
        }
      })
      .catch(() => {});

    const mistakesPromise = isSignedIn
      ? syncMistakesWithCloud({ uid, tests })
          .then(() => {
            if (active) refreshDailyMissionData();
          })
          .catch(() => {})
      : Promise.resolve();

    Promise.allSettled([attemptsPromise, mistakesPromise]).finally(() => {
      if (active) setIsLoadingCloudStats(false);
    });

    window.addEventListener(MISTAKES_UPDATED_EVENT, refreshDailyMissionData);
    window.addEventListener(STREAK_UPDATED_EVENT, refreshDailyMissionData);
    return () => {
      active = false;
      window.removeEventListener(MISTAKES_UPDATED_EVENT, refreshDailyMissionData);
      window.removeEventListener(STREAK_UPDATED_EVENT, refreshDailyMissionData);
    };
  }, [currentUser?.uid, tests]);

  useEffect(() => {
    const resolved =
      userProfile?.nickname || getSavedNickname(currentUser?.uid, defaultAccountName);
    setNickname(resolved);
  }, [userProfile?.nickname, currentUser?.uid, defaultAccountName]);

  useEffect(() => {
    const loaded = loadSavedTargetScores(currentUser?.uid, userProfile?.targetScores);
    setTargetScores(loaded.scores);
    setHasSavedTargetScores(loaded.hasSaved);
  }, [currentUser?.uid, userProfile?.targetScores]);

  useEffect(() => {
    const unsub = subscribeToCustomExamTags(() => {
      setCustomTags(getAllExamCategories());
    });
    const unsubOrder = subscribeToExamOrderConfig((cfg) => {
      setExamOrderConfig(cfg);
    });
    return () => {
      unsub();
      unsubOrder();
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setGreetingInfo(getTimeOfDayGreeting());
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  const handleRefreshQuote = () => {
    setIsQuoteSpinning(true);
    const nextQuote = getRandomDifferentQuote(currentQuote.id);
    setCurrentQuote(nextQuote);
    setTimeout(() => setIsQuoteSpinning(false), 350);
  };

  const clampScore = (val: number) => roundToHalfScore(val);

  const handleSkillGoalChange = (
    skill: 'listening' | 'reading' | 'writing' | 'speaking',
    rawVal: number
  ) => {
    const val = clampScore(rawVal);
    setTargetScores((prev) => {
      const next: UserTargetScores = {
        ...prev,
        speaking: prev.speaking ?? 6.5,
        [skill]: val,
      };
      next.overall = roundToHalfScore(
        (next.listening + next.reading + next.writing + (next.speaking ?? 6.5)) / 4
      );
      return next;
    });
  };

  const handleOverallGoalChange = (rawVal: number) => {
    const val = clampScore(rawVal);
    setTargetScores({
      overall: val,
      listening: val,
      reading: val,
      writing: val,
      speaking: val,
    });
  };

  const handleApplyLevelPreset = (level: VstepTargetLevel) => {
    setSelectedPresetLevel(level);
    setTargetScores({ ...LEVEL_TARGET_PRESETS[level] });
    setIsEditingGoals(true);
  };

  const handleOpenGoalEditor = () => {
    if (!hasSavedTargetScores) {
      setTargetScores({ ...LEVEL_TARGET_PRESETS[selectedPresetLevel] });
    }
    setIsEditingGoals(true);
  };

  const handleCancelEditGoals = () => {
    const loaded = loadSavedTargetScores(currentUser?.uid, userProfile?.targetScores);
    setTargetScores(loaded.scores);
    setHasSavedTargetScores(loaded.hasSaved);
    setIsEditingGoals(false);
  };

  const handleSaveGoals = async () => {
    setIsEditingGoals(false);
    setHasSavedTargetScores(true);
    const payload: UserTargetScores = {
      ...targetScores,
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem(
        `${TARGET_SCORES_STORAGE_KEY}_${currentUser?.uid || 'guest'}`,
        JSON.stringify(payload)
      );
    } catch {
      // ignore
    }
    await updateUserProfileData({ targetScores: payload });
  };

  useEffect(() => {
    setStreakStatus(getStreakStatus());
    const handleStreakUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<ComputedStreakStatus>;
      if (customEvent.detail) {
        setStreakStatus(customEvent.detail);
      } else {
        setStreakStatus(getStreakStatus());
      }
    };
    window.addEventListener(STREAK_UPDATED_EVENT, handleStreakUpdated);
    return () => window.removeEventListener(STREAK_UPDATED_EVENT, handleStreakUpdated);
  }, []);

  const handleStartExamMode = (testId: string) => {
    onSelectMode('exam');
    onStartTest(testId);
  };

  const handleStartPracticeMode = (testId: string) => {
    onSelectMode('practice');
    onStartTest(testId);
  };

  // Build available category filter tabs dynamically
  const availableCategories = useMemo(() => {
    const base = [...DEFAULT_EXAM_CATEGORIES];
    const fromTests = tests
      .map((t) => getEffectiveTestCategory(t))
      .filter((c) => c && !base.includes(c as (typeof DEFAULT_EXAM_CATEGORIES)[number]));
    const merged = Array.from(new Set([...base, ...customTags, ...fromTests]));
    // Hide "Đề Nháp" tab for students (only Teachers & Admins see Draft exams)
    return merged.filter((cat) => (cat === 'Đề Nháp' ? canManageExams : true));
  }, [tests, customTags, canManageExams]);

  const filteredTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const byCatAndSearch = tests.filter((t) => {
      if (q) {
        const matchTitle = t.title.toLowerCase().includes(q);
        const matchSub = t.subtitle ? t.subtitle.toLowerCase().includes(q) : false;
        if (!matchTitle && !matchSub) return false;
      }
      if (filterCategory === 'all') return true;
      if (filterCategory === 'Đề Nháp') return isDraftTest(t);
      return getEffectiveTestCategory(t) === filterCategory;
    });

    return sortTestsList(
      byCatAndSearch,
      examOrderConfig,
      sortMode,
      inProgressMap,
      completedScoresMap
    );
  }, [
    tests,
    searchQuery,
    filterCategory,
    examOrderConfig,
    sortMode,
    inProgressMap,
    completedScoresMap,
  ]);

  const handleSelectViewMode = (mode: ExamViewMode) => {
    setViewMode(mode);
    saveExamViewMode(mode);
  };

  const showSyncToast = (msg: string) => {
    setOrderSyncNotice(msg);
    setTimeout(() => {
      setOrderSyncNotice((prev) => (prev === msg ? '' : prev));
    }, 3000);
  };

  const handleMoveTestRelative = async (testId: string, direction: -1 | 1) => {
    const fullSorted = sortTestsList(tests, examOrderConfig, 'custom');
    const visibleIds = filteredTests.map((t) => t.id);
    const currentPosInVisible = visibleIds.indexOf(testId);
    const targetPosInVisible = currentPosInVisible + direction;
    if (
      currentPosInVisible === -1 ||
      targetPosInVisible < 0 ||
      targetPosInVisible >= visibleIds.length
    ) {
      return;
    }
    const swapTargetId = visibleIds[targetPosInVisible];
    const fullIds = fullSorted.map((t) => t.id);
    const idxA = fullIds.indexOf(testId);
    const idxB = fullIds.indexOf(swapTargetId);
    if (idxA === -1 || idxB === -1) return;

    const nextIds = [...fullIds];
    const temp = nextIds[idxA];
    nextIds[idxA] = nextIds[idxB];
    nextIds[idxB] = temp;

    const updated = await saveExamOrderToCloud(nextIds, examOrderConfig.pinnedTestIds);
    setExamOrderConfig(updated);
    setSortMode('custom');
    showSyncToast('Đã lưu vị trí đề lên Cloud!');
  };

  const handleDropTestOnTarget = async (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const fullSorted = sortTestsList(tests, examOrderConfig, 'custom');
    const fullIds = fullSorted.map((t) => t.id);
    const fromIdx = fullIds.indexOf(sourceId);
    const toIdx = fullIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...fullIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);

    const updated = await saveExamOrderToCloud(nextIds, examOrderConfig.pinnedTestIds);
    setExamOrderConfig(updated);
    setSortMode('custom');
    showSyncToast('Đã cập nhật thứ tự kéo thả lên Cloud!');
  };

  const handleTogglePinTest = async (testId: string) => {
    const fullSorted = sortTestsList(tests, examOrderConfig, 'custom');
    const updated = await togglePinTestOnCloud(
      testId,
      fullSorted.map((t) => t.id)
    );
    setExamOrderConfig(updated);
    setSortMode('custom');
    const isNowPinned = updated.pinnedTestIds.includes(testId);
    showSyncToast(
      isNowPinned ? 'Đã ghim bộ đề lên đầu trang (Cloud)!' : 'Đã bỏ ghim bộ đề!'
    );
  };

  const handleAutoSortNaturalOrderToCloud = async () => {
    const naturallySorted = [...tests].sort(compareTestsNaturally);
    const updated = await saveExamOrderToCloud(
      naturallySorted.map((t) => t.id),
      examOrderConfig.pinnedTestIds
    );
    setExamOrderConfig(updated);
    setSortMode('custom');
    showSyncToast('Đã chuẩn hóa thứ tự Test 1 → N và đồng bộ Cloud!');
  };

  const getLevelBadgeForScore = (score: number) => {
    if (score >= 8.5) return { label: 'Bậc 5 (C1)', color: 'bg-amber-300 text-slate-950' };
    if (score >= 6.0) return { label: 'Bậc 4 (B2)', color: 'bg-lime-200 text-slate-950' };
    if (score >= 4.0) return { label: 'Bậc 3 (B1)', color: 'bg-sky-200 text-slate-950' };
    return { label: 'Chưa đạt B1 (<4.0)', color: 'bg-slate-200 text-slate-900' };
  };

  const getSkillLevelLabel = (score: number) => {
    if (score >= 8.5) return 'Bậc 5 - C1';
    if (score >= 6.0) return 'Bậc 4 - B2';
    if (score >= 4.0) return 'Bậc 3 - B1';
    return 'Chưa đạt B1';
  };

  const overallBadge = getLevelBadgeForScore(targetScores.overall);

  return (
    <div className="space-y-6 pb-20">
      {/* Greeting + Daily Inspirational Study Quote Card */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-lime-200 dark:border-slate-800 border-b-4 border-b-lime-300 dark:border-b-slate-950 p-5 sm:p-6 shadow-sm relative overflow-hidden">
        <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-lime-100/60 dark:bg-emerald-950/30 blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Left: Time-of-Day Greeting + Nickname (Nickname editor moved to Avatar -> Thông tin cá nhân) */}
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-[#3C8C02] dark:text-[#58CC02] bg-lime-50 dark:bg-emerald-950/60 px-3 py-1 rounded-full border border-lime-200 dark:border-emerald-800/60">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{greetingInfo.periodLabelVi}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <h2 className="text-xl sm:text-2xl md:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
                {greetingInfo.greeting},{' '}
                <span className="bg-gradient-to-r from-[#3C8C02] to-emerald-600 dark:from-[#58CC02] dark:to-emerald-400 bg-clip-text text-transparent">
                  {nickname}!
                </span>
              </h2>
            </div>
          </div>

          {/* Right: Vietnamese Inspirational Quote of the Day + Icon-Only Refresh Button */}
          <div className="lg:max-w-xl w-full rounded-2xl bg-gradient-to-br from-amber-50/90 via-lime-50/60 to-emerald-50/70 dark:from-slate-800/90 dark:via-slate-800/70 dark:to-emerald-950/30 border border-amber-200/80 dark:border-slate-700 p-4 flex items-start justify-between gap-3 shadow-2xs">
            <div className="flex items-start gap-3 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                <Quote className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="font-serif italic text-sm sm:text-base font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                  “{currentQuote.text}”
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="text-amber-700 dark:text-amber-400 font-extrabold">
                    — {currentQuote.author}
                  </span>
                  <span>•</span>
                  <span className="text-xs bg-white/80 dark:bg-slate-900/70 px-2 py-0.5 rounded-md border border-slate-200/70 dark:border-slate-700">
                    Châm ngôn #{currentQuote.id}/{VIETNAMESE_STUDY_QUOTES.length}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefreshQuote}
              className="shrink-0 inline-flex items-center justify-center rounded-xl bg-white dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-slate-700 border-2 border-amber-200 dark:border-slate-600 border-b-4 border-b-amber-300 dark:border-b-slate-950 p-2.5 text-amber-700 dark:text-amber-300 shadow-2xs transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer"
              title="Đổi câu châm ngôn học tập khác"
              aria-label="Đổi câu châm ngôn học tập khác"
            >
              <RefreshCw
                className={`h-4 w-4 transition-transform duration-300 ${
                  isQuoteSpinning ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Top Banner Row: Interactive Goal Board (Bảng Mục Tiêu + 12-Zodiac Pixel Mascot) & Streak Widget */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6">
        {/* Left Hero Card: Bảng Mục Tiêu Điểm Số + Linh Vật 12 Con Giáp Pixel */}
        <div className="md:col-span-7 rounded-3xl bg-gradient-to-br from-[#58CC02] via-[#46A302] to-[#2E7D32] border-2 border-[#46A302] border-b-4 border-b-[#1B5E20] p-5 sm:p-6 text-white shadow-md relative overflow-hidden flex flex-col justify-between">
          <div className="relative z-10 flex flex-col sm:flex-row items-start justify-between gap-4">
            {/* Left Column: Goal Board Header, Overall Target & 4 VSTEP Skill Bars / Sliders */}
            <div className="flex-1 w-full min-w-0">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-white font-black text-xs backdrop-blur-xs">
                  <Target className="h-3.5 w-3.5" />
                  <span>BẢNG MỤC TIÊU VSTEP B1–B2–C1</span>
                </div>

                {/* Compact Edit / Set Goal Buttons */}
                {isEditingGoals ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCancelEditGoals}
                      className="inline-flex items-center justify-center min-h-[40px] sm:min-h-[34px] rounded-xl bg-black/20 hover:bg-black/35 text-white px-3 py-1.5 text-xs font-extrabold transition-all cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveGoals}
                      className="inline-flex items-center gap-1 min-h-[40px] sm:min-h-[34px] rounded-xl bg-white text-[#2E7D32] hover:bg-lime-50 px-3 py-1.5 text-xs font-black shadow-xs transition-all cursor-pointer"
                      title="Lưu mục tiêu điểm số"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Lưu</span>
                    </button>
                  </div>
                ) : hasSavedTargetScores ? (
                  <button
                    type="button"
                    onClick={handleOpenGoalEditor}
                    className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-xl bg-black/20 hover:bg-black/35 text-white border border-white/25 transition-all cursor-pointer"
                    title="Chỉnh sửa mục tiêu điểm số 4 kỹ năng VSTEP (Thang 10, bước nhảy 0.5)"
                    aria-label="Chỉnh sửa mục tiêu điểm số VSTEP"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleOpenGoalEditor}
                    className="inline-flex items-center gap-1.5 min-h-[40px] rounded-xl bg-white text-[#2E7D32] hover:bg-lime-50 px-3.5 py-2 text-xs font-black shadow-xs transition-all cursor-pointer"
                  >
                    <Target className="h-3.5 w-3.5" />
                    <span>Đặt mục tiêu</span>
                  </button>
                )}
              </div>

              {/* Overall Target Score Display OR Unset Prompt */}
              {!hasSavedTargetScores && !isEditingGoals ? (
                <div className="mb-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xl sm:text-2xl font-black text-white">
                      Chưa đặt mục tiêu
                    </span>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-black bg-black/20 text-lime-100">
                      Chọn bậc gợi ý nhanh
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { level: 'B1' as const, score: '4.0' },
                        { level: 'B2' as const, score: '6.0' },
                        { level: 'C1' as const, score: '8.5' },
                      ] as const
                    ).map(({ level, score }) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => handleApplyLevelPreset(level)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] rounded-xl bg-white/15 hover:bg-white hover:text-[#2E7D32] border border-white/30 px-3 py-1.5 text-xs font-black text-white transition-all cursor-pointer"
                      >
                        <span>Bậc {level}</span>
                        <span className="opacity-85">({score}/10)</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 mb-3">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <div className="flex items-baseline gap-1">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-lime-100">
                        Overall:
                      </span>
                      {isEditingGoals ? (
                        <input
                          type="number"
                          min={0}
                          max={10}
                          step={0.5}
                          aria-label="Mục tiêu điểm Overall VSTEP"
                          value={targetScores.overall}
                          onChange={(e) => handleOverallGoalChange(Number(e.target.value))}
                          className="w-20 rounded-xl bg-white text-slate-900 px-2 py-1 text-xl font-black text-center focus:outline-hidden"
                        />
                      ) : (
                        <span className="text-3xl sm:text-4xl font-black tabular-nums">
                          {targetScores.overall.toFixed(1)}
                        </span>
                      )}
                      <span className="text-sm font-bold text-lime-100">/10</span>
                    </div>

                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-black shadow-2xs ${overallBadge.color}`}
                    >
                      {overallBadge.label}
                    </span>

                    {isEditingGoals && (
                      <input
                        type="range"
                        min={0}
                        max={10}
                        step={0.5}
                        aria-label="Thanh trượt mục tiêu điểm Overall"
                        value={targetScores.overall}
                        onChange={(e) => handleOverallGoalChange(Number(e.target.value))}
                        className="w-full sm:w-32 accent-amber-300 cursor-pointer h-2 rounded-lg"
                        title="Kéo để chỉnh nhanh điểm Overall (Thang 10)"
                      />
                    )}
                  </div>

                  {isEditingGoals && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-lime-100 mr-1">Gợi ý cả 4 kỹ năng:</span>
                      {(
                        [
                          { level: 'B1' as const, score: 4.0 },
                          { level: 'B2' as const, score: 6.0 },
                          { level: 'C1' as const, score: 8.5 },
                        ] as const
                      ).map(({ level, score }) => {
                        const isMatched =
                          targetScores.listening === score &&
                          targetScores.reading === score &&
                          targetScores.writing === score &&
                          (targetScores.speaking ?? score) === score;
                        return (
                          <button
                            key={level}
                            type="button"
                            onClick={() => handleApplyLevelPreset(level)}
                            className={`min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-black border transition-all cursor-pointer ${
                              isMatched
                                ? 'bg-white text-[#2E7D32] border-white shadow-xs'
                                : 'bg-black/20 text-white border-white/25 hover:bg-black/35'
                            }`}
                          >
                            {level} · {score.toFixed(1)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 4 Individual VSTEP Skills (Listening, Reading, Writing, Speaking) */}
              <div className="space-y-2 bg-black/15 rounded-2xl p-3 border border-white/15 backdrop-blur-[2px]">
                {(
                  [
                    { key: 'listening', label: 'Listening (Nghe)', icon: Headphones },
                    { key: 'reading', label: 'Reading (Đọc)', icon: BookOpen },
                    { key: 'writing', label: 'Writing (Viết)', icon: PenTool },
                    { key: 'speaking', label: 'Speaking (Nói)', icon: Mic },
                  ] as const
                ).map(({ key, label, icon: SkillIcon }) => {
                  const val =
                    key === 'speaking'
                      ? targetScores.speaking ?? targetScores.overall
                      : targetScores[key];
                  const pct = hasSavedTargetScores ? Math.min(100, Math.round((val / 10) * 100)) : 0;
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-extrabold text-lime-50">
                          <SkillIcon className="h-3.5 w-3.5 text-lime-200" />
                          <span>{label}</span>
                        </span>
                        {isEditingGoals ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="range"
                              min={0}
                              max={10}
                              step={0.5}
                              aria-label={`Thanh trượt mục tiêu ${label}`}
                              value={val}
                              onChange={(e) =>
                                handleSkillGoalChange(key, Number(e.target.value))
                              }
                              className="w-20 sm:w-24 accent-lime-300 cursor-pointer h-2"
                            />
                            <input
                              type="number"
                              min={0}
                              max={10}
                              step={0.5}
                              aria-label={`Điểm mục tiêu ${label}`}
                              value={val}
                              onChange={(e) =>
                                handleSkillGoalChange(key, Number(e.target.value))
                              }
                              className="w-14 rounded-lg bg-white text-slate-900 px-1.5 py-1 text-xs font-black text-center focus:outline-hidden"
                            />
                            <span className="text-xs font-bold text-lime-100">/10</span>
                          </div>
                        ) : hasSavedTargetScores ? (
                          <span className="font-mono font-black text-white tabular-nums">
                            {val.toFixed(1)}/10{' '}
                            <span className="text-xs font-bold text-lime-200">
                              ({getSkillLevelLabel(val)})
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs font-bold text-lime-100/85">
                            Chưa đặt
                          </span>
                        )}
                      </div>
                      {!isEditingGoals && (
                        <div className="h-2 w-full rounded-full bg-black/25 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-lime-200 to-amber-300 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Column inside Goal Board: 12-Zodiac Pixel / Voxel Mascot */}
            <div className="shrink-0 self-center sm:self-end pt-1 sm:pt-0">
              <ZodiacPixelMascot
                birthDate={userProfile?.birthDate}
                targetOverall={hasSavedTargetScores ? targetScores.overall : 6.0}
                onOpenProfile={onOpenProfile}
              />
            </div>
          </div>

          {/* Bottom Quick Action Buttons inside Goal Board */}
          <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 relative z-10">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleStartExamMode(tests[0]?.id || 'test-1')}
                className="inline-flex items-center gap-2 rounded-2xl bg-white text-[#2E7D32] hover:bg-lime-50 px-4 py-2 text-xs font-black shadow-md border-2 border-lime-200 border-b-4 border-b-lime-400 transition-all active:border-b-0 active:translate-y-1 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-[#2E7D32]" />
                <span>Thi thử ngay</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('listening')}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-[#1CB0F6] hover:bg-[#1899D6] text-white border-2 border-[#1899D6] border-b-4 border-b-[#1480B3] px-3.5 py-2 text-xs font-black transition-all active:border-b-0 active:translate-y-1 cursor-pointer"
              >
                <Headphones className="h-3.5 w-3.5" />
                <span>Luyện nghe theo Part</span>
              </button>
            </div>

            <span className="text-[11px] font-bold text-lime-100/90">
              Chuẩn Bộ GD&ĐT: B1 ≥4.0 · B2 ≥6.0 · C1 ≥8.5
            </span>
          </div>

          {/* Background decorative circles */}
          <div className="absolute -right-8 -bottom-8 w-44 h-44 rounded-full bg-white/10 blur-xl pointer-events-none" />
        </div>

        {/* Right Streak Card (Real Calendar-Tracked Streak) */}
        <div className="md:col-span-5 rounded-3xl bg-gradient-to-br from-[#FF9600] to-[#FFC800] border-2 border-[#E58700] border-b-4 border-b-[#CC7700] p-6 text-white shadow-md flex flex-col justify-between relative overflow-hidden">
          <div className="relative z-10">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-orange-100">
                <Flame className="h-4 w-4 fill-white text-white" />
                <span>CHUỖI NGÀY HỌC</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-extrabold bg-black/15 px-2.5 py-0.5 rounded-full text-orange-50 tabular-nums">
                <span>Kỷ lục: {streakStatus.longestStreak} ngày</span>
                <span>•</span>
                <span>Tổng: {streakStatus.totalActiveDays} ngày</span>
              </div>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-4xl sm:text-5xl font-black tabular-nums">
                  {streakStatus.currentStreak}
                </span>
                <span className="text-sm font-bold text-orange-100">ngày liên tiếp</span>
              </div>

              {streakStatus.studiedToday ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/25 text-white text-[11px] font-black shadow-2xs">
                  <CheckCircle2 className="h-3.5 w-3.5 text-white" />
                  <span>Đã học hôm nay ({streakStatus.todayCount})</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    recordStudyActivity('Điểm danh & khởi động học tập hôm nay', currentUser?.uid);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white text-orange-600 hover:bg-orange-50 text-[11px] font-black shadow-xs transition-all cursor-pointer"
                  title="Điểm danh bắt đầu phiên học hôm nay hoặc hoàn thành 1 bài tập / ôn từ vựng để giữ chuỗi!"
                >
                  <Flame className="h-3.5 w-3.5 fill-orange-500 text-orange-500" />
                  <span>Điểm danh hôm nay</span>
                </button>
              )}
            </div>

            <p className="mt-1.5 text-xs text-orange-50 leading-relaxed">
              {streakStatus.studiedToday
                ? `Tuyệt vời! Bạn đã hoàn thành ${streakStatus.todayCount} hoạt động học tập hôm nay. Chuỗi ngày học đã được giữ vững!`
                : 'Hãy hoàn thành ít nhất 1 bài tập, ôn từ vựng hoặc điểm danh hôm nay để giữ vững chuỗi học tập!'}
            </p>
          </div>

          {/* Days Indicator Row (Real Monday T2 -> Sunday CN of Current Week) */}
          <div className="mt-5 pt-4 border-t border-white/20 relative z-10">
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {streakStatus.weekDays.map((d) => (
                <div
                  key={d.dateKey}
                  className="flex flex-col items-center gap-1"
                  title={`${d.label} (${d.dayNumber}/${d.monthNumber}): ${
                    d.active ? `Đã học (${d.activityCount} hoạt động)` : d.isToday ? 'Hôm nay (Chưa học)' : 'Chưa học'
                  }`}
                >
                  <span
                    className={`text-xs font-extrabold ${
                      d.isToday ? 'text-white underline underline-offset-2' : 'text-orange-100'
                    }`}
                  >
                    {d.label}
                  </span>
                  <div
                    className={`h-8 w-8 rounded-full flex items-center justify-center text-xs font-black transition-all ${
                      d.active
                        ? 'bg-white text-orange-600 shadow-sm scale-110'
                        : d.isToday
                        ? 'bg-white/25 text-white ring-2 ring-white border border-white/60 animate-pulse'
                        : 'bg-white/20 text-white/80'
                    }`}
                  >
                    {d.active ? (
                      <Flame className="h-4 w-4 fill-orange-500 text-orange-500" />
                    ) : (
                      <span className="text-xs font-bold tabular-nums">{d.dayNumber}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bài từ vựng được giáo viên giao (nếu có) */}
      <VocabAssignedTasksCard
        userId={currentUser?.uid}
        onOpenDeck={(deckId) => {
          if (onOpenVocabDeck) {
            onOpenVocabDeck(deckId);
          } else {
            onNavigateTab('vocab');
          }
        }}
        compact
      />

      {/* Bảng Nhiệm Vụ Học Tập Hôm Nay (Daily VSTEP Study Mission) */}
      {(() => {
        const inProgressList = Object.values(inProgressMap || {}).sort(
          (a, b) => (b.savedAt || 0) - (a.savedAt || 0)
        );
        const latestDraft = inProgressList[0];
        const nextRecommendedTest =
          tests.find((t) => completedScoresMap[t.id] === undefined) || tests[0];

        const srsTaskDone = enrolledSrsCount > 0 && dueSrsCount === 0;
        const mistakeTaskDone = unmasteredMistakesCount === 0 && masteredMistakesCount > 0;
        const practiceTaskDone = Boolean(streakStatus.studiedToday);

        const completedMissions =
          (srsTaskDone ? 1 : 0) + (mistakeTaskDone ? 1 : 0) + (practiceTaskDone ? 1 : 0);
        const missionProgressPct = Math.round((completedMissions / 3) * 100);

        // Compute weakest skill from userAttemptsHistory to personalize daily mission (clamped to [0, 10])
        const lBest = userAttemptsHistory.length
          ? Math.max(...userAttemptsHistory.map((a) => clampVstepScore10(((a.listeningScore || 0) / 35) * 10)))
          : 0;
        const rBest = userAttemptsHistory.length
          ? Math.max(...userAttemptsHistory.map((a) => clampVstepScore10(((a.readingScore || 0) / 40) * 10)))
          : 0;
        const wBest = userAttemptsHistory.length
          ? Math.max(
              ...userAttemptsHistory.map((a) => {
                const w10 = resolveAttemptWritingScore10(a);
                return typeof w10 === 'number' ? clampVstepScore10(w10) : 0;
              })
            )
          : 0;
        const sBest = userAttemptsHistory.length
          ? Math.max(
              ...userAttemptsHistory.map((a) =>
                typeof a.speakingScore === 'number' ? clampVstepScore10(a.speakingScore) : 0
              )
            )
          : 0;

        const skillCandidates = [
          { key: 'listening', name: 'Listening (Nghe)', score: lBest, tab: 'listening' as NavTabType },
          { key: 'reading', name: 'Reading (Đọc)', score: rBest, tab: 'reading' as NavTabType },
          { key: 'writing', name: 'Writing (Viết)', score: wBest, tab: 'writing_speaking' as NavTabType },
          { key: 'speaking', name: 'Speaking (Nói)', score: sBest, tab: 'writing_speaking' as NavTabType },
        ].sort((a, b) => a.score - b.score);
        const weakestFocus = skillCandidates[0];

        return (
          <div className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 border-b-4 border-b-slate-300 dark:border-b-slate-950 p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#1899D6] dark:text-[#1CB0F6]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>LỘ TRÌNH TỰ ĐỘNG HẰNG NGÀY • ƯU TIÊN KỸ NĂNG YẾU NHẤT</span>
                </div>
                <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white mt-0.5">
                  Nhiệm Vụ Học Tập Hôm Nay (3 Bước Tăng Band VSTEP)
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleStartPracticeMode(nextRecommendedTest?.id || 'test-1')}
                  className="btn-duo-orange px-3.5 py-2 rounded-2xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  title="Thi thử rút gọn Mini VSTEP 30 phút cho người bận rộn"
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>⚡ Mini VSTEP 30 Phút</span>
                </button>

                <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-slate-700">
                  <div className="text-right">
                    <div className="text-xs font-black uppercase text-slate-400">
                      Tiến độ hôm nay
                    </div>
                    <div className="font-mono text-xs sm:text-sm font-black tabular-nums text-slate-800 dark:text-white">
                      {completedMissions}/3 nhiệm vụ ({missionProgressPct}%)
                    </div>
                  </div>
                  <div className="w-20 h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#58CC02] transition-all duration-300"
                      style={{ width: `${missionProgressPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {userAttemptsHistory.length > 0 && weakestFocus && (
              <div className="rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
                  <Target className="h-4 w-4 text-[#1CB0F6] shrink-0" />
                  <span>
                    Gợi ý cá nhân hóa: Kỹ năng cần ưu tiên bứt phá hôm nay của bạn là{' '}
                    <strong className="text-[#1899D6] dark:text-sky-300 font-black">
                      {weakestFocus.name} (Hiện tại: {weakestFocus.score.toFixed(1)}/10)
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab(weakestFocus.tab)}
                  className="text-xs font-black text-[#1899D6] dark:text-sky-300 hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <span>Luyện chuyên sâu {weakestFocus.name} ngay</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {/* Mission 1: SRS Vocabulary Review */}
              <div
                className={`rounded-2xl border-2 border-b-4 p-4 flex flex-col justify-between gap-3 transition-all ${
                  dueSrsCount > 0
                    ? 'border-[#CE82FF] border-b-[#A560E8] bg-purple-50/40 dark:bg-purple-950/25'
                    : 'border-slate-200 dark:border-slate-800 border-b-slate-300 dark:border-b-slate-950 bg-slate-50/60 dark:bg-slate-800/40'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#A560E8] dark:text-purple-300">
                      <BookmarkCheck className="h-4 w-4" />
                      <span>1. Ôn từ vựng SRS đến hạn</span>
                    </span>
                    <span className="font-mono text-xs font-black tabular-nums px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 text-[#A560E8] dark:text-purple-300">
                      {dueSrsCount} từ cần ôn
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                    {dueSrsCount > 0
                      ? `Bạn có ${dueSrsCount} từ vựng đã đến lịch lặp lại ngắt quãng (SRS) hôm nay.`
                      : enrolledSrsCount > 0
                      ? `Tuyệt vời! Bạn đã ôn hết toàn bộ ${enrolledSrsCount} từ vựng đến hạn hôm nay.`
                      : `Khởi động kho ${officialVocabCounts.wordCount} từ vựng B1-B2 theo ${officialVocabCounts.topicCount} chủ đề để nạp vào lịch SRS.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('vocab')}
                  className={`${
                    dueSrsCount > 0 ? 'btn-duo-purple' : 'btn-duo-white'
                  } w-full py-2.5 px-3.5 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer`}
                >
                  <span>
                    {dueSrsCount > 0 ? `Ôn ngay ${dueSrsCount} từ đến hạn` : 'Mở Kho Từ Vựng SRS'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Mission 2: Mistake Notebook Redo */}
              <div
                className={`rounded-2xl border-2 border-b-4 p-4 flex flex-col justify-between gap-3 transition-all ${
                  unmasteredMistakesCount > 0
                    ? 'border-[#FF9600] border-b-[#E58700] bg-amber-50/40 dark:bg-amber-950/25'
                    : 'border-slate-200 dark:border-slate-800 border-b-slate-300 dark:border-b-slate-950 bg-slate-50/60 dark:bg-slate-800/40'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#E58700] dark:text-amber-300">
                      <AlertTriangle className="h-4 w-4 text-[#FF9600]" />
                      <span>2. Khắc phục câu từng sai</span>
                    </span>
                    {isLoadingCloudStats &&
                    unmasteredMistakesCount === 0 &&
                    masteredMistakesCount === 0 ? (
                      <span className="inline-block h-5 w-20 animate-pulse rounded-lg bg-amber-200/70 dark:bg-amber-900/50" />
                    ) : (
                      <span className="font-mono text-xs font-black tabular-nums px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-[#E58700] dark:text-amber-300">
                        {unmasteredMistakesCount} câu cần sửa
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                    {unmasteredMistakesCount > 0
                      ? `Có ${unmasteredMistakesCount} câu Listening/Reading từng chọn nhầm cần làm lại để nắm chắc bẫy đề.`
                      : masteredMistakesCount > 0
                      ? `Đã khắc phục 100% (${masteredMistakesCount} câu từng sai)! Sổ tay câu sai đã sạch bóng.`
                      : 'Chưa có câu sai tồn đọng. Mọi câu làm nhầm khi luyện đề sẽ tự động lưu vào đây.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('mistakes')}
                  className={`${
                    unmasteredMistakesCount > 0 ? 'btn-duo-orange' : 'btn-duo-white'
                  } w-full py-2.5 px-3.5 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer`}
                >
                  <span>
                    {unmasteredMistakesCount > 0
                      ? `Làm lại ${unmasteredMistakesCount} câu hay sai`
                      : 'Xem Sổ Tay Câu Sai'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Mission 3: Resume In-Progress Draft or Start Next Recommended Exam */}
              <div className="rounded-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] bg-lime-50/40 dark:bg-emerald-950/25 p-4 flex flex-col justify-between gap-3 transition-all">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#3C8C02] dark:text-lime-300">
                      <Play className="h-4 w-4 fill-[#58CC02] text-[#58CC02]" />
                      <span>
                        {latestDraft ? '3. Làm tiếp bài đang dở' : '3. Luyện đề gợi ý hôm nay'}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-black tabular-nums px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-lime-300 dark:border-emerald-800 text-[#3C8C02] dark:text-lime-300">
                      {latestDraft ? 'Đang lưu Cloud' : 'Đề xuất'}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                    {latestDraft
                      ? `Tiếp tục "${latestDraft.testTitle}" (${
                          Object.values(latestDraft.answers || {}).filter(
                            (v) => v && v.trim().length > 0
                          ).length
                        }/75 câu đã chọn).`
                      : `Luyện tập "${
                          nextRecommendedTest?.title || 'Test 1'
                        }" để rèn phản xạ 4 kỹ năng chuẩn VSTEP.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (latestDraft && onResumeInProgress) {
                      onResumeInProgress(latestDraft.testId);
                    } else {
                      handleStartPracticeMode(nextRecommendedTest?.id || 'test-1');
                    }
                  }}
                  className="btn-duo-green w-full py-2.5 px-3.5 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>
                    {latestDraft
                      ? `Làm tiếp ${latestDraft.testTitle}`
                      : `Luyện ngay ${nextRecommendedTest?.title || 'Test 1'}`}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* BIỂU ĐỒ TIẾN ĐỘ 4 KỸ NĂNG & PHÂN TÍCH ĐIỂM YẾU THEO PART  */}
      {/* ========================================================= */}
      {(() => {
        const latestAttempt = userAttemptsHistory[0] || null;
        const recentAttemptsChronological = [...userAttemptsHistory].slice(0, 6).reverse();

        // Compute best or latest 10-point scores per skill (strictly clamped to [0, 10])
        const listeningBest10 = userAttemptsHistory.length
          ? Math.max(...userAttemptsHistory.map((a) => clampVstepScore10(((a.listeningScore || 0) / 35) * 10)))
          : 0;
        const readingBest10 = userAttemptsHistory.length
          ? Math.max(...userAttemptsHistory.map((a) => clampVstepScore10(((a.readingScore || 0) / 40) * 10)))
          : 0;
        const writingBest10 = userAttemptsHistory.length
          ? Math.max(
              ...userAttemptsHistory.map((a) => {
                const w10 = resolveAttemptWritingScore10(a);
                return typeof w10 === 'number' ? clampVstepScore10(w10) : 0;
              })
            )
          : 0;
        const speakingBest10 = userAttemptsHistory.length
          ? Math.max(
              ...userAttemptsHistory.map((a) =>
                typeof a.speakingScore === 'number' ? clampVstepScore10(a.speakingScore) : 0
              )
            )
          : 0;

        const targetL = hasSavedTargetScores ? targetScores.listening : 0;
        const targetR = hasSavedTargetScores ? targetScores.reading : 0;
        const targetW = hasSavedTargetScores ? targetScores.writing : 0;
        const targetS = hasSavedTargetScores ? targetScores.speaking ?? targetScores.overall : 0;
        const targetOverall = hasSavedTargetScores ? targetScores.overall : 0;

        const skillRows = [
          {
            key: 'listening' as const,
            label: 'Listening (Nghe)',
            subLabel: 'Part 1–3 · 35 câu',
            current: listeningBest10,
            target: targetL,
            colorBar: 'bg-[#1CB0F6]',
            colorBadge: 'text-[#1899D6] dark:text-sky-400 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800',
            tabId: 'listening' as NavTabType,
          },
          {
            key: 'reading' as const,
            label: 'Reading (Đọc)',
            subLabel: 'Passage 1–4 · 40 câu',
            current: readingBest10,
            target: targetR,
            colorBar: 'bg-[#58CC02]',
            colorBadge: 'text-[#46A302] dark:text-lime-400 bg-lime-50 dark:bg-emerald-950/50 border-lime-200 dark:border-emerald-800',
            tabId: 'reading' as NavTabType,
          },
          {
            key: 'writing' as const,
            label: 'Writing (Viết)',
            subLabel: 'Task 1 Thư · Task 2 Luận',
            current: writingBest10,
            target: targetW,
            colorBar: 'bg-[#CE82FF]',
            colorBadge: 'text-[#A560E8] dark:text-purple-400 bg-purple-50 dark:bg-purple-950/50 border-purple-200 dark:border-purple-800',
            tabId: 'writing_speaking' as NavTabType,
          },
          {
            key: 'speaking' as const,
            label: 'Speaking (Nói)',
            subLabel: 'Part 1–3 · Phản xạ ghi âm',
            current: speakingBest10,
            target: targetS,
            colorBar: 'bg-[#FF9600]',
            colorBadge: 'text-[#E58700] dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800',
            tabId: 'writing_speaking' as NavTabType,
          },
        ];

        // Identify weakest skill (largest gap to target or lowest score)
        const sortedByGap = [...skillRows].sort(
          (a, b) => b.target - b.current - (a.target - a.current)
        );
        const weakestSkill = sortedByGap[0];

        // Part-level mistake counts from MistakeNotebook
        const unmasteredMistakes = allMistakeRecords.filter((m) => !m.mastered);
        const partWeaknesses = [
          {
            id: 'L1',
            label: 'Listening Part 1 (Thông báo ngắn)',
            section: 'LISTENING',
            part: 1,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'LISTENING' && m.partNumber === 1).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'LISTENING' && m.partNumber === 1).length,
            tabId: 'listening' as NavTabType,
          },
          {
            id: 'L2',
            label: 'Listening Part 2 (Hội thoại dài)',
            section: 'LISTENING',
            part: 2,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'LISTENING' && m.partNumber === 2).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'LISTENING' && m.partNumber === 2).length,
            tabId: 'listening' as NavTabType,
          },
          {
            id: 'L3',
            label: 'Listening Part 3 (Bài giảng học thuật)',
            section: 'LISTENING',
            part: 3,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'LISTENING' && m.partNumber === 3).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'LISTENING' && m.partNumber === 3).length,
            tabId: 'listening' as NavTabType,
          },
          {
            id: 'R1',
            label: 'Reading Passage 1 (Đọc hiểu cơ bản)',
            section: 'READING',
            part: 1,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'READING' && m.partNumber === 1).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'READING' && m.partNumber === 1).length,
            tabId: 'reading' as NavTabType,
          },
          {
            id: 'R2',
            label: 'Reading Passage 2 (Đọc hiểu trung cấp)',
            section: 'READING',
            part: 2,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'READING' && m.partNumber === 2).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'READING' && m.partNumber === 2).length,
            tabId: 'reading' as NavTabType,
          },
          {
            id: 'R3',
            label: 'Reading Passage 3 (Đọc suy luận B2)',
            section: 'READING',
            part: 3,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'READING' && m.partNumber === 3).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'READING' && m.partNumber === 3).length,
            tabId: 'reading' as NavTabType,
          },
          {
            id: 'R4',
            label: 'Reading Passage 4 (Đọc học thuật C1)',
            section: 'READING',
            part: 4,
            wrongCount: unmasteredMistakes.filter((m) => m.section === 'READING' && m.partNumber === 4).length,
            totalMistakes: allMistakeRecords.filter((m) => m.section === 'READING' && m.partNumber === 4).length,
            tabId: 'reading' as NavTabType,
          },
        ];

        const topWeakPart = [...partWeaknesses].sort(
          (a, b) => b.wrongCount - a.wrongCount || b.totalMistakes - a.totalMistakes
        )[0];

        return (
          <div className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 border-b-4 border-b-slate-300 dark:border-b-slate-950 p-5 sm:p-6 space-y-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-2xl bg-[#1CB0F6] border-b-4 border-[#1899D6] text-white flex items-center justify-center shrink-0">
                  <Target className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                      Biểu đồ Tiến độ 4 Kỹ năng &amp; Chẩn đoán Điểm yếu theo Part
                    </h3>
                    {hasSavedTargetScores ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider bg-sky-100 dark:bg-sky-950/80 text-[#1899D6] dark:text-sky-300 border border-[#1CB0F6]">
                        Mục tiêu Band: {targetOverall.toFixed(1)}/10
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          handleOpenGoalEditor();
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-200 cursor-pointer"
                      >
                        Chưa đặt mục tiêu · Đặt ngay
                      </button>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                    So sánh kỷ lục điểm 4 kỹ năng hiện tại với mục tiêu VSTEP và thống kê các Part bạn hay mắc bẫy nhất.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {weakestSkill && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab(weakestSkill.tabId)}
                    className="btn-duo-blue px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Cải thiện {weakestSkill.label.split(' ')[0]} ngay</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSkillAnalytics((prev) => !prev)}
                  className="px-3 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 text-xs font-black text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {showSkillAnalytics ? 'Thu gọn' : 'Mở rộng'}
                </button>
              </div>
            </div>

            {showSkillAnalytics && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-1">
                {/* Left Column (7 cols): 4-Skill Progress vs Target + Historical Trend */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        1. So sánh Điểm 4 Kỹ năng Hiện tại vs. Mục tiêu Cá nhân
                      </span>
                      <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                        Đã lưu {userAttemptsHistory.length} lượt thi
                      </span>
                    </div>

                    <div className="space-y-3">
                      {skillRows.map((row) => {
                        const currentPct = Math.min(100, Math.round((row.current / 10) * 100));
                        const targetPct = Math.min(100, Math.round((row.target / 10) * 100));
                        const isReached = row.current >= row.target && row.current > 0;
                        return (
                          <div key={row.key} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onNavigateTab(row.tabId)}
                                  className="font-black text-slate-800 dark:text-slate-100 hover:text-[#1CB0F6] transition-colors cursor-pointer"
                                >
                                  {row.label}
                                </button>
                                <span className="text-[11px] font-semibold text-slate-400 hidden sm:inline">
                                  ({row.subLabel})
                                </span>
                              </div>
                              <div className="flex items-center gap-2 font-mono tabular-nums">
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-black ${row.colorBadge}`}
                                >
                                  Hiện đạt: {row.current > 0 ? row.current.toFixed(1) : '—'} / 10
                                </span>
                                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                                  Đích: {hasSavedTargetScores ? row.target.toFixed(1) : 'Chưa đặt'}
                                </span>
                                {hasSavedTargetScores && isReached && (
                                  <span className="text-xs font-black text-[#46A302] dark:text-lime-400">
                                    ✓ Đạt
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="relative h-3 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${row.colorBar}`}
                                style={{ width: `${currentPct}%` }}
                              />
                              {/* Target Marker Line */}
                              {hasSavedTargetScores && (
                                <div
                                  className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white z-10"
                                  style={{ left: `${targetPct}%` }}
                                  title={`Mục tiêu: ${row.target.toFixed(1)}/10`}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Recent Exam Band Trend Bars */}
                    {recentAttemptsChronological.length > 0 && (
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-700/80 space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          <span>Biểu đồ tiến trình {recentAttemptsChronological.length} lần nộp bài gần nhất:</span>
                          {latestAttempt && (
                            <span className="font-mono font-black text-slate-700 dark:text-slate-200 tabular-nums">
                              Gần nhất: {(latestAttempt.vstepBandScore ?? 0).toFixed(1)}/10 ({latestAttempt.grade || 'VSTEP'})
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-6 gap-2 items-end h-20 pt-2 px-1">
                          {recentAttemptsChronological.map((att, idx) => {
                            const band =
                              typeof att.vstepBandScore === 'number'
                                ? clampVstepScore10(att.vstepBandScore)
                                : clampVstepScore10(
                                    (((att.listeningScore || 0) / 35) * 10 +
                                      ((att.readingScore || 0) / 40) * 10) /
                                      2
                                  );
                            const heightPct = Math.max(18, Math.min(100, Math.round((band / 10) * 100)));
                            return (
                              <div
                                key={att.attemptId || idx}
                                className="flex flex-col items-center justify-end h-full gap-1 group"
                                title={`${att.testTitle}: ${band.toFixed(1)}/10`}
                              >
                                <span className="font-mono text-xs font-black tabular-nums text-slate-700 dark:text-slate-200">
                                  {band.toFixed(1)}
                                </span>
                                <div className="w-full max-w-[36px] bg-slate-200 dark:bg-slate-700 rounded-t-lg h-12 flex items-end overflow-hidden">
                                  <div
                                    className={`w-full rounded-t-lg transition-all ${
                                      band >= targetOverall
                                        ? 'bg-[#58CC02]'
                                        : band >= 4.0
                                        ? 'bg-[#1CB0F6]'
                                        : 'bg-[#FF9600]'
                                    }`}
                                    style={{ height: `${heightPct}%` }}
                                  />
                                </div>
                                <span className="text-xs font-bold text-slate-400 truncate max-w-full">
                                  Lần {idx + 1}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column (5 cols): Part-by-Part Weakness Analysis */}
                <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-3.5">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        2. Bản đồ Điểm yếu theo từng Part
                      </span>
                      <span className="font-mono text-[11px] font-black text-rose-600 dark:text-rose-400 tabular-nums">
                        {unmasteredMistakes.length} câu chưa thuộc
                      </span>
                    </div>

                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {partWeaknesses.map((pw) => {
                        const isHotspot = pw.wrongCount > 0 && pw.id === topWeakPart?.id;
                        return (
                          <div
                            key={pw.id}
                            className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs transition-all ${
                              isHotspot
                                ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-black text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                                {isHotspot && (
                                  <span className="inline-block h-2 w-2 rounded-full bg-rose-500 shrink-0" />
                                )}
                                <span className="truncate">{pw.label}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              {pw.wrongCount > 0 ? (
                                <span className="px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 font-black text-[11px]">
                                  {pw.wrongCount} câu sai
                                </span>
                              ) : pw.totalMistakes > 0 ? (
                                <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 font-black text-[11px]">
                                  Đã sửa {pw.totalMistakes} câu
                                </span>
                              ) : (
                                <span className="text-[11px] font-bold text-slate-400">An toàn</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {topWeakPart && topWeakPart.wrongCount > 0
                        ? `Điểm yếu cần ưu tiên: ${topWeakPart.label}`
                        : 'Sổ tay lỗi sai có sẵn Mini-Quiz 10 câu ngẫu nhiên & AI giải thích bẫy.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('mistakes')}
                      className="btn-duo-orange px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <span>Mở Sổ Tay &amp; Mini-Quiz</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Truy Cập Nhanh */}
      <div className="space-y-3">
        <h3 className="text-sm font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center sm:text-left">
          Truy cập nhanh
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          <div
            onClick={() => onNavigateTab('tests')}
            className="group cursor-pointer rounded-3xl bg-white dark:bg-slate-800/90 p-4 border-2 border-slate-200 dark:border-slate-700 border-b-4 border-b-slate-300 dark:border-b-slate-950 hover:border-[#58CC02] hover:border-b-[#46A302] dark:hover:border-[#58CC02] shadow-2xs hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-2xl bg-[#D7FFB8] dark:bg-emerald-950/60 border-b-2 border-[#58CC02]/40 flex items-center justify-center text-[#46A302] dark:text-[#58CC02] group-hover:scale-110 transition-transform">
                <BookOpen className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:translate-x-1 transition-transform group-hover:text-[#58CC02]" />
            </div>
            <div className="font-black text-sm text-slate-800 dark:text-white">Luyện đề</div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              {tests.length} bộ đề chuẩn 4 kỹ năng L-R-W-S
            </div>
          </div>

          <div
            onClick={() => onNavigateTab('listening')}
            className="group cursor-pointer rounded-3xl bg-white dark:bg-slate-800/90 p-4 border-2 border-slate-200 dark:border-slate-700 border-b-4 border-b-slate-300 dark:border-b-slate-950 hover:border-[#1CB0F6] hover:border-b-[#1899D6] dark:hover:border-[#1CB0F6] shadow-2xs hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-2xl bg-[#DDF4FF] dark:bg-sky-950/60 border-b-2 border-[#1CB0F6]/40 flex items-center justify-center text-[#1899D6] dark:text-[#1CB0F6] group-hover:scale-110 transition-transform">
                <Headphones className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:translate-x-1 transition-transform group-hover:text-[#1CB0F6]" />
            </div>
            <div className="font-black text-sm text-slate-800 dark:text-white">Luyện nghe</div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              Audio từng Part & Highlight script
            </div>
          </div>

          <div
            onClick={() => onNavigateTab('reading')}
            className="group cursor-pointer rounded-3xl bg-white dark:bg-slate-800/90 p-4 border-2 border-slate-200 dark:border-slate-700 border-b-4 border-b-slate-300 dark:border-b-slate-950 hover:border-[#FF9600] hover:border-b-[#E58700] dark:hover:border-[#FF9600] shadow-2xs hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-2xl bg-[#FFF0D6] dark:bg-amber-950/60 border-b-2 border-[#FF9600]/40 flex items-center justify-center text-[#E58700] dark:text-[#FF9600] group-hover:scale-110 transition-transform">
                <FileText className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:translate-x-1 transition-transform group-hover:text-[#FF9600]" />
            </div>
            <div className="font-black text-sm text-slate-800 dark:text-white">Luyện đọc</div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              Split screen đối chiếu 4 Passages
            </div>
          </div>

          <div
            onClick={() => onNavigateTab('writing_speaking')}
            className="group cursor-pointer rounded-3xl bg-white dark:bg-slate-800/90 p-4 border-2 border-slate-200 dark:border-slate-700 border-b-4 border-b-slate-300 dark:border-b-slate-950 hover:border-[#CE82FF] hover:border-b-[#A560E8] dark:hover:border-[#CE82FF] shadow-2xs hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-2xl bg-[#F3E5FF] dark:bg-purple-950/60 border-b-2 border-[#CE82FF]/40 flex items-center justify-center text-[#A560E8] dark:text-[#CE82FF] group-hover:scale-110 transition-transform">
                <PenTool className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:translate-x-1 transition-transform group-hover:text-[#CE82FF]" />
            </div>
            <div className="font-black text-sm text-slate-800 dark:text-white">Viết & Nói</div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              Task 1–2, Mind-map & Chấm chữa AI
            </div>
          </div>

          <div
            onClick={() => onNavigateTab('vocab')}
            className="group cursor-pointer rounded-3xl bg-white dark:bg-slate-800/90 p-4 border-2 border-slate-200 dark:border-slate-700 border-b-4 border-b-slate-300 dark:border-b-slate-950 hover:border-[#FF4B4B] hover:border-b-[#EA2B2B] dark:hover:border-[#FF4B4B] shadow-2xs hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-2xl bg-[#FFDFE0] dark:bg-rose-950/60 border-b-2 border-[#FF4B4B]/40 flex items-center justify-center text-[#EA2B2B] dark:text-[#FF4B4B] group-hover:scale-110 transition-transform">
                <BookmarkCheck className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:translate-x-1 transition-transform group-hover:text-[#FF4B4B]" />
            </div>
            <div className="font-black text-sm text-slate-800 dark:text-white">Từ vựng VSTEP</div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
              Quizlet + Anki Spaced Repetition
            </div>
          </div>
        </div>
      </div>

      {/* Đề Thi Nổi Bật & Gần Đây (Rút gọn 3 đề — Toàn bộ danh sách ở Kho đề thi) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Đề thi gần đây &amp; đề xuất luyện tập
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hiển thị nhanh 3 bộ đề ưu tiên (đang làm dở hoặc mới nhất). Mở Kho đề thi để tìm kiếm, lọc nhãn và xem đủ {tests.length} đề.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('tests')}
            className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer shrink-0"
          >
            <span>Xem kho đề ({tests.length} đề)</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTests.slice(0, 3).map((test, index) => (
            <CompactExamCard
              key={test.id}
              test={test}
              viewMode="grid"
              canManageExams={canManageExams}
              inProgress={inProgressMap[test.id]}
              bestScore={completedScoresMap[test.id]}
              attemptSummary={testAttemptSummariesMap[test.id]}
              orderIndex={index}
              isPinned={examOrderConfig.pinnedTestIds.includes(test.id)}
              isReorderMode={false}
              canMovePrev={false}
              canMoveNext={false}
              isDragging={false}
              isDragOver={false}
              onStartExam={handleStartExamMode}
              onStartPractice={handleStartPracticeMode}
              onResumeTest={onResumeInProgress}
              onRestartTest={onRestartTest}
              onEditTest={onEditTest}
              onRequestDeleteTest={onRequestDeleteTest}
              onOpenHistory={onOpenHistory ? (id) => onOpenHistory(id) : undefined}
              onOpenVocabForTest={(id) => {
                if (onSelectVocabForTest) {
                  onSelectVocabForTest(id);
                } else {
                  onNavigateTab('vocab');
                }
              }}
            />
          ))}
        </div>

        {tests.length > 3 && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => onNavigateTab('tests')}
              className="btn-duo-white inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-black text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span>Mở toàn bộ Kho Đề Thi ({tests.length} bộ đề VSTEP)</span>
              <ArrowRight className="h-4 w-4 text-[#58CC02]" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
