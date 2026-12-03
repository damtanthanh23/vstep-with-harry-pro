import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
} from 'firebase/firestore';
import { ref as storageRef, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import {
  db,
  storage,
  safeSetDoc,
  safeSetDocDetailed,
  safeDeleteDoc,
  canWriteToFirestore,
  estimateJsonBytes,
  FIRESTORE_MAX_SAFE_BYTES,
} from '../firebase';
import {
  TestMetadata,
  Question,
  UserExamAttempt,
  PartAudioMap,
  InProgressAttempt,
  PracticeAuditEntry,
  getExpectedMcqCountForParts,
} from '../types/exam';
import { WritingTask, SAMPLE_B1_WRITING_TASKS } from '../types/writing';
import { SpeakingSubmission, SpeakingTask, SAMPLE_VSTEP_SPEAKING_TASKS } from '../types/speaking';
import { loadTest1Questions } from '../data/test1Loader';
import { resolveAttemptWritingScore10 } from '../../shared/writingWordCap';
import {
  dataUrlToAudioBlob,
  deletePendingSpeakingAudio,
  getAudioExtensionFromMime,
  getPendingSpeakingAudiosForAttempt,
  getPendingSpeakingAudiosForUser,
  savePendingSpeakingAudio,
  SpeakingPartNumber,
} from '../utils/speakingAudioQueueIdb';

export interface CustomTestPayload {
  id: string;
  title: string;
  subtitle: string;
  description?: string;
  totalQuestions: number;
  durationMinutes: number;
  isAvailable: boolean;
  isCustom: boolean;
  status?: 'draft' | 'published';
  categoryTag?: string;
  createdAt: number;
  updatedAt?: number;
  creatorId: string;
  creatorEmail: string;
  audioMode?: 'single' | 'per_part';
  audioUrl?: string;
  audioFileName?: string;
  partAudioUrls?: PartAudioMap;
  partAudioFileNames?: PartAudioMap;
  questions: Question[];
  writingTasks?: WritingTask[];
  speakingTasks?: SpeakingTask[];
  vocabulary?: any[];
}

/**
 * Deduplicates shared passage-level articles/translations/images across Reading Passages 1-4
 * before saving to Firestore or localStorage so each passage is stored only ONCE on its first question
 * (Q36, Q46, Q56, Q66), preventing Firestore 1MiB document size limit errors.
 */
export function compactQuestionsForStorage(questions: Question[]): Question[] {
  const savedReadingPassageArticle: Record<number, boolean> = {};
  let r2GappedSaved = false;
  let r3MultiSaved = false;

  return questions.map((q) => {
    const clone: Question = { ...q };

    if (clone.section === 'READING' && clone.partNumber === 1 && clone.stimulusCard) {
      const sharedImg = clone.stimulusCard.imageUrl || clone.imageUrl || '';
      const sharedCap = clone.stimulusCard.imageCaption || clone.imageCaption || '';
      clone.stimulusCard = {
        ...clone.stimulusCard,
        imageUrl: sharedImg,
        imageCaption: sharedCap,
      };
      delete clone.imageUrl;
      delete clone.imageCaption;
    }

    if (clone.section === 'READING' && clone.partNumber === 2 && (clone.gappedArticle || clone.gappedOptions)) {
      if (!r2GappedSaved) {
        r2GappedSaved = true;
      } else {
        delete clone.gappedArticle;
        delete clone.gappedOptions;
        delete clone.gappedArticleTranslation;
      }
    }

    if (clone.section === 'READING' && clone.partNumber === 3 && clone.multiTextCards) {
      if (!r3MultiSaved) {
        r3MultiSaved = true;
      } else {
        delete clone.multiTextCards;
      }
    }

    // VSTEP Reading Passages 1-4: keep readingArticle & readingArticleTranslation only on the first question of each Passage
    if (clone.section === 'READING') {
      const pNum = clone.partNumber;
      if (!savedReadingPassageArticle[pNum] && (clone.readingArticle || clone.readingArticleTranslation)) {
        savedReadingPassageArticle[pNum] = true;
      } else {
        delete clone.readingArticle;
        delete clone.readingArticleTranslation;
      }
    }

    return clone;
  });
}

/**
 * Re-hydrates shared passage-level articles/translations across all questions of Reading Passages 1-4
 * when loading from Firestore, localStorage, or imported JSON.
 */
export function hydrateQuestionsFromStorage(questions: Question[]): Question[] {
  if (!Array.isArray(questions) || questions.length === 0) return [];

  const readingSources: Record<number, Question | undefined> = {
    1: questions.find(
      (q) => q.section === 'READING' && q.partNumber === 1 && (q.readingArticle || q.readingArticleTranslation)
    ),
    2: questions.find(
      (q) => q.section === 'READING' && q.partNumber === 2 && (q.readingArticle || q.readingArticleTranslation)
    ),
    3: questions.find(
      (q) => q.section === 'READING' && q.partNumber === 3 && (q.readingArticle || q.readingArticleTranslation)
    ),
    4: questions.find(
      (q) => q.section === 'READING' && q.partNumber === 4 && (q.readingArticle || q.readingArticleTranslation)
    ),
  };

  const r2GappedSource = questions.find(
    (q) => q.section === 'READING' && q.partNumber === 2 && (q.gappedArticle || q.gappedOptions || q.gappedArticleTranslation)
  );
  const r3MultiSource = questions.find(
    (q) => q.section === 'READING' && q.partNumber === 3 && q.multiTextCards
  );

  return questions.map((q) => {
    const clone: Question = { ...q };

    if (clone.section === 'READING' && clone.partNumber === 1 && clone.stimulusCard) {
      const img = clone.stimulusCard.imageUrl || clone.imageUrl || '';
      const cap = clone.stimulusCard.imageCaption || clone.imageCaption || '';
      clone.stimulusCard = {
        ...clone.stimulusCard,
        imageUrl: img,
        imageCaption: cap,
      };
      clone.imageUrl = img;
      clone.imageCaption = cap;
    }

    if (clone.section === 'READING' && clone.partNumber === 2 && r2GappedSource) {
      if (!clone.gappedArticle && r2GappedSource.gappedArticle) {
        clone.gappedArticle = r2GappedSource.gappedArticle;
      }
      if (!clone.gappedOptions && r2GappedSource.gappedOptions) {
        clone.gappedOptions = r2GappedSource.gappedOptions;
      }
      if (!clone.gappedArticleTranslation && r2GappedSource.gappedArticleTranslation) {
        clone.gappedArticleTranslation = r2GappedSource.gappedArticleTranslation;
      }
    }

    if (clone.section === 'READING' && clone.partNumber === 3 && r3MultiSource) {
      if (!clone.multiTextCards && r3MultiSource.multiTextCards) {
        clone.multiTextCards = r3MultiSource.multiTextCards;
      }
    }

    // Hydrate readingArticle & readingArticleTranslation for all 4 VSTEP Reading Passages
    if (clone.section === 'READING') {
      const src = readingSources[clone.partNumber];
      if (src) {
        if (!clone.readingArticle && src.readingArticle) {
          clone.readingArticle = src.readingArticle;
        }
        if (!clone.readingArticleTranslation && src.readingArticleTranslation) {
          clone.readingArticleTranslation = src.readingArticleTranslation;
        }
      }
    }

    return clone;
  });
}

export function getLocalCustomTestsBackup(): TestMetadata[] {
  try {
    const map: Record<string, CustomTestPayload> = {};
    const rawV1 = localStorage.getItem('langcert_custom_tests_backup_v1');
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        parsedV1.forEach((item: any) => {
          if (item && item.id) {
            map[item.id] = item;
          }
        });
      } else if (parsedV1 && typeof parsedV1 === 'object') {
        Object.assign(map, parsedV1);
      }
    }

    // Migrate any legacy array backup key into v1 map so nothing is ever lost
    const rawLegacy = localStorage.getItem('langcert_custom_tests_backup');
    if (rawLegacy) {
      try {
        const legacyArr = JSON.parse(rawLegacy);
        if (Array.isArray(legacyArr)) {
          legacyArr.forEach((item: any) => {
            if (item && item.id) {
              const existing = map[item.id];
              if (!existing || (item.updatedAt || item.createdAt || 0) > (existing.updatedAt || existing.createdAt || 0)) {
                map[item.id] = item;
              }
            }
          });
          localStorage.setItem('langcert_custom_tests_backup_v1', JSON.stringify(map));
          localStorage.removeItem('langcert_custom_tests_backup');
        }
      } catch {
        // Ignore legacy parse error
      }
    }

    const list: TestMetadata[] = [];
    Object.values(map).forEach((data) => {
      if (!data || !data.id) return;
      const hydratedQuestions = hydrateQuestionsFromStorage(data.questions || []);
      list.push({
        id: data.id,
        title: data.title,
        subtitle: data.subtitle || 'Đề thi VSTEP 4 Kỹ năng tùy chỉnh',
        description: data.description || data.subtitle,
        totalQuestions: data.totalQuestions || (hydratedQuestions.length || 75),
        durationMinutes: data.durationMinutes || 172,
        isAvailable: true,
        isCustom: true,
        status: data.status || (data.categoryTag === 'Đề Nháp' ? 'draft' : 'published'),
        categoryTag: data.categoryTag || (data.status === 'draft' ? 'Đề Nháp' : 'Đề thi minh họa'),
        createdAt: data.createdAt,
        updatedAt: data.updatedAt || data.createdAt,
        creatorId: data.creatorId,
        creatorEmail: data.creatorEmail,
        audioMode: data.audioMode || 'single',
        audioUrl: data.audioUrl,
        audioFileName: data.audioFileName,
        partAudioUrls: data.partAudioUrls,
        partAudioFileNames: data.partAudioFileNames,
        questions: hydratedQuestions,
        writingTasks: data.writingTasks || SAMPLE_B1_WRITING_TASKS,
        speakingTasks: data.speakingTasks || SAMPLE_VSTEP_SPEAKING_TASKS,
        vocabulary: data.vocabulary,
      });
    });
    return list;
  } catch {
    return [];
  }
}

function payloadToTestMetadata(data: CustomTestPayload): TestMetadata {
  const hydratedQuestions = hydrateQuestionsFromStorage(data.questions || []);
  return {
    id: data.id,
    title: data.title,
    subtitle: data.subtitle || 'Đề thi VSTEP 4 Kỹ năng tùy chỉnh',
    description: data.description || data.subtitle,
    totalQuestions: data.totalQuestions || (hydratedQuestions.length || 75),
    durationMinutes: data.durationMinutes || 172,
    isAvailable: true,
    isCustom: true,
    status: data.status || (data.categoryTag === 'Đề Nháp' ? 'draft' : 'published'),
    categoryTag: data.categoryTag || (data.status === 'draft' ? 'Đề Nháp' : 'Đề thi minh họa'),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt || data.createdAt,
    creatorId: data.creatorId,
    creatorEmail: data.creatorEmail,
    audioMode: data.audioMode || 'single',
    audioUrl: data.audioUrl,
    audioFileName: data.audioFileName,
    partAudioUrls: data.partAudioUrls,
    partAudioFileNames: data.partAudioFileNames,
    questions: hydratedQuestions,
    writingTasks: data.writingTasks || SAMPLE_B1_WRITING_TASKS,
    speakingTasks: data.speakingTasks || SAMPLE_VSTEP_SPEAKING_TASKS,
    vocabulary: data.vocabulary,
  };
}

/**
 * Real-time listener for custom tests uploaded to Server (/api/tests), Firestore, and local backup
 */
export function subscribeToCustomTests(
  onUpdate: (tests: TestMetadata[]) => void,
  onError?: (err: Error) => void
) {
  const collectionRef = collection(db, 'tests');
  const serverTestsMap = new Map<string, TestMetadata>();
  const firestoreTestsMap = new Map<string, TestMetadata>();

  const emitCombined = () => {
    const merged = new Map<string, TestMetadata>();
    getLocalCustomTestsBackup().forEach((t) => merged.set(t.id, t));
    firestoreTestsMap.forEach((t) => {
      const existing = merged.get(t.id);
      if (!existing || (t.updatedAt || t.createdAt || 0) >= (existing.updatedAt || existing.createdAt || 0)) {
        merged.set(t.id, t);
      }
    });
    serverTestsMap.forEach((t) => {
      const existing = merged.get(t.id);
      if (!existing || (t.updatedAt || t.createdAt || 0) >= (existing.updatedAt || existing.createdAt || 0)) {
        merged.set(t.id, t);
      }
    });

    const sorted = Array.from(merged.values()).sort(
      (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
    );
    onUpdate(sorted);
  };

  // Fetch persistent server tests immediately
  void (async () => {
    try {
      const resp = await fetch('/api/tests');
      if (resp.ok) {
        const json = (await resp.json()) as { disabled?: boolean; tests?: CustomTestPayload[] };
        if (!json?.disabled && Array.isArray(json?.tests)) {
          json.tests.forEach((raw) => {
            if (raw && raw.id) {
              serverTestsMap.set(raw.id, payloadToTestMetadata(raw));
            }
          });
          emitCombined();
        }
      }
    } catch {
      // Ignore server fetch error
    }
  })();

  const unsubFirestore = onSnapshot(
    collectionRef,
    (snapshot) => {
      firestoreTestsMap.clear();
      const updatedBackupMap: Record<string, CustomTestPayload> = {};
      try {
        const raw = localStorage.getItem('langcert_custom_tests_backup_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.forEach((item: any) => {
              if (item && item.id) updatedBackupMap[item.id] = item;
            });
          } else if (parsed && typeof parsed === 'object') {
            Object.assign(updatedBackupMap, parsed);
          }
        }
      } catch {
        // Ignore
      }

      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as CustomTestPayload;
        if (!data || !data.id) return;
        const remoteMeta = payloadToTestMetadata(data);
        firestoreTestsMap.set(data.id, remoteMeta);
        updatedBackupMap[data.id] = data;
      });

      try {
        localStorage.setItem('langcert_custom_tests_backup_v1', JSON.stringify(updatedBackupMap));
      } catch {
        // Ignore storage quota
      }

      emitCombined();
    },
    (error) => {
      console.warn('Firestore custom test subscription notice (using server + local backup):', error);
      emitCombined();
      if (onError) onError(error);
    }
  );

  return () => {
    unsubFirestore();
  };
}

/**
 * Real-time listener for deleted test IDs
 */
export function subscribeToDeletedTestIds(
  onUpdate: (deletedIds: string[]) => void
) {
  const docRef = doc(db, 'settings', 'deleted_tests');
  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() as { ids?: string[] };
        onUpdate(Array.isArray(data.ids) ? data.ids : []);
      } else {
        onUpdate([]);
      }
    },
    (err) => {
      console.warn('Could not subscribe to deleted_tests setting:', err);
    }
  );
}

/**
 * Permanently delete any test (custom or built-in default test) from the system
 */
export async function deleteAnyTestFromSystem(testId: string): Promise<void> {
  try {
    const rawV1 = localStorage.getItem('langcert_custom_tests_backup_v1');
    if (rawV1) {
      const parsed = JSON.parse(rawV1);
      const mapV1: Record<string, CustomTestPayload> = {};
      if (Array.isArray(parsed)) {
        parsed.forEach((item: any) => {
          if (item && item.id && item.id !== testId) mapV1[item.id] = item;
        });
      } else if (parsed && typeof parsed === 'object') {
        Object.assign(mapV1, parsed);
        delete mapV1[testId];
      }
      localStorage.setItem('langcert_custom_tests_backup_v1', JSON.stringify(mapV1));
    }
    localStorage.removeItem('langcert_custom_tests_backup');
  } catch {
    // Ignore local storage errors
  }

  try {
    await fetch(`/api/tests/${encodeURIComponent(testId)}`, { method: 'DELETE' });
  } catch {
    // Ignore server delete error
  }

  if (!canWriteToFirestore()) return;

  try {
    const testDocRef = doc(db, 'tests', testId);
    await safeDeleteDoc(testDocRef);
  } catch (err) {
    console.warn('Notice deleting custom test doc:', err);
  }

  try {
    const settingsRef = doc(db, 'settings', 'deleted_tests');
    const snap = await getDoc(settingsRef);
    const existingIds: string[] = snap.exists() && Array.isArray(snap.data()?.ids) ? snap.data().ids : [];
    if (!existingIds.includes(testId)) {
      await safeSetDoc(settingsRef, {
        ids: [...existingIds, testId],
        updatedAt: Date.now(),
      });
    }
  } catch (err) {
    console.warn('Notice updating deleted_tests setting:', err);
  }
}

/**
 * Recursively strips keys with `undefined` values from objects and arrays
 */
export function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || obj === undefined) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (typeof obj === 'object' && !(obj instanceof Date)) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (value !== undefined) {
        cleaned[key] = sanitizeForFirestore(value);
      }
    }
    return cleaned as T;
  }
  return obj;
}

/**
 * Save a new or edited custom test to Server (/api/tests), Firestore, and local backup storage.
 * Returns { syncedToCloud: boolean } so UI can display true Server/Cloud sync status.
 */
export async function saveTestToFirestore(
  payload: CustomTestPayload
): Promise<{ syncedToCloud: boolean }> {
  const now = Date.now();
  const compactedPayload: CustomTestPayload = {
    ...payload,
    updatedAt: payload.updatedAt || now,
    questions: compactQuestionsForStorage(payload.questions || []),
  };

  try {
    const backupKey = 'langcert_custom_tests_backup_v1';
    const raw = localStorage.getItem(backupKey);
    const existingMap: Record<string, CustomTestPayload> = {};
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: any) => {
          if (item && item.id) existingMap[item.id] = item;
        });
      } else if (parsed && typeof parsed === 'object') {
        Object.assign(existingMap, parsed);
      }
    }
    existingMap[payload.id] = compactedPayload;
    localStorage.setItem(backupKey, JSON.stringify(existingMap));
    localStorage.removeItem('langcert_custom_tests_backup');
  } catch (err) {
    console.warn('Notice saving local custom test backup:', err);
  }

  // 1. Save immediately to persistent Server endpoint (/api/tests)
  let savedToServer = false;
  try {
    const resp = await fetch('/api/tests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(compactedPayload),
    });
    if (resp.ok) {
      const json = (await resp.json().catch(() => ({}))) as { disabled?: boolean };
      if (!json?.disabled) {
        savedToServer = true;
      }
    }
  } catch {
    // Ignore if offline
  }

  if (!canWriteToFirestore()) {
    return { syncedToCloud: savedToServer };
  }

  try {
    const docRef = doc(db, 'tests', payload.id);
    const sanitizedPayload = sanitizeForFirestore(compactedPayload);
    const synced = await safeSetDoc(docRef, sanitizedPayload);

    // If this test ID was previously in deleted_tests, remove it so it stays visible
    const settingsRef = doc(db, 'settings', 'deleted_tests');
    const snap = await getDoc(settingsRef);
    if (snap.exists() && Array.isArray(snap.data()?.ids) && snap.data().ids.includes(payload.id)) {
      const updatedIds = (snap.data().ids as string[]).filter((id) => id !== payload.id);
      await safeSetDoc(settingsRef, {
        ids: updatedIds,
        updatedAt: Date.now(),
      });
    }
    return { syncedToCloud: synced || savedToServer };
  } catch (error) {
    console.warn('Firestore test save notice (saved to server/local backup):', error);
    return { syncedToCloud: savedToServer };
  }
}

