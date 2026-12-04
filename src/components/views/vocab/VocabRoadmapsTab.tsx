import React, { useState, useMemo } from 'react';
import {
  Pin,
  PinOff,
  Trophy,
  Layers,
  Search,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  X,
  ShieldCheck,
  Lock,
  BookOpen,
  Gauge,
} from 'lucide-react';
import { UserVocabDeck } from '../../../types/vocab';
import {
  VOCAB_PATH_GROUP_META,
  VOCAB_PATH_GROUP_ORDER,
  VocabCatalogPath,
  VocabPathGroup,
  VocabPathLevel,
} from '../../../types/vocabCatalog';
import { NormalizedVocabItem } from '../../../utils/vocabEngine';
import {
  UserVocabPartitionState,
  saveUserVocabState,
} from '../../../services/vocabStorageService';

export interface VocabRoadmapDefinition {
  id: string;
  title: string;
  description: string;
  group: VocabPathGroup;
  level: VocabPathLevel;
  difficulty: number; // 1 to 5
  order: number;
  deckIds: string[];
}

export interface VocabRoadmapsTabProps {
  systemDecks: UserVocabDeck[];
  catalogPaths?: VocabCatalogPath[];
  normalizedByDeckId: Record<string, NormalizedVocabItem[]>;
  vocabState: UserVocabPartitionState;
  onVocabStateChange: (nextState: UserVocabPartitionState) => void;
  onSelectDeck: (deckId: string) => void;
  onOpenSrsForRoadmap: (roadmap: {
    id: string;
    title: string;
    decks: UserVocabDeck[];
    items: NormalizedVocabItem[];
  }) => void;
  currentUserDisplayName?: string | null;
  isUserAuthenticated?: boolean;
  isAdmin?: boolean;
}

const LEVEL_BADGE_STYLES: Record<VocabPathLevel, string> = {
  B1: 'bg-[#D7FFB8] dark:bg-emerald-950/70 text-[#2B6600] dark:text-emerald-300 border-[#58CC02] dark:border-emerald-600',
  B2: 'bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border-sky-400 dark:border-sky-600',
  C1: 'bg-purple-100 dark:bg-purple-950/70 text-purple-800 dark:text-purple-300 border-purple-400 dark:border-purple-600',
};

const DifficultyBar: React.FC<{ difficulty: number }> = ({ difficulty }) => {
  const clamped = Math.max(1, Math.min(5, Math.round(difficulty || 1)));
  return (
    <div
      className="inline-flex items-center gap-1.5"
      title={`Độ khó ${clamped}/5`}
      aria-label={`Độ khó ${clamped} trên 5`}
    >
      <span className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
        Độ khó {clamped}/5
      </span>
      <div className="inline-flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((lvl) => (
          <span
            key={lvl}
            className={`w-2.5 h-2 rounded-xs transition-colors ${
              lvl <= clamped
                ? clamped >= 4
                  ? 'bg-rose-500 dark:bg-rose-400'
                  : clamped === 3
                  ? 'bg-amber-500 dark:bg-amber-400'
                  : 'bg-[#58CC02] dark:bg-emerald-400'
                : 'bg-slate-200 dark:bg-slate-700'
            }`}
          />
        ))}
      </div>
    </div>
  );
};

