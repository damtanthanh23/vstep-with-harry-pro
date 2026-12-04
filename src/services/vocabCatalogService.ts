import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  safeDeleteDoc,
  safeSetDocDetailed,
} from '../firebase';
import { ExtendedVocabItem, UserVocabDeck } from '../types/vocab';
import {
  MAX_WORDS_PER_CATALOG_SET,
  VocabCatalogMeta,
  VocabCatalogPath,
  VocabCatalogPayload,
  VocabCatalogSet,
  VocabPathGroup,
  VocabPathLevel,
} from '../types/vocabCatalog';
import { generateDefault15TopicDecks } from '../data/b1Official15TopicsData';

const VOCAB_PATHS_COLLECTION = 'vocab_paths';
const VOCAB_SETS_COLLECTION = 'vocab_sets';
const VOCAB_CATALOG_META_DOC = 'vocab_catalog';
export const VOCAB_CATALOG_CACHE_KEY = 'vstep_vocab_catalog_cache_v1';

function normalizeGroup(val: unknown): VocabPathGroup {
  if (val === 'level' || val === 'skill' || val === 'exam' || val === 'topic') {
    return val;
  }
  return 'topic';
}

function normalizeLevel(val: unknown): VocabPathLevel {
  if (val === 'B1' || val === 'B2' || val === 'C1') return val;
  return 'B1';
}

function clampDifficulty(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(5, Math.round(n)));
}

function normalizePathDoc(id: string, raw: Record<string, any>): VocabCatalogPath {
  return {
    id,
    title: String(raw.title || '').trim() || id,
    description: String(raw.description || '').trim(),
    group: normalizeGroup(raw.group),
    level: normalizeLevel(raw.level),
    difficulty: clampDifficulty(raw.difficulty),
    order: Number.isFinite(Number(raw.order)) ? Math.max(0, Math.round(Number(raw.order))) : 0,
    setIds: Array.isArray(raw.setIds)
      ? raw.setIds.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    published: Boolean(raw.published),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
  };
}

function normalizeSetDoc(id: string, raw: Record<string, any>): VocabCatalogSet {
  const rawItems: ExtendedVocabItem[] = Array.isArray(raw.items)
    ? raw.items.slice(0, MAX_WORDS_PER_CATALOG_SET)
    : [];
  return {
    id,
    title: String(raw.title || '').trim() || id,
    description: String(raw.description || '').trim(),
    pathId: String(raw.pathId || ''),
    order: Number.isFinite(Number(raw.order)) ? Math.max(0, Math.round(Number(raw.order))) : 0,
    items: rawItems,
    wordCount: rawItems.length,
    published: Boolean(raw.published),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
  };
}