export interface SpeakingAudioUploadProgress {
  partNumber: SpeakingPartNumber;
  percent: number;
  label: string;
}

export interface RecordAttemptResult {
  ok: boolean;
  savedToCloud: boolean;
  path?: string;
  errorCode?: string;
  errorMessage?: string;
  updatedSpeakingSubmission?: SpeakingSubmission;
  speakingAudioUploadFailed?: number[];
}

export interface PendingSubmissionQueueItem {
  userId: string;
  attempt: UserExamAttempt;
  guestInfo?: { name?: string; email?: string; phone?: string };
  queuedAt: number;
  retryCount: number;
  lastError?: string;
  sessionId?: string;
  claimDeclined?: boolean;
}

const PENDING_SUBMISSION_QUEUE_KEY = 'vstep_pending_submission_queue_v1';
const PENDING_QUEUE_SESSION_ID_KEY = 'vstep_pending_queue_session_id_v1';
const GUEST_CLAIM_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours
const OTHER_UID_QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Builds a compact summary record (~300 bytes) for `users/{uid}.recentAttempts`.
 * Full answers, Writing essays, Speaking transcripts/recordings, and AI reports
 * MUST ONLY live in `users/{uid}/attempts/{attemptId}` so `users/{uid}` never approaches 1 MB.
 */
export function buildLightweightAttemptSummary(attempt: UserExamAttempt): UserExamAttempt {
  return {
    attemptId: attempt.attemptId,
    testId: attempt.testId,
    testTitle: (attempt.testTitle || 'Bài thi VSTEP').slice(0, 200),
    mode: attempt.mode || 'exam',
    score: Number(attempt.score) || 0,
    totalQuestions: Number(attempt.totalQuestions) || 75,
    percentage: Number(attempt.percentage) || 0,
    grade: attempt.grade || 'Fail',
    ...(attempt.mode !== 'practice'
      ? {
          vstepBandScore:
            typeof attempt.vstepBandScore === 'number'
              ? attempt.vstepBandScore
              : Number(((Number(attempt.percentage) || 0) / 10).toFixed(1)),
        }
      : {}),
    listeningScore: Number(attempt.listeningScore) || 0,
    readingScore: Number(attempt.readingScore) || 0,
    ...(typeof attempt.writingScore === 'number' ? { writingScore: attempt.writingScore } : {}),
    ...(typeof attempt.writingScore10 === 'number' ? { writingScore10: attempt.writingScore10 } : {}),
    ...(typeof attempt.speakingScore === 'number' ? { speakingScore: attempt.speakingScore } : {}),
    timeSpentSeconds: Number(attempt.timeSpentSeconds) || 0,
    completedAt: Number(attempt.completedAt) || Date.now(),
    ...(Array.isArray(attempt.selectedParts) && attempt.selectedParts.length > 0
      ? { selectedParts: attempt.selectedParts }
      : {}),
  };
}

/**
 * Computes dynamic Speaking audio upload timeout based on Blob size:
 * minimum 30s, +15s per MB, maximum 3 minutes (180s).
 */
export function computeSpeakingUploadTimeoutMs(sizeBytes: number): number {
  const sizeMb = Math.max(0, sizeBytes) / (1024 * 1024);
  const rawMs = 30_000 + sizeMb * 15_000;
  return Math.min(180_000, Math.max(30_000, Math.round(rawMs)));
}

function uploadSpeakingBlobOnce(
  userId: string,
  attemptId: string,
  partNum: SpeakingPartNumber,
  blob: Blob,
  mimeType: string,
  onProgress?: (progress: SpeakingAudioUploadProgress) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      reject(new Error('Thiết bị đang ngoại tuyến (offline).'));
      return;
    }

    const safeUser = (userId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeAttempt = (attemptId || `att_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanMime = mimeType && mimeType.startsWith('audio/') ? mimeType : blob.type || 'audio/webm';
    const ext = getAudioExtensionFromMime(cleanMime);
    const audioRef = storageRef(
      storage,
      `vstep/speaking_recordings/${safeUser}/${safeAttempt}_part${partNum}.${ext}`
    );

    const timeoutMs = computeSpeakingUploadTimeoutMs(blob.size);
    let settled = false;

    onProgress?.({
      partNumber: partNum,
      percent: 0,
      label: `Đang tải ghi âm Part ${partNum}… 0%`,
    });

    const uploadTask = uploadBytesResumable(audioRef, blob, {
      contentType: cleanMime,
    });

    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        uploadTask.cancel();
      } catch {
        // Ignore cancel errors
      }
      reject(
        new Error(
          `Tải ghi âm Part ${partNum} quá thời gian chờ (${Math.round(timeoutMs / 1000)}s).`
        )
      );
    }, timeoutMs);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      fn();
    };

    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (settled) return;
        const pct =
          snapshot.totalBytes > 0
            ? Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100))
            : 0;
        onProgress?.({
          partNumber: partNum,
          percent: pct,
          label: `Đang tải ghi âm Part ${partNum}… ${pct}%`,
        });
      },
      (err) => {
        finish(() => reject(err));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
          finish(() => {
            onProgress?.({
              partNumber: partNum,
              percent: 100,
              label: `Đang tải ghi âm Part ${partNum}… 100%`,
            });
            resolve(downloadUrl);
          });
        } catch (urlErr) {
          finish(() => reject(urlErr));
        }
      }
    );
  });
}

/**
 * Uploads a Speaking audio Blob using `uploadBytesResumable` with size-based timeout
 * (min 30s, +15s/MB, max 3 minutes) and 1 automatic retry on failure.
 */
async function uploadSpeakingAudioBlobToStorage(
  userId: string,
  attemptId: string,
  partNum: SpeakingPartNumber,
  blob: Blob,
  mimeType: string,
  onProgress?: (progress: SpeakingAudioUploadProgress) => void
): Promise<{ url: string | null; error?: string }> {
  let lastError = 'Lỗi tải lên không xác định';
  for (let attemptIdx = 0; attemptIdx < 2; attemptIdx++) {
    try {
      const url = await uploadSpeakingBlobOnce(
        userId,
        attemptId,
        partNum,
        blob,
        mimeType,
        onProgress
      );
      return { url };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err || 'Upload failed');
      console.warn(
        `[Speaking Audio Storage Upload] Part ${partNum} attempt ${attemptIdx + 1}/2 failed:`,
        err
      );
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (attemptIdx === 0 && !isOffline) {
        await new Promise((r) => setTimeout(r, 1200));
      } else {
        break;
      }
    }
  }
  return { url: null, error: lastError };
}

/**
 * Converts a Speaking Part base64 data URL into a Blob and uploads via `uploadBytesResumable`.
 * If upload still fails after 1 retry, persists the Blob safely in UID-scoped IndexedDB
 * so the recording is never lost silently.
 */
async function uploadSpeakingAudioDataUrlToStorage(
  userId: string,
  attemptId: string,
  testId: string,
  partNum: SpeakingPartNumber,
  dataUrl: string,
  onProgress?: (progress: SpeakingAudioUploadProgress) => void
): Promise<{ url: string | null; failed: boolean; error?: string }> {
  if (!dataUrl || !dataUrl.startsWith('data:audio')) {
    return { url: null, failed: false };
  }

  const decoded = dataUrlToAudioBlob(dataUrl);
  if (!decoded) {
    return {
      url: null,
      failed: true,
      error: `Không thể giải mã dữ liệu ghi âm Part ${partNum}.`,
    };
  }

  const uploadRes = await uploadSpeakingAudioBlobToStorage(
    userId,
    attemptId,
    partNum,
    decoded.blob,
    decoded.mimeType,
    onProgress
  );

  if (uploadRes.url) {
    await deletePendingSpeakingAudio(userId, attemptId, partNum).catch(() => {});
    return { url: uploadRes.url, failed: false };
  }

  await savePendingSpeakingAudio({
    uid: userId,
    attemptId,
    testId,
    partNumber: partNum,
    blob: decoded.blob,
    mimeType: decoded.mimeType,
    lastError: uploadRes.error,
  });

  return { url: null, failed: true, error: uploadRes.error };
}

export interface RetryPendingSpeakingAudiosResult {
  attempted: number;
  uploaded: number;
  failed: number;
  updatedByAttempt: Record<
    string,
    {
      uploadedUrls: Partial<Record<SpeakingPartNumber, string>>;
      remainingFailedParts: number[];
    }
  >;
}

const activeSpeakingRetryUids = new Set<string>();

function updateLocalAttemptSpeakingAudio(
  userId: string,
  attemptId: string,
  uploadedUrls: Partial<Record<SpeakingPartNumber, string>>,
  remainingFailedParts: number[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = `langcert_attempts_${userId}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        let changed = false;
        const nextList = list.map((att: UserExamAttempt) => {
          if (!att || att.attemptId !== attemptId) return att;
          changed = true;
          const prevSpk = att.speakingSubmission || {
            part1Text: '',
            part1WordCount: 0,
            part2Text: '',
            part2WordCount: 0,
            part3Text: '',
            part3WordCount: 0,
          };
          const nextSpk: SpeakingSubmission = {
            ...prevSpk,
            ...(uploadedUrls[1] ? { part1AudioUrl: uploadedUrls[1] } : {}),
            ...(uploadedUrls[2] ? { part2AudioUrl: uploadedUrls[2] } : {}),
            ...(uploadedUrls[3] ? { part3AudioUrl: uploadedUrls[3] } : {}),
          };
          return {
            ...att,
            speakingSubmission: nextSpk,
            speakingAudioUploadFailed:
              remainingFailedParts.length > 0 ? remainingFailedParts : [],
          };
        });
        if (changed) {
          safeWriteLocalStorageWithQuotaGuard(key, JSON.stringify(nextList));
        }
      }
    }
  } catch {
    // Ignore local backup errors
  }

  // Also patch pending submission queue if this attempt is still waiting for Firestore write
  try {
    const queue = getPendingSubmissionQueue();
    let queueChanged = false;
    const nextQueue = queue.map((item) => {
      if (item.attempt?.attemptId !== attemptId) return item;
      queueChanged = true;
      const prevSpk = item.attempt.speakingSubmission || {
        part1Text: '',
        part1WordCount: 0,
        part2Text: '',
        part2WordCount: 0,
        part3Text: '',
        part3WordCount: 0,
      };
      return {
        ...item,
        attempt: {
          ...item.attempt,
          speakingSubmission: {
            ...prevSpk,
            ...(uploadedUrls[1] ? { part1AudioUrl: uploadedUrls[1] } : {}),
            ...(uploadedUrls[2] ? { part2AudioUrl: uploadedUrls[2] } : {}),
            ...(uploadedUrls[3] ? { part3AudioUrl: uploadedUrls[3] } : {}),
          },
          speakingAudioUploadFailed:
            remainingFailedParts.length > 0 ? remainingFailedParts : [],
        },
      };
    });
    if (queueChanged) {
      safeWriteLocalStorageWithQuotaGuard(PENDING_SUBMISSION_QUEUE_KEY, JSON.stringify(nextQueue));
    }
  } catch {
    // Ignore queue patch errors
  }
}

/**
 * Retries uploading Speaking recordings saved in UID-scoped IndexedDB,
 * updates `speakingSubmission.partXAudioUrl` and `speakingAudioUploadFailed` on the exact
 * Firestore attempt document `users/{uid}/attempts/{attemptId}`, and removes uploaded records from IndexedDB.
 */
export async function retryPendingSpeakingAudiosForUser(
  userId: string | null | undefined,
  options?: {
    attemptId?: string;
    onProgress?: (progress: SpeakingAudioUploadProgress | null) => void;
  }
): Promise<RetryPendingSpeakingAudiosResult> {
  const empty: RetryPendingSpeakingAudiosResult = {
    attempted: 0,
    uploaded: 0,
    failed: 0,
    updatedByAttempt: {},
  };
  if (!userId || userId === 'guest') return empty;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return empty;
  if (activeSpeakingRetryUids.has(userId)) return empty;

  activeSpeakingRetryUids.add(userId);
  try {
    const pendingRecords = options?.attemptId
      ? await getPendingSpeakingAudiosForAttempt(userId, options.attemptId)
      : await getPendingSpeakingAudiosForUser(userId);

    if (pendingRecords.length === 0) return empty;

    const grouped = new Map<string, typeof pendingRecords>();
    for (const rec of pendingRecords) {
      const list = grouped.get(rec.attemptId) || [];
      list.push(rec);
      grouped.set(rec.attemptId, list);
    }

    let attempted = 0;
    let uploaded = 0;
    let failed = 0;
    const updatedByAttempt: RetryPendingSpeakingAudiosResult['updatedByAttempt'] = {};

    for (const [attemptId, recs] of grouped.entries()) {
      const uploadedUrls: Partial<Record<SpeakingPartNumber, string>> = {};
      const succeededParts: SpeakingPartNumber[] = [];
      const stillFailedParts: number[] = [];

      for (const rec of recs) {
        attempted += 1;
        const res = await uploadSpeakingAudioBlobToStorage(
          userId,
          attemptId,
          rec.partNumber,
          rec.blob,
          rec.mimeType,
          (progress) => options?.onProgress?.(progress)
        );
        if (res.url) {
          uploadedUrls[rec.partNumber] = res.url;
          succeededParts.push(rec.partNumber);
        } else {
          failed += 1;
          stillFailedParts.push(rec.partNumber);
        }
      }

      if (succeededParts.length > 0) {
        const attemptDocRef = doc(db, 'users', userId, 'attempts', attemptId);
        let existingSpk: Record<string, any> = {};
        let existingFailed: number[] = [];
        let docExists = false;
        let readSucceeded = false;

        try {
          const snap = await getDoc(attemptDocRef);
          readSucceeded = true;
          if (snap.exists()) {
            docExists = true;
            const data = snap.data() as UserExamAttempt;
            if (data.speakingSubmission && typeof data.speakingSubmission === 'object') {
              existingSpk = { ...data.speakingSubmission };
            }
            if (Array.isArray(data.speakingAudioUploadFailed)) {
              existingFailed = data.speakingAudioUploadFailed.filter((n) => typeof n === 'number');
            }
          }
        } catch {
          // Proceed with merge patch even if read fails
        }

        const mergedFailedSet = new Set<number>([...existingFailed, ...stillFailedParts]);
        for (const p of succeededParts) {
          mergedFailedSet.delete(p);
        }
        const remainingFailedParts = Array.from(mergedFailedSet).sort((a, b) => a - b);

        // If the attempt hasn't been written to Firestore yet because it's still waiting in the
        // offline pending submission queue, patch the queue & local backup directly so we never
        // create a partial skeleton doc in Firestore before flushPendingSubmissionQueue runs.
        const isQueuedOffline =
          readSucceeded &&
          !docExists &&
          getPendingSubmissionQueue().some((q) => q.attempt?.attemptId === attemptId);

        let writeOk = false;
        if (isQueuedOffline) {
          writeOk = true;
        } else {
          const nextSpk: Record<string, any> = {
            ...existingSpk,
            ...(uploadedUrls[1] ? { part1AudioUrl: uploadedUrls[1] } : {}),
            ...(uploadedUrls[2] ? { part2AudioUrl: uploadedUrls[2] } : {}),
            ...(uploadedUrls[3] ? { part3AudioUrl: uploadedUrls[3] } : {}),
          };
          delete nextSpk.part1AudioDataUrl;
          delete nextSpk.part2AudioDataUrl;
          delete nextSpk.part3AudioDataUrl;

          const patchPayload = sanitizeForFirestore({
            speakingSubmission: nextSpk,
            speakingAudioUploadFailed: remainingFailedParts,
          });

          const writeRes = await safeSetDocDetailed(
            attemptDocRef,
            patchPayload,
            { merge: true },
            15000,
            true
          );
          writeOk = writeRes.ok;
        }

        if (writeOk) {
          uploaded += succeededParts.length;
          for (const p of succeededParts) {
            await deletePendingSpeakingAudio(userId, attemptId, p).catch(() => {});
          }
          updateLocalAttemptSpeakingAudio(userId, attemptId, uploadedUrls, remainingFailedParts);
          updatedByAttempt[attemptId] = {
            uploadedUrls,
            remainingFailedParts,
          };
        } else {
          // Keep blobs in IndexedDB until Firestore document update succeeds
          failed += succeededParts.length;
          const allUnresolved = Array.from(
            new Set<number>([...remainingFailedParts, ...succeededParts])
          ).sort((a, b) => a - b);
          updatedByAttempt[attemptId] = {
            uploadedUrls: {},
            remainingFailedParts: allUnresolved,
          };
        }
      } else {
        updatedByAttempt[attemptId] = {
          uploadedUrls: {},
          remainingFailedParts: Array.from(new Set(stillFailedParts)).sort((a, b) => a - b),
        };
      }
    }

    return { attempted, uploaded, failed, updatedByAttempt };
  } finally {
    options?.onProgress?.(null);
    activeSpeakingRetryUids.delete(userId);
  }
}

/**
 * Strips ALL base64 audio data URLs (never store audio base64 in Firestore!) and transient `blob:` URLs,
 * and enforces strict `< 900 KB` JSON byte size before any Firestore write.
 */
