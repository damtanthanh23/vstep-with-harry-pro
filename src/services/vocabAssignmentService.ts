import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { VocabSavedSession } from './vocabStorageService';

export type VocabAssignmentMode =
  | 'any'
  | 'quiz'
  | 'spell'
  | 'dictation'
  | 'match'
  | 'mixed'
  | 'flashcard'
  | 'flappy'
  | 'monkey';

export interface VocabAssignment {
  id: string;
  title: string;
  deckIds: string[];
  mode: VocabAssignmentMode;
  minAccuracy: number; // 0 - 100
  dueAt: number; // epoch ms
  assignedTo: 'all' | string[];
  createdBy: string;
  createdAt: number;
  active: boolean;
}

export interface VocabAssignmentProgress {
  uid: string;
  status: 'in_progress' | 'passed';
  bestAccuracy: number; // 0 - 100
  sessions: number;
  lastSessionAt: number;
  passedAt: number | null;
  displayName?: string;
}

export type AssignmentDisplayStatus = 'not_started' | 'in_progress' | 'passed' | 'overdue';

export interface StudentAssignmentItem {
  assignment: VocabAssignment;
  progress: VocabAssignmentProgress | null;
  displayStatus: AssignmentDisplayStatus;
}

export const VOCAB_ASSIGNMENTS_COLLECTION = 'vocab_assignments';
export const VOCAB_ASSIGNMENTS_UPDATED_EVENT = 'vstep_vocab_assignments_updated';

export const ASSIGNMENT_MODE_LABELS: Record<VocabAssignmentMode, string> = {
  any: 'Bất kỳ chế độ nào',
  quiz: 'Trắc nghiệm (Quiz)',
  spell: 'Gõ từ vựng (Spell)',
  dictation: 'Nghe & Gõ từ (Dictation)',
  match: 'Ghép cặp (Matching)',
  mixed: 'Hỗn hợp (Mixed)',
  flashcard: 'Thẻ từ (Flashcard)',
  flappy: 'Flappy Bird Từ Vựng',
  monkey: 'Giải cứu khỉ',
};

const VALID_MODES = new Set<VocabAssignmentMode>([
  'any',
  'quiz',
  'spell',
  'dictation',
  'match',
  'mixed',
  'flashcard',
  'flappy',
  'monkey',
]);

function normalizeAssignmentDoc(id: string, data: Record<string, unknown>): VocabAssignment {
  const rawMode = String(data.mode || 'any') as VocabAssignmentMode;
  const mode: VocabAssignmentMode = VALID_MODES.has(rawMode) ? rawMode : 'any';
  const rawDeckIds = Array.isArray(data.deckIds)
    ? data.deckIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const rawAssignedTo =
    data.assignedTo === 'all'
      ? 'all'
      : Array.isArray(data.assignedTo)
      ? data.assignedTo.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : 'all';

  return {
    id,
    title: typeof data.title === 'string' ? data.title : 'Bài từ vựng được giao',
    deckIds: rawDeckIds,
    mode,
    minAccuracy:
      typeof data.minAccuracy === 'number' && Number.isFinite(data.minAccuracy)
        ? Math.max(0, Math.min(100, Math.round(data.minAccuracy)))
        : 80,
    dueAt:
      typeof data.dueAt === 'number' && Number.isFinite(data.dueAt) ? data.dueAt : Date.now(),
    assignedTo: rawAssignedTo,
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
    createdAt:
      typeof data.createdAt === 'number' && Number.isFinite(data.createdAt)
        ? data.createdAt
        : Date.now(),
    active: typeof data.active === 'boolean' ? data.active : true,
  };
}

