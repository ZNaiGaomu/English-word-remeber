export type MorphemeType = 'prefix' | 'root' | 'suffix';
export type SegmentType = 'prefix' | 'root' | 'suffix' | 'base' | 'stem';
export type WordTrack = 'derivative' | 'standalone';
export type WordSubType =
  | 'root_family'
  | 'base_chain'
  | 'compound'
  | 'single_root'
  | 'partial_affix'
  | 'standalone';
export type WordFormationType =
  | 'full_root'
  | 'multi_root'
  | 'affix_word'
  | 'compound'
  | 'partial_affix'
  | 'pure_standalone';

export interface MorphemeSegment {
  text: string;
  type: SegmentType;
  morphemeId: string;
  gloss: string;
}

export interface MorphemeItem {
  id: string;
  type: MorphemeType;
  display: string;
  variants: string[];
  meaning: string;
  bridge: string;
  category: string;
  origin: string;
  mnemonic: string;
  posEffect: string | null;
  wordIds: string[];
  partialWordIds?: string[];
  count: number;
}

export type PhonemeCategory =
  | 'long_vowel'
  | 'short_vowel'
  | 'diphthong'
  | 'voiceless_consonant'
  | 'voiced_consonant'
  | 'other_consonant';

export interface PhonemeExample {
  word: string;
  ipa: string;
  gloss: string;
}

export interface PhonemeItem {
  id: string;
  symbol: string;
  category: PhonemeCategory;
  kind: 'vowel' | 'consonant';
  voiced: boolean;
  nameZh: string;
  mouthTip: string;
  commonSpellings: string[];
  examples: PhonemeExample[];
  speakCue: string;
  carrierWord: string;
  confusableWith?: string;
}

export interface WordEntry {
  id: string;
  row: number;
  word: string;
  canonical: string;
  ipa?: string;
  definition: string;
  isDuplicate?: boolean;
  track: WordTrack;
  subType: WordSubType;
  formationType?: WordFormationType;
  familyId: string | null;
  secondaryFamilyIds?: string[];
  confidence: number;
  segments: MorphemeSegment[];
  formula: string;
  bridge: string;
  method: string;
  confusables: string[];
}

export interface WordFamily {
  id: string;
  title: string;
  meaning: string;
  mnemonic: string;
  origin: string;
  subType: WordSubType;
  morphemeId: string | null;
  wordIds: string[];
  count: number;
}

export interface ConfusablePair {
  wordIds: [string, string];
  distance: number;
}

export interface BookStats {
  total: number;
  derivativeTotal: number;
  standaloneTotal: number;
  rootFamilyWords: number;
  multiRootWords?: number;
  baseChainWords: number;
  compoundWords: number;
  singleRootWords: number;
  partialAffixWords?: number;
  pureStandaloneWords?: number;
  familyCount: number;
  activePrefixes: number;
  activeRoots: number;
  activeSuffixes: number;
  standaloneConfusablePairs: number;
  duplicates: number;
}

export interface AnalyzedBook {
  meta: {
    bookId?: string;
    bookName: string;
    engineVersion: string;
    skippedHeader: boolean;
    duplicates: { word: string; firstRow: number; dupRow: number }[];
    importedAt?: string;
  };
  stats: BookStats;
  morphemes: MorphemeItem[];
  families: WordFamily[];
  words: WordEntry[];
  standaloneConfusablePairs: ConfusablePair[];
}

export interface SrsRecord {
  itemId: string; // wordId or morphemeId
  ease: number;
  interval: number; // days
  reps: number;
  lapses: number;
  dueAt: number; // epoch ms
  status: 'new' | 'learning' | 'mastered';
  starred?: boolean;
  lastReviewedAt?: number;
}

export interface UserSettings {
  theme: 'paper' | 'dark';
  singleRootInDerivative: boolean; // default true per user confirmation
  maskChinese: boolean;
  accent: 'en-US' | 'en-GB';
  speechRate: number;
  dailyGoal: number;
  autoSpeakSpell: boolean;
}

export interface DailyActivity {
  reviewed: number;
  mastered: number;
}

export type ActivityLog = Record<string, DailyActivity>; // key: YYYY-MM-DD

export type NotebookCategory = 'root_law' | 'confusable' | 'sentence' | 'phonetics' | 'review' | 'general';

export interface NotebookEntry {
  id: string;
  title: string;
  content: string;
  category: NotebookCategory;
  pinned: boolean;
  linkedWordIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type PracticeScope = 'all' | 'derivative' | 'standalone' | 'partial_affix' | 'due' | 'starred' | 'noted' | 'lapsed';

export type ActiveTab =
  | 'dashboard'
  | 'phonetics'
  | 'morphemes'
  | 'derivatives'
  | 'standalone'
  | 'notebook'
  | 'practice'
  | 'import';

export type ExploreNode =
  | { kind: 'word'; id: string; label: string; contextWordIds?: string[] }
  | { kind: 'morpheme'; id: string; label: string };

export interface StudyReturnAnchor {
  tab: ActiveTab;
  tabLabel: string;
  selectedFamilyId: string | null;
  spotlightWordId?: string | null;
  spotlightWordLabel?: string;
  exploreStackSnapshot?: ExploreNode[];
  scrollY: number;
}