export function trimAttemptForFirestore(attempt: UserExamAttempt): UserExamAttempt {
  const clone: UserExamAttempt = { ...attempt };

  if (clone.speakingSubmission) {
    const spk = { ...clone.speakingSubmission };
    // NEVER store base64 audio data URLs in Firestore
    delete spk.part1AudioDataUrl;
    delete spk.part2AudioDataUrl;
    delete spk.part3AudioDataUrl;
    // Strip ephemeral browser blob: URLs that break across sessions
    if (typeof spk.part1AudioUrl === 'string' && spk.part1AudioUrl.startsWith('blob:')) {
      delete spk.part1AudioUrl;
    }
    if (typeof spk.part2AudioUrl === 'string' && spk.part2AudioUrl.startsWith('blob:')) {
      delete spk.part2AudioUrl;
    }
    if (typeof spk.part3AudioUrl === 'string' && spk.part3AudioUrl.startsWith('blob:')) {
      delete spk.part3AudioUrl;
    }
    clone.speakingSubmission = spk;
  }

  let bytes = estimateJsonBytes(clone);
  if (bytes > FIRESTORE_MAX_SAFE_BYTES) {
    console.warn(
      `[Firestore Size Guard] Attempt ${clone.attemptId} is ${Math.round(bytes / 1024)} KB (>900 KB). Trimming auxiliary fields.`
    );
    delete clone.practiceAuditLogs;
    bytes = estimateJsonBytes(clone);
  }
  if (bytes > FIRESTORE_MAX_SAFE_BYTES) {
    delete clone.aiDiagnosticReport;
    bytes = estimateJsonBytes(clone);
  }
  if (bytes > FIRESTORE_MAX_SAFE_BYTES) {
    delete clone.aiWritingEvaluation;
    delete clone.aiSpeakingEvaluation;
    bytes = estimateJsonBytes(clone);
  }
  if (bytes > FIRESTORE_MAX_SAFE_BYTES) {
    console.error(
      `[Firestore Size Guard] Attempt ${clone.attemptId} still ${Math.round(bytes / 1024)} KB after trimming; truncating long essay/transcript fields.`
    );
    if (clone.writingSubmission) {
      clone.writingSubmission = {
        ...clone.writingSubmission,
        task1Text: (clone.writingSubmission.task1Text || '').slice(0, 15000),
        task2Text: (clone.writingSubmission.task2Text || '').slice(0, 25000),
      };
    }
    if (clone.speakingSubmission) {
      clone.speakingSubmission = {
        ...clone.speakingSubmission,
        part1Text: (clone.speakingSubmission.part1Text || '').slice(0, 10000),
        part2Text: (clone.speakingSubmission.part2Text || '').slice(0, 10000),
        part3Text: (clone.speakingSubmission.part3Text || '').slice(0, 15000),
      };
    }
  }

  return clone;
}

/**
 * Quota-Safe LocalStorage Writer:
 * Automatically evicts stale caches or trims oversized arrays if browser storage is full,
 * preventing QuotaExceededError from ever dropping student attempts or pending queues.
 */
export function safeWriteLocalStorageWithQuotaGuard(key: string, valueStr: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    localStorage.setItem(key, valueStr);
    return true;
  } catch {
    try {
      localStorage.removeItem('vstep_ai_eval_cache_v1');
      localStorage.removeItem('langcert_custom_tests_backup');
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('langcert_attempts_')) {
          const raw = localStorage.getItem(k);
          if (raw && raw.length > 250000) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const slim = parsed.slice(0, 25).map((a) => trimAttemptForFirestore(a));
              localStorage.setItem(k, JSON.stringify(slim));
            }
          }
        }
      }
      localStorage.setItem(key, valueStr);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Pending Submission Queue (localStorage) — guarantees zero lost exam submissions on network/auth/server failure,
 * while strictly isolating accounts on shared devices.
 */
function getCurrentBrowserSessionId(): string {
  if (typeof window === 'undefined') return '';
  try {
    let existing = sessionStorage.getItem(PENDING_QUEUE_SESSION_ID_KEY);
    if (!existing) {
      existing = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(PENDING_QUEUE_SESSION_ID_KEY, existing);
    }
    return existing;
  } catch {
    return '';
  }
}

export function isGuestPendingQueueItem(item: PendingSubmissionQueueItem | null | undefined): boolean {
  if (!item) return false;
  const uid = String(item.userId || '').trim();
  return !uid || uid === 'guest';
}

/**
 * Checks the first 2 eligibility rules for claiming a queued guest submission into the signed-in account:
 * 1) queued in the exact same browser session (marked via sessionStorage);
 * 2) within 2 hours of queueing (and not already declined by the user).
 * Rule 3 is explicit confirmation from the user in the UI modal.
 */
export function isGuestQueueItemEligibleForClaim(
  item: PendingSubmissionQueueItem,
  now: number = Date.now()
): boolean {
  if (!isGuestPendingQueueItem(item)) return false;
  if (item.claimDeclined) return false;
  const currentSessionId = getCurrentBrowserSessionId();
  if (!currentSessionId || !item.sessionId || item.sessionId !== currentSessionId) {
    return false;
  }
  const queuedTs = Number(item.queuedAt || item.attempt?.completedAt || 0);
  if (!Number.isFinite(queuedTs) || queuedTs <= 0) return false;
  const ageMs = now - queuedTs;
  return ageMs >= 0 && ageMs <= GUEST_CLAIM_MAX_AGE_MS;
}

export function getPendingSubmissionQueue(): PendingSubmissionQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_SUBMISSION_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingSubmissionQueue(items: PendingSubmissionQueueItem[]): void {
  if (typeof window === 'undefined') return;
  safeWriteLocalStorageWithQuotaGuard(PENDING_SUBMISSION_QUEUE_KEY, JSON.stringify(items));
}

export function enqueuePendingSubmission(
  userId: string,
  attempt: UserExamAttempt,
  guestInfo?: { name?: string; email?: string; phone?: string },
  lastError?: string
): void {
  if (typeof window === 'undefined') return;
  try {
    const queue = getPendingSubmissionQueue();
    const existing = queue.find((item) => item.attempt?.attemptId === attempt.attemptId);
    const currentSessionId = getCurrentBrowserSessionId();
    const nextItem: PendingSubmissionQueueItem = {
      userId: userId || 'guest',
      attempt: trimAttemptForFirestore(attempt),
      guestInfo,
      queuedAt: existing?.queuedAt || Date.now(),
      retryCount: (existing?.retryCount || 0) + 1,
      lastError,
      sessionId: existing?.sessionId || currentSessionId || undefined,
      ...(existing?.claimDeclined ? { claimDeclined: true } : {}),
    };
    const updated = [
      nextItem,
      ...queue.filter((item) => item.attempt?.attemptId !== attempt.attemptId),
    ].slice(0, 30);
    savePendingSubmissionQueue(updated);
  } catch (err) {
    console.error('[Pending Queue] Failed to enqueue submission:', err);
  }
}

export function removePendingSubmission(attemptId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const queue = getPendingSubmissionQueue();
    const filtered = queue.filter((item) => item.attempt?.attemptId !== attemptId);
    if (filtered.length !== queue.length) {
      localStorage.setItem(PENDING_SUBMISSION_QUEUE_KEY, JSON.stringify(filtered));
    }
  } catch {
    // Ignore
  }
}

export interface FlushPendingSubmissionResult {
  synced: number;
  syncedGuestBackground: number;
  remaining: number;
  prunedExpired: number;
  claimableGuestItems: PendingSubmissionQueueItem[];
}

let activePendingFlushInFlight = false;

/**
 * Flushes queued submissions safely on shared machines:
 * - Only uploads authenticated items whose `userId === activeUid`.
 * - Items belonging to a different `uid` are NEVER attempted with the current account;
 *   they are retained for up to 7 days and pruned once expired.
 * - Guest items queued in the SAME browser session (sessionStorage) within 2 hours while a user is signed in
 *   are returned in `claimableGuestItems` so the UI asks explicit user confirmation before assigning them.
 * - All other guest items (different session, >2h old, declined, or when logged out) are uploaded strictly to `guest_submissions`.
 */
export async function flushPendingSubmissionQueue(
  activeUid?: string | null
): Promise<FlushPendingSubmissionResult> {
  const emptyResult: FlushPendingSubmissionResult = {
    synced: 0,
    syncedGuestBackground: 0,
    remaining: getPendingSubmissionQueue().length,
    prunedExpired: 0,
    claimableGuestItems: [],
  };
  if (typeof window === 'undefined') return emptyResult;
  if (activePendingFlushInFlight) return emptyResult;

  activePendingFlushInFlight = true;
  try {
    const now = Date.now();
    const isAuthenticated = Boolean(activeUid && activeUid !== 'guest');
    const normalizedActiveUid = isAuthenticated ? String(activeUid) : '';

    // 1. Prune expired items belonging to OTHER accounts (> 7 days). Never prune the active user's own items.
    const initialQueue = getPendingSubmissionQueue();
    if (initialQueue.length === 0) {
      return {
        synced: 0,
        syncedGuestBackground: 0,
        remaining: 0,
        prunedExpired: 0,
        claimableGuestItems: [],
      };
    }

    let prunedExpired = 0;
    const retainedQueue = initialQueue.filter((item) => {
      if (!item || !item.attempt?.attemptId) {
        prunedExpired += 1;
        return false;
      }
      if (isGuestPendingQueueItem(item)) return true;
      if (isAuthenticated && item.userId === normalizedActiveUid) return true;
      // Different authenticated uid: keep up to 7 days, then delete
      const queuedTs = Number(item.queuedAt || item.attempt?.completedAt || 0);
      if (queuedTs > 0 && now - queuedTs > OTHER_UID_QUEUE_MAX_AGE_MS) {
        prunedExpired += 1;
        return false;
      }
      return true;
    });

    if (prunedExpired > 0) {
      savePendingSubmissionQueue(retainedQueue);
    }

    // Collect eligible guest items for explicit user confirmation even if currently offline
    const claimableGuestItems: PendingSubmissionQueueItem[] = isAuthenticated
      ? retainedQueue.filter((item) => isGuestQueueItemEligibleForClaim(item, now))
      : [];

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        synced: 0,
        syncedGuestBackground: 0,
        remaining: retainedQueue.length,
        prunedExpired,
        claimableGuestItems,
      };
    }

    let synced = 0;
    let syncedGuestBackground = 0;

    for (const item of retainedQueue) {
      if (isGuestPendingQueueItem(item)) {
        if (isAuthenticated && isGuestQueueItemEligibleForClaim(item, now)) {
          // Wait for explicit user confirmation in the UI modal before saving
          continue;
        }
        // Not eligible for claim (or currently signed out): send via guest_submissions flow
        const res = await recordUserAttempt('guest', item.attempt, item.guestInfo);
        if (res.savedToCloud) {
          removePendingSubmission(item.attempt.attemptId);
          if (isAuthenticated) {
            syncedGuestBackground += 1;
          } else {
            synced += 1;
          }
        }
        continue;
      }

      // Authenticated item: ONLY flush if userId matches the currently signed-in account
      if (!isAuthenticated || item.userId !== normalizedActiveUid) {
        continue;
      }

      const res = await recordUserAttempt(normalizedActiveUid, item.attempt, item.guestInfo);
      if (res.savedToCloud) {
        removePendingSubmission(item.attempt.attemptId);
        synced += 1;
      }
    }

    const remaining = getPendingSubmissionQueue().length;
    return {
      synced,
      syncedGuestBackground,
      remaining,
      prunedExpired,
      claimableGuestItems,
    };
  } finally {
    activePendingFlushInFlight = false;
  }
}

/**
 * Resolves a pending guest submission after the signed-in user responds to the confirmation modal:
 * - `'claim'`: re-verifies same session + <= 2h, then saves under `activeUid` (`users/{uid}/attempts/{attemptId}`).
 * - `'keep_guest'`: sends via `guest_submissions` flow and clears claim eligibility so it never re-prompts.
 */
export async function resolvePendingGuestSubmissionClaim(
  attemptId: string,
  decision: 'claim' | 'keep_guest',
  activeUid?: string | null
): Promise<{
  ok: boolean;
  savedToCloud: boolean;
  decision: 'claim' | 'keep_guest';
  errorMessage?: string;
}> {
  const queue = getPendingSubmissionQueue();
  const item = queue.find((q) => q.attempt?.attemptId === attemptId);
  if (!item) {
    return { ok: true, savedToCloud: false, decision };
  }

  const now = Date.now();
  const canClaim =
    decision === 'claim' &&
    Boolean(activeUid && activeUid !== 'guest') &&
    isGuestQueueItemEligibleForClaim(item, now);

  if (canClaim && activeUid) {
    const res = await recordUserAttempt(activeUid, item.attempt, item.guestInfo);
    if (res.savedToCloud) {
      removePendingSubmission(attemptId);
      return { ok: true, savedToCloud: true, decision: 'claim' };
    }
    // Still offline or transient error: bind to activeUid in queue so it won't be lost and auto-syncs later
    const latestQueue = getPendingSubmissionQueue().map((q) =>
      q.attempt?.attemptId === attemptId ? { ...q, userId: activeUid } : q
    );
    savePendingSubmissionQueue(latestQueue);
    return {
      ok: false,
      savedToCloud: false,
      decision: 'claim',
      errorMessage: res.errorMessage,
    };
  }

  // Declined (or no longer eligible for claim): route strictly to guest_submissions
  const res = await recordUserAttempt('guest', item.attempt, item.guestInfo);
  if (res.savedToCloud) {
    removePendingSubmission(attemptId);
    return { ok: true, savedToCloud: true, decision: 'keep_guest' };
  }

  // Offline fallback: mark claimDeclined so modal won't re-prompt and next flush sends to guest_submissions
  const latestQueue = getPendingSubmissionQueue().map((q) =>
    q.attempt?.attemptId === attemptId
      ? { ...q, userId: 'guest', claimDeclined: true, sessionId: undefined }
      : q
  );
  savePendingSubmissionQueue(latestQueue);
  return {
    ok: false,
    savedToCloud: false,
    decision: 'keep_guest',
    errorMessage: res.errorMessage,
  };
}

const FULL_VSTEP_12_PARTS = [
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
] as const;

export interface AttemptEligibilityLike {
  mode?: 'exam' | 'practice' | string;
  sessionModeLocked?: boolean;
  totalQuestions?: number;
  selectedParts?: string[];
  answers?: Record<number, string> | Record<string, string>;
  score?: number;
  percentage?: number;
  vstepBandScore?: number;
  completedAt?: number;
}

export interface MockAndPracticeSummary {
  mockBestBand: number;
  mockBestCorrect: number;
  mockAttemptCount: number;
  lastMockAt: number;
  practiceAttemptCount: number;
  lastPracticeAt: number;
}

/**
 * Computes the effective 10-point VSTEP band score for an attempt.
 * Respects an explicit numeric `vstepBandScore` (including `0`) if present.
 */
export function computeAttemptVstepBand(
  attempt: AttemptEligibilityLike | null | undefined
): number {
  if (!attempt) return 0;
  if (typeof attempt.vstepBandScore === 'number' && Number.isFinite(attempt.vstepBandScore)) {
    return attempt.vstepBandScore;
  }
  if (
    typeof attempt.percentage === 'number' &&
    Number.isFinite(attempt.percentage) &&
    attempt.percentage > 0
  ) {
    return Number((attempt.percentage / 10).toFixed(1));
  }
  const raw = Number(attempt.score) || 0;
  const tot = Number(attempt.totalQuestions) || 75;
  if (raw > 0 && tot > 0) {
    return Math.round(((raw / tot) * 10) * 2) / 2;
  }
  return 0;
}

/**
 * Counts how many multiple-choice questions were actually answered in an attempt.
 */
function countAnsweredMcqs(attempt: AttemptEligibilityLike | null | undefined): number {
  if (!attempt) return 0;
  if (attempt.answers && typeof attempt.answers === 'object') {
    return Object.values(attempt.answers).filter(
      (val) => val !== null && val !== undefined && String(val).trim().length > 0
    ).length;
  }
  // Lightweight summaries may omit the `answers` map; require positive MCQ score as proof of completion
  return typeof attempt.score === 'number' && attempt.score > 0 ? attempt.score : 0;
}

/**
 * Strictly validates whether an attempt qualifies as a FULL 4-skill VSTEP mock exam for the leaderboard:
 * - mode must explicitly be 'exam' (legacy attempts without `mode` are excluded)
 * - sessionModeLocked must be true for new sessions (legacy attempts without this field remain eligible)
 * - totalQuestions >= 75 (35 Listening + 40 Reading)
 * - selectedParts must either be empty/undefined OR include all 12 parts (L1-3, R1-4, W1-2, S1-3)
 * - at least 1 MCQ must be answered (rejects blank submissions)
 * - VSTEP band score must be > 0 (rejects 0-point / blank submissions)
 */
export function isEligibleFullMockExamAttempt(
  attempt: AttemptEligibilityLike | null | undefined
): boolean {
  if (!attempt) return false;
  if (attempt.mode !== 'exam') return false;
  if (attempt.sessionModeLocked !== undefined && attempt.sessionModeLocked !== true) return false;
  if (typeof attempt.totalQuestions !== 'number' || attempt.totalQuestions < 75) return false;
  const parts = attempt.selectedParts;
  if (Array.isArray(parts) && parts.length > 0) {
    const normalized = new Set(parts.map((p) => String(p).trim().toUpperCase()));
    const hasAll12 = FULL_VSTEP_12_PARTS.every((code) => normalized.has(code));
    if (!hasAll12) return false;
  }
  if (countAnsweredMcqs(attempt) < 1) return false;
  const band = computeAttemptVstepBand(attempt);
  if (band <= 0) return false;
  return true;
}

/**
 * Computes completely isolated mock-exam metrics (`mock*`) and practice metrics (`practice*`)
 * strictly from raw attempt records. Legacy summary fields are NEVER consulted.
 */
export function summarizeAttemptsForMockAndPractice(
  attempts: Array<AttemptEligibilityLike | null | undefined>
): MockAndPracticeSummary {
  let mockBestBand = 0;
  let mockBestCorrect = 0;
  let mockAttemptCount = 0;
  let lastMockAt = 0;
  let practiceAttemptCount = 0;
  let lastPracticeAt = 0;

  for (const att of attempts) {
    if (!att) continue;
    const completed = Number(att.completedAt) || 0;
    if (isEligibleFullMockExamAttempt(att)) {
      const band = Number(computeAttemptVstepBand(att).toFixed(1));
      const raw = Number(att.score) || 0;
      mockAttemptCount++;
      if (band > mockBestBand) mockBestBand = band;
      if (raw > mockBestCorrect) mockBestCorrect = raw;
      if (completed > lastMockAt) lastMockAt = completed;
    } else {
      practiceAttemptCount++;
      if (completed > lastPracticeAt) lastPracticeAt = completed;
    }
  }

  return {
    mockBestBand: Number(mockBestBand.toFixed(1)),
    mockBestCorrect,
    mockAttemptCount,
    lastMockAt,
    practiceAttemptCount,
    lastPracticeAt,
  };
}

/**
 * Save user exam attempt result to Firestore (uploading Speaking audio to Storage first,
 * writing full attempt ONLY to `users/{uid}/attempts/{attemptId}`, and writing lightweight summary ONLY to `users/{uid}`).
 * Returns explicit cloud confirmation so caller only clears drafts after Firestore confirms success.
 */
