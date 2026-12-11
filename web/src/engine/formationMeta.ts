import type { WordEntry, WordFormationType } from './types';

export interface FormationBadgeMeta {
  type: WordFormationType;
  label: string;
  shortLabel: string;
  hint: string;
  badgeCls: string;
}

export function resolveFormationType(word: WordEntry): WordFormationType {
  if (word.formationType) return word.formationType;
  if (word.subType === 'partial_affix') return 'partial_affix';
  if (word.track === 'standalone') return 'pure_standalone';
  if (word.subType === 'compound') return 'compound';
  if (word.subType === 'base_chain') return 'affix_word';
  const rootCount = word.segments.filter((s) => s.type === 'root').length;
  if (rootCount >= 2) return 'multi_root';
  return 'full_root';
}

const META_MAP: Record<WordFormationType, Omit<FormationBadgeMeta, 'type'>> = {
  full_root: {
    label: '完全词根派生',
    shortLabel: '词根派生',
    hint: '由前缀/后缀与核心拉丁/希腊词根完整构词',
    badgeCls:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700/70',
  },
  multi_root: {
    label: '双词根组合',
    shortLabel: '双词根',
    hint: '由两个核心词根直接复合构成，同时关联两个词根族',
    badgeCls:
      'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-700/70',
  },
  affix_word: {
    label: '词缀 + 单词',
    shortLabel: '词缀+词',
    hint: '以常见独立单词为核心词基，前后加词缀衍生而来',
    badgeCls:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-700/70',
  },
  compound: {
    label: '双词复合',
    shortLabel: '透明复合',
    hint: '由两个独立常见实词或透明复合词素拼接而成',
    badgeCls:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-700/70',
  },
  partial_affix: {
    label: '含词缀提示',
    shortLabel: '词缀提示',
    hint: '已识别高置信度前缀或后缀（辅助判词性/方向），灰色词干建议结合释义整体记忆',
    badgeCls:
      'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-700/70',
  },
  pure_standalone: {
    label: '原生独立词',
    shortLabel: '原生独立',
    hint: '无明显构词拆解规律，建议用音标拆读与近形易混词对比记忆',
    badgeCls:
      'bg-stone-100 text-stone-600 border-stone-200 dark:bg-stone-800/80 dark:text-stone-300 dark:border-stone-700',
  },
};

export function getFormationBadge(word: WordEntry): FormationBadgeMeta {
  const type = resolveFormationType(word);
  return { type, ...META_MAP[type] };
}
