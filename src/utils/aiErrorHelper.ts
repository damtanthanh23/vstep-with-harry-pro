import {
  AI_AUTH_REQUIRED_MESSAGE,
  isAiAuthRequiredError,
  isAiNonJsonResponseError,
  isAiTimeoutError,
} from './aiFetch';
import {
  AI_TIMEOUT_FRIENDLY_MESSAGE,
  PDF_TOO_LONG_MESSAGE,
} from '../../shared/aiDeadlines';

export type AiUserRole = 'admin' | 'co_teacher' | 'student' | string | null | undefined;

export const STUDENT_AI_MAINTENANCE_MESSAGE =
  'Tính năng chấm AI đang tạm bảo trì, bài của bạn vẫn được lưu. Vui lòng thử lại sau hoặc báo giáo viên.';

export const AI_DAILY_LIMIT_MESSAGE =
  'Bạn đã dùng hết hạn mức 80 lượt gọi AI trong ngày hôm nay. Vui lòng quay lại vào ngày mai.';

const ADMIN_VERCEL_KEY_GUIDE =
  'Hướng dẫn cấu hình: Vào Vercel Dashboard → Project Settings → Environment Variables → thêm GEMINI_API_KEY cho Production & Preview rồi Redeploy.';

export function isStaffRole(role?: AiUserRole): boolean {
  return role === 'admin' || role === 'co_teacher';
}

function isTechnicalServerOrKeyError(raw: string, status?: number): boolean {
  if (typeof status === 'number' && (status >= 500 || status === 404 || status === 403)) {
    return true;
  }
  const text = (raw || '').trim();
  if (!text) return false;
  return /GEMINI_API_KEY|API[_\s-]*KEY|Chưa cấu hình|not configured|FUNCTION_INVOCATION|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|Unexpected token|<!DOCTYPE|Internal Server Error|Service Unavailable|mã lỗi\s*5\d\d|mã\s*5\d\d|503|502|500|404/i.test(
    text
  );
}

function isMissingApiKeyError(raw: string): boolean {
  return /GEMINI_API_KEY|API[_\s-]*KEY|Chưa cấu hình|not configured|missing.*key/i.test(raw || '');
}

export interface FormatAiErrorOptions {
  rawError?: string | null;
  code?: string | null;
  error?: unknown;
  status?: number;
  role?: AiUserRole;
  isTimeout?: boolean;
  isNetworkError?: boolean;
  fallbackAdminMessage?: string;
}

/**
 * Shared role-aware error formatter for all `/api/ai/*` endpoints.
 * - Handles 401 / AUTH_REQUIRED, 429 / AI_DAILY_LIMIT, 504 / AI_TIMEOUT, and PDF_TOO_LONG with friendly Vietnamese guidance.
 * - Students never see technical details such as GEMINI_API_KEY or HTTP 50x errors.
 * - Admins and co-teachers see full technical error messages + Vercel setup guidance.
 */