function normalizeProgressDoc(
  uid: string,
  data: Record<string, unknown>
): VocabAssignmentProgress {
  return {
    uid,
    status: data.status === 'passed' ? 'passed' : 'in_progress',
    bestAccuracy:
      typeof data.bestAccuracy === 'number' && Number.isFinite(data.bestAccuracy)
        ? Math.max(0, Math.min(100, Math.round(data.bestAccuracy)))
        : 0,
    sessions:
      typeof data.sessions === 'number' && Number.isFinite(data.sessions)
        ? Math.max(0, Math.round(data.sessions))
        : 0,
    lastSessionAt:
      typeof data.lastSessionAt === 'number' && Number.isFinite(data.lastSessionAt)
        ? data.lastSessionAt
        : 0,
    passedAt:
      typeof data.passedAt === 'number' && Number.isFinite(data.passedAt)
        ? data.passedAt
        : null,
    ...(typeof data.displayName === 'string' && data.displayName.trim()
      ? { displayName: data.displayName.trim().slice(0, 120) }
      : {}),
  };
}

export function isAssignmentAssignedToUser(
  assignment: VocabAssignment,
  uid: string
): boolean {
  if (!assignment.active) return false;
  if (assignment.assignedTo === 'all') return true;
  return Array.isArray(assignment.assignedTo) && assignment.assignedTo.includes(uid);
}

export function computeAssignmentDisplayStatus(
  assignment: VocabAssignment,
  progress: VocabAssignmentProgress | null,
  now = Date.now()
): AssignmentDisplayStatus {
  if (progress?.status === 'passed') return 'passed';
  if (now > assignment.dueAt) return 'overdue';
  if (progress && progress.sessions > 0) return 'in_progress';
  return 'not_started';
}

