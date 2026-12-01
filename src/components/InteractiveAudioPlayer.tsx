import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Gauge,
  Headphones,
  Upload,
  Loader2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { examAudioManager } from '../utils/audioManager';

interface InteractiveAudioPlayerProps {
  onUploadFile?: (file: File) => void;
  customAudioName?: string;
  audioBadgeLabel?: string;
  isCompact?: boolean;
  variant?: 'default' | 'mobileMini';
}

export const InteractiveAudioPlayer: React.FC<InteractiveAudioPlayerProps> = ({
  onUploadFile,
  customAudioName,
  audioBadgeLabel,
  isCompact = false,
  variant = 'default',
}) => {
  const [isPlaying, setIsPlaying] = useState(examAudioManager.isPlaying());
  const [isLoadingAudio, setIsLoadingAudio] = useState(examAudioManager.isLoadingAudio());
  const [isSpeechFallback, setIsSpeechFallback] = useState(
    examAudioManager.isUsingSpeechFallback()
  );
  const [hasMissingAudioError, setHasMissingAudioError] = useState(
    examAudioManager.hasMissingAudioError()
  );
  const [currentTime, setCurrentTime] = useState(examAudioManager.getCurrentTime());
  const [duration, setDuration] = useState(examAudioManager.getDuration());
  const [playbackRate, setPlaybackRate] = useState(examAudioManager.getPlaybackRate());
  const [volume, setVolume] = useState(examAudioManager.getVolume());
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const speedMenuRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsubscribe = examAudioManager.subscribe(() => {
      setIsPlaying(examAudioManager.isPlaying());
      setIsLoadingAudio(examAudioManager.isLoadingAudio());
      setIsSpeechFallback(examAudioManager.isUsingSpeechFallback());
      setHasMissingAudioError(examAudioManager.hasMissingAudioError());
      setCurrentTime(examAudioManager.getCurrentTime());
      setDuration(examAudioManager.getDuration());
      setPlaybackRate(examAudioManager.getPlaybackRate());
      setVolume(examAudioManager.getVolume());
    });
    return unsubscribe;
  }, []);

  // Close speed menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(event.target as Node)) {
        setIsSpeedMenuOpen(false);
      }
    };
    if (isSpeedMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isSpeedMenuOpen]);

  const formatTime = (seconds: number) => {
    if (isNaN(seconds) || seconds < 0) return '00:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isLoadingAudio || hasMissingAudioError) return;
    const val = parseFloat(e.target.value);
    setCurrentTime(val);
    examAudioManager.seek(val);
  };

  const handleSpeedSelect = (rate: number) => {
    examAudioManager.setPlaybackRate(rate);
    setPlaybackRate(rate);
    setIsSpeedMenuOpen(false);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onUploadFile) {
      onUploadFile(file);
    }
    // Always reset input value so uploading another or the same file triggers onChange reliably
    e.target.value = '';
  };

  // Speed options with 0.1x steps
  const SPEED_OPTIONS = [0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5];

  if (variant === 'mobileMini') {
    return (
      <div
        className={`relative flex w-full items-center gap-2 rounded-xl bg-white/95 dark:bg-slate-900/95 px-2 py-1 shadow-xs border ${
          hasMissingAudioError
            ? 'border-[#FF9600]'
            : isSpeechFallback
            ? 'border-[#1CB0F6]'
            : 'border-lime-200 dark:border-slate-700'
        } text-slate-800 dark:text-slate-100`}
      >
        {/* Play / Pause Button */}
        <button
          type="button"
          data-inline-trigger="true"
          onClick={() => examAudioManager.togglePlay()}
          disabled={isLoadingAudio}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white border border-b-2 active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer ${
            isLoadingAudio
              ? 'bg-[#1CB0F6] border-[#1899D6] opacity-85 cursor-wait'
              : hasMissingAudioError
              ? 'bg-[#FF9600] border-[#E58700]'
              : isSpeechFallback
              ? 'bg-[#1CB0F6] border-[#1899D6]'
              : 'bg-[#58CC02] border-[#46A302]'
          }`}
          aria-label={isPlaying ? 'Tạm dừng audio' : 'Phát audio'}
        >
          {isLoadingAudio ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-3.5 w-3.5" />
          ) : (
            <Play className="h-3.5 w-3.5 ml-0.5" />
          )}
        </button>

        {/* Center Track: Current Time / Seek Bar / Total Duration (or compact status) */}
        {isLoadingAudio ? (
          <div className="flex flex-1 min-w-0 items-center gap-1.5 text-xs font-bold text-[#1899D6]">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            <span className="truncate">Đang tải MP3...</span>
          </div>
        ) : hasMissingAudioError ? (
          <div className="flex flex-1 min-w-0 items-center justify-between gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
            <span className="inline-flex items-center gap-1 truncate">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF9600]" />
              <span className="truncate">Chưa có MP3</span>
            </span>
            <button
              type="button"
              data-inline-trigger="true"
              onClick={() => examAudioManager.retryLoadAudio(true)}
              className="btn-duo-orange inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-black cursor-pointer shrink-0"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Tải lại</span>
            </button>
          </div>
        ) : isSpeechFallback ? (
          <div className="flex flex-1 min-w-0 items-center gap-1.5 text-xs font-bold text-[#0E74A5] dark:text-sky-300">
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#1CB0F6]" />
            <span className="truncate">Giọng đọc máy (en-US)</span>
          </div>
        ) : (
          <div className="flex flex-1 min-w-0 items-center gap-1.5">
            <span className="font-mono text-[11px] font-black text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
              {formatTime(currentTime)}
            </span>
            <input
              type="range"
              min="0"
              max={duration || 100}
              value={currentTime}
              onChange={handleSeek}
              disabled={!duration}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 dark:bg-slate-700 accent-[#58CC02] disabled:opacity-50"
              aria-label="Thanh tiến trình audio"
            />
            <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {formatTime(duration)}
            </span>
          </div>
        )}

        {/* Speed Selector */}
        <div className="relative shrink-0" ref={speedMenuRef}>
          <button
            type="button"
            data-inline-trigger="true"
            onClick={() => setIsSpeedMenuOpen((prev) => !prev)}
            className="flex h-8 items-center gap-1 rounded-lg bg-[#D7FFB8]/70 dark:bg-emerald-950/70 px-2 text-[11px] font-black text-[#2B6600] dark:text-lime-300 border border-[#58CC02] cursor-pointer tabular-nums"
            aria-label="Tốc độ phát audio"
          >
            <Gauge className="h-3 w-3 shrink-0" />
            <span>{playbackRate.toFixed(1)}x</span>
          </button>

          {isSpeedMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 z-[80] w-32 rounded-2xl bg-white dark:bg-slate-900 p-1.5 shadow-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] flex flex-col gap-0.5 max-h-64 overflow-y-auto">
              <div className="px-2 py-1 text-xs font-black uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-1">
                Tốc độ (±0.1)
              </div>
              {SPEED_OPTIONS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  data-inline-trigger="true"
                  onClick={() => handleSpeedSelect(rate)}
                  className={`flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-black transition-colors cursor-pointer ${
                    Math.abs(playbackRate - rate) < 0.01
                      ? 'bg-[#58CC02] text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-lime-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{rate.toFixed(1)}x</span>
                  {rate === 1.0 && <span className="text-xs opacity-85">Chuẩn</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center gap-1.5 sm:gap-2 rounded-2xl bg-white/95 px-2.5 py-1 shadow-sm border-2 border-b-4 min-w-0 max-w-full ${
        hasMissingAudioError
          ? 'border-[#FF9600] border-b-[#E58700]'
          : isSpeechFallback
          ? 'border-[#1CB0F6] border-b-[#1899D6]'
          : 'border-[#46A302] border-b-[#2B6600]'
      } text-slate-800 ${isCompact ? 'text-xs' : 'text-sm'}`}
    >
      {/* Play / Pause Button */}
      <button
        type="button"
        onClick={() => examAudioManager.togglePlay()}
        disabled={isLoadingAudio}
        className={`flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-xl text-white border-2 border-b-4 active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer ${
          isLoadingAudio
            ? 'bg-[#1CB0F6] border-[#1899D6] border-b-[#0E74A5] opacity-85 cursor-wait'
            : hasMissingAudioError
            ? 'bg-[#FF9600] hover:bg-[#FFA826] border-[#E58700] border-b-[#B86B00]'
            : isSpeechFallback
            ? 'bg-[#1CB0F6] hover:bg-[#29B9FF] border-[#1899D6] border-b-[#0E74A5]'
            : 'bg-[#58CC02] hover:bg-[#61E002] border-[#46A302] border-b-[#2B6600]'
        }`}
        title={
          isLoadingAudio
            ? 'Đang tải file MP3 từ Cloud...'
            : hasMissingAudioError
            ? 'Chưa tải được file MP3 (Bấm để thử tải lại từ Cloud)'
            : isSpeechFallback
            ? isPlaying
              ? 'Tạm dừng giọng đọc máy (en-US)'
              : 'Phát giọng đọc máy từ transcript (en-US)'
            : isPlaying
            ? 'Tạm dừng audio'
            : 'Phát audio'
        }
       aria-label={
          isLoadingAudio
            ? 'Đang tải file MP3 từ Cloud...'
            : hasMissingAudioError
            ? 'Chưa tải được file MP3 (Bấm để thử tải lại từ Cloud)'
            : isSpeechFallback
            ? isPlaying
              ? 'Tạm dừng giọng đọc máy (en-US)'
              : 'Phát giọng đọc máy từ transcript (en-US)'
            : isPlaying
            ? 'Tạm dừng audio'
            : 'Phát audio'
        }>
        {isLoadingAudio ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : isPlaying ? (
          <Pause className="h-3.5 w-3.5" />
        ) : (
          <Play className="h-3.5 w-3.5 ml-0.5" />
        )}
      </button>

      {/* Audio Track Mode Badge (only on 2xl when real MP3 is loaded) */}
      {!isSpeechFallback && !hasMissingAudioError && (audioBadgeLabel || customAudioName) && (
        <span
          className="hidden 2xl:inline-flex items-center gap-1 rounded-lg bg-[#D7FFB8]/60 border border-[#58CC02] px-2 py-0.5 text-xs font-black text-[#2B6600] max-w-[110px] truncate shrink-0"
          title={customAudioName || audioBadgeLabel}
        >
          <Headphones className="h-3 w-3 shrink-0 text-[#58CC02]" />
          <span className="truncate">{customAudioName || audioBadgeLabel}</span>
        </span>
      )}

      {/* Status Notice when Loading from Cloud, TTS Fallback, or Missing on Cloud */}
      {isLoadingAudio ? (
        <div className="flex items-center gap-1.5 rounded-lg bg-[#DDF4FF] border border-[#1CB0F6] px-2 py-0.5 text-[11px] font-black text-[#1899D6] min-w-0">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-[#1CB0F6]" />
          <span className="truncate max-w-[130px] sm:max-w-[175px]">Đang tải MP3 từ Cloud...</span>
        </div>
      ) : hasMissingAudioError ? (
        <div
          className="flex items-center gap-1.5 rounded-lg bg-[#FFF4E5] border border-[#FF9600] px-2 py-0.5 text-[11px] font-bold text-amber-900 min-w-0"
          title="Chưa tìm thấy file Audio MP3 cho phần thi này trên Cloud. Giáo viên có thể tải file MP3 hoặc dán link ngoài trong mục Quản lý đề thi."
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF9600]" />
          <span className="truncate max-w-[115px] sm:max-w-[165px]">
            Chưa có MP3
          </span>
          <button
            type="button"
            onClick={() => examAudioManager.retryLoadAudio(true)}
            className="btn-duo-orange inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-black cursor-pointer shrink-0"
            title="Thử dò tìm và tải lại file MP3 từ Cloud/Server"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            <span className="hidden sm:inline">Tải lại</span>
          </button>
        </div>
      ) : (
        <>
          {isSpeechFallback && (
            <div
              className="flex items-center gap-1 rounded-lg bg-[#DDF4FF] border border-[#1CB0F6] px-2 py-0.5 text-xs font-black text-[#0E74A5] min-w-0 shrink"
              title="Đề thi mẫu chưa có file MP3 nên hệ thống tự động đọc script bằng giọng máy tiếng Anh (en-US)."
            >
              <Volume2 className="h-3 w-3 shrink-0 text-[#1CB0F6]" />
              <span className="truncate max-w-[135px] lg:max-w-[200px]">
                Đang dùng giọng đọc máy (chưa có MP3)
              </span>
            </div>
          )}

          {/* Replay 5s / Prev sentence */}
          <button
            type="button"
            onClick={() => examAudioManager.seekRelative(-5)}
            className="hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-lime-50 hover:text-[#46A302] transition-colors cursor-pointer"
            title={isSpeechFallback ? 'Lùi 1 câu thoại' : 'Lùi 5 giây'}
           aria-label={isSpeechFallback ? 'Lùi 1 câu thoại' : 'Lùi 5 giây'}>
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          {/* Forward 5s / Next sentence */}
          <button
            type="button"
            onClick={() => examAudioManager.seekRelative(5)}
            className="hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-lime-50 hover:text-[#46A302] transition-colors cursor-pointer"
            title={isSpeechFallback ? 'Tiến 1 câu thoại' : 'Tiến 5 giây'}
           aria-label={isSpeechFallback ? 'Tiến 1 câu thoại' : 'Tiến 5 giây'}>
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          {/* Progress Bar & Time */}
          {!isSpeechFallback && (
            <div className="flex flex-1 items-center gap-1.5 min-w-[85px] max-w-[180px]">
              <span className="font-mono text-xs sm:text-[11px] font-black text-slate-600 shrink-0">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min="0"
                max={duration || 100}
                value={currentTime}
                onChange={handleSeek}
                disabled={!duration}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-[#58CC02] disabled:opacity-50"
                title="Tua thanh tiến trình"
              />
              <span className="font-mono text-xs sm:text-[11px] font-bold text-slate-400 shrink-0">
                {formatTime(duration)}
              </span>
            </div>
          )}
        </>
      )}

      {/* Speed Selector opening DOWNWARD */}
      <div className="relative shrink-0" ref={speedMenuRef}>
        <button
          type="button"
          onClick={() => setIsSpeedMenuOpen((prev) => !prev)}
          className="flex items-center gap-1 rounded-xl bg-[#D7FFB8]/60 hover:bg-[#D7FFB8] px-2 py-1 text-[11px] font-black text-[#2B6600] border-2 border-[#58CC02] border-b-3 border-b-[#46A302] active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer"
          title="Tốc độ phát (bước nhảy 0.1x)"
         aria-label="Tốc độ phát (bước nhảy 0.1x)">
          <Gauge className="h-3 w-3" />
          <span>{playbackRate.toFixed(1)}x</span>
        </button>

        {isSpeedMenuOpen && (
          <div className="absolute right-0 top-full mt-2 z-[80] w-32 rounded-2xl bg-white p-1.5 shadow-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] flex flex-col gap-0.5 max-h-72 overflow-y-auto">
            <div className="px-2 py-1 text-xs font-black uppercase text-slate-400 border-b border-slate-100 mb-1">
              Tốc độ nghe (±0.1)
            </div>
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => handleSpeedSelect(rate)}
                className={`flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-black transition-colors cursor-pointer ${
                  Math.abs(playbackRate - rate) < 0.01
                    ? 'bg-[#58CC02] text-white shadow-2xs'
                    : 'text-slate-700 hover:bg-lime-50'
                }`}
              >
                <span>{rate.toFixed(1)}x</span>
                {rate === 1.0 && <span className="text-xs opacity-85">Chuẩn</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Volume Icon Quick Mute */}
      <button
        type="button"
        onClick={() => examAudioManager.setVolume(volume > 0 ? 0 : 0.8)}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition-colors hidden sm:flex cursor-pointer"
        title="Bật / Tắt âm thanh"
       aria-label="Bật / Tắt âm thanh">
        {volume === 0 ? (
          <VolumeX className="h-4 w-4 text-[#FF4B4B]" />
        ) : (
          <Volume2 className="h-4 w-4 text-slate-600" />
        )}
      </button>

      {/* Quick Upload Local Audio File Button */}
      {onUploadFile && (
        <>
          <input
            ref={uploadInputRef}
            type="file"
            accept="audio/*"
            onChange={handleFileInputChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#DDF4FF] hover:bg-sky-100 text-[#1899D6] border border-[#1CB0F6] transition-colors cursor-pointer"
            title="Mạng yếu / lỗi kết nối? Chọn file MP3 có sẵn trên máy tính để nghe tạm thời ở mục này (không thay đổi bộ audio gốc của đề)"
           aria-label="Mạng yếu / lỗi kết nối? Chọn file MP3 có sẵn trên máy tính để nghe tạm thời ở mục này (không thay đổi bộ audio gốc của đề)">
            <Upload className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
};
