import React from 'react';
import { AlertTriangle, Home, RotateCw } from 'lucide-react';
import { doc } from 'firebase/firestore';
import { auth, db, safeSetDoc, canWriteToFirestore } from '../firebase';
import { saveExamSnapshotEmergency } from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
  screenName: string;
  children: React.ReactNode;
  onBeforeFallback?: () => void;
  onGoHome?: () => void;
  compact?: boolean;
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function sanitizeTextForLog(input: string, maxLen: number): string {
  const cleaned = input
    // Redact email addresses
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]')
    // Redact phone-like digit sequences (9-15 digits)
    .replace(/\b\d{9,15}\b/g, '[redacted-num]')
    // Strip query strings from URLs
    .replace(/(https?:\/\/[^\s?]+)\?[^\s)]+/g, '$1')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}

function reportCrashSafely(
  screenName: string,
  error: Error,
  componentStack?: string | null
): void {
  const uid = auth.currentUser?.uid || 'guest';
  const safeMessage = sanitizeTextForLog(error?.message || String(error) || 'Unknown render error', 300);
  const rawStack = error?.stack || componentStack || '';
  const compactStack = sanitizeTextForLog(
    rawStack
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 8)
      .join(' | '),
    900
  );

  // Always log structured diagnostic to console.error (no PII)
  console.error(`[ErrorBoundary:${screenName}]`, {
    screen: screenName,
    uid,
    message: safeMessage,
    stack: compactStack,
  });

  // Deduplicate Firestore crash report within this browser session
  const dedupeKey = `vstep_err_reported_${screenName}_${safeMessage.slice(0, 60)}`;
  try {
    if (window.sessionStorage.getItem(dedupeKey)) {
      return;
    }
    window.sessionStorage.setItem(dedupeKey, '1');
  } catch {
    // Continue even if sessionStorage is unavailable
  }

  if (!canWriteToFirestore()) return;

  const now = Date.now();
  const id = `err_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const body = sanitizeTextForLog(
    `[Auto Crash] Screen: ${screenName} | UID: ${uid} | Error: ${safeMessage}${
      compactStack ? ` | Stack: ${compactStack}` : ''
    }`,
    3800
  );

  // Strictly satisfies firestore.rules for /feedbacks/{feedbackId} with zero PII
  const payload = {
    id,
    userId: uid,
    userName: 'System ErrorBoundary',
    userEmail: '',
    category: 'ui_issue',
    message: body.length >= 2 ? body : 'UI render error',
    contextScreen: screenName,
    status: 'unread',
    adminNote: '',
    createdAt: now,
    updatedAt: now,
  };

  safeSetDoc(doc(db, 'feedbacks', id), payload).catch(() => {
    // Never cascade errors while logging a crash
  });
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    // Save active exam snapshot as early as possible during error capture
    saveExamSnapshotEmergency();
    return {
      hasError: true,
      errorMessage: error?.message || 'Lỗi hiển thị không mong muốn',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    try {
      this.props.onBeforeFallback?.();
    } catch {
      // Ignore snapshot hook errors
    }
    saveExamSnapshotEmergency();
    reportCrashSafely(this.props.screenName, error, errorInfo?.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  handleReload = (): void => {
    try {
      this.props.onBeforeFallback?.();
    } catch {
      // Ignore
    }
    saveExamSnapshotEmergency();
    window.location.reload();
  };

  handleGoHome = (): void => {
    try {
      this.props.onBeforeFallback?.();
    } catch {
      // Ignore
    }
    saveExamSnapshotEmergency();
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onGoHome) {
      this.props.onGoHome();
    } else {
      window.location.href = '/';
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isExamScreen = this.props.screenName === 'exam';
    const wrapperClass = this.props.compact
      ? 'w-full py-12 px-4 flex items-center justify-center'
      : 'min-h-screen w-full bg-[#F7F9FA] dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6';

    return (
      <div className={wrapperClass}>
        <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 p-6 sm:p-8 text-center shadow-xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-7 w-7" />
          </div>

          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            Đã xảy ra lỗi hiển thị
          </h2>

          <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
            {isExamScreen
              ? 'Bài làm đang dở của bạn đã được tự động lưu lại trên máy để không bị mất dữ liệu. Hãy tải lại trang hoặc quay về trang chủ để tiếp tục.'
              : 'Màn hình này vừa gặp sự cố tạm thời. Bạn có thể tải lại trang hoặc quay về trang chủ để tiếp tục học.'}
          </p>

          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#58CC02] hover:bg-[#46A302] text-white font-black text-sm border-b-4 border-[#46A302] active:translate-y-0.5 transition-all cursor-pointer"
            >
              <RotateCw className="h-4 w-4" />
              <span>Tải lại</span>
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-black text-sm border-2 border-slate-200 dark:border-slate-700 transition-all cursor-pointer"
            >
              <Home className="h-4 w-4" />
              <span>Về trang chủ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
