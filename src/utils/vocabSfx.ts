import { VocabGameSettings } from './vocabGameSettings';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }

  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }

  return sharedAudioCtx;
}

function resolveGain(volumePercent?: number, maxGain = 0.24): number {
  const pct =
    typeof volumePercent === 'number' && Number.isFinite(volumePercent)
      ? Math.max(0, Math.min(100, volumePercent))
      : 70;
  return (pct / 100) * maxGain;
}

export interface SfxPlayOptions {
  enabled?: boolean;
  volumePercent?: number;
}

function extractSfxOptions(
  input?: SfxPlayOptions | VocabGameSettings,
  kind: 'sfx' | 'coin' = 'sfx'
): { enabled: boolean; volumePercent: number } {
  if (!input) {
    return { enabled: true, volumePercent: 70 };
  }
  if ('sfxEnabled' in input) {
    return {
      enabled: kind === 'coin' ? input.coinSfxEnabled : input.sfxEnabled,
      volumePercent: input.sfxVolumePercent,
    };
  }
  return {
    enabled: input.enabled ?? true,
    volumePercent: input.volumePercent ?? 70,
  };
}

/**
 * 2 ascending notes, ~0.15s total.
 */
export function playCorrect(input?: SfxPlayOptions | VocabGameSettings): void {
  const { enabled, volumePercent } = extractSfxOptions(input, 'sfx');
  if (!enabled || volumePercent <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const peak = resolveGain(volumePercent, 0.22);

    // Note 1: C5 (523.25Hz) -> 0.00s..0.075s
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(523.25, now);

    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.linearRampToValueAtTime(peak, now + 0.012);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.08);

    // Note 2: G5 (783.99Hz) -> 0.065s..0.155s
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(783.99, now + 0.065);

    gain2.gain.setValueAtTime(0.0001, now + 0.065);
    gain2.gain.linearRampToValueAtTime(peak, now + 0.078);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.155);

    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.065);
    osc2.stop(now + 0.16);
  } catch {
    // Ignore audio errors
  }
}

/**
 * 1 low note, ~0.2s total.
 */
export function playWrong(input?: SfxPlayOptions | VocabGameSettings): void {
  const { enabled, volumePercent } = extractSfxOptions(input, 'sfx');
  if (!enabled || volumePercent <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const peak = resolveGain(volumePercent, 0.24);

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(145, now + 0.19);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.21);
  } catch {
    // Ignore audio errors
  }
}

/**
 * 1 short high note for receiving points when saving session results.
 */
export function playCoin(input?: SfxPlayOptions | VocabGameSettings): void {
  const { enabled, volumePercent } = extractSfxOptions(input, 'coin');
  if (!enabled || volumePercent <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const peak = resolveGain(volumePercent, 0.2);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1174.66, now); // D6
    osc.frequency.setValueAtTime(1567.98, now + 0.035); // G6 crisp shimmer

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.14);
  } catch {
    // Ignore audio errors
  }
}
