import React from 'react';
import { Loader2 } from 'lucide-react';

interface LazyFallbackProps {
  label?: string;
}

export const LazySectionSkeleton: React.FC<LazyFallbackProps> = ({
  label = 'Đang tải nội dung...',
}) => (
  <div
    className="w-full max-w-5xl mx-auto p-4 sm:p-6 space-y-4 animate-pulse"
    role="status"
    aria-live="polite"
    aria-label={label}
  >
    <div className="flex items-center gap-3">
      <div className="h-10 w-10 rounded-2xl bg-slate-200 dark:bg-slate-800 shrink-0" />
      <div className="space-y-2 flex-1">
        <div className="h-5 w-48 sm:w-64 rounded-lg bg-slate-200 dark:bg-slate-800" />
        <div className="h-3.5 w-32 sm:w-44 rounded-lg bg-slate-100 dark:bg-slate-800/70" />
      </div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
      <div className="h-32 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60" />
      <div className="h-32 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60" />
      <div className="h-32 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 hidden lg:block" />
    </div>
    <div className="flex items-center justify-center gap-2 pt-2 text-xs font-bold text-slate-500 dark:text-slate-400">
      <Loader2 className="h-4 w-4 animate-spin text-[#58CC02]" />
      <span>{label}</span>
    </div>
  </div>
);

export const LazyModalSkeleton: React.FC<LazyFallbackProps> = ({
  label = 'Đang mở cửa sổ...',
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
    role="status"
    aria-live="polite"
    aria-label={label}
  >
    <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 p-6 shadow-xl flex flex-col items-center gap-3">
      <Loader2 className="h-7 w-7 animate-spin text-[#58CC02]" />
      <p className="text-sm font-extrabold text-slate-700 dark:text-slate-200">{label}</p>
    </div>
  </div>
);