export async function recordUserAttempt(
  userId: string,
  attempt: UserExamAttempt,
  guestInfo?: { name?: string; email?: string; phone?: string },
  options?: {
    onSpeakingUploadProgress?: (progress: SpeakingAudioUploadProgress | null) => void;
  }
): Promise<RecordAttemptResult> {
  const isGuest = !userId || userId === 'guest';
  const effectiveUserId = isGuest ? 'guest' : userId;

  // 1. Upload any recorded Speaking audio Blobs via uploadBytesResumable (sequential for mobile stability + live progress)
  let attemptWithUploadedAudio: UserExamAttempt = attempt;
  const failedSpeakingPartsSet = new Set<number>(
    Array.isArray(attempt.speakingAudioUploadFailed)
      ? attempt.speakingAudioUploadFailed.filter((n) => typeof n === 'number')
      : []
  );

  if (attempt.speakingSubmission && !isGuest) {
    const spk = { ...attempt.speakingSubmission };
    const partEntries: Array<{
      partNum: SpeakingPartNumber;
      dataUrl?: string;
      urlKey: 'part1AudioUrl' | 'part2AudioUrl' | 'part3AudioUrl';
    }> = [
      { partNum: 1, dataUrl: spk.part1AudioDataUrl, urlKey: 'part1AudioUrl' },
      { partNum: 2, dataUrl: spk.part2AudioDataUrl, urlKey: 'part2AudioUrl' },
      { partNum: 3, dataUrl: spk.part3AudioDataUrl, urlKey: 'part3AudioUrl' },
    ];

    try {
      for (const entry of partEntries) {
        if (!entry.dataUrl || !entry.dataUrl.startsWith('data:audio')) continue;
        const uploadRes = await uploadSpeakingAudioDataUrlToStorage(
          effectiveUserId,
          attempt.attemptId,
          attempt.testId,
          entry.partNum,
          entry.dataUrl,
          (progress) => options?.onSpeakingUploadProgress?.(progress)
        );
        if (uploadRes.url) {
          spk[entry.urlKey] = uploadRes.url;
          failedSpeakingPartsSet.delete(entry.partNum);
        } else if (uploadRes.failed) {
          failedSpeakingPartsSet.add(entry.partNum);
        }
      }
    } finally {
      options?.onSpeakingUploadProgress?.(null);
    }

    const failedParts = Array.from(failedSpeakingPartsSet).sort((a, b) => a - b);
    attemptWithUploadedAudio = {
      ...attempt,
      speakingSubmission: spk,
      ...(failedParts.length > 0 ? { speakingAudioUploadFailed: failedParts } : {}),
    };
  }

  const speakingAudioUploadFailed = Array.from(failedSpeakingPartsSet).sort((a, b) => a - b);

  // 2. Always strip base64 audio & enforce <900KB JSON size before persistence
  const safePayload = trimAttemptForFirestore(attemptWithUploadedAudio);

  // 3. Always persist to localStorage immediately as local backup
  try {
    const key = `langcert_attempts_${effectiveUserId}`;
    const raw = localStorage.getItem(key);
    const existing: UserExamAttempt[] = raw ? JSON.parse(raw) : [];
    const updated = [
      safePayload,
      ...existing
        .filter((a) => a.attemptId !== attempt.attemptId)
        .map((a) => trimAttemptForFirestore(a)),
    ].slice(0, 60);
    safeWriteLocalStorageWithQuotaGuard(key, JSON.stringify(updated));
  } catch {
    // Ignore local storage errors
  }

  if (!canWriteToFirestore()) {
    enqueuePendingSubmission(effectiveUserId, safePayload, guestInfo, 'Firestore writes disabled');
    return {
      ok: false,
      savedToCloud: false,
      errorCode: 'write-disabled',
      errorMessage: 'Không thể ghi lên cơ sở dữ liệu lúc này.',
      updatedSpeakingSubmission: safePayload.speakingSubmission,
      speakingAudioUploadFailed,
    };
  }

  const sanitizedAttempt = sanitizeForFirestore(safePayload);

  // 4. Guest Submission Path (`guest_submissions/{attemptId}`)
  if (isGuest) {
    const guestDocRef = doc(db, 'guest_submissions', attempt.attemptId);
    const studentName =
      guestInfo?.name ||
      localStorage.getItem('vstep_guest_student_name') ||
      'Học viên (Khách)';
    const studentEmail =
      guestInfo?.email ||
      localStorage.getItem('vstep_guest_student_email') ||
      '';
    const studentPhone = guestInfo?.phone || '';

    const guestRecord = sanitizeForFirestore({
      ...sanitizedAttempt,
      submissionId: attempt.attemptId,
      studentName,
      studentEmail,
      studentPhone,
    });

    const guestRes = await safeSetDocDetailed(guestDocRef, guestRecord, undefined, 15000);
    if (!guestRes.ok) {
      enqueuePendingSubmission('guest', safePayload, guestInfo, guestRes.errorMessage);
      return {
        ok: false,
        savedToCloud: false,
        path: guestRes.path,
        errorCode: guestRes.errorCode,
        errorMessage: guestRes.errorMessage || 'Chưa lưu được bài khách lên hệ thống.',
        updatedSpeakingSubmission: safePayload.speakingSubmission,
        speakingAudioUploadFailed,
      };
    }

    removePendingSubmission(attempt.attemptId);
    return {
      ok: true,
      savedToCloud: true,
      path: guestRes.path,
      updatedSpeakingSubmission: safePayload.speakingSubmission,
      speakingAudioUploadFailed,
    };
  }

  // 5. Authenticated Student Path: Save FULL attempt to `users/{userId}/attempts/{attemptId}`
  const attemptDocRef = doc(db, 'users', userId, 'attempts', attempt.attemptId);
  const attemptRes = await safeSetDocDetailed(attemptDocRef, sanitizedAttempt, undefined, 15000);

  if (!attemptRes.ok) {
    enqueuePendingSubmission(userId, safePayload, guestInfo, attemptRes.errorMessage);
    return {
      ok: false,
      savedToCloud: false,
      path: attemptRes.path,
      errorCode: attemptRes.errorCode,
      errorMessage: attemptRes.errorMessage || 'Chưa lưu được bài thi lên Cloud Firestore.',
      updatedSpeakingSubmission: safePayload.speakingSubmission,
      speakingAudioUploadFailed,
    };
  }

  // Attempt document succeeded on Cloud — remove from pending queue
  removePendingSubmission(attempt.attemptId);

  // 6. Update top-level `users/{userId}` with LIGHTWEIGHT SUMMARY ONLY (guaranteed well under 900 KB)
  // Also delete submitted test from `users/{userId}/inProgress` and sync `activeDraftSummary` from remaining drafts
  try {
    await safeDeleteDoc(doc(db, 'users', userId, 'inProgress', attempt.testId)).catch(() => {});
    const remainingDraftSummary = await syncActiveDraftSummaryFromSubcollection(userId, true);

    const userDocRef = doc(db, 'users', userId);
    const userSnap = await getDoc(userDocRef);
    const userData = userSnap.exists() ? userSnap.data() : {};
    const isFullMockExam = isEligibleFullMockExamAttempt(safePayload);
    const attemptCompletedAt = attempt.completedAt || Date.now();
    const attemptBand = isFullMockExam ? Number(computeAttemptVstepBand(safePayload).toFixed(1)) : 0;
    const attemptRaw = Number(attempt.score) || 0;
    const currentTotalAttempts = Number(userData?.totalExamAttempts) || 0;

    // Strictly separate mock exam metrics (`mock*`) from practice metrics (`practice*`).
    // NEVER read legacy `bestVstepBandScore`, `bestRawScore`, `totalExamAttempts`, or `leaderboardStats` for ranking!
    let mockSummary: MockAndPracticeSummary;
    if (typeof userData?.mockAttemptCount === 'number') {
      const prevMockBestBand = Number(userData?.mockBestBand) || 0;
      const prevMockBestCorrect = Number(userData?.mockBestCorrect) || 0;
      const prevMockAttemptCount = Math.max(0, Number(userData?.mockAttemptCount) || 0);
      const prevLastMockAt = Number(userData?.lastMockAt) || 0;
      const prevPracticeCount = Math.max(0, Number(userData?.practiceAttemptCount) || 0);
      const prevLastPracticeAt = Number(userData?.lastPracticeAt) || 0;

      mockSummary = isFullMockExam
        ? {
            mockBestBand: Number(Math.max(prevMockBestBand, attemptBand).toFixed(1)),
            mockBestCorrect: Math.max(prevMockBestCorrect, attemptRaw),
            mockAttemptCount: prevMockAttemptCount + 1,
            lastMockAt: Math.max(prevLastMockAt, attemptCompletedAt),
            practiceAttemptCount: prevPracticeCount,
            lastPracticeAt: prevLastPracticeAt,
          }
        : {
            mockBestBand: Number(prevMockBestBand.toFixed(1)),
            mockBestCorrect: prevMockBestCorrect,
            mockAttemptCount: prevMockAttemptCount,
            lastMockAt: prevLastMockAt,
            practiceAttemptCount: prevPracticeCount + 1,
            lastPracticeAt: Math.max(prevLastPracticeAt, attemptCompletedAt),
          };
    } else {
      // First write on a legacy user doc without `mockAttemptCount`: recompute cleanly from `users/{uid}/attempts`
      // (which already includes the newly saved attempt from step 5) so polluted legacy fields are discarded.
      try {
        const allAttemptsSnap = await getDocs(collection(db, 'users', userId, 'attempts'));
        const allAttempts: UserExamAttempt[] = [];
        allAttemptsSnap.forEach((d) => allAttempts.push(d.data() as UserExamAttempt));
        if (!allAttempts.some((a) => a.attemptId === safePayload.attemptId)) {
          allAttempts.push(safePayload);
        }
        mockSummary = summarizeAttemptsForMockAndPractice(allAttempts);
      } catch {
        // Offline fallback: initialize strictly from the current attempt only (never from polluted legacy fields)
        mockSummary = summarizeAttemptsForMockAndPractice([safePayload]);
      }
    }

    const newTotalAttempts = Math.max(
      currentTotalAttempts + 1,
      mockSummary.mockAttemptCount + mockSummary.practiceAttemptCount,
      1
    );

    // Slim down any legacy bloated recentAttempts entries as well so users/{uid} immediately stays tiny (<10 KB)
    const prevRecent: UserExamAttempt[] = Array.isArray(userData?.recentAttempts)
      ? userData.recentAttempts.map((a: UserExamAttempt) => buildLightweightAttemptSummary(a))
      : [];
    const slimSummary = buildLightweightAttemptSummary(safePayload);
    let updatedRecent = [
      slimSummary,
      ...prevRecent.filter((a) => a.attemptId !== attempt.attemptId),
    ].slice(0, 15);

    const prevLeaderboard = userData?.leaderboardStats || {};
    const prevBestPct = Number(prevLeaderboard.bestPercentage) || 0;
    const bestPct = isFullMockExam ? Math.max(prevBestPct, attempt.percentage || 0) : prevBestPct;

    const buildUserSummaryPayload = (recentList: UserExamAttempt[]) =>
      sanitizeForFirestore({
        // Dedicated mock-exam fields (authoritative for ranking & leaderboard)
        mockBestBand: mockSummary.mockBestBand,
        mockBestCorrect: mockSummary.mockBestCorrect,
        mockAttemptCount: mockSummary.mockAttemptCount,
        ...(mockSummary.lastMockAt > 0 ? { lastMockAt: mockSummary.lastMockAt } : {}),
        // Dedicated practice fields
        practiceAttemptCount: mockSummary.practiceAttemptCount,
        ...(mockSummary.lastPracticeAt > 0 ? { lastPracticeAt: mockSummary.lastPracticeAt } : {}),
        // Keep legacy / card summary fields aligned strictly with clean counts
        bestVstepBandScore: mockSummary.mockBestBand,
        bestRawScore: mockSummary.mockBestCorrect,
        totalExamAttempts: newTotalAttempts,
        fullExamAttemptsCount: mockSummary.mockAttemptCount,
        practiceAttemptsCount: mockSummary.practiceAttemptCount,
        lastAttemptAt: attemptCompletedAt,
        lastTestTitle: (attempt.testTitle || 'Bài thi VSTEP').slice(0, 200),
        recentAttempts: recentList,
        leaderboardStats: !isFullMockExam
          ? {
              ...prevLeaderboard,
              bestScale10Score: mockSummary.mockBestBand,
              bestVstepBandScore: mockSummary.mockBestBand,
              bestRawScore: mockSummary.mockBestCorrect,
              totalAttempts: mockSummary.mockAttemptCount,
              totalCorrectAnswers: (Number(prevLeaderboard.totalCorrectAnswers) || 0) + attemptRaw,
              xp: (Number(prevLeaderboard.xp) || 0) + attemptRaw * 10,
              streakDays: Number(userData?.currentStreak || prevLeaderboard.streakDays) || 1,
              lastCompletedAt: attemptCompletedAt,
            }
          : {
              bestPercentage: bestPct,
              bestScale100Score: Math.round(bestPct),
              bestScale10Score: mockSummary.mockBestBand,
              bestVstepBandScore: mockSummary.mockBestBand,
              bestRawScore: mockSummary.mockBestCorrect,
              bestTotalQuestions: attempt.totalQuestions || 75,
              bestGrade:
                mockSummary.mockBestBand >= 8.5
                  ? 'C1 (Bậc 5)'
                  : mockSummary.mockBestBand >= 6.0
                  ? 'B2 (Bậc 4)'
                  : mockSummary.mockBestBand >= 4.0
                  ? 'B1 (Bậc 3)'
                  : attempt.grade || 'Chưa đạt',
              bestTestTitle: (attempt.testTitle || userData?.lastTestTitle || 'Bài thi VSTEP').slice(0, 200),
              totalAttempts: mockSummary.mockAttemptCount,
              totalCorrectAnswers: (Number(prevLeaderboard.totalCorrectAnswers) || 0) + attemptRaw,
              xp: (Number(prevLeaderboard.xp) || 0) + attemptRaw * 10,
              streakDays: Number(userData?.currentStreak || prevLeaderboard.streakDays) || 1,
              lastCompletedAt: attemptCompletedAt,
            },
        activeDraftSummary: remainingDraftSummary.summary,
        inProgressSummary: remainingDraftSummary.list,
        lastActiveAt: Date.now(),
      });

    let userSummaryPayload = buildUserSummaryPayload(updatedRecent);
    let summaryBytes = estimateJsonBytes(userSummaryPayload);
    if (summaryBytes > FIRESTORE_MAX_SAFE_BYTES) {
      console.warn(
        `[Firestore Size Guard] users/${userId} summary exceeded 900 KB (${Math.round(summaryBytes / 1024)} KB); trimming recentAttempts.`
      );
      updatedRecent = updatedRecent.slice(0, 5);
      userSummaryPayload = buildUserSummaryPayload(updatedRecent);
      summaryBytes = estimateJsonBytes(userSummaryPayload);
      if (summaryBytes > FIRESTORE_MAX_SAFE_BYTES) {
        userSummaryPayload = buildUserSummaryPayload([]);
      }
    }

    await safeSetDocDetailed(userDocRef, userSummaryPayload, { merge: true }, 15000, true);

    // Update public-safe leaderboard/{uid} STRICTLY from mock* fields (bestVstepBandScore = mockBestBand, totalExamAttempts = mockAttemptCount)
    if (isFullMockExam && mockSummary.mockAttemptCount > 0 && mockSummary.mockBestBand > 0) {
      const displayNameClean =
        String(userData?.displayName || guestInfo?.name || 'Học viên')
          .trim()
          .slice(0, 100) || 'Học viên';
      const photoUrlClean = String(userData?.photoURL || '').trim().slice(0, 500);
      const streakVal = Math.max(0, Number(userData?.currentStreak || prevLeaderboard.streakDays) || 1);
      const leaderboardPayload = {
        displayName: displayNameClean,
        photoURL: photoUrlClean,
        bestVstepBandScore: Number(mockSummary.mockBestBand.toFixed(1)),
        totalExamAttempts: mockSummary.mockAttemptCount,
        streakDays: streakVal,
        updatedAt: mockSummary.lastMockAt || attemptCompletedAt,
      };
      await safeSetDocDetailed(
        doc(db, 'leaderboard', userId),
        leaderboardPayload,
        undefined,
        15000,
        true
      );
    }
  } catch (err) {
    console.error(`[Firestore User Summary Error] users/${userId}:`, err);
  }

  return {
    ok: true,
    savedToCloud: true,
    path: attemptRes.path,
    updatedSpeakingSubmission: safePayload.speakingSubmission,
    speakingAudioUploadFailed,
  };
}

/**
 * Admin rebuild/cleanup: regenerates `leaderboard/{uid}` strictly from eligible full 4-skill mock exam attempts
 * (`mode === 'exam'`, `totalQuestions >= 75`, and `selectedParts` empty or all 12 parts).
 * Removes any stale `leaderboard/{uid}` document belonging to users without a valid full mock exam.
 */
export async function backfillLeaderboardFromExistingUsers(): Promise<{
  processedUsers: number;
  writtenEntries: number;
  removedEntries: number;
}> {
  if (!canWriteToFirestore()) {
    throw new Error('Không thể ghi vào Firestore khi đang ngoại tuyến hoặc chưa đăng nhập.');
  }

  const [usersSnap, existingLeaderboardSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'leaderboard')),
  ]);

  const existingLeaderboardIds = new Set<string>(existingLeaderboardSnap.docs.map((d) => d.id));
  const validLeaderboardIds = new Set<string>();

  let processedUsers = 0;
  let writtenEntries = 0;
  let removedEntries = 0;

  for (const userDoc of usersSnap.docs) {
    const uid = userDoc.id;
    if (!uid || uid.startsWith('demo_')) continue;
    const u = userDoc.data() as Record<string, any>;
    if (u?.isDemo) continue;
    processedUsers++;

    let summary: MockAndPracticeSummary = {
      mockBestBand: 0,
      mockBestCorrect: 0,
      mockAttemptCount: 0,
      lastMockAt: 0,
      practiceAttemptCount: 0,
      lastPracticeAt: 0,
    };

    try {
      const attSnap = await getDocs(collection(db, 'users', uid, 'attempts'));
      const attemptsList: UserExamAttempt[] = [];
      attSnap.forEach((aDoc) => {
        attemptsList.push(aDoc.data() as UserExamAttempt);
      });
      summary = summarizeAttemptsForMockAndPractice(attemptsList);
    } catch {
      // If attempts subcollection cannot be read, treat as 0 eligible full exams (never fallback to legacy summary fields)
    }

    // Persist recalculated mock* & practice* fields back to users/{uid} so legacy polluted scores are cleaned up
    try {
      await safeSetDocDetailed(
        doc(db, 'users', uid),
        sanitizeForFirestore({
          mockBestBand: summary.mockBestBand,
          mockBestCorrect: summary.mockBestCorrect,
          mockAttemptCount: summary.mockAttemptCount,
          ...(summary.lastMockAt > 0 ? { lastMockAt: summary.lastMockAt } : {}),
          practiceAttemptCount: summary.practiceAttemptCount,
          ...(summary.lastPracticeAt > 0 ? { lastPracticeAt: summary.lastPracticeAt } : {}),
          fullExamAttemptsCount: summary.mockAttemptCount,
          practiceAttemptsCount: summary.practiceAttemptCount,
          bestVstepBandScore: summary.mockBestBand,
          bestRawScore: summary.mockBestCorrect,
        }),
        { merge: true },
        15000,
        true
      );
    } catch {
      // Non-fatal: continue rebuilding leaderboard collection
    }

    if (summary.mockAttemptCount <= 0 || summary.mockBestBand <= 0) {
      if (existingLeaderboardIds.has(uid)) {
        const deleted = await safeDeleteDoc(doc(db, 'leaderboard', uid));
        if (deleted) {
          removedEntries++;
          existingLeaderboardIds.delete(uid);
        }
      }
      continue;
    }

    const displayNameClean =
      String(u?.displayName || 'Học viên')
        .trim()
        .slice(0, 100) || 'Học viên';
    const photoUrlClean = String(u?.photoURL || '').trim().slice(0, 500);
    const streakVal = Math.max(0, Number(u?.currentStreak || u?.leaderboardStats?.streakDays) || 1);

    const res = await safeSetDocDetailed(
      doc(db, 'leaderboard', uid),
      {
        displayName: displayNameClean,
        photoURL: photoUrlClean,
        bestVstepBandScore: Number(summary.mockBestBand.toFixed(1)),
        totalExamAttempts: summary.mockAttemptCount,
        streakDays: streakVal,
        updatedAt: summary.lastMockAt || Date.now(),
      },
      undefined,
      15000,
      true
    );
    if (res.ok) {
      writtenEntries++;
      validLeaderboardIds.add(uid);
    }
  }

  // Clean up any remaining orphan / demo / non-eligible leaderboard docs
  for (const staleId of existingLeaderboardIds) {
    if (!validLeaderboardIds.has(staleId)) {
      const deleted = await safeDeleteDoc(doc(db, 'leaderboard', staleId));
      if (deleted) removedEntries++;
    }
  }

  return { processedUsers, writtenEntries, removedEntries };
}