function readCachedCatalog(): VocabCatalogPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(VOCAB_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VocabCatalogPayload;
    if (
      parsed &&
      typeof parsed.version === 'number' &&
      Array.isArray(parsed.paths) &&
      Array.isArray(parsed.sets)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedCatalog(payload: VocabCatalogPayload): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(VOCAB_CATALOG_CACHE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn('[VocabCatalog] Failed to persist catalog cache in localStorage:', err);
  }
}

export function clearCachedVocabCatalog(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(VOCAB_CATALOG_CACHE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Converts a Firestore VocabCatalogSet to the app's UserVocabDeck format
 * preserving the exact set ID so existing SRS wordKeys (`${deckId}::${wordId}`) stay intact.
 */
export function catalogSetToUserVocabDeck(set: VocabCatalogSet): UserVocabDeck {
  const isOfficial15 =
    set.id.startsWith('deck_official_') || set.id.startsWith('sys_15_');
  return {
    id: set.id,
    name: set.title,
    title: set.title,
    description: set.description,
    icon: isOfficial15 ? '📘' : '📚',
    isCustom: false,
    categoryType: isOfficial15 ? '15_topics' : 'custom_topic',
    itemCount: set.items.length,
    items: set.items,
    createdAt: set.updatedAt || Date.now(),
    updatedAt: set.updatedAt || Date.now(),
  };
}

/**
 * Reads `settings/vocab_catalog` version stamp (1 read).
 */
export async function fetchVocabCatalogMeta(): Promise<VocabCatalogMeta | null> {
  try {
    const snap = await getDoc(doc(db, 'settings', VOCAB_CATALOG_META_DOC));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, any>;
    const version = Number(data?.version);
    const updatedAt = Number(data?.updatedAt) || 0;
    if (!Number.isFinite(version) || version <= 0) return null;
    return { version, updatedAt };
  } catch (err) {
    console.warn('[VocabCatalog] Could not fetch settings/vocab_catalog:', err);
    return null;
  }
}

/**
 * Loads published roadmaps & sets for signed-in learners with localStorage version caching.
 * Only downloads `vocab_paths` and `vocab_sets` when `settings/vocab_catalog.version` changes.
 * Returns `null` if user is not signed in, catalog hasn't been initialized, or Firestore fails
 * (caller seamlessly falls back to legacy hardcoded data).
 */
export async function loadPublishedVocabCatalog(options?: {
  forceRefresh?: boolean;
}): Promise<VocabCatalogPayload | null> {
  if (!auth.currentUser) {
    return null;
  }

  try {
    const meta = await fetchVocabCatalogMeta();
    const cached = readCachedCatalog();

    if (!meta) {
      return null;
    }

    if (!options?.forceRefresh && cached && cached.version === meta.version) {
      return cached;
    }

    const [pathsSnap, setsSnap] = await Promise.all([
      getDocs(query(collection(db, VOCAB_PATHS_COLLECTION), where('published', '==', true))),
      getDocs(query(collection(db, VOCAB_SETS_COLLECTION), where('published', '==', true))),
    ]);

    const paths = pathsSnap.docs
      .map((d) => normalizePathDoc(d.id, d.data() as Record<string, any>))
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

    const sets = setsSnap.docs
      .map((d) => normalizeSetDoc(d.id, d.data() as Record<string, any>))
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

    const payload: VocabCatalogPayload = {
      version: meta.version,
      updatedAt: meta.updatedAt || Date.now(),
      paths,
      sets,
    };

    writeCachedCatalog(payload);
    return payload;
  } catch (err) {
    console.warn('[VocabCatalog] Failed to load published catalog, falling back to local data:', err);
    const cached = readCachedCatalog();
    if (cached && cached.paths.length > 0) {
      return cached;
    }
    return null;
  }
}

/**
 * Admin-only: fetches ALL roadmaps and sets (both published and hidden) directly from Firestore.
 */
export async function fetchAdminVocabCatalog(): Promise<VocabCatalogPayload> {
  const [meta, pathsSnap, setsSnap] = await Promise.all([
    fetchVocabCatalogMeta(),
    getDocs(collection(db, VOCAB_PATHS_COLLECTION)),
    getDocs(collection(db, VOCAB_SETS_COLLECTION)),
  ]);

  const paths = pathsSnap.docs
    .map((d) => normalizePathDoc(d.id, d.data() as Record<string, any>))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

  const sets = setsSnap.docs
    .map((d) => normalizeSetDoc(d.id, d.data() as Record<string, any>))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

  return {
    version: meta?.version || 0,
    updatedAt: meta?.updatedAt || 0,
    paths,
    sets,
  };
}

/**
 * Admin-only: increments `settings/vocab_catalog.version` and invalidates local cache.
 */
export async function bumpVocabCatalogVersion(): Promise<{ ok: boolean; version: number; error?: string }> {
  const now = Date.now();
  const currentMeta = await fetchVocabCatalogMeta();
  const nextVersion = (currentMeta?.version || 0) + 1;

  const res = await safeSetDocDetailed(
    doc(db, 'settings', VOCAB_CATALOG_META_DOC),
    {
      version: nextVersion,
      updatedAt: now,
    },
    { merge: true }
  );

  if (res.ok) {
    clearCachedVocabCatalog();
  }

  return {
    ok: res.ok,
    version: nextVersion,
    error: res.errorMessage,
  };
}

/**
 * Admin-only: create or update a `vocab_paths/{pathId}` document and bump catalog version.
 */
export async function saveVocabPath(
  path: VocabCatalogPath,
  options?: { skipVersionBump?: boolean }
): Promise<{ ok: boolean; version?: number; error?: string }> {
  const now = Date.now();
  const payload = {
    title: path.title.trim().slice(0, 200),
    description: path.description.trim().slice(0, 1000),
    group: normalizeGroup(path.group),
    level: normalizeLevel(path.level),
    difficulty: clampDifficulty(path.difficulty),
    order: Math.max(0, Math.round(Number(path.order) || 0)),
    setIds: Array.from(new Set((path.setIds || []).filter(Boolean))).slice(0, 100),
    published: Boolean(path.published),
    updatedAt: now,
  };

  const res = await safeSetDocDetailed(
    doc(db, VOCAB_PATHS_COLLECTION, path.id),
    payload
  );

  if (!res.ok) {
    return { ok: false, error: res.errorMessage || 'Không thể lưu lộ trình.' };
  }

  if (options?.skipVersionBump) {
    return { ok: true };
  }

  const bumped = await bumpVocabCatalogVersion();
  return { ok: bumped.ok, version: bumped.version, error: bumped.error };
}

/**
 * Admin-only: delete a `vocab_paths/{pathId}` document and bump catalog version.
 */
export async function deleteVocabPath(pathId: string): Promise<{ ok: boolean; version?: number; error?: string }> {
  const deleted = await safeDeleteDoc(doc(db, VOCAB_PATHS_COLLECTION, pathId));
  if (!deleted) {
    return { ok: false, error: 'Không thể xóa lộ trình trên Firestore.' };
  }
  const bumped = await bumpVocabCatalogVersion();
  return { ok: bumped.ok, version: bumped.version, error: bumped.error };
}

/**
 * Admin-only: toggle published flag on a roadmap and bump catalog version.
 */
export async function toggleVocabPathPublished(
  path: VocabCatalogPath,
  nextPublished: boolean
): Promise<{ ok: boolean; version?: number; error?: string }> {
  return saveVocabPath({
    ...path,
    published: nextPublished,
    updatedAt: Date.now(),
  });
}

/**
 * Admin-only: reorder sets inside a roadmap (`setIds` array + set `order` fields) and bump catalog version.
 */
export async function reorderVocabPathSets(
  path: VocabCatalogPath,
  nextSetIds: string[],
  allSets: VocabCatalogSet[]
): Promise<{ ok: boolean; version?: number; error?: string }> {
  const setById = new Map<string, VocabCatalogSet>(allSets.map((s) => [s.id, s]));
  const savePathRes = await saveVocabPath(
    {
      ...path,
      setIds: nextSetIds,
      updatedAt: Date.now(),
    },
    { skipVersionBump: true }
  );

  if (!savePathRes.ok) {
    return savePathRes;
  }

  // Also sync each child set's order field if its primary pathId matches
  const updates: Promise<unknown>[] = [];
  nextSetIds.forEach((setId, idx) => {
    const s = setById.get(setId);
    if (s && s.pathId === path.id && s.order !== idx) {
      updates.push(
        saveVocabSet({ ...s, order: idx, updatedAt: Date.now() }, { skipVersionBump: true })
      );
    }
  });

  if (updates.length > 0) {
    await Promise.allSettled(updates);
  }

  const bumped = await bumpVocabCatalogVersion();
  return { ok: bumped.ok, version: bumped.version, error: bumped.error };
}

/**
 * Admin-only: create or update a `vocab_sets/{setId}` document (max 150 words)
 * and optionally attach it to a parent path's `setIds`.
 */
export async function saveVocabSet(
  set: VocabCatalogSet,
  options?: { attachToPath?: VocabCatalogPath; skipVersionBump?: boolean }
): Promise<{ ok: boolean; version?: number; error?: string }> {
  if (set.items.length > MAX_WORDS_PER_CATALOG_SET) {
    return {
      ok: false,
      error: `Mỗi bộ từ tối đa ${MAX_WORDS_PER_CATALOG_SET} từ (hiện có ${set.items.length} từ).`,
    };
  }

  const now = Date.now();
  const cleanItems = set.items.slice(0, MAX_WORDS_PER_CATALOG_SET).map((it) => ({
    id: String(it.id),
    word: String(it.word || '').trim(),
    phonetic: String(it.phonetic || '').trim(),
    partOfSpeech: (['n', 'v', 'adj', 'adv', 'phr'].includes(it.partOfSpeech)
      ? it.partOfSpeech
      : 'n') as 'n' | 'v' | 'adj' | 'adv' | 'phr',
    meaningVi: String(it.meaningVi || '').trim(),
    exampleEn: String(it.exampleEn || '').trim(),
    exampleVi: String(it.exampleVi || '').trim(),
    topic: String(it.topic || set.title).trim(),
    cefr: (it.cefr === 'B2' || it.cefr === 'C1' ? it.cefr : 'B1') as 'B1' | 'B2' | 'C1',
    ...(it.collocations ? { collocations: it.collocations } : {}),
    ...(it.note ? { note: it.note } : {}),
  }));

  const payload = {
    title: set.title.trim().slice(0, 200),
    description: set.description.trim().slice(0, 1000),
    pathId: String(set.pathId || '').slice(0, 128),
    order: Math.max(0, Math.round(Number(set.order) || 0)),
    items: cleanItems,
    wordCount: cleanItems.length,
    published: Boolean(set.published),
    updatedAt: now,
  };

  const res = await safeSetDocDetailed(
    doc(db, VOCAB_SETS_COLLECTION, set.id),
    payload
  );

  if (!res.ok) {
    return { ok: false, error: res.errorMessage || 'Không thể lưu bộ từ.' };
  }

  if (options?.attachToPath && !options.attachToPath.setIds.includes(set.id)) {
    await saveVocabPath(
      {
        ...options.attachToPath,
        setIds: [...options.attachToPath.setIds, set.id],
        updatedAt: now,
      },
      { skipVersionBump: true }
    );
  }

  if (options?.skipVersionBump) {
    return { ok: true };
  }

  const bumped = await bumpVocabCatalogVersion();
  return { ok: bumped.ok, version: bumped.version, error: bumped.error };
}

/**
 * Admin-only: delete a `vocab_sets/{setId}` document, detach it from any referencing paths,
 * and bump catalog version.
 */
export async function deleteVocabSet(
  setId: string,
  allPaths: VocabCatalogPath[]
): Promise<{ ok: boolean; version?: number; error?: string }> {
  const deleted = await safeDeleteDoc(doc(db, VOCAB_SETS_COLLECTION, setId));
  if (!deleted) {
    return { ok: false, error: 'Không thể xóa bộ từ trên Firestore.' };
  }

  const referencingPaths = allPaths.filter((p) => p.setIds.includes(setId));
  if (referencingPaths.length > 0) {
    await Promise.allSettled(
      referencingPaths.map((p) =>
        saveVocabPath(
          {
            ...p,
            setIds: p.setIds.filter((id) => id !== setId),
            updatedAt: Date.now(),
          },
          { skipVersionBump: true }
        )
      )
    );
  }

  const bumped = await bumpVocabCatalogVersion();
  return { ok: bumped.ok, version: bumped.version, error: bumped.error };
}

/**
 * Admin-only: toggle published flag on a set and bump catalog version.
 */
export async function toggleVocabSetPublished(
  set: VocabCatalogSet,
  nextPublished: boolean
): Promise<{ ok: boolean; version?: number; error?: string }> {
  return saveVocabSet({
    ...set,
    published: nextPublished,
    updatedAt: Date.now(),
  });
}

/**
 * Admin-only: migrates all 15 official topic decks generated by `generateDefault15TopicDecks()`
 * into `vocab_sets/{deck.id}` preserving their EXACT existing IDs (`deck_official_topic_01`..`15`)
 * and EXACT existing word IDs (`t01_w01`..`t15_w04`) so learners keep 100% of their SRS progress.
 * Also provisions default published roadmaps in `vocab_paths` using stable IDs.
 */
export async function migrateOfficial15TopicsToFirestore(): Promise<{
  ok: boolean;
  setsCount: number;
  pathsCount: number;
  totalWords: number;
  version?: number;
  error?: string;
}> {
  const officialDecks = generateDefault15TopicDecks();
  const now = Date.now();
  const masterPathId = 'roadmap_b1_master';
  const officialIds = officialDecks.map((d) => d.id);

  let totalWords = 0;
  let failedSetCount = 0;
  let firstError: string | undefined;

  for (let idx = 0; idx < officialDecks.length; idx++) {
    const deck = officialDecks[idx];
    const items = (deck.items || []).slice(0, MAX_WORDS_PER_CATALOG_SET);
    totalWords += items.length;

    const setPayload: VocabCatalogSet = {
      id: deck.id, // EXACT existing ID: deck_official_topic_01 .. deck_official_topic_15
      title: deck.title || deck.name,
      description: deck.description || '',
      pathId: masterPathId,
      order: idx,
      items, // Preserves exact existing word.id (e.g. t01_w01)
      wordCount: items.length,
      published: true,
      updatedAt: now,
    };

    const res = await saveVocabSet(setPayload, { skipVersionBump: true });
    if (!res.ok) {
      failedSetCount++;
      if (!firstError) firstError = res.error;
    }
  }

  if (failedSetCount > 0) {
    return {
      ok: false,
      setsCount: officialDecks.length - failedSetCount,
      pathsCount: 0,
      totalWords,
      error: firstError || `Có ${failedSetCount} bộ từ không thể ghi lên Firestore.`,
    };
  }

  const defaultPaths: VocabCatalogPath[] = [
    {
      id: masterPathId,
      title: `Lộ trình Toàn diện ${officialDecks.length} Chủ đề B1`,
      description: `Bao trọn toàn bộ ${officialDecks.length} chủ đề từ vựng cốt lõi cho kỳ thi VSTEP B1-B2-C1.`,
      group: 'topic',
      level: 'B1',
      difficulty: 3,
      order: 0,
      setIds: officialIds,
      published: true,
      updatedAt: now,
    },
    {
      id: 'roadmap_b1_foundation',
      title: 'Từ vựng Nền tảng B1 (Cơ bản -> Trung cấp)',
      description: '6 chủ đề nhập môn thiết yếu về bản thân, gia đình, đời sống và giao tiếp hằng ngày.',
      group: 'level',
      level: 'B1',
      difficulty: 2,
      order: 1,
      setIds: officialIds.slice(0, 6),
      published: true,
      updatedAt: now,
    },
    {
      id: 'roadmap_listening_parts',
      title: 'Từ vựng Trọng tâm Phản xạ Nghe hiểu (Listening)',
      description:
        'Tập trung các chủ đề giao tiếp hàng ngày, đi lại, mua sắm, công việc và dịch vụ thường gặp trong bài thi Nghe.',
      group: 'skill',
      level: 'B1',
      difficulty: 3,
      order: 2,
      setIds: officialIds.slice(0, 8),
      published: true,
      updatedAt: now,
    },
    {
      id: 'roadmap_reading_parts',
      title: 'Từ vựng Đọc hiểu Học thuật & Xã hội (Reading)',
      description:
        'Hệ thống từ vựng về giáo dục, công nghệ, môi trường, sức khỏe và văn hóa xuất hiện tần suất cao trong bài Đọc.',
      group: 'skill',
      level: 'B2',
      difficulty: 4,
      order: 3,
      setIds: officialIds.slice(7, 15),
      published: true,
      updatedAt: now,
    },
  ];

  let failedPathCount = 0;
  for (const pathItem of defaultPaths) {
    const res = await saveVocabPath(pathItem, { skipVersionBump: true });
    if (!res.ok) {
      failedPathCount++;
      if (!firstError) firstError = res.error;
    }
  }

  if (failedPathCount > 0) {
    return {
      ok: false,
      setsCount: officialDecks.length,
      pathsCount: defaultPaths.length - failedPathCount,
      totalWords,
      error: firstError || 'Không thể tạo đầy đủ lộ trình mặc định.',
    };
  }

  const bumped = await bumpVocabCatalogVersion();
  return {
    ok: bumped.ok,
    setsCount: officialDecks.length,
    pathsCount: defaultPaths.length,
    totalWords,
    version: bumped.version,
    error: bumped.error,
  };
}
