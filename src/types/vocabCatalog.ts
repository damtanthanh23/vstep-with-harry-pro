import { ExtendedVocabItem } from './vocab';

export type VocabPathGroup = 'level' | 'skill' | 'exam' | 'topic';
export type VocabPathLevel = 'B1' | 'B2' | 'C1';

export const MAX_WORDS_PER_CATALOG_SET = 150;

export const VOCAB_PATH_GROUP_META: Record<
  VocabPathGroup,
  { label: string; shortLabel: string; order: number }
> = {
  level: { label: 'Theo level', shortLabel: 'Theo level', order: 0 },
  skill: { label: 'Theo kỹ năng', shortLabel: 'Theo kỹ năng', order: 1 },
  exam: { label: 'Theo đề thi', shortLabel: 'Theo đề thi', order: 2 },
  topic: { label: 'Theo chủ đề', shortLabel: 'Theo chủ đề', order: 3 },
};

export const VOCAB_PATH_GROUP_ORDER: VocabPathGroup[] = ['level', 'skill', 'exam', 'topic'];

export interface VocabCatalogPath {
  id: string;
  title: string;
  description: string;
  group: VocabPathGroup;
  level: VocabPathLevel;
  difficulty: number; // 1 to 5
  order: number;
  setIds: string[];
  published: boolean;
  updatedAt: number;
}

export interface VocabCatalogSet {
  id: string;
  title: string;
  description: string;
  pathId: string;
  order: number;
  items: ExtendedVocabItem[];
  wordCount: number;
  published: boolean;
  updatedAt: number;
}

export interface VocabCatalogMeta {
  version: number;
  updatedAt: number;
}

export interface VocabCatalogPayload {
  version: number;
  updatedAt: number;
  paths: VocabCatalogPath[];
  sets: VocabCatalogSet[];
}

export type VocabCatalogRowIssueCode =
  | 'missing_word'
  | 'missing_meaning'
  | 'duplicate_word'
  | 'exceeds_limit';

export interface VocabCatalogSheetRow {
  rowId: string;
  sourceRowIndex: number;
  existingItemId?: string;
  word: string;
  meaningVi: string;
  phonetic: string;
  partOfSpeech: 'n' | 'v' | 'adj' | 'adv' | 'phr';
  exampleEn: string;
  exampleVi: string;
  issues: VocabCatalogRowIssueCode[];
}