/**
 * Syncs the signed-in user's OWN local attempts (`langcert_attempts_${userId}`) to Cloud Firestore.
 * NEVER auto-merges `langcert_attempts_guest` (shared-device isolation) and leaves queued items in
 * `vstep_pending_submission_queue_v1` to `flushPendingSubmissionQueue` so the user gets explicit sync feedback.
 */
export async function syncLocalAttemptsToFirestore(userId: string): Promise<number> {
  if (!userId || userId === 'guest' || !canWriteToFirestore()) return 0;
  let count = 0;
  try {
    const userKey = `langcert_attempts_${userId}`;
    const localUserRaw = localStorage.getItem(userKey);
    const userList: UserExamAttempt[] = localUserRaw ? JSON.parse(localUserRaw) : [];

    // Exclude attempts still sitting in the explicit pending queue so App.tsx flushes & announces them
    const queuedAttemptIds = new Set<string>(
      getPendingSubmissionQueue()
        .map((q) => q.attempt?.attemptId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    );
    const eligibleLocal = userList.filter(
      (att) => att && att.attemptId && !queuedAttemptIds.has(att.attemptId)
    );
    if (eligibleLocal.length === 0) return count;

    // Check remote attempts
    const attSnap = await getDocs(collection(db, 'users', userId, 'attempts'));
    const remoteIds = new Set<string>();
    const remoteAttempts: UserExamAttempt[] = [];
    attSnap.forEach((d) => {
      remoteIds.add(d.id);
      remoteAttempts.push(d.data() as UserExamAttempt);
    });

    for (const att of eligibleLocal) {
      if (att && att.attemptId && !remoteIds.has(att.attemptId)) {
        const safePayload = trimAttemptForFirestore(att);
        const res = await safeSetDocDetailed(
          doc(db, 'users', userId, 'attempts', att.attemptId),
          sanitizeForFirestore(safePayload),
          undefined,
          15000,
          true
        );
        if (res.ok) {
          remoteAttempts.push(safePayload);
          remoteIds.add(att.attemptId);
          count++;
        }
      }
    }

    if (remoteAttempts.length > 0) {
      const sorted = [...remoteAttempts].sort(
        (a, b) => (Number(b.completedAt) || 0) - (Number(a.completedAt) || 0)
      );
      let bestBand = 0;
      let bestRaw = 0;
      sorted.forEach((att) => {
        if (!isEligibleFullMockExamAttempt(att)) return;
        const raw = Number(att.score) || 0;
        const tot = Number(att.totalQuestions) || 75;
        const band =
          typeof att.vstepBandScore === 'number' && att.vstepBandScore > 0
            ? att.vstepBandScore
            : Math.round(((raw / Math.max(1, tot)) * 10) * 2) / 2;
        if (band > bestBand) bestBand = band;
        if (raw > bestRaw) bestRaw = raw;
      });

      const slimRecent = sorted.slice(0, 15).map((a) => buildLightweightAttemptSummary(a));

      await safeSetDocDetailed(
        doc(db, 'users', userId),
        sanitizeForFirestore({
          totalExamAttempts: sorted.length,
          bestVstepBandScore: bestBand,
          bestRawScore: bestRaw,
          lastAttemptAt: sorted[0]?.completedAt || Date.now(),
          lastTestTitle: (sorted[0]?.testTitle || 'Bài thi VSTEP').slice(0, 200),
          recentAttempts: slimRecent,
          lastActiveAt: Date.now(),
        }),
        { merge: true },
        15000,
        true
      );
    }
  } catch (err) {
    console.error(`[Firestore Sync Error] users/${userId}/attempts:`, err);
  }
  return count;
}

/**
 * Recomputes a user's isolated mock/practice summary strictly from `users/{userId}/attempts`
 * (merging any freshly patched attempt) and syncs both `users/{userId}` (`mock*`, `bestVstepBandScore = mockBestBand`)
 * and `leaderboard/{userId}` so AI grading and teacher re-grading preserve all invariants.
 */
async function recomputeAndSyncUserMockSummaryAndLeaderboard(
  userId: string,
  userData: Record<string, any>,
  patchedAttempt?: UserExamAttempt | null,
  updatedRecentAttempts?: UserExamAttempt[]
): Promise<MockAndPracticeSummary | null> {
  const allAttempts: UserExamAttempt[] = [];
  try {
    const allAttemptsSnap = await getDocs(collection(db, 'users', userId, 'attempts'));
    allAttemptsSnap.forEach((d) => {
      const data = d.data() as UserExamAttempt;
      if (patchedAttempt && (data.attemptId === patchedAttempt.attemptId || d.id === patchedAttempt.attemptId)) {
        allAttempts.push({ ...data, ...patchedAttempt });
      } else {
        allAttempts.push(data);
      }
    });
    if (patchedAttempt && !allAttempts.some((a) => a.attemptId === patchedAttempt.attemptId)) {
      allAttempts.push(patchedAttempt);
    }
  } catch (err) {
    console.error(
      `[recomputeAndSyncUserMockSummaryAndLeaderboard] Failed to read users/${userId}/attempts — skipping mock summary & leaderboard overwrite:`,
      err
    );
    if (updatedRecentAttempts) {
      const fallbackPatch = sanitizeForFirestore({
        recentAttempts: updatedRecentAttempts.slice(0, 15),
        lastActiveAt: Date.now(),
      });
      await safeSetDocDetailed(doc(db, 'users', userId), fallbackPatch, { merge: true }, 15000, true).catch(
        () => {}
      );
    }
    return null;
  }

  const mockSummary = summarizeAttemptsForMockAndPractice(allAttempts);
  const prevLeaderboard = userData?.leaderboardStats || {};
  const userDocRef = doc(db, 'users', userId);
  const userPatch = sanitizeForFirestore({
    mockBestBand: mockSummary.mockBestBand,
    mockBestCorrect: mockSummary.mockBestCorrect,
    mockAttemptCount: mockSummary.mockAttemptCount,
    ...(mockSummary.lastMockAt > 0 ? { lastMockAt: mockSummary.lastMockAt } : {}),
    practiceAttemptCount: mockSummary.practiceAttemptCount,
    ...(mockSummary.lastPracticeAt > 0 ? { lastPracticeAt: mockSummary.lastPracticeAt } : {}),
    bestVstepBandScore: mockSummary.mockBestBand,
    bestRawScore: mockSummary.mockBestCorrect,
    fullExamAttemptsCount: mockSummary.mockAttemptCount,
    practiceAttemptsCount: mockSummary.practiceAttemptCount,
    ...(updatedRecentAttempts ? { recentAttempts: updatedRecentAttempts.slice(0, 15) } : {}),
    leaderboardStats: {
      ...prevLeaderboard,
      bestScale10Score: mockSummary.mockBestBand,
      bestVstepBandScore: mockSummary.mockBestBand,
      bestRawScore: mockSummary.mockBestCorrect,
      totalAttempts: mockSummary.mockAttemptCount,
      bestGrade:
        mockSummary.mockBestBand >= 8.5
          ? 'C1 (Bậc 5)'
          : mockSummary.mockBestBand >= 6.0
          ? 'B2 (Bậc 4)'
          : mockSummary.mockBestBand >= 4.0
          ? 'B1 (Bậc 3)'
          : prevLeaderboard.bestGrade || 'Chưa đạt',
    },
    lastActiveAt: Date.now(),
  });

  await safeSetDocDetailed(userDocRef, userPatch, { merge: true }, 15000, true);

  if (mockSummary.mockAttemptCount > 0 && mockSummary.mockBestBand > 0) {
    const displayNameClean =
      String(userData?.displayName || 'Học viên')
        .trim()
        .slice(0, 100) || 'Học viên';
    const photoUrlClean = String(userData?.photoURL || '').trim().slice(0, 500);
    const streakVal = Math.max(0, Number(userData?.currentStreak || prevLeaderboard.streakDays) || 1);
    const leaderboardPayload = {
      displayName: displayNameClean,
      photoURL: photoUrlClean,
      bestVstepBandScore: Number(mockSummary.mockBestBand.toFixed(1)),
      totalExamAttempts: mockSummary.mockAttemptCount,
      streakDays: streakVal,
      updatedAt: mockSummary.lastMockAt || Date.now(),
    };
    await safeSetDocDetailed(
      doc(db, 'leaderboard', userId),
      leaderboardPayload,
      undefined,
      15000,
      true
    );
  } else {
    // Clean up stale leaderboard entry if permitted (admin delete rule)
    await safeDeleteDoc(doc(db, 'leaderboard', userId)).catch(() => {});
  }

  return mockSummary;
}

/**
 * Updates an existing exam attempt on Cloud Firestore and local backup with AI Writing Examiner evaluation
 * or AI Diagnostic Report once grading completes in ResultsView.
 */
export async function updateAttemptAiEvaluationInFirestore(
  userId: string,
  attemptId: string,
  patch: {
    writingScore?: number;
    writingScore10?: number;
    speakingScore?: number;
    vstepBandScore?: number;
    aiWritingEvaluation?: any;
    aiSpeakingEvaluation?: any;
    aiDiagnosticReport?: any;
  }
): Promise<void> {
  if (!attemptId) return;
  const safeUid = userId || 'guest';

  let localMatchedAttempt: UserExamAttempt | null = null;
  try {
    const key = `langcert_attempts_${safeUid}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const existing: UserExamAttempt[] = JSON.parse(raw);
      if (Array.isArray(existing)) {
        const found = existing.find((att) => att.attemptId === attemptId);
        if (found) localMatchedAttempt = found;
        const isLocalPractice = found?.mode === 'practice';
        const updated = existing.map((att) =>
          att.attemptId === attemptId
            ? {
                ...att,
                ...(patch.writingScore !== undefined ? { writingScore: patch.writingScore } : {}),
                ...(patch.writingScore10 !== undefined ? { writingScore10: patch.writingScore10 } : {}),
                ...(patch.speakingScore !== undefined ? { speakingScore: patch.speakingScore } : {}),
                ...(!isLocalPractice && patch.vstepBandScore !== undefined
                  ? { vstepBandScore: patch.vstepBandScore }
                  : {}),
                ...(patch.aiWritingEvaluation !== undefined
                  ? { aiWritingEvaluation: patch.aiWritingEvaluation }
                  : {}),
                ...(patch.aiSpeakingEvaluation !== undefined
                  ? { aiSpeakingEvaluation: patch.aiSpeakingEvaluation }
                  : {}),
                ...(patch.aiDiagnosticReport !== undefined
                  ? { aiDiagnosticReport: patch.aiDiagnosticReport }
                  : {}),
              }
            : att
        );
        safeWriteLocalStorageWithQuotaGuard(key, JSON.stringify(updated));
      }
    }
  } catch {
    // Ignore local storage errors
  }

  if (!canWriteToFirestore() || !safeUid || safeUid === 'guest') return;

  try {
    const docRef = doc(db, 'users', safeUid, 'attempts', attemptId);
    const existingAttSnap = await getDoc(docRef);
    const existingAttData = existingAttSnap.exists()
      ? (existingAttSnap.data() as UserExamAttempt)
      : localMatchedAttempt;
    const isPracticeAttempt = existingAttData?.mode === 'practice';

    const effectivePatch: Record<string, any> = {
      ...(patch.writingScore !== undefined ? { writingScore: patch.writingScore } : {}),
      ...(patch.writingScore10 !== undefined ? { writingScore10: patch.writingScore10 } : {}),
      ...(patch.speakingScore !== undefined ? { speakingScore: patch.speakingScore } : {}),
      ...(!isPracticeAttempt && patch.vstepBandScore !== undefined
        ? { vstepBandScore: patch.vstepBandScore }
        : {}),
      ...(patch.aiWritingEvaluation !== undefined
        ? { aiWritingEvaluation: patch.aiWritingEvaluation }
        : {}),
      ...(patch.aiSpeakingEvaluation !== undefined
        ? { aiSpeakingEvaluation: patch.aiSpeakingEvaluation }
        : {}),
      ...(patch.aiDiagnosticReport !== undefined
        ? { aiDiagnosticReport: patch.aiDiagnosticReport }
        : {}),
    };

    await safeSetDoc(docRef, sanitizeForFirestore(effectivePatch), { merge: true });

    const userDocRef = doc(db, 'users', safeUid);
    const userSnap = await getDoc(userDocRef);
    const userData = userSnap.exists() ? userSnap.data() : {};
    const prevRecent: UserExamAttempt[] = Array.isArray(userData?.recentAttempts)
      ? userData.recentAttempts
      : [];

    const updatedRecent = prevRecent.map((att) => {
      const slim = buildLightweightAttemptSummary(att);
      if (slim.attemptId !== attemptId) return slim;
      return {
        ...slim,
        ...(effectivePatch.writingScore !== undefined ? { writingScore: effectivePatch.writingScore } : {}),
        ...(effectivePatch.writingScore10 !== undefined
          ? { writingScore10: effectivePatch.writingScore10 }
          : {}),
        ...(effectivePatch.speakingScore !== undefined
          ? { speakingScore: effectivePatch.speakingScore }
          : {}),
        ...(!isPracticeAttempt && effectivePatch.vstepBandScore !== undefined
          ? { vstepBandScore: effectivePatch.vstepBandScore }
          : {}),
      };
    });

    const mergedAttempt: UserExamAttempt | null = existingAttData
      ? { ...existingAttData, ...effectivePatch }
      : null;

    if (
      !isPracticeAttempt &&
      mergedAttempt &&
      (isEligibleFullMockExamAttempt(mergedAttempt) ||
        (existingAttData && isEligibleFullMockExamAttempt(existingAttData)))
    ) {
      await recomputeAndSyncUserMockSummaryAndLeaderboard(
        safeUid,
        userData,
        mergedAttempt,
        updatedRecent
      );
    } else {
      const userPatch: Record<string, any> = {
        recentAttempts: updatedRecent.slice(0, 15),
        lastActiveAt: Date.now(),
      };
      await safeSetDocDetailed(userDocRef, sanitizeForFirestore(userPatch), { merge: true }, 15000, true);
    }
  } catch (err) {
    console.error(`[Firestore AI Eval Sync Error] users/${safeUid}/attempts/${attemptId}:`, err);
  }
}

/**
 * Fetch all exam attempts for a user and backfill summary stats onto users/{userId}
 */
export async function fetchUserAttempts(userId: string): Promise<UserExamAttempt[]> {
  let localList: UserExamAttempt[] = [];
  try {
    const raw = localStorage.getItem(`langcert_attempts_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) localList = parsed;
    }
  } catch {
    // Ignore
  }

  try {
    const collRef = collection(db, 'users', userId, 'attempts');
    const q = query(collRef, orderBy('completedAt', 'desc'));
    const snap = await getDocs(q);
    const remoteList: UserExamAttempt[] = [];
    const remoteIds = new Set<string>();
    snap.forEach((d) => {
      const att = d.data() as UserExamAttempt;
      remoteList.push(att);
      if (att?.attemptId) remoteIds.add(att.attemptId);
    });

    const map = new Map<string, UserExamAttempt>();
    localList.forEach((a) => map.set(a.attemptId, a));
    remoteList.forEach((a) => {
      const existingLocal = map.get(a.attemptId);
      map.set(a.attemptId, {
        ...existingLocal,
        ...a,
        answers: a.answers || existingLocal?.answers,
        writingSubmission: a.writingSubmission || existingLocal?.writingSubmission,
        speakingSubmission: a.speakingSubmission || existingLocal?.speakingSubmission,
        aiWritingEvaluation: a.aiWritingEvaluation || existingLocal?.aiWritingEvaluation,
        aiSpeakingEvaluation: a.aiSpeakingEvaluation || existingLocal?.aiSpeakingEvaluation,
        aiDiagnosticReport: a.aiDiagnosticReport || existingLocal?.aiDiagnosticReport,
        teacherFeedback: a.teacherFeedback || existingLocal?.teacherFeedback,
      });
    });

    const merged = Array.from(map.values()).sort((a, b) => b.completedAt - a.completedAt);
    try {
      safeWriteLocalStorageWithQuotaGuard(
        `langcert_attempts_${userId}`,
        JSON.stringify(merged.slice(0, 60).map((a) => trimAttemptForFirestore(a)))
      );
    } catch {
      // Ignore
    }

    // Backfill any local-only attempts to Firestore & sync accurate summary fields on users/{userId}
    if (userId && userId !== 'guest' && canWriteToFirestore() && merged.length > 0) {
      try {
        for (const locAtt of localList) {
          if (locAtt?.attemptId && !remoteIds.has(locAtt.attemptId)) {
            await safeSetDoc(
              doc(db, 'users', userId, 'attempts', locAtt.attemptId),
              sanitizeForFirestore(locAtt)
            );
          }
        }

        let bestBand = 0;
        let bestRaw = 0;
        merged.forEach((att) => {
          const rawScore = Number(att.score) || 0;
          const totalQs = Number(att.totalQuestions) || 75;
          const band =
            typeof att.vstepBandScore === 'number' && att.vstepBandScore > 0
              ? att.vstepBandScore
              : Math.round(((rawScore / Math.max(1, totalQs)) * 10) * 2) / 2;
          if (band > bestBand) bestBand = band;
          if (rawScore > bestRaw) bestRaw = rawScore;
        });

        await safeSetDoc(
          doc(db, 'users', userId),
          {
            bestVstepBandScore: bestBand,
            bestRawScore: bestRaw,
            totalExamAttempts: merged.length,
            lastAttemptAt: merged[0]?.completedAt || Date.now(),
            lastTestTitle: merged[0]?.testTitle || 'Bài thi VSTEP',
          },
          { merge: true }
        );
      } catch {
        // Ignore background backfill error
      }
    }

    return merged;
  } catch (error) {
    console.warn('Could not fetch attempts from Firestore, using local backup:', error);
    return localList.sort((a, b) => b.completedAt - a.completedAt);
  }
}