export function formatAssignmentCountdown(dueAt: number, now = Date.now()): string {
  const diffMs = dueAt - now;
  const absMs = Math.abs(diffMs);
  const totalMinutes = Math.max(1, Math.floor(absMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (diffMs <= 0) {
    if (days > 0) return `Quá hạn ${days} ngày${hours > 0 ? ` ${hours} giờ` : ''}`;
    if (hours > 0) return `Quá hạn ${hours} giờ${minutes > 0 ? ` ${minutes} phút` : ''}`;
    return `Quá hạn ${minutes} phút`;
  }

  if (days > 0) return `Còn ${days} ngày${hours > 0 ? ` ${hours} giờ` : ''}`;
  if (hours > 0) return `Còn ${hours} giờ${minutes > 0 ? ` ${minutes} phút` : ''}`;
  return `Còn ${minutes} phút`;
}

export function formatAssignmentDateTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Fetch active assignments targeting a specific student together with ONLY that student's own progress doc.
 */
export async function fetchActiveAssignmentsForStudent(
  uid: string
): Promise<StudentAssignmentItem[]> {
  if (!uid || uid === 'guest') return [];
  try {
    const q = query(
      collection(db, VOCAB_ASSIGNMENTS_COLLECTION),
      where('active', '==', true)
    );
    const snap = await getDocs(q);
    const matching: VocabAssignment[] = [];
    snap.forEach((docSnap) => {
      const item = normalizeAssignmentDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
      if (isAssignmentAssignedToUser(item, uid)) {
        matching.push(item);
      }
    });

    const now = Date.now();
    const withProgress = await Promise.all(
      matching.map(async (assignment): Promise<StudentAssignmentItem> => {
        try {
          const progRef = doc(
            db,
            VOCAB_ASSIGNMENTS_COLLECTION,
            assignment.id,
            'progress',
            uid
          );
          const progSnap = await getDoc(progRef);
          const progress = progSnap.exists()
            ? normalizeProgressDoc(uid, progSnap.data() as Record<string, unknown>)
            : null;
          return {
            assignment,
            progress,
            displayStatus: computeAssignmentDisplayStatus(assignment, progress, now),
          };
        } catch {
          return {
            assignment,
            progress: null,
            displayStatus: computeAssignmentDisplayStatus(assignment, null, now),
          };
        }
      })
    );

    // Sort: incomplete/overdue urgent deadlines first, passed last
    const statusWeight: Record<AssignmentDisplayStatus, number> = {
      overdue: 0,
      in_progress: 1,
      not_started: 2,
      passed: 3,
    };

    return withProgress.sort((a, b) => {
      const wDiff = statusWeight[a.displayStatus] - statusWeight[b.displayStatus];
      if (wDiff !== 0) return wDiff;
      return a.assignment.dueAt - b.assignment.dueAt;
    });
  } catch (err) {
    console.warn('[vocabAssignmentService] Failed to fetch student assignments:', err);
    return [];
  }
}

/**
 * Admin: list all vocab assignments (newest first).
 */
export async function fetchAllVocabAssignmentsAdmin(): Promise<VocabAssignment[]> {
  const snap = await getDocs(collection(db, VOCAB_ASSIGNMENTS_COLLECTION));
  const list: VocabAssignment[] = [];
  snap.forEach((docSnap) => {
    list.push(normalizeAssignmentDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
  });
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Admin: create a new vocab assignment document.
 */
export async function createVocabAssignment(input: {
  title: string;
  deckIds: string[];
  mode: VocabAssignmentMode;
  minAccuracy: number;
  dueAt: number;
  assignedTo: 'all' | string[];
  createdBy: string;
}): Promise<VocabAssignment> {
  const cleanTitle = input.title.trim().slice(0, 200);
  if (!cleanTitle) {
    throw new Error('Vui lòng nhập tiêu đề bài giao.');
  }
  const cleanDeckIds = Array.from(
    new Set(input.deckIds.map((d) => d.trim()).filter(Boolean))
  ).slice(0, 50);
  if (cleanDeckIds.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 bộ từ vựng.');
  }

  const cleanMode: VocabAssignmentMode = VALID_MODES.has(input.mode) ? input.mode : 'any';
  const cleanMinAccuracy = Math.max(0, Math.min(100, Math.round(Number(input.minAccuracy) || 0)));
  const cleanDueAt = Number(input.dueAt);
  if (!Number.isFinite(cleanDueAt) || cleanDueAt <= 0) {
    throw new Error('Hạn chót không hợp lệ.');
  }

  const cleanAssignedTo: 'all' | string[] =
    input.assignedTo === 'all'
      ? 'all'
      : Array.from(new Set(input.assignedTo.map((u) => u.trim()).filter(Boolean))).slice(0, 500);

  if (Array.isArray(cleanAssignedTo) && cleanAssignedTo.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 học viên hoặc chọn "Cả lớp".');
  }

  const now = Date.now();
  const id = `assign_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const payload = {
    title: cleanTitle,
    deckIds: cleanDeckIds,
    mode: cleanMode,
    minAccuracy: cleanMinAccuracy,
    dueAt: cleanDueAt,
    assignedTo: cleanAssignedTo,
    createdBy: (input.createdBy || auth.currentUser?.uid || 'admin').slice(0, 128),
    createdAt: now,
    active: true,
  };

  await setDoc(doc(db, VOCAB_ASSIGNMENTS_COLLECTION, id), payload);
  return { id, ...payload };
}

/**
 * Admin: toggle assignment active state.
 */
export async function setVocabAssignmentActive(
  assignmentId: string,
  active: boolean
): Promise<void> {
  await updateDoc(doc(db, VOCAB_ASSIGNMENTS_COLLECTION, assignmentId), { active });
}

/**
 * Admin: delete a vocab assignment.
 */
export async function deleteVocabAssignment(assignmentId: string): Promise<void> {
  await deleteDoc(doc(db, VOCAB_ASSIGNMENTS_COLLECTION, assignmentId));
}

/**
 * Admin: read progress subcollection ONLY for the currently opened assignment (never scans users).
 */
export async function fetchAssignmentProgressList(
  assignmentId: string
): Promise<VocabAssignmentProgress[]> {
  if (!assignmentId) return [];
  const snap = await getDocs(
    collection(db, VOCAB_ASSIGNMENTS_COLLECTION, assignmentId, 'progress')
  );
  const list: VocabAssignmentProgress[] = [];
  snap.forEach((docSnap) => {
    list.push(normalizeProgressDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
  });
  return list.sort((a, b) => b.lastSessionAt - a.lastSessionAt);
}

/**
 * Called automatically when commitVocabSession saves a session.
 * Updates the student's progress doc for every active assignment whose deckIds & mode match.
 * Passes when objectiveAccuracyPercent >= minAccuracy.
 */
export async function recordVocabSessionForAssignments(
  uid: string,
  savedSession: VocabSavedSession
): Promise<void> {
  if (!uid || uid === 'guest') return;
  // Only write if Firebase Auth matches uid so Firestore rule isOwner(uid) passes
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;

  const sessionDeckIds = new Set<string>();
  if (savedSession.scopeType === 'deck' && savedSession.scopeId) {
    sessionDeckIds.add(savedSession.scopeId);
  }
  if (Array.isArray(savedSession.attempts)) {
    savedSession.attempts.forEach((att) => {
      if (att.deckId) sessionDeckIds.add(att.deckId);
    });
  }
  if (sessionDeckIds.size === 0) return;

  try {
    const q = query(
      collection(db, VOCAB_ASSIGNMENTS_COLLECTION),
      where('active', '==', true)
    );
    const snap = await getDocs(q);
    const matchingAssignments: VocabAssignment[] = [];

    snap.forEach((docSnap) => {
      const assignment = normalizeAssignmentDoc(
        docSnap.id,
        docSnap.data() as Record<string, unknown>
      );
      if (!isAssignmentAssignedToUser(assignment, uid)) return;
      const deckMatched = assignment.deckIds.some((dId) => sessionDeckIds.has(dId));
      if (!deckMatched) return;
      const modeMatched = assignment.mode === 'any' || assignment.mode === savedSession.mode;
      if (!modeMatched) return;
      matchingAssignments.push(assignment);
    });

    if (matchingAssignments.length === 0) return;

    const now = savedSession.savedAt || Date.now();
    const objectiveAcc =
      typeof savedSession.objectiveAccuracyPercent === 'number' &&
      Number.isFinite(savedSession.objectiveAccuracyPercent)
        ? Math.max(0, Math.min(100, Math.round(savedSession.objectiveAccuracyPercent)))
        : null;
    const displayName = (
      auth.currentUser.displayName ||
      auth.currentUser.email ||
      ''
    )
      .trim()
      .slice(0, 120);

    await Promise.all(
      matchingAssignments.map(async (assignment) => {
        const progRef = doc(
          db,
          VOCAB_ASSIGNMENTS_COLLECTION,
          assignment.id,
          'progress',
          uid
        );
        const existingSnap = await getDoc(progRef);
        const existing = existingSnap.exists()
          ? normalizeProgressDoc(uid, existingSnap.data() as Record<string, unknown>)
          : null;

        const prevBest = existing?.bestAccuracy ?? 0;
        const nextBest = objectiveAcc !== null ? Math.max(prevBest, objectiveAcc) : prevBest;
        const nextSessions = (existing?.sessions ?? 0) + 1;

        const wasPassed = existing?.status === 'passed';
        const newlyPassed =
          !wasPassed && objectiveAcc !== null && objectiveAcc >= assignment.minAccuracy;
        const nextStatus: 'in_progress' | 'passed' =
          wasPassed || newlyPassed ? 'passed' : 'in_progress';
        const nextPassedAt: number | null = wasPassed
          ? existing?.passedAt ?? now
          : newlyPassed
          ? now
          : null;

        const payload: Record<string, unknown> = {
          status: nextStatus,
          bestAccuracy: nextBest,
          sessions: nextSessions,
          lastSessionAt: now,
          passedAt: nextPassedAt,
        };
        if (displayName) {
          payload.displayName = displayName;
        }

        await setDoc(progRef, payload);
      })
    );

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(VOCAB_ASSIGNMENTS_UPDATED_EVENT));
    }
  } catch (err) {
    console.warn('[vocabAssignmentService] Failed to update assignment progress:', err);
  }
}
