import { useEffect, useRef } from 'react';
import { X, Volume2, BookOpen, CheckCircle2, Sparkles, Maximize2 } from 'lucide-react';
import type { ExploreNode, MorphemeItem, SrsRecord, WordEntry, WordFamily } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { ExploreTrailBar } from './ExploreTrailBar';
import { MorphemeBlocks } from './MorphemeChip';
import { PhoneticChips } from './PhoneticChips';
import { resolveWordIpa } from '../engine/phonetics';
import { speakWord } from '../utils/speech';

interface Props {
  morpheme: MorphemeItem | null;
  linkedFamily?: WordFamily | null;
  wordsById: Map<string, WordEntry>;
  srsMap: Record<string, SrsRecord>;
  accent: 'en-US' | 'en-GB';
  speechRate: number;
  exploreTrail?: ExploreNode[];
  onExploreBack?: () => void;
  onExploreJump?: (index: number) => void;
  onClose: () => void;
  onSelectMorpheme: (id: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onToggleMorphemeMastered: (id: string) => void;
  onJumpToFamily?: (familyId: string) => void;
}

const TYPE_BADGE: Record<MorphemeItem['type'], { label: string; cls: string }> = {
  prefix: { label: '前缀 Prefix', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' },
  root: { label: '词根 Root', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  suffix: { label: '后缀 Suffix', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' },
};

export function MorphemeDrawer({
  morpheme,
  linkedFamily,
  wordsById,
  srsMap,
  accent,
  speechRate,
  exploreTrail = [],
  onExploreBack,
  onExploreJump,
  onClose,
  onSelectMorpheme,
  onSelectWord,
  onToggleMorphemeMastered,
  onJumpToFamily,
}: Props) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [morpheme?.id]);

  if (!morpheme) return null;

  const badge = TYPE_BADGE[morpheme.type];
  const fullRelatedWords = morpheme.wordIds.map((id) => wordsById.get(id)).filter((w): w is WordEntry => Boolean(w));
  const partialRelatedWords = (morpheme.partialWordIds || [])
    .map((id) => wordsById.get(id))
    .filter((w): w is WordEntry => Boolean(w));
  const allRelatedIds = [...morpheme.wordIds, ...(morpheme.partialWordIds || [])];
  const isMastered = srsMap[morpheme.id]?.status === 'mastered';

  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/45" onClick={onClose}>
      <div
        className="w-full max-w-lg h-full rc-card border-l shadow-lg flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {onExploreBack && onExploreJump && (
          <ExploreTrailBar trail={exploreTrail} onBack={onExploreBack} onJumpToIndex={onExploreJump} />
        )}
        {/* Header */}
        <div className="p-5 border-b rc-border flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
              <span className="text-xs rc-muted">{morpheme.category}</span>
            </div>
            <h2 className="text-2xl font-bold font-mono tracking-tight">{morpheme.display}</h2>
            <p className="text-base font-medium mt-1 text-amber-700 dark:text-amber-400">{morpheme.meaning}</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 overflow-y-auto rc-scroll-pane p-5 space-y-5">
          {/* Action bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onToggleMorphemeMastered(morpheme.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors cursor-pointer ${
                isMastered
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'rc-subtle rc-border hover:border-emerald-500'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              {isMastered ? '已掌握该词素' : '标记词素已掌握'}
            </button>
            {linkedFamily && linkedFamily.count >= 2 && onJumpToFamily && (
              <button
                onClick={() => onJumpToFamily(linkedFamily.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
              >
                <BookOpen className="w-4 h-4" />
                进入该词根完整词族 ({linkedFamily.count} 词)
              </button>
            )}
          </div>

          {/* Info box */}
          <div className="rc-subtle rounded-xl p-4 space-y-2.5 text-sm">
            {morpheme.posEffect && (
              <div>
                <span className="font-semibold">词性作用：</span>
                <span>{morpheme.posEffect}</span>
              </div>
            )}
            <div>
              <span className="font-semibold">常见变体：</span>
              <span className="font-mono text-xs bg-black/5 dark:bg-white/10 px-2 py-0.5 rounded">
                {morpheme.variants.join('  /  ')}
              </span>
            </div>
            <div>
              <span className="font-semibold">词源出处：</span>
              <span className="rc-muted">{morpheme.origin}</span>
            </div>
            <div className="pt-1 border-t rc-border flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{morpheme.mnemonic}</p>
            </div>
          </div>