/**
 * Strips any base64 audio data URLs and enforces the <900 KB safe Firestore document cap
 * on in-progress drafts while preserving all answers, writing drafts, speaking transcripts,
 * highlights, and scratchpad notes.
 */
export function trimInProgressForFirestore(attempt: InProgressAttempt): InProgressAttempt {
  const clone: InProgressAttempt = { ...attempt };

  if (clone.speakingSubmission) {
    const spk = { ...clone.speakingSubmission };
    if (typeof spk.part1AudioDataUrl === 'string' && spk.part1AudioDataUrl.startsWith('data:')) {
      delete spk.part1AudioDataUrl;
    }
    if (typeof spk.part2AudioDataUrl === 'string' && spk.part2AudioDataUrl.startsWith('data:')) {
      delete spk.part2AudioDataUrl;
    }
    if (typeof spk.part3AudioDataUrl === 'string' && spk.part3AudioDataUrl.startsWith('data:')) {
      delete spk.part3AudioDataUrl;
    }
    clone.speakingSubmission = spk;
  }

  if (clone.speakingDraft) {
    const spkDraft = { ...clone.speakingDraft };
    if (typeof spkDraft.part1AudioDataUrl === 'string' && spkDraft.part1AudioDataUrl.startsWith('data:')) {
      delete spkDraft.part1AudioDataUrl;
    }
    if (typeof spkDraft.part2AudioDataUrl === 'string' && spkDraft.part2AudioDataUrl.startsWith('data:')) {
      delete spkDraft.part2AudioDataUrl;
    }
    if (typeof spkDraft.part3AudioDataUrl === 'string' && spkDraft.part3AudioDataUrl.startsWith('data:')) {
      delete spkDraft.part3AudioDataUrl;
    }
    clone.speakingDraft = spkDraft;
  }

  if (Array.isArray(clone.userHighlights) && clone.userHighlights.length > 200) {
    clone.userHighlights = clone.userHighlights.slice(-200);
  }

  if (clone.scratchpadNotes && typeof clone.scratchpadNotes === 'object') {
    const safeNotes: Record<string, string> = {};
    Object.entries(clone.scratchpadNotes).forEach(([k, v]) => {
      if (typeof v === 'string') {
        safeNotes[k] = v.slice(0, 12000);
      }
    });
    clone.scratchpadNotes = safeNotes;
  }

  const sizeBytes = estimateJsonBytes(clone);
  if (sizeBytes > FIRESTORE_MAX_SAFE_BYTES) {
    console.warn(
      `[ExamService] In-progress draft for ${clone.testId} exceeded ${FIRESTORE_MAX_SAFE_BYTES} bytes (${sizeBytes} bytes). Trimming highlights/notes.`
    );
    clone.userHighlights = [];
    clone.scratchpadNotes = undefined;
  }

  return clone;
}

