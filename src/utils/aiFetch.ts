import { auth } from '../firebase';
import {
  AI_TIMEOUT_FRIENDLY_MESSAGE,
  getClientTimeoutForRoute,
} from '../../shared/aiDeadlines';

export const AI_AUTH_REQUIRED_MESSAGE = 'Vui lòng đăng nhập để dùng tính năng AI';

export class AiAuthRequiredError extends Error {
  readonly code = 'AUTH_REQUIRED';
  readonly status = 401;

  constructor(message: string = AI_AUTH_REQUIRED_MESSAGE) {
    super(message);
    this.name = 'AiAuthRequiredError';
  }
}

export class AiTimeoutError extends Error {
  readonly code = 'AI_TIMEOUT';
  readonly status = 504;
  readonly isTimeout = true;

  constructor(message: string = AI_TIMEOUT_FRIENDLY_MESSAGE) {
    super(message);
    this.name = 'AiTimeoutError';
  }
}

export class AiNonJsonResponseError extends Error {
  readonly code = 'AI_NON_JSON_RESPONSE';
  readonly status: number;
  readonly route: string;
  readonly elapsedMs: number;

  constructor(status: number, route: string, elapsedMs: number) {
    const safeStatus = Number.isInteger(status) && status > 0 ? status : 502;
    super(`Máy chủ AI đang bận (mã ${safeStatus}), vui lòng thử lại sau ít phút`);
    this.name = 'AiNonJsonResponseError';
    this.status = safeStatus;
    this.route = route;
    this.elapsedMs = elapsedMs;
  }
}

export function isAiAuthRequiredError(err: unknown): err is AiAuthRequiredError {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: string; code?: string; status?: number };
  return (
    err instanceof AiAuthRequiredError ||
    candidate.name === 'AiAuthRequiredError' ||
    candidate.code === 'AUTH_REQUIRED' ||
    candidate.status === 401
  );
}

export function isAiTimeoutError(err: unknown): err is AiTimeoutError {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    name?: string;
    code?: string;
    status?: number;
    isTimeout?: boolean;
  };
  return (
    err instanceof AiTimeoutError ||
    candidate.name === 'AiTimeoutError' ||
    candidate.code === 'AI_TIMEOUT' ||
    candidate.isTimeout === true ||
    candidate.status === 504
  );
}

export function isAiNonJsonResponseError(err: unknown): err is AiNonJsonResponseError {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: string; code?: string };
  return (
    err instanceof AiNonJsonResponseError ||
    candidate.name === 'AiNonJsonResponseError' ||
    candidate.code === 'AI_NON_JSON_RESPONSE'
  );
}

export interface AiFetchInit extends RequestInit {
  /** Override the default client timeout (default = server deadline + 8s). */
  timeoutMs?: number;
}

function resolveInputUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.pathname;
  return input.url || '';
}

async function ensureJsonResponse(
  response: Response,
  route: string,
  startedAt: number
): Promise<Response> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const elapsedMs = Date.now() - startedAt;

  if (!contentType.includes('application/json')) {
    console.warn('[aiFetch] Non-JSON response received', {
      route,
      status: response.status,
      elapsedMs,
      contentType: contentType || '(missing)',
      preview: rawText.slice(0, 120),
    });
    throw new AiNonJsonResponseError(response.status, route, elapsedMs);
  }

  try {
    JSON.parse(rawText);
  } catch (parseErr) {
    console.warn('[aiFetch] Invalid JSON response body', {
      route,
      status: response.status,
      elapsedMs,
      contentType,
      error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      preview: rawText.slice(0, 120),
    });
    throw new AiNonJsonResponseError(response.status, route, elapsedMs);
  }

  return new Response(rawText, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Authenticated fetch wrapper for all `/api/ai/*` requests.
 * - Attaches the current Firebase Auth ID token in `Authorization: Bearer <token>`.
 * - Enforces a unified client timeout = server deadline + 8s (distinguishing timeout from caller abort).
 * - Guarantees valid JSON responses; throws `AiNonJsonResponseError` with a friendly Vietnamese message
 *   if the server/proxy returns HTML or malformed JSON instead of leaking raw SyntaxErrors.
 * - Throws `AiAuthRequiredError` when unauthenticated and `AiTimeoutError` on timeout.
 */
export async function aiFetch(
  input: RequestInfo | URL,
  init: AiFetchInit = {}
): Promise<Response> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    try {
      await auth.authStateReady();
    } catch {
      // Ignore readiness errors and evaluate currentUser below
    }
  }

  const user = auth.currentUser;
  if (!user) {
    throw new AiAuthRequiredError(AI_AUTH_REQUIRED_MESSAGE);
  }

  let token: string;
  try {
    token = await user.getIdToken();
  } catch {
    throw new AiAuthRequiredError(AI_AUTH_REQUIRED_MESSAGE);
  }

  if (!token) {
    throw new AiAuthRequiredError(AI_AUTH_REQUIRED_MESSAGE);
  }

  const route = resolveInputUrl(input);
  const startedAt = Date.now();
  const { timeoutMs, signal: externalSignal, ...restInit } = init;
  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && timeoutMs > 0
      ? timeoutMs
      : getClientTimeoutForRoute(route);

  const controller = new AbortController();
  let didTimeout = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, effectiveTimeoutMs);

  const buildHeaders = (idToken: string): Headers => {
    const headers = new Headers(restInit.headers);
    headers.set('Authorization', `Bearer ${idToken}`);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    return headers;
  };

  try {
    let response = await fetch(input, {
      ...restInit,
      signal: controller.signal,
      headers: buildHeaders(token),
    });

    // If the cached ID token just expired on a long-open tab, force-refresh once and retry
    if (response.status === 401 && !controller.signal.aborted && auth.currentUser) {
      try {
        const refreshedToken = await auth.currentUser.getIdToken(true);
        if (refreshedToken && refreshedToken !== token) {
          response = await fetch(input, {
            ...restInit,
            signal: controller.signal,
            headers: buildHeaders(refreshedToken),
          });
        }
      } catch {
        if (didTimeout) {
          throw new AiTimeoutError(AI_TIMEOUT_FRIENDLY_MESSAGE);
        }
        // Fall through and validate original 401 response
      }
    }

    return await ensureJsonResponse(response, route, startedAt);
  } catch (err) {
    if (didTimeout) {
      console.warn('[aiFetch] Request timed out', {
        route,
        status: 504,
        elapsedMs: Date.now() - startedAt,
        timeoutMs: effectiveTimeoutMs,
      });
      throw new AiTimeoutError(AI_TIMEOUT_FRIENDLY_MESSAGE);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
