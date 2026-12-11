import { useEffect, useRef } from 'react';
import { ArrowLeft, ChevronRight, CornerUpLeft } from 'lucide-react';
import type { ExploreNode } from '../engine/types';

interface Props {
  trail: ExploreNode[];
  onBack: () => void;
  onJumpToIndex: (index: number) => void;
}

/**
 * Compact, clickable breadcrumb bar shown at the top of WordSpotlightModal & MorphemeDrawer
 * whenever the learner drills deeper (word -> root -> related word -> ...), ensuring they
 * can always step back 1 level, click any prior node, or jump straight back to the origin.
 */
export function ExploreTrailBar({ trail, onBack, onJumpToIndex }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Keep the latest active node scrolled into view on deep (5+ hop) trails
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [trail.length]);

  if (trail.length <= 1) return null;

  const origin = trail[0];
  const prev = trail[trail.length - 2];

  return (
    <div className="px-4 sm:px-5 py-2 border-b rc-border bg-amber-50/85 dark:bg-amber-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer shrink-0"
          title={`返回上一步：${prev.label}（快捷键 Backspace 或 Alt+←）`}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          返回 {prev.label}
        </button>

        <div ref={scrollRef} data-no-swipe="true" className="flex items-center gap-0.5 min-w-0 overflow-x-auto py-0.5 pl-1">
          {trail.map((node, idx) => {
            const isLast = idx === trail.length - 1;
            const kindTag = node.kind === 'morpheme' ? '素' : null;
            return (
              <span key={`${node.kind}-${node.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
                {idx > 0 && <ChevronRight className="w-3 h-3 rc-muted shrink-0" />}
                {isLast ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-200 px-1.5 py-0.5 rounded bg-amber-500/15">
                    {kindTag && <span className="text-[10px] opacity-75">[{kindTag}]</span>}
                    {node.label}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onJumpToIndex(idx)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-amber-500/15 text-stone-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-300 transition-colors cursor-pointer"
                    title={`点击直接跳回「${node.label}」`}
                  >
                    {kindTag && <span className="text-[10px] opacity-65">[{kindTag}]</span>}
                    {node.label}
                  </button>
                )}
              </span>
            );
          })}
        </div>
      </div>

      {trail.length >= 3 && (
        <button
          type="button"
          onClick={() => onJumpToIndex(0)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold rc-card border rc-border hover:border-amber-500 text-amber-700 dark:text-amber-300 transition-colors cursor-pointer shrink-0"
          title={`一键回到最初学习的「${origin.label}」`}
        >
          <CornerUpLeft className="w-3.5 h-3.5" />
          回到起点
        </button>
      )}
    </div>
  );
}
