export interface VocabGameSettings {
  sfxEnabled: boolean;
  sfxVolumePercent: number; // 0 - 100
  coinSfxEnabled: boolean;
  questionTimeSeconds: number; // 15 - 60, step 5
  autoAdvanceEnabled: boolean;
  autoAdvanceDelaySeconds: number; // 3 - 10
}

export const DEFAULT_VOCAB_GAME_SETTINGS: VocabGameSettings = {
  sfxEnabled: true,
  sfxVolumePercent: 70,
  coinSfxEnabled: true,
  questionTimeSeconds: 30,
  autoAdvanceEnabled: true,
  autoAdvanceDelaySeconds: 3,
};

export function getVocabGameSettingsKey(userId?: string | null): string {
  const safeUid = userId && userId.trim() ? userId.trim() : 'guest';
  return `vstep_vocab_game_settings_v1_${safeUid}`;
}

export function sanitizeVocabGameSettings(
  raw?: Partial<VocabGameSettings> | null
): VocabGameSettings {
  const base = DEFAULT_VOCAB_GAME_SETTINGS;
  if (!raw || typeof raw !== 'object') {
    return { ...base };
  }

  const sfxEnabled =
    typeof raw.sfxEnabled === 'boolean' ? raw.sfxEnabled : base.sfxEnabled;

  const rawVol = Number(raw.sfxVolumePercent);
  const sfxVolumePercent = Number.isFinite(rawVol)
    ? Math.max(0, Math.min(100, Math.round(rawVol)))
    : base.sfxVolumePercent;

  const coinSfxEnabled =
    typeof raw.coinSfxEnabled === 'boolean'
      ? raw.coinSfxEnabled
      : base.coinSfxEnabled;

  const rawTime = Number(raw.questionTimeSeconds);
  const snappedTime = Number.isFinite(rawTime)
    ? Math.round(rawTime / 5) * 5
    : base.questionTimeSeconds;
  const questionTimeSeconds = Math.max(15, Math.min(60, snappedTime));

  const autoAdvanceEnabled =
    typeof raw.autoAdvanceEnabled === 'boolean'
      ? raw.autoAdvanceEnabled
      : base.autoAdvanceEnabled;

  const rawDelay = Number(raw.autoAdvanceDelaySeconds);
  const autoAdvanceDelaySeconds = Number.isFinite(rawDelay)
    ? Math.max(3, Math.min(10, Math.round(rawDelay)))
    : base.autoAdvanceDelaySeconds;

  return {
    sfxEnabled,
    sfxVolumePercent,
    coinSfxEnabled,
    questionTimeSeconds,
    autoAdvanceEnabled,
    autoAdvanceDelaySeconds,
  };
}

export function loadVocabGameSettings(userId?: string | null): VocabGameSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_VOCAB_GAME_SETTINGS };
    }
    const rawStr = window.localStorage.getItem(getVocabGameSettingsKey(userId));
    if (!rawStr) {
      return { ...DEFAULT_VOCAB_GAME_SETTINGS };
    }
    const parsed = JSON.parse(rawStr) as Partial<VocabGameSettings>;
    return sanitizeVocabGameSettings(parsed);
  } catch {
    return { ...DEFAULT_VOCAB_GAME_SETTINGS };
  }
}

export function saveVocabGameSettings(
  userId: string | null | undefined,
  settings: Partial<VocabGameSettings>
): VocabGameSettings {
  const sanitized = sanitizeVocabGameSettings(settings);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        getVocabGameSettingsKey(userId),
        JSON.stringify(sanitized)
      );
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
  return sanitized;
}

export function resetVocabGameSettings(userId?: string | null): VocabGameSettings {
  return saveVocabGameSettings(userId, DEFAULT_VOCAB_GAME_SETTINGS);
}