          {/* Related words in current book */}
          <div className="space-y-5">
            {fullRelatedWords.length === 0 && partialRelatedWords.length === 0 ? (
              <div className="text-sm rc-muted rc-subtle rounded-xl p-4 text-center">
                当前词书暂未收录含该词素的词条，但你可以提前掌握以便后续迁移到其他词书。
              </div>
            ) : (
              <>
                {fullRelatedWords.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-semibold text-sm">
                        完全构词关联（{fullRelatedWords.length} 词 · 点击单词放大精讲）
                      </h3>
                    </div>
                    <div className="space-y-2.5">
                      {fullRelatedWords.map((w) => {
                        const fBadge = getFormationBadge(w);
                        return (
                          <div key={w.id} className="rc-card rc-cv-card rounded-xl p-3.5 space-y-2 group">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectWord(w.id, allRelatedIds)}
                                  className="font-word text-lg font-bold hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer truncate text-left"
                                  title="点击深入查看精讲（顶部可随时一键返回当前词素）"
                                >
                                  {w.word}
                                </button>
                                <button
                                  onClick={() => speakWord(w.word, accent, speechRate)}
                                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-600 cursor-pointer shrink-0"
                                  title="朗读"
                                >
                                  <Volume2 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onSelectWord(w.id, allRelatedIds)}
                                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-600 opacity-60 group-hover:opacity-100 cursor-pointer shrink-0"
                                  title="放大精讲卡片（可返回当前词素）"
                                >
                                  <Maximize2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${fBadge.badgeCls}`}
                                  title={fBadge.hint}
                                >
                                  {fBadge.shortLabel}
                                </span>
                                {srsMap[w.id]?.status === 'mastered' && (
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                    已掌握
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="-mt-0.5">
                              <PhoneticChips
                                ipa={w.ipa || resolveWordIpa(w.canonical)}
                                word={w.word}
                                accent={accent}
                                speechRate={speechRate}
                              />
                            </div>
                            <p className="text-sm">{w.definition}</p>
                            <MorphemeBlocks
                              segments={w.segments}
                              onSelectMorpheme={onSelectMorpheme}
                              onSelectBaseWord={(wid) => onSelectWord(wid, allRelatedIds)}
                              existingWordIds={wordsById}
                              compact
                            />
                            {w.bridge && <p className="text-xs rc-muted leading-relaxed">{w.bridge}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {partialRelatedWords.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-semibold text-sm text-teal-700 dark:text-teal-300">
                        含该词缀提示 · 半透明词（{partialRelatedWords.length} 词）
                      </h3>
                    </div>
                    <div className="space-y-2.5">
                      {partialRelatedWords.map((w) => (
                        <div
                          key={w.id}
                          className="rc-card rc-cv-card rounded-xl p-3.5 space-y-2 group border-teal-200/70 dark:border-teal-800/50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => onSelectWord(w.id, allRelatedIds)}
                                className="font-word text-lg font-bold hover:text-teal-700 dark:hover:text-teal-400 transition-colors cursor-pointer truncate text-left"
                                title="点击深入查看精讲"
                              >
                                {w.word}
                              </button>
                              <button
                                onClick={() => speakWord(w.word, accent, speechRate)}
                                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-teal-600 cursor-pointer shrink-0"
                                title="朗读"
                              >
                                <Volume2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onSelectWord(w.id, allRelatedIds)}
                                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-teal-600 opacity-60 group-hover:opacity-100 cursor-pointer shrink-0"
                                title="放大精讲卡片"
                              >
                                <Maximize2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-700/70 shrink-0">
                              词缀提示
                            </span>
                          </div>
                          <div className="-mt-0.5">
                            <PhoneticChips
                              ipa={w.ipa || resolveWordIpa(w.canonical)}
                              word={w.word}
                              accent={accent}
                              speechRate={speechRate}
                            />
                          </div>
                          <p className="text-sm">{w.definition}</p>
                          <MorphemeBlocks segments={w.segments} onSelectMorpheme={onSelectMorpheme} compact />
                          {w.bridge && <p className="text-xs rc-muted leading-relaxed">{w.bridge}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
