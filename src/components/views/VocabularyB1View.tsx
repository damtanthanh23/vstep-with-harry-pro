import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Map as MapIcon,
  FolderHeart,
  BookOpenCheck,
  Sparkles,
  FileSpreadsheet,
  Layers,
  Trophy,
  Users,
  GraduationCap,
  Database,
  CloudCheck,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import { TestMetadata } from '../../types/exam';
import { ExtendedVocabItem, UserVocabDeck, UserVocabFolder } from '../../types/vocab';
import { generateDefault15TopicDecks } from '../../data/b1Official15TopicsData';
import { B1_VOCAB_LIST } from '../../data/b1VocabData';
import {
  NormalizedVocabItem,
  adaptVocabDeck,
  adaptVocabItem,
  normalizeEnglishText,
} from '../../utils/vocabEngine';
import {
  UserVocabPartitionState,
  VocabSavedSession,
  loadUserVocabState,
  runLegacyVocabMigrationIfNeeded,
} from '../../services/vocabStorageService';
import {
  backupAllB1VocabToFirestore,
  getB1VocabCloudStatus,
  savePersonalDecksToCloud,
  deletePersonalDeckFromCloud,
  savePersonalFoldersToCloud,
  fetchPersonalFoldersFromCloud,
  fetchPersonalDecksFromCloud,
  fetchCommunityDecksFromCloud,
  syncUserVocabStateToCloud,
  fetchUserVocabStateFromCloud,
  B1VocabCloudSummary,
} from '../../services/vocabCloudService';
import { auth } from '../../firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { useAuth } from '../../context/AuthContext';
import type { RunnerMode } from './vocab/VocabGameRunner';
import type { DuplicateResolutionStrategy } from './vocab/VocabQuickImportModal';
import {
  catalogSetToUserVocabDeck,
  loadPublishedVocabCatalog,
} from '../../services/vocabCatalogService';
import type { VocabCatalogPayload } from '../../types/vocabCatalog';
import { LazySectionSkeleton, LazyModalSkeleton } from '../LazyLoadFallback';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import {
  VocabGameSettings,
  loadVocabGameSettings,
  saveVocabGameSettings,
  resetVocabGameSettings,
} from '../../utils/vocabGameSettings';
import { VocabAssignedTasksCard } from './vocab/VocabAssignedTasksCard';

const VocabRoadmapsTab = lazyWithRetry(() =>
  import('./vocab/VocabRoadmapsTab').then((m) => ({ default: m.VocabRoadmapsTab }))
);
const VocabAdminCatalogTab = lazyWithRetry(() =>
  import('./vocab/VocabAdminCatalogTab').then((m) => ({ default: m.VocabAdminCatalogTab }))
);
const VocabMyDecksTab = lazyWithRetry(() =>
  import('./vocab/VocabMyDecksTab').then((m) => ({ default: m.VocabMyDecksTab }))
);
const VocabStudyHubTab = lazyWithRetry(() =>
  import('./vocab/VocabStudyHubTab').then((m) => ({ default: m.VocabStudyHubTab }))
);
const VocabCommunityTab = lazyWithRetry(() =>
  import('./vocab/VocabCommunityTab').then((m) => ({ default: m.VocabCommunityTab }))
);
const VocabDeckDetailView = lazyWithRetry(() =>
  import('./vocab/VocabDeckDetailView').then((m) => ({ default: m.VocabDeckDetailView }))
);
const VocabGameRunner = lazyWithRetry(() =>
  import('./vocab/VocabGameRunner').then((m) => ({ default: m.VocabGameRunner }))
);
const VocabSrsModal = lazyWithRetry(() =>
  import('./vocab/VocabSrsModal').then((m) => ({ default: m.VocabSrsModal }))
);
const VocabAiModal = lazyWithRetry(() =>
  import('./vocab/VocabAiModal').then((m) => ({ default: m.VocabAiModal }))
);
const VocabQuickImportModal = lazyWithRetry(() =>
  import('./vocab/VocabQuickImportModal').then((m) => ({ default: m.VocabQuickImportModal }))
);
const VocabGameSettingsModal = lazyWithRetry(() =>
  import('./vocab/VocabGameSettingsModal').then((m) => ({ default: m.VocabGameSettingsModal }))
);

export interface VocabularyB1ViewProps {
  selectedTestFilterId?: string | null;
  onClearTestFilter?: () => void;
  initialSelectedDeckId?: string | null;
  onClearInitialDeckId?: () => void;
  tests?: TestMetadata[];
  activeWorkspace?: 'study_hub' | 'roadmaps' | 'my_decks' | 'community';
  onWorkspaceChange?: (workspace: 'study_hub' | 'roadmaps' | 'my_decks' | 'community') => void;
}

interface ActiveGameSessionConfig {
  sessionId: string;
  parentSessionId?: string;
  sessionKind: 'regular' | 'srs';
  isEarlySrsPractice?: boolean;
  scopeType: 'deck' | 'roadmap' | 'personal-decks';
  scopeId: string;
  scopeTitle: string;
  mode: RunnerMode;
  subMode?: string;
  sessionItems: NormalizedVocabItem[];
  distractorPool: NormalizedVocabItem[];
}

interface ActiveSrsModalScope {
  scopeType: 'roadmap' | 'personal-decks' | 'deck';
  scopeId: string;
  scopeTitle: string;
  availableDecks: { id: string; title: string }[];
  scopeItems: NormalizedVocabItem[];
}

