export const DEFAULT_AI_SERVER_DEADLINE_MS = 40_000;
export const VERCEL_MAX_AI_SERVER_DEADLINE_MS = 50_000;
export const MIN_FALLBACK_REMAINING_MS = 8_000;
export const CLIENT_AI_TIMEOUT_BUFFER_MS = 8_000;

export const AI_TIMEOUT_FRIENDLY_MESSAGE =
  'AI đang quá tải, vui lòng bấm Chấm lại sau ít phút';

export const PDF_TOO_LONG_MESSAGE =
  'Đề quá dài, hãy tách thành 2 file PDF';

export const AI_ROUTE_SERVER_DEADLINES_MS: Record<string, number> = {
  '/api/ai/parse-exam-pdf': 50_000,
  '/api/ai/translate': 25_000,
  '/api/ai/quick-vocab-lookup': 20_000,
  '/api/ai/vocab-quota': 15_000,
  '/api/ai/ocr-preview': 35_000,
  '/api/ai/generate-vocab': 40_000,
  '/api/ai/diagnostic': 40_000,
  '/api/ai/coach-writing': 40_000,
  '/api/ai/coach-speaking': 40_000,
  '/api/ai/explain-mistake': 35_000,
  '/api/ai/grade-writing': 40_000,
  '/api/ai/grade-speaking': 40_000,
  '/api/ai/writing-coach': 40_000,
  '/api/ai/speaking-coach': 40_000,
  '/api/ai/generate-exam-part': 40_000,
};

function normalizeAiRoutePath(routePath: string): string {
  const raw = String(routePath || '').trim();
  if (!raw) return '';
  try {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      return new URL(raw).pathname;
    }
  } catch {
    // Fall through to relative path parsing
  }
  return raw.split('?')[0].split('#')[0];
}

export function getServerDeadlineForRoute(
  routePath: string,
  isVercel: boolean = false
): number {
  const cleanPath = normalizeAiRoutePath(routePath);
  const configured = AI_ROUTE_SERVER_DEADLINES_MS[cleanPath] ?? DEFAULT_AI_SERVER_DEADLINE_MS;
  return isVercel ? Math.min(configured, VERCEL_MAX_AI_SERVER_DEADLINE_MS) : configured;
}

export function getClientTimeoutForRoute(routePath: string): number {
  return getServerDeadlineForRoute(routePath, true) + CLIENT_AI_TIMEOUT_BUFFER_MS;
}
