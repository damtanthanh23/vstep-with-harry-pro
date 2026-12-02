import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Trophy,
  Crown,
  Medal,
  Flame,
  Search,
  Filter,
  ArrowUp,
  Sparkles,
  CheckCircle2,
  TrendingUp,
  Users,
  Target,
  Calendar,
  Award,
  RefreshCw,
  X,
  Zap,
  BookOpen,
  ChevronDown,
  CloudCheck,
  ShieldCheck,
  Database,
  Layers,
} from 'lucide-react';
import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { backfillLeaderboardFromExistingUsers } from '../../services/examService';
import {
  getStreakStatus,
  STREAK_UPDATED_EVENT,
  ComputedStreakStatus,
} from '../../services/streakService';
import { OFFICIAL_15_B1_TOPICS } from '../../data/b1Official15TopicsData';

const REAL_OFFICIAL_B1_TOPIC_COUNT = OFFICIAL_15_B1_TOPICS.length;
const REAL_OFFICIAL_B1_WORD_COUNT = OFFICIAL_15_B1_TOPICS.reduce(
  (sum, topic) => sum + (Array.isArray(topic.words) ? topic.words.length : 0),
  0
);

export type LeaderboardCategory = 'exam_score' | 'vocab_roadmap';

export interface LeaderboardUser {
  id: string;
  name: string;
  avatarUrl?: string;
  email?: string;
  // Exam metrics (10-point VSTEP scale)
  vstepBandScore: number;
  bestRawScore: number;
  totalQuestions: number;
  attemptsCount: number;
  levelLabel: string;
  lastAttemptAt?: number;
  // Vocab metrics
  knownCount: number;
  totalTarget: number;
  percentage: number;
  // Shared
  rank?: number;
  streakDays?: number;
  badge?: string;
  badgeColor?: string;
  updatedAt?: string;
  isCurrentUser?: boolean;
  isRealFirestoreUser?: boolean;
}

export interface RoadmapOption {
  id: string;
  title: string;
  category: string;
  totalWords: number;
  description: string;
}

export type TimeframeType = 'this_week' | 'this_month' | 'all_time';

export const ROADMAP_OPTIONS: RoadmapOption[] = [
  {
    id: 'b1_core',
    title: `${REAL_OFFICIAL_B1_TOPIC_COUNT} Chủ đề Từ vựng B1 Cốt lõi`,
    category: 'VSTEP B1',
    totalWords: REAL_OFFICIAL_B1_WORD_COUNT,
    description: `Bộ ${REAL_OFFICIAL_B1_WORD_COUNT} từ vựng nền tảng phân theo ${REAL_OFFICIAL_B1_TOPIC_COUNT} chủ đề phổ biến nhất trong đề thi VSTEP B1.`,
  },
  {
    id: 'b2_c1_adv',
    title: 'Từ vựng Nâng cao VSTEP B2–C1',
    category: 'VSTEP B2–C1',
    totalWords: 1200,
    description: 'Từ vựng học thuật chuyên sâu và collocations band điểm cao cho Writing & Speaking.',
  },
  {
    id: 'vstep_academic',
    title: 'Từ vựng Học thuật VSTEP Academic',
    category: 'Academic',
    totalWords: 950,
    description: 'Từ vựng đọc hiểu bài luận, hội thoại giảng đường và bài báo cáo khoa học.',
  },
  {
    id: 'work_comm',
    title: 'Chuyên đề Công sở & Giao tiếp',
    category: 'Giao tiếp',
    totalWords: 600,
    description: 'Từ vựng và mẫu câu phục vụ thi công chức, thăng tiến văn phòng và viết email.',
  },
  {
    id: 'all_decks',
    title: 'Tổng hợp Toàn bộ Lộ trình',
    category: 'Toàn khóa',
    totalWords: 3600,
    description: 'Toàn bộ ngân hàng từ vựng 4 cấp độ và các chủ đề chuyên sâu của hệ thống.',
  },
];

export function computeVstepLevelLabel(score10: number, attemptsCount = 0): string {
  if (score10 >= 8.5) return 'Bậc 5 (C1)';
  if (score10 >= 6.0) return 'Bậc 4 (B2)';
  if (score10 >= 4.0) return 'Bậc 3 (B1)';
  if (score10 > 0) return 'Đang ôn B1';
  return attemptsCount > 0 ? 'Chưa đạt' : 'Học viên mới';
}

// Cohort sample learners for seamless class experience
const BASE_MOCK_LEARNERS: Omit<LeaderboardUser, 'rank' | 'percentage'>[] = [
  {
    id: 'mock-1',
    name: 'Nguyễn Thị Minh Châu',
    email: 'minhchau.vstep@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 9.0,
    bestRawScore: 68,
    totalQuestions: 75,
    attemptsCount: 14,
    levelLabel: 'Bậc 5 (C1)',
    knownCount: 842,
    totalTarget: 850,
    streakDays: 45,
    badge: 'Quán Quân VSTEP',
    badgeColor: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300',
    updatedAt: '15 phút trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-2',
    name: 'Trần Đăng Khoa',
    email: 'khoatd.hust@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 8.5,
    bestRawScore: 64,
    totalQuestions: 75,
    attemptsCount: 11,
    levelLabel: 'Bậc 5 (C1)',
    knownCount: 815,
    totalTarget: 850,
    streakDays: 38,
    badge: 'Bứt Phá Thần Tốc',
    badgeColor: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-300',
    updatedAt: '40 phút trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-3',
    name: 'Lê Hoàng Yến Nhi',
    email: 'yennhi.le@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 8.0,
    bestRawScore: 61,
    totalQuestions: 75,
    attemptsCount: 9,
    levelLabel: 'Bậc 4 (B2)',
    knownCount: 815, // Test standard competition 1, 2, 2, 4 tie
    totalTarget: 850,
    streakDays: 32,
    badge: 'Cao Thủ B2',
    badgeColor: 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
    updatedAt: '1 giờ trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-4',
    name: 'Phạm Đức Anh',
    email: 'ducanh.pham@outlook.com',
    avatarUrl: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 7.5,
    bestRawScore: 57,
    totalQuestions: 75,
    attemptsCount: 7,
    levelLabel: 'Bậc 4 (B2)',
    knownCount: 780,
    totalTarget: 850,
    streakDays: 29,
    badge: 'Chăm Chỉ Bền Bỉ',
    badgeColor: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300',
    updatedAt: '2 giờ trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-5',
    name: 'Võ Mai Phương',
    email: 'maiphuong.vo@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 7.0,
    bestRawScore: 53,
    totalQuestions: 75,
    attemptsCount: 6,
    levelLabel: 'Bậc 4 (B2)',
    knownCount: 755,
    totalTarget: 850,
    streakDays: 21,
    badge: 'Bứt Tốc',
    badgeColor: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300',
    updatedAt: '3 giờ trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-6',
    name: 'Đặng Tuấn Kiệt',
    email: 'kietdang.edu@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 6.5,
    bestRawScore: 49,
    totalQuestions: 75,
    attemptsCount: 5,
    levelLabel: 'Bậc 4 (B2)',
    knownCount: 720,
    totalTarget: 850,
    streakDays: 19,
    badge: 'Kiên Trì Học Tập',
    badgeColor: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300',
    updatedAt: '5 giờ trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-7',
    name: 'Hoàng Kim Ngân',
    email: 'kimngan.hoang@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 6.0,
    bestRawScore: 45,
    totalQuestions: 75,
    attemptsCount: 4,
    levelLabel: 'Bậc 4 (B2)',
    knownCount: 685,
    totalTarget: 850,
    streakDays: 14,
    badge: 'Tân Binh Tiềm Năng',
    badgeColor: 'bg-teal-100 text-teal-800 border-teal-300 dark:bg-teal-950/60 dark:text-teal-300',
    updatedAt: 'Hôm qua',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-8',
    name: 'Bùi Gia Huy',
    email: 'giahuy.bui@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 5.5,
    bestRawScore: 42,
    totalQuestions: 75,
    attemptsCount: 4,
    levelLabel: 'Bậc 3 (B1)',
    knownCount: 640,
    totalTarget: 850,
    streakDays: 11,
    badge: 'Chăm Chỉ',
    badgeColor: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300',
    updatedAt: 'Hôm qua',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-9',
    name: 'Đỗ Thùy Trang',
    email: 'thuytrang.do@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 5.0,
    bestRawScore: 38,
    totalQuestions: 75,
    attemptsCount: 3,
    levelLabel: 'Bậc 3 (B1)',
    knownCount: 590,
    totalTarget: 850,
    streakDays: 8,
    badge: 'Đang Tăng Tốc',
    badgeColor: 'bg-lime-100 text-lime-800 border-lime-300 dark:bg-lime-950/60 dark:text-lime-300',
    updatedAt: '2 ngày trước',
    isRealFirestoreUser: false,
  },
  {
    id: 'mock-10',
    name: 'Lý Quốc Bảo',
    email: 'quocbao.ly@gmail.com',
    avatarUrl: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&auto=format&fit=crop&q=80',
    vstepBandScore: 4.5,
    bestRawScore: 34,
    totalQuestions: 75,
    attemptsCount: 2,
    levelLabel: 'Bậc 3 (B1)',
    knownCount: 520,
    totalTarget: 850,
    streakDays: 6,
    badge: 'Chăm Học',
    badgeColor: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300',
    updatedAt: '3 ngày trước',
    isRealFirestoreUser: false,
  },
];