export const VocabularyB1View: React.FC<VocabularyB1ViewProps> = ({
  selectedTestFilterId,
  onClearTestFilter,
  initialSelectedDeckId,
  onClearInitialDeckId,
  tests = [],
  activeWorkspace: propWorkspace,
  onWorkspaceChange,
}) => {
  const { isAdmin, canManageExams } = useAuth();
  // Current authenticated user tracking for strict partition isolation
  const [currentUserId, setCurrentUserId] = useState<string>('guest');
  const [currentUserDisplayName, setCurrentUserDisplayName] = useState<string | null>(null);
  const [isUserAuthenticated, setIsUserAuthenticated] = useState<boolean>(false);
  const [isSyncingCloudVocab, setIsSyncingCloudVocab] = useState<boolean>(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        setCurrentUserId(user.uid);
        setCurrentUserDisplayName(user.displayName || user.email || 'Học viên');
        setIsUserAuthenticated(true);
      } else {
        setCurrentUserId('guest');
        setCurrentUserDisplayName(null);
        setIsUserAuthenticated(false);
      }
    });
    return () => unsub();
  }, []);

  // Load partitioned vocab state per learner
  const [vocabState, setVocabState] = useState<UserVocabPartitionState>(() =>
    loadUserVocabState('guest')
  );
  const [gameSettings, setGameSettings] = useState<VocabGameSettings>(() =>
    loadVocabGameSettings('guest')
  );
  const [isGameSettingsOpen, setIsGameSettingsOpen] = useState<boolean>(false);

  useEffect(() => {
    setVocabState(loadUserVocabState(currentUserId));
    setGameSettings(loadVocabGameSettings(currentUserId));
  }, [currentUserId]);

  const handleUpdateGameSettings = (nextSettings: VocabGameSettings) => {
    const saved = saveVocabGameSettings(currentUserId, nextSettings);
    setGameSettings(saved);
  };

  const handleResetGameSettings = () => {
    const reset = resetVocabGameSettings(currentUserId);
    setGameSettings(reset);
  };

  // Personal Decks & Folders storage per user
  const personalDecksStorageKey = `langcert_personal_decks_v3_${currentUserId}`;
  const personalFoldersStorageKey = `langcert_personal_folders_v3_${currentUserId}`;

  const [personalDecks, setPersonalDecks] = useState<UserVocabDeck[]>([]);
  const [folders, setFolders] = useState<UserVocabFolder[]>([]);
  const [cloudCommunityDecks, setCloudCommunityDecks] = useState<UserVocabDeck[]>([]);

  useEffect(() => {
    try {
      const rawDecks = localStorage.getItem(personalDecksStorageKey);
      if (rawDecks) {
        setPersonalDecks(JSON.parse(rawDecks));
      } else {
        // Default starter personal deck
        const starter: UserVocabDeck = {
          id: `personal_starter_${currentUserId}`,
          name: 'Sổ tay từ vựng cá nhân của tôi',
          title: 'Sổ tay từ vựng cá nhân của tôi',
          description: 'Bộ từ cá nhân dùng để lưu từ mới, nhập CSV hoặc tạo từ bằng AI',
          icon: '📚',
          isCustom: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          itemCount: 8,
          items: B1_VOCAB_LIST.slice(0, 8).map((it, idx) => ({
            ...it,
            id: `starter_${idx}_${it.id}`,
            cefr: 'B1',
          })),
        };
        setPersonalDecks([starter]);
        localStorage.setItem(personalDecksStorageKey, JSON.stringify([starter]));
      }
    } catch {
      setPersonalDecks([]);
    }

    try {
      const rawFolders = localStorage.getItem(personalFoldersStorageKey);
      if (rawFolders) {
        setFolders(JSON.parse(rawFolders));
      } else {
        const defaultFolders: UserVocabFolder[] = [
          {
            id: 'folder_vstep_focus',
            name: 'Ôn trọng tâm VSTEP',
            deckIds: [],
            createdAt: Date.now(),
          },
        ];
        setFolders(defaultFolders);
        localStorage.setItem(personalFoldersStorageKey, JSON.stringify(defaultFolders));
      }
    } catch {
      setFolders([]);
    }
  }, [currentUserId, personalDecksStorageKey, personalFoldersStorageKey]);

  // Cloud Firestore Backup Status & Actions
  const [cloudStatus, setCloudStatus] = useState<B1VocabCloudSummary | null>(null);
  const [isLoadingCloudStatus, setIsLoadingCloudStatus] = useState<boolean>(true);
  const [isBackingUpCloud, setIsBackingUpCloud] = useState<boolean>(false);
  const [cloudBackupSuccessMessage, setCloudBackupSuccessMessage] = useState<string | null>(null);

  // Admin-managed Firestore Vocab Catalog (version-cached in localStorage)
  const [publishedCatalog, setPublishedCatalog] = useState<VocabCatalogPayload | null>(null);
  const [catalogRefreshNonce, setCatalogRefreshNonce] = useState<number>(0);

  useEffect(() => {
    let active = true;
    if (!isUserAuthenticated) {
      setPublishedCatalog(null);
      return;
    }
    loadPublishedVocabCatalog({ forceRefresh: catalogRefreshNonce > 0 })
      .then((payload) => {
        if (active) setPublishedCatalog(payload);
      })
      .catch(() => {
        if (active) setPublishedCatalog(null);
      });
    return () => {
      active = false;
    };
  }, [isUserAuthenticated, currentUserId, catalogRefreshNonce]);

  // Auto-load status & auto-backup to Firestore on mount if never backed up
  useEffect(() => {
    let isMounted = true;
    setIsLoadingCloudStatus(true);
    getB1VocabCloudStatus()
      .then((status) => {
        if (!isMounted) return;
        setCloudStatus(status);
        if (!status) {
          // Automatically perform first-time backup to Firestore
          backupAllB1VocabToFirestore(currentUserId).then((res) => {
            if (!isMounted) return;
            if (res.success) {
              getB1VocabCloudStatus().then((s) => isMounted && setCloudStatus(s));
            }
          });
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingCloudStatus(false);
      });

    fetchCommunityDecksFromCloud().then((commDecks) => {
      if (isMounted) setCloudCommunityDecks(commDecks);
    });

    // Load cloud personal decks, personal folders & cloud vocab state if signed in
    if (isUserAuthenticated && currentUserId !== 'guest') {
      setIsSyncingCloudVocab(true);
      const decksPromise = fetchPersonalDecksFromCloud(currentUserId).then((cloudDecks) => {
        if (!isMounted) return;
        if (cloudDecks.length > 0) {
          setPersonalDecks((prev) => {
            const mergedMap = new Map<string, UserVocabDeck>();
            prev.forEach((d) => mergedMap.set(d.id, d));
            cloudDecks.forEach((cd) => {
              const existing = mergedMap.get(cd.id);
              if (!existing || (cd.updatedAt || 0) >= (existing.updatedAt || 0)) {
                mergedMap.set(cd.id, cd);
              }
            });
            const merged = Array.from(mergedMap.values());
            try {
              localStorage.setItem(personalDecksStorageKey, JSON.stringify(merged));
            } catch {
              // Ignore
            }
            // Push any local-only decks up to cloud so everything is unified
            const cloudIds = new Set(cloudDecks.map((c) => c.id));
            const localOnlyDecks = merged.filter((d) => !cloudIds.has(d.id));
            if (localOnlyDecks.length > 0) {
              savePersonalDecksToCloud(currentUserId, localOnlyDecks).catch(() => {});
            }
            return merged;
          });
        } else {
          // First time on cloud -> push local personal decks up to Firestore
          try {
            const rawLocal = localStorage.getItem(personalDecksStorageKey);
            if (rawLocal) {
              const parsedLocal: UserVocabDeck[] = JSON.parse(rawLocal);
              if (Array.isArray(parsedLocal) && parsedLocal.length > 0) {
                savePersonalDecksToCloud(currentUserId, parsedLocal).catch(() => {});
              }
            }
          } catch {
            // Ignore
          }
        }
      });

      fetchPersonalFoldersFromCloud(currentUserId).then((cloudFolders) => {
        if (!isMounted) return;
        if (cloudFolders && cloudFolders.length > 0) {
          setFolders((prev) => {
            const folderMap = new Map<string, UserVocabFolder>();
            prev.forEach((f) => folderMap.set(f.id, f));
            cloudFolders.forEach((cf) => folderMap.set(cf.id, cf));
            const merged = Array.from(folderMap.values());
            try {
              localStorage.setItem(personalFoldersStorageKey, JSON.stringify(merged));
            } catch {
              // Ignore
            }
            if (merged.length > cloudFolders.length) {
              savePersonalFoldersToCloud(currentUserId, merged).catch(() => {});
            }
            return merged;
          });
        } else {
          try {
            const rawFolders = localStorage.getItem(personalFoldersStorageKey);
            if (rawFolders) {
              const parsedFolders: UserVocabFolder[] = JSON.parse(rawFolders);
              if (Array.isArray(parsedFolders) && parsedFolders.length > 0) {
                savePersonalFoldersToCloud(currentUserId, parsedFolders).catch(() => {});
              }
            }
          } catch {
            // Ignore
          }
        }
      });

      const statePromise = fetchUserVocabStateFromCloud(currentUserId).then((mergedCloudState) => {
        if (!isMounted || !mergedCloudState) return;
        setVocabState(mergedCloudState);
      });

      Promise.allSettled([decksPromise, statePromise]).finally(() => {
        if (isMounted) setIsSyncingCloudVocab(false);
      });
    } else {
      setIsSyncingCloudVocab(false);
    }

    return () => {
      isMounted = false;
    };
  }, [currentUserId, isUserAuthenticated, personalDecksStorageKey, personalFoldersStorageKey]);

  const handleManualBackup = async () => {
    setIsBackingUpCloud(true);
    setCloudBackupSuccessMessage(null);
    try {
      const res = await backupAllB1VocabToFirestore(currentUserId, currentUserDisplayName || undefined);
      if (res.success) {
        if (isUserAuthenticated && currentUserId !== 'guest') {
          await savePersonalDecksToCloud(currentUserId, personalDecks);
          await savePersonalFoldersToCloud(currentUserId, folders);
          await syncUserVocabStateToCloud(currentUserId, vocabState, allDecks);
        }
        const updatedStatus = await getB1VocabCloudStatus();
        setCloudStatus(updatedStatus);
        setCloudBackupSuccessMessage(
          `Đã sao lưu thành công ${res.totalTopics} chủ đề chính thức & ${res.totalWords} từ vựng lên database Firestore!`
        );
        setTimeout(() => setCloudBackupSuccessMessage(null), 6000);
      } else {
        setCloudBackupSuccessMessage(`Lỗi sao lưu: ${res.error || 'Vui lòng thử lại'}`);
      }
    } finally {
      setIsBackingUpCloud(false);
    }
  };

  const savePersonalDecks = (nextDecks: UserVocabDeck[]) => {
    setPersonalDecks(nextDecks);
    try {
      localStorage.setItem(personalDecksStorageKey, JSON.stringify(nextDecks));
    } catch (e) {
      console.warn('Failed to save personal decks:', e);
    }
    // Real-time Cloud Firestore sync (including publishing public decks to Community)
    if (isUserAuthenticated && currentUserId !== 'guest') {
      savePersonalDecksToCloud(currentUserId, nextDecks, currentUserDisplayName || undefined).then(
        () => {
          if (nextDecks.some((d) => d.visibility === 'public')) {
            fetchCommunityDecksFromCloud().then(setCloudCommunityDecks).catch(() => {});
          }
        }
      );
    }
  };

  const handleVocabStateChange = (nextState: UserVocabPartitionState) => {
    setVocabState(nextState);
    // Real-time Cloud Firestore sync
    if (isUserAuthenticated && currentUserId !== 'guest') {
      syncUserVocabStateToCloud(currentUserId, nextState, allDecks);
    }
  };

  const saveFolders = (nextFolders: UserVocabFolder[]) => {
    setFolders(nextFolders);
    try {
      localStorage.setItem(personalFoldersStorageKey, JSON.stringify(nextFolders));
    } catch (e) {
      console.warn('Failed to save folders:', e);
    }
    // Real-time Cloud Firestore sync for personal vocabulary folders
    if (isUserAuthenticated && currentUserId !== 'guest') {
      savePersonalFoldersToCloud(currentUserId, nextFolders);
    }
  };

  // Build System Decks (Firestore Catalog Sets overlaid on 15 Official B1 Topic Decks + Exam Vocabulary Decks)
  const systemDecks = useMemo<UserVocabDeck[]>(() => {
    const deckMap = new Map<string, UserVocabDeck>();

    // Seed legacy 15 official decks as fallback (exact IDs: deck_official_topic_01 .. 15)
    generateDefault15TopicDecks().forEach((deck) => {
      deckMap.set(deck.id, deck);
    });

    // Overlay published admin-managed Firestore sets (preserves exact IDs & adds new sets)
    if (publishedCatalog && publishedCatalog.sets.length > 0) {
      publishedCatalog.sets.forEach((setItem) => {
        if (setItem.published) {
          deckMap.set(setItem.id, catalogSetToUserVocabDeck(setItem));
        }
      });
    }

    tests.forEach((test) => {
      if (Array.isArray(test.vocabulary) && test.vocabulary.length > 0) {
        const examDeckId = `exam_deck_${test.id}`;
        if (!deckMap.has(examDeckId)) {
          deckMap.set(examDeckId, {
            id: examDeckId,
            name: `Từ vựng Đề thi: ${test.title}`,
            title: `Từ vựng Đề thi: ${test.title}`,
            description: `Bộ từ vựng trích xuất từ đề thi ${test.title} (${(test as any).level || 'B1'})`,
            icon: '📝',
            isCustom: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            itemCount: test.vocabulary.length,
            items: test.vocabulary.map((v: any, idx: number) => ({
              id: v.id || `ex_${test.id}_${idx}`,
              word: v.word,
              phonetic: v.phonetic || '',
              partOfSpeech: (['n', 'v', 'adj', 'adv', 'phr'].includes(v.partOfSpeech)
                ? v.partOfSpeech
                : 'n') as any,
              meaningVi: v.meaningVi,
              exampleEn: v.exampleEn || '',
              exampleVi: v.exampleVi || '',
              topic: test.title,
              cefr: 'B1',
            })),
          });
        }
      }
    });

    return Array.from(deckMap.values());
  }, [tests, publishedCatalog]);

  // Normalize all decks (system + personal) via Section 2 adapter
  const { allDecks, adaptedSystemDecks, normalizedByDeckId, allNormalizedItems } = useMemo(() => {
    const combinedDecks: UserVocabDeck[] = [];
    const normSystemDecks: UserVocabDeck[] = [];
    const byDeck: Record<string, NormalizedVocabItem[]> = {};
    const flatItems: NormalizedVocabItem[] = [];

    systemDecks.forEach((rawDeck) => {
      const adapted = adaptVocabDeck(rawDeck);
      normSystemDecks.push(adapted.deck);
      combinedDecks.push(adapted.deck);
      byDeck[rawDeck.id] = adapted.normalizedItems;
      flatItems.push(...adapted.normalizedItems);
    });

    personalDecks.forEach((rawDeck) => {
      const adapted = adaptVocabDeck(rawDeck);
      combinedDecks.push(adapted.deck);
      byDeck[rawDeck.id] = adapted.normalizedItems;
      flatItems.push(...adapted.normalizedItems);
    });

    return {
      allDecks: combinedDecks,
      adaptedSystemDecks: normSystemDecks,
      normalizedByDeckId: byDeck,
      allNormalizedItems: flatItems,
    };
  }, [systemDecks, personalDecks]);

  // Run one-time legacy migration if needed
  useEffect(() => {
    if (allNormalizedItems.length > 0 && !vocabState.migratedLegacyKnown) {
      const migrated = runLegacyVocabMigrationIfNeeded(vocabState, allNormalizedItems);
      if (migrated.changed) {
        setVocabState(migrated.state);
      }
    }
  }, [allNormalizedItems, vocabState]);

  // Navigation Workspace State ('roadmaps' | 'my_decks' | 'study_hub' | 'community')
  const [internalWorkspace, setInternalWorkspace] = useState<
    'roadmaps' | 'my_decks' | 'study_hub' | 'community'
  >(propWorkspace || 'roadmaps');
  const [isAdminCatalogView, setIsAdminCatalogView] = useState<boolean>(false);
  const currentWorkspace = propWorkspace || internalWorkspace;

  useEffect(() => {
    setIsAdminCatalogView(false);
  }, [propWorkspace]);

  const handleSelectWorkspace = (ws: 'roadmaps' | 'my_decks' | 'study_hub' | 'community') => {
    setIsAdminCatalogView(false);
    setInternalWorkspace(ws);
    if (onWorkspaceChange) onWorkspaceChange(ws);
    setSelectedDeckId(null);
    if (onClearInitialDeckId) onClearInitialDeckId();
  };

  // Active Deck Detail View State
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);

  const deckTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    allDecks.forEach((d) => {
      map[d.id] = d.title || d.name || d.id;
    });
    return map;
  }, [allDecks]);

  // If user clicked a specific test's vocabulary button from TestSelectionView, open that exam deck
  useEffect(() => {
    if (selectedTestFilterId) {
      const targetExamDeckId = `exam_deck_${selectedTestFilterId}`;
      if (normalizedByDeckId[targetExamDeckId]) {
        setSelectedDeckId(targetExamDeckId);
      }
    }
  }, [selectedTestFilterId, normalizedByDeckId]);

  // Deep-link to a specific vocab deck (e.g. from "Bài từ vựng được giao" on DashboardHomeView)
  useEffect(() => {
    if (initialSelectedDeckId && normalizedByDeckId[initialSelectedDeckId]) {
      setIsAdminCatalogView(false);
      setSelectedDeckId(initialSelectedDeckId);
      if (onClearInitialDeckId) onClearInitialDeckId();
    }
  }, [initialSelectedDeckId, normalizedByDeckId, onClearInitialDeckId]);

  // Active Game Session Runner State
  const [activeGameConfig, setActiveGameSessionConfig] =
    useState<ActiveGameSessionConfig | null>(null);

  // Active SRS Modal State
  const [activeSrsModal, setActiveSrsModal] = useState<ActiveSrsModalScope | null>(null);

  // Modals for AI Vocab & CSV/JSON Quick Import
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);
  const [aiTargetDeckId, setAiTargetDeckId] = useState<string | undefined>(undefined);
  const [isQuickImportOpen, setIsQuickImportOpen] = useState<boolean>(false);
  const [importTargetDeckId, setImportTargetDeckId] = useState<string | undefined>(undefined);

  // Personal Deck & Folder CRUD Handlers
  const handleCreatePersonalDeck = (data: {
    title: string;
    description: string;
    folderId?: string;
    visibility?: 'private' | 'public';
  }) => {
    const newDeck: UserVocabDeck = {
      id: `deck_custom_${Date.now()}`,
      name: data.title,
      title: data.title,
      description: data.description,
      icon: '📚',
      folderId: data.folderId,
      isCustom: true,
      visibility: data.visibility || 'private',
      authorId: currentUserId,
      authorName: currentUserDisplayName || 'Học viên VSTEP',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      itemCount: 0,
      items: [],
    };
    const next = [newDeck, ...personalDecks];
    savePersonalDecks(next);
    return newDeck.id;
  };

  const handleUpdatePersonalDeckMeta = (
    deckId: string,
    data: {
      title: string;
      description: string;
      folderId?: string;
      visibility?: 'private' | 'public';
    }
  ) => {
    const next = personalDecks.map((d) =>
      d.id === deckId
        ? {
            ...d,
            name: data.title,
            title: data.title,
            description: data.description,
            folderId: data.folderId,
            visibility: data.visibility || d.visibility || 'private',
            authorId: d.authorId || currentUserId,
            authorName: d.authorName || currentUserDisplayName || 'Học viên VSTEP',
            updatedAt: Date.now(),
          }
        : d
    );
    savePersonalDecks(next);
  };

  const handleDeletePersonalDeck = (deckId: string) => {
    const next = personalDecks.filter((d) => d.id !== deckId);
    savePersonalDecks(next);
    if (isUserAuthenticated && currentUserId !== 'guest') {
      deletePersonalDeckFromCloud(currentUserId, deckId).catch(() => {});
    }
    if (selectedDeckId === deckId) setSelectedDeckId(null);
  };

  const handleCreateFolder = (name: string) => {
    const newFolder: UserVocabFolder = {
      id: `folder_${Date.now()}`,
      name,
      deckIds: [],
      createdAt: Date.now(),
    };
    saveFolders([...folders, newFolder]);
  };

  const handleRenameFolder = (folderId: string, newName: string) => {
    saveFolders(folders.map((f) => (f.id === folderId ? { ...f, name: newName } : f)));
  };

  const handleDeleteFolder = (folderId: string) => {
    // Deleting folder moves its decks to uncategorized (folderId = undefined) without deleting decks
    saveFolders(folders.filter((f) => f.id !== folderId));
    const nextDecks = personalDecks.map((d) =>
      d.folderId === folderId ? { ...d, folderId: undefined } : d
    );
    savePersonalDecks(nextDecks);
  };

  // Add words to a personal deck with duplicate conflict resolution ('skip' | 'keep_both' | 'overwrite')
  const handleAddWordsToPersonalDeck = (
    deckId: string,
    newWords: ExtendedVocabItem[],
    strategy: DuplicateResolutionStrategy = 'keep_both'
  ) => {
    const nextDecks = personalDecks.map((deck) => {
      if (deck.id !== deckId) return deck;
      const existingItems = [...(deck.items || [])];
      const existingByNorm = new Map<string, number>();
      existingItems.forEach((it, idx) => {
        existingByNorm.set(normalizeEnglishText(it.word), idx);
      });

      newWords.forEach((nw, i) => {
        const normW = normalizeEnglishText(nw.word);
        const existingIdx = existingByNorm.get(normW);
        const adapted = adaptVocabItem(nw as any, deckId, existingItems.length + i);

        if (existingIdx !== undefined) {
          if (strategy === 'skip') {
            return;
          }
          if (strategy === 'overwrite') {
            const prevItem = existingItems[existingIdx];
            existingItems[existingIdx] = {
              ...adapted,
              id: prevItem.id, // preserve ID so known/SRS state stays linked
              contentVersion: ((prevItem as any).contentVersion || 1) + 1,
            } as any;
            return;
          }
        }
        existingItems.push(adapted);
      });

      return {
        ...deck,
        itemCount: existingItems.length,
        items: existingItems,
      };
    });

    savePersonalDecks(nextDecks);
  };

  // Copy a single word into an existing personal deck (case-insensitive dedupe) or a brand-new personal deck
  const handleCopyWordToPersonalDeck = (params: {
    targetDeckId?: string;
    newDeckTitle?: string;
    item: NormalizedVocabItem;
  }): { ok: boolean; duplicate?: boolean; deckId?: string; deckTitle?: string } => {
    const normalizedWord = params.item.word.trim().toLowerCase();
    const buildCopiedWord = (): ExtendedVocabItem => ({
      id: `word_copy_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      word: params.item.word,
      phonetic: params.item.phonetic || '',
      partOfSpeech: params.item.partOfSpeech || 'n',
      meaningVi: params.item.meaningVi,
      exampleEn: params.item.exampleEn || '',
      exampleVi: params.item.exampleVi || '',
      collocations: params.item.collocations,
      note: params.item.note,
      topic: params.item.topic,
      cefr: params.item.cefr || 'B1',
    });

    if (params.newDeckTitle && params.newDeckTitle.trim()) {
      const cleanTitle = params.newDeckTitle.trim();
      const newDeckId = `deck_custom_${Date.now()}`;
      const copied = buildCopiedWord();
      const newDeck: UserVocabDeck = {
        id: newDeckId,
        name: cleanTitle,
        title: cleanTitle,
        description: 'Bộ từ cá nhân tạo từ chi tiết từ vựng',
        icon: '📚',
        isCustom: true,
        visibility: 'private',
        authorId: currentUserId,
        authorName: currentUserDisplayName || 'Học viên VSTEP',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        itemCount: 1,
        items: [copied],
      };
      savePersonalDecks([newDeck, ...personalDecks]);
      return { ok: true, deckId: newDeckId, deckTitle: cleanTitle };
    }

    const targetDeck = personalDecks.find((d) => d.id === params.targetDeckId);
    if (!targetDeck) return { ok: false };

    const alreadyExists = (targetDeck.items || []).some(
      (existing) => existing.word.trim().toLowerCase() === normalizedWord
    );
    if (alreadyExists) {
      return {
        ok: false,
        duplicate: true,
        deckId: targetDeck.id,
        deckTitle: targetDeck.title || targetDeck.name,
      };
    }

    const copied = buildCopiedWord();
    const nextDecks = personalDecks.map((d) => {
      if (d.id !== targetDeck.id) return d;
      const nextItems = [...(d.items || []), copied];
      return {
        ...d,
        items: nextItems,
        itemCount: nextItems.length,
        updatedAt: Date.now(),
      };
    });
    savePersonalDecks(nextDecks);
    return {
      ok: true,
      deckId: targetDeck.id,
      deckTitle: targetDeck.title || targetDeck.name,
    };
  };

  const handleAddManualWordToDeck = (
    deckId: string,
    wordData: {
      word: string;
      phonetic: string;
      partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
      meaningVi: string;
      exampleEn: string;
      exampleVi: string;
    }
  ) => {
    const item = adaptVocabItem(
      {
        ...wordData,
        id: `manual_${Date.now()}`,
        sourceType: 'manual',
      },
      deckId,
      Date.now()
    );
    handleAddWordsToPersonalDeck(deckId, [item], 'keep_both');
  };

  const handleUpdateManualWordInDeck = (
    deckId: string,
    wordId: string,
    wordData: {
      word: string;
      phonetic: string;
      partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
      meaningVi: string;
      exampleEn: string;
      exampleVi: string;
    }
  ) => {
    const nextDecks = personalDecks.map((d) => {
      if (d.id !== deckId) return d;
      const nextItems = (d.items || []).map((it) => {
        if (it.id !== wordId) return it;
        return adaptVocabItem(
          {
            ...it,
            ...wordData,
            id: wordId,
            contentVersion: ((it as any).contentVersion || 1) + 1,
          },
          deckId
        );
      });
      return { ...d, items: nextItems, itemCount: nextItems.length };
    });
    savePersonalDecks(nextDecks);
  };

  const handleDeleteManualWordFromDeck = (deckId: string, wordId: string) => {
    const nextDecks = personalDecks.map((d) => {
      if (d.id !== deckId) return d;
      const nextItems = (d.items || []).filter((it) => it.id !== wordId);
      return { ...d, items: nextItems, itemCount: nextItems.length };
    });
    savePersonalDecks(nextDecks);
  };

  // Global SRS Due Count across all decks
  const globalDueCount = useMemo(() => {
    const now = Date.now();
    let due = 0;
    Object.values(vocabState.srsMap).forEach((rec) => {
      if (rec && rec.enrolled && !rec.suspended && rec.dueAt !== null && rec.dueAt <= now) {
        due++;
      }
    });
    return due;
  }, [vocabState.srsMap]);

  const officialTopicDeckCount = useMemo(
    () =>
      adaptedSystemDecks.filter(
        (d) => d.categoryType === '15_topics' || d.id.startsWith('deck_official_')
      ).length,
    [adaptedSystemDecks]
  );

  // Full-screen Portal Game Runner overlay (hides sidebar/header & locks body scroll)
  const activeGameOverlay = activeGameConfig ? (
    <React.Suspense
      fallback={
        typeof document !== 'undefined'
          ? createPortal(
              <div className="fixed inset-0 z-[60] bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
                <LazySectionSkeleton label="Đang khởi động trò chơi luyện từ..." />
              </div>,
              document.body
            )
          : null
      }
    >
      <VocabGameRunner
        key={activeGameConfig.sessionId}
        sessionId={activeGameConfig.sessionId}
        parentSessionId={activeGameConfig.parentSessionId}
        sessionKind={activeGameConfig.sessionKind}
        isEarlySrsPractice={activeGameConfig.isEarlySrsPractice}
        scopeType={activeGameConfig.scopeType}
        scopeId={activeGameConfig.scopeId}
        scopeTitle={activeGameConfig.scopeTitle}
        mode={activeGameConfig.mode}
        subMode={activeGameConfig.subMode}
        sessionItems={activeGameConfig.sessionItems}
        distractorPool={activeGameConfig.distractorPool}
        vocabState={vocabState}
        onVocabStateChange={handleVocabStateChange}
        onExitToDeck={() => setActiveGameSessionConfig(null)}
        onRestartSession={() => {
          setActiveGameSessionConfig((prev) =>
            prev
              ? {
                  ...prev,
                  sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                }
              : null
          );
        }}
        onSwitchModeRequest={() => {
          const scopeDeckId =
            activeGameConfig.scopeType === 'deck' ? activeGameConfig.scopeId : null;
          setActiveGameSessionConfig(null);
          if (scopeDeckId) setSelectedDeckId(scopeDeckId);
        }}
        gameSettings={gameSettings}
        onStartFollowUpSession={({ items, mode, subMode, parentSessionId }) => {
          setActiveGameSessionConfig({
            ...activeGameConfig,
            sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            parentSessionId,
            mode,
            subMode,
            sessionItems: items,
          });
        }}
      />
    </React.Suspense>
  ) : null;

  const activeDeck = selectedDeckId
    ? allDecks.find((d) => d.id === selectedDeckId) || null
    : null;
  const activeDeckItems = selectedDeckId ? normalizedByDeckId[selectedDeckId] || [] : [];
  const isPersonalActiveDeck = Boolean(
    selectedDeckId && personalDecks.some((d) => d.id === selectedDeckId)
  );

  return (
    <div className="space-y-6">
      {/* Real-time Cloud Database Backup Banner (Admin/Technical Only) */}
      {isAdmin && (
        <div className="rounded-3xl bg-gradient-to-r from-[#58CC02] via-[#46A302] to-[#1CB0F6] p-4 sm:p-5 text-white border-2 border-[#46A302] border-b-4 border-b-[#2B6600] shadow-md flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-white/20 border-2 border-white/30 flex items-center justify-center shrink-0 backdrop-blur-xs">
              <Database className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FFC800] animate-pulse" />
                <span className="font-black text-xs uppercase tracking-wider text-lime-100">
                  Sao Lưu Thực Tế Trên Database Cloud Firestore
                </span>
              </div>
              <div className="text-[11px] sm:text-xs text-white/95 font-bold mt-0.5">
                Toàn bộ {officialTopicDeckCount} Chủ đề chính thức VSTEP B1 &amp; {isSyncingCloudVocab ? '…' : personalDecks.length} bộ từ vựng cá nhân ({isLoadingCloudStatus || isSyncingCloudVocab ? '…' : allNormalizedItems.length} từ) được sao lưu trên database:{' '}
                <span className="font-mono font-black text-[#FFC800]">
                  ai-studio-vsteptutor-6c9f7e6d-6d42-4864-9991-780c76d9f4dc
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {cloudStatus?.lastBackupAt && (
              <span className="text-[11px] text-lime-100 font-bold hidden sm:inline">
                Sao lưu: {new Date(cloudStatus.lastBackupAt).toLocaleTimeString('vi-VN')} {new Date(cloudStatus.lastBackupAt).toLocaleDateString('vi-VN')}
              </span>
            )}
            <button
              type="button"
              onClick={handleManualBackup}
              disabled={isBackingUpCloud}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-white text-[#46A302] border-2 border-white border-b-4 border-b-[#D7FFB8] hover:bg-lime-50 text-xs font-black transition-all cursor-pointer disabled:opacity-50 active:border-b-0 active:translate-y-1"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isBackingUpCloud ? 'animate-spin' : ''}`} />
              <span>{isBackingUpCloud ? 'Đang sao lưu...' : 'Sao lưu lên Database ngay'}</span>
            </button>
          </div>
        </div>
      )}

      {cloudBackupSuccessMessage && (
        <div className="rounded-2xl bg-[#D7FFB8] border-2 border-[#58CC02] border-b-4 border-b-[#46A302] p-3.5 text-xs font-black text-[#2B6600] flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="h-4 w-4 text-[#46A302] shrink-0" />
          <span>{cloudBackupSuccessMessage}</span>
        </div>
      )}

      {/* Top Vocabulary Navigation Header (Section 8) */}
      <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleSelectWorkspace('roadmaps')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              !isAdminCatalogView && currentWorkspace === 'roadmaps' && !selectedDeckId
                ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-4 border-b-[#46A302]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <MapIcon className="w-4 h-4" />
            Lộ trình
          </button>

          <button
            type="button"
            onClick={() => handleSelectWorkspace('my_decks')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              !isAdminCatalogView && currentWorkspace === 'my_decks' && !selectedDeckId
                ? 'bg-[#1CB0F6] text-white border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <FolderHeart className="w-4 h-4" />
            Bộ của tôi ({isSyncingCloudVocab ? '…' : personalDecks.length})
          </button>

          <button
            type="button"
            onClick={() => handleSelectWorkspace('study_hub')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              !isAdminCatalogView && currentWorkspace === 'study_hub' && !selectedDeckId
                ? 'bg-[#FF9600] text-white border-2 border-[#FF9600] border-b-4 border-b-[#E58700]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <BookOpenCheck className="w-4 h-4" />
            Học từ của tôi
          </button>

          <button
            type="button"
            onClick={() => handleSelectWorkspace('community')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
              !isAdminCatalogView && currentWorkspace === 'community' && !selectedDeckId
                ? 'bg-[#CE82FF] text-white border-2 border-[#CE82FF] border-b-4 border-b-[#A560E8]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Users className="w-4 h-4" />
            Cộng đồng Cloud
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setSelectedDeckId(null);
                setIsAdminCatalogView(true);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer active:border-b-0 active:translate-y-1 ${
                isAdminCatalogView && !selectedDeckId
                  ? 'bg-indigo-600 text-white border-2 border-indigo-600 border-b-4 border-b-indigo-800'
                  : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-2 border-indigo-200 dark:border-indigo-800 border-b-4 border-b-indigo-300 dark:border-b-indigo-900 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
              }`}
            >
              <Database className="w-4 h-4" />
              Kho từ vựng hệ thống
            </button>
          )}
        </div>

        {/* Right Quick Actions & Points Pill */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFF5D6] border-2 border-[#FFC800] border-b-4 border-b-[#E5B400] text-[#B36B00] text-xs font-black">
            <Trophy className="w-4 h-4 text-[#FF9600]" />
            {isSyncingCloudVocab && vocabState.pointsBalance === 0 ? (
              <span className="inline-block h-3.5 w-12 animate-pulse rounded bg-amber-300/70" />
            ) : (
              <span>{vocabState.pointsBalance} điểm</span>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              setActiveSrsModal({
                scopeType: 'personal-decks',
                scopeId: 'all_vocab',
                scopeTitle: 'Toàn bộ Kho Từ Vựng',
                availableDecks: allDecks.map((d) => ({
                  id: d.id,
                  title: d.title || d.name || 'Bộ từ',
                })),
                scopeItems: allNormalizedItems,
              })
            }
            className="btn-duo-blue inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-black cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            {isSyncingCloudVocab && globalDueCount === 0 ? (
              <span className="inline-flex items-center gap-1">
                <span>SRS</span>
                <span className="inline-block h-3.5 w-10 animate-pulse rounded bg-white/40" />
              </span>
            ) : (
              <span>SRS ({globalDueCount} đến hạn)</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setAiTargetDeckId(selectedDeckId && isPersonalActiveDeck ? selectedDeckId : undefined);
              setIsAiModalOpen(true);
            }}
            className="btn-duo-purple inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-black cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Tạo từ AI</span>
          </button>
        </div>
      </div>

      {/* Bài từ vựng được giáo viên giao (đầu tab Từ vựng) */}
      {!activeDeck && !isAdminCatalogView && (
        <VocabAssignedTasksCard
          userId={currentUserId}
          deckTitleMap={deckTitleMap}
          onOpenDeck={(deckId) => {
            setIsAdminCatalogView(false);
            setSelectedDeckId(deckId);
          }}
        />
      )}

      {/* Main Content Area: Either Active Deck Detail View OR Active Tab */}
      <React.Suspense fallback={<LazySectionSkeleton label="Đang tải danh sách từ vựng..." />}>
        {activeDeck ? (
          <VocabDeckDetailView
            deckId={activeDeck.id}
            deckTitle={activeDeck.title || activeDeck.name || 'Bộ từ'}
            deckSubtitle={activeDeck.description}
            items={activeDeckItems}
            vocabState={vocabState}
            onVocabStateChange={handleVocabStateChange}
            isPersonalDeck={isPersonalActiveDeck}
            onBack={() => {
              setSelectedDeckId(null);
              if (onClearTestFilter) onClearTestFilter();
              if (onClearInitialDeckId) onClearInitialDeckId();
            }}
            onLaunchSession={({ mode, subMode, selectedItems, distractorPool }) => {
              setActiveGameSessionConfig({
                sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                sessionKind: 'regular',
                scopeType: 'deck',
                scopeId: activeDeck.id,
                scopeTitle: activeDeck.title || activeDeck.name || 'Bộ từ',
                mode,
                subMode,
                sessionItems: selectedItems,
                distractorPool,
              });
            }}
            onOpenSrsForDeck={() =>
              setActiveSrsModal({
                scopeType: 'deck',
                scopeId: activeDeck.id,
                scopeTitle: activeDeck.title || activeDeck.name || 'Bộ từ',
                availableDecks: [
                  { id: activeDeck.id, title: activeDeck.title || activeDeck.name || 'Bộ từ' },
                ],
                scopeItems: activeDeckItems,
              })
            }
            onOpenGameSettings={() => setIsGameSettingsOpen(true)}
            questionTimeSeconds={gameSettings.questionTimeSeconds}
            onOpenQuickImport={() => {
              setImportTargetDeckId(activeDeck.id);
              setIsQuickImportOpen(true);
            }}
            onOpenAiModal={() => {
              setAiTargetDeckId(activeDeck.id);
              setIsAiModalOpen(true);
            }}
            onAddManualWord={
              isPersonalActiveDeck
                ? (wordData) => handleAddManualWordToDeck(activeDeck.id, wordData)
                : undefined
            }
            onUpdateManualWord={
              isPersonalActiveDeck
                ? (wordId, wordData) =>
                    handleUpdateManualWordInDeck(activeDeck.id, wordId, wordData)
                : undefined
            }
            onDeleteManualWord={
              isPersonalActiveDeck
                ? (wordId) => handleDeleteManualWordFromDeck(activeDeck.id, wordId)
                : undefined
            }
            personalDecks={personalDecks}
            onCopyWordToPersonalDeck={handleCopyWordToPersonalDeck}
          />
        ) : isAdmin && isAdminCatalogView ? (
          <VocabAdminCatalogTab
            onCatalogMutated={() => setCatalogRefreshNonce((n) => n + 1)}
          />
        ) : currentWorkspace === 'roadmaps' ? (
          <VocabRoadmapsTab
            systemDecks={adaptedSystemDecks}
            catalogPaths={publishedCatalog?.paths}
            normalizedByDeckId={normalizedByDeckId}
            vocabState={vocabState}
            onVocabStateChange={handleVocabStateChange}
            onSelectDeck={(deckId) => setSelectedDeckId(deckId)}
            onOpenSrsForRoadmap={(rm) =>
              setActiveSrsModal({
                scopeType: 'roadmap',
                scopeId: rm.id,
                scopeTitle: rm.title,
                availableDecks: rm.decks.map((d) => ({
                  id: d.id,
                  title: d.title || d.name || 'Bộ từ',
                })),
                scopeItems: rm.items,
              })
            }
            currentUserDisplayName={currentUserDisplayName}
            isUserAuthenticated={isUserAuthenticated}
            isAdmin={isAdmin || canManageExams}
          />
        ) : currentWorkspace === 'my_decks' ? (
          <VocabMyDecksTab
            personalDecks={personalDecks}
            savedSystemDecks={adaptedSystemDecks.filter((d) =>
              vocabState.savedSystemDeckIds.includes(d.id)
            )}
            folders={folders}
            normalizedByDeckId={normalizedByDeckId}
            vocabState={vocabState}
            onSelectDeck={(deckId) => setSelectedDeckId(deckId)}
            onCreateDeck={handleCreatePersonalDeck}
            onUpdateDeckMeta={handleUpdatePersonalDeckMeta}
            onDeleteDeck={handleDeletePersonalDeck}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onOpenAiModal={(deckId) => {
              setAiTargetDeckId(deckId);
              setIsAiModalOpen(true);
            }}
            onOpenQuickImport={(deckId) => {
              setImportTargetDeckId(deckId);
              setIsQuickImportOpen(true);
            }}
            onOpenSrsForPersonalDecks={() => {
              const pItems: NormalizedVocabItem[] = [];
              personalDecks.forEach((d) => {
                pItems.push(...(normalizedByDeckId[d.id] || []));
              });
              setActiveSrsModal({
                scopeType: 'personal-decks',
                scopeId: 'my_personal_decks',
                scopeTitle: 'Bộ từ cá nhân của tôi',
                availableDecks: personalDecks.map((d) => ({
                  id: d.id,
                  title: d.title || d.name || 'Bộ từ',
                })),
                scopeItems: pItems,
              });
            }}
          />
        ) : currentWorkspace === 'community' ? (
          <VocabCommunityTab
            cloudCommunityDecks={cloudCommunityDecks}
            clonedDeckIds={vocabState.clonedCommunityDeckIds || []}
            onRefreshCloudDecks={() => {
              fetchCommunityDecksFromCloud().then(setCloudCommunityDecks).catch(() => {});
            }}
            onCloneDeck={(commDeck) => {
              const clonedId = `cloned_${commDeck.id}`;
              if (!personalDecks.some((d) => d.id === clonedId || d.id === commDeck.id)) {
                const clonedDeck: UserVocabDeck = {
                  ...commDeck,
                  id: clonedId,
                  name: commDeck.title || commDeck.name,
                  title: commDeck.title || commDeck.name,
                  isCustom: true,
                  visibility: 'private',
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                };
                savePersonalDecks([clonedDeck, ...personalDecks]);
              }
              const nextClonedIds = Array.from(
                new Set([...(vocabState.clonedCommunityDeckIds || []), commDeck.id])
              );
              handleVocabStateChange({
                ...vocabState,
                clonedCommunityDeckIds: nextClonedIds,
              });
            }}
            onStartStudyItems={(rawItems, title) => {
              const tempDeckId = `comm_study_${Date.now()}`;
              const normalized = rawItems.map((it, idx) => adaptVocabItem(it, tempDeckId, idx));
              if (normalized.length === 0) return;
              setActiveGameSessionConfig({
                sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                sessionKind: 'regular',
                scopeType: 'deck',
                scopeId: tempDeckId,
                scopeTitle: title,
                mode: 'flashcard',
                sessionItems: normalized,
                distractorPool: allNormalizedItems,
              });
            }}
          />
        ) : (
          <VocabStudyHubTab
            allDecks={allDecks}
            normalizedByDeckId={normalizedByDeckId}
            vocabState={vocabState}
            onSelectDeck={(deckId) => setSelectedDeckId(deckId)}
            onOpenGlobalSrsModal={() =>
              setActiveSrsModal({
                scopeType: 'personal-decks',
                scopeId: 'all_vocab',
                scopeTitle: 'Toàn bộ Kho Từ Vựng',
                availableDecks: allDecks.map((d) => ({
                  id: d.id,
                  title: d.title || d.name || 'Bộ từ',
                })),
                scopeItems: allNormalizedItems,
              })
            }
            onOpenGameSettings={() => setIsGameSettingsOpen(true)}
            onReplaySavedSessionSubset={({ session, subsetType }) => {
              // Reconstruct NormalizedVocabItem list from saved session attempts
              const itemByWordKey = new Map<string, NormalizedVocabItem>(
                allNormalizedItems.map((it) => [it.wordKey, it])
              );

              const targetWordKeys =
                subsetType === 'wrong'
                  ? session.attempts
                      .filter(
                        (a) =>
                          a.outcome === 'incorrect' ||
                          a.outcome === 'timeout' ||
                          (a.outcome === 'self_rated' && a.selfRating === 'forgot')
                      )
                      .map((a) => a.wordKey)
                  : session.attempts
                      .filter((a) => a.outcome === 'incomplete')
                      .map((a) => a.wordKey);

              const resolvedItems: NormalizedVocabItem[] = targetWordKeys
                .map((wk) => {
                  const live = itemByWordKey.get(wk);
                  if (live) return live;
                  const snap = session.attempts.find((a) => a.wordKey === wk);
                  if (!snap) return null;
                  return adaptVocabItem(
                    {
                      id: snap.wordId,
                      word: snap.wordSnapshot,
                      meaningVi: snap.meaningSnapshot,
                      phonetic: snap.phoneticSnapshot || '',
                      partOfSpeech: snap.posSnapshot || 'n',
                    },
                    snap.deckId
                  );
                })
                .filter((x): x is NormalizedVocabItem => Boolean(x));

              if (resolvedItems.length === 0) return;

              setActiveGameSessionConfig({
                sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                parentSessionId: session.sessionId,
                sessionKind: session.sessionKind,
                scopeType: session.scopeType,
                scopeId: session.scopeId,
                scopeTitle: `${session.scopeTitle} (${
                  subsetType === 'wrong' ? 'Làm lại câu sai' : 'Chơi tiếp'
                })`,
                mode: (session.mode as RunnerMode) || 'quiz',
                subMode: session.subMode,
                sessionItems: resolvedItems,
                distractorPool: allNormalizedItems,
              });
            }}
          />
        )}
      </React.Suspense>

      {/* SRS Modal (Sections 14, 15, 16) */}
      {activeSrsModal && (
        <React.Suspense fallback={<LazyModalSkeleton label="Đang mở ôn tập SRS..." />}>
          <VocabSrsModal
            isOpen={true}
            onClose={() => setActiveSrsModal(null)}
            scopeType={activeSrsModal.scopeType}
            scopeId={activeSrsModal.scopeId}
            scopeTitle={activeSrsModal.scopeTitle}
            availableDecks={activeSrsModal.availableDecks}
            scopeItems={activeSrsModal.scopeItems}
            vocabState={vocabState}
            onVocabStateChange={handleVocabStateChange}
            onStartSrsSession={({ items, isEarlyPractice, scopeTitle }) => {
              const scopeInfo = activeSrsModal;
              setActiveSrsModal(null);
              setActiveGameSessionConfig({
                sessionId: `srs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                sessionKind: 'srs',
                isEarlySrsPractice: isEarlyPractice,
                scopeType: scopeInfo.scopeType,
                scopeId: scopeInfo.scopeId,
                scopeTitle,
                mode: 'mixed',
                sessionItems: items,
                distractorPool:
                  scopeInfo.scopeItems.length >= 4 ? scopeInfo.scopeItems : allNormalizedItems,
              });
            }}
          />
        </React.Suspense>
      )}

      {/* AI Vocabulary Generation Modal (Section 13) */}
      {isAiModalOpen && (
        <React.Suspense fallback={<LazyModalSkeleton label="Đang mở công cụ tạo từ AI..." />}>
          <VocabAiModal
            isOpen={isAiModalOpen}
            onClose={() => setIsAiModalOpen(false)}
            decks={personalDecks}
            activeDeckId={aiTargetDeckId}
            userId={currentUserId}
            onAddWordsToDeck={(deckId, words) =>
              handleAddWordsToPersonalDeck(deckId, words, 'keep_both')
            }
            onRequestCreateDeck={() => {
              const newId = handleCreatePersonalDeck({
                title: `Bộ từ AI (${new Date().toLocaleDateString('vi-VN')})`,
                description: 'Tạo tự động từ cửa sổ AI',
              });
              setAiTargetDeckId(newId);
            }}
          />
        </React.Suspense>
      )}

      {/* Quick Import/Export CSV, TSV, JSON Modal (Section 12) */}
      {isQuickImportOpen && (
        <React.Suspense fallback={<LazyModalSkeleton label="Đang mở hộp thoại nhập từ..." />}>
          <VocabQuickImportModal
            isOpen={isQuickImportOpen}
            onClose={() => setIsQuickImportOpen(false)}
            decks={personalDecks}
            activeDeckId={importTargetDeckId}
            onAddWordsToDeck={(deckId, words, strategy) =>
              handleAddWordsToPersonalDeck(deckId, words, strategy || 'skip')
            }
            onRequestCreateDeck={() => {
              const newId = handleCreatePersonalDeck({
                title: `Bộ từ Nhập File (${new Date().toLocaleDateString('vi-VN')})`,
                description: 'Tạo từ cửa sổ Nhập CSV/JSON',
              });
              setImportTargetDeckId(newId);
            }}
          />
        </React.Suspense>
      )}
      {/* Game Settings & SFX Modal (Lệnh 11) */}
      {isGameSettingsOpen && (
        <React.Suspense fallback={<LazyModalSkeleton label="Đang mở cài đặt game..." />}>
          <VocabGameSettingsModal
            isOpen={isGameSettingsOpen}
            onClose={() => setIsGameSettingsOpen(false)}
            settings={gameSettings}
            onChange={handleUpdateGameSettings}
            onReset={handleResetGameSettings}
          />
        </React.Suspense>
      )}

      {/* Full-screen Portal Game Runner */}
      {activeGameOverlay}
    </div>
  );
};

export default VocabularyB1View;
