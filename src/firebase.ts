import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, User } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  enableNetwork,
  doc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  DocumentReference,
  SetOptions,
  Firestore,
  setLogLevel,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

export const APP_SITE_ID = 'vstep';
export const STORAGE_AUDIO_FOLDER = 'vstep/exam_audio';
export const AUDIO_KEY_PREFIX = 'vstep_';
export const FIREBASE_STORAGE_BUCKET = 'harrytoeicbackup.firebasestorage.app';
export const STORAGE_BUCKET_NAME = 'harrytoeicbackup.firebasestorage.app';
export const FIRESTORE_ERROR_EVENT = 'vstep-firestore-error';
export const FIRESTORE_MAX_SAFE_BYTES = 900_000;

// Keep warnings/errors visible for debugging while avoiding verbose SDK debug logs
try {
  setLogLevel('error');
} catch {
  // Ignore
}

export const app = initializeApp({
  ...firebaseConfig,
  storageBucket: firebaseConfig.storageBucket || FIREBASE_STORAGE_BUCKET,
});

// QUAN TRỌNG NHẤT: Trỏ đúng vào Database ID thật của hệ thống VSTEP
export const REAL_DATABASE_ID =
  firebaseConfig.firestoreDatabaseId ||
  'ai-studio-vsteptutor-6c9f7e6d-6d42-4864-9991-780c76d9f4dc';

// Enable persistentLocalCache + experimentalAutoDetectLongPolling so proxies/iframes
// automatically fall back from WebChannel streaming to HTTP long-polling instead of hanging offline.
function initPersistentFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      REAL_DATABASE_ID
    );
  } catch (err) {
    console.warn('[Firestore] Falling back to default Firestore instance:', err);
    return getFirestore(app, REAL_DATABASE_ID);
  }
}

export const db = initPersistentFirestore();
export const storage = getStorage(app, `gs://${FIREBASE_STORAGE_BUCKET}`);
export const storageAppspot = getStorage(app, 'gs://harrytoeicbackup.appspot.com');
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

try {
  enableNetwork(db).catch(() => {});
} catch {
  // Ignore
}

// Re-enable Firestore network transport immediately whenever browser regains connectivity
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    try {
      enableNetwork(db).catch(() => {});
    } catch {
      // Ignore
    }
  });
}

// Startup Firestore connection check (retries once to allow WebChannel -> long-polling auto-detection)
async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const isOfflineErr =
      error instanceof Error &&
      (error.message.includes('the client is offline') ||
        (error as { code?: string })?.code === 'unavailable');
    if (isOfflineErr) {
      try {
        await enableNetwork(db).catch(() => {});
        await new Promise((r) => setTimeout(r, 2500));
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryErr) {
        if (
          typeof navigator !== 'undefined' &&
          navigator.onLine !== false &&
          retryErr instanceof Error &&
          retryErr.message.includes('the client is offline')
        ) {
          console.warn(
            '[Firestore] Unable to reach Cloud Firestore backend right now (operating in offline cache mode).'
          );
        }
      }
    }
  }
}
if (typeof window !== 'undefined') {
  testConnection();
}

/**
 * Waits up to `timeoutMs` for Firebase Auth hydration (`onAuthStateChanged`) if `auth.currentUser` is null,
 * preventing authenticated learners from being mis-saved as 'guest' right after page load.
 */
export async function waitForAuthReady(timeoutMs: number = 5000): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;

  try {
    if (typeof auth.authStateReady === 'function') {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      if (auth.currentUser) return auth.currentUser;
    }
  } catch {
    // Fall through to onAuthStateChanged listener
  }

  return new Promise<User | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        unsub();
        resolve(auth.currentUser);
      }
    }, timeoutMs);

    const unsub = onAuthStateChanged(auth, (user) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        unsub();
        resolve(user);
      }
    });
  });
}

/**
 * Estimates serialized UTF-8 byte length of a Firestore document payload before writing.
 */
export function estimateJsonBytes(payload: unknown): number {
  try {
    const str = JSON.stringify(payload);
    if (typeof Blob !== 'undefined') {
      return new Blob([str]).size;
    }
    return str.length * 2;
  } catch {
    return 0;
  }
}

export interface FirestoreWriteResult {
  ok: boolean;
  path: string;
  errorCode?: string;
  errorMessage?: string;
}

export function emitFirestoreErrorEvent(detail: {
  path: string;
  code: string;
  message: string;
  userMessage?: string;
}): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(FIRESTORE_ERROR_EVENT, { detail }));
  } catch {
    // Ignore
  }
}

const QUOTA_TRIPPED_DATE_KEY = 'langcert_fs_quota_exhausted_utc_date_v2';

try {
  sessionStorage.removeItem('langcert_fs_quota_exhausted_utc_date');
  sessionStorage.removeItem(QUOTA_TRIPPED_DATE_KEY);
} catch {
  // Ignore
}

export function isQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const code = (error as { code?: string })?.code || '';
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('Quota exceeded')
  );
}

export function canWriteToFirestore(): boolean {
  return true;
}

export function markFirestoreQuotaExhausted(_error?: unknown): void {
  // Do not lock the entire session on transient write rate limits
}

/**
 * Detailed Firestore `setDoc` wrapper that logs exact path + error code,
 * dispatches a UI toast event on critical failures, and returns structured status instead of swallowing errors.
 */
