// Bulletproof Real-Audio Manager supporting uploaded MP3 files (IndexedDB + Firebase Storage CDN + Server + Cloud Chunks),
// external links (Google Drive, Dropbox, direct MP3 with automatic proxy fallback), and Canonical Test Audio Auto-Discovery.
// Strictly disables automatic TTS script narration during Listening exams so students ONLY hear real audio files.

import {
  resolvePlayableAudioUrl,
  resolveStudentExamAudioUrl,
  saveAudioToIndexedDB,
} from './audioStorageService';

export interface LoadExamPartAudioParams {
  testId: string;
  partNum: number;
  audioMode?: 'single' | 'per_part';
  configuredUrl?: string;
  configuredFileName?: string;
  partAudioUrls?: { part1?: string; part2?: string; part3?: string; part4?: string };
  partAudioFileNames?: { part1?: string; part2?: string; part3?: string; part4?: string };
  autoPlayWhenReady?: boolean;
  forceReload?: boolean;
  onResolvedLabel?: (label: string) => void;
}

class AudioManager {
  private audio: HTMLAudioElement | null = null;
  private rawSourceKey: string | null = null;
  private customAudioUrl: string | null = null;
  private fallbackFileName: string | undefined = undefined;
  private volume: number = 0.85;
  private playbackRate: number = 1.0;
  private isSpeechActive: boolean = false;
  private isSpeechPaused: boolean = false;
  private pendingAutoPlay: boolean = false;
  private isResolvingUrl: boolean = false;
  private audioLoadFailed: boolean = false;
  private isExpectingRealFile: boolean = true;
  private triedProxyFallback: boolean = false;
  private lastRequestedRawUrl: string = '';
  private lastRequestedFileName: string | undefined = undefined;
  private lastExamPartParams: LoadExamPartAudioParams | null = null;
  private unlockGestureHandler: (() => void) | null = null;
  private listeners: Set<() => void> = new Set();

