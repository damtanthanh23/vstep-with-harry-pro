import type { Question } from '../types/exam';

let cachedQuestions: Question[] | null = null;
let inflightPromise: Promise<Question[]> | null = null;

/**
 * Dynamically imports data/test1Data.ts (144 KB) only when opening or reviewing test-1,
 * keeping the main application bundle lean for mobile students.
 */
export async function loadTest1Questions(): Promise<Question[]> {
  if (cachedQuestions) return cachedQuestions;
  if (!inflightPromise) {
    inflightPromise = import('./test1Data').then((mod) => {
      cachedQuestions = mod.TEST_1_QUESTIONS;
      return cachedQuestions;
    });
  }
  return inflightPromise;
}

/**
 * Synchronous accessor returning test-1 questions if already loaded into memory.
 */
export function getCachedTest1Questions(): Question[] | null {
  return cachedQuestions;
}
