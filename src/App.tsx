/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { TESTS_LIST } from './data/testsList';
import { loadTest1Questions, getCachedTest1Questions } from './data/test1Loader';
import {
  Question,
  StimulusCard,
  ExamSection,
  TestMetadata,
  UserExamAttempt,
  InProgressAttempt,
  ExamUserHighlight,
  ExamScratchpadNotesMap,
  TestAttemptCardSummary,
  getEffectiveAttemptTotalQuestions,
  isDraftTest,
} from './types/exam';
import { TestSelectionView, SkillPackageType } from './components/TestSelectionView';
import type { NavTabType } from './components/navigation/Sidebar';
import { LandingPageView } from './components/LandingPageView';
import { LoginModal } from './components/LoginModal';
import { ExamHeader, CloudSyncStatusType } from './components/ExamHeader';
import { ExamScratchpadDrawer, ExamShortcutsGuideModal } from './components/ExamScratchpadModal';
import { ExamFooter } from './components/ExamFooter';
import { SummaryBoardDrawer } from './components/SummaryBoardDrawer';
import { SectionTransitionView } from './components/SectionTransitionView';
import { SubmitModal } from './components/SubmitModal';
import { ImageZoomModal } from './components/ImageZoomModal';
import { AudioCloudSyncBanner } from './components/AudioCloudSyncBanner';
import { LazySectionSkeleton, LazyModalSkeleton } from './components/LazyLoadFallback';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  lazyWithRetry,
  registerExamEmergencySnapshotSaver,
} from './utils/lazyWithRetry';
import { WritingSubmission, SAMPLE_B1_WRITING_TASKS } from './types/writing';

const ExamBuilderView = lazyWithRetry(() =>
  import('./components/ExamBuilderView').then((m) => ({ default: m.ExamBuilderView }))
);
const ResultsView = lazyWithRetry(() =>
  import('./components/ResultsView').then((m) => ({ default: m.ResultsView }))
);
const AiPdfUploadModal = lazyWithRetry(() =>
  import('./components/AiPdfUploadModal').then((m) => ({ default: m.AiPdfUploadModal }))
);
const loadQuestionStage = () =>
  import('./components/QuestionStage').then((m) => ({ default: m.QuestionStage }));
const loadWritingSectionStage = () =>
  import('./components/WritingSectionStage').then((m) => ({ default: m.WritingSectionStage }));
const loadSpeakingSectionStage = () =>
  import('./components/SpeakingSectionStage').then((m) => ({ default: m.SpeakingSectionStage }));

const QuestionStage = lazyWithRetry(loadQuestionStage);
const WritingSectionStage = lazyWithRetry(loadWritingSectionStage);
const SpeakingSectionStage = lazyWithRetry(loadSpeakingSectionStage);
const ExamHistoryModal = lazyWithRetry(() =>
  import('./components/ExamHistoryModal').then((m) => ({ default: m.ExamHistoryModal }))
);
const UserProfileModal = lazyWithRetry(() =>
  import('./components/UserProfileModal').then((m) => ({ default: m.UserProfileModal }))
);
const AdminFeedbackModal = lazyWithRetry(() =>
  import('./components/AdminFeedbackModal').then((m) => ({ default: m.AdminFeedbackModal }))
);
import {
  SpeakingSubmission,
  EMPTY_SPEAKING_SUBMISSION,
  SAMPLE_VSTEP_SPEAKING_TASKS,
} from './types/speaking';
import {
  evaluateWritingStrictRubric,
  evaluateSpeakingStrictRubric,
  calculateExamResults,
} from './utils/scoringEngine';
import { examAudioManager } from './utils/audioManager';
import { useAuth, SUPER_ADMIN_EMAILS } from './context/AuthContext';
import {
  Lock,
  Pause,
  Play,
  Save,
  Clock,
  CheckSquare,
  Square,
  Headphones,
  BookOpen,
  PenTool,
  Mic,
  Sparkles,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  subscribeToCustomTests,
  subscribeToDeletedTestIds,
  deleteAnyTestFromSystem,
  saveTestToFirestore,
  recordUserAttempt,
  updateAttemptAiEvaluationInFirestore,
  fetchUserAttempts,
  saveInProgressAttemptToFirestore,
  fetchUserInProgressMap,
  clearInProgressAttemptFromFirestore,
  getClearedInProgressTimestamps,
  markInProgressClearedLocally,
  hydrateQuestionsFromStorage,
  savePracticeAnswerImmediately,
  fetchPracticeAuditLogs,
  flushPendingSubmissionQueue,
  getPendingSubmissionQueue,
  resolvePendingGuestSubmissionClaim,
  retryPendingSpeakingAudiosForUser,
  PendingSubmissionQueueItem,
  RecordAttemptResult,
  SpeakingAudioUploadProgress,
  isEligibleFullMockExamAttempt,
  computeAttemptVstepBand,
} from './services/examService';
import { getPendingSpeakingAudiosForAttempt } from './utils/speakingAudioQueueIdb';
import { waitForAuthReady, FIRESTORE_ERROR_EVENT } from './firebase';
import { getPartRelativeNumber } from './types/exam';
import { FeedbackModal, FeedbackContextData } from './components/FeedbackModal';
import { FeedbackReport, subscribeToFeedbackReports } from './services/feedbackService';
import {
  recordStudyActivity,
  syncStreakWithCloudAndAttempts,
} from './services/streakService';
import {
  ExamOrderConfig,
  getLocalExamOrderConfig,
  subscribeToExamOrderConfig,
  sortTestsList,
} from './services/examOrderService';
import {
  EquipmentCheckModal,
  hasSkippedEquipmentCheckInSession,
  setSkipEquipmentCheckInSession,
} from './components/EquipmentCheckModal';
import {
  recordSingleMistake,
  recordMistakesFromAttempt,
} from './services/mistakeService';

// Define question groups matching the VSTEP 4-skill exam sections with Part-relative numbering
interface QuestionGroup {
  type: 'questions' | 'transition' | 'writing' | 'speaking';
  section: ExamSection;
  partNumber?: 1 | 2 | 3 | 4;
  partKey?: string; // e.g. 'L1'..'L3', 'R1'..'R4', 'W', 'S'
  rangeLabel: string;
  startId?: number;
  endId?: number;
  instructionText?: string;
  subInstruction?: string;
}

const QUESTION_GROUPS: QuestionGroup[] = [
  // Group 0: Listening Section Intro Transition Screen
  {
    type: 'transition',
    section: 'LISTENING',
    partKey: 'L_INTRO',
    rangeLabel: 'Listening Section Intro',
    instructionText: 'SKILL 1: LISTENING (3 Parts · 35 Questions · ~40 Minutes)',
  },
  // Group 1: Listening Part 1 (Global 1-8)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 1,
    partKey: 'L1',
    rangeLabel: 'Listening Part 1 · Câu 1–8',
    startId: 1,
    endId: 8,
    instructionText:
      'In this part, you will hear EIGHT short announcements or instructions. There is one question for each announcement or instruction. For each question, choose the right answer A, B, C or D.',
  },
  // Group 2: Listening Part 2 Conversation 1 (Global 9-12)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 2,
    partKey: 'L2',
    rangeLabel: 'Listening Part 2 · Câu 9–12 (Conv 1)',
    startId: 9,
    endId: 12,
    instructionText:
      'In this part, you will hear THREE conversations. The conversations will not be repeated. There are four questions for each conversation. For each question, choose the correct answer A, B, C or D.',
    subInstruction: 'Questions 9 to 12 — Listen to a conversation about the dogs.',
  },
  // Group 3: Listening Part 2 Conversation 2 (Global 13-16)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 2,
    partKey: 'L2',
    rangeLabel: 'Listening Part 2 · Câu 13–16 (Conv 2)',
    startId: 13,
    endId: 16,
    instructionText:
      'In this part, you will hear THREE conversations. The conversations will not be repeated. There are four questions for each conversation. For each question, choose the correct answer A, B, C or D.',
    subInstruction: 'Questions 13 to 16 — Listen to the conversation between two friends.',
  },
  // Group 4: Listening Part 2 Conversation 3 (Global 17-20)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 2,
    partKey: 'L2',
    rangeLabel: 'Listening Part 2 · Câu 17–20 (Conv 3)',
    startId: 17,
    endId: 20,
    instructionText:
      'In this part, you will hear THREE conversations. The conversations will not be repeated. There are four questions for each conversation. For each question, choose the correct answer A, B, C or D.',
    subInstruction: 'Questions 17 to 20 — Listen to a conversation between the waiter and the customer.',
  },
  // Group 5: Listening Part 3 Talk 1 (Global 21-25)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 3,
    partKey: 'L3',
    rangeLabel: 'Listening Part 3 · Câu 21–25 (Talk 1)',
    startId: 21,
    endId: 25,
    instructionText:
      'In this part, you will hear THREE talks or lectures. The talks or lectures will not be repeated. There are five questions for each talk or lecture. For each question, choose the right answer A, B, C or D.',
    subInstruction: 'Questions 21 to 25 — Listen to a talk about language learning.',
  },
  // Group 6: Listening Part 3 Talk 2 (Global 26-30)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 3,
    partKey: 'L3',
    rangeLabel: 'Listening Part 3 · Câu 26–30 (Talk 2)',
    startId: 26,
    endId: 30,
    instructionText:
      'In this part, you will hear THREE talks or lectures. The talks or lectures will not be repeated. There are five questions for each talk or lecture. For each question, choose the right answer A, B, C or D.',
    subInstruction: 'Questions 26 to 30 — Listen to a talk about two famous writers.',
  },
  // Group 7: Listening Part 3 Talk 3 (Global 31-35)
  {
    type: 'questions',
    section: 'LISTENING',
    partNumber: 3,
    partKey: 'L3',
    rangeLabel: 'Listening Part 3 · Câu 31–35 (Talk 3)',
    startId: 31,
    endId: 35,
    instructionText:
      'In this part, you will hear THREE talks or lectures. The talks or lectures will not be repeated. There are five questions for each talk or lecture. For each question, choose the right answer A, B, C or D.',
    subInstruction: 'Questions 31 to 35 — Listen to a lecture on psychology.',
  },
  // Group 8: Transition Screen to Reading
  {
    type: 'transition',
    section: 'READING',
    partKey: 'R_INTRO',
    rangeLabel: 'Transition to Reading',
    instructionText: 'SKILL 2: READING (4 Passages · 40 Questions · 60 Minutes)',
  },
  // Group 9: Reading Passage 1 (Global 36-45 -> Relative 1-10)
  {
    type: 'questions',
    section: 'READING',
    partNumber: 1,
    partKey: 'R1',
    rangeLabel: 'Reading Passage 1 · Câu 1–10',
    startId: 36,
    endId: 45,
    instructionText:
      'Directions: In this section of the test, you will read FOUR different passages, each followed by 10 questions about it. For questions 1-40, you have to choose the best answer A, B, C, or D, to each question.',
    subInstruction: 'PASSAGE 1 – QUESTIONS 1–10 (60 minutes for all 4 passages)',
  },
  // Group 10: Reading Passage 2 (Global 46-55 -> Relative 11-20)
  {
    type: 'questions',
    section: 'READING',
    partNumber: 2,
    partKey: 'R2',
    rangeLabel: 'Reading Passage 2 · Câu 11–20',
    startId: 46,
    endId: 55,
    instructionText:
      'Directions: Read Passage 2 carefully and choose the best answer A, B, C, or D to each question on the basis of what is stated or implied in the passage.',
    subInstruction: 'PASSAGE 2 – QUESTIONS 11–20',
  },
  // Group 11: Reading Passage 3 (Global 56-65 -> Relative 21-30)
  {
    type: 'questions',
    section: 'READING',
    partNumber: 3,
    partKey: 'R3',
    rangeLabel: 'Reading Passage 3 · Câu 21–30',
    startId: 56,
    endId: 65,
    instructionText:
      'Directions: Read Passage 3 carefully and choose the best answer A, B, C, or D to each question on the basis of what is stated or implied in the passage.',
    subInstruction: 'PASSAGE 3 – QUESTIONS 21–30',
  },
  // Group 12: Reading Passage 4 (Global 66-75 -> Relative 31-40)
  {
    type: 'questions',
    section: 'READING',
    partNumber: 4,
    partKey: 'R4',
    rangeLabel: 'Reading Passage 4 · Câu 31–40',
    startId: 66,
    endId: 75,
    instructionText:
      'Directions: Read Passage 4 carefully and choose the best answer A, B, C, or D to each question on the basis of what is stated or implied in the passage.',
    subInstruction: 'PASSAGE 4 – QUESTIONS 31–40',
  },
];

const ALL_PRACTICE_PARTS = [
  'L1',
  'L2',
  'L3',
  'R1',
  'R2',
  'R3',
  'R4',
  'W1',
  'W2',
  'S1',
  'S2',
  'S3',
];

const PART_METADATA: {
  key: string;
  section: 'LISTENING' | 'READING' | 'WRITING' | 'SPEAKING';
  label: string;
  questionCount: number;
  suggestedMinutes: number;
}[] = [
  { key: 'L1', section: 'LISTENING', label: 'Listening Part 1 (8 câu: Câu 1–8)', questionCount: 8, suggestedMinutes: 10 },
  { key: 'L2', section: 'LISTENING', label: 'Listening Part 2 (12 câu: Câu 9–20)', questionCount: 12, suggestedMinutes: 14 },
  { key: 'L3', section: 'LISTENING', label: 'Listening Part 3 (15 câu: Câu 21–35)', questionCount: 15, suggestedMinutes: 16 },
  { key: 'R1', section: 'READING', label: 'Reading Passage 1 (10 câu: Câu 1–10)', questionCount: 10, suggestedMinutes: 15 },
  { key: 'R2', section: 'READING', label: 'Reading Passage 2 (10 câu: Câu 11–20)', questionCount: 10, suggestedMinutes: 15 },
  { key: 'R3', section: 'READING', label: 'Reading Passage 3 (10 câu: Câu 21–30)', questionCount: 10, suggestedMinutes: 15 },
  { key: 'R4', section: 'READING', label: 'Reading Passage 4 (10 câu: Câu 31–40)', questionCount: 10, suggestedMinutes: 15 },
  { key: 'W1', section: 'WRITING', label: 'Writing Task 1 (Thư/Email ≥ 120 từ)', questionCount: 1, suggestedMinutes: 20 },
  { key: 'W2', section: 'WRITING', label: 'Writing Task 2 (Luận Essay ≥ 250 từ)', questionCount: 1, suggestedMinutes: 40 },
  { key: 'S1', section: 'SPEAKING', label: 'Speaking Part 1 (Social Interaction · 3 phút)', questionCount: 1, suggestedMinutes: 3 },
  { key: 'S2', section: 'SPEAKING', label: 'Speaking Part 2 (Solution Discussion · 4 phút)', questionCount: 1, suggestedMinutes: 4 },
  { key: 'S3', section: 'SPEAKING', label: 'Speaking Part 3 (Topic Development Mind-map · 5 phút)', questionCount: 1, suggestedMinutes: 5 },
];