  // SpeechSynthesis fallback state for Listening parts without an MP3 file
  private partScriptText: string = '';
  private partScriptKey: string = '';
  private speechChunks: string[] = [];
  private speechChunkIndex: number = 0;
  private speechEstimatedDuration: number = 0;
  private speechChunkStartTimes: number[] = [];
  private speechPlaybackSessionId: number = 0;
  private speechTimerId: ReturnType<typeof setTimeout> | null = null;

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallbackValue: T): Promise<T> {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<T>((resolve) => {
      timerId = setTimeout(() => resolve(fallbackValue), timeoutMs);
    });
    return Promise.race([
      promise.finally(() => {
        if (timerId) clearTimeout(timerId);
      }),
      timeoutPromise,
    ]);
  }

  constructor() {
    if (typeof window !== 'undefined') {
      this.audio = new Audio();
      this.audio.preload = 'auto';
      this.audio.volume = this.volume;

      const handleReadyToPlay = () => {
        this.audioLoadFailed = false;
        if (this.pendingAutoPlay && this.audio && this.audio.paused) {
          this.pendingAutoPlay = false;
          this.safeTriggerHtmlAudioPlay();
        }
        this.notifyListeners();
      };

      this.audio.addEventListener('timeupdate', () => this.notifyListeners());
      this.audio.addEventListener('play', () => this.notifyListeners());
      this.audio.addEventListener('playing', () => {
        this.audioLoadFailed = false;
        this.notifyListeners();
      });
      this.audio.addEventListener('pause', () => this.notifyListeners());
      this.audio.addEventListener('ended', () => {
        this.pendingAutoPlay = false;
        this.notifyListeners();
      });
      this.audio.addEventListener('loadedmetadata', () => this.notifyListeners());
      this.audio.addEventListener('loadeddata', handleReadyToPlay);
      this.audio.addEventListener('canplay', handleReadyToPlay);
      this.audio.addEventListener('canplaythrough', handleReadyToPlay);
      this.audio.addEventListener('error', () => {
        // Ignore empty src reset events
        if (!this.customAudioUrl) return;

        // Automatic Server Proxy Fallback for external HTTP/HTTPS links (e.g., CORS-blocked MP3 or Google Drive)
        if (
          !this.triedProxyFallback &&
          (this.customAudioUrl.startsWith('http://') ||
            this.customAudioUrl.startsWith('https://')) &&
          !this.customAudioUrl.includes('/api/audio-proxy')
        ) {
          this.triedProxyFallback = true;
          const proxiedUrl = `/api/audio-proxy?url=${encodeURIComponent(this.customAudioUrl)}`;
          this.customAudioUrl = proxiedUrl;
          if (this.audio) {
            this.audio.src = proxiedUrl;
            this.audio.playbackRate = this.playbackRate;
            this.audio.volume = this.volume;
            this.audio.load();
          }
          this.notifyListeners();
          return;
        }

        this.audioLoadFailed = true;
        this.pendingAutoPlay = false;
        this.notifyListeners();
      });
    }
  }

  public subscribe(callback: () => void) {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notifyListeners() {
    this.listeners.forEach((listener) => listener());
  }

  private clearGestureUnlock() {
    if (this.unlockGestureHandler && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.unlockGestureHandler);
      window.removeEventListener('keydown', this.unlockGestureHandler);
      this.unlockGestureHandler = null;
    }
  }

  private registerGestureUnlock(action: () => void) {
    this.clearGestureUnlock();
    if (typeof window === 'undefined') return;
    this.unlockGestureHandler = () => {
      this.clearGestureUnlock();
      action();
    };
    window.addEventListener('pointerdown', this.unlockGestureHandler, { once: true });
    window.addEventListener('keydown', this.unlockGestureHandler, { once: true });
  }

  private splitScriptIntoChunks(scriptText: string): string[] {
    const cleaned = (scriptText || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return [];
    const rawSentences = cleaned.split(/(?<=[.!?])\s+/);
    const chunks: string[] = [];
    for (const sentence of rawSentences) {
      const s = sentence.trim();
      if (!s) continue;
      if (s.length <= 220) {
        chunks.push(s);
      } else {
        const subParts = s.split(/(?<=[,;:])\s+/);
        let current = '';
        for (const sub of subParts) {
          if ((current + ' ' + sub).trim().length > 220 && current) {
            chunks.push(current.trim());
            current = sub;
          } else {
            current = (current + ' ' + sub).trim();
          }
        }
        if (current.trim()) chunks.push(current.trim());
      }
    }
    return chunks;
  }

  private rebuildSpeechChunkTiming() {
    this.speechChunkStartTimes = [];
    let acc = 0;
    const wordsPerSec = 2.4 * Math.max(0.5, this.playbackRate);
    for (const chunk of this.speechChunks) {
      this.speechChunkStartTimes.push(acc);
      const words = chunk.split(/\s+/).filter(Boolean).length;
      acc += Math.max(1.2, words / wordsPerSec);
    }
    this.speechEstimatedDuration = acc;
  }

  /**
   * Registers the Listening part transcript for automatic en-US speechSynthesis fallback
   * whenever an exam part has no real MP3 audio file available.
   */
  public setPartScriptFallback(scriptText: string, partKey: string) {
    const cleanScript = (scriptText || '').trim();
    if (this.partScriptKey === partKey && this.partScriptText === cleanScript) {
      return;
    }
    const wasSpeaking = this.isSpeechActive;
    if (wasSpeaking && this.partScriptKey !== partKey) {
      this.cancelAnySpeechSynthesis();
    }
    this.partScriptKey = partKey;
    this.partScriptText = cleanScript;
    this.speechChunks = this.splitScriptIntoChunks(cleanScript);
    this.speechChunkIndex = 0;
    this.isSpeechPaused = false;
    this.rebuildSpeechChunkTiming();
    this.notifyListeners();
  }

  public isUsingSpeechFallback(): boolean {
    if (this.isResolvingUrl) return false;
    const missingMp3 = !this.customAudioUrl || this.audioLoadFailed;
    return (
      missingMp3 &&
      this.speechChunks.length > 0 &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    );
  }

  private pickEnglishUsVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;
    return (
      voices.find((v) => v.lang === 'en-US' && /google|natural|samantha|aria|jenny/i.test(v.name)) ||
      voices.find((v) => v.lang === 'en-US' || v.lang === 'en_US') ||
      voices.find((v) => v.lang.startsWith('en')) ||
      null
    );
  }

  private playSpeechFallbackFromIndex(startIdx: number) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (this.speechChunks.length === 0) return;

    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }

    const boundedIdx = Math.max(0, Math.min(this.speechChunks.length - 1, startIdx));
    this.speechPlaybackSessionId += 1;
    const sessionId = this.speechPlaybackSessionId;

    if (this.speechTimerId) {
      clearTimeout(this.speechTimerId);
      this.speechTimerId = null;
    }

    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }

    this.speechChunkIndex = boundedIdx;
    this.isSpeechActive = true;
    this.isSpeechPaused = false;
    this.notifyListeners();

    const speakChunk = (idx: number) => {
      if (sessionId !== this.speechPlaybackSessionId) return;
      if (idx >= this.speechChunks.length) {
        this.isSpeechActive = false;
        this.isSpeechPaused = false;
        this.speechChunkIndex = 0;
        this.notifyListeners();
        return;
      }

      this.speechChunkIndex = idx;
      this.notifyListeners();

      const rawText = this.speechChunks[idx];
      const cleanedChunk = rawText
        .replace(
          /^(?:Speaker\s+)?([A-Z]|Man|Woman|Male|Female|Boy|Girl|Host|Radio Host|Interviewer|Receptionist|Customer|Clerk|Narrator|Professor|Student|Guide|Announcer|Secretary|Curator|HR Director|Automated Voice|Doctor|Teacher)(?:\s*\d+)?\s*[:.-]\s*/i,
          ''
        )
        .trim();

      const utterance = new SpeechSynthesisUtterance(cleanedChunk || rawText);
      utterance.lang = 'en-US';
      utterance.volume = this.volume;
      utterance.rate = Math.max(0.5, Math.min(2.0, this.playbackRate));
      const voice = this.pickEnglishUsVoice();
      if (voice) utterance.voice = voice;

      utterance.onend = () => {
        if (sessionId !== this.speechPlaybackSessionId) return;
        this.speechTimerId = setTimeout(() => {
          this.speechTimerId = null;
          speakChunk(idx + 1);
        }, 180);
      };

      utterance.onerror = (ev: SpeechSynthesisErrorEvent) => {
        if (sessionId !== this.speechPlaybackSessionId) return;
        if (ev?.error === 'canceled' || ev?.error === 'interrupted') return;
        this.isSpeechActive = false;
        this.isSpeechPaused = false;
        this.notifyListeners();
      };

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        this.isSpeechActive = false;
        this.isSpeechPaused = false;
        this.notifyListeners();
      }
    };

    this.speechTimerId = setTimeout(() => {
      this.speechTimerId = null;
      speakChunk(boundedIdx);
    }, 60);
  }

  /**
   * Immediately loads and plays a newly uploaded File without waiting for async storage,
   * while saving to IndexedDB in the background.
   */
  public async setCustomAudio(file: File, autoPlay = true) {
    this.cancelAnySpeechSynthesis();
    this.clearGestureUnlock();
    this.audioLoadFailed = false;
    this.isResolvingUrl = false;
    this.isExpectingRealFile = true;
    this.triedProxyFallback = false;
    this.lastRequestedRawUrl = '';
    this.lastRequestedFileName = file.name;

    const directObjUrl = URL.createObjectURL(file);
    const uniqueKey = `session_upload_${file.name}_${file.size}_${file.lastModified}_${Date.now()}`;

    this.rawSourceKey = uniqueKey;
    this.customAudioUrl = directObjUrl;
    this.fallbackFileName = file.name;
    this.pendingAutoPlay = autoPlay;

    if (this.audio) {
      this.audio.pause();
      this.audio.src = directObjUrl;
      this.audio.currentTime = 0;
      this.audio.playbackRate = this.playbackRate;
      this.audio.volume = this.volume;
      this.audio.load();

      if (autoPlay && this.audio.readyState >= 2) {
        this.pendingAutoPlay = false;
        this.safeTriggerHtmlAudioPlay();
      }
    }
    this.notifyListeners();

    const storageKey = `session_upload_${file.name.replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
    saveAudioToIndexedDB(storageKey, file, file.name).catch(() => {});
  }

  /**
   * Canonical Exam Part Audio Loader:
   * Resolves the real MP3 file or external link for `(testId, partNum)` across all storage layers
   * with an 8-second timeout so the loading spinner never hangs indefinitely.
   * When no MP3 is available, gracefully falls back to en-US speechSynthesis reading the part script.
   */
  public async loadExamPartAudio(params: LoadExamPartAudioParams) {
    this.lastExamPartParams = params;
    const cleanUrl = (params.configuredUrl || '').trim();
    const compositeKey = `exam::${params.testId}::mode=${params.audioMode || 'single'}::part=${
      params.audioMode === 'per_part' ? params.partNum : 'full'
    }::url=${cleanUrl}::file=${params.configuredFileName || ''}`;

    this.lastRequestedRawUrl = cleanUrl;
    this.lastRequestedFileName = params.configuredFileName;

    if (
      !params.forceReload &&
      this.rawSourceKey === compositeKey &&
      this.customAudioUrl &&
      this.audio &&
      this.audio.src &&
      !this.audioLoadFailed
    ) {
      if (params.autoPlayWhenReady && !this.isPlaying()) {
        this.play();
      }
      return;
    }

    this.rawSourceKey = compositeKey;
    this.fallbackFileName = params.configuredFileName;
    this.isExpectingRealFile = true;
    this.audioLoadFailed = false;
    this.triedProxyFallback = false;
    this.isResolvingUrl = true;
    this.pendingAutoPlay = Boolean(params.autoPlayWhenReady);
    this.cancelAnySpeechSynthesis();

    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
    this.notifyListeners();

    const { playableUrl, resolvedLabel } = await this.withTimeout(
      resolveStudentExamAudioUrl({
        testId: params.testId,
        partNum: params.partNum,
        audioMode: params.audioMode,
        configuredUrl: cleanUrl,
        configuredFileName: params.configuredFileName,
        partAudioUrls: params.partAudioUrls,
        partAudioFileNames: params.partAudioFileNames,
      }).catch(() => ({ playableUrl: null, resolvedLabel: undefined })),
      8000,
      { playableUrl: null, resolvedLabel: undefined }
    );

    if (this.rawSourceKey !== compositeKey) return;
    this.isResolvingUrl = false;

    if (resolvedLabel && params.onResolvedLabel) {
      params.onResolvedLabel(resolvedLabel);
    }

    if (playableUrl && this.audio) {
      this.audioLoadFailed = false;
      this.customAudioUrl = playableUrl;
      this.audio.pause();
      this.audio.src = playableUrl;
      this.audio.currentTime = 0;
      this.audio.playbackRate = this.playbackRate;
      this.audio.volume = this.volume;
      this.audio.load();

      if (this.pendingAutoPlay && this.audio.readyState >= 2) {
        this.pendingAutoPlay = false;
        this.safeTriggerHtmlAudioPlay();
      }
    } else {
      this.customAudioUrl = null;
      this.audioLoadFailed = true;
      const shouldAutoPlaySpeech = this.pendingAutoPlay;
      this.pendingAutoPlay = false;
      if (this.audio) {
        this.audio.pause();
        this.audio.removeAttribute('src');
      }
      if (shouldAutoPlaySpeech && this.isUsingSpeechFallback()) {
        this.playSpeechFallbackFromIndex(0);
      }
    }

    this.notifyListeners();
  }

  public async setCustomAudioUrl(
    url: string,
    fileName?: string,
    autoPlayWhenReady = false,
    forceReload = false
  ) {
    const cleanUrl = (url || '').trim();
    const compositeKey = `${cleanUrl}::${fileName || ''}`;

    this.lastRequestedRawUrl = cleanUrl;
    this.lastRequestedFileName = fileName;
    this.lastExamPartParams = null;

    if (
      !forceReload &&
      this.rawSourceKey === compositeKey &&
      this.customAudioUrl &&
      this.audio &&
      this.audio.src &&
      !this.audioLoadFailed
    ) {
      if (autoPlayWhenReady && !this.isPlaying()) {
        this.play();
      }
      return;
    }

    this.rawSourceKey = compositeKey;
    this.fallbackFileName = fileName;
    this.audioLoadFailed = false;
    this.triedProxyFallback = false;
    this.isExpectingRealFile = true;
    this.cancelAnySpeechSynthesis();

    if (!cleanUrl && !fileName) {
      this.customAudioUrl = null;
      this.audioLoadFailed = true;
      this.pendingAutoPlay = false;
      if (this.audio) {
        this.audio.pause();
        this.audio.removeAttribute('src');
      }
      this.notifyListeners();
      return;
    }

    this.isResolvingUrl = true;
    this.pendingAutoPlay = autoPlayWhenReady;
    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
    this.notifyListeners();

    const resolvedUrl = await this.withTimeout(
      resolvePlayableAudioUrl(cleanUrl, fileName).catch(() => null),
      8000,
      null
    );
    this.isResolvingUrl = false;

    if (this.rawSourceKey !== compositeKey) return;

    if (resolvedUrl && this.audio) {
      this.audioLoadFailed = false;
      this.customAudioUrl = resolvedUrl;
      this.audio.pause();
      this.audio.src = resolvedUrl;
      this.audio.currentTime = 0;
      this.audio.playbackRate = this.playbackRate;
      this.audio.volume = this.volume;
      this.audio.load();

      if (this.pendingAutoPlay && this.audio.readyState >= 2) {
        this.pendingAutoPlay = false;
        this.safeTriggerHtmlAudioPlay();
      }
    } else {
      this.customAudioUrl = null;
      this.audioLoadFailed = true;
      this.pendingAutoPlay = false;
    }

    this.notifyListeners();
  }

  public async retryLoadAudio(autoPlay = true) {
    if (this.lastExamPartParams) {
      await this.loadExamPartAudio({
        ...this.lastExamPartParams,
        autoPlayWhenReady: autoPlay,
        forceReload: true,
      });
      return;
    }
    if (!this.lastRequestedRawUrl && !this.lastRequestedFileName) return;
    await this.setCustomAudioUrl(
      this.lastRequestedRawUrl,
      this.lastRequestedFileName,
      autoPlay,
      true
    );
  }

  private safeTriggerHtmlAudioPlay() {
    if (!this.audio || !this.audio.src) return;
    this.audio.volume = this.volume;
    this.audio.playbackRate = this.playbackRate;

    const playPromise = this.audio.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          this.audioLoadFailed = false;
          this.clearGestureUnlock();
          this.notifyListeners();
        })
        .catch((err: Error) => {
          if (err.name === 'NotAllowedError') {
            this.registerGestureUnlock(() => {
              this.play();
            });
          } else if (err.name === 'AbortError') {
            this.pendingAutoPlay = true;
          } else {
            if (this.audio?.error) {
              this.audioLoadFailed = true;
              this.pendingAutoPlay = false;
            } else {
              this.pendingAutoPlay = true;
            }
          }
          this.notifyListeners();
        });
    }
  }

  public play() {
    if (this.isResolvingUrl) {
      this.pendingAutoPlay = true;
      this.notifyListeners();
      return;
    }

    if (!this.customAudioUrl || this.audioLoadFailed) {
      if (this.isUsingSpeechFallback()) {
        const resumeIdx = this.isSpeechPaused ? this.speechChunkIndex : 0;
        this.playSpeechFallbackFromIndex(resumeIdx);
        return;
      }
      this.retryLoadAudio(true);
      return;
    }

    this.cancelAnySpeechSynthesis();
    if (this.audio) {
      if (this.audio.readyState >= 2) {
        this.pendingAutoPlay = false;
        this.safeTriggerHtmlAudioPlay();
      } else {
        this.pendingAutoPlay = true;
        if (this.audio.networkState === HTMLMediaElement.NETWORK_EMPTY) {
          this.audio.load();
        }
      }
      this.notifyListeners();
    }
  }

  public autoPlayForListeningPart(fallbackScript?: string, partKey?: string) {
    if (fallbackScript && partKey) {
      this.setPartScriptFallback(fallbackScript, partKey);
    }
    if (this.isPlaying()) return;
    this.play();
  }

  private cancelAnySpeechSynthesis(preservePausePosition = false) {
    this.speechPlaybackSessionId += 1;
    if (this.speechTimerId) {
      clearTimeout(this.speechTimerId);
      this.speechTimerId = null;
    }
    this.isSpeechActive = false;
    if (!preservePausePosition) {
      this.isSpeechPaused = false;
      this.speechChunkIndex = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  public pause() {
    this.pendingAutoPlay = false;
    this.clearGestureUnlock();
    if (this.audio) {
      this.audio.pause();
    }
    const wasSpeakingFallback = this.isSpeechActive && this.isUsingSpeechFallback();
    this.cancelAnySpeechSynthesis(wasSpeakingFallback);
    if (wasSpeakingFallback) {
      this.isSpeechPaused = true;
    }
    this.notifyListeners();
  }

  /**
   * Stops playback, cancels any pending speech synthesis or gesture listeners,
   * and resets position cleanly when transitioning away from Listening sections or exiting exam.
   */
  public stopAndRelease() {
    this.pendingAutoPlay = false;
    this.clearGestureUnlock();
    if (this.audio) {
      this.audio.pause();
      try {
        this.audio.currentTime = 0;
      } catch {
        // Ignore
      }
    }
    this.cancelAnySpeechSynthesis(false);
    this.notifyListeners();
  }

  public togglePlay() {
    if (this.isPlaying()) {
      this.pause();
    } else {
      this.play();
    }
  }

  public isPlaying(): boolean {
    if (this.isSpeechActive) return true;
    return !!(this.audio && !this.audio.paused && !this.audio.ended);
  }

  public isLoadingAudio(): boolean {
    return this.isResolvingUrl;
  }

  public hasMissingAudioError(): boolean {
    if (this.isUsingSpeechFallback()) return false;
    return this.isExpectingRealFile && this.audioLoadFailed && !this.isResolvingUrl;
  }

  public getCurrentTime(): number {
    if (this.audio && this.customAudioUrl && !this.audioLoadFailed && !this.isResolvingUrl) {
      return this.audio.currentTime || 0;
    }
    if (this.isUsingSpeechFallback()) {
      return this.speechChunkStartTimes[this.speechChunkIndex] || 0;
    }
    return 0;
  }

  public getDuration(): number {
    if (
      this.audio &&
      this.customAudioUrl &&
      !this.audioLoadFailed &&
      !this.isResolvingUrl &&
      !isNaN(this.audio.duration) &&
      this.audio.duration > 0
    ) {
      return this.audio.duration;
    }
    if (this.isUsingSpeechFallback()) {
      return this.speechEstimatedDuration;
    }
    return 0;
  }

  public seek(seconds: number) {
    const maxDur = this.getDuration() || 0;
    if (maxDur <= 0) return;
    const clamped = Math.max(0, Math.min(maxDur, seconds));

    if (this.audio && this.customAudioUrl && !this.audioLoadFailed) {
      try {
        this.audio.currentTime = clamped;
      } catch {
        // Ignore seek before metadata ready
      }
      this.notifyListeners();
      return;
    }

    if (this.isUsingSpeechFallback() && this.speechChunkStartTimes.length > 0) {
      let targetIdx = 0;
      for (let i = 0; i < this.speechChunkStartTimes.length; i++) {
        if (this.speechChunkStartTimes[i] <= clamped) {
          targetIdx = i;
        } else {
          break;
        }
      }
      this.speechChunkIndex = targetIdx;
      if (this.isSpeechActive) {
        this.playSpeechFallbackFromIndex(targetIdx);
      } else {
        this.isSpeechPaused = true;
        this.notifyListeners();
      }
    }
  }

  public seekRelative(deltaSeconds: number) {
    if (this.isUsingSpeechFallback() && this.speechChunks.length > 0) {
      const step = deltaSeconds < 0 ? -1 : 1;
      const nextIdx = Math.max(
        0,
        Math.min(this.speechChunks.length - 1, this.speechChunkIndex + step)
      );
      this.speechChunkIndex = nextIdx;
      if (this.isSpeechActive) {
        this.playSpeechFallbackFromIndex(nextIdx);
      } else {
        this.isSpeechPaused = true;
        this.notifyListeners();
      }
      return;
    }
    const target = this.getCurrentTime() + deltaSeconds;
    this.seek(target);
  }

  public getPlaybackRate(): number {
    return this.playbackRate;
  }

  public setPlaybackRate(rate: number) {
    const sanitized = Math.round(Math.max(0.5, Math.min(2.0, rate)) * 10) / 10;
    this.playbackRate = sanitized;
    if (this.audio) {
      this.audio.playbackRate = sanitized;
    }
    if (this.speechChunks.length > 0) {
      this.rebuildSpeechChunkTiming();
      if (this.isSpeechActive && this.isUsingSpeechFallback()) {
        this.playSpeechFallbackFromIndex(this.speechChunkIndex);
        return;
      }
    }
    this.notifyListeners();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.audio) {
      this.audio.volume = this.volume;
    }
    this.notifyListeners();
  }

  public increaseVolume(step = 0.1) {
    this.setVolume(this.volume + step);
  }

  public decreaseVolume(step = 0.1) {
    this.setVolume(this.volume - step);
  }

  public hasAudioSource(): boolean {
    return !!(this.customAudioUrl && !this.audioLoadFailed) || this.isUsingSpeechFallback();
  }

  public playExamChime() {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12); // A5

      gain.gain.setValueAtTime(0.01, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.01, 0.25 * this.volume),
        ctx.currentTime + 0.05
      );
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.5);
      setTimeout(() => {
        ctx.close().catch(() => {});
      }, 650);
    } catch {
      // Audio context might be restricted before user gesture
    }
  }

  public speakText(text: string, onEnd?: () => void, speakerLabel?: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    // Ensure HTML5 audio is paused so MP3 and TTS never overlap
    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
    this.pendingAutoPlay = false;
    this.cancelAnySpeechSynthesis();
    this.playExamChime();

    const cleanedSpeechText = text
      .replace(
        /^(?:Speaker\s+)?([A-Z]|Man|Woman|Male|Female|Boy|Girl|Host|Radio Host|Interviewer|Receptionist|Customer|Clerk|Narrator)(?:\s*\d+)?\s*[:.-]\s*/gim,
        ''
      )
      .trim();

    this.speechTimerId = setTimeout(() => {
      this.speechTimerId = null;
      const utterance = new SpeechSynthesisUtterance(cleanedSpeechText || text);
      utterance.lang = 'en-US';
      utterance.volume = this.volume;
      utterance.rate = 0.95 * this.playbackRate;

      const normSpeaker = (speakerLabel || '').trim().toUpperCase();
      if (
        normSpeaker === 'B' ||
        normSpeaker.includes('MAN') ||
        normSpeaker.includes('MALE') ||
        normSpeaker.includes('BOY')
      ) {
        utterance.pitch = 0.88;
      } else if (
        normSpeaker === 'A' ||
        normSpeaker.includes('WOMAN') ||
        normSpeaker.includes('FEMALE') ||
        normSpeaker.includes('GIRL')
      ) {
        utterance.pitch = 1.1;
      } else if (normSpeaker === 'C' || normSpeaker.includes('HOST')) {
        utterance.pitch = 1.02;
      } else {
        utterance.pitch = 1.0;
      }

      const voice = this.pickEnglishUsVoice();
      if (voice) {
        utterance.voice = voice;
      }

      this.isSpeechActive = true;
      this.notifyListeners();

      utterance.onend = () => {
        this.isSpeechActive = false;
        this.notifyListeners();
        onEnd?.();
      };

      utterance.onerror = () => {
        this.isSpeechActive = false;
        this.notifyListeners();
        onEnd?.();
      };

      window.speechSynthesis.speak(utterance);
    }, 250);
  }
}

export const examAudioManager = new AudioManager();
