import React from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'vstep_last_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 60_000; // Max 1 automatic reload per minute

type EmergencySnapshotSaver = () => void;

let activeExamSnapshotSaver: EmergencySnapshotSaver | null = null;

/**
 * Registers a synchronous callback that persists the active exam room's
 * InProgressAttempt snapshot to localStorage before any crash or chunk reload.
 */
export function registerExamEmergencySnapshotSaver(
  saver: EmergencySnapshotSaver | null
): void {
  activeExamSnapshotSaver = saver;
}

/**
 * Safely invokes the registered exam snapshot saver (if currently in an exam).
 */
export function saveExamSnapshotEmergency(): void {
  try {
    activeExamSnapshotSaver?.();
  } catch {
    // Never throw inside an emergency recovery hook
  }
}

/**
 * Checks whether an automatic reload is permitted under the 1-reload-per-minute guard.
 */
export function canSafeChunkReload(): boolean {
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    if (!raw) return true;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return true;
    return Date.now() - lastTs >= CHUNK_RELOAD_COOLDOWN_MS;
  } catch {
    return true;
  }
}

/**
 * Saves active exam progress (if any) and reloads the page at most once per minute.
 * Returns true if a reload was triggered, or false if suppressed by the cooldown guard.
 */
export function triggerSafeChunkReload(): boolean {
  saveExamSnapshotEmergency();
  if (!canSafeChunkReload()) {
    return false;
  }
  try {
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore sessionStorage restrictions
  }
  window.location.reload();
  return true;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Drop-in replacement for React.lazy that retries a failed dynamic import once,
 * and if it still fails (e.g. stale hashed chunk after a Vercel deploy), saves
 * active exam progress and reloads the page (guarded to max 1 reload/minute).
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      await waitMs(350);
      try {
        return await importer();
      } catch (secondError) {
        const reloaded = triggerSafeChunkReload();
        if (reloaded) {
          // Keep Suspense fallback visible while browser reloads
          return new Promise<never>(() => {});
        }
        throw secondError ?? firstError;
      }
    }
  });
}