export const VocabRoadmapsTab: React.FC<VocabRoadmapsTabProps> = ({
  systemDecks,
  catalogPaths,
  normalizedByDeckId,
  vocabState,
  onVocabStateChange,
  onSelectDeck,
  onOpenSrsForRoadmap,
  currentUserDisplayName,
  isUserAuthenticated = false,
  isAdmin = false,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<'all' | VocabPathGroup>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeRoadmapId, setActiveRoadmapId] = useState<string | null>(null);
  const [leaderboardRoadmapId, setLeaderboardRoadmapId] = useState<string | null>(null);

  // Build roadmaps from published Firestore catalog when available; fall back to legacy hardcoded roadmaps
  const roadmaps = useMemo<VocabRoadmapDefinition[]>(() => {
    const examDecks = systemDecks.filter((d) => d.id.startsWith('exam_deck_'));

    if (catalogPaths && catalogPaths.length > 0) {
      const fromCatalog: VocabRoadmapDefinition[] = catalogPaths
        .filter((p) => p.published)
        .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
        .map((p) => ({
          id: p.id,
          title: p.title,
          description: p.description,
          group: p.group,
          level: p.level,
          difficulty: p.difficulty,
          order: p.order,
          deckIds: p.setIds,
        }));

      const hasExamGroup = fromCatalog.some((r) => r.group === 'exam');
      if (!hasExamGroup && examDecks.length > 0) {
        fromCatalog.push({
          id: 'roadmap_exam_vocab',
          title: 'Lộ trình Từ vựng Trích xuất Trực tiếp từ Đề thi',
          description:
            'Tổng hợp từ vựng đính kèm theo từng đề thi thực chiến trên hệ thống để ôn sát đề nhất.',
          group: 'exam',
          level: 'B1',
          difficulty: 3,
          order: 999,
          deckIds: examDecks.map((d) => d.id),
        });
      }

      if (fromCatalog.length > 0) {
        return fromCatalog;
      }
    }

    // Legacy fallback when Firestore catalog is empty, unauthenticated, or unavailable
    const official15Decks = systemDecks.filter(
      (d) =>
        d.categoryType === '15_topics' ||
        d.id.startsWith('deck_official_') ||
        d.id.startsWith('sys_15_')
    );
    const allIds = systemDecks.map((d) => d.id);
    const masterDeckIds = official15Decks.length > 0 ? official15Decks.map((d) => d.id) : allIds;

    const fallbackList: VocabRoadmapDefinition[] = [
      {
        id: 'roadmap_b1_foundation',
        title: 'Từ vựng Nền tảng B1 (Cơ bản → Trung cấp)',
        description:
          '6 chủ đề nhập môn thiết yếu về bản thân, gia đình, đời sống và giao tiếp hằng ngày.',
        group: 'level',
        level: 'B1',
        difficulty: 2,
        order: 0,
        deckIds: official15Decks.slice(0, 6).map((d) => d.id),
      },
      {
        id: 'roadmap_listening_parts',
        title: 'Từ vựng Trọng tâm Phản xạ Nghe hiểu (Listening)',
        description:
          'Tập trung các chủ đề giao tiếp hàng ngày, đi lại, mua sắm, công việc và dịch vụ thường gặp trong bài thi Nghe.',
        group: 'skill',
        level: 'B1',
        difficulty: 3,
        order: 1,
        deckIds: official15Decks.slice(0, 8).map((d) => d.id),
      },
      {
        id: 'roadmap_reading_parts',
        title: 'Từ vựng Đọc hiểu Học thuật & Xã hội (Reading)',
        description:
          'Hệ thống từ vựng về giáo dục, công nghệ, môi trường, sức khỏe và văn hóa xuất hiện tần suất cao trong bài Đọc.',
        group: 'skill',
        level: 'B2',
        difficulty: 4,
        order: 2,
        deckIds: official15Decks.slice(7, 15).map((d) => d.id),
      },
      {
        id: 'roadmap_b1_master',
        title:
          official15Decks.length > 0
            ? `Lộ trình Toàn diện ${official15Decks.length} Chủ đề B1`
            : 'Lộ trình Toàn diện B1',
        description:
          official15Decks.length > 0
            ? `Bao trọn toàn bộ ${official15Decks.length} chủ đề từ vựng cốt lõi cho kỳ thi VSTEP B1-B2-C1.`
            : 'Bao trọn toàn bộ các chủ đề từ vựng cốt lõi cho kỳ thi VSTEP B1-B2-C1.',
        group: 'topic',
        level: 'B1',
        difficulty: 3,
        order: 3,
        deckIds: masterDeckIds,
      },
    ];

    if (examDecks.length > 0) {
      fallbackList.push({
        id: 'roadmap_exam_vocab',
        title: 'Lộ trình Từ vựng Trích xuất Trực tiếp từ Đề thi',
        description:
          'Tổng hợp từ vựng đính kèm theo từng đề thi thực chiến trên hệ thống để ôn sát đề nhất.',
        group: 'exam',
        level: 'B1',
        difficulty: 3,
        order: 4,
        deckIds: examDecks.map((d) => d.id),
      });
    }

    return fallbackList;
  }, [catalogPaths, systemDecks]);

  // Compute real deduplicated stats per roadmap
  const roadmapStatsMap = useMemo(() => {
    const map: Record<
      string,
      {
        decks: UserVocabDeck[];
        dedupedItems: NormalizedVocabItem[];
        totalWords: number;
        knownWords: number;
        percent: number;
      }
    > = {};

    const deckById = new Map<string, UserVocabDeck>(systemDecks.map((d) => [d.id, d]));

    roadmaps.forEach((rm) => {
      const rmDecks = rm.deckIds
        .map((id) => deckById.get(id))
        .filter((d): d is UserVocabDeck => Boolean(d));

      const seenWordKeys = new Set<string>();
      const dedupedItems: NormalizedVocabItem[] = [];
      let knownWords = 0;

      rmDecks.forEach((d) => {
        const items = normalizedByDeckId[d.id] || [];
        items.forEach((it) => {
          if (!seenWordKeys.has(it.wordKey)) {
            seenWordKeys.add(it.wordKey);
            dedupedItems.push(it);
            if (vocabState.knownMap[it.wordKey]?.isKnown) {
              knownWords++;
            }
          }
        });
      });

      const totalWords = dedupedItems.length;
      const percent = totalWords === 0 ? 0 : Math.round((knownWords / totalWords) * 100);

      map[rm.id] = {
        decks: rmDecks,
        dedupedItems,
        totalWords,
        knownWords,
        percent,
      };
    });

    return map;
  }, [roadmaps, systemDecks, normalizedByDeckId, vocabState.knownMap]);

  // Hide empty roadmaps (0 decks or 0 words) from students; admins still see them with a badge
  const visibleRoadmaps = useMemo(
    () =>
      roadmaps.filter((rm) => {
        const st = roadmapStatsMap[rm.id];
        const isEmpty = !st || st.decks.length === 0 || st.totalWords === 0;
        return isAdmin || !isEmpty;
      }),
    [roadmaps, roadmapStatsMap, isAdmin]
  );

  const filteredRoadmaps = useMemo(
    () =>
      visibleRoadmaps.filter((rm) => {
        if (selectedGroup !== 'all' && rm.group !== selectedGroup) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          return (
            rm.title.toLowerCase().includes(q) ||
            rm.description.toLowerCase().includes(q) ||
            rm.level.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [visibleRoadmaps, selectedGroup, searchQuery]
  );

  const pinnedRoadmaps = useMemo(
    () => visibleRoadmaps.filter((rm) => vocabState.pinnedRoadmapIds.includes(rm.id)),
    [visibleRoadmaps, vocabState.pinnedRoadmapIds]
  );

  const groupedSections = useMemo(() => {
    return VOCAB_PATH_GROUP_ORDER.map((group) => ({
      group,
      label: VOCAB_PATH_GROUP_META[group].label,
      items: filteredRoadmaps.filter((rm) => rm.group === group),
    })).filter((sec) => sec.items.length > 0);
  }, [filteredRoadmaps]);

  const handleTogglePin = (roadmapId: string) => {
    const isPinned = vocabState.pinnedRoadmapIds.includes(roadmapId);
    const nextPinned = isPinned
      ? vocabState.pinnedRoadmapIds.filter((id) => id !== roadmapId)
      : [...vocabState.pinnedRoadmapIds, roadmapId];
    const nextState: UserVocabPartitionState = {
      ...vocabState,
      pinnedRoadmapIds: nextPinned,
    };
    saveUserVocabState(nextState);
    onVocabStateChange(nextState);
  };

  const handleToggleLeaderboardOptIn = () => {
    const nextState: UserVocabPartitionState = {
      ...vocabState,
      leaderboardOptIn: !vocabState.leaderboardOptIn,
    };
    saveUserVocabState(nextState);
    onVocabStateChange(nextState);
  };

  // Detail View for Active Roadmap
  const activeRoadmap = roadmaps.find((r) => r.id === activeRoadmapId);
  if (activeRoadmap) {
    const stats = roadmapStatsMap[activeRoadmap.id] || {
      decks: [],
      dedupedItems: [],
      totalWords: 0,
      knownWords: 0,
      percent: 0,
    };
    const isPinned = vocabState.pinnedRoadmapIds.includes(activeRoadmap.id);

    return (
      <div className="space-y-6">
        {/* Roadmap Detail Header */}
        <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <button
                type="button"
                onClick={() => setActiveRoadmapId(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-900 text-xs font-black text-slate-700 dark:text-slate-200 mb-1 cursor-pointer active:border-b-0 active:translate-y-0.5 transition-all"
              >
                <ArrowLeft className="w-4 h-4 text-[#58CC02]" />
                Quay lại danh sách lộ trình
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-xl border-2 text-xs font-black ${
                    LEVEL_BADGE_STYLES[activeRoadmap.level]
                  }`}
                >
                  {activeRoadmap.level}
                </span>
                <span className="px-2.5 py-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-bold">
                  {VOCAB_PATH_GROUP_META[activeRoadmap.group].label}
                </span>
                <DifficultyBar difficulty={activeRoadmap.difficulty} />
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
                {activeRoadmap.title}
              </h2>
              <p className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300">
                {activeRoadmap.description}
              </p>
            </div>

            {/* Action Buttons: Pin, BXH, Học ngắt quãng (SRS) */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleTogglePin(activeRoadmap.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
                  isPinned
                    ? 'bg-[#FFF5D6] dark:bg-amber-950/60 text-[#FF9600] dark:text-amber-300 border-2 border-[#FFC800] border-b-4 border-b-[#E5B400]'
                    : 'btn-duo-white dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 text-slate-700'
                }`}
              >
                {isPinned ? (
                  <>
                    <PinOff className="w-4 h-4 text-[#FF9600]" />
                    Bỏ ghim
                  </>
                ) : (
                  <>
                    <Pin className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                    Ghim lộ trình
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setLeaderboardRoadmapId(activeRoadmap.id)}
                className="btn-duo-white dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-slate-700 text-xs font-black cursor-pointer"
              >
                <Trophy className="w-4 h-4 text-[#FF9600]" />
                BXH
              </button>

              <button
                type="button"
                onClick={() =>
                  onOpenSrsForRoadmap({
                    id: activeRoadmap.id,
                    title: activeRoadmap.title,
                    decks: stats.decks,
                    items: stats.dedupedItems,
                  })
                }
                className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs sm:text-sm font-black cursor-pointer"
              >
                <Layers className="w-4 h-4" />
                Học ngắt quãng (SRS)
              </button>
            </div>
          </div>

          {/* Overall Roadmap Progress Bar */}
          <div className="pt-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold">
              <span className="text-slate-600 dark:text-slate-300">
                Tiến độ lộ trình ({stats.decks.length} bộ):{' '}
                <strong className="text-[#46A302] dark:text-emerald-400 font-black">
                  {stats.knownWords}/{stats.totalWords} từ đã thuộc
                </strong>
              </span>
              <span className="font-black text-[#46A302] dark:text-emerald-400">
                {stats.percent}%
              </span>
            </div>
            <div className="w-full h-3.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border-2 border-[#E5E5E5] dark:border-slate-700 p-0.5">
              <div
                className="h-full rounded-full bg-[#58CC02] transition-all duration-300"
                style={{ width: `${stats.percent}%` }}
              />
            </div>
          </div>
        </div>

        {/* Constituent Decks Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {stats.decks.map((deck, idx) => {
            const deckItems = normalizedByDeckId[deck.id] || [];
            const dTotal = deckItems.length;
            let dKnown = 0;
            deckItems.forEach((it) => {
              if (vocabState.knownMap[it.wordKey]?.isKnown) dKnown++;
            });
            const dPercent = dTotal === 0 ? 0 : Math.round((dKnown / dTotal) * 100);

            return (
              <div
                key={deck.id}
                className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 hover:border-[#58CC02] hover:border-b-[#46A302] rounded-3xl p-5 transition-all flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-900 text-slate-700 dark:text-slate-200 text-xs font-black">
                      Chặng {idx + 1}
                    </span>
                    {dPercent === 100 && dTotal > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-black text-[#46A302] dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        Hoàn thành
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    {deck.title || deck.name}
                  </h3>
                  {deck.description && (
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 line-clamp-2">
                      {deck.description}
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-slate-600 dark:text-slate-300">
                        Đã thuộc:{' '}
                        <strong className="text-slate-900 dark:text-white font-black">
                          {dKnown}/{dTotal}
                        </strong>{' '}
                        từ
                      </span>
                      <span className="font-black text-[#46A302] dark:text-emerald-400">
                        {dPercent}%
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border border-[#E5E5E5] dark:border-slate-700">
                      <div
                        className="h-full bg-[#58CC02] rounded-full transition-all duration-300"
                        style={{ width: `${dPercent}%` }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectDeck(deck.id)}
                    className="btn-duo-green w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-2xl font-black text-xs sm:text-sm cursor-pointer"
                  >
                    <span>Vào học bộ từ</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Leaderboard Modal */}
        {leaderboardRoadmapId && (
          <RoadmapLeaderboardModal
            roadmap={activeRoadmap}
            stats={stats}
            vocabState={vocabState}
            isUserAuthenticated={isUserAuthenticated}
            currentUserDisplayName={currentUserDisplayName}
            onToggleOptIn={handleToggleLeaderboardOptIn}
            onClose={() => setLeaderboardRoadmapId(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Pinned Roadmaps Section (Always kept at top) */}
      {pinnedRoadmaps.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Pin className="w-4 h-4 text-[#FF9600] fill-[#FF9600]" />
            <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
              Lộ trình đã ghim ({pinnedRoadmaps.length})
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pinnedRoadmaps.map((rm) => {
              const st = roadmapStatsMap[rm.id];
              return (
                <div
                  key={rm.id}
                  className="bg-gradient-to-br from-[#D7FFB8]/40 via-white to-[#FFF5D6]/30 dark:from-emerald-950/40 dark:via-slate-900 dark:to-amber-950/20 border-2 border-[#58CC02] border-b-4 border-b-[#46A302] rounded-3xl p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2.5 py-0.5 rounded-xl border-2 text-xs font-black ${
                            LEVEL_BADGE_STYLES[rm.level]
                          }`}
                        >
                          {rm.level}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-xl bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
                          {VOCAB_PATH_GROUP_META[rm.group].label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(rm.id)}
                        className="btn-duo-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black text-slate-600 hover:text-[#EA2B2B] cursor-pointer"
                      >
                        <PinOff className="w-3.5 h-3.5" />
                        Bỏ ghim
                      </button>
                    </div>
                    <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                      {rm.title}
                    </h3>
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 line-clamp-2">
                      {rm.description}
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                      <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                        <span className="inline-flex items-center gap-1">
                          <BookOpen className="w-3.5 h-3.5 text-[#58CC02]" />
                          {st.decks.length} bộ • {st.totalWords} từ
                        </span>
                      </span>
                      <DifficultyBar difficulty={rm.difficulty} />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="text-slate-600 dark:text-slate-300">
                          Đã thuộc{' '}
                          <strong className="text-slate-900 dark:text-white font-black">
                            {st.knownWords}/{st.totalWords}
                          </strong>{' '}
                          từ
                        </span>
                        <span className="font-black text-[#46A302] dark:text-emerald-400">
                          {st.percent}%
                        </span>
                      </div>
                      <div className="w-full h-3 bg-white dark:bg-slate-800 rounded-full overflow-hidden border-2 border-[#58CC02]">
                        <div
                          className="h-full bg-[#58CC02] transition-all duration-300"
                          style={{ width: `${st.percent}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveRoadmapId(rm.id)}
                        className="btn-duo-green flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-2xl text-xs sm:text-sm font-black cursor-pointer"
                      >
                        <span>Mở lộ trình</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSrsForRoadmap({
                            id: rm.id,
                            title: rm.title,
                            decks: st.decks,
                            items: st.dedupedItems,
                          })
                        }
                        className="btn-duo-blue px-3.5 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
                      >
                        Ôn SRS
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Group Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-3xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedGroup('all')}
            className={`px-3.5 py-2 rounded-2xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              selectedGroup === 'all'
                ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-4 border-b-[#46A302]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            Tất cả ({visibleRoadmaps.length})
          </button>

          {VOCAB_PATH_GROUP_ORDER.map((groupKey) => {
            const count = visibleRoadmaps.filter((r) => r.group === groupKey).length;
            return (
              <button
                key={groupKey}
                type="button"
                onClick={() => setSelectedGroup(groupKey)}
                className={`px-3.5 py-2 rounded-2xl text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
                  selectedGroup === groupKey
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-4 border-b-[#46A302]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {VOCAB_PATH_GROUP_META[groupKey].label} ({count})
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm lộ trình học..."
            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm font-bold border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 rounded-2xl bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:border-[#58CC02]"
          />
        </div>
      </div>

      {/* Grouped Roadmaps Sections */}
      {groupedSections.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-3xl p-8 text-center space-y-2">
          <Gauge className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-black text-slate-800 dark:text-slate-100">
            Không tìm thấy lộ trình phù hợp
          </p>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Hãy thử chọn "Tất cả" hoặc xóa từ khóa tìm kiếm.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedSections.map((section) => (
            <section key={section.group} className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{section.label}</span>
                  <span className="px-2 py-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-black">
                    {section.items.length}
                  </span>
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {section.items.map((rm) => {
                  const st = roadmapStatsMap[rm.id];
                  const isPinned = vocabState.pinnedRoadmapIds.includes(rm.id);
                  const isEmptyRoadmap = st.decks.length === 0 || st.totalWords === 0;

                  return (
                    <div
                      key={rm.id}
                      className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 hover:border-[#58CC02] hover:border-b-[#46A302] rounded-3xl p-5 transition-all flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-xl border-2 text-xs font-black ${
                                LEVEL_BADGE_STYLES[rm.level]
                              }`}
                            >
                              {rm.level}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
                              {st.decks.length} bộ • {st.totalWords} từ
                            </span>
                            {isEmptyRoadmap && isAdmin && (
                              <span className="px-2.5 py-0.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-[11px] font-black">
                                Chưa có nội dung
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleTogglePin(rm.id)}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-xl border-2 border-b-3 text-xs font-black transition-all cursor-pointer active:border-b-0 active:translate-y-0.5 shrink-0 ${
                              isPinned
                                ? 'bg-[#FFF5D6] dark:bg-amber-950/60 text-[#FF9600] dark:text-amber-300 border-[#FFC800] border-b-[#E5B400]'
                                : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border-[#E5E5E5] dark:border-slate-700 border-b-[#CECECE] dark:border-b-slate-900 hover:text-slate-800 dark:hover:text-white'
                            }`}
                          >
                            <Pin className="w-3.5 h-3.5" />
                            {isPinned ? 'Đã ghim' : 'Ghim'}
                          </button>
                        </div>

                        <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                          {rm.title}
                        </h3>
                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {rm.description}
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <DifficultyBar difficulty={rm.difficulty} />
                          <span className="text-xs font-black text-[#46A302] dark:text-emerald-400">
                            {st.knownWords}/{st.totalWords} từ ({st.percent}%)
                          </span>
                        </div>

                        <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border border-[#E5E5E5] dark:border-slate-700">
                          <div
                            className="h-full bg-[#58CC02] rounded-full transition-all duration-300"
                            style={{ width: `${st.percent}%` }}
                          />
                        </div>

                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setActiveRoadmapId(rm.id)}
                            className="btn-duo-green flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-2xl text-xs sm:text-sm font-black cursor-pointer"
                          >
                            <span>Xem chi tiết {st.decks.length} bộ</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setLeaderboardRoadmapId(rm.id)}
                            className="btn-duo-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 px-3.5 py-2.5 rounded-2xl text-slate-700 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                            title="Bảng xếp hạng lộ trình"
                          >
                            <Trophy className="w-4 h-4 text-[#FF9600]" />
                            BXH
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Leaderboard Modal from List View */}
      {leaderboardRoadmapId && roadmaps.find((r) => r.id === leaderboardRoadmapId) && (
        <RoadmapLeaderboardModal
          roadmap={roadmaps.find((r) => r.id === leaderboardRoadmapId)!}
          stats={roadmapStatsMap[leaderboardRoadmapId]}
          vocabState={vocabState}
          isUserAuthenticated={isUserAuthenticated}
          currentUserDisplayName={currentUserDisplayName}
          onToggleOptIn={handleToggleLeaderboardOptIn}
          onClose={() => setLeaderboardRoadmapId(null)}
        />
      )}
    </div>
  );
};

interface RoadmapLeaderboardModalProps {
  roadmap: VocabRoadmapDefinition;
  stats: {
    totalWords: number;
    knownWords: number;
    percent: number;
  };
  vocabState: UserVocabPartitionState;
  isUserAuthenticated: boolean;
  currentUserDisplayName?: string | null;
  onToggleOptIn: () => void;
  onClose: () => void;
}

const RoadmapLeaderboardModal: React.FC<RoadmapLeaderboardModalProps> = ({
  roadmap,
  stats,
  vocabState,
  isUserAuthenticated,
  currentUserDisplayName,
  onToggleOptIn,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b-2 border-[#E5E5E5] dark:border-slate-700 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#FFF5D6] dark:bg-amber-950/60 border-2 border-[#FFC800] border-b-3 border-b-[#E5B400] text-[#FF9600] flex items-center justify-center">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Bảng Xếp Hạng Lộ Trình (BXH)
              </h3>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400 line-clamp-1">
                {roadmap.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Đóng cửa sổ"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!isUserAuthenticated || vocabState.userId === 'guest' ? (
          <div className="p-5 rounded-2xl bg-[#FFF5D6]/80 dark:bg-amber-950/40 border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] text-center space-y-2">
            <Lock className="w-8 h-8 text-[#FF9600] mx-auto" />
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              Cần đăng nhập và đồng bộ để xem xếp hạng
            </h4>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Tiến độ hiện tại của bạn đang lưu cục bộ trên trình duyệt ({stats.knownWords}/
              {stats.totalWords} từ đã thuộc • {vocabState.pointsBalance} điểm). Hãy đăng nhập tài
              khoản học viên để đồng bộ xếp hạng thật.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Opt-in Privacy Control */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-900 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#58CC02] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-black text-slate-900 dark:text-white">
                    Hiển thị tiến độ của tôi trên BXH công khai
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Mặc định tắt để bảo vệ quyền riêng tư của học viên.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={vocabState.leaderboardOptIn}
                onClick={onToggleOptIn}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  vocabState.leaderboardOptIn ? 'bg-[#58CC02]' : 'bg-slate-300 dark:bg-slate-600'
                }`}
                aria-label="Bật hoặc tắt hiển thị trên Bảng xếp hạng"
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                    vocabState.leaderboardOptIn ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Verified Current Learner Card */}
            <div className="p-4 rounded-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] bg-[#D7FFB8]/40 dark:bg-emerald-950/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-[#58CC02] border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-white font-black text-xs flex items-center justify-center">
                  #1
                </span>
                <div>
                  <div className="text-sm font-black text-slate-900 dark:text-white">
                    {currentUserDisplayName || 'Học viên (Bạn)'}
                  </div>
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    Đã thuộc {stats.knownWords}/{stats.totalWords} từ ({stats.percent}%)
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-black text-[#46A302] dark:text-emerald-400">
                  {vocabState.pointsBalance} điểm
                </div>
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Dữ liệu xác thực
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2 border-t-2 border-[#E5E5E5] dark:border-slate-700">
          <button
            type="button"
            onClick={onClose}
            className="btn-duo-green px-5 py-2 rounded-2xl text-xs font-black cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
