import React, { useEffect } from 'react';
import {
  X,
  Volume2,
  VolumeX,
  Coins,
  Clock,
  FastForward,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  VocabGameSettings,
  DEFAULT_VOCAB_GAME_SETTINGS,
} from '../../../utils/vocabGameSettings';
import { playCorrect } from '../../../utils/vocabSfx';

interface VocabGameSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: VocabGameSettings;
  onChange: (next: VocabGameSettings) => void;
  onReset: () => void;
}

export const VocabGameSettingsModal: React.FC<VocabGameSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onChange,
  onReset,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const updateSetting = <K extends keyof VocabGameSettings>(
    key: K,
    value: VocabGameSettings[K]
  ) => {
    onChange({
      ...settings,
      [key]: value,
    });
  };

  const handleTestSound = () => {
    const testVolume = settings.sfxVolumePercent > 0 ? settings.sfxVolumePercent : 70;
    playCorrect({ enabled: true, volumePercent: testVolume });
  };

  const isDefault =
    settings.sfxEnabled === DEFAULT_VOCAB_GAME_SETTINGS.sfxEnabled &&
    settings.sfxVolumePercent === DEFAULT_VOCAB_GAME_SETTINGS.sfxVolumePercent &&
    settings.coinSfxEnabled === DEFAULT_VOCAB_GAME_SETTINGS.coinSfxEnabled &&
    settings.questionTimeSeconds === DEFAULT_VOCAB_GAME_SETTINGS.questionTimeSeconds &&
    settings.autoAdvanceEnabled === DEFAULT_VOCAB_GAME_SETTINGS.autoAdvanceEnabled &&
    settings.autoAdvanceDelaySeconds === DEFAULT_VOCAB_GAME_SETTINGS.autoAdvanceDelaySeconds;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vocab-game-settings-title"
    >
      <div
        className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-900/30 border border-teal-200 dark:border-teal-800/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="vocab-game-settings-title"
                className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate"
              >
                Cài đặt game &amp; Âm thanh
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Áp dụng cho Trắc nghiệm, Gõ từ, Nghe và Ghép cặp
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto">
          {/* 1. Âm thanh hiệu ứng */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {settings.sfxEnabled ? (
                  <Volume2 className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
                ) : (
                  <VolumeX className="w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Âm thanh hiệu ứng
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Phát âm báo khi trả lời đúng hoặc sai
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.sfxEnabled}
                onClick={() => updateSetting('sfxEnabled', !settings.sfxEnabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  settings.sfxEnabled
                    ? 'bg-teal-600 dark:bg-teal-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.sfxEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Âm lượng + Thử âm thanh */}
            <div className="space-y-2.5 pt-1 border-t border-slate-200/80 dark:border-slate-700/60">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <label
                  htmlFor="vocab-sfx-volume"
                  className="text-slate-700 dark:text-slate-300"
                >
                  Âm lượng
                </label>
                <span className="tabular-nums text-teal-700 dark:text-teal-300 font-bold">
                  {settings.sfxVolumePercent}%
                </span>
              </div>

              <div className="flex items-center gap-3">
                <input
                  id="vocab-sfx-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={settings.sfxVolumePercent}
                  onChange={(e) =>
                    updateSetting('sfxVolumePercent', Number(e.target.value))
                  }
                  className="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-teal-600 dark:accent-teal-400"
                />
                <button
                  type="button"
                  onClick={handleTestSound}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-900/30 transition-colors shrink-0 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Thử âm thanh
                </button>
              </div>
            </div>

            {/* 2. Âm khi nhận điểm */}
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/80 dark:border-slate-700/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <Coins className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Âm khi nhận điểm lúc lưu kết quả
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Phát tiếng cộng xu khi hoàn thành lượt chơi
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.coinSfxEnabled}
                onClick={() =>
                  updateSetting('coinSfxEnabled', !settings.coinSfxEnabled)
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  settings.coinSfxEnabled
                    ? 'bg-teal-600 dark:bg-teal-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.coinSfxEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* 3. Thời gian mỗi câu */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Clock className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <label
                    htmlFor="vocab-question-time"
                    className="block text-sm font-bold text-slate-900 dark:text-white"
                  >
                    Thời gian mỗi câu
                  </label>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Từ 15 đến 60 giây (mặc định 30 giây)
                  </div>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 text-xs font-extrabold tabular-nums shrink-0">
                {settings.questionTimeSeconds} giây
              </span>
            </div>

            <input
              id="vocab-question-time"
              type="range"
              min={15}
              max={60}
              step={5}
              value={settings.questionTimeSeconds}
              onChange={(e) =>
                updateSetting('questionTimeSeconds', Number(e.target.value))
              }
              className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-sky-600 dark:accent-sky-400"
            />

            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              <span>15s</span>
              <span>30s</span>
              <span>45s</span>
              <span>60s</span>
            </div>
          </div>

          {/* 4. Tự động chuyển câu */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <FastForward className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Tự động chuyển câu
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Đếm ngược trên thanh phản hồi rồi sang câu tiếp theo
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.autoAdvanceEnabled}
                onClick={() =>
                  updateSetting('autoAdvanceEnabled', !settings.autoAdvanceEnabled)
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  settings.autoAdvanceEnabled
                    ? 'bg-emerald-600 dark:bg-emerald-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.autoAdvanceEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div
              className={`space-y-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/60 transition-opacity ${
                settings.autoAdvanceEnabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <label
                  htmlFor="vocab-auto-advance-delay"
                  className="text-slate-700 dark:text-slate-300"
                >
                  Thời gian chờ trước khi chuyển
                </label>
                <span className="tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                  {settings.autoAdvanceDelaySeconds} giây
                </span>
              </div>

              <input
                id="vocab-auto-advance-delay"
                type="range"
                min={3}
                max={10}
                step={1}
                disabled={!settings.autoAdvanceEnabled}
                value={settings.autoAdvanceDelaySeconds}
                onChange={(e) =>
                  updateSetting('autoAdvanceDelaySeconds', Number(e.target.value))
                }
                className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-600 dark:accent-emerald-400"
              />

              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                <span>3s</span>
                <span>5s</span>
                <span>7s</span>
                <span>10s</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
          <button
            type="button"
            onClick={onReset}
            disabled={isDefault}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Đặt lại mặc định
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl text-sm font-bold bg-teal-600 hover:bg-teal-700 dark:bg-teal-500 dark:hover:bg-teal-400 text-white dark:text-slate-950 transition-colors cursor-pointer"
          >
            Xong
          </button>
        </div>
      </div>
    </div>
  );
};