/**
 * Standard Competition Ranking ("1224" ranking rule)
 */
export function calculateCompetitionRanks(
  users: LeaderboardUser[],
  category: LeaderboardCategory
): LeaderboardUser[] {
  const sorted = [...users].sort((a, b) => {
    if (category === 'exam_score') {
      // 1. VSTEP Band Score (Thang 10)
      if (b.vstepBandScore !== a.vstepBandScore) {
        return b.vstepBandScore - a.vstepBandScore;
      }
      // 2. Raw score câu đúng
      if (b.bestRawScore !== a.bestRawScore) {
        return b.bestRawScore - a.bestRawScore;
      }
      // 3. Số lượt nộp bài
      if (b.attemptsCount !== a.attemptsCount) {
        return b.attemptsCount - a.attemptsCount;
      }
      // 4. Streak
      return (b.streakDays || 0) - (a.streakDays || 0);
    } else {
      // 1. Số từ thuộc
      if (b.knownCount !== a.knownCount) {
        return b.knownCount - a.knownCount;
      }
      // 2. Tỷ lệ %
      if (b.percentage !== a.percentage) {
        return b.percentage - a.percentage;
      }
      // 3. Streak
      return (b.streakDays || 0) - (a.streakDays || 0);
    }
  });

  for (let i = 0; i < sorted.length; i++) {
    const isTie =
      i > 0 &&
      (category === 'exam_score'
        ? sorted[i].vstepBandScore === sorted[i - 1].vstepBandScore &&
          sorted[i].bestRawScore === sorted[i - 1].bestRawScore
        : sorted[i].knownCount === sorted[i - 1].knownCount);

    if (isTie) {
      sorted[i].rank = sorted[i - 1].rank;
    } else {
      sorted[i].rank = i + 1; // 1, 2, 2, 4 pattern
    }
  }

  return sorted;
}