export default function App() {
  const { currentUser, canManageExams } = useAuth();

  // Navigation Screens ('landing' | 'selection' | 'exam' | 'results' | 'builder')
  const [currentScreen, setCurrentScreen] = useState<'landing' | 'selection' | 'exam' | 'results' | 'builder'>('landing');
  const [selectionInitialTab, setSelectionInitialTab] = useState<NavTabType>('home');
  const [selectedTestId, setSelectedTestId] = useState<string>('test-1');
  const [examMode, setExamMode] = useState<'exam' | 'practice'>('exam');
  const [sessionModeLocked, setSessionModeLocked] = useState<boolean>(true);
  const initialSessionModeRef = useRef<'exam' | 'practice'>('exam');

  // Custom Tests & Deleted Tests from Firestore Realtime
  const [customTests, setCustomTests] = useState<TestMetadata[]>([]);
  const [customQuestionsMap, setCustomQuestionsMap] = useState<Record<string, Question[]>>({});
  const [deletedTestIds, setDeletedTestIds] = useState<string[]>([]);
  const [examOrderConfig, setExamOrderConfig] = useState<ExamOrderConfig>(() =>
    getLocalExamOrderConfig()
  );

  // In-Progress & Completed Maps
  const [inProgressMap, setInProgressMap] = useState<Record<string, InProgressAttempt>>({});
  const [completedScoresMap, setCompletedScoresMap] = useState<Record<string, number>>({});
  const [testAttemptSummariesMap, setTestAttemptSummariesMap] = useState<
    Record<string, TestAttemptCardSummary>
  >({});

  // Online / Auto-save status (Empty initially; only displayed when a real backup occurs)
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [lastSavedText, setLastSavedText] = useState<string>('');

  // Editing state for ExamBuilder
  const [editingTest, setEditingTest] = useState<TestMetadata | null>(null);
  const [editingQuestions, setEditingQuestions] = useState<Question[] | null>(null);

  // Modals
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [historyFilterTestId, setHistoryFilterTestId] = useState<string | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isAiPdfModalOpen, setIsAiPdfModalOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [feedbackContextData, setFeedbackContextData] = useState<FeedbackContextData | undefined>(undefined);
  const [isAdminFeedbackModalOpen, setIsAdminFeedbackModalOpen] = useState(false);
  const [feedbackReports, setFeedbackReports] = useState<FeedbackReport[]>([]);
  const [scriptToggleCounter, setScriptToggleCounter] = useState(0);

  // Pre-Start Setup Modal state (Item 16)
  const [preStartModalOpen, setPreStartModalOpen] = useState<boolean>(false);
  const [isEquipmentCheckOpen, setIsEquipmentCheckOpen] = useState<boolean>(false);
  const [skipEquipmentCheckSession, setSkipEquipmentCheckSession] = useState<boolean>(() =>
    hasSkippedEquipmentCheckInSession()
  );
  const [pendingStartTestId, setPendingStartTestId] = useState<string>('test-1');
  const [selectedPartsForSession, setSelectedPartsForSession] = useState<string[]>(ALL_PRACTICE_PARTS);
  const [practiceTimerType, setPracticeTimerType] = useState<'suggested' | 'custom' | 'untimed'>('suggested');
  const [customMinutesInput, setCustomMinutesInput] = useState<number>(45);
  const [examSkillsSelected, setExamSkillsSelected] = useState<{
    listening: boolean;
    reading: boolean;
    writing: boolean;
    speaking: boolean;
  }>({
    listening: true,
    reading: true,
    writing: true,
    speaking: true,
  });

  // Skill package, Writing & Speaking state
  const [selectedSkillPackage, setSelectedSkillPackage] = useState<SkillPackageType>('LRWS');
  const [writingSubmission, setWritingSubmission] = useState<WritingSubmission>({
    task1Text: '',
    task1WordCount: 0,
    task2Text: '',
    task2WordCount: 0,
  });
  const [activeWritingTaskIndex, setActiveWritingTaskIndex] = useState<0 | 1>(0);

  const [speakingSubmission, setSpeakingSubmission] = useState<SpeakingSubmission>(
    EMPTY_SPEAKING_SUBMISSION
  );
  const [activeSpeakingPartIndex, setActiveSpeakingPartIndex] = useState<0 | 1 | 2>(0);

  // Active Attempt ID & Persisted AI Evaluations for ResultsView
  const [activeAttemptId, setActiveAttemptId] = useState<string | null>(null);
  const [activeWritingAiEval, setActiveWritingAiEval] = useState<any>(undefined);
  const [activeSpeakingAiEval, setActiveSpeakingAiEval] = useState<any>(undefined);
  const [activeAiDiagnostic, setActiveAiDiagnostic] = useState<any>(null);
  const [activeTeacherFeedback, setActiveTeacherFeedback] = useState<any>(undefined);

  // Explicit Cloud Submission Persistence Status & Error Toast
  const [submissionSaveStatus, setSubmissionSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [submissionSaveError, setSubmissionSaveError] = useState<string | null>(null);
  const [speakingUploadProgress, setSpeakingUploadProgress] = useState<SpeakingAudioUploadProgress | null>(null);
  const [speakingAudioUploadFailed, setSpeakingAudioUploadFailed] = useState<number[]>([]);
  const [isRetryingSpeakingAudio, setIsRetryingSpeakingAudio] = useState<boolean>(false);
  const activeAttemptIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeAttemptIdRef.current = activeAttemptId;
  }, [activeAttemptId]);
  const lastSubmissionPayloadRef = useRef<{
    attempt: UserExamAttempt;
    guestInfo?: { name?: string; email?: string };
    testId: string;
  } | null>(null);
  const [firestoreToast, setFirestoreToast] = useState<{
    message: string;
    type: 'error' | 'success' | 'info';
  } | null>(null);
  const [pendingGuestClaimItems, setPendingGuestClaimItems] = useState<PendingSubmissionQueueItem[]>([]);
  const [isResolvingGuestClaim, setIsResolvingGuestClaim] = useState<boolean>(false);

  // Strict Fullscreen & Tab-Switch Proctoring State
  const [strictExamMode, setStrictExamMode] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [tabSwitchCount, setTabSwitchCount] = useState<number>(0);
  const [isTabWarningModalOpen, setIsTabWarningModalOpen] = useState<boolean>(false);

  // Exam Active State
  const [currentGroupIndex, setCurrentGroupIndex] = useState<number>(0);
  const [activeQuestionId, setActiveQuestionId] = useState<number>(1);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [flagged, setFlagged] = useState<Record<number, boolean>>({});
  const [userHighlights, setUserHighlights] = useState<ExamUserHighlight[]>([]);
  const [eliminatedOptions, setEliminatedOptions] = useState<Record<number, string[]>>({});
  const [scratchpadNotes, setScratchpadNotes] = useState<ExamScratchpadNotesMap>({
    GENERAL: '',
    LISTENING: '',
    READING: '',
    WRITING: '',
    SPEAKING: '',
  });
  const [isScratchpadOpen, setIsScratchpadOpen] = useState<boolean>(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState<boolean>(false);
  const [keyboardShortcutsEnabled, setKeyboardShortcutsEnabled] = useState<boolean>(true);
  const [highlightTriggerCounter, setHighlightTriggerCounter] = useState<number>(0);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatusType>('idle');

  // Timers & Pause State (Items 11 & 15)
  const [timeRemainingSeconds, setTimeRemainingSeconds] = useState<number>(172 * 60);
  const [initialTimeSeconds, setInitialTimeSeconds] = useState<number>(172 * 60);
  const [isTimedSession, setIsTimedSession] = useState<boolean>(true);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [totalPausedSeconds, setTotalPausedSeconds] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isTimeUpModalOpen, setIsTimeUpModalOpen] = useState<boolean>(false);

  const [isSummaryDrawerOpen, setIsSummaryDrawerOpen] = useState<boolean>(false);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState<boolean>(false);
  const [zoomCard, setZoomCard] = useState<StimulusCard | null>(null);

  const [customAudioName, setCustomAudioName] = useState<string | undefined>(undefined);
  const [activeAudioBadgeLabel, setActiveAudioBadgeLabel] = useState<string | undefined>(undefined);
  // Temporary per-part local audio overrides (RAM only; never modifies database audio; resets on exam exit/finish)
  const [sessionPartAudioOverrides, setSessionPartAudioOverrides] = useState<
    Record<number, { url: string; fileName: string }>
  >({});

  const clearSessionLocalAudioOverrides = useCallback(() => {
    setSessionPartAudioOverrides((prev) => {
      Object.values(prev).forEach((entry) => {
        if (entry?.url?.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(entry.url);
          } catch {
            // Ignore
          }
        }
      });
      return {};
    });
    setCustomAudioName(undefined);
    setActiveAudioBadgeLabel(undefined);
  }, []);

  // Track Online / Offline status
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Subscribe to Student Feedback / Bug Reports in real time
  useEffect(() => {
    const unsub = subscribeToFeedbackReports((reports) => {
      setFeedbackReports(reports);
    });
    return () => unsub();
  }, []);

  const unreadFeedbackCount = useMemo(
    () => feedbackReports.filter((r) => r.status === 'unread').length,
    [feedbackReports]
  );

  const openFeedbackWithContext = useCallback((ctx?: FeedbackContextData) => {
    setFeedbackContextData(ctx);
    setIsFeedbackModalOpen(true);
  }, []);

  // Load local custom tests, deleted test IDs, and subscribe to Firestore
  useEffect(() => {
    try {
      const rawBackup =
        localStorage.getItem('langcert_custom_tests_backup_v1') ||
        localStorage.getItem('langcert_custom_tests_backup');
      if (rawBackup) {
        const localTests: TestMetadata[] = JSON.parse(rawBackup);
        if (Array.isArray(localTests) && localTests.length > 0) {
          const hydratedLocalTests = localTests.map((t) => ({
            ...t,
            questions:
              t.questions && t.questions.length > 0
                ? hydrateQuestionsFromStorage(t.questions)
                : t.questions,
          }));
          setCustomTests(hydratedLocalTests);
          const localQMap: Record<string, Question[]> = {};
          hydratedLocalTests.forEach((t) => {
            if (t.questions && t.questions.length > 0) {
              localQMap[t.id] = t.questions;
            }
          });
          setCustomQuestionsMap((prev) => ({ ...prev, ...localQMap }));
        }
      }

      const rawDeleted = localStorage.getItem('langcert_deleted_test_ids');
      if (rawDeleted) {
        const parsedDel = JSON.parse(rawDeleted);
        if (Array.isArray(parsedDel)) setDeletedTestIds(parsedDel);
      }

      // One-time cleanup of legacy shared (non-UID-scoped) draft keys so accounts on shared devices stay isolated.
      // Does NOT migrate shared keys into any UID; UID-scoped drafts were already persisted in parallel.
      const LEGACY_SHARED_DRAFTS_CLEANED_KEY = 'vstep_legacy_shared_drafts_cleaned_v1';
      if (!localStorage.getItem(LEGACY_SHARED_DRAFTS_CLEANED_KEY)) {
        const legacyExactKeys = ['langcert_in_progress_map', 'vstep_active_exam_session_v1'];
        legacyExactKeys.forEach((k) => {
          try {
            localStorage.removeItem(k);
          } catch {
            // Ignore
          }
        });

        const scopedPrefixes = [
          'langcert_inprogress_',
          'langcert_writing_draft_',
          'langcert_speaking_draft_',
        ];
        const allKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k) allKeys.push(k);
        }
        allKeys.forEach((k) => {
          const matchedPrefix = scopedPrefixes.find((p) => k.startsWith(p));
          if (!matchedPrefix) return;
          const rest = k.slice(matchedPrefix.length);
          const sepIdx = rest.indexOf('_');
          const firstSeg = sepIdx > 0 ? rest.slice(0, sepIdx) : '';
          const isUidScoped =
            sepIdx > 0 && (firstSeg === 'guest' || /^[A-Za-z0-9]{20,}$/.test(firstSeg));
          if (!isUidScoped) {
            try {
              localStorage.removeItem(k);
            } catch {
              // Ignore
            }
          }
        });
        localStorage.setItem(LEGACY_SHARED_DRAFTS_CLEANED_KEY, '1');
      }
    } catch (e) {
      console.warn('Could not read local backups:', e);
    }

    const unsubCustom = subscribeToCustomTests(
      (loadedCustomTests) => {
        setCustomTests((prev) => {
          const map = new Map<string, TestMetadata>();
          prev.forEach((t) => map.set(t.id, t));
          loadedCustomTests.forEach((t) => {
            const existing = map.get(t.id);
            if (!existing || (t.updatedAt || 0) >= (existing.updatedAt || 0)) {
              map.set(t.id, t);
            }
          });
          return Array.from(map.values());
        });
        const qMap: Record<string, Question[]> = {};
        loadedCustomTests.forEach((t) => {
          if (t.questions && t.questions.length > 0) {
            qMap[t.id] = t.questions;
          }
        });
        setCustomQuestionsMap((prev) => ({ ...prev, ...qMap }));
      },
      (err) => {
        console.warn('Firestore custom tests subscription notice:', err);
      }
    );

    const unsubDeleted = subscribeToDeletedTestIds((ids) => {
      setDeletedTestIds(ids);
      try {
        localStorage.setItem('langcert_deleted_test_ids', JSON.stringify(ids));
      } catch {
        // Ignore
      }
    });

    const unsubOrder = subscribeToExamOrderConfig((cfg) => {
      setExamOrderConfig(cfg);
    });

    return () => {
      unsubCustom();
      unsubDeleted();
      unsubOrder();
    };
  }, []);

  const inProgressStorageKey = `langcert_in_progress_map_${currentUser?.uid || 'guest'}`;

  // Track whether the user dismissed the reload recovery banner during this browser session
  const RECOVERY_BANNER_DISMISSED_KEY = 'vstep_dismissed_recovery_banner_v1';
  const [dismissedRecoveryBanner, setDismissedRecoveryBanner] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem(RECOVERY_BANNER_DISMISSED_KEY) === '1'
      );
    } catch {
      return false;
    }
  });
  const handleDismissRecoveryBanner = useCallback(() => {
    setDismissedRecoveryBanner(true);
    try {
      window.sessionStorage.setItem(RECOVERY_BANNER_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage error
    }
  }, []);

  const prevDraftUidRef = useRef<string | null>(null);

  const isDraftOwnedByUser = useCallback(
    (draft: InProgressAttempt | null | undefined, expectedUid: string): draft is InProgressAttempt => {
      if (!draft || !draft.testId) return false;
      if (draft.userId && draft.userId !== expectedUid) return false;
      return true;
    },
    []
  );

  // Load user's completed attempts & in-progress attempts strictly scoped to currentUser.uid.
  // On logout or account switch, immediately clear previous account's inProgressMap & scores from state.
  useEffect(() => {
    const nextUid = currentUser?.uid || null;
    const switchedOrLoggedOut = prevDraftUidRef.current !== null && prevDraftUidRef.current !== nextUid;
    prevDraftUidRef.current = nextUid;

    setInProgressMap({});
    setCompletedScoresMap({});
    setTestAttemptSummariesMap({});

    if (switchedOrLoggedOut) {
      try {
        window.sessionStorage.removeItem(RECOVERY_BANNER_DISMISSED_KEY);
      } catch {
        // Ignore
      }
      setDismissedRecoveryBanner(false);
    }

    if (!currentUser) {
      return;
    }

    let cancelled = false;
    const activeUid = currentUser.uid;
    const userMapKey = `langcert_in_progress_map_${activeUid}`;
    const clearedMap = getClearedInProgressTimestamps(activeUid);
    const localUserMap: Record<string, InProgressAttempt> = {};
    try {
      const rawUserMap = localStorage.getItem(userMapKey);
      if (rawUserMap) {
        const parsed = JSON.parse(rawUserMap);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed as Record<string, InProgressAttempt>).forEach(([tId, draft]) => {
            if (isDraftOwnedByUser(draft, activeUid) && (draft.savedAt || 0) > (clearedMap[tId] || 0)) {
              localUserMap[tId] = { ...draft, userId: draft.userId || activeUid };
            }
          });
          setInProgressMap(localUserMap);
        }
      }
    } catch {
      // Ignore
    }

    Promise.all([
      fetchUserAttempts(activeUid).catch(() => [] as UserExamAttempt[]),
      fetchUserInProgressMap(activeUid).catch(() => ({} as Record<string, InProgressAttempt>)),
    ]).then(([attempts, remoteMap]) => {
      if (cancelled) return;
      const scores: Record<string, number> = {};
      const summaries: Record<string, TestAttemptCardSummary> = {};
      const latestCompletedAtByTest: Record<string, number> = {};
      attempts.forEach((a) => {
        if (!summaries[a.testId]) {
          summaries[a.testId] = {
            mockAttemptCount: 0,
            mockBestBand: 0,
            mockBestCorrect: 0,
            mockTotalQuestions: 75,
            practiceAttemptCount: 0,
          };
        }
        const entry = summaries[a.testId];
        if (isEligibleFullMockExamAttempt(a)) {
          const band = computeAttemptVstepBand(a);
          entry.mockAttemptCount += 1;
          if (band > (entry.mockBestBand || 0)) {
            entry.mockBestBand = band;
          }
          if ((a.score || 0) >= (entry.mockBestCorrect || 0)) {
            entry.mockBestCorrect = a.score || 0;
            entry.mockTotalQuestions = a.totalQuestions || 75;
          }
          if (scores[a.testId] === undefined || a.score > scores[a.testId]) {
            scores[a.testId] = a.score;
          }
        } else {
          entry.practiceAttemptCount += 1;
          const pTotal = getEffectiveAttemptTotalQuestions(a);
          const completedAt = a.completedAt || 0;
          const shouldReplaceLatest =
            entry.latestPracticeCompletedAt === undefined ||
            completedAt >= entry.latestPracticeCompletedAt ||
            ((entry.latestPracticeTotal || 0) === 0 && pTotal > 0);
          if (shouldReplaceLatest) {
            entry.latestPracticeScore = a.score || 0;
            entry.latestPracticeTotal = pTotal;
            entry.latestPracticeCompletedAt = completedAt;
          }
        }
        if ((a.completedAt || 0) > (latestCompletedAtByTest[a.testId] || 0)) {
          latestCompletedAtByTest[a.testId] = a.completedAt || 0;
        }
      });
      setCompletedScoresMap(scores);
      setTestAttemptSummariesMap(summaries);
      syncStreakWithCloudAndAttempts(currentUser.uid, attempts).catch(() => {});

      const latestClearedMap = getClearedInProgressTimestamps(currentUser.uid);
      setInProgressMap(() => {
        const merged: Record<string, InProgressAttempt> = {};

        // Merge local and remote drafts, keeping the newer one
        const allTestIds = new Set([
          ...Object.keys(localUserMap),
          ...Object.keys(remoteMap),
        ]);

        allTestIds.forEach((tId) => {
          const lAttempt = localUserMap[tId];
          const rAttempt = remoteMap[tId];
          let candidate: InProgressAttempt | undefined = lAttempt;
          if (rAttempt && (!lAttempt || (rAttempt.savedAt || 0) >= (lAttempt.savedAt || 0))) {
            // Preserve local base64 audio or highlights if remote was trimmed for Firestore size
            candidate = {
              ...lAttempt,
              ...rAttempt,
              speakingSubmission:
                lAttempt?.speakingSubmission?.part1AudioDataUrl ||
                lAttempt?.speakingSubmission?.part2AudioDataUrl ||
                lAttempt?.speakingSubmission?.part3AudioDataUrl
                  ? {
                      ...EMPTY_SPEAKING_SUBMISSION,
                      ...lAttempt.speakingSubmission,
                      ...rAttempt.speakingSubmission,
                      part1AudioDataUrl:
                        rAttempt.speakingSubmission?.part1AudioDataUrl ||
                        lAttempt.speakingSubmission?.part1AudioDataUrl,
                      part2AudioDataUrl:
                        rAttempt.speakingSubmission?.part2AudioDataUrl ||
                        lAttempt.speakingSubmission?.part2AudioDataUrl,
                      part3AudioDataUrl:
                        rAttempt.speakingSubmission?.part3AudioDataUrl ||
                        lAttempt.speakingSubmission?.part3AudioDataUrl,
                    }
                  : rAttempt.speakingSubmission,
            };
          }

          if (!isDraftOwnedByUser(candidate, activeUid)) return;
          const savedAt = candidate.savedAt || 0;
          const clearedAt = latestClearedMap[tId] || 0;
          const completedAt = latestCompletedAtByTest[tId] || 0;

          // Discard ghost drafts that are older than a completed submission or explicit restart
          if (savedAt <= clearedAt || (completedAt > 0 && savedAt <= completedAt + 5000)) {
            try {
              localStorage.removeItem(`langcert_inprogress_${activeUid}_${tId}`);
            } catch {
              // Ignore
            }
            if (rAttempt) {
              clearInProgressAttemptFromFirestore(activeUid, tId).catch(() => {});
            }
            return;
          }

          merged[tId] = { ...candidate, userId: activeUid };
        });

        try {
          localStorage.setItem(userMapKey, JSON.stringify(merged));
        } catch {
          // Ignore
        }

        // Backfill the newest active local draft to Firestore if it hasn't been synced yet
        const entries = Object.values(merged);
        if (entries.length > 0) {
          const latestDraft = entries.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
          if (latestDraft && latestDraft.testId) {
            const remoteSavedAt = remoteMap[latestDraft.testId]?.savedAt || 0;
            if ((latestDraft.savedAt || 0) > remoteSavedAt) {
              saveInProgressAttemptToFirestore(activeUid, latestDraft).catch(() => {});
            }
          }
        }
        return merged;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [currentUser, isDraftOwnedByUser]);

  // Listen to global Firestore write error events and surface a visible toast instead of failing silently
  useEffect(() => {
    const handleFirestoreErr = (ev: Event) => {
      const detail = (ev as CustomEvent<{ path?: string; code?: string; message?: string }>).detail;
      if (!detail?.message) return;
      setFirestoreToast({
        type: 'error',
        message: `Lỗi đồng bộ dữ liệu (${detail.code || 'firestore'}): ${detail.message}`,
      });
    };
    window.addEventListener(FIRESTORE_ERROR_EVENT, handleFirestoreErr as EventListener);
    return () => {
      window.removeEventListener(FIRESTORE_ERROR_EVENT, handleFirestoreErr as EventListener);
    };
  }, []);

  // Auto-dismiss Firestore toast after 7 seconds
  useEffect(() => {
    if (!firestoreToast) return;
    const t = window.setTimeout(() => setFirestoreToast(null), 7000);
    return () => window.clearTimeout(t);
  }, [firestoreToast]);

  // Auto-flush any locally queued unsynced exam submissions & failed Speaking audio recordings on boot, auth login, and network reconnect
  useEffect(() => {
    const runQueueFlush = async () => {
      const queued = getPendingSubmissionQueue();
      if (queued.length > 0) {
        const res = await flushPendingSubmissionQueue(currentUser?.uid);
        if (res.synced > 0) {
          setFirestoreToast({
            type: 'success',
            message: `Đã gửi ${res.synced} bài nộp chưa gửi được trước đó`,
          });
        }
        if (currentUser?.uid && res.claimableGuestItems.length > 0) {
          setPendingGuestClaimItems(res.claimableGuestItems);
        } else if (!currentUser?.uid) {
          setPendingGuestClaimItems([]);
        }
      } else {
        setPendingGuestClaimItems([]);
      }

      if (currentUser?.uid) {
        const audioRes = await retryPendingSpeakingAudiosForUser(currentUser.uid);
        if (audioRes.uploaded > 0) {
          const currentActiveId = activeAttemptIdRef.current;
          if (currentActiveId && audioRes.updatedByAttempt[currentActiveId]) {
            const patch = audioRes.updatedByAttempt[currentActiveId];
            setSpeakingSubmission((prev) => ({
              ...prev,
              ...(patch.uploadedUrls[1] ? { part1AudioUrl: patch.uploadedUrls[1] } : {}),
              ...(patch.uploadedUrls[2] ? { part2AudioUrl: patch.uploadedUrls[2] } : {}),
              ...(patch.uploadedUrls[3] ? { part3AudioUrl: patch.uploadedUrls[3] } : {}),
            }));
            setSpeakingAudioUploadFailed(patch.remainingFailedParts);
          }
          setFirestoreToast({
            type: 'success',
            message: `Đã tự động tải lên ${audioRes.uploaded} file ghi âm Speaking đang chờ và cập nhật vào bài làm.`,
          });
        }
      }
    };

    runQueueFlush();
    const handleOnline = () => {
      runQueueFlush();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [currentUser?.uid]);

  const handleResolveGuestClaimDecision = useCallback(
    async (decision: 'claim' | 'keep_guest') => {
      const targetItem = pendingGuestClaimItems[0];
      if (!targetItem || isResolvingGuestClaim) return;

      setIsResolvingGuestClaim(true);
      try {
        const res = await resolvePendingGuestSubmissionClaim(
          targetItem.attempt.attemptId,
          decision,
          currentUser?.uid
        );
        setPendingGuestClaimItems((prev) =>
          prev.filter((item) => item.attempt.attemptId !== targetItem.attempt.attemptId)
        );
        if (res.savedToCloud) {
          setFirestoreToast({
            type: 'success',
            message:
              res.decision === 'claim'
                ? 'Đã gửi 1 bài nộp chưa gửi được trước đó'
                : 'Đã gửi bài thi làm khi chưa đăng nhập ở chế độ khách.',
          });
        } else if (res.errorMessage) {
          setFirestoreToast({
            type: 'info',
            message:
              res.decision === 'claim'
                ? 'Chưa có mạng — bài thi đã được gắn vào tài khoản của bạn và sẽ tự gửi lại khi có mạng.'
                : 'Chưa có mạng — bài thi sẽ tự gửi ở chế độ khách khi có mạng.',
          });
        }
      } finally {
        setIsResolvingGuestClaim(false);
      }
    },
    [pendingGuestClaimItems, isResolvingGuestClaim, currentUser?.uid]
  );

  // Keep a mutable ref of rapidly changing timer/navigation state so auto-save never re-triggers on 1-second clock ticks
  const liveSessionMetricsRef = useRef({
    timeRemainingSeconds,
    elapsedSeconds,
    totalPausedSeconds,
    currentGroupIndex,
    activeQuestionId,
  });
  useEffect(() => {
    liveSessionMetricsRef.current = {
      timeRemainingSeconds,
      elapsedSeconds,
      totalPausedSeconds,
      currentGroupIndex,
      activeQuestionId,
    };
  }, [
    timeRemainingSeconds,
    elapsedSeconds,
    totalPausedSeconds,
    currentGroupIndex,
    activeQuestionId,
  ]);

  // Build current InProgressAttempt snapshot helper without depending on 1-second timer state
  const buildInProgressSnapshot = useCallback((): InProgressAttempt => {
    const metrics = liveSessionMetricsRef.current;
    const matchedTest =
      customTests.find((t) => t.id === selectedTestId) ||
      TESTS_LIST.find((t) => t.id === selectedTestId);
    return {
      userId: currentUser?.uid || 'guest',
      testId: selectedTestId,
      testTitle: matchedTest?.title || 'Đề thi VSTEP',
      mode: examMode,
      sessionModeLocked: sessionModeLocked && initialSessionModeRef.current === examMode,
      selectedParts: selectedPartsForSession,
      answers,
      flagged,
      writingSubmission,
      speakingSubmission,
      userHighlights: userHighlights.length > 0 ? userHighlights : undefined,
      eliminatedOptions:
        Object.keys(eliminatedOptions).length > 0 ? eliminatedOptions : undefined,
      scratchpadNotes: Object.values(scratchpadNotes).some((v) => v && v.trim().length > 0)
        ? scratchpadNotes
        : undefined,
      timeRemainingSeconds: metrics.timeRemainingSeconds,
      elapsedSeconds: metrics.elapsedSeconds,
      totalPausedSeconds: metrics.totalPausedSeconds,
      currentGroupIndex: metrics.currentGroupIndex,
      activeQuestionId: metrics.activeQuestionId,
      savedAt: Date.now(),
    };
  }, [
    currentUser?.uid,
    selectedTestId,
    customTests,
    examMode,
    sessionModeLocked,
    selectedPartsForSession,
    answers,
    flagged,
    writingSubmission,
    speakingSubmission,
    userHighlights,
    eliminatedOptions,
    scratchpadNotes,
  ]);

  // Track last cloud sync timestamp so Firestore writes are throttled to at most once every 45 seconds
  const lastCloudSyncAtRef = useRef<number>(0);
  const pendingCloudSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Helper to check if current exam session has any meaningful user progress worth saving
  const hasAnyExamProgress = useMemo(() => {
    const hasAnsweredAny = Object.values(answers).some((v) => v && v.trim().length > 0);
    const hasFlaggedAny = Object.values(flagged).some(Boolean);
    const hasWritingAny =
      writingSubmission.task1Text.trim().length > 0 ||
      writingSubmission.task2Text.trim().length > 0;
    const hasSpeakingAny =
      speakingSubmission.part1Text.trim().length > 0 ||
      speakingSubmission.part2Text.trim().length > 0 ||
      speakingSubmission.part3Text.trim().length > 0 ||
      Boolean(speakingSubmission.part1AudioDataUrl) ||
      Boolean(speakingSubmission.part2AudioDataUrl) ||
      Boolean(speakingSubmission.part3AudioDataUrl);
    const hasHighlightsAny = userHighlights.length > 0;
    const hasEliminatedAny = Object.values(eliminatedOptions).some((arr) => arr && arr.length > 0);
    const hasScratchpadAny = Object.values(scratchpadNotes).some((v) => v && v.trim().length > 0);

    return (
      hasAnsweredAny ||
      hasFlaggedAny ||
      hasWritingAny ||
      hasSpeakingAny ||
      hasHighlightsAny ||
      hasEliminatedAny ||
      hasScratchpadAny
    );
  }, [
    answers,
    flagged,
    writingSubmission,
    speakingSubmission,
    userHighlights,
    eliminatedOptions,
    scratchpadNotes,
  ]);

  // Helper to execute Cloud Firestore sync and update status indicators (guarded against redundant state updates)
  const syncSnapshotToCloud = useCallback(
    async (snap: InProgressAttempt) => {
      if (!currentUser || !navigator.onLine) {
        setCloudSyncStatus((prev) => (prev === 'offline_saved' ? prev : 'offline_saved'));
        return;
      }
      setCloudSyncStatus((prev) => (prev === 'syncing_cloud' ? prev : 'syncing_cloud'));
      lastCloudSyncAtRef.current = Date.now();
      const ok = await saveInProgressAttemptToFirestore(currentUser.uid, snap);
      const timeStr = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      if (ok) {
        setCloudSyncStatus((prev) => (prev === 'synced_cloud' ? prev : 'synced_cloud'));
        const nextText = `Cloud ${timeStr}`;
        setLastSavedText((prev) => (prev === nextText ? prev : nextText));
      } else {
        setCloudSyncStatus((prev) => (prev === 'sync_error' ? prev : 'sync_error'));
        const nextText = `Lưu máy ${timeStr}`;
        setLastSavedText((prev) => (prev === nextText ? prev : nextText));
      }
    },
    [currentUser]
  );

  // Keep stable refs to snapshot builder and cloud syncer so the autosave effect never re-runs on callback identity changes
  const buildInProgressSnapshotRef = useRef(buildInProgressSnapshot);
  buildInProgressSnapshotRef.current = buildInProgressSnapshot;
  const syncSnapshotToCloudRef = useRef(syncSnapshotToCloud);
  syncSnapshotToCloudRef.current = syncSnapshotToCloud;

  // Synchronous emergency exam snapshot saver (used before ErrorBoundary fallback, vite:preloadError, or SW reload)
  const persistExamSnapshotSynchronously = useCallback(() => {
    if (currentScreen !== 'exam') return;
    try {
      const snap = buildInProgressSnapshotRef.current();
      const uidPrefix = currentUser?.uid || 'guest';
      const hasWritingAny =
        snap.writingSubmission &&
        (snap.writingSubmission.task1Text.trim().length > 0 ||
          snap.writingSubmission.task2Text.trim().length > 0);
      const hasSpeakingAny =
        snap.speakingSubmission &&
        (snap.speakingSubmission.part1Text.trim().length > 0 ||
          snap.speakingSubmission.part2Text.trim().length > 0 ||
          snap.speakingSubmission.part3Text.trim().length > 0 ||
          Boolean(snap.speakingSubmission.part1AudioDataUrl) ||
          Boolean(snap.speakingSubmission.part2AudioDataUrl) ||
          Boolean(snap.speakingSubmission.part3AudioDataUrl));

      if (hasWritingAny && snap.writingSubmission) {
        localStorage.setItem(
          `langcert_writing_draft_${uidPrefix}_${selectedTestId}`,
          JSON.stringify(snap.writingSubmission)
        );
      }
      if (hasSpeakingAny && snap.speakingSubmission) {
        localStorage.setItem(
          `langcert_speaking_draft_${uidPrefix}_${selectedTestId}`,
          JSON.stringify(snap.speakingSubmission)
        );
      }
      localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
      localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
      const rawMap = localStorage.getItem(inProgressStorageKey);
      const parsedMap = rawMap ? JSON.parse(rawMap) : {};
      parsedMap[selectedTestId] = snap;
      localStorage.setItem(inProgressStorageKey, JSON.stringify(parsedMap));
    } catch {
      // Ignore storage quota errors during emergency recovery
    }
  }, [currentScreen, currentUser?.uid, selectedTestId, inProgressStorageKey]);

  useEffect(() => {
    if (currentScreen === 'exam') {
      registerExamEmergencySnapshotSaver(persistExamSnapshotSynchronously);
      return () => {
        registerExamEmergencySnapshotSaver(null);
      };
    }
    registerExamEmergencySnapshotSaver(null);
    return undefined;
  }, [currentScreen, persistExamSnapshotSynchronously]);

  // Service Worker update notification (never auto-reloads, especially during an active exam)
  const [swUpdateAvailable, setSwUpdateAvailable] = useState<boolean>(() =>
    Boolean((window as unknown as { __vstepSwUpdateAvailable?: boolean }).__vstepSwUpdateAvailable)
  );
  useEffect(() => {
    const handleSwUpdate = () => setSwUpdateAvailable(true);
    window.addEventListener('vstep:sw-update-available', handleSwUpdate);
    return () => {
      window.removeEventListener('vstep:sw-update-available', handleSwUpdate);
    };
  }, []);

  // 2-Tier Smart Auto-Save:
  // Tier 1 (Local): Debounced 1000ms localStorage backup (never synchronous inside render/typing path, never triggers redundant parent map re-renders)
  // Tier 2 (Cloud): Throttled Firestore backup at most once every 45 seconds when changes occur
  useEffect(() => {
    if (currentScreen !== 'exam') return;
    if (!hasAnyExamProgress) return;

    const uidPrefix = currentUser?.uid || 'guest';

    const debounceTimer = setTimeout(() => {
      const snap = buildInProgressSnapshotRef.current();
      const hasWritingAny =
        snap.writingSubmission &&
        (snap.writingSubmission.task1Text.trim().length > 0 ||
          snap.writingSubmission.task2Text.trim().length > 0);
      const hasSpeakingAny =
        snap.speakingSubmission &&
        (snap.speakingSubmission.part1Text.trim().length > 0 ||
          snap.speakingSubmission.part2Text.trim().length > 0 ||
          snap.speakingSubmission.part3Text.trim().length > 0 ||
          Boolean(snap.speakingSubmission.part1AudioDataUrl) ||
          Boolean(snap.speakingSubmission.part2AudioDataUrl) ||
          Boolean(snap.speakingSubmission.part3AudioDataUrl));

      try {
        if (hasWritingAny && snap.writingSubmission) {
          localStorage.setItem(
            `langcert_writing_draft_${uidPrefix}_${selectedTestId}`,
            JSON.stringify(snap.writingSubmission)
          );
        }
        if (hasSpeakingAny && snap.speakingSubmission) {
          localStorage.setItem(
            `langcert_speaking_draft_${uidPrefix}_${selectedTestId}`,
            JSON.stringify(snap.speakingSubmission)
          );
        }

        localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
        localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
        const rawMap = localStorage.getItem(inProgressStorageKey);
        const parsedMap = rawMap ? JSON.parse(rawMap) : {};
        parsedMap[selectedTestId] = snap;
        localStorage.setItem(inProgressStorageKey, JSON.stringify(parsedMap));
      } catch {
        // Ignore storage quota errors
      }

      const nowStr = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const nextSavedLabel = `Lưu máy ${nowStr}`;
      setLastSavedText((prev) => (prev === nextSavedLabel ? prev : nextSavedLabel));

      if (currentUser && isOnline) {
        const CLOUD_THROTTLE_MS = 45000;
        const elapsedSinceLastCloud = Date.now() - lastCloudSyncAtRef.current;

        if (elapsedSinceLastCloud >= CLOUD_THROTTLE_MS) {
          if (pendingCloudSyncTimerRef.current) {
            clearTimeout(pendingCloudSyncTimerRef.current);
            pendingCloudSyncTimerRef.current = null;
          }
          syncSnapshotToCloudRef.current(snap);
        } else {
          setCloudSyncStatus((prev) => (prev === 'synced_cloud' ? prev : 'synced_cloud'));
          if (!pendingCloudSyncTimerRef.current) {
            const remainingWait = Math.max(4000, CLOUD_THROTTLE_MS - elapsedSinceLastCloud);
            pendingCloudSyncTimerRef.current = setTimeout(() => {
              pendingCloudSyncTimerRef.current = null;
              const latestSnap = buildInProgressSnapshotRef.current();
              syncSnapshotToCloudRef.current(latestSnap);
            }, remainingWait);
          }
        }
      } else {
        setCloudSyncStatus((prev) => (prev === 'offline_saved' ? prev : 'offline_saved'));
      }
    }, 1000);

    return () => clearTimeout(debounceTimer);
  }, [
    currentScreen,
    selectedTestId,
    currentGroupIndex,
    hasAnyExamProgress,
    answers,
    flagged,
    writingSubmission,
    speakingSubmission,
    userHighlights,
    eliminatedOptions,
    scratchpadNotes,
    currentUser,
    isOnline,
    inProgressStorageKey,
  ]);

  // Immediate flush helper: bypasses throttle when student switches sections, hides tab, reloads (beforeunload), or clicks manual sync
  const flushInProgressToCloudImmediately = useCallback(() => {
    if (currentScreen !== 'exam') return;
    if (!hasAnyExamProgress) return;

    if (pendingCloudSyncTimerRef.current) {
      clearTimeout(pendingCloudSyncTimerRef.current);
      pendingCloudSyncTimerRef.current = null;
    }

    const snap = buildInProgressSnapshot();
    const uidPrefix = currentUser?.uid || 'guest';
    try {
      localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
      localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
      const rawMap = localStorage.getItem(inProgressStorageKey);
      const parsedMap = rawMap ? JSON.parse(rawMap) : {};
      parsedMap[selectedTestId] = snap;
      localStorage.setItem(inProgressStorageKey, JSON.stringify(parsedMap));
    } catch {
      // Ignore
    }

    setInProgressMap((prev) => ({
      ...prev,
      [selectedTestId]: snap,
    }));

    syncSnapshotToCloud(snap);
  }, [
    currentScreen,
    hasAnyExamProgress,
    buildInProgressSnapshot,
    currentUser,
    selectedTestId,
    inProgressStorageKey,
    syncSnapshotToCloud,
  ]);

  // Manual 1-click Force Cloud Sync from ExamHeader
  const handleForceCloudSync = useCallback(() => {
    if (currentScreen !== 'exam') return;
    const snap = buildInProgressSnapshot();
    const uidPrefix = currentUser?.uid || 'guest';
    try {
      localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
      localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
      const rawMap = localStorage.getItem(inProgressStorageKey);
      const parsedMap = rawMap ? JSON.parse(rawMap) : {};
      parsedMap[selectedTestId] = snap;
      localStorage.setItem(inProgressStorageKey, JSON.stringify(parsedMap));
    } catch {
      // Ignore
    }
    setInProgressMap((prev) => ({
      ...prev,
      [selectedTestId]: snap,
    }));
    syncSnapshotToCloud(snap);
  }, [
    currentScreen,
    buildInProgressSnapshot,
    currentUser,
    selectedTestId,
    inProgressStorageKey,
    syncSnapshotToCloud,
  ]);

  // Append selected quote from passage/question directly into the Scratchpad for the active skill
  const handleAppendToScratchpad = useCallback(
    (snippet: string, sectionKey?: string) => {
      const targetKey = (
        sectionKey && ['LISTENING', 'READING', 'WRITING', 'SPEAKING', 'GENERAL'].includes(sectionKey)
          ? sectionKey
          : 'GENERAL'
      ) as keyof ExamScratchpadNotesMap;
      setScratchpadNotes((prev) => {
        const existing = prev[targetKey] || '';
        const separator = existing.trim().length > 0 ? '\n' : '';
        return {
          ...prev,
          [targetKey]: `${existing}${separator}• "${snippet.trim()}"`,
        };
      });
      setIsScratchpadOpen(true);
    },
    []
  );

  // Total badge count for Scratchpad button in ExamHeader (non-empty note tabs + highlight count)
  const scratchpadBadgeCount = useMemo(() => {
    const noteTabsWithContent = Object.values(scratchpadNotes).filter(
      (v) => v && v.trim().length > 0
    ).length;
    return noteTabsWithContent + userHighlights.length;
  }, [scratchpadNotes, userHighlights.length]);

  // Toggle Fullscreen helper
  const handleToggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Ignore fullscreen restriction in embedded frames
    }
  }, []);

  // Track Fullscreen changes and Tab-Switch Proctoring during active Exam
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Flush to Cloud Firestore & LocalStorage immediately when tab is hidden, reloaded (beforeunload), or page is closed during an active exam
  // Also enforce Tab-Switch Proctoring Alert when in Exam mode with strictExamMode enabled
  useEffect(() => {
    if (currentScreen !== 'exam') return;
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        flushInProgressToCloudImmediately();
        if (examMode === 'exam' && strictExamMode && !isPaused && !isSubmitModalOpen) {
          setTabSwitchCount((prev) => prev + 1);
          setIsTabWarningModalOpen(true);
          try {
            const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = 'sawtooth';
              osc.frequency.setValueAtTime(520, ctx.currentTime);
              gain.gain.setValueAtTime(0.15, ctx.currentTime);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              osc.stop(ctx.currentTime + 0.35);
              setTimeout(() => ctx.close().catch(() => {}), 500);
            }
          } catch {
            // Ignore audio error
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', flushInProgressToCloudImmediately);
    window.addEventListener('beforeunload', flushInProgressToCloudImmediately);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      window.removeEventListener('pagehide', flushInProgressToCloudImmediately);
      window.removeEventListener('beforeunload', flushInProgressToCloudImmediately);
    };
  }, [currentScreen, flushInProgressToCloudImmediately, examMode, strictExamMode, isPaused, isSubmitModalOpen]);

  // Combined tests list excluding deletedTestIds, sorted by Admin Cloud order & natural title order
  const allTests = useMemo(() => {
    const deletedSet = new Set(deletedTestIds);
    const customMap = new Map(customTests.map((t) => [t.id, t]));
    const mergedDefaults = TESTS_LIST.map((defTest) => {
      if (customMap.has(defTest.id)) {
        const override = customMap.get(defTest.id)!;
        customMap.delete(defTest.id);
        return override;
      }
      return defTest;
    });
    const remainingCustom = Array.from(customMap.values());
    const rawList = [...remainingCustom, ...mergedDefaults].filter((t) => !deletedSet.has(t.id));
    return sortTestsList(rawList, examOrderConfig, 'custom');
  }, [customTests, deletedTestIds, examOrderConfig]);

  // Role-filtered tests: Only Teachers and Admins can see Draft exams (status === 'draft' or categoryTag === 'Đề Nháp')
  const visibleTests = useMemo(() => {
    if (canManageExams) {
      return allTests;
    }
    return allTests.filter((t) => !isDraftTest(t));
  }, [allTests, canManageExams]);

  // Lazily loaded built-in test-1 questions (only downloaded when opening test-1)
  const [test1Questions, setTest1Questions] = useState<Question[]>(
    () => getCachedTest1Questions() || []
  );

  useEffect(() => {
    const needsTest1 =
      (currentScreen === 'exam' || currentScreen === 'results') &&
      !customQuestionsMap[selectedTestId] &&
      test1Questions.length === 0;
    if (!needsTest1) return;
    let cancelled = false;
    loadTest1Questions()
      .then((qs) => {
        if (!cancelled) setTest1Questions(qs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentScreen, selectedTestId, customQuestionsMap, test1Questions.length]);

  // Current active test questions
  const activeExamQuestions = useMemo(() => {
    if (customQuestionsMap[selectedTestId]) {
      return customQuestionsMap[selectedTestId];
    }
    return test1Questions;
  }, [selectedTestId, customQuestionsMap, test1Questions]);

  // Active test metadata
  const activeTestMetadata = useMemo(() => {
    return allTests.find((t) => t.id === selectedTestId) || TESTS_LIST[0];
  }, [allTests, selectedTestId]);

  // Active question groups filtered by selectedPartsForSession
  const activeQuestionGroups = useMemo((): QuestionGroup[] => {
    const partSet = new Set(selectedPartsForSession);
    const hasAnyListening = ['L1', 'L2', 'L3'].some((k) => partSet.has(k));
    const hasAnyReading = ['R1', 'R2', 'R3', 'R4'].some((k) => partSet.has(k));
    const hasAnyWriting = partSet.has('W1') || partSet.has('W2');
    const hasAnySpeaking = ['S1', 'S2', 'S3'].some((k) => partSet.has(k));

    const groups: QuestionGroup[] = [];

    if (hasAnyListening) {
      groups.push(QUESTION_GROUPS[0]); // Listening intro
      QUESTION_GROUPS.forEach((g) => {
        if (g.type === 'questions' && g.section === 'LISTENING' && g.partKey && partSet.has(g.partKey)) {
          groups.push(g);
        }
      });
    }

    if (hasAnyReading) {
      if (hasAnyListening) {
        const readingIntro = QUESTION_GROUPS.find((g) => g.partKey === 'R_INTRO');
        if (readingIntro) groups.push(readingIntro);
      }
      QUESTION_GROUPS.forEach((g) => {
        if (g.type === 'questions' && g.section === 'READING' && g.partKey && partSet.has(g.partKey)) {
          groups.push(g);
        }
      });
    }

    if (hasAnyWriting) {
      const wSelected: string[] = [];
      if (partSet.has('W1')) wSelected.push('Task 1');
      if (partSet.has('W2')) wSelected.push('Task 2');
      const wMinutes = (partSet.has('W1') ? 20 : 0) + (partSet.has('W2') ? 40 : 0);
      if (hasAnyListening || hasAnyReading) {
        groups.push({
          type: 'transition',
          section: 'WRITING',
          partKey: 'W_INTRO',
          rangeLabel: 'Transition to Writing',
          instructionText: `SKILL 3: WRITING (${wSelected.length} ${wSelected.length === 1 ? 'Task' : 'Tasks'} · ${wMinutes} Minutes)`,
        });
      }
      groups.push({
        type: 'writing',
        section: 'WRITING',
        partKey: 'W',
        rangeLabel: `Writing ${wSelected.join(' & ')}`,
        instructionText:
          wSelected.length === 2
            ? 'VSTEP B1-B2-C1 Writing Section (Task 1: ≥120 words · Task 2: ≥250 words)'
            : partSet.has('W1')
            ? 'VSTEP Writing Task 1 (Letter/Email · 20 phút · ≥120 words)'
            : 'VSTEP Writing Task 2 (Essay · 40 phút · ≥250 words)',
      });
    }

    if (hasAnySpeaking) {
      const sSelected: string[] = [];
      if (partSet.has('S1')) sSelected.push('Part 1');
      if (partSet.has('S2')) sSelected.push('Part 2');
      if (partSet.has('S3')) sSelected.push('Part 3');
      const sMinutes =
        (partSet.has('S1') ? 3 : 0) +
        (partSet.has('S2') ? 4 : 0) +
        (partSet.has('S3') ? 5 : 0);
      if (hasAnyListening || hasAnyReading || hasAnyWriting) {
        groups.push({
          type: 'transition',
          section: 'SPEAKING',
          partKey: 'S_INTRO',
          rangeLabel: 'Transition to Speaking',
          instructionText: `SKILL 4: SPEAKING (${sSelected.length} ${sSelected.length === 1 ? 'Part' : 'Parts'} · ${sMinutes} Minutes)`,
        });
      }
      groups.push({
        type: 'speaking',
        section: 'SPEAKING',
        partKey: 'S',
        rangeLabel: `Speaking ${sSelected.join(', ')}`,
        instructionText:
          sSelected.length === 3
            ? 'VSTEP B1-B2-C1 Speaking Section (Part 1: 3m · Part 2: 4m · Part 3: 5m)'
            : `VSTEP Speaking Section (${sSelected.join(', ')} · ${sMinutes} phút)`,
      });
    }

    return groups.length > 0 ? groups : QUESTION_GROUPS;
  }, [selectedPartsForSession]);

  // Current Group & Questions
  const currentGroup = activeQuestionGroups[currentGroupIndex] || activeQuestionGroups[0];

  // Preload lazy exam stage chunks while user is on Pre-Start modal or Section Transition intro
  // so clicking Start/Continue opens the first question immediately without a ~12s loading delay
  useEffect(() => {
    if (preStartModalOpen) {
      loadQuestionStage().catch(() => {});
      return;
    }
    if (currentScreen !== 'exam') return;
    if (currentGroup.type === 'transition') {
      if (currentGroup.section === 'LISTENING' || currentGroup.section === 'READING') {
        loadQuestionStage().catch(() => {});
      } else if (currentGroup.section === 'WRITING') {
        loadWritingSectionStage().catch(() => {});
      } else if (currentGroup.section === 'SPEAKING') {
        loadSpeakingSectionStage().catch(() => {});
      }
    }
  }, [preStartModalOpen, currentScreen, currentGroup.type, currentGroup.section]);

  // Automatically configure & auto-play Real Listening Audio (with Canonical Cloud/Server/IDB Discovery + en-US TTS Script Fallback)
  useEffect(() => {
    if (currentScreen !== 'exam') return;

    if (currentGroup.section !== 'LISTENING') {
      if (examAudioManager.isPlaying()) {
        examAudioManager.pause();
      }
      setActiveAudioBadgeLabel((prev) => (prev === undefined ? prev : undefined));
      return;
    }

    const activePartNum = currentGroup.partNumber || 1;
    const shouldAutoPlayNow = currentGroup.type === 'questions' && !isPaused;

    // Prepare en-US TTS script fallback for this Listening part in case no MP3 is uploaded yet
    const partListeningQuestions = activeExamQuestions.filter(
      (q) => q.section === 'LISTENING' && q.partNumber === activePartNum
    );
    const seenScripts = new Set<string>();
    const combinedPartScript = partListeningQuestions
      .map((q) => {
        const cleanScript = (q.audioScript || '').trim();
        if (!cleanScript || seenScripts.has(cleanScript)) return '';
        seenScripts.add(cleanScript);
        return cleanScript;
      })
      .filter(Boolean)
      .join('\n\n');
    examAudioManager.setPartScriptFallback(
      combinedPartScript,
      `${selectedTestId}::L${activePartNum}`
    );

    // 1. Temporary Local Fallback for THIS specific Listening Part only (does not touch database audio)
    const localPartOverride = sessionPartAudioOverrides[activePartNum];
    if (localPartOverride) {
      setCustomAudioName((prev) =>
        prev === localPartOverride.fileName ? prev : localPartOverride.fileName
      );
      const localBadge = `Local · Part ${activePartNum}`;
      setActiveAudioBadgeLabel((prev) => (prev === localBadge ? prev : localBadge));
      examAudioManager.setCustomAudioUrl(
        localPartOverride.url,
        localPartOverride.fileName,
        shouldAutoPlayNow
      );
      return;
    }

    // 2. Canonical Exam Part Audio Resolution (Configured URL + External Link Proxy + Auto-Discovery by testId)
    const partKey = `part${activePartNum}` as 'part1' | 'part2' | 'part3' | 'part4';
    const isPerPartMode = activeTestMetadata.audioMode === 'per_part';
    const configuredUrl = isPerPartMode
      ? activeTestMetadata.partAudioUrls?.[partKey] || activeTestMetadata.audioUrl || ''
      : activeTestMetadata.audioUrl || activeTestMetadata.partAudioUrls?.[partKey] || '';
    const configuredFileName = isPerPartMode
      ? activeTestMetadata.partAudioFileNames?.[partKey] || activeTestMetadata.audioFileName
      : activeTestMetadata.audioFileName || activeTestMetadata.partAudioFileNames?.[partKey];

    const defaultBadge = isPerPartMode ? `Audio Part ${activePartNum}` : 'Audio toàn bài';
    const nextAudioName = configuredFileName || defaultBadge;
    setCustomAudioName((prev) => (prev === nextAudioName ? prev : nextAudioName));
    setActiveAudioBadgeLabel((prev) => (prev === defaultBadge ? prev : defaultBadge));

    examAudioManager.loadExamPartAudio({
      testId: selectedTestId,
      partNum: activePartNum,
      audioMode: activeTestMetadata.audioMode || 'single',
      configuredUrl,
      configuredFileName,
      partAudioUrls: activeTestMetadata.partAudioUrls,
      partAudioFileNames: activeTestMetadata.partAudioFileNames,
      autoPlayWhenReady: shouldAutoPlayNow,
      onResolvedLabel: (label) => {
        if (label) {
          setCustomAudioName((prev) => (prev === label ? prev : label));
        }
      },
    });
  }, [
    currentScreen,
    selectedTestId,
    sessionPartAudioOverrides,
    activeTestMetadata,
    activeExamQuestions,
    currentGroup.type,
    currentGroup.section,
    currentGroup.partNumber,
    isPaused,
  ]);

  // Master 1-Second Timer Effect handling Exam Countdown, Practice Elapsed, and Pause Break Clock
  useEffect(() => {
    if (currentScreen !== 'exam') return;

    const timer = setInterval(() => {
      if (isPaused) {
        // While paused: Freeze remaining time & elapsed study time; increment cumulative pause clock
        setTotalPausedSeconds((prev) => prev + 1);
      } else {
        // Active exam/practice: Increment elapsed study time
        setElapsedSeconds((prev) => prev + 1);

        if (isTimedSession) {
          setTimeRemainingSeconds((prev) => {
            if (prev <= 1) {
              setIsSubmitModalOpen(false);
              setIsTimeUpModalOpen(true);
              return 0;
            }
            return prev - 1;
          });
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [currentScreen, isPaused, isTimedSession]);

  const currentQuestions = useMemo(() => {
    if (currentGroup.type !== 'questions' || !currentGroup.startId || !currentGroup.endId) {
      return [];
    }
    return activeExamQuestions.filter(
      (q) => q.id >= currentGroup.startId! && q.id <= currentGroup.endId!
    );
  }, [currentGroup, activeExamQuestions]);

  // All questions belonging to the current Part (so ExamFooter shows full 1..N boxes for the active Part on 1 single row)
  const currentPartQuestionsForFooter = useMemo(() => {
    if (currentGroup.section === 'WRITING' || currentGroup.section === 'SPEAKING') return [];
    const targetPartNum = currentGroup.partNumber || 1;
    return activeExamQuestions.filter(
      (q) => q.section === currentGroup.section && q.partNumber === targetPartNum
    );
  }, [currentGroup, activeExamQuestions]);

  // Filtered MCQ questions belonging ONLY to selectedPartsForSession (e.g., 8 Qs when practicing Listening Part 1 only)
  const sessionMcqQuestions = useMemo(() => {
    const selectedSet = new Set(selectedPartsForSession);
    if (selectedSet.size === 0) return activeExamQuestions;
    return activeExamQuestions.filter((q) => {
      const pCode = `${q.section === 'LISTENING' ? 'L' : 'R'}${q.partNumber}`;
      return selectedSet.has(pCode);
    });
  }, [activeExamQuestions, selectedPartsForSession]);

  // Answered count strictly for active session MCQ questions
  const answeredCount = useMemo(() => {
    return sessionMcqQuestions.filter((q) => (answers[q.id] || '').trim().length > 0).length;
  }, [sessionMcqQuestions, answers]);

  const progressPercent = useMemo(() => {
    const selectedSet = new Set(selectedPartsForSession);
    const activeMcqs = activeExamQuestions.filter((q) => {
      const pCode = `${q.section === 'LISTENING' ? 'L' : 'R'}${q.partNumber}`;
      return selectedSet.size === 0 || selectedSet.has(pCode);
    });
    const completedMcqs = activeMcqs.filter((q) => (answers[q.id] || '').trim().length > 0).length;

    let totalItems = activeMcqs.length;
    let completedItems = completedMcqs;

    if (selectedSet.has('W1')) {
      totalItems += 1;
      if (writingSubmission.task1WordCount > 0 || writingSubmission.task1Text.trim().length > 0) {
        completedItems += 1;
      }
    }
    if (selectedSet.has('W2')) {
      totalItems += 1;
      if (writingSubmission.task2WordCount > 0 || writingSubmission.task2Text.trim().length > 0) {
        completedItems += 1;
      }
    }
    if (selectedSet.has('S1')) {
      totalItems += 1;
      if (
        speakingSubmission.part1WordCount > 0 ||
        speakingSubmission.part1Text.trim().length > 0 ||
        Boolean(speakingSubmission.part1AudioUrl) ||
        Boolean(speakingSubmission.part1AudioDataUrl)
      ) {
        completedItems += 1;
      }
    }
    if (selectedSet.has('S2')) {
      totalItems += 1;
      if (
        speakingSubmission.part2WordCount > 0 ||
        speakingSubmission.part2Text.trim().length > 0 ||
        Boolean(speakingSubmission.part2AudioUrl) ||
        Boolean(speakingSubmission.part2AudioDataUrl)
      ) {
        completedItems += 1;
      }
    }
    if (selectedSet.has('S3')) {
      totalItems += 1;
      if (
        speakingSubmission.part3WordCount > 0 ||
        speakingSubmission.part3Text.trim().length > 0 ||
        Boolean(speakingSubmission.part3AudioUrl) ||
        Boolean(speakingSubmission.part3AudioDataUrl)
      ) {
        completedItems += 1;
      }
    }

    if (totalItems <= 0) return 0;
    return Math.min(100, Math.round((completedItems / totalItems) * 100));
  }, [
    selectedPartsForSession,
    activeExamQuestions,
    answers,
    writingSubmission,
    speakingSubmission,
  ]);

  // Current active prompt audio script
  const activePromptAudioScript = useMemo(() => {
    const q = activeExamQuestions.find((item) => item.id === activeQuestionId);
    return q?.audioScript;
  }, [activeQuestionId, activeExamQuestions]);

  // Stable memoized Writing & Speaking task lists and guarded submission updaters (A1)
  const activeWritingTasks = useMemo(
    () => activeTestMetadata.writingTasks || SAMPLE_B1_WRITING_TASKS,
    [activeTestMetadata.writingTasks]
  );

  const activeSpeakingTasks = useMemo(
    () => activeTestMetadata.speakingTasks || SAMPLE_VSTEP_SPEAKING_TASKS,
    [activeTestMetadata.speakingTasks]
  );

  const handleWritingSubmissionChange = useCallback((next: WritingSubmission) => {
    setWritingSubmission((prev) => {
      if (
        prev.task1Text === next.task1Text &&
        prev.task1WordCount === next.task1WordCount &&
        prev.task2Text === next.task2Text &&
        prev.task2WordCount === next.task2WordCount
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleSpeakingSubmissionChange = useCallback((next: SpeakingSubmission) => {
    setSpeakingSubmission((prev) => {
      if (
        prev.part1Text === next.part1Text &&
        prev.part1WordCount === next.part1WordCount &&
        prev.part1AudioUrl === next.part1AudioUrl &&
        prev.part1AudioDataUrl === next.part1AudioDataUrl &&
        prev.part1DurationSec === next.part1DurationSec &&
        prev.part2Text === next.part2Text &&
        prev.part2WordCount === next.part2WordCount &&
        prev.part2AudioUrl === next.part2AudioUrl &&
        prev.part2AudioDataUrl === next.part2AudioDataUrl &&
        prev.part2DurationSec === next.part2DurationSec &&
        prev.part3Text === next.part3Text &&
        prev.part3WordCount === next.part3WordCount &&
        prev.part3AudioUrl === next.part3AudioUrl &&
        prev.part3AudioDataUrl === next.part3AudioDataUrl &&
        prev.part3DurationSec === next.part3DurationSec
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleOpenSubmitModal = useCallback(() => {
    setIsSubmitModalOpen(true);
  }, []);

  const handlePauseExamRoom = useCallback(() => {
    examAudioManager.pause();
    setIsPaused(true);
  }, []);

  const handleToggleScratchpad = useCallback(() => {
    setIsScratchpadOpen((prev) => !prev);
  }, []);

  const handleOpenShortcutsModal = useCallback(() => {
    setIsShortcutsModalOpen(true);
  }, []);

  const handleToggleKeyboardShortcuts = useCallback(() => {
    setKeyboardShortcutsEnabled((prev) => !prev);
  }, []);

  const handleToggleSummaryDrawer = useCallback(() => {
    setIsSummaryDrawerOpen((prev) => !prev);
  }, []);

  const handleOpenTranscriptPanel = useCallback(() => {
    setScriptToggleCounter((c) => c + 1);
  }, []);

  // Strict Writing Scores based on official VSTEP 4-criteria rubric
  const writingScores = useMemo(() => {
    const hasWriting =
      selectedPartsForSession.includes('W1') || selectedPartsForSession.includes('W2');
    if (!hasWriting) return undefined;

    const strictEval = evaluateWritingStrictRubric(
      writingSubmission,
      activeWritingTasks
    );
    return {
      task1Score: strictEval.task1Score,
      task2Score: strictEval.task2Score,
      task1Score10: strictEval.task1Score10,
      task2Score10: strictEval.task2Score10,
    };
  }, [selectedPartsForSession, writingSubmission, activeWritingTasks]);

  // Strict Speaking Scores based on official VSTEP 5-criteria rubric on 10-point scale
  const speakingScores = useMemo(() => {
    const hasSpeaking =
      selectedPartsForSession.includes('S1') ||
      selectedPartsForSession.includes('S2') ||
      selectedPartsForSession.includes('S3');
    if (!hasSpeaking) return undefined;

    const strictEval = evaluateSpeakingStrictRubric(
      speakingSubmission,
      activeTestMetadata.speakingTasks || SAMPLE_VSTEP_SPEAKING_TASKS
    );
    return {
      part1Score: strictEval.part1Score,
      part2Score: strictEval.part2Score,
      part3Score: strictEval.part3Score,
      overallBand10: strictEval.overallBand10,
    };
  }, [selectedPartsForSession, speakingSubmission, activeTestMetadata.speakingTasks]);

  // Calculate suggested minutes for selected practice parts
  const suggestedPracticeMinutes = useMemo(() => {
    return PART_METADATA.filter((p) => selectedPartsForSession.includes(p.key)).reduce(
      (acc, item) => acc + item.suggestedMinutes,
      0
    );
  }, [selectedPartsForSession]);

  // Open Pre-Start Setup Modal when user clicks "Thi thử" or "Luyện tập"
  const handleRequestStartTest = (
    testId: string,
    initialSection?: ExamSection,
    initialPart?: 1 | 2 | 3 | 4
  ) => {
    if (!currentUser) {
      setIsLoginModalOpen(true);
      return;
    }

    setPendingStartTestId(testId);

    if (initialSection && initialPart) {
      const prefix =
        initialSection === 'LISTENING'
          ? 'L'
          : initialSection === 'READING'
          ? 'R'
          : initialSection === 'SPEAKING'
          ? 'S'
          : 'W';
      const partKey = `${prefix}${initialPart}`;
      setExamMode('practice');
      setSelectedPartsForSession([partKey]);
      setPracticeTimerType('suggested');
    } else {
      setSelectedPartsForSession(ALL_PRACTICE_PARTS);
      setExamSkillsSelected({
        listening: selectedSkillPackage !== 'W' && selectedSkillPackage !== 'S',
        reading: selectedSkillPackage !== 'W' && selectedSkillPackage !== 'S',
        writing: selectedSkillPackage === 'LRWS' || selectedSkillPackage === 'LRW' || selectedSkillPackage === 'W',
        speaking: selectedSkillPackage === 'LRWS' || selectedSkillPackage === 'S',
      });
    }

    setPreStartModalOpen(true);
  };

  // Resume an existing In-Progress attempt directly
  const handleResumeInProgressTest = (testId: string) => {
    if (!currentUser) {
      setIsLoginModalOpen(true);
      return;
    }

    const uidPrefix = currentUser.uid;
    const saved = inProgressMap[testId];
    if (!saved || !isDraftOwnedByUser(saved, uidPrefix)) {
      handleRequestStartTest(testId);
      return;
    }

    clearSessionLocalAudioOverrides();
    setSelectedTestId(testId);
    setExamMode(saved.mode);
    initialSessionModeRef.current = saved.mode;
    setSessionModeLocked(saved.sessionModeLocked !== false);
    setSelectedPartsForSession(
      saved.selectedParts && saved.selectedParts.length > 0
        ? saved.selectedParts
        : ALL_PRACTICE_PARTS
    );
    setAnswers(saved.answers || {});
    setFlagged(saved.flagged || {});
    setUserHighlights(saved.userHighlights || []);
    setEliminatedOptions(saved.eliminatedOptions || {});
    setScratchpadNotes(
      saved.scratchpadNotes || {
        GENERAL: '',
        LISTENING: '',
        READING: '',
        WRITING: '',
        SPEAKING: '',
      }
    );
    setIsScratchpadOpen(false);
    setIsShortcutsModalOpen(false);
    // Restore writing submission from saved attempt or UID-scoped local draft backup only
    let restoredWriting: WritingSubmission =
      saved.writingSubmission ||
      (saved as any).writingDraft || {
        task1Text: '',
        task1WordCount: 0,
        task2Text: '',
        task2WordCount: 0,
      };
    try {
      const rawDraft = localStorage.getItem(`langcert_writing_draft_${uidPrefix}_${testId}`);
      if (rawDraft) {
        const parsedDraft: WritingSubmission = JSON.parse(rawDraft);
        if (
          (parsedDraft.task1Text?.length || 0) > (restoredWriting.task1Text?.length || 0) ||
          (parsedDraft.task2Text?.length || 0) > (restoredWriting.task2Text?.length || 0)
        ) {
          restoredWriting = parsedDraft;
        }
      }
    } catch {
      // Ignore
    }

    let restoredSpeaking: SpeakingSubmission =
      saved.speakingSubmission || (saved as any).speakingDraft || EMPTY_SPEAKING_SUBMISSION;
    try {
      const rawSpeakingDraft = localStorage.getItem(`langcert_speaking_draft_${uidPrefix}_${testId}`);
      if (rawSpeakingDraft) {
        const parsedSpeakingDraft: SpeakingSubmission = JSON.parse(rawSpeakingDraft);
        if (
          (parsedSpeakingDraft.part1Text?.length || 0) >= (restoredSpeaking.part1Text?.length || 0) &&
          (parsedSpeakingDraft.part2Text?.length || 0) >= (restoredSpeaking.part2Text?.length || 0) &&
          (parsedSpeakingDraft.part3Text?.length || 0) >= (restoredSpeaking.part3Text?.length || 0)
        ) {
          restoredSpeaking = parsedSpeakingDraft;
        }
      }
    } catch {
      // Ignore
    }

    setWritingSubmission(restoredWriting);
    setSpeakingSubmission(restoredSpeaking);
    setTimeRemainingSeconds(saved.timeRemainingSeconds || 172 * 60);
    setInitialTimeSeconds(saved.timeRemainingSeconds || 172 * 60);
    setIsTimedSession((saved.timeRemainingSeconds || 0) > 0);
    setElapsedSeconds(saved.elapsedSeconds || 0);
    setTotalPausedSeconds(saved.totalPausedSeconds || 0);
    setCurrentGroupIndex(saved.currentGroupIndex || 0);
    setActiveQuestionId(saved.activeQuestionId || 1);
    if (saved.savedAt) {
      const savedTimeStr = new Date(saved.savedAt).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastSavedText(`Đã lưu ${savedTimeStr}`);
      setCloudSyncStatus(isOnline ? 'synced_cloud' : 'offline_saved');
    } else {
      setLastSavedText('');
      setCloudSyncStatus('idle');
    }
    setIsPaused(false);
    setIsSummaryDrawerOpen(false);
    setIsSubmitModalOpen(false);
    setPreStartModalOpen(false);
    setCurrentScreen('exam');
  };

  // Clear an existing In-Progress attempt and open Pre-Start Setup Modal to start fresh
  const handleRestartTestFromScratch = (testId: string) => {
    if (!currentUser) {
      setIsLoginModalOpen(true);
      return;
    }

    const uidPrefix = currentUser.uid;
    markInProgressClearedLocally(uidPrefix, testId);
    setInProgressMap((prev) => {
      const next = { ...prev };
      delete next[testId];
      try {
        localStorage.setItem(inProgressStorageKey, JSON.stringify(next));
        localStorage.removeItem(`langcert_inprogress_${uidPrefix}_${testId}`);
        localStorage.removeItem(`langcert_writing_draft_${uidPrefix}_${testId}`);
        localStorage.removeItem(`langcert_speaking_draft_${uidPrefix}_${testId}`);
        const rawActive = localStorage.getItem(`vstep_active_exam_session_v1_${uidPrefix}`);
        if (rawActive) {
          const parsedActive = JSON.parse(rawActive);
          if (parsedActive?.testId === testId) {
            localStorage.removeItem(`vstep_active_exam_session_v1_${uidPrefix}`);
          }
        }
      } catch {
        // Ignore
      }
      return next;
    });

    if (currentUser) {
      clearInProgressAttemptFromFirestore(currentUser.uid, testId).catch(() => {});
    }

    handleRequestStartTest(testId);
  };

  // Review a completed historical attempt in ResultsView
  const handleReviewHistoricalAttempt = (attempt: UserExamAttempt) => {
    setSelectedTestId(attempt.testId);
    setActiveAttemptId(attempt.attemptId);
    setActiveWritingAiEval(attempt.aiWritingEvaluation);
    setActiveSpeakingAiEval(attempt.aiSpeakingEvaluation);
    setActiveAiDiagnostic(attempt.aiDiagnosticReport || null);
    setActiveTeacherFeedback(attempt.teacherFeedback);
    setAnswers(attempt.answers || {});
    setWritingSubmission(
      attempt.writingSubmission || {
        task1Text: '',
        task1WordCount: 0,
        task2Text: '',
        task2WordCount: 0,
      }
    );
    setSpeakingSubmission(attempt.speakingSubmission || EMPTY_SPEAKING_SUBMISSION);
    const initialFailedParts = Array.isArray(attempt.speakingAudioUploadFailed)
      ? attempt.speakingAudioUploadFailed.filter((n) => typeof n === 'number')
      : [];
    setSpeakingAudioUploadFailed(initialFailedParts);
    setSpeakingUploadProgress(null);
    if (currentUser?.uid && attempt.attemptId) {
      getPendingSpeakingAudiosForAttempt(currentUser.uid, attempt.attemptId)
        .then((pending) => {
          if (pending.length > 0 && activeAttemptIdRef.current === attempt.attemptId) {
            const merged = Array.from(
              new Set<number>([...initialFailedParts, ...pending.map((p) => p.partNumber)])
            ).sort((a, b) => a - b);
            setSpeakingAudioUploadFailed(merged);
          }
        })
        .catch(() => {});
    }
    if (attempt.selectedParts && attempt.selectedParts.length > 0) {
      setSelectedPartsForSession(attempt.selectedParts);
    } else {
      setSelectedPartsForSession(ALL_PRACTICE_PARTS);
    }
    setElapsedSeconds(attempt.timeSpentSeconds || 0);
    setSubmissionSaveStatus('idle');
    setSubmissionSaveError(null);
    setIsHistoryModalOpen(false);
    setCurrentScreen('results');
  };

  // Execute actual room launch after Pre-Start and Equipment Check
  const executeLaunchExamRoom = () => {
    clearSessionLocalAudioOverrides();
    const testId = pendingStartTestId;
    setSelectedTestId(testId);
    initialSessionModeRef.current = examMode;
    setSessionModeLocked(true);
    setActiveAttemptId(null);
    setActiveWritingAiEval(undefined);
    setActiveSpeakingAiEval(undefined);
    setActiveAiDiagnostic(null);
    setActiveTeacherFeedback(undefined);
    setSpeakingUploadProgress(null);
    setSpeakingAudioUploadFailed([]);
    setTabSwitchCount(0);
    setIsTabWarningModalOpen(false);
    if (examMode === 'exam' && strictExamMode) {
      try {
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => {});
        }
      } catch {
        // Ignore if blocked by iframe policy
      }
    }

    let partsToRun: string[] = [];
    let durationSec = 172 * 60;
    let timed = true;

    if (examMode === 'exam') {
      if (examSkillsSelected.listening) partsToRun.push('L1', 'L2', 'L3');
      if (examSkillsSelected.reading) partsToRun.push('R1', 'R2', 'R3', 'R4');
      if (examSkillsSelected.writing) partsToRun.push('W1', 'W2');
      if (examSkillsSelected.speaking) partsToRun.push('S1', 'S2', 'S3');
      if (partsToRun.length === 0) partsToRun = ALL_PRACTICE_PARTS;

      let mins = 0;
      if (examSkillsSelected.listening) mins += 40;
      if (examSkillsSelected.reading) mins += 60;
      if (examSkillsSelected.writing) mins += 60;
      if (examSkillsSelected.speaking) mins += 12;
      durationSec = (mins || 172) * 60;
      timed = true;
    } else {
      partsToRun = selectedPartsForSession.length > 0 ? selectedPartsForSession : ALL_PRACTICE_PARTS;
      if (practiceTimerType === 'untimed') {
        durationSec = 0;
        timed = false;
      } else if (practiceTimerType === 'custom') {
        durationSec = Math.max(1, customMinutesInput) * 60;
        timed = true;
      } else {
        durationSec = Math.max(3, suggestedPracticeMinutes) * 60;
        timed = true;
      }
    }

    setSelectedPartsForSession(partsToRun);
    setAnswers({});
    setFlagged({});
    setUserHighlights([]);
    setEliminatedOptions({});
    setScratchpadNotes({
      GENERAL: '',
      LISTENING: '',
      READING: '',
      WRITING: '',
      SPEAKING: '',
    });
    setIsScratchpadOpen(false);
    setIsShortcutsModalOpen(false);
    setCloudSyncStatus('idle');
    setWritingSubmission({
      task1Text: '',
      task1WordCount: 0,
      task2Text: '',
      task2WordCount: 0,
    });
    setSpeakingSubmission(EMPTY_SPEAKING_SUBMISSION);
    setActiveWritingTaskIndex(
      partsToRun.includes('W2') && !partsToRun.includes('W1') ? 1 : 0
    );
    setActiveSpeakingPartIndex(
      partsToRun.includes('S3') && !partsToRun.includes('S1') && !partsToRun.includes('S2')
        ? 2
        : partsToRun.includes('S2') && !partsToRun.includes('S1')
        ? 1
        : 0
    );
    setLastSavedText('');
    setTimeRemainingSeconds(durationSec);
    setInitialTimeSeconds(durationSec);
    setIsTimedSession(timed);
    setElapsedSeconds(0);
    setTotalPausedSeconds(0);
    setIsPaused(false);
    setIsTimeUpModalOpen(false);

    // Clear previous in-progress for this test
    const uidPrefix = currentUser?.uid || 'guest';
    markInProgressClearedLocally(uidPrefix, testId);
    setInProgressMap((prev) => {
      const next = { ...prev };
      delete next[testId];
      try {
        localStorage.setItem(inProgressStorageKey, JSON.stringify(next));
        localStorage.removeItem(`langcert_inprogress_${uidPrefix}_${testId}`);
        localStorage.removeItem(`langcert_writing_draft_${uidPrefix}_${testId}`);
        localStorage.removeItem(`langcert_speaking_draft_${uidPrefix}_${testId}`);
        const rawActive = localStorage.getItem(`vstep_active_exam_session_v1_${uidPrefix}`);
        if (rawActive) {
          const parsedActive = JSON.parse(rawActive);
          if (parsedActive?.testId === testId) {
            localStorage.removeItem(`vstep_active_exam_session_v1_${uidPrefix}`);
          }
        }
      } catch {
        // Ignore
      }
      return next;
    });
    if (currentUser) {
      clearInProgressAttemptFromFirestore(currentUser.uid, testId).catch(() => {});
    }

    // Set initial group and active question ID
    const firstQuestionPart = QUESTION_GROUPS.find(
      (g) => g.type === 'questions' && g.partKey && partsToRun.includes(g.partKey)
    );
    setCurrentGroupIndex(0);
    setActiveQuestionId(firstQuestionPart?.startId || 1);
    setIsSummaryDrawerOpen(false);
    setIsSubmitModalOpen(false);
    setPreStartModalOpen(false);
    setIsEquipmentCheckOpen(false);
    setCurrentScreen('exam');
  };

  // Launch fresh exam/practice session from the Pre-Start Modal (checks equipment first if Listening/Speaking is included)
  const handleConfirmLaunchFromPreStart = () => {
    const hasAudioOrMicNeed =
      examMode === 'exam'
        ? examSkillsSelected.listening || examSkillsSelected.speaking
        : selectedPartsForSession.some((p) => p.startsWith('L') || p.startsWith('S'));

    const alreadyCheckedInSession =
      skipEquipmentCheckSession || hasSkippedEquipmentCheckInSession();

    if (hasAudioOrMicNeed && !alreadyCheckedInSession) {
      setPreStartModalOpen(false);
      setIsEquipmentCheckOpen(true);
      return;
    }

    executeLaunchExamRoom();
  };

  // Fix "Thi lại" button so it switches to 'selection' screen and opens Pre-Start Setup Modal (Item 2)
  const handleRetakeTest = () => {
    examAudioManager.pause();
    clearSessionLocalAudioOverrides();
    setIsPaused(false);
    setCurrentScreen('selection');
    handleRequestStartTest(selectedTestId);
  };

  const handleBackToTests = () => {
    examAudioManager.pause();
    clearSessionLocalAudioOverrides();
    if (currentScreen === 'exam' && hasAnyExamProgress) {
      if (pendingCloudSyncTimerRef.current) {
        clearTimeout(pendingCloudSyncTimerRef.current);
        pendingCloudSyncTimerRef.current = null;
      }
      const snap = buildInProgressSnapshot();
      const uidPrefix = currentUser?.uid || 'guest';
      setInProgressMap((prev) => {
        const updated = { ...prev, [selectedTestId]: snap };
        try {
          localStorage.setItem(inProgressStorageKey, JSON.stringify(updated));
          localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
          localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
        } catch {
          // Ignore
        }
        return updated;
      });
      if (currentUser) {
        lastCloudSyncAtRef.current = Date.now();
        saveInProgressAttemptToFirestore(currentUser.uid, snap).catch(() => {});
      }
    }
    setIsPaused(false);
    setSelectionInitialTab('tests');
    setCurrentScreen('selection');
  };

  // Save & Exit in Practice Mode (Item 11)
  const handleSaveAndExitPractice = () => {
    examAudioManager.pause();
    clearSessionLocalAudioOverrides();
    if (pendingCloudSyncTimerRef.current) {
      clearTimeout(pendingCloudSyncTimerRef.current);
      pendingCloudSyncTimerRef.current = null;
    }
    const snap = buildInProgressSnapshot();
    const uidPrefix = currentUser?.uid || 'guest';
    setInProgressMap((prev) => {
      const updated = { ...prev, [selectedTestId]: snap };
      try {
        localStorage.setItem(inProgressStorageKey, JSON.stringify(updated));
        localStorage.setItem(`langcert_inprogress_${uidPrefix}_${selectedTestId}`, JSON.stringify(snap));
        localStorage.setItem(`vstep_active_exam_session_v1_${uidPrefix}`, JSON.stringify(snap));
      } catch {
        // Ignore
      }
      return updated;
    });
    if (currentUser) {
      lastCloudSyncAtRef.current = Date.now();
      saveInProgressAttemptToFirestore(currentUser.uid, snap).catch(() => {});
    }
    const answeredCountNow = Object.values(answers).filter((v) => v && v.trim().length > 0).length;
    if (
      answeredCountNow > 0 ||
      writingSubmission.task1WordCount > 0 ||
      writingSubmission.task2WordCount > 0 ||
      speakingSubmission.part1WordCount > 0 ||
      speakingSubmission.part2WordCount > 0 ||
      speakingSubmission.part3WordCount > 0
    ) {
      recordStudyActivity(`Luyện tập đề: ${activeTestMetadata.title}`, currentUser?.uid);
    }
    setIsPaused(false);
    setCurrentScreen('selection');
  };

  const handleAnswerChange = (qId: number, value: string) => {
    // In Practice Mode: Anti-cheat protection locks the student's first selected answer
    if (examMode === 'practice') {
      const existing = answers[qId];
      if (existing && existing.trim().length > 0) {
        // Locked: First choice is permanent to prevent viewing solution and guessing alternatives
        return;
      }

      // Check correctness against question key
      const qObj = activeExamQuestions.find((q) => q.id === qId);
      let isCorrect = false;
      if (qObj) {
        const valTrimmed = value.trim().toLowerCase();
        if (Array.isArray(qObj.correctAnswer)) {
          isCorrect = qObj.correctAnswer.some((ans) => valTrimmed === ans.trim().toLowerCase());
        } else {
          isCorrect = valTrimmed === String(qObj.correctAnswer).trim().toLowerCase();
        }
      }

      // Save answer state locally
      setAnswers((prev) => ({
        ...prev,
        [qId]: value,
      }));

      // Record wrong answer into Mistake Notebook immediately in Practice Mode
      if (!isCorrect && qObj) {
        recordSingleMistake({
          uid: currentUser?.uid || 'guest',
          testId: selectedTestId,
          testTitle: activeTestMetadata.title,
          question: qObj,
          allQuestionsInTest: activeExamQuestions,
          userAnswer: value,
        });
      }

      // Immediately and silently save to Cloud Firestore and localStorage (no UI interruption)
      savePracticeAnswerImmediately(
        currentUser?.uid || 'guest',
        selectedTestId,
        qId,
        value,
        isCorrect
      ).catch(() => {});
      return;
    }

    // Standard Mock Exam Mode: regular answer selection
    setAnswers((prev) => ({
      ...prev,
      [qId]: value,
    }));
  };

  const handleToggleFlag = (qId: number) => {
    setFlagged((prev) => ({
      ...prev,
      [qId]: !prev[qId],
    }));
  };

  const handleSelectQuestionFromSummary = (qId: number) => {
    setActiveQuestionId(qId);
    const groupIdx = activeQuestionGroups.findIndex(
      (g) => g.type === 'questions' && g.startId && g.endId && qId >= g.startId && qId <= g.endId
    );
    if (groupIdx !== -1) {
      setCurrentGroupIndex(groupIdx);
    }
  };

  const handleSelectWritingTaskFromSummary = (taskIndex: 0 | 1) => {
    const writingGroupIdx = activeQuestionGroups.findIndex((g) => g.type === 'writing');
    if (writingGroupIdx !== -1) {
      setCurrentGroupIndex(writingGroupIdx);
      setActiveWritingTaskIndex(taskIndex);
    }
  };

  const handleSelectSpeakingPartFromSummary = (partIndex: 0 | 1 | 2) => {
    const speakingGroupIdx = activeQuestionGroups.findIndex((g) => g.type === 'speaking');
    if (speakingGroupIdx !== -1) {
      setCurrentGroupIndex(speakingGroupIdx);
      setActiveSpeakingPartIndex(partIndex);
    }
  };

  const handleNextGroup = () => {
    flushInProgressToCloudImmediately();
    if (currentGroupIndex < activeQuestionGroups.length - 1) {
      const nextIdx = currentGroupIndex + 1;
      setCurrentGroupIndex(nextIdx);
      const nextGroup = activeQuestionGroups[nextIdx];
      if (nextGroup.startId) {
        setActiveQuestionId(nextGroup.startId);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handlePrevGroup = () => {
    flushInProgressToCloudImmediately();
    if (currentGroupIndex > 0) {
      const prevIdx = currentGroupIndex - 1;
      setCurrentGroupIndex(prevIdx);
      const prevGroup = activeQuestionGroups[prevIdx];
      if (prevGroup.startId) {
        setActiveQuestionId(prevGroup.startId);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Single Consolidated Exam Room Keyboard Shortcuts Handler:
  // A-D / 1-4 (MCQ only), F (flag), H (highlight), N (scratchpad), Left/Right (navigate), Space (Listening play/pause), ? (shortcuts guide)
  useEffect(() => {
    const anyModalOpen =
      isSubmitModalOpen ||
      isTimeUpModalOpen ||
      isFeedbackModalOpen ||
      isShortcutsModalOpen ||
      isLoginModalOpen ||
      isProfileModalOpen ||
      isHistoryModalOpen ||
      isTabWarningModalOpen ||
      isEquipmentCheckOpen ||
      preStartModalOpen ||
      isAiPdfModalOpen ||
      isAdminFeedbackModalOpen ||
      Boolean(zoomCard);

    if (currentScreen !== 'exam' || isPaused || !keyboardShortcutsEnabled || anyModalOpen) {
      return;
    }

    const isEditableElement = (el: EventTarget | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
        return true;
      }
      return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) {
        return;
      }

      // Global shortcuts across all exam screens (when not typing & no modal open)
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setIsScratchpadOpen((prev) => !prev);
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setIsShortcutsModalOpen((prev) => !prev);
        return;
      }

      // Remaining shortcuts only run on MCQ question stages (never on Writing / Speaking / Transition)
      if (currentGroup.type !== 'questions' || currentQuestions.length === 0) {
        return;
      }

      const activeQ =
        currentQuestions.find((q) => q.id === activeQuestionId) || currentQuestions[0];

      // Space: Toggle Listening Audio Play/Pause
      if (e.code === 'Space' && currentGroup.section === 'LISTENING') {
        e.preventDefault();
        examAudioManager.togglePlay();
        return;
      }

      // F: Toggle Flag on active question
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        if (activeQ) {
          handleToggleFlag(activeQ.id);
        }
        return;
      }

      // H: Trigger Highlight on currently selected text in QuestionStage
      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setHighlightTriggerCounter((prev) => prev + 1);
        return;
      }

      // 1-4 or A-D: Select MCQ Option for active question only
      const upperKey = e.key.toUpperCase();
      let optIndex = -1;
      if (upperKey === '1' || upperKey === 'A') optIndex = 0;
      else if (upperKey === '2' || upperKey === 'B') optIndex = 1;
      else if (upperKey === '3' || upperKey === 'C') optIndex = 2;
      else if (upperKey === '4' || upperKey === 'D') optIndex = 3;

      if (optIndex !== -1 && activeQ) {
        if (activeQ.type === 'multi_text_match') {
          const letters = ['A', 'B', 'C', 'D'];
          e.preventDefault();
          handleAnswerChange(activeQ.id, letters[optIndex]);
          return;
        }
        if (activeQ.options && activeQ.options[optIndex]) {
          e.preventDefault();
          handleAnswerChange(activeQ.id, activeQ.options[optIndex].id);
          return;
        }
      }

      // ArrowRight / ArrowLeft: Move to next/previous question in active part (or next/prev group)
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const partQs = currentPartQuestionsForFooter;
        const currIdx = partQs.findIndex((q) => q.id === activeQuestionId);
        if (currIdx !== -1 && currIdx < partQs.length - 1) {
          const nextQ = partQs[currIdx + 1];
          handleSelectQuestionFromSummary(nextQ.id);
        } else if (currentGroupIndex < activeQuestionGroups.length - 1) {
          handleNextGroup();
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const partQs = currentPartQuestionsForFooter;
        const currIdx = partQs.findIndex((q) => q.id === activeQuestionId);
        if (currIdx > 0) {
          const prevQ = partQs[currIdx - 1];
          handleSelectQuestionFromSummary(prevQ.id);
        } else if (currentGroupIndex > 0) {
          handlePrevGroup();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentScreen,
    isPaused,
    keyboardShortcutsEnabled,
    isSubmitModalOpen,
    isTimeUpModalOpen,
    isFeedbackModalOpen,
    isShortcutsModalOpen,
    isLoginModalOpen,
    isProfileModalOpen,
    isHistoryModalOpen,
    isTabWarningModalOpen,
    isEquipmentCheckOpen,
    preStartModalOpen,
    isAiPdfModalOpen,
    isAdminFeedbackModalOpen,
    zoomCard,
    currentGroup,
    currentQuestions,
    activeQuestionId,
    currentGroupIndex,
    activeQuestionGroups.length,
    currentPartQuestionsForFooter,
    examMode,
    answers,
    flagged,
  ]);

  // Helper to clear in-progress drafts ONLY AFTER Cloud Firestore confirms the attempt was saved
  const clearSubmittedTestDrafts = useCallback(
    (uidPrefix: string, testIdToClear: string) => {
      if (pendingCloudSyncTimerRef.current) {
        clearTimeout(pendingCloudSyncTimerRef.current);
        pendingCloudSyncTimerRef.current = null;
      }

      if (uidPrefix && uidPrefix !== 'guest') {
        clearInProgressAttemptFromFirestore(uidPrefix, testIdToClear).catch(() => {});
      }

      markInProgressClearedLocally(uidPrefix, testIdToClear);
      setInProgressMap((prev) => {
        const next = { ...prev };
        delete next[testIdToClear];
        try {
          localStorage.setItem(inProgressStorageKey, JSON.stringify(next));
          localStorage.removeItem(`langcert_inprogress_${uidPrefix}_${testIdToClear}`);
          localStorage.removeItem(`langcert_writing_draft_${uidPrefix}_${testIdToClear}`);
          localStorage.removeItem(`langcert_speaking_draft_${uidPrefix}_${testIdToClear}`);
          localStorage.removeItem(`vstep_active_exam_session_v1_${uidPrefix}`);
        } catch {
          // Ignore storage cleanup errors
        }
        return next;
      });
    },
    [inProgressStorageKey]
  );

  // Submit and save attempt to Firestore with explicit confirmation, auth hydration wait, and safe draft retention on failure
  const submitExamAndSave = async (guestInfo?: { name?: string; email?: string }) => {
    examAudioManager.pause();
    setIsSubmitModalOpen(false);
    setIsTimeUpModalOpen(false);
    setIsPaused(false);

    // Score strictly against the MCQ questions selected for this session (e.g., 8 Qs for Listening Part 1 only)
    const questionsToScore = sessionMcqQuestions;

    let correctCount = 0;
    let listeningScore = 0;
    let readingScore = 0;

    questionsToScore.forEach((q) => {
      const userAns = (answers[q.id] || '').trim().toLowerCase();
      let isCorrect = false;

      if (userAns.length > 0) {
        if (Array.isArray(q.correctAnswer)) {
          isCorrect = q.correctAnswer.some(
            (ans) => ans.trim().toLowerCase() === userAns
          );
        } else {
          isCorrect = (q.correctAnswer || '').trim().toLowerCase() === userAns;
        }
      }

      if (isCorrect) {
        correctCount += 1;
        if (q.section === 'LISTENING') listeningScore += 1;
        else readingScore += 1;
      }
    });

    const evalResult = calculateExamResults(
      questionsToScore,
      answers,
      elapsedSeconds,
      writingScores,
      speakingScores
    );

    const isPracticeSession = examMode === 'practice';
    const percentage = isPracticeSession
      ? questionsToScore.length > 0
        ? Number(((correctCount / questionsToScore.length) * 100).toFixed(1))
        : 0
      : evalResult.overallPercentage;
    const grade = evalResult.grade;

    const writingRawScore = writingScores
      ? writingScores.task1Score + writingScores.task2Score
      : undefined;

    const speakingBand10 = speakingScores ? speakingScores.overallBand10 : undefined;

    const newAttemptId = `attempt-${Date.now()}`;
    setActiveAttemptId(newAttemptId);
    setActiveWritingAiEval(undefined);
    setActiveSpeakingAiEval(undefined);
    setActiveAiDiagnostic(null);
    setActiveTeacherFeedback(undefined);
    setIsTabWarningModalOpen(false);
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Ignore
    }

    // Wait up to 5 seconds for Firebase Auth hydration if currentUser is temporarily null
    let effectiveUid = currentUser?.uid || '';
    if (!effectiveUid) {
      const hydratedUser = await waitForAuthReady(5000);
      effectiveUid = hydratedUser?.uid || 'guest';
    }

    // Load any existing practice audit logs for this test to store cross-reference log
    const localPracticeAuditKey = `langcert_practice_audit_${effectiveUid}_${selectedTestId}`;
    let auditLogs: any[] = [];
    try {
      const rawAudit = localStorage.getItem(localPracticeAuditKey);
      if (rawAudit) auditLogs = JSON.parse(rawAudit);
    } catch {
      // Ignore
    }

    const attempt: UserExamAttempt = {
      attemptId: newAttemptId,
      testId: selectedTestId,
      testTitle: activeTestMetadata.title,
      mode: examMode,
      sessionModeLocked: sessionModeLocked && initialSessionModeRef.current === examMode,
      score: correctCount,
      totalQuestions: questionsToScore.length,
      percentage,
      grade,
      ...(isPracticeSession ? {} : { vstepBandScore: Number((percentage / 10).toFixed(1)) }),
      listeningScore,
      readingScore,
      writingScore: writingRawScore,
      writingScore10: writingScores ? evalResult.writingScore10 : undefined,
      speakingScore: speakingBand10,
      timeSpentSeconds: elapsedSeconds,
      totalPausedSeconds,
      tabSwitchCount: tabSwitchCount > 0 ? tabSwitchCount : undefined,
      completedAt: Date.now(),
      answers: { ...answers },
      writingSubmission: { ...writingSubmission },
      speakingSubmission: { ...speakingSubmission },
      selectedParts: [...selectedPartsForSession],
      practiceAuditLogs: auditLogs.length > 0 ? auditLogs : undefined,
      practicedQuestionsCount: auditLogs.length > 0 ? auditLogs.length : undefined,
    };

    const isEligibleMock = isEligibleFullMockExamAttempt(attempt);
    if (isEligibleMock) {
      setCompletedScoresMap((prev) => ({
        ...prev,
        [selectedTestId]: Math.max(prev[selectedTestId] || 0, correctCount),
      }));
    }
    setTestAttemptSummariesMap((prev) => {
      const existing: TestAttemptCardSummary = prev[selectedTestId] || {
        mockAttemptCount: 0,
        mockBestBand: 0,
        mockBestCorrect: 0,
        mockTotalQuestions: 75,
        practiceAttemptCount: 0,
      };
      if (isEligibleMock) {
        const band = computeAttemptVstepBand(attempt);
        return {
          ...prev,
          [selectedTestId]: {
            ...existing,
            mockAttemptCount: existing.mockAttemptCount + 1,
            mockBestBand: Math.max(existing.mockBestBand || 0, band),
            mockBestCorrect: Math.max(existing.mockBestCorrect || 0, attempt.score || 0),
            mockTotalQuestions: attempt.totalQuestions || 75,
          },
        };
      }
      const pTotal = getEffectiveAttemptTotalQuestions(attempt);
      return {
        ...prev,
        [selectedTestId]: {
          ...existing,
          practiceAttemptCount: existing.practiceAttemptCount + 1,
          latestPracticeScore: attempt.score || 0,
          latestPracticeTotal: pTotal,
          latestPracticeCompletedAt: attempt.completedAt,
        },
      };
    });

    lastSubmissionPayloadRef.current = {
      attempt,
      guestInfo,
      testId: selectedTestId,
    };

    // Show Results screen immediately with explicit "Đang lưu bài lên hệ thống..." status
    setSubmissionSaveStatus('saving');
    setSubmissionSaveError(null);
    setSpeakingUploadProgress(null);
    setSpeakingAudioUploadFailed([]);
    setCurrentScreen('results');
    clearSessionLocalAudioOverrides();

    recordMistakesFromAttempt({
      uid: effectiveUid,
      testId: selectedTestId,
      testTitle: activeTestMetadata.title,
      questions: questionsToScore,
      answers,
      selectedParts: selectedPartsForSession,
    });
    recordStudyActivity(`Hoàn thành đề: ${activeTestMetadata.title}`, effectiveUid === 'guest' ? undefined : effectiveUid);

    try {
      const saveResult: RecordAttemptResult = await recordUserAttempt(
        effectiveUid,
        attempt,
        guestInfo,
        {
          onSpeakingUploadProgress: (progress) => setSpeakingUploadProgress(progress),
        }
      );

      setSpeakingUploadProgress(null);
      if (saveResult.updatedSpeakingSubmission) {
        const upSpk = saveResult.updatedSpeakingSubmission;
        setSpeakingSubmission((prev) => ({
          ...prev,
          ...(upSpk.part1AudioUrl ? { part1AudioUrl: upSpk.part1AudioUrl } : {}),
          ...(upSpk.part2AudioUrl ? { part2AudioUrl: upSpk.part2AudioUrl } : {}),
          ...(upSpk.part3AudioUrl ? { part3AudioUrl: upSpk.part3AudioUrl } : {}),
        }));
      }
      const failedParts = Array.isArray(saveResult.speakingAudioUploadFailed)
        ? saveResult.speakingAudioUploadFailed
        : [];
      setSpeakingAudioUploadFailed(failedParts);

      if (saveResult.savedToCloud) {
        setSubmissionSaveStatus('saved');
        setSubmissionSaveError(null);
        // ONLY clear in-progress drafts AFTER Firestore confirms write success!
        clearSubmittedTestDrafts(effectiveUid, selectedTestId);
        if (failedParts.length > 0) {
          setFirestoreToast({
            type: 'error',
            message: `Ghi âm Speaking (${failedParts.map((p) => `Part ${p}`).join(', ')}) chưa tải lên được và đã lưu tạm trên máy. Hãy bấm "Tải lại ghi âm".`,
          });
        }
      } else {
        // Keep drafts intact so student never loses work!
        setSubmissionSaveStatus('error');
        const errMsg =
          saveResult.errorMessage ||
          'Không thể lưu bài lên máy chủ lúc này. Bài làm đã được giữ an toàn trên máy và sẽ tự đồng bộ khi có mạng.';
        setSubmissionSaveError(errMsg);
        setFirestoreToast({
          type: 'error',
          message: `Chưa lưu được bài lên Cloud: ${errMsg}`,
        });
      }
    } catch (err) {
      console.error('[App] Unexpected error in submitExamAndSave:', err);
      setSpeakingUploadProgress(null);
      setSubmissionSaveStatus('error');
      const errMsg = err instanceof Error ? err.message : String(err);
      setSubmissionSaveError(errMsg);
      setFirestoreToast({
        type: 'error',
        message: `Lỗi lưu bài thi: ${errMsg}`,
      });
    }
  };

  const handleRetrySaveSubmission = useCallback(async () => {
    const payload = lastSubmissionPayloadRef.current;
    if (!payload) return;
    setSubmissionSaveStatus('saving');
    setSubmissionSaveError(null);
    setSpeakingUploadProgress(null);

    let effectiveUid = currentUser?.uid || '';
    if (!effectiveUid) {
      const hydratedUser = await waitForAuthReady(5000);
      effectiveUid = hydratedUser?.uid || 'guest';
    }

    try {
      const res = await recordUserAttempt(effectiveUid, payload.attempt, payload.guestInfo, {
        onSpeakingUploadProgress: (progress) => setSpeakingUploadProgress(progress),
      });
      setSpeakingUploadProgress(null);
      if (res.updatedSpeakingSubmission) {
        const upSpk = res.updatedSpeakingSubmission;
        setSpeakingSubmission((prev) => ({
          ...prev,
          ...(upSpk.part1AudioUrl ? { part1AudioUrl: upSpk.part1AudioUrl } : {}),
          ...(upSpk.part2AudioUrl ? { part2AudioUrl: upSpk.part2AudioUrl } : {}),
          ...(upSpk.part3AudioUrl ? { part3AudioUrl: upSpk.part3AudioUrl } : {}),
        }));
      }
      if (Array.isArray(res.speakingAudioUploadFailed)) {
        setSpeakingAudioUploadFailed(res.speakingAudioUploadFailed);
      }

      if (res.savedToCloud) {
        setSubmissionSaveStatus('saved');
        setSubmissionSaveError(null);
        clearSubmittedTestDrafts(effectiveUid, payload.testId);
        setFirestoreToast({
          type: 'success',
          message: 'Đã lưu bài thi lên hệ thống thành công!',
        });
      } else {
        setSubmissionSaveStatus('error');
        setSubmissionSaveError(res.errorMessage || 'Thử lưu lại chưa thành công. Vui lòng kiểm tra kết nối mạng.');
      }
    } catch (err) {
      setSpeakingUploadProgress(null);
      setSubmissionSaveStatus('error');
      setSubmissionSaveError(err instanceof Error ? err.message : String(err));
    }
  }, [currentUser?.uid, clearSubmittedTestDrafts]);

  const handleRetrySpeakingAudioUpload = useCallback(async () => {
    if (isRetryingSpeakingAudio) return;
    let effectiveUid = currentUser?.uid || '';
    if (!effectiveUid) {
      const hydratedUser = await waitForAuthReady(4000);
      effectiveUid = hydratedUser?.uid || '';
    }
    if (!effectiveUid) {
      setFirestoreToast({
        type: 'error',
        message: 'Vui lòng đăng nhập lại để tải lên bản ghi âm Speaking.',
      });
      return;
    }

    setIsRetryingSpeakingAudio(true);
    setSpeakingUploadProgress(null);
    try {
      const targetAttemptId = activeAttemptIdRef.current || undefined;
      const res = await retryPendingSpeakingAudiosForUser(effectiveUid, {
        attemptId: targetAttemptId,
        onProgress: (progress) => setSpeakingUploadProgress(progress),
      });

      if (targetAttemptId && res.updatedByAttempt[targetAttemptId]) {
        const patch = res.updatedByAttempt[targetAttemptId];
        setSpeakingSubmission((prev) => ({
          ...prev,
          ...(patch.uploadedUrls[1] ? { part1AudioUrl: patch.uploadedUrls[1] } : {}),
          ...(patch.uploadedUrls[2] ? { part2AudioUrl: patch.uploadedUrls[2] } : {}),
          ...(patch.uploadedUrls[3] ? { part3AudioUrl: patch.uploadedUrls[3] } : {}),
        }));
        setSpeakingAudioUploadFailed(patch.remainingFailedParts);
      }

      if (res.attempted === 0) {
        setFirestoreToast({
          type: 'info',
          message: 'Không tìm thấy file ghi âm tạm trong trình duyệt này (có thể bạn đã đổi thiết bị hoặc đã tải lên xong).',
        });
      } else if (res.failed === 0 && res.uploaded > 0) {
        setFirestoreToast({
          type: 'success',
          message: `Đã tải lên lại ${res.uploaded} file ghi âm Speaking và cập nhật bài làm thành công!`,
        });
      } else if (res.uploaded > 0 && res.failed > 0) {
        setFirestoreToast({
          type: 'info',
          message: `Đã tải lên ${res.uploaded} phần, còn ${res.failed} phần chưa tải được. Vui lòng thử lại khi mạng ổn định.`,
        });
      } else {
        setFirestoreToast({
          type: 'error',
          message: 'Tải lại ghi âm chưa thành công. Vui lòng kiểm tra kết nối mạng và thử lại.',
        });
      }
    } catch (err) {
      setFirestoreToast({
        type: 'error',
        message: `Lỗi khi tải lại ghi âm: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSpeakingUploadProgress(null);
      setIsRetryingSpeakingAudio(false);
    }
  }, [currentUser?.uid, isRetryingSpeakingAudio]);

  const handleConfirmSubmit = (guestInfo?: { name?: string; email?: string }) => {
    void submitExamAndSave(guestInfo);
  };

  // Temporary local audio upload for the active Listening Part ONLY (never modifies database audio; resets after exam)
  const handleUploadAudio = (file: File) => {
    const activePartNum = currentGroup.partNumber || 1;
    const directBlobUrl = URL.createObjectURL(file);
    setCustomAudioName(file.name);
    setActiveAudioBadgeLabel(`Local · Part ${activePartNum}`);
    setSessionPartAudioOverrides((prev) => {
      const existing = prev[activePartNum];
      if (existing?.url?.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(existing.url);
        } catch {
          // Ignore
        }
      }
      return {
        ...prev,
        [activePartNum]: {
          url: directBlobUrl,
          fileName: file.name,
        },
      };
    });
    examAudioManager.setCustomAudio(
      file,
      currentScreen === 'exam' ? currentGroup.section === 'LISTENING' : true
    );
  };

  // Open Create Exam (100% blank builder — strictly Firebase Auth canManageExams)
  const handleOpenCreateExam = () => {
    if (canManageExams) {
      setEditingTest(null);
      setEditingQuestions(null);
      setCurrentScreen('builder');
    } else if (!currentUser) {
      setIsLoginModalOpen(true);
    }
  };

  // Open Edit Exam for ANY existing test (strictly Firebase Auth canManageExams)
  const handleOpenEditExam = (testId: string) => {
    if (canManageExams) {
      loadAndEditTest(testId);
    } else if (!currentUser) {
      setIsLoginModalOpen(true);
    }
  };

  const loadAndEditTest = async (testId: string) => {
    const targetTest = allTests.find((t) => t.id === testId);
    if (!targetTest) return;

    let targetQuestions = customQuestionsMap[testId];
    if (!targetQuestions || targetQuestions.length === 0) {
      const builtInQs = await loadTest1Questions();
      targetQuestions = builtInQs.map((q) => ({ ...q }));
    }

    setEditingTest(targetTest);
    setEditingQuestions(targetQuestions);
    setCurrentScreen('builder');
  };

  // 1-Click Publish Draft Test for Admins
  const handleQuickPublishDraftTest = async (testId: string) => {
    if (!canManageExams) return;
    const target = allTests.find((t) => t.id === testId);
    if (!target) return;

    let targetQuestions =
      customQuestionsMap[testId] && customQuestionsMap[testId].length > 0
        ? customQuestionsMap[testId]
        : target.questions && target.questions.length > 0
        ? target.questions
        : null;
    if (!targetQuestions) {
      const builtInQs = await loadTest1Questions();
      targetQuestions = builtInQs.map((q) => ({ ...q }));
    }

    const publishedTest = {
      ...target,
      description: target.description || '',
      createdAt: target.createdAt || Date.now(),
      creatorId: target.creatorId || currentUser?.uid || 'admin',
      creatorEmail: target.creatorEmail || currentUser?.email || '',
      isCustom: true,
      status: 'published' as const,
      categoryTag:
        target.categoryTag === 'Đề Nháp' ? 'Đề Chính Thức' : target.categoryTag || 'Đề Chính Thức',
      updatedAt: Date.now(),
      questions: targetQuestions,
    };

    syncSavedTestIntoState(publishedTest);
    await saveTestToFirestore(publishedTest);
  };

  // Delete ANY test from the system (both default and custom tests)
  const handleDeleteAnyTest = async (testId: string) => {
    if (!canManageExams) {
      console.warn('Unauthorized delete attempt blocked');
      return;
    }

    setDeletedTestIds((prev) => {
      const next = Array.from(new Set([...prev, testId]));
      try {
        localStorage.setItem('langcert_deleted_test_ids', JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });

    setCustomTests((prev) => prev.filter((t) => t.id !== testId));
    try {
      const rawBackup =
        localStorage.getItem('langcert_custom_tests_backup_v1') ||
        localStorage.getItem('langcert_custom_tests_backup');
      if (rawBackup) {
        const list: TestMetadata[] = JSON.parse(rawBackup);
        const filtered = JSON.stringify(list.filter((t) => t.id !== testId));
        localStorage.setItem('langcert_custom_tests_backup_v1', filtered);
        localStorage.setItem('langcert_custom_tests_backup', filtered);
      }
    } catch {
      // Ignore
    }

    try {
      await deleteAnyTestFromSystem(testId);
    } catch (err) {
      console.error('Error deleting test from system:', err);
    }
  };

  const syncSavedTestIntoState = (newTest: TestMetadata) => {
    clearSessionLocalAudioOverrides();
    setDeletedTestIds((prev) => prev.filter((id) => id !== newTest.id));
    setCustomTests((prev) => [
      newTest,
      ...prev.filter((item) => item.id !== newTest.id),
    ]);
    if (newTest.questions) {
      setCustomQuestionsMap((prev) => ({
        ...prev,
        [newTest.id]: newTest.questions!,
      }));
    }
  };

  const handleTestSaved = (newTest: TestMetadata) => {
    syncSavedTestIntoState(newTest);
    setEditingTest(null);
    setEditingQuestions(null);
    setCurrentScreen('selection');
  };

  // Format seconds helper for modals
  const formatClock = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return [h, m, s].map((v) => v.toString().padStart(2, '0')).join(':');
  };

  // Detect recoverable active exam session after page reload (within last 24 hours).
  // Strictly scoped to the currently logged-in user; never shows drafts when logged out.
  const recoverableExamSession = useMemo((): InProgressAttempt | null => {
    if (!currentUser) return null;
    const activeUid = currentUser.uid;
    const MAX_AGE_MS = 24 * 60 * 60 * 1000;
    const entries = Object.values(inProgressMap).filter(
      (item) =>
        isDraftOwnedByUser(item, activeUid) && Date.now() - (item.savedAt || 0) <= MAX_AGE_MS
    );
    if (entries.length > 0) {
      return entries.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
    }
    try {
      const rawSession = localStorage.getItem(`vstep_active_exam_session_v1_${activeUid}`);
      if (rawSession) {
        const parsed: InProgressAttempt = JSON.parse(rawSession);
        const clearedMap = getClearedInProgressTimestamps(activeUid);
        if (
          isDraftOwnedByUser(parsed, activeUid) &&
          Date.now() - (parsed.savedAt || 0) <= MAX_AGE_MS &&
          (parsed.savedAt || 0) > (clearedMap[parsed.testId] || 0)
        ) {
          return { ...parsed, userId: parsed.userId || activeUid };
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }, [inProgressMap, currentUser, isDraftOwnedByUser]);

  const renderFirestoreToast = () => {
    const activeGuestClaim = currentUser?.uid ? pendingGuestClaimItems[0] : undefined;
    if (!firestoreToast && !swUpdateAvailable && !activeGuestClaim) return null;

    const guestClaimTimeLabel = activeGuestClaim
      ? (() => {
          const d = new Date(activeGuestClaim.queuedAt || activeGuestClaim.attempt.completedAt || Date.now());
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          return `${hh}:${mm}`;
        })()
      : '';
    const guestClaimTestTitle =
      activeGuestClaim?.attempt?.testTitle || activeGuestClaim?.attempt?.testId || 'Bài thi VSTEP';

    return (
      <>
        {activeGuestClaim && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[140] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border-2 border-amber-300 dark:border-amber-700 border-b-4 border-b-amber-500 p-5 sm:p-6 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                    Xác nhận lưu bài thi làm ở chế độ khách
                  </h3>
                  <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 mt-1.5 leading-relaxed">
                    Có 1 bài thi làm khi chưa đăng nhập lúc {guestClaimTimeLabel} ({guestClaimTestTitle}) – lưu vào tài khoản của bạn?
                  </p>
                  {pendingGuestClaimItems.length > 1 && (
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1">
                      Còn {pendingGuestClaimItems.length} bài thi khách đang chờ xác nhận trong phiên này.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isResolvingGuestClaim}
                  onClick={() => handleResolveGuestClaimDecision('keep_guest')}
                  className="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black border-b-3 border-slate-300 dark:border-slate-950 disabled:opacity-60 cursor-pointer transition-colors"
                >
                  Không, gửi ở chế độ khách
                </button>
                <button
                  type="button"
                  disabled={isResolvingGuestClaim}
                  onClick={() => handleResolveGuestClaimDecision('claim')}
                  className="btn-duo-green px-4 py-2.5 rounded-2xl text-xs font-black disabled:opacity-60 cursor-pointer"
                >
                  {isResolvingGuestClaim ? 'Đang lưu…' : 'Đồng ý, lưu vào tài khoản'}
                </button>
              </div>
            </div>
          </div>
        )}
        {firestoreToast && (
          <div
            role="alert"
            className={`fixed top-4 right-4 left-4 sm:left-auto sm:max-w-md z-[120] rounded-2xl border-2 border-b-4 px-4 py-3 shadow-2xl flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-200 ${
              firestoreToast.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/95 border-rose-400 border-b-rose-600 text-rose-900 dark:text-rose-100'
                : firestoreToast.type === 'success'
                ? 'bg-[#E5F9D6] dark:bg-emerald-950/95 border-[#58CC02] border-b-[#46A302] text-[#2B6601] dark:text-emerald-100'
                : 'bg-sky-50 dark:bg-sky-950/95 border-sky-400 border-b-sky-600 text-sky-900 dark:text-sky-100'
            }`}
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <p className="text-xs font-bold leading-snug flex-1">{firestoreToast.message}</p>
            <button
              type="button"
              onClick={() => setFirestoreToast(null)}
              className="rounded-lg p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {swUpdateAvailable && (
          <div
            role="status"
            className="fixed bottom-20 sm:bottom-5 right-4 left-4 sm:left-auto sm:max-w-sm z-[120] rounded-2xl bg-slate-900 dark:bg-slate-800 text-white border-2 border-[#58CC02] px-4 py-3 shadow-2xl flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200"
          >
            <div className="min-w-0">
              <p className="text-xs font-black leading-snug">
                Đã có phiên bản mới – Tải lại
              </p>
              {currentScreen === 'exam' && (
                <p className="text-[11px] font-semibold text-slate-300 mt-0.5">
                  Đang trong phòng thi: chỉ tải lại khi bạn bấm nút (bài làm sẽ được lưu tự động).
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  persistExamSnapshotSynchronously();
                  window.location.reload();
                }}
                className="px-3 py-1.5 rounded-xl bg-[#58CC02] hover:bg-[#46A302] text-white text-xs font-black cursor-pointer transition-colors"
              >
                Tải lại
              </button>
              <button
                type="button"
                onClick={() => setSwUpdateAvailable(false)}
                className="rounded-lg p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Đóng thông báo cập nhật"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </>
    );
  };

  const renderReloadRecoveryBanner = (variant: 'landing' | 'selection' = 'selection') => {
    if (!currentUser || !recoverableExamSession || dismissedRecoveryBanner) return null;

    const answeredCnt = Object.values(recoverableExamSession.answers || {}).filter(
      (v) => v && v.trim().length > 0
    ).length;
    const wWords =
      (recoverableExamSession.writingSubmission?.task1WordCount || 0) +
      (recoverableExamSession.writingSubmission?.task2WordCount || 0);
    const sWords =
      (recoverableExamSession.speakingSubmission?.part1WordCount || 0) +
      (recoverableExamSession.speakingSubmission?.part2WordCount || 0) +
      (recoverableExamSession.speakingSubmission?.part3WordCount || 0);
    const savedTimeLabel = recoverableExamSession.savedAt
      ? new Date(recoverableExamSession.savedAt).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : '';

    const handleResumeFromBanner = () => {
      if (!inProgressMap[recoverableExamSession.testId]) {
        setInProgressMap((prev) => ({
          ...prev,
          [recoverableExamSession.testId]: recoverableExamSession,
        }));
      }
      handleResumeInProgressTest(recoverableExamSession.testId);
    };

    const isLanding = variant === 'landing';

    return (
      <>
        {/* Mobile (< 768px) for BOTH Landing & In-App views: slim 1-row bar (above MobileBottomNav in-app) */}
        <div
          className={`md:hidden fixed left-0 right-0 border-t-2 border-[#FF9600] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 py-2 shadow-xl ${
            isLanding
              ? 'bottom-0 z-50 safe-area-pb'
              : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#FFF4E5] dark:bg-amber-950 text-[#E58700] border border-[#FF9600]">
                <Save className="h-3.5 w-3.5" />
              </span>
              <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                Đang làm dở: {recoverableExamSession.testTitle || 'Đề thi VSTEP'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-inline-trigger="true"
                onClick={handleResumeFromBanner}
                className="btn-duo-orange inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-black cursor-pointer whitespace-nowrap"
              >
                <Play className="h-3 w-3 fill-white shrink-0" />
                <span>Tiếp tục</span>
              </button>
              <button
                type="button"
                data-inline-trigger="true"
                onClick={handleDismissRecoveryBanner}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 cursor-pointer"
                title="Ẩn thông báo này"
                aria-label="Ẩn thông báo này"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Full floating recovery card (Desktop >= 768px only) */}
        <div
          className={`hidden md:block fixed ${
            isLanding
              ? 'bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:bottom-4'
          } right-4 left-auto max-w-md z-50 rounded-3xl border-2 border-[#FF9600] border-b-4 border-b-[#E58700] bg-white dark:bg-slate-900 p-4 shadow-2xl`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFF4E5] dark:bg-amber-950 text-[#E58700] border border-[#FF9600]">
                <Save className="h-4 w-4" />
              </span>
              <div>
                <span className="block text-xs font-black uppercase tracking-wider text-[#E58700] dark:text-amber-400">
                  Tự động lưu nháp • {savedTimeLabel ? `Lưu lúc ${savedTimeLabel}` : 'Vừa lưu'}
                </span>
                <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white line-clamp-1">
                  {recoverableExamSession.testTitle || 'Đề thi VSTEP đang làm dở'}
                </h4>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismissRecoveryBanner}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 cursor-pointer"
              title="Ẩn thông báo này"
              aria-label="Ẩn thông báo này"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-0.5">
              {recoverableExamSession.mode === 'exam' ? 'Chế độ Thi thử' : 'Chế độ Luyện tập'}
            </span>
            {answeredCnt > 0 && (
              <span className="rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2 py-0.5">
                Đã khoanh {answeredCnt} câu
              </span>
            )}
            {wWords > 0 && (
              <span className="rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 px-2 py-0.5">
                Writing: {wWords} từ
              </span>
            )}
            {sWords > 0 && (
              <span className="rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2 py-0.5">
                Speaking: {sWords} từ
              </span>
            )}
            {(recoverableExamSession.timeRemainingSeconds || 0) > 0 && (
              <span className="rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2 py-0.5">
                Còn {formatClock(recoverableExamSession.timeRemainingSeconds)}
              </span>
            )}
          </div>

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleDismissRecoveryBanner}
              className="btn-duo-white rounded-xl px-3 py-1.5 text-[11px] font-black cursor-pointer"
            >
              Để sau
            </button>
            <button
              type="button"
              onClick={handleResumeFromBanner}
              className="btn-duo-orange inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-[11px] font-black cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>Tiếp tục làm bài ngay</span>
            </button>
          </div>
        </div>
      </>
    );
  };

  // LANDING VIEW (Home / Showcase)
  if (currentScreen === 'landing') {
    return (
      <>
        <LandingPageView
          totalPublishedExams={visibleTests.length}
          unreadFeedbackCount={unreadFeedbackCount}
          onStartSampleTest={() => {
            if (!currentUser) {
              setIsLoginModalOpen(true);
              return;
            }
            setCurrentScreen('selection');
            handleRequestStartTest('test-1');
          }}
          onOpenLoginModal={() => setIsLoginModalOpen(true)}
          onDirectEnterSystem={() => setCurrentScreen('selection')}
          onOpenFeedbackModal={() =>
            openFeedbackWithContext({ contextScreen: 'landing' })
          }
          onOpenAdminFeedbackModal={() => setIsAdminFeedbackModalOpen(true)}
        />
        {renderFirestoreToast()}
        {renderReloadRecoveryBanner('landing')}
        <LoginModal
          isOpen={isLoginModalOpen}
          onClose={() => setIsLoginModalOpen(false)}
          onSuccess={() => setCurrentScreen('selection')}
        />
        <FeedbackModal
          isOpen={isFeedbackModalOpen}
          onClose={() => setIsFeedbackModalOpen(false)}
          contextData={feedbackContextData}
        />
        {isAdminFeedbackModalOpen && (
          <React.Suspense fallback={<LazyModalSkeleton label="Đang tải trung tâm phản hồi..." />}>
            <AdminFeedbackModal
              isOpen={isAdminFeedbackModalOpen}
              onClose={() => setIsAdminFeedbackModalOpen(false)}
              reports={feedbackReports}
            />
          </React.Suspense>
        )}
      </>
    );
  }

  // BUILDER VIEW (Protected - only for Super Admin, Admin, and Co-teachers)
  if (currentScreen === 'builder') {
    if (!canManageExams) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-6 select-none font-sans">
          <div className="max-w-md w-full bg-white dark:bg-slate-800 p-8 rounded-3xl shadow-xl text-center border border-slate-200 dark:border-slate-700">
            <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-4 shadow-xs">
              <Lock className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-black text-slate-900 dark:text-white">
              Khu vực dành riêng cho Quản trị viên
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 mb-6 leading-relaxed">
              Tính năng soạn thảo và chỉnh sửa đề thi chỉ khả dụng cho Super Admin ({SUPER_ADMIN_EMAILS[0]}) và Giáo viên được phân quyền.
            </p>
            <button
              type="button"
              onClick={() => setCurrentScreen('selection')}
              className="w-full py-3 rounded-2xl bg-[#58CC02] hover:bg-[#46a302] text-white font-black text-xs shadow-md border-b-2 border-[#3c8c02] transition-all cursor-pointer"
            >
              Quay lại Danh sách Đề thi
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
        <ErrorBoundary
          screenName="builder"
          resetKey={editingTest?.id || 'new-builder'}
          onGoHome={() => {
            setEditingTest(null);
            setEditingQuestions(null);
            setCurrentScreen('selection');
          }}
        >
          <React.Suspense fallback={<LazySectionSkeleton label="Đang tải Trình soạn thảo đề thi..." />}>
            <ExamBuilderView
              key={editingTest?.id || 'new-builder'}
              initialTest={editingTest}
              initialQuestions={editingQuestions}
              allTests={allTests}
              customQuestionsMap={customQuestionsMap}
              onOpenTestForEdit={handleOpenEditExam}
              onBack={() => {
                setEditingTest(null);
                setEditingQuestions(null);
                setCurrentScreen('selection');
              }}
              onTestSaved={handleTestSaved}
              onSaveProgress={syncSavedTestIntoState}
            />
          </React.Suspense>
        </ErrorBoundary>
        {renderFirestoreToast()}
      </div>
    );
  }

  // SELECTION VIEW
  if (currentScreen === 'selection') {
    const pendingTestObj = allTests.find((t) => t.id === pendingStartTestId) || TESTS_LIST[0];
    const existingInProgressForPending = inProgressMap[pendingStartTestId];

    return (
      <>
        <TestSelectionView
          tests={visibleTests}
          selectedMode={examMode}
          onSelectMode={setExamMode}
          selectedSkillPackage={selectedSkillPackage}
          onSelectSkillPackage={setSelectedSkillPackage}
          onStartTest={handleRequestStartTest}
          onResumeTest={handleResumeInProgressTest}
          onRestartTest={handleRestartTestFromScratch}
          onUploadAudio={handleUploadAudio}
          customAudioName={customAudioName}
          onOpenCreateExam={handleOpenCreateExam}
          onOpenAiPdfModal={() => {
            if (canManageExams) {
              setIsAiPdfModalOpen(true);
            } else if (!currentUser) {
              setIsLoginModalOpen(true);
            }
          }}
          onEditTest={handleOpenEditExam}
          onPublishDraftTest={handleQuickPublishDraftTest}
          onOpenHistory={(testId?: string) => {
            setHistoryFilterTestId(testId || null);
            setIsHistoryModalOpen(true);
          }}
          onOpenProfile={() => setIsProfileModalOpen(true)}
          onBackToLanding={() => {
            setSelectionInitialTab('home');
            setCurrentScreen('landing');
          }}
          onOpenFeedback={() =>
            openFeedbackWithContext({ contextScreen: 'selection' })
          }
          onOpenAdminFeedback={() => setIsAdminFeedbackModalOpen(true)}
          isAdminFeedbackOpen={isAdminFeedbackModalOpen}
          unreadFeedbackCount={unreadFeedbackCount}
          onDeleteCustomTest={handleDeleteAnyTest}
          inProgressMap={inProgressMap}
          completedScoresMap={completedScoresMap}
          testAttemptSummariesMap={testAttemptSummariesMap}
          customQuestionsMap={customQuestionsMap}
          initialTab={selectionInitialTab}
        />
        {renderFirestoreToast()}
        {renderReloadRecoveryBanner('selection')}

        {/* Pre-Start Part & Timer Configuration Modal (Item 15 & 16) */}
        {preStartModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
            <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 p-6 sm:p-7 shadow-2xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] dark:border-slate-700 dark:border-b-slate-950 my-8">
              <div className="flex items-start justify-between gap-3 pb-4 border-b-2 border-[#F0F0F0] dark:border-slate-800">
                <div>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#D7FFB8] dark:bg-emerald-950 text-[#46A302] dark:text-lime-300 border-2 border-[#58CC02] border-b-3 border-b-[#46A302] text-[11px] font-black mb-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    THIẾT LẬP PHÒNG THI VSTEP 4 KỸ NĂNG
                  </span>
                  <h3 className="text-xl sm:text-2xl font-black text-[#3C3C3C] dark:text-white">
                    {pendingTestObj.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreStartModalOpen(false)}
                  className="btn-duo-white p-2 rounded-xl text-slate-500 hover:text-slate-800 cursor-pointer"
                  title="Đóng"
                 aria-label="Đóng">
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Resume Banner if an in-progress attempt exists */}
              {existingInProgressForPending && (
                <div className="mt-4 p-4 rounded-2xl bg-[#FFF4E5] dark:bg-amber-950/50 border-2 border-[#FF9600] border-b-4 border-b-[#E58700] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-[#FF9600]" />
                      <span>Bạn đang có bài làm dở ở bộ đề này!</span>
                    </div>
                    <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 mt-0.5">
                      Đã làm{' '}
                      {
                        Object.values(existingInProgressForPending.answers || {}).filter(
                          (v) => v && v.trim().length > 0
                        ).length
                      }
                      /75 câu Nghe–Đọc
                      {existingInProgressForPending.writingSubmission &&
                      (existingInProgressForPending.writingSubmission.task1WordCount > 0 ||
                        existingInProgressForPending.writingSubmission.task2WordCount > 0)
                        ? ' + bài Viết'
                        : ''}
                      {existingInProgressForPending.speakingSubmission &&
                      (existingInProgressForPending.speakingSubmission.part1WordCount > 0 ||
                        existingInProgressForPending.speakingSubmission.part2WordCount > 0 ||
                        existingInProgressForPending.speakingSubmission.part3WordCount > 0 ||
                        Boolean(existingInProgressForPending.speakingSubmission.part1AudioDataUrl) ||
                        Boolean(existingInProgressForPending.speakingSubmission.part2AudioDataUrl) ||
                        Boolean(existingInProgressForPending.speakingSubmission.part3AudioDataUrl))
                        ? ' + bài Nói'
                        : ''}{' '}
                      (4 kỹ năng L-R-W-S) · Chế độ:{' '}
                      {existingInProgressForPending.mode === 'exam' ? 'Thi thử' : 'Luyện tập'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResumeInProgressTest(pendingStartTestId)}
                    className="btn-duo-orange px-4 py-2.5 rounded-xl text-xs font-black shrink-0 cursor-pointer"
                  >
                    Làm tiếp bài đang dở →
                  </button>
                </div>
              )}

              {/* Mode Switcher */}
              <div className="mt-5">
                <label className="block text-xs font-black uppercase tracking-wider text-[#777777] dark:text-slate-400 mb-2.5">
                  1. Chọn chế độ làm bài
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => setExamMode('exam')}
                    className={`p-4 rounded-2xl border-2 border-b-4 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                      examMode === 'exam'
                        ? 'border-[#58CC02] border-b-[#46A302] bg-[#D7FFB8]/45 dark:bg-emerald-950/40'
                        : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 hover:border-[#58CC02]'
                    }`}
                  >
                    <div className="font-black text-sm text-[#3C3C3C] dark:text-white flex items-center justify-between">
                      <span>Thi thử (Mock Exam)</span>
                      <span
                        className={`h-3.5 w-3.5 rounded-full border-2 ${
                          examMode === 'exam'
                            ? 'bg-[#58CC02] border-[#46A302]'
                            : 'bg-white border-[#CECECE]'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-1.5 leading-relaxed">
                      Chọn trọn bộ 4 kỹ năng (Listening, Reading, Writing, Speaking), bấm giờ chuẩn VSTEP &amp; tự động nộp khi hết giờ.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExamMode('practice')}
                    className={`p-4 rounded-2xl border-2 border-b-4 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                      examMode === 'practice'
                        ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/55 dark:bg-sky-950/40'
                        : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 hover:border-[#1CB0F6]'
                    }`}
                  >
                    <div className="font-black text-sm text-[#3C3C3C] dark:text-white flex items-center justify-between">
                      <span>Luyện tập (Practice)</span>
                      <span
                        className={`h-3.5 w-3.5 rounded-full border-2 ${
                          examMode === 'practice'
                            ? 'bg-[#1CB0F6] border-[#1899D6]'
                            : 'bg-white border-[#CECECE]'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-1.5 leading-relaxed">
                      Chọn từng Part lẻ tùy thích (gồm cả Speaking Part 1, 2, 3), tùy chỉnh thời gian hoặc không giới hạn giờ.
                    </p>
                  </button>
                </div>
              </div>

              {/* Section / Part Selection */}
              {examMode === 'exam' ? (
                <div className="mt-5">
                  <label className="block text-xs font-black uppercase tracking-wider text-[#777777] dark:text-slate-400 mb-2.5">
                    2. Chọn Kỹ năng Thi thử VSTEP (4 Kỹ năng L - R - W - S)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExamSkillsSelected((prev) => ({ ...prev, listening: !prev.listening }))
                      }
                      className={`p-3.5 rounded-2xl border-2 border-b-4 text-left flex items-start gap-3 transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                        examSkillsSelected.listening
                          ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/55 dark:bg-sky-950/40'
                          : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 opacity-75 hover:border-[#1CB0F6]'
                      }`}
                    >
                      {examSkillsSelected.listening ? (
                        <CheckSquare className="h-5 w-5 text-[#1CB0F6] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs sm:text-sm font-black text-[#3C3C3C] dark:text-white flex items-center gap-1.5">
                          <Headphones className="h-4 w-4 text-[#1CB0F6]" />
                          <span>1. Full Listening</span>
                        </div>
                        <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-0.5">
                          Part 1–3 (35 câu · 40 phút)
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExamSkillsSelected((prev) => ({ ...prev, reading: !prev.reading }))
                      }
                      className={`p-3.5 rounded-2xl border-2 border-b-4 text-left flex items-start gap-3 transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                        examSkillsSelected.reading
                          ? 'border-[#58CC02] border-b-[#46A302] bg-[#D7FFB8]/45 dark:bg-emerald-950/40'
                          : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 opacity-75 hover:border-[#58CC02]'
                      }`}
                    >
                      {examSkillsSelected.reading ? (
                        <CheckSquare className="h-5 w-5 text-[#58CC02] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs sm:text-sm font-black text-[#3C3C3C] dark:text-white flex items-center gap-1.5">
                          <BookOpen className="h-4 w-4 text-[#58CC02]" />
                          <span>2. Full Reading</span>
                        </div>
                        <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-0.5">
                          Passage 1–4 (40 câu · 60 phút)
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExamSkillsSelected((prev) => ({ ...prev, writing: !prev.writing }))
                      }
                      className={`p-3.5 rounded-2xl border-2 border-b-4 text-left flex items-start gap-3 transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                        examSkillsSelected.writing
                          ? 'border-[#CE82FF] border-b-[#A560E8] bg-[#F3E5FF]/55 dark:bg-purple-950/40'
                          : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 opacity-75 hover:border-[#CE82FF]'
                      }`}
                    >
                      {examSkillsSelected.writing ? (
                        <CheckSquare className="h-5 w-5 text-[#A560E8] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs sm:text-sm font-black text-[#3C3C3C] dark:text-white flex items-center gap-1.5">
                          <PenTool className="h-4 w-4 text-[#A560E8]" />
                          <span>3. Full Writing</span>
                        </div>
                        <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-0.5">
                          Task 1 &amp; Task 2 (60 phút)
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExamSkillsSelected((prev) => ({ ...prev, speaking: !prev.speaking }))
                      }
                      className={`p-3.5 rounded-2xl border-2 border-b-4 text-left flex items-start gap-3 transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                        examSkillsSelected.speaking
                          ? 'border-[#FF4B4B] border-b-[#EA2B2B] bg-[#FFDFE0]/55 dark:bg-rose-950/40'
                          : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 dark:border-slate-700 opacity-75 hover:border-[#FF4B4B]'
                      }`}
                    >
                      {examSkillsSelected.speaking ? (
                        <CheckSquare className="h-5 w-5 text-[#FF4B4B] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs sm:text-sm font-black text-[#3C3C3C] dark:text-white flex items-center gap-1.5">
                          <Mic className="h-4 w-4 text-[#FF4B4B]" />
                          <span>4. Full Speaking</span>
                        </div>
                        <p className="text-[11px] font-bold text-[#777777] dark:text-slate-400 mt-0.5">
                          Part 1, 2 &amp; 3 Mind-map (12 phút)
                        </p>
                      </div>
                    </button>
                  </div>

                  {/* Strict Fullscreen & Tab-Switch Proctoring Toggle */}
                  <div className="mt-4 rounded-2xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-3.5 flex items-center justify-between gap-3">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none flex-1">
                      <input
                        type="checkbox"
                        checked={strictExamMode}
                        onChange={(e) => setStrictExamMode(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded accent-[#58CC02]"
                      />
                      <div>
                        <span className="block text-xs font-black text-slate-900 dark:text-white">
                          Chế độ Phòng thi nghiêm ngặt (Toàn màn hình &amp; Cảnh báo chuyển tab)
                        </span>
                        <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                          Tự động mở Fullscreen và phát cảnh báo nhắc nhở nếu thí sinh rời khỏi cửa sổ bài thi.
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              ) : (
                <>
                  {/* Practice Mode: Granular Part Picker */}
                  <div className="mt-5">
                    <div className="flex items-center justify-between mb-2.5 flex-wrap gap-2">
                      <label className="text-xs font-black uppercase tracking-wider text-[#777777] dark:text-slate-400">
                        2. Chọn các Part muốn luyện tập ({selectedPartsForSession.length}/{ALL_PRACTICE_PARTS.length} Part)
                      </label>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPartsForSession(['L1', 'R1', 'W1', 'S1']);
                            setPracticeTimerType('custom');
                            setCustomMinutesInput(30);
                          }}
                          className="btn-duo-orange px-2.5 py-1 rounded-xl text-[11px] font-black cursor-pointer"
                          title="Chọn nhanh 4 kỹ năng rút gọn (L1 + R1 + W1 + S1) trong 30 phút"
                        >
                          ⚡ Mini VSTEP 30 Phút (4 Kỹ năng)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedPartsForSession(ALL_PRACTICE_PARTS)}
                          className="btn-duo-white px-2.5 py-1 rounded-xl text-[11px] font-black text-[#46A302] cursor-pointer"
                        >
                          Chọn tất cả
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedPartsForSession(['L1'])}
                          className="btn-duo-white px-2.5 py-1 rounded-xl text-[11px] font-black text-slate-500 cursor-pointer"
                        >
                          Bỏ chọn
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto p-1">
                      {PART_METADATA.map((part) => {
                        const checked = selectedPartsForSession.includes(part.key);
                        const isL = part.key.startsWith('L');
                        const isR = part.key.startsWith('R');
                        const isW = part.key.startsWith('W');
                        const checkedStyle = isL
                          ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/55 text-[#3C3C3C] dark:text-white'
                          : isR
                          ? 'border-[#58CC02] border-b-[#46A302] bg-[#D7FFB8]/45 text-[#3C3C3C] dark:text-white'
                          : isW
                          ? 'border-[#CE82FF] border-b-[#A560E8] bg-[#F3E5FF]/55 text-[#3C3C3C] dark:text-white'
                          : 'border-[#FF4B4B] border-b-[#EA2B2B] bg-[#FFDFE0]/55 text-[#3C3C3C] dark:text-white';
                        const iconColor = isL
                          ? 'text-[#1CB0F6]'
                          : isR
                          ? 'text-[#58CC02]'
                          : isW
                          ? 'text-[#A560E8]'
                          : 'text-[#FF4B4B]';

                        return (
                          <button
                            key={part.key}
                            type="button"
                            onClick={() => {
                              setSelectedPartsForSession((prev) =>
                                prev.includes(part.key)
                                  ? prev.length > 1
                                    ? prev.filter((k) => k !== part.key)
                                    : prev
                                  : [...prev, part.key]
                              );
                            }}
                            className={`p-2.5 rounded-xl border-2 border-b-4 text-left flex items-center gap-2 transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                              checked
                                ? checkedStyle
                                : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800 text-slate-500'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className={`h-4 w-4 ${iconColor} shrink-0`} />
                            ) : (
                              <Square className="h-4 w-4 text-slate-400 shrink-0" />
                            )}
                            <div className="truncate">
                              <div className="text-xs font-black truncate">{part.label}</div>
                              <div className="text-xs font-bold text-slate-400">
                                Đề xuất: {part.suggestedMinutes} phút
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Practice Mode Timer Selector */}
                  <div className="mt-5">
                    <label className="block text-xs font-black uppercase tracking-wider text-[#777777] dark:text-slate-400 mb-2.5">
                      3. Thời gian làm bài Luyện tập
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <button
                        type="button"
                        onClick={() => setPracticeTimerType('suggested')}
                        className={`p-3 rounded-2xl border-2 border-b-4 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                          practiceTimerType === 'suggested'
                            ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/50 dark:bg-sky-950/40'
                            : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-black text-[#3C3C3C] dark:text-white">
                          Hệ thống đề xuất ({suggestedPracticeMinutes} phút)
                        </div>
                        <p className="text-xs font-bold text-slate-500 mt-0.5">
                          Tự động tính theo số Part đã chọn
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPracticeTimerType('custom')}
                        className={`p-3 rounded-2xl border-2 border-b-4 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                          practiceTimerType === 'custom'
                            ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/50 dark:bg-sky-950/40'
                            : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-black text-[#3C3C3C] dark:text-white flex items-center justify-between gap-2">
                          <span>Tự chọn số phút:</span>
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={customMinutesInput}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setCustomMinutesInput(Math.max(1, Number(e.target.value) || 15))
                            }
                            className="w-16 px-2 py-0.5 rounded-lg border-2 border-[#1CB0F6] bg-white dark:bg-slate-900 text-xs font-black text-center"
                          />
                        </div>
                        <p className="text-xs font-bold text-slate-500 mt-0.5">
                          Đếm ngược theo ý thích của bạn
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPracticeTimerType('untimed')}
                        className={`p-3 rounded-2xl border-2 border-b-4 text-left transition-all active:border-b-2 active:translate-y-0.5 cursor-pointer ${
                          practiceTimerType === 'untimed'
                            ? 'border-[#1CB0F6] border-b-[#1899D6] bg-[#DDF4FF]/50 dark:bg-sky-950/40'
                            : 'border-[#E5E5E5] border-b-[#CECECE] bg-white dark:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-black text-[#3C3C3C] dark:text-white">
                          Không giới hạn giờ
                        </div>
                        <p className="text-xs font-bold text-slate-500 mt-0.5">
                          Đồng hồ đếm tiến để theo dõi thời gian học
                        </p>
                      </button>
                    </div>
                  </div>
                </>
              )}

              {/* Modal Actions */}
              <div className="mt-6 pt-4 border-t-2 border-[#F0F0F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setPreStartModalOpen(false);
                    setIsEquipmentCheckOpen(true);
                  }}
                  className="btn-duo-white px-4 py-2.5 rounded-2xl text-xs font-black text-[#1899D6] flex items-center gap-1.5 cursor-pointer"
                >
                  <Headphones className="h-4 w-4 text-[#1CB0F6]" />
                  <span>Kiểm tra Tai nghe &amp; Micro</span>
                </button>

                <div className="flex items-center gap-3 ml-auto">
                  <button
                    type="button"
                    onClick={() => setPreStartModalOpen(false)}
                    className="btn-duo-white px-5 py-3 rounded-2xl text-xs sm:text-sm font-black cursor-pointer"
                  >
                    Đóng lại
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmLaunchFromPreStart}
                    className={`${
                      examMode === 'exam' ? 'btn-duo-green' : 'btn-duo-blue'
                    } px-6 py-3 rounded-2xl text-xs sm:text-sm font-black flex items-center gap-2 cursor-pointer`}
                  >
                    <Play className="h-4 w-4 fill-white" />
                    <span>
                      {examMode === 'exam' ? 'Vào phòng Thi thử ngay' : 'Bắt đầu Luyện tập ngay'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Pre-Exam Equipment Check Modal (Headphones & Microphone Verification) */}
        <EquipmentCheckModal
          isOpen={isEquipmentCheckOpen}
          testTitle={pendingTestObj.title}
          mode={examMode}
          needsListening={
            examMode === 'exam'
              ? examSkillsSelected.listening
              : selectedPartsForSession.some((p) => p.startsWith('L'))
          }
          needsSpeaking={
            examMode === 'exam'
              ? examSkillsSelected.speaking
              : selectedPartsForSession.some((p) => p.startsWith('S'))
          }
          onClose={() => {
            setIsEquipmentCheckOpen(false);
            setPreStartModalOpen(true);
          }}
          onRememberInSessionChange={(skip) => {
            setSkipEquipmentCheckInSession(skip);
            setSkipEquipmentCheckSession(skip);
          }}
          onConfirmEnterRoom={(skipFutureChecksInSession) => {
            setSkipEquipmentCheckInSession(skipFutureChecksInSession);
            setSkipEquipmentCheckSession(skipFutureChecksInSession);
            executeLaunchExamRoom();
          }}
        />

        {/* AI PDF Extraction Modal (Lazy Loaded) */}
        {isAiPdfModalOpen && (
          <React.Suspense fallback={<LazyModalSkeleton label="Đang mở công cụ nhập đề PDF AI..." />}>
            <AiPdfUploadModal
              isOpen={isAiPdfModalOpen}
              onClose={() => setIsAiPdfModalOpen(false)}
              onExamExtracted={(newTest, newQuestions) => {
                setEditingTest(newTest);
                setEditingQuestions(newQuestions);
                setCurrentScreen('builder');
              }}
            />
          </React.Suspense>
        )}

        {/* Login Modal */}
        <LoginModal
          isOpen={isLoginModalOpen}
          onClose={() => setIsLoginModalOpen(false)}
        />

        {/* User Exam History Modal (Lazy Loaded) */}
        {isHistoryModalOpen && (
          <React.Suspense fallback={<LazyModalSkeleton label="Đang tải lịch sử làm bài..." />}>
            <ExamHistoryModal
              isOpen={isHistoryModalOpen}
              onClose={() => {
                setIsHistoryModalOpen(false);
                setHistoryFilterTestId(null);
              }}
              tests={visibleTests}
              inProgressMap={inProgressMap}
              onResumeTest={handleResumeInProgressTest}
              onRestartTest={handleRestartTestFromScratch}
              onRetakeTest={handleRequestStartTest}
              onReviewAttempt={handleReviewHistoricalAttempt}
              initialTestFilter={historyFilterTestId}
            />
          </React.Suspense>
        )}

        {/* Personal Profile Modal (Lazy Loaded) */}
        {isProfileModalOpen && (
          <React.Suspense fallback={<LazyModalSkeleton label="Đang mở hồ sơ cá nhân..." />}>
            <UserProfileModal
              isOpen={isProfileModalOpen}
              onClose={() => setIsProfileModalOpen(false)}
            />
          </React.Suspense>
        )}

        {/* Student Feedback & Bug Report Modal */}
        <FeedbackModal
          isOpen={isFeedbackModalOpen}
          onClose={() => setIsFeedbackModalOpen(false)}
          contextData={feedbackContextData}
        />

        {/* Admin Notification Center Modal (Lazy Loaded) */}
        {isAdminFeedbackModalOpen && (
          <React.Suspense fallback={<LazyModalSkeleton label="Đang tải trung tâm phản hồi..." />}>
            <AdminFeedbackModal
              isOpen={isAdminFeedbackModalOpen}
              onClose={() => setIsAdminFeedbackModalOpen(false)}
              reports={feedbackReports}
            />
          </React.Suspense>
        )}

        {/* Floating Non-blocking Background Audio Cloud Sync Progress Bar */}
        <AudioCloudSyncBanner />
      </>
    );
  }

  // RESULTS VIEW (Supports Interactive Full Solution Review in both Exam and Practice modes — Item 17)
  if (currentScreen === 'results') {
    const hasWritingInSession =
      selectedPartsForSession.includes('W1') || selectedPartsForSession.includes('W2');
    const hasSpeakingInSession =
      selectedPartsForSession.includes('S1') ||
      selectedPartsForSession.includes('S2') ||
      selectedPartsForSession.includes('S3');
    return (
      <>
        <ErrorBoundary
          screenName="results"
          resetKey={activeAttemptId || selectedTestId}
          onGoHome={handleBackToTests}
        >
          <React.Suspense fallback={<div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10"><LazySectionSkeleton label="Đang tải trang Kết quả & Phân tích điểm..." /></div>}>
            <ResultsView
            questions={sessionMcqQuestions}
            answers={answers}
            timeSpentSeconds={elapsedSeconds || Math.max(0, initialTimeSeconds - timeRemainingSeconds)}
            testTitle={activeTestMetadata.title}
            mode={examMode}
            selectedParts={selectedPartsForSession}
            saveStatus={submissionSaveStatus}
            saveError={submissionSaveError}
            onRetrySave={handleRetrySaveSubmission}
            speakingUploadProgress={speakingUploadProgress}
            speakingAudioUploadFailed={speakingAudioUploadFailed}
            isRetryingSpeakingAudio={isRetryingSpeakingAudio}
            onRetrySpeakingAudioUpload={handleRetrySpeakingAudioUpload}
            writingSubmission={hasWritingInSession ? writingSubmission : undefined}
            writingTasks={activeTestMetadata.writingTasks || SAMPLE_B1_WRITING_TASKS}
            writingScores={writingScores}
            initialWritingEvaluation={activeWritingAiEval}
            onWritingGraded={(scores, fullEvaluation) => {
              if (fullEvaluation) {
                setActiveWritingAiEval(fullEvaluation);
              }
              if (activeAttemptId) {
                const recalc = calculateExamResults(
                  sessionMcqQuestions,
                  answers,
                  elapsedSeconds,
                  scores,
                  speakingScores
                );
                const wScore10 =
                  typeof fullEvaluation?.vstepWritingScore10 === 'number'
                    ? fullEvaluation.vstepWritingScore10
                    : recalc.writingScore10;
                updateAttemptAiEvaluationInFirestore(
                  currentUser?.uid || 'guest',
                  activeAttemptId,
                  {
                    writingScore: scores.task1Score + scores.task2Score,
                    writingScore10: wScore10,
                    ...(examMode === 'exam'
                      ? { vstepBandScore: Number((recalc.overallPercentage / 10).toFixed(1)) }
                      : {}),
                    aiWritingEvaluation: fullEvaluation,
                  }
                ).catch(() => {});
              }
            }}
            speakingSubmission={hasSpeakingInSession ? speakingSubmission : undefined}
            speakingTasks={activeTestMetadata.speakingTasks || SAMPLE_VSTEP_SPEAKING_TASKS}
            speakingScores={speakingScores}
            initialSpeakingEvaluation={activeSpeakingAiEval}
            onSpeakingGraded={(scores, fullEvaluation) => {
              if (fullEvaluation) {
                setActiveSpeakingAiEval(fullEvaluation);
              }
              if (activeAttemptId) {
                const recalc = calculateExamResults(
                  sessionMcqQuestions,
                  answers,
                  elapsedSeconds,
                  writingScores,
                  scores
                );
                updateAttemptAiEvaluationInFirestore(
                  currentUser?.uid || 'guest',
                  activeAttemptId,
                  {
                    speakingScore: scores.overallBand10,
                    ...(examMode === 'exam'
                      ? { vstepBandScore: Number((recalc.overallPercentage / 10).toFixed(1)) }
                      : {}),
                    aiSpeakingEvaluation: fullEvaluation,
                  }
                ).catch(() => {});
              }
            }}
            initialAiDiagnostic={activeAiDiagnostic}
            teacherFeedback={activeTeacherFeedback}
            onAiDiagnosticGenerated={(report) => {
              setActiveAiDiagnostic(report);
              if (activeAttemptId) {
                updateAttemptAiEvaluationInFirestore(
                  currentUser?.uid || 'guest',
                  activeAttemptId,
                  {
                    aiDiagnosticReport: report,
                  }
                ).catch(() => {});
              }
            }}
            onRetake={handleRetakeTest}
            onBackToTests={handleBackToTests}
            onOpenFeedback={() =>
              openFeedbackWithContext({
                contextScreen: 'results',
                testId: activeTestMetadata.id,
                testTitle: activeTestMetadata.title,
              })
            }
          />
          </React.Suspense>
        </ErrorBoundary>
        {renderFirestoreToast()}
        <FeedbackModal
          isOpen={isFeedbackModalOpen}
          onClose={() => setIsFeedbackModalOpen(false)}
          contextData={feedbackContextData}
        />
      </>
    );
  }

  // EXAM VIEW
  return (
    <ErrorBoundary
      screenName="exam"
      resetKey={selectedTestId}
      onBeforeFallback={persistExamSnapshotSynchronously}
      onGoHome={() => {
        persistExamSnapshotSynchronously();
        setCurrentScreen('selection');
      }}
    >
    <div className="min-h-screen bg-[#F7F9FA] dark:bg-slate-950 text-slate-800 dark:text-slate-100 pb-[calc(7.5rem+env(safe-area-inset-bottom,0px))] md:pb-20 select-none relative transition-colors duration-200">
      {/* Main Exam Content (Blurred when Paused — Items 11 & 15) */}
      <div
        className={`transition-all duration-200 ${
          isPaused ? 'blur-md pointer-events-none select-none' : ''
        }`}
      >
        {/* Top Header */}
        <ExamHeader
          timeRemainingSeconds={isTimedSession ? timeRemainingSeconds : 0}
          elapsedSeconds={elapsedSeconds}
          instructionText={currentGroup.instructionText || ''}
          subInstruction={currentGroup.subInstruction}
          currentPromptAudioScript={activePromptAudioScript}
          mode={examMode}
          strictProctoring={strictExamMode}
          isFullscreen={isFullscreen}
          tabSwitchCount={tabSwitchCount}
          onToggleFullscreen={handleToggleFullscreen}
          showAudioPlayer={currentGroup.section === 'LISTENING' && currentGroup.type !== 'transition'}
          onSubmitClick={handleOpenSubmitModal}
          onExitClick={handleBackToTests}
          onPauseClick={handlePauseExamRoom}
          onSaveAndExitPractice={examMode === 'practice' ? handleSaveAndExitPractice : undefined}
          onUploadAudioFile={handleUploadAudio}
          customAudioName={customAudioName}
          audioBadgeLabel={activeAudioBadgeLabel}
          isOnline={isOnline}
          lastSavedText={lastSavedText}
          cloudSyncStatus={cloudSyncStatus}
          onForceCloudSync={handleForceCloudSync}
          isScratchpadOpen={isScratchpadOpen}
          scratchpadBadgeCount={scratchpadBadgeCount}
          onToggleScratchpad={handleToggleScratchpad}
          onOpenShortcutsModal={handleOpenShortcutsModal}
          onOpenTranscript={
            examMode === 'practice' &&
            currentGroup.type === 'questions' &&
            currentGroup.section !== 'WRITING' &&
            currentGroup.section !== 'SPEAKING'
              ? handleOpenTranscriptPanel
              : undefined
          }
          onReportIssueClick={() => {
            const relNum =
              currentGroup.type === 'questions'
                ? getPartRelativeNumber(activeQuestionId, currentPartQuestionsForFooter)
                : currentGroup.type === 'speaking'
                ? activeSpeakingPartIndex + 1
                : activeWritingTaskIndex + 1;
            openFeedbackWithContext({
              contextScreen: 'exam',
              testId: activeTestMetadata.id,
              testTitle: activeTestMetadata.title,
              section: currentGroup.section,
              partNumber:
                currentGroup.partNumber ||
                (currentGroup.type === 'speaking'
                  ? activeSpeakingPartIndex + 1
                  : activeWritingTaskIndex + 1),
              questionNumber: relNum,
            });
          }}
        />

        {/* Main Question Arena, Section Transition, Writing Editor, or Speaking Stage */}
        <main className="w-full">
          {currentGroup.type === 'transition' ? (
            <SectionTransitionView
              section={currentGroup.section}
              selectedParts={selectedPartsForSession}
              sectionQuestionsCount={
                sessionMcqQuestions.filter((q) => q.section === currentGroup.section).length
              }
              onProceed={handleNextGroup}
            />
          ) : currentGroup.type === 'writing' ? (
            <React.Suspense fallback={<LazySectionSkeleton label="Đang mở khu vực làm bài Writing..." />}>
              <WritingSectionStage
                submission={writingSubmission}
                onChange={handleWritingSubmissionChange}
                mode={examMode}
                selectedParts={selectedPartsForSession}
                nextSectionLabel={
                  activeQuestionGroups.some((g) => g.type === 'speaking') &&
                  currentGroupIndex < activeQuestionGroups.length - 1
                    ? 'Chuyển sang Speaking'
                    : 'Nộp bài'
                }
                onProceedToReview={() => {
                  const hasSpeakingNext = activeQuestionGroups.some((g) => g.type === 'speaking');
                  if (hasSpeakingNext && currentGroupIndex < activeQuestionGroups.length - 1) {
                    handleNextGroup();
                  } else {
                    setIsSubmitModalOpen(true);
                  }
                }}
                tasks={activeWritingTasks}
                activeTaskIndex={activeWritingTaskIndex}
                onTaskIndexChange={setActiveWritingTaskIndex}
              />
            </React.Suspense>
          ) : currentGroup.type === 'speaking' ? (
            <React.Suspense fallback={<LazySectionSkeleton label="Đang mở khu vực làm bài Speaking..." />}>
              <SpeakingSectionStage
                submission={speakingSubmission}
                onChange={handleSpeakingSubmissionChange}
                onProceedToReview={handleOpenSubmitModal}
                tasks={activeSpeakingTasks}
                activePartIndex={activeSpeakingPartIndex}
                onPartIndexChange={setActiveSpeakingPartIndex}
                isPracticeMode={examMode === 'practice'}
                mode={examMode}
                selectedParts={selectedPartsForSession}
              />
            </React.Suspense>
          ) : activeExamQuestions.length === 0 ? (
            <LazySectionSkeleton label="Đang tải dữ liệu đề thi VSTEP..." />
          ) : (
            <React.Suspense fallback={<LazySectionSkeleton label="Đang tải câu hỏi phòng thi..." />}>
              <QuestionStage
                questions={currentQuestions}
                activeQuestionId={activeQuestionId}
                answers={answers}
                flagged={flagged}
                mode={examMode}
                externalScriptToggleCounter={scriptToggleCounter}
                externalHighlightTriggerCounter={highlightTriggerCounter}
                userHighlights={userHighlights}
                onUserHighlightsChange={setUserHighlights}
                eliminatedOptions={eliminatedOptions}
                onEliminatedOptionsChange={setEliminatedOptions}
                isScratchpadOpen={isScratchpadOpen}
                onToggleScratchpad={handleToggleScratchpad}
                onAppendToScratchpad={handleAppendToScratchpad}
                onOpenShortcutsModal={handleOpenShortcutsModal}
                keyboardShortcutsEnabled={keyboardShortcutsEnabled}
                onToggleKeyboardShortcuts={handleToggleKeyboardShortcuts}
                onAnswerChange={handleAnswerChange}
                onToggleFlag={handleToggleFlag}
                onSelectQuestion={setActiveQuestionId}
                onOpenZoomModal={setZoomCard}
              />
            </React.Suspense>
          )}
        </main>

        {/* Right Slide-out Summary Board Drawer (4 Skills L - R - W - S) */}
        <SummaryBoardDrawer
          isOpen={isSummaryDrawerOpen}
          onToggle={handleToggleSummaryDrawer}
          testTitle={activeTestMetadata.title}
          activeQuestionId={activeQuestionId}
          activeSection={currentGroup.section}
          activeWritingTaskIndex={activeWritingTaskIndex}
          activeSpeakingPartIndex={activeSpeakingPartIndex}
          answers={answers}
          flagged={flagged}
          writingSubmission={
            selectedPartsForSession.includes('W1') || selectedPartsForSession.includes('W2')
              ? writingSubmission
              : undefined
          }
          speakingSubmission={
            selectedPartsForSession.includes('S1') ||
            selectedPartsForSession.includes('S2') ||
            selectedPartsForSession.includes('S3')
              ? speakingSubmission
              : undefined
          }
          selectedParts={selectedPartsForSession}
          isPracticeMode={examMode === 'practice'}
          questions={activeExamQuestions}
          onSelectQuestion={handleSelectQuestionFromSummary}
          onSelectWritingTask={handleSelectWritingTaskFromSummary}
          onSelectSpeakingPart={handleSelectSpeakingPartFromSummary}
          onSubmitClick={() => setIsSubmitModalOpen(true)}
          onSaveAndExitPractice={examMode === 'practice' ? handleSaveAndExitPractice : undefined}
        />

        {/* Bottom Sticky Progress & Navigation Bar (Supports L - R - W - S) */}
        <ExamFooter
          progressPercent={progressPercent}
          section={currentGroup.section}
          partNumber={currentGroup.partNumber || 1}
          questionRangeLabel={currentGroup.rangeLabel}
          partQuestions={currentPartQuestionsForFooter}
          activeQuestionId={activeQuestionId}
          answers={answers}
          flagged={flagged}
          isPracticeMode={examMode === 'practice'}
          selectedParts={selectedPartsForSession}
          onSelectQuestion={handleSelectQuestionFromSummary}
          onToggleFlag={handleToggleFlag}
          activeWritingTaskIndex={activeWritingTaskIndex}
          writingSubmission={
            selectedPartsForSession.includes('W1') || selectedPartsForSession.includes('W2')
              ? writingSubmission
              : undefined
          }
          onSelectWritingTask={handleSelectWritingTaskFromSummary}
          activeSpeakingPartIndex={activeSpeakingPartIndex}
          speakingSubmission={
            selectedPartsForSession.includes('S1') ||
            selectedPartsForSession.includes('S2') ||
            selectedPartsForSession.includes('S3')
              ? speakingSubmission
              : undefined
          }
          onSelectSpeakingPart={handleSelectSpeakingPartFromSummary}
          onOpenSummary={handleToggleSummaryDrawer}
          canGoPrev={currentGroupIndex > 0}
          canGoNext={currentGroupIndex < activeQuestionGroups.length - 1}
          onPrev={handlePrevGroup}
          onNext={handleNextGroup}
        />
      </div>

      {/* PAUSE OVERLAY MODAL (Items 11 & 15) */}
      {isPaused && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 backdrop-blur-md p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white p-7 text-center shadow-2xl border-2 border-[#E5E5E5] border-b-8 border-b-[#CECECE] animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF4E5] text-[#FF9600] border-2 border-[#FF9600] border-b-4 border-b-[#E58700]">
              <Pause className="h-8 w-8" />
            </div>

            <h3 className="text-2xl font-black text-[#3C3C3C]">
              {examMode === 'exam' ? 'Đang Tạm Dừng Phòng Thi Thử' : 'Đang Tạm Dừng Luyện Tập'}
            </h3>
            <p className="mt-1 text-xs font-bold text-[#777777]">
              Màn hình đề thi đã được làm mờ để đảm bảo tính minh bạch. Tiến trình làm bài của bạn đã được sao lưu tự động.
            </p>

            {examMode === 'exam' ? (
              /* Exam Mode: 2 Clocks (Frozen Remaining Time + Cumulative Break Clock) */
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-2xl bg-[#DDF4FF]/50 p-4 border-2 border-[#1CB0F6] border-b-4 border-b-[#1899D6]">
                  <div className="text-[11px] font-black uppercase tracking-wider text-[#1899D6]">
                    Đồng hồ 1 · Thời gian còn lại
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-black text-[#3C3C3C]">
                    {formatClock(timeRemainingSeconds)}
                  </div>
                  <span className="mt-1 inline-block text-xs font-black text-[#1899D6] bg-white px-2.5 py-0.5 rounded-lg border border-[#1CB0F6]">
                    Đang đóng băng
                  </span>
                </div>

                <div className="rounded-2xl bg-[#FFF4E5] p-4 border-2 border-[#FF9600] border-b-4 border-b-[#E58700]">
                  <div className="text-[11px] font-black uppercase tracking-wider text-[#E58700]">
                    Đồng hồ 2 · Tổng thời gian nghỉ
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-black text-[#FF9600]">
                    {formatClock(totalPausedSeconds)}
                  </div>
                  <span className="mt-1 inline-block text-xs font-black text-[#E58700] bg-white px-2.5 py-0.5 rounded-lg border border-[#FF9600]">
                    Đang đếm cộng dồn
                  </span>
                </div>
              </div>
            ) : (
              /* Practice Mode: Elapsed Study Time Clock */
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-2xl bg-[#D7FFB8]/50 p-4 border-2 border-[#58CC02] border-b-4 border-b-[#46A302]">
                  <div className="text-[11px] font-black uppercase tracking-wider text-[#46A302]">
                    Thời gian đã luyện tập
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-black text-[#2B6600]">
                    {formatClock(elapsedSeconds)}
                  </div>
                  <span className="mt-1 inline-block text-xs font-black text-[#46A302]">
                    Đã tạm dừng đếm giờ
                  </span>
                </div>

                <div className="rounded-2xl bg-[#FFF4E5] p-4 border-2 border-[#FF9600] border-b-4 border-b-[#E58700]">
                  <div className="text-[11px] font-black uppercase tracking-wider text-[#E58700]">
                    Thời gian nghỉ giải lao
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-black text-[#FF9600]">
                    {formatClock(totalPausedSeconds)}
                  </div>
                  <span className="mt-1 inline-block text-xs font-black text-[#E58700]">
                    Đang cộng dồn
                  </span>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setIsPaused(false)}
                className="btn-duo-green w-full sm:flex-1 flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl text-sm font-black cursor-pointer"
              >
                <Play className="h-4 w-4 fill-white" />
                <span>Tiếp tục làm bài</span>
              </button>

              {examMode === 'practice' && (
                <button
                  type="button"
                  onClick={handleSaveAndExitPractice}
                  className="btn-duo-white w-full sm:flex-1 flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl text-sm font-black cursor-pointer"
                >
                  <Save className="h-4 w-4 text-[#1CB0F6]" />
                  <span>Lưu &amp; Làm tiếp sau</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TIME'S UP AUTO-SUBMIT MODAL (Item 15) */}
      {isTimeUpModalOpen && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-2xl border-2 border-[#FF4B4B] border-b-8 border-b-[#EA2B2B]">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFDFE0] text-[#FF4B4B] border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B]">
              <AlertTriangle className="h-9 w-9" />
            </div>
            <h3 className="text-2xl font-black text-[#3C3C3C]">Đã hết thời gian làm bài!</h3>
            <p className="mt-2 text-xs font-bold text-[#777777] leading-relaxed">
              Thời gian làm bài đã kết thúc. Hệ thống đã tự động ghi nhận toàn bộ câu trả lời của bạn để chấm điểm.
            </p>
            <button
              type="button"
              onClick={() => submitExamAndSave()}
              className="btn-duo-red mt-6 w-full py-3.5 rounded-2xl font-black text-sm cursor-pointer"
            >
              Nộp bài &amp; Xem Kết Quả Ngay
            </button>
          </div>
        </div>
      )}

      {/* TAB-SWITCH PROCTORING WARNING MODAL */}
      {isTabWarningModalOpen && (
        <div className="fixed inset-0 z-[96] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 p-7 text-center shadow-2xl border-2 border-[#FF9600] border-b-8 border-b-[#E58700] space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF4E5] dark:bg-amber-950 text-[#FF9600] border-2 border-[#FF9600] border-b-4 border-b-[#E58700]">
              <AlertTriangle className="h-8 w-8" />
            </div>
            <div>
              <span className="inline-block rounded-lg bg-rose-100 dark:bg-rose-950/80 px-2.5 py-0.5 text-[11px] font-black text-[#EA2B2B] dark:text-rose-300 uppercase tracking-wider">
                Cảnh báo Giám sát Phòng thi · Lần #{tabSwitchCount}
              </span>
              <h3 className="mt-2 text-xl font-black text-slate-900 dark:text-white">
                Phát hiện rời khỏi cửa sổ bài thi!
              </h3>
              <p className="mt-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                Trong kỳ thi VSTEP thực tế trên máy tính, việc chuyển tab hoặc thoát chế độ Toàn màn hình sẽ bị hệ thống giám sát ghi nhận. Bài làm hiện tại của bạn đã được tự động sao lưu an toàn.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsTabWarningModalOpen(false);
                  try {
                    if (!document.fullscreenElement) {
                      document.documentElement.requestFullscreen?.().catch(() => {});
                    }
                  } catch {
                    // Ignore
                  }
                }}
                className="btn-duo-green w-full py-3 rounded-2xl text-xs sm:text-sm font-black cursor-pointer"
              >
                Quay lại làm bài &amp; Bật Toàn màn hình
              </button>
            </div>
          </div>
        </div>
      )}

      {renderFirestoreToast()}

      {/* Submit Confirmation Dialog (Matches image_6294e89d.png) */}
      <SubmitModal
        isOpen={isSubmitModalOpen}
        timeRemainingSeconds={isTimedSession ? timeRemainingSeconds : elapsedSeconds}
        flaggedCount={Object.values(flagged).filter(Boolean).length}
        unansweredCount={Math.max(0, sessionMcqQuestions.length - answeredCount)}
        totalQuestions={sessionMcqQuestions.length}
        onContinue={() => setIsSubmitModalOpen(false)}
        onSubmit={handleConfirmSubmit}
      />

      {/* Stimulus Document Enlarge Modal */}
      <ImageZoomModal card={zoomCard} onClose={() => setZoomCard(null)} />

      {/* Login Modal */}
      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />

      {/* Student Feedback & Bug Report Modal inside Exam Room */}
      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        contextData={feedbackContextData}
      />

      {/* Floating / Docked Exam Scratchpad & Highlights Manager */}
      <ExamScratchpadDrawer
        isOpen={isScratchpadOpen}
        onClose={() => setIsScratchpadOpen(false)}
        activeSection={currentGroup.section}
        testTitle={activeTestMetadata.title}
        notesMap={scratchpadNotes}
        onChangeNotesMap={setScratchpadNotes}
        userHighlights={userHighlights}
        onRemoveHighlight={(id) =>
          setUserHighlights((prev) => prev.filter((h) => h.id !== id))
        }
        onClearAllHighlights={() => setUserHighlights([])}
      />

      {/* Keyboard Shortcuts Guide Modal */}
      <ExamShortcutsGuideModal
        isOpen={isShortcutsModalOpen}
        onClose={() => setIsShortcutsModalOpen(false)}
      />
    </div>
    </ErrorBoundary>
  );
}
