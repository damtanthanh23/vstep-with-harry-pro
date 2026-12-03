import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Mic,
  Square,
  CheckCircle2,
  Sparkles,
  ChevronRight,
  Clock,
  Volume2,
  Trash2,
  Languages,
  Info,
  Play,
  RotateCcw,
  Wand2,
  Loader2,
  Check,
  Copy,
  AlertTriangle,
} from 'lucide-react';
import {
  SpeakingTask,
  SpeakingSubmission,
  SAMPLE_VSTEP_SPEAKING_TASKS,
} from '../types/speaking';
import {
  persistSpeakingAudioBlob,
  resolvePlayableAudioUrl,
} from '../utils/audioStorageService';
import { examAudioManager } from '../utils/audioManager';
import { useAuth } from '../context/AuthContext';
import { formatAiErrorMessage, parseAiResponseError } from '../utils/aiErrorHelper';
import { aiFetch, isAiTimeoutError } from '../utils/aiFetch';
import { getVstepCefrEstimate, VstepCefrEstimate } from '../../shared/writingWordCap';

interface InStageSpeakingCoachResult {
  overallBand10: number;
  cefrEstimate: VstepCefrEstimate | string;
  criteria: {
    taskFulfillment: number;
    organization: number;
    vocabulary: number;
    grammar: number;
  };
  summaryVi: string;
  sentenceCorrections: Array<{
    original: string;
    improved: string;
    reasonVi: string;
  }>;
  upgradedSample: string;
}

interface SpeakingSectionStageProps {
  tasks?: SpeakingTask[];
  submission: SpeakingSubmission;
  activePartIndex?: 0 | 1 | 2;
  onPartIndexChange?: (idx: 0 | 1 | 2) => void;
  isReviewMode?: boolean;
  isPracticeMode?: boolean;
  mode?: 'exam' | 'practice';
  selectedParts?: string[];
  onChange: (submission: SpeakingSubmission) => void;
  onProceedToSubmit?: () => void;
  onProceedToReview?: () => void;
}

