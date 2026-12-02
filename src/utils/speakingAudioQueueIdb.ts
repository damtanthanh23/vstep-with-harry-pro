/**
 * UID-scoped IndexedDB persistence for Speaking audio recordings whose Firebase Storage upload failed.
 * Strictly avoids localStorage (which has a ~5 MB quota and would fail on 3-5 min audio blobs)
 * and strictly isolates records by Firebase `uid` for shared-device privacy.
 */

export type SpeakingPartNumber = 1 | 2 | 3;

export interface PendingSpeakingAudioRecord {
  id: string; // `${uid}::${attemptId}::part${partNumber}`
  uid: string;
  attemptId: string;
  testId: string;
  partNumber: SpeakingPartNumber;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
  lastError?: string;
}

const DB_NAME = 'vstep_speaking_audio_queue_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pending_speaking_audios';

function buildRecordId(uid: string, attemptId: string, partNumber: SpeakingPartNumber): string {
  return `${uid}::${attemptId}::part${partNumber}`;
}

function isValidAuthenticatedUid(uid: string | null | undefined): uid is string {
  return typeof uid === 'string' && uid.trim().length > 0 && uid !== 'guest';
}

export function getAudioExtensionFromMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

/**
 * Converts a `data:audio/...;base64,...` data URL into a binary `Blob` without network calls.
 */
export function dataUrlToAudioBlob(
  dataUrl: string
): { blob: Blob; mimeType: string; extension: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:audio')) return null;

  const commaIdx = trimmed.indexOf(',');
  if (commaIdx <= 0) return null;

  const header = trimmed.slice(5, commaIdx); // strip leading "data:"
  const base64Data = trimmed.slice(commaIdx + 1);
  if (!base64Data) return null;

  const isBase64 = header.includes(';base64');
  const rawMime = header.split(';')[0]?.trim() || 'audio/webm';
  const cleanMime = rawMime.startsWith('audio/') ? rawMime : 'audio/webm';

  try {
    if (!isBase64) {
      const decoded = decodeURIComponent(base64Data);
      const blob = new Blob([decoded], { type: cleanMime });
      return {
        blob,
        mimeType: cleanMime,
        extension: getAudioExtensionFromMime(cleanMime),
      };
    }

    const binaryStr = atob(base64Data);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: cleanMime });
    return {
      blob,
      mimeType: cleanMime,
      extension: getAudioExtensionFromMime(cleanMime),
    };
  } catch (err) {
    console.warn('[SpeakingAudioIDB] Failed to decode audio data URL:', err);
    return null;
  }
}

function openSpeakingAudioDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_uid', 'uid', { unique: false });
          store.createIndex('by_uid_attempt', ['uid', 'attemptId'], { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        console.warn('[SpeakingAudioIDB] Failed to open IndexedDB:', req.error);
        resolve(null);
      };
    } catch (err) {
      console.warn('[SpeakingAudioIDB] IndexedDB unavailable:', err);
      resolve(null);
    }
  });
}

export async function savePendingSpeakingAudio(params: {
  uid: string;
  attemptId: string;
  testId: string;
  partNumber: SpeakingPartNumber;
  blob: Blob;
  mimeType: string;
  lastError?: string;
}): Promise<boolean> {
  if (!isValidAuthenticatedUid(params.uid) || !params.attemptId) return false;
  const db = await openSpeakingAudioDb();
  if (!db) return false;

  const record: PendingSpeakingAudioRecord = {
    id: buildRecordId(params.uid, params.attemptId, params.partNumber),
    uid: params.uid,
    attemptId: params.attemptId,
    testId: params.testId || '',
    partNumber: params.partNumber,
    blob: params.blob,
    mimeType: params.mimeType || params.blob.type || 'audio/webm',
    sizeBytes: params.blob.size,
    createdAt: Date.now(),
    lastError: params.lastError,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        console.warn('[SpeakingAudioIDB] Failed to save pending recording:', tx.error);
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch (err) {
      console.warn('[SpeakingAudioIDB] Save exception:', err);
      db.close();
      resolve(false);
    }
  });
}

export async function getPendingSpeakingAudiosForUser(
  uid: string
): Promise<PendingSpeakingAudioRecord[]> {
  if (!isValidAuthenticatedUid(uid)) return [];
  const db = await openSpeakingAudioDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('by_uid');
      const req = index.getAll(IDBKeyRange.only(uid));
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as PendingSpeakingAudioRecord[]) : [];
        // Defense-in-depth uid filter
        const scoped = items
          .filter((item) => item && item.uid === uid && item.blob instanceof Blob)
          .sort((a, b) => a.createdAt - b.createdAt || a.partNumber - b.partNumber);
        db.close();
        resolve(scoped);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function getPendingSpeakingAudiosForAttempt(
  uid: string,
  attemptId: string
): Promise<PendingSpeakingAudioRecord[]> {
  if (!isValidAuthenticatedUid(uid) || !attemptId) return [];
  const db = await openSpeakingAudioDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('by_uid_attempt');
      const req = index.getAll(IDBKeyRange.only([uid, attemptId]));
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as PendingSpeakingAudioRecord[]) : [];
        const scoped = items
          .filter(
            (item) =>
              item &&
              item.uid === uid &&
              item.attemptId === attemptId &&
              item.blob instanceof Blob
          )
          .sort((a, b) => a.partNumber - b.partNumber);
        db.close();
        resolve(scoped);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function deletePendingSpeakingAudio(
  uid: string,
  attemptId: string,
  partNumber: SpeakingPartNumber
): Promise<boolean> {
  if (!isValidAuthenticatedUid(uid) || !attemptId) return false;
  const db = await openSpeakingAudioDb();
  if (!db) return false;

  const id = buildRecordId(uid, attemptId, partNumber);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
