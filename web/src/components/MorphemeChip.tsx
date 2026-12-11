import { memo } from 'react';
import type { MorphemeSegment, SegmentType } from '../engine/types';

const STYLE_MAP: Record<SegmentType, { bg: string; label: string }> = {
  prefix: {
    bg: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-700/70 dark:hover:bg-blue-900/70',
    label: '前',
  },
  root: {
    bg: 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-600/70 dark:hover:bg-amber-900/70',
    label: '根',
  },
  suffix: {
    bg: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/70 dark:hover:bg-emerald-900/70',
    label: '后',
  },
  base: {
    bg: 'bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100 dark:bg-violet-950/70 dark:text-violet-200 dark:border-violet-700/70 dark:hover:bg-violet-900/70',
    label: '基',
  },
  stem: {
    bg: 'bg-stone-100 text-stone-600 border-stone-300/80 border-dashed dark:bg-stone-800/70 dark:text-stone-300 dark:border-stone-600/80',
    label: '干',
  },
};

function shortGloss(g: string): string {
  const s = (g || '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  const out = (s || g).split(/[，；;,/]/)[0]?.trim() || '';
  return out.length > 8 ? out.slice(0, 8) : out;
}

interface Props {
  segments: MorphemeSegment[];
  onSelectMorpheme?: (morphemeId: string) => void;
  onSelectBaseWord?: (wordId: string) => void;
  existingWordIds?: ReadonlySet<string> | Map<string, unknown>;
  compact?: boolean;
}

export const MorphemeBlocks = memo(function MorphemeBlocks({
  segments,
  onSelectMorpheme,
  onSelectBaseWord,
  existingWordIds,
  compact,
}: Props) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {segments.map((seg, idx) => {
        const st = STYLE_MAP[seg.type] || STYLE_MAP.stem;
        const isBase = seg.type === 'base' && seg.morphemeId.startsWith('base:');
        const baseWordId = isBase ? `w:${seg.morphemeId.slice(5)}` : '';
        const baseExistsInBook = Boolean(isBase && onSelectBaseWord && existingWordIds?.has(baseWordId));
        const morphClickable = Boolean(
          onSelectMorpheme && seg.morphemeId && !seg.morphemeId.startsWith('base:') && seg.type !== 'stem'
        );
        const clickable = morphClickable || baseExistsInBook;

        const title = morphClickable
          ? `点击进入「${seg.text}」词素精讲`
          : baseExistsInBook
            ? `点击跳转基础词「${seg.morphemeId.slice(5)}」精讲`
            : isBase
              ? `独立基础单词：${seg.morphemeId.slice(5)}（${seg.gloss}）`
              : seg.type === 'stem'
                ? `词干「${seg.text}」建议结合释义整体记忆`
                : seg.gloss;

        return (
          <span key={`${seg.text}-${idx}`} className="inline-flex items-center gap-1">
            {idx > 0 && <span className="text-xs rc-muted font-medium">+</span>}
            <button
              type="button"
              disabled={!clickable}
              onClick={() => {
                if (morphClickable) onSelectMorpheme?.(seg.morphemeId);
                else if (baseExistsInBook) onSelectBaseWord?.(baseWordId);
              }}
              title={title}
              className={`inline-flex items-center gap-1 rounded-md border transition-colors ${
                compact ? 'px-1.5 py-0.5 text-xs' : 'px-2 py-0.5 text-xs'
              } ${st.bg} ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <span className="font-mono font-semibold">{seg.text}</span>
              <span className="opacity-80 text-[11px]">({shortGloss(seg.gloss)})</span>
              {baseExistsInBook && <span className="text-[10px] opacity-70">↗</span>}
            </button>
          </span>
        );
      })}
    </div>
  );
});