export const SpeakingSectionStage: React.FC<SpeakingSectionStageProps> = ({
  tasks = SAMPLE_VSTEP_SPEAKING_TASKS,
  submission,
  activePartIndex: controlledIndex,
  onPartIndexChange,
  isReviewMode = false,
  isPracticeMode = false,
  mode = isPracticeMode ? 'practice' : 'exam',
  selectedParts,
  onChange,
  onProceedToSubmit,
  onProceedToReview,
}) => {
  const { userProfile } = useAuth();
  const handleProceed = onProceedToSubmit || onProceedToReview || (() => {});
  const visiblePartIndices = useMemo<Array<0 | 1 | 2>>(() => {
    if ((mode === 'practice' || isPracticeMode) && selectedParts && selectedParts.length > 0) {
      const filtered: Array<0 | 1 | 2> = [];
      if (selectedParts.includes('S1')) filtered.push(0);
      if (selectedParts.includes('S2')) filtered.push(1);
      if (selectedParts.includes('S3')) filtered.push(2);
      if (filtered.length > 0) return filtered;
    }
    return [0, 1, 2];
  }, [mode, isPracticeMode, selectedParts]);

  const [internalPartIndex, setInternalPartIndex] = useState<0 | 1 | 2>(
    () => visiblePartIndices[0] ?? 0
  );
  const [showSampleAnswer, setShowSampleAnswer] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);

  // In-Stage AI Speaking Coach state (per part index 0 | 1 | 2)
  const [coachResultByPart, setCoachResultByPart] = useState<
    Record<number, InStageSpeakingCoachResult | null>
  >({});
  const [isCoaching, setIsCoaching] = useState<boolean>(false);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [confirmUnderMinWords, setConfirmUnderMinWords] = useState<boolean>(false);
  const [appliedCorrections, setAppliedCorrections] = useState<Record<string, boolean>>({});
  const [copiedUpgradedSample, setCopiedUpgradedSample] = useState<boolean>(false);

  // Recording & Speech-to-Text state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [sttSupported, setSttSupported] = useState(true);
  const [micError, setMicError] = useState<string | null>(null);

  // VSTEP Part Prep / Speak Timer & Auto Exam Flow
  const [timerPhase, setTimerPhase] = useState<'idle' | 'prep' | 'speak'>('idle');
  const [phaseSecondsLeft, setPhaseSecondsLeft] = useState<number>(0);
  const [autoRecordOnSpeak, setAutoRecordOnSpeak] = useState<boolean>(true);
  const [soundBeepEnabled, setSoundBeepEnabled] = useState<boolean>(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<any>(null);
  const recordIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const submissionRef = useRef<SpeakingSubmission>(submission);
  const onChangeRef = useRef(onChange);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coachAbortRef = useRef<AbortController | null>(null);

  // Local controlled text state for Parts 1-3 so typing never drops keystrokes or triggers update loops
  const [localTexts, setLocalTexts] = useState<[string, string, string]>([
    submission.part1Text || '',
    submission.part2Text || '',
    submission.part3Text || '',
  ]);
  const localTextsRef = useRef<[string, string, string]>([
    submission.part1Text || '',
    submission.part2Text || '',
    submission.part3Text || '',
  ]);
  const lastEmittedTextsRef = useRef<[string, string, string]>([
    submission.part1Text || '',
    submission.part2Text || '',
    submission.part3Text || '',
  ]);

  submissionRef.current = submission;
  onChangeRef.current = onChange;

  const countWords = useCallback((text: string): number => {
    return text
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0).length;
  }, []);

  // Sync from parent ONLY when external prop genuinely differs from last emitted local text
  useEffect(() => {
    const incoming: [string, string, string] = [
      submission.part1Text || '',
      submission.part2Text || '',
      submission.part3Text || '',
    ];
    let changed = false;
    const nextLocal: [string, string, string] = [...localTextsRef.current];
    for (let i = 0; i < 3; i++) {
      if (incoming[i] !== lastEmittedTextsRef.current[i]) {
        lastEmittedTextsRef.current[i] = incoming[i];
        nextLocal[i] = incoming[i];
        changed = true;
      }
    }
    if (changed) {
      localTextsRef.current = nextLocal;
      setLocalTexts(nextLocal);
    }
  }, [submission.part1Text, submission.part2Text, submission.part3Text]);

  const flushTextToParent = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const [p1, p2, p3] = localTextsRef.current;
    const [e1, e2, e3] = lastEmittedTextsRef.current;
    if (p1 === e1 && p2 === e2 && p3 === e3) return;
    lastEmittedTextsRef.current = [p1, p2, p3];
    const latest = submissionRef.current;
    const updated: SpeakingSubmission = {
      ...latest,
      part1Text: p1,
      part1WordCount: countWords(p1),
      part2Text: p2,
      part2WordCount: countWords(p2),
      part3Text: p3,
      part3WordCount: countWords(p3),
    };
    submissionRef.current = updated;
    onChangeRef.current(updated);
  }, [countWords]);

  const playExamBeep = (type: 'tick' | 'start_record' | 'stop_record') => {
    if (!soundBeepEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      if (type === 'tick') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.12);
      } else if (type === 'start_record') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1046.5, now); // C6 official exam room start beep
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.start(now);
        osc.stop(now + 0.5);
      } else {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(784, now);
        osc.frequency.setValueAtTime(587.33, now + 0.18);
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.start(now);
        osc.stop(now + 0.42);
      }
      setTimeout(() => {
        ctx.close().catch(() => {});
      }, 650);
    } catch {
      // Ignore Web Audio API restrictions
    }
  };

  const rawActivePartIndex =
    controlledIndex !== undefined ? controlledIndex : internalPartIndex;
  const activePartIndex: 0 | 1 | 2 = visiblePartIndices.includes(rawActivePartIndex)
    ? rawActivePartIndex
    : visiblePartIndices[0];
  const activePartIndexRef = useRef<0 | 1 | 2>(activePartIndex);
  activePartIndexRef.current = activePartIndex;

  useEffect(() => {
    if (!visiblePartIndices.includes(rawActivePartIndex)) {
      const fallbackIdx = visiblePartIndices[0];
      setInternalPartIndex(fallbackIdx);
      onPartIndexChange?.(fallbackIdx);
    }
  }, [visiblePartIndices, rawActivePartIndex, onPartIndexChange]);

  const setActivePartIndex = (idx: 0 | 1 | 2) => {
    flushTextToParent();
    if (isRecording) {
      stopRecordingSession();
    }
    setTimerPhase('idle');
    setCoachError(null);
    setInternalPartIndex(idx);
    onPartIndexChange?.(idx);
  };

  const activeTasks =
    tasks && tasks.length >= 3 ? tasks : SAMPLE_VSTEP_SPEAKING_TASKS;
  const task = activeTasks[activePartIndex] || activeTasks[0];
  const activeCoachResult = coachResultByPart[activePartIndex] || null;

  const currentText = localTexts[activePartIndex] || '';

  const localWordCounts = useMemo(
    () => [
      countWords(localTexts[0]),
      countWords(localTexts[1]),
      countWords(localTexts[2]),
    ],
    [localTexts, countWords]
  );

  const currentWordCount = localWordCounts[activePartIndex] || 0;

  const currentAudioUrl =
    activePartIndex === 0
      ? submission.part1AudioUrl
      : activePartIndex === 1
      ? submission.part2AudioUrl
      : submission.part3AudioUrl;

  const currentAudioDataUrl =
    activePartIndex === 0
      ? submission.part1AudioDataUrl
      : activePartIndex === 1
      ? submission.part2AudioDataUrl
      : submission.part3AudioDataUrl;

  const [resolvedAudioSrc, setResolvedAudioSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const rawSource = currentAudioUrl || currentAudioDataUrl || '';
    if (!rawSource) {
      setResolvedAudioSrc((prev) => (prev === null ? prev : null));
      return;
    }
    resolvePlayableAudioUrl(rawSource).then((playable) => {
      if (!cancelled) {
        const nextVal = playable || rawSource;
        setResolvedAudioSrc((prev) => (prev === nextVal ? prev : nextVal));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activePartIndex, currentAudioUrl, currentAudioDataUrl]);

  const currentDurationSec =
    activePartIndex === 0
      ? submission.part1DurationSec
      : activePartIndex === 1
      ? submission.part2DurationSec
      : submission.part3DurationSec;

  const handleLocalTextChange = (newText: string, immediate = false) => {
    if (isReviewMode) return;
    const partIdx = activePartIndexRef.current;
    const nextTuple: [string, string, string] = [...localTextsRef.current];
    nextTuple[partIdx] = newText;
    localTextsRef.current = nextTuple;
    setLocalTexts(nextTuple);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (immediate) {
      flushTextToParent();
    } else {
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        flushTextToParent();
      }, 500);
    }
  };

  const updateCurrentPartSubmission = (
    partial: Partial<{
      text: string;
      audioUrl: string | undefined;
      audioDataUrl: string | undefined;
      durationSec: number;
    }>,
    targetPartIndex?: 0 | 1 | 2
  ) => {
    const partIdx = targetPartIndex !== undefined ? targetPartIndex : activePartIndexRef.current;
    const latest = submissionRef.current;
    const nextText =
      partial.text !== undefined ? partial.text : localTextsRef.current[partIdx];
    const nextTuple: [string, string, string] = [...localTextsRef.current];
    nextTuple[partIdx] = nextText;
    localTextsRef.current = nextTuple;
    lastEmittedTextsRef.current = [...nextTuple];
    setLocalTexts(nextTuple);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const nextWords = countWords(nextText);
    const curAudioUrl =
      partIdx === 0
        ? latest.part1AudioUrl
        : partIdx === 1
        ? latest.part2AudioUrl
        : latest.part3AudioUrl;
    const curAudioDataUrl =
      partIdx === 0
        ? latest.part1AudioDataUrl
        : partIdx === 1
        ? latest.part2AudioDataUrl
        : latest.part3AudioDataUrl;
    const curDur =
      partIdx === 0
        ? latest.part1DurationSec
        : partIdx === 1
        ? latest.part2DurationSec
        : latest.part3DurationSec;

    const nextAudio = 'audioUrl' in partial ? partial.audioUrl : curAudioUrl;
    const nextAudioDataUrl =
      'audioDataUrl' in partial ? partial.audioDataUrl : curAudioDataUrl;
    const nextDur =
      partial.durationSec !== undefined ? partial.durationSec : curDur || 0;

    let updated: SpeakingSubmission;
    if (partIdx === 0) {
      updated = {
        ...latest,
        part1Text: nextText,
        part1WordCount: nextWords,
        part1AudioUrl: nextAudio,
        part1AudioDataUrl: nextAudioDataUrl,
        part1DurationSec: nextDur,
      };
    } else if (partIdx === 1) {
      updated = {
        ...latest,
        part2Text: nextText,
        part2WordCount: nextWords,
        part2AudioUrl: nextAudio,
        part2AudioDataUrl: nextAudioDataUrl,
        part2DurationSec: nextDur,
      };
    } else {
      updated = {
        ...latest,
        part3Text: nextText,
        part3WordCount: nextWords,
        part3AudioUrl: nextAudio,
        part3AudioDataUrl: nextAudioDataUrl,
        part3DurationSec: nextDur,
      };
    }
    submissionRef.current = updated;
    onChangeRef.current(updated);
  };

  // Phase countdown timer (Prep 1m / Speak 3-4m) with Exam Beep & Auto-Recording (no nested setState inside updater)
  useEffect(() => {
    if (timerPhase === 'idle') return;
    const interval = setInterval(() => {
      setPhaseSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [timerPhase]);

  useEffect(() => {
    if (timerPhase === 'idle') return;
    if (phaseSecondsLeft >= 1 && phaseSecondsLeft <= 3) {
      playExamBeep('tick');
    } else if (phaseSecondsLeft === 0) {
      if (timerPhase === 'prep') {
        playExamBeep('start_record');
        setTimerPhase('speak');
        setPhaseSecondsLeft(task.speakSeconds || 180);
        if (autoRecordOnSpeak && !isRecording && !isReviewMode) {
          setTimeout(() => {
            startRecordingSession();
          }, 120);
        }
      } else if (timerPhase === 'speak') {
        playExamBeep('stop_record');
        setTimerPhase('idle');
        if (isRecording) {
          setTimeout(() => {
            stopRecordingSession();
          }, 80);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseSecondsLeft, timerPhase]);

  // Cleanup on unmount
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSttSupported(false);
    }
    return () => {
      flushTextToParent();
      coachAbortRef.current?.abort();
      stopRecordingSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startRecordingSession = async () => {
    if (isReviewMode) return;
    setMicError(null);
    const recordingPartIndex: 0 | 1 | 2 = activePartIndexRef.current;
    const recordingPartNumber = (recordingPartIndex + 1) as 1 | 2 | 3;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      let recorderOptions: MediaRecorderOptions | undefined = undefined;
      if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
        if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
          recorderOptions = { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 24000 };
        } else if (MediaRecorder.isTypeSupported('audio/webm')) {
          recorderOptions = { mimeType: 'audio/webm', audioBitsPerSecond: 24000 };
        } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
          recorderOptions = { mimeType: 'audio/mp4', audioBitsPerSecond: 24000 };
        }
      }
      const mediaRecorder = recorderOptions
        ? new MediaRecorder(stream, recorderOptions)
        : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      let elapsed = 0;
      setRecordingSeconds(0);
      if (recordIntervalRef.current) clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = setInterval(() => {
        elapsed += 1;
        setRecordingSeconds(elapsed);
      }, 1000);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordIntervalRef.current) {
          clearInterval(recordIntervalRef.current);
          recordIntervalRef.current = null;
        }
        if (audioChunksRef.current.length > 0) {
          const mimeType = mediaRecorder.mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          const { playableUrl, persistentDataUrl } = await persistSpeakingAudioBlob(
            blob,
            recordingPartNumber
          );
          updateCurrentPartSubmission(
            {
              audioUrl: playableUrl,
              audioDataUrl: persistentDataUrl,
              durationSec: Math.max(1, elapsed),
            },
            recordingPartIndex
          );
        }
      };

      mediaRecorder.start();
      setIsRecording(true);

      // Start Web Speech API live Speech-to-Text if available
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;
      if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        recognition.lang = 'en-US';
        recognition.continuous = true;
        recognition.interimResults = false;

        recognition.onresult = (event: any) => {
          let newTranscript = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) {
              newTranscript += event.results[i][0].transcript + ' ';
            }
          }
          if (newTranscript.trim()) {
            const currentVal = localTextsRef.current[recordingPartIndex] || '';
            const combined = (currentVal ? currentVal.trim() + ' ' : '') + newTranscript.trim();
            updateCurrentPartSubmission({ text: combined }, recordingPartIndex);
          }
        };

        recognition.onerror = () => {
          // Keep audio recording running even if STT encounters a pause
        };

        try {
          recognition.start();
          speechRecRef.current = recognition;
        } catch {
          // Ignore duplicate start
        }
      }
    } catch (err) {
      console.warn('Microphone access error:', err);
      setMicError(
        'Không thể truy cập Micro. Vui lòng cấp quyền Micro trên trình duyệt hoặc nhập trực tiếp câu trả lời vào khung văn bản bên dưới.'
      );
      setIsRecording(false);
    }
  };

  const stopRecordingSession = () => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
    setIsRecording(false);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const partSubtitleLabel =
    task.partNumber === 1
      ? "Social Interaction (3')"
      : task.partNumber === 2
      ? "Solution Discussion (4')"
      : "Topic Development (5')";

  const targetMinWords =
    task.partNumber === 1 ? 50 : task.partNumber === 2 ? 80 : 110;

  const runSpeakingAiCoach = async (forceUnderMinWords: boolean = false) => {
    if (isCoaching) return;
    flushTextToParent();
    const trimmed = currentText.trim();
    const words = countWords(trimmed);
    if (words < 6) {
      setConfirmUnderMinWords(false);
      setCoachError(
        'Bạn vui lòng ghi âm hoặc nhập tối thiểu 6 từ tiếng Anh trước khi bấm Chấm thử & Nâng Band AI.'
      );
      return;
    }
    if (words < targetMinWords && !forceUnderMinWords) {
      setCoachError(null);
      setConfirmUnderMinWords(true);
      return;
    }
    setConfirmUnderMinWords(false);
    setIsCoaching(true);
    setCoachError(null);
    coachAbortRef.current?.abort();
    const controller = new AbortController();
    coachAbortRef.current = controller;

    try {
      let promptSummary = task.title || `Speaking Part ${task.partNumber}`;
      if (task.partNumber === 1 && task.topicClusters) {
        promptSummary = task.topicClusters
          .map((c) => `${c.topicTitle}: ${(c.questions || []).join(' ')}`)
          .join('\n');
      } else if (task.partNumber === 2) {
        promptSummary = `${task.situation || ''}\nOptions: ${(task.options || []).join(', ')}`;
      } else if (task.partNumber === 3) {
        promptSummary = `${task.topicStatement || ''}\nMind-map: ${(task.mindMap?.nodes || []).join(', ')}\nFollow-up: ${(task.followUpQuestions || []).join(' ')}`;
      }

      const response = await aiFetch('/api/ai/coach-speaking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          partNumber: task.partNumber,
          promptText: promptSummary,
          studentText: trimmed,
          targetMinWords,
          sampleAnswer: task.sampleAnswer || '',
        }),
      });
      if (!response.ok) {
        const msg = await parseAiResponseError(
          response,
          userProfile?.role,
          'Máy chủ chấm AI Speaking tạm thời bận.'
        );
        throw new Error(msg);
      }
      const data: InStageSpeakingCoachResult = await response.json();
      setCoachResultByPart((prev) => ({
        ...prev,
        [activePartIndex]: data,
      }));
    } catch (err: any) {
      if (isAiTimeoutError(err)) {
        setCoachError(formatAiErrorMessage({ error: err, role: userProfile?.role, isTimeout: true }));
      } else if (err?.name === 'AbortError') {
        // Superseded by a newer coach request or unmount — stay silent
      } else {
        setCoachError(
          err?.message ||
            formatAiErrorMessage({ error: err, role: userProfile?.role, isNetworkError: true })
        );
      }
    } finally {
      if (coachAbortRef.current === controller) {
        coachAbortRef.current = null;
      }
      setIsCoaching(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
      {/* Official VSTEP Speaking Paper Header Banner */}
      <div className="mb-6 rounded-3xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-5 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="text-center sm:text-left">
          <div className="inline-block rounded-2xl bg-[#FFDFE0] dark:bg-rose-950/60 border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] px-6 py-1.5 mb-2">
            <h2 className="text-xl sm:text-2xl font-black tracking-[0.15em] text-[#EA2B2B] dark:text-rose-200 uppercase">
              SPEAKING
            </h2>
          </div>
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 text-xs font-black text-[#4B4B4B] dark:text-slate-300">
            <span>
              Time allotted:{' '}
              {visiblePartIndices.reduce<number>(
                (sum, pIdx) =>
                  sum +
                  (activeTasks[pIdx]?.durationMinutes ||
                    (pIdx === 0 ? 3 : pIdx === 1 ? 4 : 5)),
                0
              )}{' '}
              minutes
            </span>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span>
              Number of {visiblePartIndices.length === 1 ? 'part' : 'parts'}:{' '}
              {visiblePartIndices.length}
            </span>
          </div>
        </div>

        {/* Part 1 / Part 2 / Part 3 Selector Tabs */}
        <div className="flex flex-col sm:items-end gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            {visiblePartIndices.map((pIdx) => {
              const t = activeTasks[pIdx] || activeTasks[0];
              const words = localWordCounts[pIdx] || 0;
              const hasAudio =
                pIdx === 0
                  ? Boolean(submission.part1AudioUrl || submission.part1AudioDataUrl)
                  : pIdx === 1
                  ? Boolean(submission.part2AudioUrl || submission.part2AudioDataUrl)
                  : Boolean(submission.part3AudioUrl || submission.part3AudioDataUrl);
              const done = words > 0 || hasAudio;

              return (
                <button
                  key={t.id || pIdx}
                  type="button"
                  onClick={() => setActivePartIndex(pIdx)}
                  className={`flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-black transition-all cursor-pointer ${
                    activePartIndex === pIdx
                      ? 'btn-duo-red'
                      : 'btn-duo-white text-[#4B4B4B] dark:text-slate-200'
                  }`}
                >
                  <span>
                    Part {t.partNumber} ({t.durationMinutes}&apos;)
                  </span>
                  {done && (
                    <CheckCircle2
                      className={`h-4 w-4 ${
                        activePartIndex === pIdx ? 'text-white' : 'text-[#58CC02]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#777777] dark:text-slate-400">
            <Info className="h-3.5 w-3.5 text-[#FF4B4B]" />
            <span>
              Chấm tự động thang 10 VSTEP (Grammar · Vocabulary · Pronunciation · Fluency · Discourse)
            </span>
          </div>
        </div>
      </div>

      {/* Main Two-Column Arena */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Authentic VSTEP Speaking Paper Prompt & Mind-Map Diagram */}
        <div className="lg:col-span-6 rounded-3xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-800 bg-[#FCFDFD] dark:bg-slate-900 p-6 shadow-xs space-y-5">
          {/* Official VSTEP Book Part Pill Header */}
          <div className="flex items-center justify-center sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="inline-flex items-center">
              <div className="flex items-center rounded-l-full border-2 border-slate-700 bg-white dark:bg-slate-800 pl-3.5 pr-2 py-1 text-xs font-black tracking-wider text-slate-900 dark:text-white uppercase">
                PART
              </div>
              <div className="-ml-2 z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#EA2B2B] bg-[#FF4B4B] text-white font-black text-sm shadow-xs">
                {task.partNumber}
              </div>
              <div className="-ml-2 flex items-center rounded-r-full bg-slate-800 pl-4 pr-4 py-1 text-xs font-bold text-white shadow-xs">
                {partSubtitleLabel}
              </div>
            </div>

            {task.vietnameseTranslation && (
              <button
                type="button"
                onClick={() => setShowTranslation((prev) => !prev)}
                className="btn-duo-white hidden sm:inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-black cursor-pointer"
              >
                <Languages className="h-3.5 w-3.5 text-[#1CB0F6]" />
                <span>{showTranslation ? 'Ẩn dịch đề' : 'Dịch đề bài'}</span>
              </button>
            )}
          </div>

          {/* PART 1: Social Interaction (2 Topic Clusters) */}
          {task.partNumber === 1 && (
            <div className="space-y-5 font-serif text-slate-900 dark:text-slate-100">
              {(task.topicClusters || []).map((cluster, cIdx) => (
                <div
                  key={cIdx}
                  className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-800/60 p-4 space-y-2.5 shadow-2xs"
                >
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {cluster.topicTitle}
                  </h3>
                  <ul className="space-y-2 pl-2 text-sm text-slate-800 dark:text-slate-200">
                    {(cluster.questions || [])
                      .filter((q) => q.trim().length > 0)
                      .map((q, qIdx) => (
                        <li key={qIdx} className="flex items-start gap-2.5 leading-relaxed">
                          <span className="font-bold text-slate-500 select-none">-</span>
                          <span>{q}</span>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* PART 2: Solution Discussion (Situation + 3 Options) */}
          {task.partNumber === 2 && (
            <div className="space-y-4 font-serif text-slate-900 dark:text-slate-100">
              <div className="rounded-2xl border-2 border-dashed border-slate-400 dark:border-slate-600 bg-slate-50/90 dark:bg-slate-800/70 p-5 text-sm leading-relaxed">
                <span className="font-black underline mr-1.5">Situation:</span>
                <span>{task.situation}</span>
              </div>

              {task.options && task.options.some((o) => o.trim().length > 0) && (
                <div className="space-y-2 font-sans">
                  <div className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Ba phương án thảo luận (Three suggested options):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {task.options
                      .filter((o) => o.trim().length > 0)
                      .map((opt, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl border-2 border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 text-center"
                        >
                          <span className="block text-xs font-black uppercase text-emerald-700 dark:text-emerald-400">
                            Option {idx + 1}
                          </span>
                          <span className="mt-0.5 block text-xs font-black text-slate-900 dark:text-white">
                            {opt}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PART 3: Topic Development + Authentic VSTEP Mind-Map Diagram + Follow-up Questions */}
          {task.partNumber === 3 && (
            <div className="space-y-5 font-serif text-slate-900 dark:text-slate-100">
              {/* Topic Statement */}
              <div className="text-base sm:text-lg text-slate-900 dark:text-white">
                <span className="font-black">Topic: </span>
                <span className="font-medium">{task.topicStatement}</span>
              </div>

              {/* Authentic VSTEP Mind-Map Diagram matching uploaded textbook scan */}
              {task.mindMap && (
                <div className="rounded-3xl border-2 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4 sm:p-6 font-sans shadow-inner">
                  {/* Top Row: Left Node — Horizontal Line — Central Node — Horizontal Line — Right Node */}
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-0">
                    {/* Left Branch Node (Node 0) */}
                    <div className="w-full sm:w-44 min-h-[64px] flex items-center justify-center rounded-2xl border-2 border-slate-400 dark:border-slate-500 bg-[#F8FAF5] dark:bg-slate-800 px-3.5 py-2.5 text-center text-xs sm:text-sm font-bold text-slate-900 dark:text-white shadow-2xs">
                      {task.mindMap.nodes[0] || 'Idea 1'}
                    </div>

                    {/* Connector Line */}
                    <div className="h-5 w-0.5 sm:h-0.5 sm:w-8 bg-slate-700 dark:bg-slate-400 shrink-0" />

                    {/* Central Topic Box */}
                    <div className="w-full sm:w-48 min-h-[68px] flex items-center justify-center rounded-2xl border-2 border-slate-700 dark:border-emerald-400 bg-[#F1F6EC] dark:bg-emerald-950/70 px-4 py-3 text-center text-sm sm:text-base font-black text-slate-950 dark:text-lime-200 shadow-xs">
                      {task.mindMap.centralIdea || task.mindMap.centerTopic || 'Central Topic'}
                    </div>

                    {/* Connector Line */}
                    <div className="h-5 w-0.5 sm:h-0.5 sm:w-8 bg-slate-700 dark:bg-slate-400 shrink-0" />

                    {/* Right Branch Node (Node 1) */}
                    <div className="w-full sm:w-44 min-h-[64px] flex items-center justify-center rounded-2xl border-2 border-slate-400 dark:border-slate-500 bg-[#F8FAF5] dark:bg-slate-800 px-3.5 py-2.5 text-center text-xs sm:text-sm font-bold text-slate-900 dark:text-white shadow-2xs">
                      {task.mindMap.nodes[1] || 'Idea 2'}
                    </div>
                  </div>

                  {/* Bottom Branch Node(s) connected vertically from the Central Topic Box */}
                  {task.mindMap.nodes.length >= 3 && (
                    <div className="flex flex-col items-center justify-center">
                      <div className="h-6 w-0.5 bg-slate-700 dark:bg-slate-400" />
                      <div className="flex flex-wrap items-center justify-center gap-4">
                        <div className="w-full sm:w-48 min-h-[64px] flex items-center justify-center rounded-2xl border-2 border-slate-400 dark:border-slate-500 bg-[#F8FAF5] dark:bg-slate-800 px-4 py-2.5 text-center text-xs sm:text-sm font-bold text-slate-900 dark:text-white shadow-2xs">
                          {task.mindMap.nodes[2] || 'Idea 3'}
                        </div>
                        {task.mindMap.nodes[3] && task.mindMap.nodes[3].trim().length > 0 && (
                          <div className="w-full sm:w-44 min-h-[64px] flex items-center justify-center rounded-2xl border-2 border-dashed border-slate-400 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5 text-center text-xs font-bold italic text-slate-600 dark:text-slate-300">
                            {task.mindMap.nodes[3]}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Follow-up Discussion Questions */}
              {task.followUpQuestions &&
                task.followUpQuestions.some((q) => q.trim().length > 0) && (
                  <div className="space-y-2.5 pt-1">
                    <ul className="space-y-2.5 pl-2 text-sm text-slate-800 dark:text-slate-200">
                      {task.followUpQuestions
                        .filter((q) => q.trim().length > 0)
                        .map((fq, idx) => (
                          <li key={idx} className="flex items-start gap-2.5 leading-relaxed">
                            <span className="font-bold text-slate-500 select-none">-</span>
                            <span>{fq}</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
            </div>
          )}

          {/* Vietnamese Translation Box */}
          {showTranslation && task.vietnameseTranslation && (
            <div className="rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 p-4 text-xs text-sky-950 dark:text-sky-200 whitespace-pre-line leading-relaxed">
              <div className="font-black uppercase tracking-wider text-[11px] text-sky-700 dark:text-sky-300 mb-1">
                Bản dịch tiếng Việt đề Speaking Part {task.partNumber}:
              </div>
              {task.vietnameseTranslation}
            </div>
          )}

          {/* Sample Answer Toggle in Practice Mode & Review Mode */}
          {(isReviewMode || mode === 'practice') && task.sampleAnswer && (
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSampleAnswer((prev) => !prev)}
                className="w-full inline-flex items-center justify-between rounded-2xl border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] bg-[#FFDFE0]/65 dark:bg-rose-950/40 px-4 py-2.5 text-xs font-black text-[#EA2B2B] dark:text-rose-200 hover:bg-[#FFDFE0] active:border-b-2 active:translate-y-0.5 transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#FF4B4B]" />
                  <span>
                    {showSampleAnswer
                      ? 'Ẩn bài nói mẫu'
                      : `Xem bài nói mẫu Part ${task.partNumber} chuẩn B2–C1 (Sample Answer)`}
                  </span>
                </span>
                <span className="text-[11px] font-black text-[#EA2B2B] dark:text-rose-300 underline">
                  {showSampleAnswer ? 'Thu gọn' : 'Bấm để xem'}
                </span>
              </button>

              {showSampleAnswer && (
                <div className="rounded-2xl border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] bg-[#FFDFE0]/35 dark:bg-rose-950/60 p-4 text-xs text-slate-900 dark:text-rose-100 space-y-2 shadow-xs">
                  <div className="flex items-center justify-between font-black text-[#EA2B2B] dark:text-rose-300 uppercase tracking-wider text-[11px]">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-[#FF4B4B]" />
                      Bài nói mẫu gợi ý chuẩn VSTEP Part {task.partNumber}
                    </span>
                    <span className="rounded-md bg-[#FF4B4B]/20 px-2 py-0.5 text-xs font-mono text-[#EA2B2B]">
                      B2 – C1 Band
                    </span>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed font-medium bg-white/90 dark:bg-slate-900/70 p-3.5 rounded-xl border border-[#FF4B4B]">
                    {task.sampleAnswer}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Interactive Recording Studio + Speech-to-Text + Text Input */}
        <div className="lg:col-span-6 rounded-3xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            {/* Studio Header & VSTEP Countdown Timers */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFDFE0] dark:bg-rose-950 text-[#FF4B4B] border-2 border-[#FF4B4B] border-b-3 border-b-[#EA2B2B]">
                  <Mic className="h-4 w-4" />
                </div>
                <div>
                  <span className="block text-xs font-black text-slate-900 dark:text-white">
                    Phòng thu Speaking Part {task.partNumber} (Micro + Speech-to-Text)
                  </span>
                  <span className="block text-[11px] font-bold text-[#777777] dark:text-slate-400">
                    Thu âm giọng nói kết hợp chuyển giọng nói thành văn bản để chấm tự động
                  </span>
                </div>
              </div>

              <span
                className={`rounded-xl px-3 py-1 font-mono text-xs font-black border-2 border-b-3 ${
                  currentWordCount >= targetMinWords || Boolean(currentAudioUrl)
                    ? 'bg-[#D7FFB8] text-[#2B6600] border-[#58CC02] border-b-[#46A302]'
                    : 'bg-[#FFF4E5] text-[#E58700] border-[#FF9600] border-b-[#E58700]'
                }`}
              >
                {currentWordCount} / khuyến nghị ≥{targetMinWords} từ
              </span>
            </div>

            {/* VSTEP Preparation (1m) & Speaking (3-4m) Timer Bar */}
            {!isReviewMode && (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-700 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-black text-slate-700 dark:text-slate-200">
                    <Clock className="h-4 w-4 text-[#1CB0F6] shrink-0" />
                    {timerPhase === 'idle' ? (
                      <span>
                        Đồng hồ chuẩn phòng thi:{' '}
                        {task.prepSeconds > 0
                          ? `1 phút chuẩn bị → Tiếng Bíp → ${Math.round(task.speakSeconds / 60)} phút thu âm`
                          : `${task.durationMinutes} phút trả lời trực tiếp`}
                      </span>
                    ) : (
                      <span
                        className={`font-mono tabular-nums font-black text-sm px-2.5 py-0.5 rounded-lg ${
                          timerPhase === 'prep'
                            ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300'
                            : 'bg-rose-100 dark:bg-rose-950/80 text-[#EA2B2B] dark:text-rose-300'
                        }`}
                      >
                        {timerPhase === 'prep'
                          ? `⏳ Chuẩn bị dàn ý: ${formatTimer(phaseSecondsLeft)}`
                          : `🎙️ Trình bày bài nói: ${formatTimer(phaseSecondsLeft)}`}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {task.prepSeconds > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAutoRecordOnSpeak(true);
                          setTimerPhase('prep');
                          setPhaseSecondsLeft(task.prepSeconds);
                        }}
                        className="btn-duo-orange rounded-xl px-3 py-1.5 text-[11px] font-black cursor-pointer inline-flex items-center gap-1"
                        title="Đếm ngược 1 phút chuẩn bị, phát tiếng bíp và tự động bật Micro thu âm bài nói"
                      >
                        <Play className="h-3 w-3 fill-white" />
                        <span>Thi tự động (1&apos; Chuẩn bị → Tự thu âm)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        playExamBeep('start_record');
                        setTimerPhase('speak');
                        setPhaseSecondsLeft(task.speakSeconds || 180);
                        if (autoRecordOnSpeak && !isRecording) {
                          startRecordingSession();
                        }
                      }}
                      className="btn-duo-blue rounded-xl px-3 py-1.5 text-[11px] font-black cursor-pointer inline-flex items-center gap-1"
                    >
                      <Play className="h-3 w-3 fill-white" />
                      <span>Bấm giờ Nói ({Math.round((task.speakSeconds || 180) / 60)}&apos;)</span>
                    </button>
                    {timerPhase !== 'idle' && (
                      <button
                        type="button"
                        onClick={() => setTimerPhase('idle')}
                        className="btn-duo-white rounded-xl p-1.5 text-[11px] font-black cursor-pointer"
                        title="Đặt lại đồng hồ"
                       aria-label="Đặt lại đồng hồ">
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Auto-Record & Sound Beep Toggles */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoRecordOnSpeak}
                      onChange={(e) => setAutoRecordOnSpeak(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#58CC02]"
                    />
                    <span>Tự động bật/tắt Micro khi hết giờ chuẩn bị &amp; giờ nói</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={soundBeepEnabled}
                      onChange={(e) => setSoundBeepEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#1CB0F6]"
                    />
                    <span>Âm báo tiếng Bíp chuẩn phòng thi (3s cuối &amp; chuyển pha)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Microphone Record Button & Live Audio Player */}
            {!isReviewMode && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={startRecordingSession}
                    className="btn-duo-red flex-1 inline-flex items-center justify-center gap-2.5 rounded-2xl px-5 py-3.5 text-xs sm:text-sm font-black cursor-pointer"
                  >
                    <Mic className="h-4 w-4" />
                    <span>
                      Bắt đầu Ghi âm Giọng nói {sttSupported ? '& Speech-to-Text' : ''}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecordingSession}
                    className="flex-1 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 border-2 border-slate-700 border-b-4 border-b-black px-5 py-3.5 text-xs sm:text-sm font-black text-white shadow-md animate-pulse cursor-pointer"
                  >
                    <Square className="h-4 w-4 fill-[#FF4B4B] text-[#FF4B4B]" />
                    <span>
                      Đang thu âm ({formatTimer(recordingSeconds)}) — Bấm để Dừng &amp; Lưu
                    </span>
                  </button>
                )}
              </div>
            )}

            {micError && (
              <div className="rounded-2xl border-2 border-[#FF9600] border-b-4 border-b-[#E58700] bg-[#FFF4E5] p-3 text-xs font-bold text-amber-900">
                {micError}
              </div>
            )}

            {/* Recorded Audio Playback Bar */}
            {(resolvedAudioSrc || currentAudioUrl || currentAudioDataUrl) && (
              <div className="rounded-2xl border-2 border-[#58CC02] border-b-4 border-b-[#46A302] bg-[#D7FFB8]/50 dark:bg-emerald-950/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-black text-[#2B6600] dark:text-emerald-200">
                  <Volume2 className="h-4 w-4 text-[#58CC02] shrink-0" />
                  <span>
                    Bản ghi âm Part {task.partNumber}{' '}
                    {currentDurationSec ? `(${currentDurationSec}s)` : ''}
                  </span>
                  {currentAudioDataUrl && (
                    <span className="rounded-md bg-[#58CC02] px-2 py-0.5 text-xs font-black text-white">
                      Đã đồng bộ Cloud
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <audio
                    controls
                    src={resolvedAudioSrc || currentAudioUrl || currentAudioDataUrl}
                    className="h-9 w-full max-w-xs"
                  />
                  {!isReviewMode && (
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentPartSubmission({
                          audioUrl: undefined,
                          audioDataUrl: undefined,
                          durationSec: 0,
                        })
                      }
                      className="btn-duo-white rounded-xl p-2 text-[#FF4B4B] hover:bg-rose-50 cursor-pointer"
                      title="Xóa bản thu âm này"
                     aria-label="Xóa bản thu âm này">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Speech-to-Text Transcript & Manual Response Textarea */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
                  Nội dung bài nói (Tự động điền từ Giọng nói hoặc nhập/chỉnh sửa trực tiếp):
                </label>

                {!isReviewMode && (
                  <button
                    type="button"
                    onClick={() => runSpeakingAiCoach(false)}
                    disabled={isCoaching}
                    className="btn-duo-red inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black cursor-pointer disabled:opacity-60"
                    title="Chấm thử bài nói theo 4 tiêu chí VSTEP kèm sửa lỗi từng câu & bài nói mẫu nâng band"
                   aria-label="Chấm thử bài nói theo 4 tiêu chí VSTEP kèm sửa lỗi từng câu & bài nói mẫu nâng band">
                    {isCoaching ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>AI đang chấm, có thể mất 20–40 giây...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Chấm thử &amp; Nâng Band AI (4 Tiêu chí)</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <textarea
                rows={11}
                readOnly={isReviewMode}
                value={currentText}
                onChange={(e) => {
                  handleLocalTextChange(e.target.value, false);
                  if (confirmUnderMinWords) setConfirmUnderMinWords(false);
                }}
                onBlur={flushTextToParent}
                placeholder={
                  activePartIndex === 0
                    ? "Bấm 'Bắt đầu Ghi âm' và trả lời bằng tiếng Anh, hoặc nhập câu trả lời của bạn tại đây...\nVí dụ: In my free time, I enjoy reading books and jogging in the park because..."
                    : activePartIndex === 1
                    ? "Trình bày giải pháp bạn chọn và lý do không chọn 2 phương án còn lại...\nVí dụ: Among the three means of transport to Sapa, I think travelling by coach is the best choice because..."
                    : "Phát triển chủ đề theo sơ đồ tư duy (Mind-map) bên trái và trả lời 3 câu hỏi phụ...\nVí dụ: I strongly agree that travelling brings many benefits to our lives. First of all, it helps us relax..."
                }
                className="w-full rounded-2xl border-2 border-[#E5E5E5] border-b-4 border-b-[#CECECE] dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 p-4 font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-100 outline-hidden transition-all focus:border-[#FF4B4B] focus:bg-white dark:focus:bg-slate-900 resize-none"
              />

              {confirmUnderMinWords && !isCoaching && (
                <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 p-3 text-xs font-bold text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      Bài chưa đủ {targetMinWords} từ – VSTEP sẽ trừ điểm Task Fulfilment.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmUnderMinWords(false)}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-black cursor-pointer"
                    >
                      Nói thêm
                    </button>
                    <button
                      type="button"
                      onClick={() => runSpeakingAiCoach(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-black cursor-pointer"
                    >
                      Vẫn chấm
                    </button>
                  </div>
                </div>
              )}

              {coachError && (
                <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-3 text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 flex-wrap">
                  <span>{coachError}</span>
                  <button
                    type="button"
                    disabled={isCoaching}
                    onClick={() => runSpeakingAiCoach(true)}
                    className="shrink-0 rounded-xl border border-amber-400 dark:border-amber-600 bg-white dark:bg-amber-900/50 px-3 py-1 text-xs font-black text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    Thử lại
                  </button>
                </div>
              )}

              {/* In-Stage AI Speaking Coach Panel (4 Criteria + Sentence Upgrades + Upgraded B2-C1 Sample) */}
              {activeCoachResult && (
                <div className="mt-3 rounded-3xl border-2 border-[#FF4B4B] border-b-4 border-b-[#EA2B2B] bg-rose-50/50 dark:bg-rose-950/30 p-4 sm:p-5 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200/80 dark:border-rose-800/80 pb-3">
                    <div>
                      <span className="text-xs font-black uppercase tracking-wider text-[#EA2B2B] dark:text-rose-300 flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-[#FF4B4B]" />
                        KẾT QUẢ CHẤM THỬ AI — SPEAKING PART {task.partNumber}
                      </span>
                      <p className="mt-1 text-xs font-bold text-slate-700 dark:text-slate-200 leading-relaxed">
                        {activeCoachResult.summaryVi}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#FF4B4B] px-3.5 py-2 text-center">
                        <span className="block text-xs font-black uppercase text-slate-400">
                          Điểm dự kiến
                        </span>
                        <span className="font-mono text-lg font-black text-[#EA2B2B] dark:text-rose-300 tabular-nums">
                          {activeCoachResult.overallBand10.toFixed(1)}/10
                        </span>
                      </div>
                      {(() => {
                        const cefrLabel = getVstepCefrEstimate(activeCoachResult.overallBand10);
                        const isBelowB1 = activeCoachResult.overallBand10 < 4.0;
                        return (
                          <div
                            className={`rounded-2xl px-3.5 py-2 text-center ${
                              isBelowB1
                                ? 'bg-slate-700 text-white'
                                : 'bg-[#EA2B2B] text-white'
                            }`}
                          >
                            <span className="block text-xs font-black uppercase opacity-80">
                              Trình độ
                            </span>
                            <span
                              className={`font-mono font-black tabular-nums ${
                                isBelowB1 ? 'text-xs sm:text-sm' : 'text-lg'
                              }`}
                            >
                              {cefrLabel}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 4 Criteria Breakdown (/3.0 each) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      {
                        label: 'Task Fulfillment',
                        vi: 'Độ phủ ý & phát triển',
                        val: activeCoachResult.criteria.taskFulfillment,
                      },
                      {
                        label: 'Fluency & Coherence',
                        vi: 'Mạch lạc & từ nối',
                        val: activeCoachResult.criteria.organization,
                      },
                      {
                        label: 'Vocabulary',
                        vi: 'Từ vựng & Idioms',
                        val: activeCoachResult.criteria.vocabulary,
                      },
                      {
                        label: 'Grammar',
                        vi: 'Cấu trúc câu nói',
                        val: activeCoachResult.criteria.grammar,
                      },
                    ].map((c, idx) => (
                      <div
                        key={idx}
                        className="rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/80 p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[11px] font-black text-slate-700 dark:text-slate-200">
                          <span className="truncate">{c.label}</span>
                          <span className="font-mono text-[#EA2B2B] dark:text-rose-300 tabular-nums">
                            {c.val.toFixed(1)}/3.0
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#FF4B4B]"
                            style={{ width: `${Math.min(100, Math.round((c.val / 3) * 100))}%` }}
                          />
                        </div>
                        <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {c.vi}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Sentence-by-sentence corrections with 1-click Apply & TTS */}
                  {activeCoachResult.sentenceCorrections &&
                    activeCoachResult.sentenceCorrections.length > 0 && (
                      <div className="space-y-2.5">
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
                          Sửa lỗi từng câu &amp; Nâng cấp câu nói ({activeCoachResult.sentenceCorrections.length} gợi ý):
                        </h4>
                        <div className="space-y-2">
                          {activeCoachResult.sentenceCorrections.map((item, idx) => {
                            const corrKey = `spk-${activePartIndex}-${idx}-${item.improved.slice(0, 20)}`;
                            const isApplied = Boolean(appliedCorrections[corrKey]);

                            return (
                              <div
                                key={idx}
                                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                              >
                                <div className="text-xs space-y-1">
                                  <div className="text-rose-600 dark:text-rose-400 line-through font-medium">
                                    {item.original}
                                  </div>
                                  <div className="text-emerald-700 dark:text-emerald-300 font-black">
                                    → {item.improved}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                    💡 {item.reasonVi}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => examAudioManager.speakText(item.improved)}
                                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                                      title="Nghe phát âm mẫu câu nâng cấp"
                                    >
                                      <Volume2 className="h-3 w-3 text-[#1CB0F6]" />
                                      <span>Nghe phát âm</span>
                                    </button>
                                    {!isReviewMode && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const origTrim = item.original.trim();
                                          const impTrim = item.improved.trim();
                                          if (!impTrim) return;
                                          let nextTxt = currentText;
                                          if (origTrim && currentText.includes(origTrim)) {
                                            nextTxt = currentText.replace(origTrim, impTrim);
                                          } else {
                                            nextTxt = currentText.trim()
                                              ? `${currentText.trim()} ${impTrim}`
                                              : impTrim;
                                          }
                                          updateCurrentPartSubmission({ text: nextTxt });
                                          setAppliedCorrections((prev) => ({
                                            ...prev,
                                            [corrKey]: true,
                                          }));
                                        }}
                                        className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-black cursor-pointer transition-colors ${
                                          isApplied
                                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                                            : 'bg-[#EA2B2B] hover:bg-[#D12020] text-white'
                                        }`}
                                      >
                                        <Check className="h-3 w-3" />
                                        <span>
                                          {isApplied ? 'Đã áp dụng vào bài' : 'Áp dụng vào bài nói'}
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Upgraded Band B2-C1 Full Spoken Sample */}
                  {activeCoachResult.upgradedSample && (
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#FF4B4B] p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-[#EA2B2B] dark:text-rose-300 flex items-center gap-1.5">
                          <Sparkles className="h-4 w-4 text-[#FF4B4B]" />
                          <span>Bài nói mẫu nâng cấp chuẩn Band B2–C1:</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              examAudioManager.speakText(activeCoachResult.upgradedSample)
                            }
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1 text-[11px] font-black text-[#EA2B2B] dark:text-rose-200 hover:bg-rose-100 cursor-pointer"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>Nghe máy đọc mẫu B2–C1</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(activeCoachResult.upgradedSample)
                                .catch(() => {});
                              setCopiedUpgradedSample(true);
                              setTimeout(() => setCopiedUpgradedSample(false), 2000);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                           aria-label="Sao chép nội dung">
                            {copiedUpgradedSample ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Đã sao chép</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Sao chép</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <p className="whitespace-pre-line text-xs leading-relaxed font-medium text-slate-800 dark:text-slate-200 bg-rose-50/40 dark:bg-slate-800/70 p-3.5 rounded-xl border border-rose-100 dark:border-slate-700">
                        {activeCoachResult.upgradedSample}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Part Navigation Buttons */}
          {!isReviewMode && (() => {
            const currentPos = visiblePartIndices.indexOf(activePartIndex);
            const prevVisiblePart = currentPos > 0 ? visiblePartIndices[currentPos - 1] : null;
            const nextVisiblePart =
              currentPos >= 0 && currentPos < visiblePartIndices.length - 1
                ? visiblePartIndices[currentPos + 1]
                : null;

            return (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                {prevVisiblePart !== null ? (
                  <button
                    type="button"
                    onClick={() => setActivePartIndex(prevVisiblePart)}
                    className="btn-duo-white rounded-2xl px-4 py-2.5 text-xs font-black cursor-pointer"
                  >
                    Quay lại Speaking Part {prevVisiblePart + 1}
                  </button>
                ) : (
                  <div />
                )}

                {nextVisiblePart !== null ? (
                  <button
                    type="button"
                    onClick={() => setActivePartIndex(nextVisiblePart)}
                    className="btn-duo-red inline-flex items-center gap-1.5 rounded-2xl px-5 py-3 text-xs font-black cursor-pointer"
                  >
                    <span>Chuyển sang Speaking Part {nextVisiblePart + 1}</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      flushTextToParent();
                      if (isRecording) stopRecordingSession();
                      handleProceed();
                    }}
                    className="btn-duo-green inline-flex items-center gap-1.5 rounded-2xl px-6 py-3 text-xs font-black cursor-pointer"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {(mode === 'practice' || isPracticeMode) && visiblePartIndices.length < 3
                        ? 'Nộp bài'
                        : 'Nộp bài & Chấm điểm 4 Kỹ năng VSTEP'}
                    </span>
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