export const LeaderboardView: React.FC = () => {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const [activeCategory, setActiveCategory] = useState<LeaderboardCategory>('exam_score');
  const [userStreak, setUserStreak] = useState<number>(() => getStreakStatus().currentStreak);
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string>('b1_core');
  const [selectedTimeframe, setSelectedTimeframe] = useState<TimeframeType>('all_time');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [viewScope, setViewScope] = useState<'all' | 'rest'>('all');
  // Default strictly to real Firestore students; demo/sample learners are hidden unless explicitly toggled
  const [dataSourceFilter, setDataSourceFilter] = useState<'all' | 'real_only'>('real_only');
  const [lastSyncTime, setLastSyncTime] = useState<string>('Đang đồng bộ...');
  const [realUsersCount, setRealUsersCount] = useState<number>(0);
  const [isBackfilling, setIsBackfilling] = useState<boolean>(false);
  const [backfillNotice, setBackfillNotice] = useState<string | null>(null);

  // Public-safe Firestore leaderboard entries
  const [firestoreStudents, setFirestoreStudents] = useState<LeaderboardUser[]>([]);

  // Track live user streak updates
  useEffect(() => {
    setUserStreak(getStreakStatus().currentStreak);
    const handleStreakUpdate = (e: Event) => {
      const ce = e as CustomEvent<ComputedStreakStatus>;
      setUserStreak(ce.detail ? ce.detail.currentStreak : getStreakStatus().currentStreak);
    };
    window.addEventListener(STREAK_UPDATED_EVENT, handleStreakUpdate);
    return () => window.removeEventListener(STREAK_UPDATED_EVENT, handleStreakUpdate);
  }, []);

  // Fetch leaderboard entries strictly from the public-safe `leaderboard` collection (1 single query, zero PII)
  const fetchRealFirestoreLeaderboard = useCallback(async () => {
    try {
      setIsRefreshing(true);
      const leaderboardQuery = query(
        collection(db, 'leaderboard'),
        orderBy('bestVstepBandScore', 'desc'),
        limit(100)
      );
      const snap = await getDocs(leaderboardQuery);

      const loadedList: LeaderboardUser[] = snap.docs
        .filter((d) => !d.id.startsWith('demo_'))
        .map((d) => {
          const data = d.data() as {
            displayName?: string;
            photoURL?: string;
            bestVstepBandScore?: number;
            totalExamAttempts?: number;
            streakDays?: number;
            updatedAt?: number;
          };
          const uid = d.id;
          const isMe = Boolean(currentUser && currentUser.uid === uid);
          const bestBand10 = Number(data.bestVstepBandScore) || 0;
          const attemptsCount = Number(data.totalExamAttempts) || 0;
          const mockCorrectCount =
            isMe && typeof userProfile?.mockBestCorrect === 'number'
              ? userProfile.mockBestCorrect
              : 0;
          const streak = isMe
            ? Math.max(Number(data.streakDays) || 0, userStreak)
            : Number(data.streakDays) || 0;
          const name = (data.displayName || 'Học viên VSTEP').trim();

          return {
            id: uid,
            name,
            avatarUrl: data.photoURL || '',
            vstepBandScore: bestBand10,
            bestRawScore: mockCorrectCount,
            totalQuestions: 75,
            attemptsCount,
            levelLabel: computeVstepLevelLabel(bestBand10, attemptsCount),
            lastAttemptAt: Number(data.updatedAt) || undefined,
            knownCount: isMe ? Number(userProfile?.vocabStats?.masteredCount) || 0 : 0,
            totalTarget:
              (isMe && typeof userProfile?.vocabStats?.totalWords === 'number' && userProfile.vocabStats.totalWords > 0
                ? userProfile.vocabStats.totalWords
                : REAL_OFFICIAL_B1_WORD_COUNT) || 1,
            percentage: 0,
            streakDays: streak,
            badge:
              bestBand10 >= 8.5
                ? 'Cao Thủ C1'
                : bestBand10 >= 6.0
                ? 'Đạt Chuẩn B2'
                : bestBand10 >= 4.0
                ? 'Vượt Chuẩn B1'
                : 'Đang Tăng Tốc',
            badgeColor:
              bestBand10 >= 8.5
                ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300'
                : bestBand10 >= 6.0
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300',
            updatedAt: data.updatedAt
              ? new Date(data.updatedAt).toLocaleDateString('vi-VN')
              : 'Cập nhật mới',
            isCurrentUser: isMe,
            isRealFirestoreUser: true,
          };
        })
        .filter((entry) => entry.attemptsCount > 0);

      setFirestoreStudents(loadedList);
      setRealUsersCount(loadedList.length);
      setLastSyncTime(
        new Date().toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    } catch (err) {
      console.warn('Leaderboard sync notice:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [currentUser, userProfile, userStreak]);

  const handleAdminBackfillLeaderboard = async () => {
    if (!isAdmin || isBackfilling) return;
    setIsBackfilling(true);
    setBackfillNotice(null);
    try {
      const res = await backfillLeaderboardFromExistingUsers();
      setBackfillNotice(
        `Đã đồng bộ ${res.writtenEntries}/${res.processedUsers} học viên đủ điều kiện thi thử 4 kỹ năng` +
          (res.removedEntries > 0
            ? ` và làm sạch ${res.removedEntries} mục luyện tập / chưa đủ điều kiện.`
            : '.')
      );
      await fetchRealFirestoreLeaderboard();
    } catch (err: any) {
      setBackfillNotice(err?.message || 'Không thể đồng bộ dữ liệu bảng xếp hạng cũ.');
    } finally {
      setIsBackfilling(false);
    }
  };

  // Initial load on mount / user change
  useEffect(() => {
    fetchRealFirestoreLeaderboard();
  }, [fetchRealFirestoreLeaderboard]);

  // Active roadmap object for Vocab mode
  const activeRoadmap = useMemo(() => {
    return (
      ROADMAP_OPTIONS.find((r) => r.id === selectedRoadmapId) || ROADMAP_OPTIONS[0]
    );
  }, [selectedRoadmapId]);

  // Multiplier for timeframes
  const timeframeRatio = useMemo(() => {
    if (selectedTimeframe === 'this_week') return 0.28;
    if (selectedTimeframe === 'this_month') return 0.65;
    return 1.0;
  }, [selectedTimeframe]);

  // Timeframe cutoff in ms for exam_score mode
  const timeframeCutoffMs = useMemo(() => {
    const now = Date.now();
    if (selectedTimeframe === 'this_week') return now - 7 * 24 * 60 * 60 * 1000;
    if (selectedTimeframe === 'this_month') return now - 30 * 24 * 60 * 60 * 1000;
    return 0;
  }, [selectedTimeframe]);

  // Real students matching the active timeframe & category
  const filteredRealStudents = useMemo(() => {
    const totalTarget = activeRoadmap.totalWords;

    const baseList =
      activeCategory === 'exam_score' && timeframeCutoffMs > 0
        ? firestoreStudents.filter(
            (student) =>
              typeof student.lastAttemptAt === 'number' &&
              student.lastAttemptAt >= timeframeCutoffMs
          )
        : firestoreStudents;

    return baseList.map((student) => {
      let known = student.knownCount;
      const safeTarget = Math.max(1, totalTarget);
      if (activeCategory === 'vocab_roadmap') {
        const baseScale = Math.max(1, REAL_OFFICIAL_B1_WORD_COUNT);
        const scaledRatio = safeTarget / baseScale;
        known = Math.min(
          safeTarget,
          Math.max(0, Math.round(student.knownCount * scaledRatio * timeframeRatio))
        );
      }
      const pct = Math.min(100, Math.round((known / safeTarget) * 100));

      return {
        ...student,
        knownCount: known,
        totalTarget: safeTarget,
        percentage: pct,
      };
    });
  }, [firestoreStudents, activeCategory, activeRoadmap, timeframeRatio, timeframeCutoffMs]);

  // Mock learners matching active timeframe & category
  const filteredMockStudents = useMemo(() => {
    const safeTarget = Math.max(1, activeRoadmap.totalWords);
    return BASE_MOCK_LEARNERS.map((mock) => {
      const scaledRatio = safeTarget / 850;
      const baseKnown = Math.round(mock.knownCount * scaledRatio * timeframeRatio);
      const known = Math.min(safeTarget, Math.max(1, baseKnown));
      const pct = Math.min(100, Math.round((known / safeTarget) * 100));

      return {
        ...mock,
        knownCount: known,
        totalTarget: safeTarget,
        percentage: pct,
        isCurrentUser: false,
      };
    });
  }, [activeRoadmap, timeframeRatio]);

  // Combine Real Firestore Learners + Scaled Mocks
  const completeLeaderboardPool = useMemo(() => {
    if (dataSourceFilter === 'real_only') {
      return calculateCompetitionRanks(filteredRealStudents, activeCategory);
    }

    const combined: LeaderboardUser[] = [...filteredRealStudents];
    filteredMockStudents.forEach((m) => {
      if (!combined.some((ex) => ex.id === m.id || (ex.email && ex.email === m.email))) {
        combined.push(m);
      }
    });

    return calculateCompetitionRanks(combined, activeCategory);
  }, [filteredRealStudents, filteredMockStudents, activeCategory, dataSourceFilter]);

  // Current logged in user entry in the ranked pool
  const currentUserEntry = useMemo(() => {
    return completeLeaderboardPool.find((u) => u.isCurrentUser) || null;
  }, [completeLeaderboardPool]);

  // Filtered by search query
  const filteredLearners = useMemo(() => {
    if (!searchQuery.trim()) return completeLeaderboardPool;
    const q = searchQuery.toLowerCase().trim();
    return completeLeaderboardPool.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.badge && u.badge.toLowerCase().includes(q)) ||
        (u.levelLabel && u.levelLabel.toLowerCase().includes(q))
    );
  }, [completeLeaderboardPool, searchQuery]);

  // Top 3 Podium — in exam_score mode, strictly ONLY include learners with vstepBandScore > 0
  const podiumCandidates = useMemo(() => {
    if (activeCategory === 'exam_score') {
      return completeLeaderboardPool.filter((u) => u.vstepBandScore > 0);
    }
    return completeLeaderboardPool;
  }, [completeLeaderboardPool, activeCategory]);

  const top1 = podiumCandidates[0];
  const top2 = podiumCandidates[1];
  const top3 = podiumCandidates[2];

  // Rest of learners
  const displayedLearners = useMemo(() => {
    if (viewScope === 'all') {
      return filteredLearners;
    }
    const podiumIds = new Set([top1?.id, top2?.id, top3?.id].filter(Boolean));
    return filteredLearners.filter((u) => !podiumIds.has(u.id));
  }, [filteredLearners, viewScope, top1, top2, top3]);

  // Summary KPI Cards — strictly computed from the currently displayed list (same data source, timeframe & search filter)
  const summaryKPIs = useMemo(() => {
    const kpiSource = filteredLearners;
    const totalCount = kpiSource.length;
    const realCount = kpiSource.filter((u) => u.isRealFirestoreUser).length;

    if (activeCategory === 'exam_score') {
      const validScores = kpiSource.filter((u) => u.vstepBandScore > 0);
      const avgBand =
        validScores.length > 0
          ? (
              validScores.reduce((acc, u) => acc + u.vstepBandScore, 0) /
              validScores.length
            ).toFixed(1)
          : null;
      const c1Count = kpiSource.filter((u) => u.vstepBandScore >= 8.5).length;

      return {
        card1Title: 'Tổng học viên xếp hạng',
        card1Value: totalCount.toLocaleString('vi-VN'),
        card1Sub:
          dataSourceFilter === 'real_only'
            ? `${realCount} tài khoản thật từ Cloud Firestore`
            : `${realCount} học viên thật · ${Math.max(0, totalCount - realCount)} học viên mẫu`,
        card2Title: 'Điểm VSTEP trung bình',
        card2Value: avgBand ? `${avgBand} / 10.0` : '—',
        card2Sub:
          validScores.length > 0
            ? 'Thang chuẩn Bộ GD&ĐT (Làm tròn 0.5)'
            : 'Chưa có lượt thi thử đầy đủ 4 kỹ năng',
        card3Title: 'Học viên đạt Bậc 5 (C1)',
        card3Value: `${c1Count} học viên`,
        card3Sub: 'Điểm tổng 4 kỹ năng ≥ 8.5',
      };
    } else {
      const avgPct =
        kpiSource.length > 0
          ? Math.round(
              kpiSource.reduce((acc, u) => acc + u.percentage, 0) / kpiSource.length
            )
          : null;

      return {
        card1Title: 'Học viên tham gia lộ trình',
        card1Value: totalCount.toLocaleString('vi-VN'),
        card1Sub:
          dataSourceFilter === 'real_only'
            ? `${realCount} tài khoản thật từ Cloud Firestore`
            : `${realCount} học viên thật · ${Math.max(0, totalCount - realCount)} học viên mẫu`,
        card2Title: 'Mục tiêu từ vựng',
        card2Value: `${activeRoadmap.totalWords} từ`,
        card2Sub: activeRoadmap.title,
        card3Title: 'Hoàn thành trung bình',
        card3Value: avgPct !== null ? `${avgPct}%` : '—',
        card3Sub: 'Tiến độ thuộc từ toàn khóa',
      };
    }
  }, [filteredLearners, activeCategory, activeRoadmap, dataSourceFilter]);

  return (
    <div className="space-y-6 pb-24 max-w-6xl mx-auto px-2 sm:px-4">
      {/* Real-time Cloud Firestore Status Banner — Technical DB ID visible ONLY to Admins */}
      {isAdmin ? (
        <div className="rounded-3xl bg-gradient-to-r from-[#58CC02] via-[#46A302] to-[#1CB0F6] p-3.5 sm:p-4 text-white border-2 border-[#46A302] border-b-4 border-b-[#2B6600] shadow-md flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-2xl bg-white/20 border-2 border-white/30 flex items-center justify-center shrink-0 backdrop-blur-xs">
              <Database className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FFC800] animate-pulse" />
                <span className="font-black text-xs uppercase tracking-wider text-lime-100">
                  Cloud Firestore Real-Time Sync (Admin)
                </span>
              </div>
              <div className="text-[11px] sm:text-xs text-white/95 font-bold truncate">
                Đồng bộ {realUsersCount} học viên thật · Cập nhật lúc {lastSyncTime}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAdminBackfillLeaderboard}
              disabled={isBackfilling || isRefreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFC800] text-slate-900 border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] hover:bg-amber-300 text-xs font-black transition-all cursor-pointer disabled:opacity-50 active:border-b-0 active:translate-y-1 shrink-0"
              title="Quét dữ liệu học viên hiện có và đồng bộ sang collection leaderboard công khai (chỉ 6 trường không chứa thông tin nhạy cảm)"
            >
              <Database className={`h-3.5 w-3.5 ${isBackfilling ? 'animate-spin' : ''}`} />
              <span>{isBackfilling ? 'Đang tạo BXH...' : 'Tạo BXH học viên cũ'}</span>
            </button>
            <button
              type="button"
              onClick={fetchRealFirestoreLeaderboard}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white text-[#46A302] border-2 border-white border-b-4 border-b-[#D7FFB8] hover:bg-lime-50 text-xs font-black transition-all cursor-pointer disabled:opacity-50 active:border-b-0 active:translate-y-1 shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>
            </button>
          </div>
          {backfillNotice && (
            <div className="w-full rounded-2xl bg-white/15 border border-white/30 px-3 py-2 text-xs font-bold text-white">
              {backfillNotice}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-3xl bg-gradient-to-r from-[#58CC02] via-[#46A302] to-[#1CB0F6] p-4 sm:p-5 text-white border-2 border-[#46A302] border-b-4 border-b-[#2B6600] shadow-md flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-white/20 border-2 border-white/30 flex items-center justify-center shrink-0">
              <Trophy className="h-5 w-5 text-[#FFC800]" />
            </div>
            <div>
              <h1 className="font-black text-base sm:text-lg leading-tight">
                Bảng Xếp Hạng Học Viên VSTEP
              </h1>
              <p className="text-[11px] sm:text-xs text-white/90 font-semibold">
                Vinh danh kết quả luyện thi và lộ trình từ vựng của các học viên trong lớp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchRealFirestoreLeaderboard}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white text-[#46A302] border-2 border-white border-b-4 border-b-[#D7FFB8] hover:bg-lime-50 text-xs font-black transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Đang cập nhật...' : 'Cập nhật'}</span>
          </button>
        </div>
      )}

      {/* Mode Switcher Tabs: 🏆 Điểm Thi VSTEP Thật vs 📚 Lộ Trình Từ Vựng */}
      <div className="rounded-3xl bg-white dark:bg-slate-800/90 p-2.5 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="grid grid-cols-2 gap-2.5 flex-1">
          <button
            type="button"
            onClick={() => setActiveCategory('exam_score')}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              activeCategory === 'exam_score'
                ? 'bg-[#FF9600] text-white border-2 border-[#FF9600] border-b-4 border-b-[#E58700]'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 hover:bg-slate-200/60 dark:hover:bg-slate-800'
            }`}
          >
            <Trophy className="h-4 w-4 shrink-0" />
            <span>Bảng Điểm Thi VSTEP Thật (Thang 10)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveCategory('vocab_roadmap')}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              activeCategory === 'vocab_roadmap'
                ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-4 border-b-[#46A302]'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 hover:bg-slate-200/60 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-4 w-4 shrink-0" />
            <span>Đường Đua Từ Vựng (Lộ Trình)</span>
          </button>
        </div>

        {/* Data source filter toggle — Real learners first, demo learners separated & hidden by default */}
        <div className="flex items-center justify-end gap-1.5 px-2 flex-wrap">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            Hiển thị:
          </span>
          <div className="inline-flex rounded-2xl bg-slate-100 dark:bg-slate-900 p-1 border-2 border-[#E5E5E5] dark:border-slate-700 gap-1">
            <button
              type="button"
              onClick={() => setDataSourceFilter('real_only')}
              className={`px-3 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer flex items-center gap-1 ${
                dataSourceFilter === 'real_only'
                  ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                  : 'text-slate-500 hover:text-[#46A302] dark:hover:text-[#58CC02]'
              }`}
            >
              <CloudCheck className="h-3.5 w-3.5" />
              <span>
                Học viên thật ({isLoading ? '—' : filteredRealStudents.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDataSourceFilter('all')}
              className={`px-3 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer ${
                dataSourceFilter === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border-2 border-[#E5E5E5] border-b-3 border-b-[#CECECE]'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              Gồm học viên mẫu (
              {isLoading
                ? '—'
                : filteredRealStudents.length + filteredMockStudents.length}
              )
            </button>
          </div>
        </div>
      </div>

      {/* 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-3xl bg-white dark:bg-slate-800 p-4 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 flex items-center gap-4">
          <div className="h-12 w-12 rounded-2xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] text-[#FF9600] flex items-center justify-center shrink-0">
            <Users className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">
              {summaryKPIs.card1Title}
            </div>
            {isLoading ? (
              <>
                <div className="mt-1.5 h-7 w-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" />
                <div className="mt-1.5 h-3.5 w-32 animate-pulse rounded bg-slate-200/80 dark:bg-slate-700/80" />
              </>
            ) : (
              <>
                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                  {summaryKPIs.card1Value}
                </div>
                <div className="text-[11px] text-[#46A302] dark:text-[#58CC02] font-black flex items-center gap-1 mt-0.5">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{summaryKPIs.card1Sub}</span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-800 p-4 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 flex items-center gap-4">
          <div className="h-12 w-12 rounded-2xl bg-[#F3E5FF] dark:bg-purple-950/60 border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8] text-[#A560E8] flex items-center justify-center shrink-0">
            <Target className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">
              {summaryKPIs.card2Title}
            </div>
            {isLoading ? (
              <>
                <div className="mt-1.5 h-7 w-20 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" />
                <div className="mt-1.5 h-3.5 w-36 animate-pulse rounded bg-slate-200/80 dark:bg-slate-700/80" />
              </>
            ) : (
              <>
                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                  {summaryKPIs.card2Value}
                </div>
                <div className="text-[11px] text-[#A560E8] dark:text-purple-400 font-black truncate max-w-[200px] mt-0.5">
                  {summaryKPIs.card2Sub}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-800 p-4 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 flex items-center gap-4">
          <div className="h-12 w-12 rounded-2xl bg-[#D7FFB8] dark:bg-emerald-950/60 border-2 border-[#58CC02] border-b-4 border-b-[#46A302] text-[#46A302] flex items-center justify-center shrink-0">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">
              {summaryKPIs.card3Title}
            </div>
            {isLoading ? (
              <>
                <div className="mt-1.5 h-7 w-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" />
                <div className="mt-1.5 h-3.5 w-32 animate-pulse rounded bg-slate-200/80 dark:bg-slate-700/80" />
              </>
            ) : (
              <>
                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums">
                  {summaryKPIs.card3Value}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                  {summaryKPIs.card3Sub}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Control Bar: Filters & Live Search */}
      <div className="rounded-3xl bg-white dark:bg-slate-800/90 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {activeCategory === 'vocab_roadmap' ? (
            <div className="flex-1">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5 text-[#58CC02]" />
                <span>Lộ Trình Học Tập</span>
              </label>
              <div className="relative">
                <select
                  value={selectedRoadmapId}
                  onChange={(e) => setSelectedRoadmapId(e.target.value)}
                  className="w-full appearance-none rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 bg-slate-50 dark:bg-slate-900 py-3 pl-4 pr-10 text-xs sm:text-sm font-black text-slate-900 dark:text-white focus:border-[#58CC02] focus:outline-hidden cursor-pointer"
                >
                  {ROADMAP_OPTIONS.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      {rm.title} ({rm.totalWords} từ) — {rm.category}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate font-semibold">
                {activeRoadmap.description}
              </p>
            </div>
          ) : (
            <div className="flex-1 flex items-center gap-3 bg-slate-50 dark:bg-slate-900/60 p-3 rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700">
              <div className="h-10 w-10 rounded-xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] text-[#FF9600] flex items-center justify-center shrink-0">
                <Trophy className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  Quy chuẩn VSTEP B1–B2–C1 Bộ GD&ĐT (Thang Điểm 10.0 · Làm tròn 0.5)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-2 mt-0.5">
                  <span className="text-[#FF9600] font-black">C1: 8.5 – 10.0</span>
                  <span>·</span>
                  <span className="text-[#46A302] font-black">B2: 6.0 – 8.0</span>
                  <span>·</span>
                  <span className="text-[#1899D6] font-black">B1: 4.0 – 5.5</span>
                </div>
              </div>
            </div>
          )}

          {/* Timeframe selector */}
          <div className="shrink-0">
            <label className="block text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-[#FF9600]" />
              <span>Mốc Thời Gian</span>
            </label>
            <div className="inline-flex rounded-2xl bg-slate-100 dark:bg-slate-900 p-1.5 border-2 border-[#E5E5E5] dark:border-slate-700 gap-1">
              <button
                type="button"
                onClick={() => setSelectedTimeframe('this_week')}
                className={`px-3 sm:px-4 py-2 text-xs font-black rounded-xl transition-all cursor-pointer ${
                  selectedTimeframe === 'this_week'
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Tuần này
              </button>
              <button
                type="button"
                onClick={() => setSelectedTimeframe('this_month')}
                className={`px-3 sm:px-4 py-2 text-xs font-black rounded-xl transition-all cursor-pointer ${
                  selectedTimeframe === 'this_month'
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Tháng này
              </button>
              <button
                type="button"
                onClick={() => setSelectedTimeframe('all_time')}
                className={`px-3 sm:px-4 py-2 text-xs font-black rounded-xl transition-all cursor-pointer ${
                  selectedTimeframe === 'all_time'
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Toàn thời gian
              </button>
            </div>
          </div>
        </div>

        {/* Live Search Bar */}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm kiếm học viên theo tên, email hoặc bậc VSTEP..."
            className="w-full rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 bg-slate-50 dark:bg-slate-900 py-2.5 pl-10 pr-10 text-xs sm:text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#58CC02] focus:outline-hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
             aria-label="Xóa từ khóa tìm kiếm">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Top 3 Podium (Bục Vinh Danh Top 3) */}
      {!searchQuery && activeCategory === 'exam_score' && podiumCandidates.length === 0 && (
        <div className="rounded-3xl bg-gradient-to-b from-[#FFF5D6]/50 via-white to-white dark:from-amber-950/20 dark:via-slate-900 dark:to-slate-900 border-2 border-[#FFC800]/70 dark:border-amber-800 border-b-4 border-b-[#E5B400]/80 p-6 sm:p-8 text-center shadow-xs">
          <div className="h-14 w-14 rounded-2xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] text-[#FF9600] flex items-center justify-center mx-auto mb-3">
            <Trophy className="h-7 w-7" />
          </div>
          <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Chưa có học viên hoàn thành bài thi thử đầy đủ
          </h2>
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Bục vinh danh Top 3 chỉ ghi nhận học viên hoàn thành bài thi thử đầy đủ 4 kỹ năng với điểm số &gt; 0.
          </p>
        </div>
      )}

      {!searchQuery && top1 && (
        <div className="rounded-3xl bg-gradient-to-b from-[#FFF5D6]/60 via-white to-white dark:from-amber-950/20 dark:via-slate-900 dark:to-slate-900 border-2 border-[#FFC800] dark:border-amber-800 border-b-4 border-b-[#E5B400] p-6 sm:p-8 shadow-xs">
          <div className="text-center mb-8">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-[#FF9600] dark:text-amber-300 font-black text-xs uppercase tracking-wider">
              <Sparkles className="h-3.5 w-3.5 text-[#FF9600]" />
              <span>BỤC VINH DANH TOP 3 XUẤT SẮC NHẤT</span>
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-2">
              {activeCategory === 'exam_score'
                ? 'Anh Tài Đạt Điểm VSTEP Cao Nhất Hệ Thống'
                : `Thủ Lĩnh Lộ Trình: ${activeRoadmap.title}`}
            </h2>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-0.5">
              Áp dụng quy tắc xếp hạng chuẩn thi đấu quốc tế (1, 2, 2, 4)
            </p>
          </div>

          {/* 3 Podiums: Rank 2 (Left) - Rank 1 (Center) - Rank 3 (Right) */}
          <div className="grid grid-cols-3 gap-2 sm:gap-6 items-end max-w-3xl mx-auto pt-6">
            {/* Rank 2 (Silver - Left) */}
            {top2 ? (
              <div className="flex flex-col items-center text-center">
                <div className="relative mb-3 group">
                  <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-full p-1 bg-slate-200 border-2 border-slate-300 border-b-4 border-b-slate-400 shadow-xs">
                    <div className="h-full w-full rounded-full overflow-hidden bg-slate-100">
                      {top2.avatarUrl ? (
                        <img
                          src={top2.avatarUrl}
                          alt={top2.name}
                          width={64}
                          height={64}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center font-black text-slate-600 text-lg">
                          {top2.name.charAt(0)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 flex items-center justify-center h-7 w-7 rounded-xl bg-slate-200 text-slate-800 font-black text-xs border-2 border-slate-400 border-b-3 border-b-slate-500">
                    🥈
                  </div>
                </div>

                <div className="w-full px-1">
                  <div className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate flex items-center justify-center gap-1">
                    <span>{top2.name}</span>
                    {top2.isRealFirestoreUser && (
                      <span className="h-2 w-2 rounded-full bg-[#58CC02]" title="Tài khoản thật từ Firestore" />
                    )}
                  </div>
                  <div className="text-xs sm:text-xs font-bold text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {activeCategory === 'exam_score' ? top2.levelLabel : top2.badge || 'Bứt Phá'}
                  </div>
                </div>

                {/* Score / Progress */}
                <div className="mt-2 w-full max-w-[150px]">
                  {activeCategory === 'exam_score' ? (
                    <div>
                      <div className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 tabular-nums">
                        {top2.vstepBandScore.toFixed(1)}/10
                      </div>
                      <div className="text-xs text-slate-400 font-bold">
                        {top2.bestRawScore > 0
                          ? `(${top2.bestRawScore}/${top2.totalQuestions} câu · ${top2.attemptsCount} lượt thi thử)`
                          : `(${top2.attemptsCount} lượt thi thử)`}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="text-xs font-black text-slate-700 dark:text-slate-300 tabular-nums">
                        {top2.knownCount} <span className="text-xs text-slate-400">/{top2.totalTarget} từ</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-1 border border-slate-300">
                        <div
                          className="h-full bg-[#1CB0F6] rounded-full"
                          style={{ width: `${top2.percentage}%` }}
                        />
                      </div>
                      <div className="text-xs text-slate-500 font-black mt-0.5">
                        {top2.percentage}% thuộc
                      </div>
                    </div>
                  )}
                </div>

                {/* Pedestal Box */}
                <div className="w-full mt-4 rounded-t-3xl bg-gradient-to-t from-slate-200 via-slate-100 to-white dark:from-slate-800 dark:via-slate-800/80 dark:to-slate-700/60 border-2 border-slate-300 dark:border-slate-600 border-b-4 border-b-slate-400 h-28 sm:h-36 flex flex-col items-center justify-center">
                  <span className="text-2xl sm:text-4xl font-black text-slate-500 dark:text-slate-400">
                    2
                  </span>
                  <span className="text-[11px] font-black uppercase text-slate-600 dark:text-slate-300 tracking-wider">
                    Hạng Nhì
                  </span>
                  {top2.streakDays ? (
                    <span className="text-xs text-[#FF9600] font-black flex items-center gap-0.5 mt-1">
                      <Flame className="h-3 w-3 fill-[#FF9600]" />
                      {top2.streakDays}d
                    </span>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center text-center opacity-50">
                <div className="w-full mt-4 rounded-t-3xl bg-slate-100/80 dark:bg-slate-800/40 border-2 border-dashed border-slate-300 dark:border-slate-700 h-28 sm:h-36 flex flex-col items-center justify-center px-2">
                  <span className="text-2xl font-black text-slate-400">2</span>
                  <span className="text-[11px] font-bold text-slate-400 mt-1">Đang chờ học viên</span>
                </div>
              </div>
            )}

            {/* Rank 1 (Gold - Center - Highest) */}
            <div className="flex flex-col items-center text-center -mt-6">
              <Crown className="h-8 w-8 sm:h-10 sm:w-10 text-[#FFC800] fill-[#FFC800] animate-bounce mb-1 drop-shadow-xs" />

              <div className="relative mb-3 group">
                <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-full p-1.5 bg-[#FFC800] border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] shadow-md">
                  <div className="h-full w-full rounded-full overflow-hidden bg-amber-50">
                    {top1.avatarUrl ? (
                      <img
                        src={top1.avatarUrl}
                        alt={top1.name}
                        width={80}
                        height={80}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center font-black text-amber-700 text-xl">
                        {top1.name.charAt(0)}
                      </div>
                    )}
                  </div>
                </div>
                <div className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 flex items-center justify-center h-8 w-8 rounded-xl bg-[#FFC800] text-slate-900 font-black text-xs border-2 border-[#E5B400] border-b-3 border-b-[#C89D00]">
                  🥇
                </div>
              </div>

              <div className="w-full px-1">
                <div className="font-black text-xs sm:text-base text-slate-900 dark:text-white truncate flex items-center justify-center gap-1">
                  <span>{top1.name}</span>
                  {top1.isRealFirestoreUser && (
                    <span className="h-2 w-2 rounded-full bg-[#58CC02]" title="Tài khoản thật từ Firestore" />
                  )}
                </div>
                <div className="text-xs sm:text-xs text-[#FF9600] dark:text-amber-400 font-black truncate mt-0.5">
                  {activeCategory === 'exam_score' ? top1.levelLabel : top1.badge || 'Quán Quân'}
                </div>
              </div>

              {/* Score / Progress */}
              <div className="mt-2 w-full max-w-[160px]">
                {activeCategory === 'exam_score' ? (
                  <div>
                    <div className="text-sm sm:text-base font-black text-[#FF9600] dark:text-amber-400 tabular-nums">
                      {top1.vstepBandScore.toFixed(1)}/10
                    </div>
                    <div className="text-xs text-amber-700 dark:text-amber-300 font-bold">
                      {top1.bestRawScore > 0
                        ? `(${top1.bestRawScore}/${top1.totalQuestions} câu · ${top1.attemptsCount} lượt thi thử)`
                        : `(${top1.attemptsCount} lượt thi thử)`}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-xs sm:text-sm font-black text-[#FF9600] dark:text-amber-400 tabular-nums">
                      {top1.knownCount} <span className="text-xs text-slate-400">/{top1.totalTarget} từ</span>
                    </div>
                    <div className="w-full h-2.5 bg-amber-100 dark:bg-amber-950/60 rounded-full overflow-hidden mt-1 border border-[#FFC800]">
                      <div
                        className="h-full bg-[#FFC800] rounded-full"
                        style={{ width: `${top1.percentage}%` }}
                      />
                    </div>
                    <div className="text-xs text-[#FF9600] dark:text-amber-300 font-black mt-0.5">
                      {top1.percentage}% hoàn thành
                    </div>
                  </div>
                )}
              </div>

              {/* Pedestal Box */}
              <div className="w-full mt-4 rounded-t-3xl bg-gradient-to-t from-[#FFF5D6] via-amber-50 to-white dark:from-amber-950/80 dark:via-amber-900/60 dark:to-amber-800/40 border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] h-36 sm:h-48 flex flex-col items-center justify-center">
                <span className="text-3xl sm:text-5xl font-black text-[#FF9600] dark:text-amber-400">
                  1
                </span>
                <span className="text-[11px] sm:text-xs font-black uppercase text-[#FF9600] dark:text-amber-300 tracking-wider">
                  Quán Quân
                </span>
                {top1.streakDays ? (
                  <span className="text-xs text-[#FF9600] dark:text-orange-400 font-black flex items-center gap-0.5 mt-1">
                    <Flame className="h-3.5 w-3.5 fill-[#FF9600]" />
                    {top1.streakDays} ngày streak
                  </span>
                ) : null}
              </div>
            </div>

            {/* Rank 3 (Bronze - Right) */}
            {top3 ? (
              <div className="flex flex-col items-center text-center">
                <div className="relative mb-3 group">
                  <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-full p-1 bg-[#FF9600] border-2 border-[#FF9600] border-b-4 border-b-[#E58700] shadow-xs">
                    <div className="h-full w-full rounded-full overflow-hidden bg-amber-50">
                      {top3.avatarUrl ? (
                        <img
                          src={top3.avatarUrl}
                          alt={top3.name}
                          width={64}
                          height={64}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center font-black text-amber-800 text-lg">
                          {top3.name.charAt(0)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 flex items-center justify-center h-7 w-7 rounded-xl bg-[#FF9600] text-white font-black text-xs border-2 border-[#E58700] border-b-3 border-b-[#C26E00]">
                    🥉
                  </div>
                </div>

                <div className="w-full px-1">
                  <div className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate flex items-center justify-center gap-1">
                    <span>{top3.name}</span>
                    {top3.isRealFirestoreUser && (
                      <span className="h-2 w-2 rounded-full bg-[#58CC02]" title="Tài khoản thật từ Firestore" />
                    )}
                  </div>
                  <div className="text-xs sm:text-xs font-bold text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {activeCategory === 'exam_score' ? top3.levelLabel : top3.badge || 'Xuất Sắc'}
                  </div>
                </div>

                {/* Score / Progress */}
                <div className="mt-2 w-full max-w-[150px]">
                  {activeCategory === 'exam_score' ? (
                    <div>
                      <div className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 tabular-nums">
                        {top3.vstepBandScore.toFixed(1)}/10
                      </div>
                      <div className="text-xs text-slate-400 font-bold">
                        {top3.bestRawScore > 0
                          ? `(${top3.bestRawScore}/${top3.totalQuestions} câu · ${top3.attemptsCount} lượt thi thử)`
                          : `(${top3.attemptsCount} lượt thi thử)`}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="text-xs font-black text-slate-700 dark:text-slate-300 tabular-nums">
                        {top3.knownCount} <span className="text-xs text-slate-400">/{top3.totalTarget} từ</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-1 border border-slate-300">
                        <div
                          className="h-full bg-[#FF9600] rounded-full"
                          style={{ width: `${top3.percentage}%` }}
                        />
                      </div>
                      <div className="text-xs text-slate-500 font-black mt-0.5">
                        {top3.percentage}% thuộc
                      </div>
                    </div>
                  )}
                </div>

                {/* Pedestal Box */}
                <div className="w-full mt-4 rounded-t-3xl bg-gradient-to-t from-orange-100 via-amber-50 to-white dark:from-stone-900 dark:via-stone-800 dark:to-stone-700/50 border-2 border-[#FF9600] border-b-4 border-b-[#E58700] h-24 sm:h-32 flex flex-col items-center justify-center">
                  <span className="text-2xl sm:text-4xl font-black text-[#FF9600] dark:text-amber-500">
                    3
                  </span>
                  <span className="text-[11px] font-black uppercase text-[#E58700] dark:text-amber-400 tracking-wider">
                    Hạng Ba
                  </span>
                  {top3.streakDays ? (
                    <span className="text-xs text-[#FF9600] font-black flex items-center gap-0.5 mt-1">
                      <Flame className="h-3 w-3 fill-[#FF9600]" />
                      {top3.streakDays}d
                    </span>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center text-center opacity-50">
                <div className="w-full mt-4 rounded-t-3xl bg-slate-100/80 dark:bg-slate-800/40 border-2 border-dashed border-slate-300 dark:border-slate-700 h-24 sm:h-32 flex flex-col items-center justify-center px-2">
                  <span className="text-2xl font-black text-slate-400">3</span>
                  <span className="text-[11px] font-bold text-slate-400 mt-1">Đang chờ học viên</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pinned "My Rank" Bar (Duolingo 3D Green Card) */}
      {currentUserEntry && (
        <div className="rounded-3xl bg-gradient-to-r from-[#D7FFB8]/60 via-lime-50/70 to-white dark:from-emerald-950/40 dark:via-slate-800 dark:to-slate-800 border-2 border-[#58CC02] dark:border-emerald-600 border-b-4 border-b-[#46A302] dark:border-b-emerald-800 p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4">
            <div className="h-13 w-13 rounded-2xl bg-[#58CC02] border-2 border-[#58CC02] border-b-4 border-b-[#46A302] text-white font-black text-base flex items-center justify-center shrink-0">
              {currentUserEntry.rank ? `#${currentUserEntry.rank}` : '—'}
            </div>

            <div className="h-12 w-12 rounded-full overflow-hidden bg-[#D7FFB8] shrink-0 border-2 border-[#58CC02] border-b-3 border-b-[#46A302]">
              {currentUserEntry.avatarUrl ? (
                <img
                  src={currentUserEntry.avatarUrl}
                  alt={currentUserEntry.name}
                  width={48}
                  height={48}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full flex items-center justify-center font-black text-[#46A302]">
                  {currentUserEntry.name.charAt(0)}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                  {currentUserEntry.name}
                </span>
                <span className="px-2.5 py-0.5 rounded-xl bg-[#58CC02] border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-white text-xs font-black uppercase tracking-wider">
                  (Bạn)
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-black text-[#46A302] dark:text-emerald-300 bg-white dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-xl border-2 border-[#58CC02] border-b-3 border-b-[#46A302]">
                  <CloudCheck className="h-3 w-3 text-[#58CC02]" />
                  <span>Cloud Firestore</span>
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs font-bold text-slate-600 dark:text-slate-400 mt-1">
                <span className="flex items-center gap-1 text-[#FF9600] font-black">
                  <Flame className="h-3.5 w-3.5 fill-[#FF9600]" />
                  {currentUserEntry.streakDays} ngày streak
                </span>
                <span>·</span>
                {activeCategory === 'exam_score' ? (
                  <span>
                    Điểm cao nhất:{' '}
                    <strong className="text-slate-900 dark:text-white font-black">
                      {currentUserEntry.attemptsCount > 0
                        ? `${currentUserEntry.vstepBandScore.toFixed(1)}/10`
                        : 'Chưa thi thử'}
                    </strong>{' '}
                    ({currentUserEntry.attemptsCount} lượt thi thử)
                  </span>
                ) : (
                  <span>
                    Đã thuộc{' '}
                    <strong className="text-slate-900 dark:text-white font-black tabular-nums">
                      {currentUserEntry.knownCount}
                    </strong>{' '}
                    / {currentUserEntry.totalTarget} từ
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 sm:min-w-[280px]">
            <div className="flex-1">
              <div className="flex items-center justify-between text-xs font-black mb-1.5">
                <span className="text-slate-600 dark:text-slate-300">
                  {activeCategory === 'exam_score' ? 'Cấp độ VSTEP' : 'Tiến độ lộ trình'}
                </span>
                <span className="text-[#46A302] dark:text-[#58CC02] tabular-nums">
                  {activeCategory === 'exam_score'
                    ? currentUserEntry.levelLabel
                    : `${currentUserEntry.percentage}%`}
                </span>
              </div>
              <div className="w-full h-3.5 rounded-full bg-white dark:bg-slate-700 border-2 border-[#58CC02] overflow-hidden p-0.5">
                <div
                  className="h-full rounded-full bg-[#58CC02] transition-all duration-500"
                  style={{
                    width:
                      activeCategory === 'exam_score'
                        ? `${Math.min(100, Math.round((currentUserEntry.vstepBandScore / 10) * 100))}%`
                        : `${currentUserEntry.percentage}%`,
                  }}
                />
              </div>
            </div>
            <div className="hidden sm:block text-right shrink-0">
              <span className="text-[11px] font-bold text-slate-400 block">Thứ hạng</span>
              <span className="text-lg font-black text-[#46A302] dark:text-[#58CC02] tabular-nums">
                Hạng {currentUserEntry.rank || 1}/{completeLeaderboardPool.length}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Leaderboard Table (Duolingo 3D Card & Rows) */}
      <div className="rounded-3xl bg-white dark:bg-slate-800/90 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b-2 border-[#E5E5E5] dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-[#FF9600]">
              <Medal className="h-4 w-4" />
            </div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Bảng Danh Sách Xếp Hạng ({displayedLearners.length} học viên)
            </h3>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-black">Chế độ hiển thị:</span>
            <div className="inline-flex rounded-2xl bg-slate-100 dark:bg-slate-900 p-1 border-2 border-[#E5E5E5] dark:border-slate-700 gap-1">
              <button
                type="button"
                onClick={() => setViewScope('all')}
                className={`px-3.5 py-1.5 rounded-xl font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                  viewScope === 'all'
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Tất cả (Top 1–N)
              </button>
              <button
                type="button"
                onClick={() => setViewScope('rest')}
                className={`px-3.5 py-1.5 rounded-xl font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 ${
                  viewScope === 'rest'
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Từ Hạng 4 trở đi
              </button>
            </div>
          </div>
        </div>

        {/* Loading Skeleton */}
        {isLoading ? (
          <div className="p-12 space-y-4">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="animate-pulse flex items-center justify-between gap-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-full bg-slate-200 dark:bg-slate-700" />
                  <div className="space-y-1.5">
                    <div className="h-4 w-32 bg-slate-200 dark:bg-slate-700 rounded-md" />
                    <div className="h-3 w-20 bg-slate-100 dark:bg-slate-800 rounded-md" />
                  </div>
                </div>
                <div className="h-4 w-28 bg-slate-200 dark:bg-slate-700 rounded-md" />
              </div>
            ))}
          </div>
        ) : displayedLearners.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Award className="h-12 w-12 text-slate-300 dark:text-slate-600 mx-auto" />
            <h4 className="text-base font-black text-slate-800 dark:text-slate-200">
              {searchQuery
                ? 'Không tìm thấy học viên phù hợp'
                : activeCategory === 'exam_score'
                ? 'Chưa có học viên hoàn thành bài thi thử đầy đủ'
                : 'Chưa có dữ liệu bảng xếp hạng'}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {searchQuery
                ? `Không có học viên nào trùng khớp với từ khóa "${searchQuery}". Vui lòng thử tìm kiếm khác.`
                : activeCategory === 'exam_score'
                ? 'Học viên cần hoàn thành ít nhất 1 bài thi thử đầy đủ 4 kỹ năng có điểm > 0 để được xếp hạng.'
                : 'Chưa có dữ liệu học viên được ghi nhận trong danh mục này.'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="btn-duo-orange inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                <span>Xóa bộ lọc tìm kiếm</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y-2 divide-[#F0F0F0] dark:divide-slate-800">
            {displayedLearners.map((learner) => {
              const rank = learner.rank || 0;
              const isTop1 = rank === 1;
              const isTop2 = rank === 2;
              const isTop3 = rank === 3;
              const isTop10 = rank <= 10;

              return (
                <div
                  key={learner.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:px-6 transition-all gap-3 ${
                    learner.isCurrentUser
                      ? 'bg-[#D7FFB8]/35 dark:bg-emerald-950/30 border-l-4 border-[#58CC02]'
                      : 'hover:bg-slate-50/90 dark:hover:bg-slate-750/50'
                  }`}
                >
                  {/* Left: Rank + Avatar + Name + Badges */}
                  <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <div className="w-9 shrink-0 text-center font-black">
                      {isTop1 ? (
                        <span
                          className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-[#FFF5D6] border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-base"
                          title="Hạng 1 Quán Quân"
                        >
                          🥇
                        </span>
                      ) : isTop2 ? (
                        <span
                          className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-slate-100 border-2 border-slate-300 border-b-3 border-b-slate-400 text-base"
                          title="Hạng 2 Á Quân"
                        >
                          🥈
                        </span>
                      ) : isTop3 ? (
                        <span
                          className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-orange-50 border-2 border-[#FF9600] border-b-3 border-b-[#E58700] text-base"
                          title="Hạng 3"
                        >
                          🥉
                        </span>
                      ) : isTop10 ? (
                        <span className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-[#FF9600] dark:text-amber-300 text-xs font-black">
                          #{rank}
                        </span>
                      ) : (
                        <span className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-slate-100 dark:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] text-xs font-black text-slate-500 dark:text-slate-400 tabular-nums">
                          #{rank}
                        </span>
                      )}
                    </div>

                    <div className="h-11 w-11 rounded-full overflow-hidden shrink-0 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                      {learner.avatarUrl ? (
                        <img
                          src={learner.avatarUrl}
                          alt={learner.name}
                          width={44}
                          height={44}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="font-black text-sm text-slate-600 dark:text-slate-300">
                          {learner.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                          {learner.name}
                        </span>
                        {learner.isCurrentUser && (
                          <span className="text-xs bg-[#58CC02] border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-white font-black px-2 py-0.5 rounded-lg">
                            Bạn
                          </span>
                        )}
                        {learner.isRealFirestoreUser && (
                          <span className="inline-flex items-center gap-0.5 text-xs font-black text-[#46A302] dark:text-emerald-300 bg-[#D7FFB8]/60 dark:bg-emerald-950/50 px-2 py-0.5 rounded-lg border-2 border-[#58CC02] border-b-3 border-b-[#46A302]">
                            <CloudCheck className="h-2.5 w-2.5 text-[#46A302]" />
                            <span>Cloud</span>
                          </span>
                        )}
                        <span
                          className={`text-xs font-black px-2.5 py-0.5 rounded-xl border-2 border-b-3 ${
                            learner.vstepBandScore >= 8.5
                              ? 'bg-[#FFF5D6] text-[#FF9600] border-[#FFC800] border-b-[#E5B400]'
                              : learner.vstepBandScore >= 6.0
                              ? 'bg-[#D7FFB8] text-[#46A302] border-[#58CC02] border-b-[#46A302]'
                              : learner.vstepBandScore >= 4.0
                              ? 'bg-[#DDF4FF] text-[#1899D6] border-[#1CB0F6] border-b-[#1899D6]'
                              : 'bg-slate-100 text-slate-600 border-[#E5E5E5] border-b-[#CECECE] dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {activeCategory === 'exam_score' ? learner.levelLabel : learner.badge}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1">
                        {learner.streakDays ? (
                          <span className="flex items-center gap-1 text-[#FF9600] font-black">
                            <Flame className="h-3.5 w-3.5 fill-[#FF9600]" />
                            {learner.streakDays} ngày streak
                          </span>
                        ) : null}
                        <span>·</span>
                        {activeCategory === 'exam_score' ? (
                          <span>Đã nộp {learner.attemptsCount} bài thi thử</span>
                        ) : (
                          <span>Cập nhật {learner.updatedAt || 'Hôm nay'}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Score or Vocab Progress */}
                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 sm:min-w-[260px] pl-11 sm:pl-0">
                    {activeCategory === 'exam_score' ? (
                      <div className="text-right">
                        <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white tabular-nums">
                          {learner.attemptsCount > 0
                            ? `${learner.vstepBandScore.toFixed(1)}/10`
                            : 'Chưa có điểm'}
                        </div>
                        <div className="flex items-center justify-end gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 mt-1">
                          {learner.bestRawScore > 0 && (
                            <span className="font-mono">
                              ({learner.bestRawScore}/{learner.totalQuestions} câu đúng)
                            </span>
                          )}
                          <span
                            className={`font-black uppercase px-2 py-0.5 rounded-lg text-xs border-2 border-b-3 ${
                              learner.vstepBandScore >= 8.5
                                ? 'bg-[#FFF5D6] text-[#FF9600] border-[#FFC800] border-b-[#E5B400] dark:bg-amber-950/80 dark:text-amber-300'
                                : learner.vstepBandScore >= 6.0
                                ? 'bg-[#D7FFB8] text-[#46A302] border-[#58CC02] border-b-[#46A302] dark:bg-emerald-950/80 dark:text-emerald-300'
                                : learner.vstepBandScore >= 4.0
                                ? 'bg-[#DDF4FF] text-[#1899D6] border-[#1CB0F6] border-b-[#1899D6] dark:bg-sky-950/80 dark:text-sky-300'
                                : 'bg-slate-100 text-slate-600 border-[#E5E5E5] border-b-[#CECECE] dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {learner.levelLabel}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex-1 sm:w-44">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="font-black text-slate-500 dark:text-slate-400 text-[11px]">
                              Tiến độ
                            </span>
                            <span className="font-black text-slate-900 dark:text-white tabular-nums">
                              {learner.knownCount}/{learner.totalTarget} từ
                            </span>
                          </div>
                          <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-700 border border-[#E5E5E5] dark:border-slate-600 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isTop1
                                  ? 'bg-[#FFC800]'
                                  : isTop2
                                  ? 'bg-[#1CB0F6]'
                                  : isTop3
                                  ? 'bg-[#FF9600]'
                                  : learner.percentage >= 70
                                  ? 'bg-[#58CC02]'
                                  : learner.percentage >= 40
                                  ? 'bg-[#1CB0F6]'
                                  : 'bg-[#CE82FF]'
                              }`}
                              style={{ width: `${learner.percentage}%` }}
                            />
                          </div>
                        </div>

                        <div className="text-right min-w-[50px]">
                          <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white tabular-nums">
                            {learner.percentage}%
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Info Box */}
      <div className="rounded-3xl bg-white dark:bg-slate-900/60 p-4 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-[#FF9600] shrink-0" />
          <span>
            Bảng xếp hạng tự động đồng bộ thời gian thực mỗi khi bạn hoàn thành bài thi VSTEP hoặc đánh dấu từ vựng trong hệ thống.
          </span>
        </div>
        <span className="font-black text-[#46A302] dark:text-[#58CC02] shrink-0 flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#58CC02] animate-pulse" />
          Đồng bộ Firestore Trực Tiếp
        </span>
      </div>
    </div>
  );
};