export function getClearedInProgressTimestamps(userId: string): Record<string, number> {
  try {
    const safeUid = userId || 'guest';
    const raw = localStorage.getItem(`langcert_cleared_inprogress_${safeUid}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function markInProgressClearedLocally(userId: string, testId: string, clearedAt = Date.now()): void {
  try {
    const safeUid = userId || 'guest';
    const key = `langcert_cleared_inprogress_${safeUid}`;
    const existing = getClearedInProgressTimestamps(safeUid);
    existing[testId] = clearedAt;
    localStorage.setItem(key, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Save in-progress attempt to Firestore and update activeDraftSummary on users/{userId}
 */
export async function saveInProgressAttemptToFirestore(
  userId: string,
  attempt: InProgressAttempt
): Promise<boolean> {
  if (!canWriteToFirestore() || !userId || userId === 'guest') return false;
  try {
    const now = Date.now();
    const docRef = doc(db, 'users', userId, 'inProgress', attempt.testId);
    const trimmed = trimInProgressForFirestore(attempt);
    const enrichedAttempt: InProgressAttempt = {
      ...trimmed,
      userId,
      writingDraft: trimmed.writingSubmission || trimmed.writingDraft,
      speakingDraft: trimmed.speakingSubmission || trimmed.speakingDraft,
      timeRemainingSeconds: trimmed.timeRemainingSeconds ?? trimmed.remainingSeconds ?? 0,
      savedAt: trimmed.savedAt || now,
      lastUpdatedAt: trimmed.savedAt || now,
      cloudSyncedAt: now,
    };
    const ok = await safeSetDoc(docRef, sanitizeForFirestore(enrichedAttempt), undefined, 25000, true);

    const answeredCount = Object.values(trimmed.answers || {}).filter(
      (v) => v && String(v).trim().length > 0
    ).length;

    const writingWordCount =
      (trimmed.writingSubmission?.task1WordCount || trimmed.writingDraft?.task1WordCount || 0) +
      (trimmed.writingSubmission?.task2WordCount || trimmed.writingDraft?.task2WordCount || 0);
    const speakingWordCount =
      (trimmed.speakingSubmission?.part1WordCount || 0) +
      (trimmed.speakingSubmission?.part2WordCount || 0) +
      (trimmed.speakingSubmission?.part3WordCount || 0);

    const expectedTotalQuestions = getExpectedMcqCountForParts(trimmed.selectedParts);

    await safeSetDoc(
      doc(db, 'users', userId),
      sanitizeForFirestore({
        activeDraftSummary: {
          testId: trimmed.testId,
          testTitle: trimmed.testTitle || '',
          mode: trimmed.mode || 'exam',
          answeredCount,
          totalQuestions: expectedTotalQuestions,
          writingWordCount: writingWordCount > 0 ? writingWordCount : undefined,
          speakingWordCount: speakingWordCount > 0 ? speakingWordCount : undefined,
          activeQuestionId: trimmed.activeQuestionId,
          elapsedSeconds: trimmed.elapsedSeconds || 0,
          timeRemainingSeconds: trimmed.timeRemainingSeconds ?? trimmed.remainingSeconds,
          updatedAt: now,
        },
        inProgressSummary: [enrichedAttempt],
        lastActiveAt: now,
      }),
      { merge: true },
      25000,
      true
    );
    return ok;
  } catch {
    return false;
  }
}

/**
 * Fetch all in-progress attempts for a user from Firestore
 */
export async function fetchUserInProgressMap(
  userId: string
): Promise<Record<string, InProgressAttempt>> {
  try {
    const clearedMap = getClearedInProgressTimestamps(userId);
    const collRef = collection(db, 'users', userId, 'inProgress');
    const snap = await getDocs(collRef);
    const map: Record<string, InProgressAttempt> = {};
    snap.forEach((d) => {
      const data = d.data() as InProgressAttempt;
      const tId = data?.testId || d.id;
      if (data && tId) {
        if (data.userId && data.userId !== userId) return;
        const clearedAt = clearedMap[tId] || 0;
        const savedAt = data.savedAt || data.lastUpdatedAt || 0;
        if (savedAt >= clearedAt) {
          map[tId] = { ...data, testId: tId, userId: data.userId || userId };
        }
      }
    });
    return map;
  } catch (error) {
    console.warn('Could not fetch in-progress attempts from Firestore:', error);
    return {};
  }
}

/**
 * Recompute activeDraftSummary strictly from authoritative `users/{userId}/inProgress` subcollection
 */
async function syncActiveDraftSummaryFromSubcollection(
  userId: string,
  skipWrite = false
): Promise<{ summary: Record<string, any> | null; list: InProgressAttempt[] }> {
  try {
    const snap = await getDocs(collection(db, 'users', userId, 'inProgress'));
    const drafts: InProgressAttempt[] = [];
    snap.forEach((d) => {
      const data = d.data() as InProgressAttempt;
      if (data) drafts.push({ ...data, testId: data.testId || d.id });
    });
    drafts.sort(
      (a, b) => (b.savedAt || b.lastUpdatedAt || 0) - (a.savedAt || a.lastUpdatedAt || 0)
    );
    const latest = drafts[0];
    if (!latest) {
      if (!skipWrite) {
        await safeSetDoc(
          doc(db, 'users', userId),
          {
            activeDraftSummary: null,
            inProgressSummary: [],
            lastActiveAt: Date.now(),
          },
          { merge: true },
          25000,
          true
        );
      }
      return { summary: null, list: [] };
    }
    const answeredCount = Object.values(latest.answers || {}).filter(
      (v) => v && String(v).trim().length > 0
    ).length;
    const writingWordCount =
      (latest.writingSubmission?.task1WordCount || latest.writingDraft?.task1WordCount || 0) +
      (latest.writingSubmission?.task2WordCount || latest.writingDraft?.task2WordCount || 0);
    const speakingWordCount =
      (latest.speakingSubmission?.part1WordCount || 0) +
      (latest.speakingSubmission?.part2WordCount || 0) +
      (latest.speakingSubmission?.part3WordCount || 0);
    const summary = sanitizeForFirestore({
      testId: latest.testId,
      testTitle: latest.testTitle || '',
      mode: latest.mode || 'exam',
      answeredCount,
      totalQuestions: getExpectedMcqCountForParts(latest.selectedParts),
      writingWordCount: writingWordCount > 0 ? writingWordCount : undefined,
      speakingWordCount: speakingWordCount > 0 ? speakingWordCount : undefined,
      activeQuestionId: latest.activeQuestionId,
      elapsedSeconds: latest.elapsedSeconds || 0,
      timeRemainingSeconds: latest.timeRemainingSeconds ?? latest.remainingSeconds,
      updatedAt: latest.savedAt || latest.lastUpdatedAt || Date.now(),
    });
    const slimList = [trimInProgressForFirestore(latest)];
    if (!skipWrite) {
      await safeSetDoc(
        doc(db, 'users', userId),
        sanitizeForFirestore({
          activeDraftSummary: summary,
          inProgressSummary: slimList,
          lastActiveAt: Date.now(),
        }),
        { merge: true },
        25000,
        true
      );
    }
    return { summary, list: slimList };
  } catch {
    return { summary: null, list: [] };
  }
}

/**
 * Clear in-progress attempt from Firestore upon completion or restart,
 * and resync users/{userId}.activeDraftSummary strictly from remaining users/{userId}/inProgress docs.
 */
export async function clearInProgressAttemptFromFirestore(
  userId: string,
  testId: string
): Promise<void> {
  markInProgressClearedLocally(userId, testId, Date.now());
  if (!canWriteToFirestore() || !userId || userId === 'guest') return;
  try {
    const docRef = doc(db, 'users', userId, 'inProgress', testId);
    await safeDeleteDoc(docRef);
    await syncActiveDraftSummaryFromSubcollection(userId, false);
  } catch {
    // Ignore
  }
}

/**
 * Generates a 100% BLANK 75-question VSTEP template for Manual Exam Creation ("Tạo đề thủ công")
 * - Listening Part 1: IDs 1..8 (8 announcements)
 * - Listening Part 2: IDs 9..20 (3 conversations x 4 questions)
 * - Listening Part 3: IDs 21..35 (3 talks/lectures x 5 questions)
 * - Reading Passage 1: IDs 36..45 (Questions 1..10)
 * - Reading Passage 2: IDs 46..55 (Questions 11..20)
 * - Reading Passage 3: IDs 56..65 (Questions 21..30)
 * - Reading Passage 4: IDs 66..75 (Questions 31..40)
 */
export function createBlankQuestionsTemplate(): Question[] {
  const blankPassageMap: Record<number, { title: string; paragraphs: string[]; imageUrl: string; imageCaption: string }> = {
    1: { title: 'PASSAGE 1 – QUESTIONS 1–10', paragraphs: [''], imageUrl: '', imageCaption: '' },
    2: { title: 'PASSAGE 2 – QUESTIONS 11–20', paragraphs: [''], imageUrl: '', imageCaption: '' },
    3: { title: 'PASSAGE 3 – QUESTIONS 21–30', paragraphs: [''], imageUrl: '', imageCaption: '' },
    4: { title: 'PASSAGE 4 – QUESTIONS 31–40', paragraphs: [''], imageUrl: '', imageCaption: '' },
  };

  const blankTranslationMap: Record<number, { title: string; paragraphs: string[] }> = {
    1: { title: '', paragraphs: [''] },
    2: { title: '', paragraphs: [''] },
    3: { title: '', paragraphs: [''] },
    4: { title: '', paragraphs: [''] },
  };

  const blankQuestions: Question[] = [];
  for (let id = 1; id <= 75; id++) {
    const isListening = id <= 35;
    const section: 'LISTENING' | 'READING' = isListening ? 'LISTENING' : 'READING';
    let partNumber: 1 | 2 | 3 | 4 = 1;
    let instruction = '';
    let subInstruction = '';
    if (isListening) {
      if (id <= 8) {
        partNumber = 1;
        instruction = 'Part 1: Questions 1-8. You will hear eight short announcements or instructions.';
        subInstruction = 'Choose the best answer A, B, C or D.';
      } else if (id <= 20) {
        partNumber = 2;
        instruction = 'Part 2: Questions 9-20. You will hear three conversations.';
        subInstruction = 'Choose the best answer A, B, C or D.';
      } else {
        partNumber = 3;
        instruction = 'Part 3: Questions 21-35. You will hear three talks or lectures.';
        subInstruction = 'Choose the best answer A, B, C or D.';
      }
    } else {
      if (id <= 45) {
        partNumber = 1;
        instruction = 'PASSAGE 1 - Questions 1-10';
      } else if (id <= 55) {
        partNumber = 2;
        instruction = 'PASSAGE 2 - Questions 11-20';
      } else if (id <= 65) {
        partNumber = 3;
        instruction = 'PASSAGE 3 - Questions 21-30';
      } else {
        partNumber = 4;
        instruction = 'PASSAGE 4 - Questions 31-40';
      }
      subInstruction = 'Read the passage and choose the best answer A, B, C or D.';
    }
    blankQuestions.push({
      id,
      partNumber,
      section,
      type: 'mcq',
      instruction,
      subInstruction,
      prompt: '',
      options: [
        { id: 'A', text: '' },
        { id: 'B', text: '' },
        { id: 'C', text: '' },
        { id: 'D', text: '' },
      ],
      correctAnswer: 'A',
      explanation: '',
      evidenceQuote: '',
      vietnameseTranslation: '',
      audioScript: '',
      audioScriptTranslation: '',
      imageUrl: '',
      imageCaption: '',
      ...(section === 'READING'
        ? {
            readingArticle: JSON.parse(JSON.stringify(blankPassageMap[partNumber])),
            readingArticleTranslation: JSON.parse(JSON.stringify(blankTranslationMap[partNumber])),
          }
        : {}),
    });
  }
  return blankQuestions;
}

/**
 * Generates blank VSTEP Writing Tasks template (Task 1 & Task 2) for manual creation
 */
export function createBlankWritingTasksTemplate(): WritingTask[] {
  return [
    {
      id: 'task-1',
      partNumber: 1,
      title: 'VSTEP Writing Task 1: Letter / Email Writing (20 phút · Trọng số 1/3)',
      instruction:
        'You should spend about 20 minutes on this task. Write a letter or email of at least 120 words responding to the situation below.',
      stimulusText: '',
      imageUrl: '',
      imageCaption: '',
      bulletPoints: ['', '', ''],
      minWords: 120,
      maxWords: 180,
      marks: 10,
      sampleAnswer: '',
    },
    {
      id: 'task-2',
      partNumber: 2,
      title: 'VSTEP Writing Task 2: Essay Writing (40 phút · Trọng số 2/3)',
      instruction:
        'You should spend about 40 minutes on this task. Write an essay of at least 250 words about the following topic:',
      stimulusText: '',
      imageUrl: '',
      imageCaption: '',
      bulletPoints: ['', '', ''],
      minWords: 250,
      maxWords: 350,
      marks: 10,
      sampleAnswer: '',
    },
  ];
}

/**
 * Generates blank VSTEP Speaking Tasks template (Part 1, Part 2, Part 3 with Mind-map) for manual creation
 */
export function createBlankSpeakingTasksTemplate(): SpeakingTask[] {
  return [
    {
      id: 'speaking-part-1',
      partNumber: 1,
      title: "PART 1: Social Interaction (3')",
      durationMinutes: 3,
      prepSeconds: 0,
      speakSeconds: 180,
      instruction:
        'In this part of the speaking test, the examiner will ask you 3–6 questions about TWO familiar topics. Answer naturally with full sentences and reasons.',
      topicClusters: [
        {
          topicTitle: "Let's talk about your free time activities.",
          questions: ['', '', ''],
        },
        {
          topicTitle: "Let's talk about your neighborhood.",
          questions: ['', '', ''],
        },
      ],
      sampleAnswer: '',
      vietnameseTranslation: '',
    },
    {
      id: 'speaking-part-2',
      partNumber: 2,
      title: "PART 2: Solution Discussion (4')",
      durationMinutes: 4,
      prepSeconds: 60,
      speakSeconds: 180,
      instruction:
        'You have 1 minute to prepare and up to 3 minutes to speak. Explain which option you think is the best choice and why you do not choose the other two options.',
      situation: '',
      options: ['', '', ''],
      sampleAnswer: '',
      vietnameseTranslation: '',
    },
    {
      id: 'speaking-part-3',
      partNumber: 3,
      title: "PART 3: Topic Development (5')",
      durationMinutes: 5,
      prepSeconds: 60,
      speakSeconds: 240,
      instruction:
        'You have 1 minute to prepare your talk based on the mind-map below, then speak for 2–3 minutes and answer the follow-up discussion questions.',
      topicStatement: '',
      mindMap: {
        centralIdea: '',
        nodes: ['', '', '', '[Your own ideas]'],
      },
      followUpQuestions: ['', '', ''],
      sampleAnswer: '',
      vietnameseTranslation: '',
    },
  ];
}

/**
 * Smart normalizer for any VSTEP JSON produced by external AI (ChatGPT, Claude, Gemini) or internal parser.
 * Automatically resolves Reading question numbering whether numbered 1..40 or 36..75,
 * preserves underlined/highlighted words (<u><b>...</b></u>, <mark>...</mark>),
 * normalizes 4 options A-D, propagates shared Reading passages across all 10 questions of each Passage,
 * and normalizes both Writing (2 Tasks) and Speaking (3 Parts with Mind-map).
 */
export function normalizeImportedExamData(rawParsed: Record<string, any>): {
  title: string;
  subtitle: string;
  durationMinutes: number;
  audioUrl?: string;
  audioFileName?: string;
  audioMode?: 'single' | 'per_part';
  partAudioUrls?: PartAudioMap;
  questions: Question[];
  writingTasks: WritingTask[];
  speakingTasks: SpeakingTask[];
  vocabulary?: any[];
  missing: string[];
} {
  const skeleton = createBlankQuestionsTemplate();
  const rawQuestions: any[] = Array.isArray(rawParsed.questions) ? rawParsed.questions : [];
  const missingMcqIds: number[] = [];
  const missing: string[] = [];

  // Optional top-level passages map if AI placed passages in rawParsed.readingPassages or rawParsed.passages
  const topLevelPassages: any[] = Array.isArray(rawParsed.readingPassages)
    ? rawParsed.readingPassages
    : Array.isArray(rawParsed.passages)
    ? rawParsed.passages
    : [];

  const normalizeParagraphArray = (rawParas: any): string[] => {
    if (Array.isArray(rawParas)) {
      const cleaned = rawParas
        .map((p: any) => (typeof p === 'string' ? p : String(p?.text || p?.content || '')))
        .filter((s: string) => s.trim().length > 0);
      return cleaned.length > 0 ? cleaned : [''];
    }
    if (typeof rawParas === 'string' && rawParas.trim().length > 0) {
      return rawParas.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
    }
    return [''];
  };

  // Match each skeleton question (1..75) with the corresponding item in rawQuestions
  const mergedQuestions: Question[] = skeleton.map((skelQ, idx) => {
    const isReading = skelQ.section === 'READING';
    // Reading question number in VSTEP paper (1..40)
    const vstepReadingNum = isReading ? skelQ.id - 35 : skelQ.id;
    // Passage-relative question number (1..10 for Reading, or part-relative for Listening)
    const partRelNum = isReading
      ? ((skelQ.id - 36) % 10) + 1
      : skelQ.partNumber === 1
      ? skelQ.id
      : skelQ.partNumber === 2
      ? skelQ.id - 8
      : skelQ.id - 20;

    // 1. Match by global ID (1..75) ensuring section does not conflict when ID <= 40
    let found = rawQuestions.find((rq) => {
      if (Number(rq?.id) !== skelQ.id) return false;
      const rqSec = String(rq?.section || '').toUpperCase();
      if (rqSec && rqSec !== skelQ.section) return false;
      return true;
    });

    // 2. If Reading (IDs 36..75), match AI JSONs that numbered Reading questions 1..40 with section: 'READING'
    if (!found && isReading) {
      found = rawQuestions.find((rq) => {
        const rqSec = String(rq?.section || '').toUpperCase();
        if (rqSec !== 'READING') return false;
        const rqId = Number(rq?.id);
        const rqQNum = Number(rq?.questionNumber || rq?.relativeId);
        if (rqId === vstepReadingNum || rqQNum === vstepReadingNum) return true;
        if (
          Number(rq?.partNumber || rq?.passageNumber) === skelQ.partNumber &&
          (rqId === partRelNum || rqQNum === partRelNum)
        ) {
          return true;
        }
        return false;
      });
    }

    // 3. If Listening (IDs 1..35), match by section + partNumber + relative number
    if (!found && !isReading) {
      found = rawQuestions.find((rq) => {
        const rqSec = String(rq?.section || '').toUpperCase();
        if (rqSec !== 'LISTENING') return false;
        const rqId = Number(rq?.id);
        const rqQNum = Number(rq?.questionNumber || rq?.relativeId);
        if (rqId === skelQ.id || rqQNum === skelQ.id) return true;
        if (Number(rq?.partNumber) === skelQ.partNumber && (rqId === partRelNum || rqQNum === partRelNum)) {
          return true;
        }
        return false;
      });
    }

    // 4. Fallback: positional index if rawQuestions has exactly 75 items
    if (!found && rawQuestions.length === 75) {
      found = rawQuestions[idx];
    }

    if (!found) {
      missingMcqIds.push(skelQ.id);
      return skelQ;
    }

    const merged: Question = {
      ...skelQ,
      id: skelQ.id,
      partNumber: skelQ.partNumber,
      section: skelQ.section,
      type: 'mcq',
      instruction: found.instruction || skelQ.instruction,
      subInstruction: found.subInstruction || skelQ.subInstruction,
      prompt: found.prompt !== undefined ? String(found.prompt) : skelQ.prompt,
      correctAnswer:
        found.correctAnswer !== undefined && found.correctAnswer !== ''
          ? String(found.correctAnswer).trim().toUpperCase()
          : skelQ.correctAnswer,
      explanation: found.explanation || '',
      evidenceQuote: found.evidenceQuote || '',
      vietnameseTranslation: found.vietnameseTranslation || '',
      audioScript: found.audioScript || '',
      audioScriptTranslation: found.audioScriptTranslation || '',
      imageUrl: found.imageUrl || '',
      imageCaption: found.imageCaption || '',
    };

    // Normalize 4 MCQ options (A, B, C, D)
    if (Array.isArray(found.options) && found.options.length > 0) {
      merged.options = ['A', 'B', 'C', 'D'].map((letter, optIdx) => {
        const matchOpt =
          found.options.find((o: any) => String(o?.id || '').toUpperCase() === letter) ||
          found.options[optIdx];
        if (typeof matchOpt === 'string') {
          return { id: letter, text: matchOpt.replace(/^[A-D][.)\s:-]+/i, '').trim() };
        }
        return {
          id: letter,
          text: String(matchOpt?.text || ''),
        };
      });
    }

    // Normalize Reading Passage article & translation for all 4 Passages (partNumber 1..4)
    if (isReading) {
      const topPassage =
        topLevelPassages.find(
          (tp: any) => Number(tp?.partNumber || tp?.passageNumber || tp?.id) === skelQ.partNumber
        ) || topLevelPassages[skelQ.partNumber - 1];

      const rawArticle = found.readingArticle || topPassage?.readingArticle || topPassage;
      if (rawArticle && (rawArticle.paragraphs || rawArticle.content || rawArticle.text)) {
        merged.readingArticle = {
          title:
            rawArticle.title ||
            `PASSAGE ${skelQ.partNumber} – QUESTIONS ${(skelQ.partNumber - 1) * 10 + 1}–${
              skelQ.partNumber * 10
            }`,
          paragraphs: normalizeParagraphArray(
            rawArticle.paragraphs || rawArticle.content || rawArticle.text
          ),
          imageUrl: rawArticle.imageUrl || '',
          imageCaption: rawArticle.imageCaption || '',
        };
      }

      const rawTrans =
        found.readingArticleTranslation ||
        topPassage?.readingArticleTranslation ||
        rawArticle?.readingArticleTranslation ||
        rawArticle?.translation;
      if (rawTrans) {
        merged.readingArticleTranslation = {
          title:
            rawTrans.title ||
            `Bản dịch Bài đọc ${skelQ.partNumber} (Câu ${(skelQ.partNumber - 1) * 10 + 1}–${
              skelQ.partNumber * 10
            })`,
          paragraphs: normalizeParagraphArray(
            rawTrans.paragraphs || rawTrans.fullText || rawTrans.content || rawTrans.text || rawTrans
          ),
        };
      }
    }

    return merged;
  });

  // Propagate shared Reading Passage articles (R1..R4) and shared Listening conversation/talk scripts
  const hydratedQuestions = hydrateQuestionsFromStorage(mergedQuestions);

  // Propagate shared conversation/lecture audioScript within Listening Part 2 (groups of 4) and Part 3 (groups of 5) if AI only put script on first question of each group
  const l2Groups = [
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ];
  const l3Groups = [
    [21, 22, 23, 24, 25],
    [26, 27, 28, 29, 30],
    [31, 32, 33, 34, 35],
  ];
  [...l2Groups, ...l3Groups].forEach((groupIds) => {
    const groupQuestions = hydratedQuestions.filter((q) => groupIds.includes(q.id));
    const scriptDonor = groupQuestions.find((q) => q.audioScript && q.audioScript.trim().length > 0);
    if (scriptDonor) {
      groupQuestions.forEach((q) => {
        if (!q.audioScript) q.audioScript = scriptDonor.audioScript;
        if (!q.audioScriptTranslation && scriptDonor.audioScriptTranslation) {
          q.audioScriptTranslation = scriptDonor.audioScriptTranslation;
        }
      });
    }
  });

  // Format missing MCQ question IDs grouped clearly by section & contiguous ranges
  if (missingMcqIds.length > 0) {
    const pushContiguousRanges = (
      ids: number[],
      formatRange: (startId: number, endId: number) => string
    ) => {
      if (ids.length === 0) return;
      const sorted = [...ids].sort((a, b) => a - b);
      let start = sorted[0];
      let prev = sorted[0];
      for (let i = 1; i <= sorted.length; i++) {
        const cur = sorted[i];
        if (cur === prev + 1) {
          prev = cur;
        } else {
          missing.push(formatRange(start, prev));
          start = cur;
          prev = cur;
        }
      }
    };

    const missingListening = missingMcqIds.filter((id) => id >= 1 && id <= 35);
    const missingReading = missingMcqIds.filter((id) => id >= 36 && id <= 75);

    pushContiguousRanges(missingListening, (s, e) =>
      s === e ? `Thiếu câu Nghe ${s} (id ${s})` : `Thiếu câu Nghe ${s}–${e} (id ${s}–${e})`
    );
    pushContiguousRanges(missingReading, (s, e) => {
      const rStart = s - 35;
      const rEnd = e - 35;
      return s === e
        ? `Thiếu câu Đọc ${rStart} (id ${s})`
        : `Thiếu câu Đọc ${rStart}–${rEnd} (id ${s}–${e})`;
    });
  }

  // Normalize Writing Tasks
  const blankWriting = createBlankWritingTasksTemplate();
  const rawWriting = Array.isArray(rawParsed.writingTasks) ? rawParsed.writingTasks : [];
  const normalizedWritingTasks: WritingTask[] = [0, 1].map((idx) => {
    const partNum = (idx + 1) as 1 | 2;
    const foundW =
      rawWriting.find((w: any) => Number(w?.partNumber) === partNum) || rawWriting[idx];
    if (!foundW) {
      missing.push(`Thiếu Writing Task ${partNum}`);
      return SAMPLE_B1_WRITING_TASKS[idx] || blankWriting[idx];
    }
    return {
      ...blankWriting[idx],
      id: `task-${partNum}`,
      partNumber: partNum,
      title: foundW.title || blankWriting[idx].title,
      instruction: foundW.instruction || blankWriting[idx].instruction,
      stimulusText: foundW.stimulusText || foundW.prompt || foundW.context || '',
      imageUrl: foundW.imageUrl || '',
      imageCaption: foundW.imageCaption || '',
      bulletPoints:
        Array.isArray(foundW.bulletPoints) && foundW.bulletPoints.length > 0
          ? foundW.bulletPoints.map((b: any) => String(b))
          : blankWriting[idx].bulletPoints,
      minWords: Number(foundW.minWords) || blankWriting[idx].minWords,
      maxWords: Number(foundW.maxWords) || blankWriting[idx].maxWords,
      marks: 10,
      sampleAnswer: foundW.sampleAnswer || '',
    };
  });

  // Normalize Speaking Tasks (3 Parts: Part 1 Social Interaction, Part 2 Solution Discussion, Part 3 Topic Development + Mind-map)
  const blankSpeaking = createBlankSpeakingTasksTemplate();
  const rawSpeaking = Array.isArray(rawParsed.speakingTasks) ? rawParsed.speakingTasks : [];
  const normalizedSpeakingTasks: SpeakingTask[] = [0, 1, 2].map((idx) => {
    const partNum = (idx + 1) as 1 | 2 | 3;
    const foundS =
      rawSpeaking.find((s: any) => Number(s?.partNumber) === partNum) || rawSpeaking[idx];
    if (!foundS) {
      missing.push(`Thiếu Speaking Part ${partNum}`);
      return SAMPLE_VSTEP_SPEAKING_TASKS[idx] || blankSpeaking[idx];
    }

    const baseTask = blankSpeaking[idx];
    return {
      ...baseTask,
      id: `speaking-part-${partNum}`,
      partNumber: partNum,
      title: foundS.title || baseTask.title,
      durationMinutes: Number(foundS.durationMinutes) || baseTask.durationMinutes,
      prepSeconds: foundS.prepSeconds !== undefined ? Number(foundS.prepSeconds) : baseTask.prepSeconds,
      speakSeconds: Number(foundS.speakSeconds) || baseTask.speakSeconds,
      instruction: foundS.instruction || baseTask.instruction,
      topicClusters:
        Array.isArray(foundS.topicClusters) && foundS.topicClusters.length > 0
          ? foundS.topicClusters.map((tc: any) => ({
              topicTitle: String(tc?.topicTitle || tc?.title || tc?.topic || ''),
              questions: Array.isArray(tc?.questions)
                ? tc.questions.map((q: any) => String(q))
                : [''],
            }))
          : baseTask.topicClusters,
      situation: foundS.situation !== undefined ? String(foundS.situation) : baseTask.situation,
      options:
        Array.isArray(foundS.options) && foundS.options.length > 0
          ? foundS.options.map((o: any) => String(o))
          : baseTask.options,
      topicStatement:
        foundS.topicStatement !== undefined
          ? String(foundS.topicStatement)
          : foundS.topic !== undefined
          ? String(foundS.topic)
          : baseTask.topicStatement,
      mindMap: foundS.mindMap
        ? {
            centralIdea: String(foundS.mindMap.centralIdea || foundS.mindMap.center || ''),
            nodes: Array.isArray(foundS.mindMap.nodes)
              ? foundS.mindMap.nodes.map((n: any) => String(n))
              : baseTask.mindMap?.nodes || [],
          }
        : baseTask.mindMap,
      followUpQuestions:
        Array.isArray(foundS.followUpQuestions) && foundS.followUpQuestions.length > 0
          ? foundS.followUpQuestions.map((fq: any) => String(fq))
          : baseTask.followUpQuestions,
      sampleAnswer: foundS.sampleAnswer || '',
      vietnameseTranslation: foundS.vietnameseTranslation || '',
    };
  });

  // Normalize Vocabulary if present
  let normalizedVocabulary: any[] = [];
  if (Array.isArray(rawParsed.vocabulary)) {
    normalizedVocabulary = rawParsed.vocabulary
      .map((v: any, i: number) => ({
        id: String(v.id || `vocab-test-${i + 1}`),
        word: String(v.word || '').trim(),
        phonetic: String(v.phonetic || ''),
        partOfSpeech: String(v.partOfSpeech || 'n.'),
        meaningVi: String(v.meaningVi || ''),
        exampleEn: String(v.exampleEn || ''),
        exampleVi: String(v.exampleVi || ''),
        topic: String(v.topic || 'Từ vựng VSTEP theo đề thi'),
        cefr: v.cefr || ('B2' as const),
      }))
      .filter((v: any) => v.word.length > 0);
  }

  return {
    title: String(rawParsed.title || 'VSTEP B1-B2-C1 Practice Test'),
    subtitle: String(
      rawParsed.subtitle ||
        'Đề luyện thi chuẩn cấu trúc 4 kỹ năng VSTEP B1-B2-C1 (Listening 35 câu · Reading 40 câu · Writing 2 bài · Speaking 3 phần)'
    ),
    durationMinutes: Number(rawParsed.durationMinutes) || 172,
    audioUrl: rawParsed.audioUrl || '',
    audioFileName: rawParsed.audioFileName || '',
    audioMode: rawParsed.audioMode || 'single',
    partAudioUrls: rawParsed.partAudioUrls || {},
    questions: hydratedQuestions,
    writingTasks: normalizedWritingTasks,
    speakingTasks: normalizedSpeakingTasks,
    vocabulary: normalizedVocabulary,
    missing,
  };
}

/**
 * Returns a comprehensive copy-paste Master Prompt that the user can paste into ChatGPT/Claude/Gemini
 * alongside the downloaded JSON Master Guide and their VSTEP PDF/images.
 */
export function getAiExtractionMasterPromptText(): string {
  return `ĐÓNG VAI CHUYÊN GIA KHẢO THÍ VSTEP (B1-B2-C1) CỦA BỘ GIÁO DỤC & ĐÀO TẠO:
Hãy đọc kỹ mục "_AI_MASTER_EXTRACTION_PROMPT_AND_RULES" trong file JSON mẫu đính kèm, sau đó trích xuất TOÀN BỘ đề thi VSTEP 4 Kỹ Năng (Listening, Reading, Writing, Speaking) từ file PDF / ảnh chụp đề thi tôi gửi thành 1 file JSON chuẩn mực duy nhất.

⚠️ CÁC YẾU TỐ ĐẶC THÙ CỦA KỲ THI VSTEP 4 KỸ NĂNG BẮT BUỘC PHẢI TUÂN THỦ 100%:
1. QUY ƯỚC ID 75 CÂU HỎI TRẮC NGHIỆM (LISTENING & READING):
   - LISTENING (35 câu, 4 lựa chọn A, B, C, D):
     • Part 1 (8 thông báo ngắn): "section": "LISTENING", "partNumber": 1, "id": từ 1 đến 8.
     • Part 2 (3 đoạn hội thoại × 4 câu): "section": "LISTENING", "partNumber": 2, "id": từ 9 đến 20 (Hội thoại 1: 9-12, Hội thoại 2: 13-16, Hội thoại 3: 17-20).
     • Part 3 (3 bài nói/bài giảng × 5 câu): "section": "LISTENING", "partNumber": 3, "id": từ 21 đến 35 (Bài giảng 1: 21-25, Bài giảng 2: 26-30, Bài giảng 3: 31-35).
   - READING (40 câu, 4 bài đọc Passages 1-4, mỗi bài 10 câu A, B, C, D):
     • Passage 1 (Câu 1–10 trên đề giấy): "section": "READING", "partNumber": 1, "id": từ 36 đến 45.
     • Passage 2 (Câu 11–20 trên đề giấy): "section": "READING", "partNumber": 2, "id": từ 46 đến 55.
     • Passage 3 (Câu 21–30 trên đề giấy): "section": "READING", "partNumber": 3, "id": từ 56 đến 65.
     • Passage 4 (Câu 31–40 trên đề giấy): "section": "READING", "partNumber": 4, "id": từ 66 đến 75.

2. BẢO TOÀN 100% CHỮ GẠCH CHÂN, IN ĐẬM, HIGHLIGHT & Ô VUÔNG CHÈN CÂU TRONG BÀI ĐỌC VSTEP:
   - Trong mảng "readingArticle.paragraphs" VÀ trong "prompt" của câu hỏi, BẮT BUỘC bọc chính xác các từ/cụm từ được gạch chân hoặc in đậm trên đề gốc bằng thẻ HTML: <u><b>từ_vựng</b></u> hoặc <mark>cụm_từ_highlight</mark>.
   - Nếu bài đọc có các ô vuông chèn câu (Insertion question), giữ nguyên ký hiệu [A], [B], [C], [D] trong đoạn văn.

3. ĐẦY ĐỦ ĐÁP ÁN, SCRIPT, BẢN DỊCH SONG NGỮ, GIẢI THÍCH & BẰNG CHỨNG NGUYÊN VĂN (EVIDENCE QUOTE):
   - "correctAnswer": Đáp án đúng ("A", "B", "C", hoặc "D").
   - "evidenceQuote": BẮT BUỘC trích dẫn NGUYÊN VĂN 100% câu văn chứa đáp án trong Audio Script hoặc Reading Passage.
   - "explanation", "vietnameseTranslation", "audioScript", "audioScriptTranslation", "readingArticle", "readingArticleTranslation".

4. WRITING (2 BÀI VIẾT VSTEP — 60 PHÚT):
   - Task 1 (partNumber: 1, tối thiểu 120 từ, trọng số 1/3): Viết thư/email ("stimulusText" chứa nội dung bức thư gốc trong khung nét đứt).
   - Task 2 (partNumber: 2, tối thiểu 250 từ, trọng số 2/3): Viết bài luận Essay ("stimulusText" chứa chủ đề nghị luận trong khung nét đứt) kèm "sampleAnswer".

5. SPEAKING (3 PHẦN THI NÓI VSTEP — 12 PHÚT) TRONG MẢNG "speakingTasks":
   - Part 1 (partNumber: 1, Social Interaction 3'): Mảng "topicClusters" gồm 2 chủ đề ("Let's talk about..."), mỗi chủ đề 3 câu hỏi nhỏ.
   - Part 2 (partNumber: 2, Solution Discussion 4'): Trường "situation" (tình huống thảo luận) và mảng "options" (3 phương án lựa chọn).
   - Part 3 (partNumber: 3, Topic Development 5'): Trường "topicStatement" (câu chủ đề), object "mindMap": { "centralIdea": "Ô trung tâm", "nodes": ["Nhánh trái", "Nhánh phải", "Nhánh dưới", "[Your own ideas]"] } giống hệt sơ đồ tư duy trên đề gốc, và mảng "followUpQuestions" (3 câu hỏi thảo luận mở rộng) kèm "sampleAnswer".`;
}

/**
 * Generates the comprehensive VSTEP B1-B2-C1 AI Master Instruction + 4-Skill (75 Qs + 2 Writing + 3 Speaking) JSON Template.
 */
export async function getSampleTestJsonTemplate(): Promise<string> {
  const sampleQuestions = await loadTest1Questions();
  const masterGuideAndTemplate = {
    _AI_MASTER_EXTRACTION_PROMPT_AND_RULES: {
      DIRECTIVE_FOR_ANY_AI_MODEL:
        'QUAN TRỌNG — ĐỌC ĐẦU TIÊN: Khi người dùng tải file JSON này lên kèm theo file PDF/Word/ảnh chụp của đề thi VSTEP B1-B2-C1 4 kỹ năng (Listening, Reading, Writing, Speaking), BẠN PHẢI ĐÓNG VAI CHUYÊN GIA KHẢO THÍ VSTEP CỦA BỘ GD&ĐT VÀ TRÍCH XUẤT TOÀN BỘ ĐỀ THI THÀNH 1 FILE JSON HOÀN CHỈNH KHỚP 100% VỚI CẤU TRÚC CỦA FILE NÀY.',
      STEP_BY_STEP_VSTEP_EXTRACTION_RULES: {
        RULE_1_75_QUESTION_ID_MAPPING:
          'Hệ thống sử dụng ID liên tục từ 1 đến 75: [Listening Part 1 (8 thông báo ngắn): id 1..8, partNumber: 1] | [Listening Part 2 (3 hội thoại × 4 câu): id 9..20, partNumber: 2] | [Listening Part 3 (3 bài giảng × 5 câu): id 21..35, partNumber: 3] | [Reading Passage 1 (Câu 1-10): id 36..45, partNumber: 1] | [Reading Passage 2 (Câu 11-20): id 46..55, partNumber: 2] | [Reading Passage 3 (Câu 21-30): id 56..65, partNumber: 3] | [Reading Passage 4 (Câu 31-40): id 66..75, partNumber: 4]. Mọi câu hỏi đều có 4 phương án options: A, B, C, D.',
        RULE_2_UNDERLINED_AND_HIGHLIGHTED_WORDS_IN_READING:
          'Đề thi VSTEP Reading có đặc trưng là gạch chân/in đậm các từ vựng và đại từ được hỏi trong bài đọc. Khi trích xuất mảng "readingArticle.paragraphs" và "prompt", BẮT BUỘC giữ nguyên định dạng gạch chân bằng thẻ <u><b>word</b></u>. Với câu hỏi chèn câu vào đoạn văn, giữ nguyên ký hiệu [A], [B], [C], [D].',
        RULE_3_VERBATIM_EVIDENCE_QUOTE_AND_EXPLANATION:
          'Mọi câu hỏi từ 1 đến 75 BẮT BUỘC phải có: 1) "evidenceQuote": câu trích dẫn NGUYÊN VĂN 100% từ bài đọc hoặc script chứng minh đáp án đúng. 2) "explanation": giải thích rõ ràng bằng tiếng Việt. 3) "vietnameseTranslation": bản dịch tiếng Việt của câu hỏi và 4 đáp án A, B, C, D.',
        RULE_4_LISTENING_SCRIPTS_AND_READING_PASSAGES:
          '1) Với Listening (id: 1..35): Điền đầy đủ "audioScript" và "audioScriptTranslation". 2) Với Reading (id: 36..75): Đặt object "readingArticle" và "readingArticleTranslation" vào câu đầu tiên của mỗi Passage (id: 36, 46, 56, 66).',
        RULE_5_WRITING_SPEAKING_AND_VOCABULARY:
          '1) Trích xuất đủ 2 bài viết VSTEP vào mảng "writingTasks": Task 1 (Thư/Email >= 120 từ) và Task 2 (Bài luận Essay >= 250 từ). 2) Trích xuất đủ 3 phần Nói VSTEP vào mảng "speakingTasks": Part 1 (Social Interaction 2 chủ đề), Part 2 (Solution Discussion tình huống + 3 lựa chọn), Part 3 (Topic Development kèm sơ đồ tư duy "mindMap": { "centralIdea": "...", "nodes": ["...", "...", "..."] } và 3 câu hỏi "followUpQuestions"). 3) Trích xuất 15-25 từ vựng B1-B2-C1 quan trọng vào mảng "vocabulary".',
      },
    },
    id: `vstep-custom-${Date.now()}`,
    title: 'VSTEP B1-B2-C1 Official 4-Skill Practice Test (Extracted by AI)',
    subtitle: 'Chuẩn cấu trúc 4 kỹ năng Bộ GD&ĐT (Listening 35 câu · Reading 40 câu · Writing 2 bài · Speaking 3 phần)',
    totalQuestions: 75,
    durationMinutes: 172,
    isAvailable: true,
    isCustom: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    creatorId: 'admin',
    creatorEmail: 'admin@vsteptutor.vn',
    audioMode: 'single',
    audioUrl: '',
    audioFileName: 'vstep_full_listening_audio.mp3',
    writingTasks: SAMPLE_B1_WRITING_TASKS,
    speakingTasks: SAMPLE_VSTEP_SPEAKING_TASKS,
    questions: compactQuestionsForStorage(sampleQuestions),
  };

  return JSON.stringify(masterGuideAndTemplate, null, 2);
}

/**
 * Saves a student's practice answer immediately upon selection to Firestore and localStorage.
 * Anti-cheat protection: locks first answer, records timestamp, and syncs silently without any UI interruption.
 */
export async function savePracticeAnswerImmediately(
  userId: string,
  testId: string,
  qId: number,
  answer: string,
  isCorrect: boolean
): Promise<void> {
  if (!testId || !qId || !answer) return;
  const safeUid = userId || 'guest';
  const now = Date.now();

  const auditEntry: PracticeAuditEntry = {
    qId,
    selectedAnswer: answer,
    isCorrect,
    practicedAt: now,
  };

  // 1. Instant local persistence for anti-cheat audit cache
  try {
    const localAuditKey = `langcert_practice_audit_${safeUid}_${testId}`;
    const rawAudit = localStorage.getItem(localAuditKey);
    const existingAudit: PracticeAuditEntry[] = rawAudit ? JSON.parse(rawAudit) : [];
    const updatedAudit = existingAudit.filter((item) => item.qId !== qId);
    updatedAudit.push(auditEntry);
    localStorage.setItem(localAuditKey, JSON.stringify(updatedAudit));

    // Also update UID-scoped inProgressMap in localStorage immediately (never write to shared key)
    const inProgressKey = `langcert_in_progress_map_${safeUid}`;
    const rawInProg = localStorage.getItem(inProgressKey);
    const inProgMap = rawInProg ? JSON.parse(rawInProg) : {};
    const existingDraft = inProgMap[testId];
    const currentInProg =
      existingDraft && (!existingDraft.userId || existingDraft.userId === safeUid)
        ? existingDraft
        : {
            userId: safeUid,
            testId,
            mode: 'practice',
            answers: {},
            practiceAuditLogs: [],
            practiceLockedAnswers: {},
            elapsedSeconds: 0,
            totalPausedSeconds: 0,
            savedAt: now,
          };
    currentInProg.userId = safeUid;
    currentInProg.answers = { ...currentInProg.answers, [qId]: answer };
    currentInProg.practiceLockedAnswers = {
      ...(currentInProg.practiceLockedAnswers || {}),
      [qId]: true,
    };
    currentInProg.practiceAuditLogs = updatedAudit;
    currentInProg.lastUpdatedAt = now;
    inProgMap[testId] = currentInProg;
    localStorage.setItem(inProgressKey, JSON.stringify(inProgMap));
  } catch {
    // Ignore localStorage errors
  }

  // 2. Silent Cloud Firestore Persistence
  if (!canWriteToFirestore() || !safeUid || safeUid === 'guest') return;

  try {
    // A. Write to dedicated practiceAudit document for teacher cross-reference
    const auditDocRef = doc(db, 'users', safeUid, 'practiceAudit', testId);
    const auditSnap = await getDoc(auditDocRef);
    const prevAuditData = auditSnap.exists() ? auditSnap.data() : {};
    const prevAnswers = prevAuditData?.answers || {};
    const prevIsCorrect = prevAuditData?.isCorrect || {};
    const prevTimestamps = prevAuditData?.timestamps || {};

    await safeSetDoc(
      auditDocRef,
      sanitizeForFirestore({
        testId,
        updatedAt: now,
        answers: {
          ...prevAnswers,
          [qId]: answer,
        },
        isCorrect: {
          ...prevIsCorrect,
          [qId]: isCorrect,
        },
        timestamps: {
          ...prevTimestamps,
          [qId]: now,
        },
      }),
      { merge: true }
    );

    // B. Merge into user's inProgress attempt silently
    const inProgDocRef = doc(db, 'users', safeUid, 'inProgress', testId);
    const inProgSnap = await getDoc(inProgDocRef);
    const prevInProgData = inProgSnap.exists() ? inProgSnap.data() : {};
    const prevInProgAnswers = prevInProgData?.answers || {};
    const prevLocked = prevInProgData?.practiceLockedAnswers || {};

    await safeSetDoc(
      inProgDocRef,
      sanitizeForFirestore({
        testId,
        mode: 'practice',
        answers: {
          ...prevInProgAnswers,
          [qId]: answer,
        },
        practiceLockedAnswers: {
          ...prevLocked,
          [qId]: true,
        },
        lastUpdatedAt: now,
        savedAt: now,
      }),
      { merge: true }
    );
  } catch (err) {
    // Completely silent to avoid interrupting student
    console.warn('Silent practice answer sync notice:', err);
  }
}

/**
 * Fetches practice audit log for a given user and test
 */
export async function fetchPracticeAuditLogs(
  userId: string,
  testId: string
): Promise<PracticeAuditEntry[]> {
  const safeUid = userId || 'guest';
  let localEntries: PracticeAuditEntry[] = [];
  try {
    const raw = localStorage.getItem(`langcert_practice_audit_${safeUid}_${testId}`);
    if (raw) {
      localEntries = JSON.parse(raw);
    }
  } catch {
    // Ignore
  }

  if (!canWriteToFirestore() || !safeUid || safeUid === 'guest') {
    return localEntries;
  }

  try {
    const docRef = doc(db, 'users', safeUid, 'practiceAudit', testId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      const remoteEntries: PracticeAuditEntry[] = [];
      const answers = data?.answers || {};
      const isCorrectMap = data?.isCorrect || {};
      const timestamps = data?.timestamps || {};

      Object.keys(answers).forEach((qIdStr) => {
        const qId = Number(qIdStr);
        if (!isNaN(qId)) {
          remoteEntries.push({
            qId,
            selectedAnswer: answers[qIdStr],
            isCorrect: Boolean(isCorrectMap[qIdStr]),
            practicedAt: Number(timestamps[qIdStr]) || Date.now(),
          });
        }
      });

      if (remoteEntries.length > 0) {
        return remoteEntries;
      }
    }
  } catch (err) {
    console.warn('Notice fetching practice audit logs from Firestore:', err);
  }

  return localEntries;
}

/**
 * Saves teacher review commentary and optional Writing/Speaking score overrides
 * directly to a student's attempt document and top-level recentAttempts in Cloud Firestore.
 */
export async function saveTeacherAttemptFeedback(
  targetUid: string,
  attemptId: string,
  feedback: {
    writingScoreOverride?: number;
    speakingScoreOverride?: number;
    commentVi: string;
    teacherName: string;
    teacherEmail?: string;
    updatedAt: number;
  }
): Promise<{
  updatedWritingScore?: number;
  updatedWritingScore10?: number;
  updatedSpeakingScore?: number;
  updatedVstepBandScore?: number;
}> {
  if (!targetUid || !attemptId) return {};

  const patch: Record<string, any> = {
    teacherFeedback: feedback,
  };
  if (typeof feedback.writingScoreOverride === 'number' && !isNaN(feedback.writingScoreOverride)) {
    const w10 = Math.max(0, Math.min(10, Math.round(feedback.writingScoreOverride * 2) / 2));
    patch.writingScore10 = w10;
    patch.writingScore = Number(((w10 / 10) * 24).toFixed(1));
  }
  if (typeof feedback.speakingScoreOverride === 'number' && !isNaN(feedback.speakingScoreOverride)) {
    patch.speakingScore = Math.max(0, Math.min(10, Math.round(feedback.speakingScoreOverride * 2) / 2));
  }

  // Update local storage if testing on the same device
  try {
    const key = `langcert_attempts_${targetUid}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const list: UserExamAttempt[] = JSON.parse(raw);
      if (Array.isArray(list)) {
        const updatedList = list.map((att) => {
          if (att.attemptId !== attemptId) return att;
          return {
            ...att,
            ...patch,
          };
        });
        safeWriteLocalStorageWithQuotaGuard(key, JSON.stringify(updatedList));
      }
    }
  } catch {
    // Ignore local storage errors
  }

  if (!canWriteToFirestore() || targetUid.startsWith('demo_')) {
    return {
      updatedWritingScore: patch.writingScore,
      updatedWritingScore10: patch.writingScore10,
      updatedSpeakingScore: patch.speakingScore,
    };
  }

  try {
    const attRef = doc(db, 'users', targetUid, 'attempts', attemptId);
    const attSnap = await getDoc(attRef);
    const existingData = attSnap.exists() ? (attSnap.data() as UserExamAttempt) : null;
    const isPracticeAttempt = existingData?.mode === 'practice';
    let recalculatedBand: number | undefined;

    if (existingData && !isPracticeAttempt) {
      const lBand = Math.round(((Number(existingData.listeningScore || 0) / 35) * 10) * 2) / 2;
      const rBand = Math.round(((Number(existingData.readingScore || 0) / 40) * 10) * 2) / 2;
      const wBand =
        patch.writingScore10 !== undefined
          ? patch.writingScore10
          : resolveAttemptWritingScore10(existingData);
      const sBand =
        patch.speakingScore !== undefined
          ? patch.speakingScore
          : typeof existingData.speakingScore === 'number'
          ? existingData.speakingScore
          : undefined;

      const activeSkillBands = [lBand, rBand];
      if (typeof wBand === 'number') activeSkillBands.push(wBand);
      if (typeof sBand === 'number') activeSkillBands.push(sBand);
      if (
        activeSkillBands.length > 0 &&
        (patch.writingScore10 !== undefined || patch.speakingScore !== undefined)
      ) {
        const avg = activeSkillBands.reduce((acc, v) => acc + v, 0) / activeSkillBands.length;
        recalculatedBand = Math.round(avg * 2) / 2;
        patch.vstepBandScore = recalculatedBand;
      }
    }

    await safeSetDoc(attRef, sanitizeForFirestore(patch), { merge: true });

    const userRef = doc(db, 'users', targetUid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const userData = userSnap.data();
      const prevRecent: UserExamAttempt[] = Array.isArray(userData?.recentAttempts)
        ? userData.recentAttempts
        : [];
      const updatedRecent = prevRecent.map((att) => {
        const slim = buildLightweightAttemptSummary(att);
        if (slim.attemptId !== attemptId) return slim;
        return {
          ...slim,
          ...(patch.writingScore !== undefined ? { writingScore: patch.writingScore } : {}),
          ...(patch.writingScore10 !== undefined ? { writingScore10: patch.writingScore10 } : {}),
          ...(patch.speakingScore !== undefined ? { speakingScore: patch.speakingScore } : {}),
          ...(!isPracticeAttempt && patch.vstepBandScore !== undefined
            ? { vstepBandScore: patch.vstepBandScore }
            : {}),
        };
      });

      const mergedAttempt: UserExamAttempt | null = existingData
        ? { ...existingData, ...patch }
        : null;

      if (
        !isPracticeAttempt &&
        mergedAttempt &&
        (isEligibleFullMockExamAttempt(mergedAttempt) ||
          (existingData && isEligibleFullMockExamAttempt(existingData)))
      ) {
        await recomputeAndSyncUserMockSummaryAndLeaderboard(
          targetUid,
          userData,
          mergedAttempt,
          updatedRecent
        );
      } else {
        const userPatch: Record<string, any> = {
          recentAttempts: updatedRecent.slice(0, 15),
          lastActiveAt: Date.now(),
        };
        await safeSetDocDetailed(userRef, sanitizeForFirestore(userPatch), { merge: true }, 15000, true);
      }
    }

    return {
      updatedWritingScore: patch.writingScore,
      updatedWritingScore10: patch.writingScore10,
      updatedSpeakingScore: patch.speakingScore,
      updatedVstepBandScore: recalculatedBand,
    };
  } catch (err) {
    console.error(`[Firestore Teacher Feedback Error] users/${targetUid}/attempts/${attemptId}:`, err);
    return {
      updatedWritingScore: patch.writingScore,
      updatedWritingScore10: patch.writingScore10,
      updatedSpeakingScore: patch.speakingScore,
    };
  }
}


