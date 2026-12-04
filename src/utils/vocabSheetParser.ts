import { ExtendedVocabItem } from '../types/vocab';
import {
  MAX_WORDS_PER_CATALOG_SET,
  VocabCatalogRowIssueCode,
  VocabCatalogSheetRow,
} from '../types/vocabCatalog';
import { normalizeEnglishText } from './vocabEngine';

/**
 * RFC-4180 compliant CSV / TSV parser supporting quoted fields with commas and newlines.
 * Shared between VocabQuickImportModal and VocabAdminCatalogTab.
 */
export function parseRfc4180Delimited(text: string, delimiter: ',' | '\t' | ';'): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const len = text.length;
  for (let i = 0; i < len; i++) {
    const ch = text[i];
    const nextCh = i + 1 < len ? text[i + 1] : '';

    if (inQuotes) {
      if (ch === '"' && nextCh === '"') {
        currentField += '"';
        i++; // skip escaped quote
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && nextCh === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }
  return rows;
}

/**
 * Normalizes part-of-speech labels from Sheets into standard VSTEP codes.
 */
export function normalizeCatalogPartOfSpeech(
  raw: string
): 'n' | 'v' | 'adj' | 'adv' | 'phr' {
  const val = (raw || '').toLowerCase().trim().replace(/\.$/, '');
  if (val === 'v' || val === 'verb' || val === 'động từ') return 'v';
  if (val === 'adj' || val === 'adjective' || val === 'tính từ') return 'adj';
  if (val === 'adv' || val === 'adverb' || val === 'trạng từ') return 'adv';
  if (val === 'phr' || val === 'phrase' || val === 'idiom' || val === 'cụm từ') return 'phr';
  return 'n';
}

/**
 * Creates a deterministic URL/Firestore-safe slug from an English word or Vietnamese title.
 */
export function slugifyVocabWord(input: string): string {
  const cleaned = (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'word';
}

/**
 * Generates a Firestore-safe document ID with prefix + slug + short uniqueness suffix.
 */
export function generateSafeCatalogId(prefix: string, title: string): string {
  const baseSlug = slugifyVocabWord(title).slice(0, 48);
  const rand = Math.random().toString(36).slice(2, 6);
  const raw = `${prefix}_${baseSlug}_${rand}`;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

/**
 * Generates a deterministic, stable word ID: `${setId}_${slug(word)}`
 * (appending `_2`, `_3`, ... if duplicate slug occurs within the set).
 * If `existingIdByNormWord` contains an existing ID for this normalized word
 * (e.g., legacy migrated IDs like `t01_w01`), that ID is preserved so learners
 * keep their existing SRS progress (`wordKey = ${deckId}::${wordId}`).
 */
export function makeStableVocabWordId(
  setId: string,
  word: string,
  usedIds: Set<string>,
  existingIdByNormWord?: Map<string, string>
): string {
  const norm = normalizeEnglishText(word);
  if (existingIdByNormWord && norm) {
    const preserved = existingIdByNormWord.get(norm);
    if (preserved && !usedIds.has(preserved)) {
      usedIds.add(preserved);
      return preserved;
    }
  }

  const slug = slugifyVocabWord(word).slice(0, 64);
  const base = `${setId}_${slug}`;
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }

  let suffix = 2;
  while (usedIds.has(`${base}_${suffix}`)) {
    suffix++;
  }
  const unique = `${base}_${suffix}`;
  usedIds.add(unique);
  return unique;
}

/**
 * Validates an array of catalog editor rows for missing word, missing meaning,
 * duplicate normalized word within the set, and 150-word cap.
 */
export function validateCatalogSheetRows(
  rows: Omit<VocabCatalogSheetRow, 'issues'>[]
): VocabCatalogSheetRow[] {
  const seenCounts = new Map<string, number>();
  rows.forEach((r) => {
    const norm = normalizeEnglishText(r.word);
    if (norm) {
      seenCounts.set(norm, (seenCounts.get(norm) || 0) + 1);
    }
  });

  const seenFirst = new Set<string>();
  return rows.map((row, idx) => {
    const issues: VocabCatalogRowIssueCode[] = [];
    const trimmedWord = (row.word || '').trim();
    const trimmedMeaning = (row.meaningVi || '').trim();
    const norm = normalizeEnglishText(trimmedWord);

    if (!trimmedWord) {
      issues.push('missing_word');
    }
    if (!trimmedMeaning) {
      issues.push('missing_meaning');
    }
    if (norm) {
      if (seenFirst.has(norm)) {
        issues.push('duplicate_word');
      } else {
        seenFirst.add(norm);
      }
    }
    if (idx >= MAX_WORDS_PER_CATALOG_SET) {
      issues.push('exceeds_limit');
    }

    return {
      ...row,
      word: trimmedWord,
      meaningVi: trimmedMeaning,
      phonetic: (row.phonetic || '').trim(),
      exampleEn: (row.exampleEn || '').trim(),
      exampleVi: (row.exampleVi || '').trim(),
      issues,
    };
  });
}

/**
 * Parses Google Sheets tab-separated text into validated preview rows.
 * Column order:
 *   0: từ (word)
 *   1: nghĩa (meaningVi)
 *   2: IPA (phonetic)
 *   3: loại từ (n/v/adj/adv/phr)
 *   4: ví dụ EN (exampleEn)
 *   5: dịch ví dụ (exampleVi)
 */
export function parseGoogleSheetsVocabTsv(
  rawText: string,
  options?: { skipHeader?: boolean; delimiter?: '\t' | ',' | ';' }
): VocabCatalogSheetRow[] {
  if (!rawText || !rawText.trim()) return [];
  const delimiter = options?.delimiter || '\t';
  const matrix = parseRfc4180Delimited(rawText, delimiter);
  if (matrix.length === 0) return [];

  const startIdx = options?.skipHeader ? 1 : 0;
  const draftRows: Omit<VocabCatalogSheetRow, 'issues'>[] = [];

  for (let i = startIdx; i < matrix.length; i++) {
    const cols = matrix[i];
    if (!cols || cols.every((c) => !c.trim())) continue;

    draftRows.push({
      rowId: `sheet_row_${i}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceRowIndex: i + 1,
      word: (cols[0] || '').trim(),
      meaningVi: (cols[1] || '').trim(),
      phonetic: (cols[2] || '').trim(),
      partOfSpeech: normalizeCatalogPartOfSpeech(cols[3] || ''),
      exampleEn: (cols[4] || '').trim(),
      exampleVi: (cols[5] || '').trim(),
    });
  }

  return validateCatalogSheetRows(draftRows);
}

/**
 * Converts existing ExtendedVocabItem[] into editable VocabCatalogSheetRow[].
 */
export function itemsToCatalogSheetRows(items: ExtendedVocabItem[]): VocabCatalogSheetRow[] {
  const drafts: Omit<VocabCatalogSheetRow, 'issues'>[] = (items || []).map((item, idx) => ({
    rowId: `existing_${idx}_${item.id || idx}`,
    sourceRowIndex: idx + 1,
    existingItemId: item.id,
    word: item.word || '',
    meaningVi: item.meaningVi || '',
    phonetic: item.phonetic || '',
    partOfSpeech: normalizeCatalogPartOfSpeech(item.partOfSpeech || 'n'),
    exampleEn: item.exampleEn || '',
    exampleVi: item.exampleVi || '',
  }));
  return validateCatalogSheetRows(drafts);
}

/**
 * Converts validated preview rows into ExtendedVocabItem[] with stable word IDs.
 * Automatically preserves existingItemId (or existing ID matched by word) so SRS progress is never lost.
 */
export function buildStableCatalogItems(
  setId: string,
  setTitle: string,
  rows: VocabCatalogSheetRow[],
  options?: {
    level?: 'B1' | 'B2' | 'C1';
    existingItems?: ExtendedVocabItem[];
  }
): ExtendedVocabItem[] {
  const existingIdByNormWord = new Map<string, string>();
  (options?.existingItems || []).forEach((it) => {
    const norm = normalizeEnglishText(it.word);
    if (norm && it.id && !existingIdByNormWord.has(norm)) {
      existingIdByNormWord.set(norm, it.id);
    }
  });

  const usedIds = new Set<string>();
  const cefr = options?.level || 'B1';
  const result: ExtendedVocabItem[] = [];

  for (const row of rows) {
    if (result.length >= MAX_WORDS_PER_CATALOG_SET) break;
    const word = row.word.trim();
    const meaningVi = row.meaningVi.trim();
    if (!word || !meaningVi) continue;

    let id: string;
    if (row.existingItemId && !usedIds.has(row.existingItemId)) {
      id = row.existingItemId;
      usedIds.add(id);
    } else {
      id = makeStableVocabWordId(setId, word, usedIds, existingIdByNormWord);
    }

    result.push({
      id,
      word,
      phonetic: row.phonetic.trim(),
      partOfSpeech: row.partOfSpeech,
      meaningVi,
      exampleEn: row.exampleEn.trim(),
      exampleVi: row.exampleVi.trim(),
      topic: setTitle,
      cefr,
    });
  }

  return result;
}