export async function safeSetDocDetailed<T>(
  reference: DocumentReference<T>,
  data: T,
  options?: SetOptions,
  timeoutMs: number = 25000,
  suppressToast: boolean = false
): Promise<FirestoreWriteResult> {
  const path = reference.path || 'unknown';
  if (!canWriteToFirestore()) {
    return { ok: false, path, errorCode: 'write-disabled', errorMessage: 'Firestore writes disabled' };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      path,
      errorCode: 'offline',
      errorMessage: 'Thiết bị đang ngoại tuyến (offline). Dữ liệu đã lưu tạm trên máy.',
    };
  }

  const approxBytes = estimateJsonBytes(data);
  if (approxBytes > 1_000_000) {
    const errMsg = `Payload exceeds 1MB Firestore limit (${Math.round(approxBytes / 1024)} KB) at ${path}`;
    console.error('[Firestore Write Blocked - Payload Too Large]', { path, approxBytes });
    if (!suppressToast) {
      emitFirestoreErrorEvent({
        path,
        code: 'payload-too-large',
        message: errMsg,
        userMessage: 'Dữ liệu bài làm quá lớn (>1MB), hệ thống đã lưu tạm trên máy.',
      });
    }
    return { ok: false, path, errorCode: 'payload-too-large', errorMessage: errMsg };
  }

  try {
    const writePromise = options
      ? setDoc(reference, data, options)
      : setDoc(reference, data);

    const timeoutPromise = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), timeoutMs)
    );

    const result = await Promise.race([
      writePromise.then(() => 'ok' as const),
      timeoutPromise,
    ]);

    if (result === 'timeout') {
      const msg = `Firestore write timed out after ${timeoutMs}ms`;
      const payload = {
        path,
        code: 'deadline-exceeded',
        message: msg,
        uid: auth.currentUser?.uid || null,
      };
      if (suppressToast) {
        console.warn('[Firestore Background Write Delayed]', payload);
      } else {
        console.error('[Firestore Write Timeout]', payload);
        emitFirestoreErrorEvent({
          path,
          code: 'deadline-exceeded',
          message: msg,
          userMessage: 'Kết nối máy chủ chậm — dữ liệu đã lưu tạm trên máy và sẽ tự đồng bộ lại.',
        });
      }
      return { ok: false, path, errorCode: 'deadline-exceeded', errorMessage: msg };
    }

    return { ok: true, path };
  } catch (err: any) {
    const code = err?.code || 'unknown';
    const message = err instanceof Error ? err.message : String(err || 'Unknown Firestore error');
    if (suppressToast && (code === 'unavailable' || message.includes('offline'))) {
      console.warn('[Firestore Background Write Deferred]', { path, code, message });
    } else {
      console.error('[Firestore Write Failed]', {
        path,
        code,
        message,
        uid: auth.currentUser?.uid || null,
        email: auth.currentUser?.email || null,
      });
    }

    if (isQuotaError(err)) {
      markFirestoreQuotaExhausted(err);
    }

    if (!suppressToast) {
      const userMessage =
        code === 'permission-denied'
          ? 'Không có quyền ghi dữ liệu lên máy chủ (vui lòng đăng nhập lại).'
          : isQuotaError(err)
          ? 'Hệ thống cơ sở dữ liệu tạm hết hạn mức hôm nay. Bài làm đã được lưu an toàn trên máy.'
          : 'Chưa thể đồng bộ dữ liệu lên máy chủ. Hệ thống đã lưu tạm và sẽ tự gửi lại.';
      emitFirestoreErrorEvent({ path, code, message, userMessage });
    }

    return { ok: false, path, errorCode: code, errorMessage: message };
  }
}

/**
 * Boolean convenience wrapper around `safeSetDocDetailed` (preserves compatibility with existing callers).
 */
export async function safeSetDoc<T>(
  reference: DocumentReference<T>,
  data: T,
  options?: SetOptions,
  timeoutMs: number = 25000,
  suppressToast: boolean = false
): Promise<boolean> {
  const res = await safeSetDocDetailed(reference, data, options, timeoutMs, suppressToast);
  return res.ok;
}

/**
 * Quota-safe wrapper around Firestore `deleteDoc` with structured error logging
 */
export async function safeDeleteDoc(reference: DocumentReference<unknown>): Promise<boolean> {
  const path = reference.path || 'unknown';
  if (!canWriteToFirestore()) return false;
  try {
    const timeoutPromise = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), 15000)
    );
    const result = await Promise.race([
      deleteDoc(reference).then(() => 'ok' as const),
      timeoutPromise,
    ]);
    if (result === 'timeout') {
      console.error('[Firestore Delete Timeout]', { path, code: 'deadline-exceeded' });
      return false;
    }
    return true;
  } catch (err: any) {
    const code = err?.code || 'unknown';
    const message = err instanceof Error ? err.message : String(err || 'Delete failed');
    console.error('[Firestore Delete Failed]', { path, code, message });
    if (isQuotaError(err)) {
      markFirestoreQuotaExhausted(err);
    }
    return false;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
) {
  if (isQuotaError(error)) {
    markFirestoreQuotaExhausted(error);
  }

  const code = (error as { code?: string })?.code || 'unknown';
  const errorMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: errorMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path,
  };
  console.error('[Firestore Error]', JSON.stringify(errInfo));
  emitFirestoreErrorEvent({
    path: path || 'unknown',
    code,
    message: errorMessage,
  });
}