export function formatAiErrorMessage(options: FormatAiErrorOptions): string {
  const {
    rawError,
    code,
    error,
    status,
    role,
    isTimeout = false,
    isNetworkError = false,
    fallbackAdminMessage,
  } = options;

  const staff = isStaffRole(role);
  const cleanedRaw = (rawError || '').trim();
  const normalizedCode = (code || '').trim().toUpperCase();

  // Friendly auth-required message for both students and staff
  if (
    status === 401 ||
    normalizedCode === 'AUTH_REQUIRED' ||
    isAiAuthRequiredError(error)
  ) {
    if (cleanedRaw && /đăng nhập/i.test(cleanedRaw)) {
      return cleanedRaw;
    }
    if (error instanceof Error && error.message && /đăng nhập/i.test(error.message)) {
      return error.message;
    }
    return AI_AUTH_REQUIRED_MESSAGE;
  }

  // Specific PDF-too-long guidance before generic timeout handling
  if (normalizedCode === 'PDF_TOO_LONG' || /tách thành 2 file PDF/i.test(cleanedRaw)) {
    return cleanedRaw || PDF_TOO_LONG_MESSAGE;
  }

  // Friendly daily quota limit message for both students and staff
  if (status === 429 || normalizedCode === 'AI_DAILY_LIMIT') {
    if (cleanedRaw && !isTechnicalServerOrKeyError(cleanedRaw)) {
      return cleanedRaw;
    }
    return AI_DAILY_LIMIT_MESSAGE;
  }

  // Unified friendly timeout message for both students and staff
  if (
    isTimeout ||
    status === 504 ||
    normalizedCode === 'AI_TIMEOUT' ||
    isAiTimeoutError(error)
  ) {
    return AI_TIMEOUT_FRIENDLY_MESSAGE;
  }

  // Friendly busy message when upstream proxy/server returned HTML or invalid JSON
  if (normalizedCode === 'AI_NON_JSON_RESPONSE' || isAiNonJsonResponseError(error)) {
    if (error instanceof Error && error.message) {
      return error.message;
    }
    const safeStatus = typeof status === 'number' && status > 0 ? status : 502;
    return `Máy chủ AI đang bận (mã ${safeStatus}), vui lòng thử lại sau ít phút`;
  }

  if (isNetworkError) {
    if (staff) {
      return (
        cleanedRaw ||
        fallbackAdminMessage ||
        'Không thể kết nối tới endpoint /api/ai/*. Vui lòng kiểm tra trạng thái server hoặc cấu hình deploy trên Vercel.'
      );
    }
    return STUDENT_AI_MAINTENANCE_MESSAGE;
  }

  if (staff) {
    if (isMissingApiKeyError(cleanedRaw)) {
      const baseMsg = cleanedRaw || 'Chưa cấu hình GEMINI_API_KEY trên máy chủ.';
      return `${baseMsg} ${ADMIN_VERCEL_KEY_GUIDE}`;
    }
    if (cleanedRaw) {
      return typeof status === 'number' && !cleanedRaw.includes(String(status))
        ? `${cleanedRaw} (HTTP ${status})`
        : cleanedRaw;
    }
    if (fallbackAdminMessage) {
      return typeof status === 'number' && !fallbackAdminMessage.includes(String(status))
        ? `${fallbackAdminMessage} (HTTP ${status})`
        : fallbackAdminMessage;
    }
    return typeof status === 'number'
      ? `Lỗi máy chủ AI (HTTP ${status}). Vui lòng kiểm tra GEMINI_API_KEY và log trên Vercel.`
      : 'Lỗi máy chủ AI. Vui lòng kiểm tra cấu hình GEMINI_API_KEY trên Vercel.';
  }

  // Non-staff (student / guest)
  if (!cleanedRaw || isTechnicalServerOrKeyError(cleanedRaw, status)) {
    return STUDENT_AI_MAINTENANCE_MESSAGE;
  }

  // Preserve clear user-facing validation feedback (HTTP 400) without exposing technical terms
  if (typeof status === 'number' && status === 400) {
    return cleanedRaw;
  }

  return STUDENT_AI_MAINTENANCE_MESSAGE;
}

/**
 * Parses an unsuccessful `/api/ai/*` fetch Response and returns a role-appropriate message.
 */
export async function parseAiResponseError(
  response: Response,
  role?: AiUserRole,
  fallbackAdminMessage?: string
): Promise<string> {
  let rawError = '';
  let code = '';
  try {
    const data = await response.json();
    rawError = String(data?.error || data?.message || '').trim();
    code = typeof data?.code === 'string' ? data.code.trim() : '';
  } catch {
    // Response may be non-JSON (e.g., Vercel HTML error page)
  }

  return formatAiErrorMessage({
    rawError,
    code,
    status: response.status,
    role,
    fallbackAdminMessage,
  });
}
