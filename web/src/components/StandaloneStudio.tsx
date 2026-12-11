import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Volume2,
  CheckCircle2,
  Star,
  Eye,
  EyeOff,
  Search,
  AlertCircle,
  Layers,
  Sparkles,
  ArrowRight,
  Maximize2,
  StickyNote,
  X,
  Play,
  Square,
  ChevronLeft,
  ChevronRight,
  Undo2,
} from 'lucide-react';
import type { SrsRecord, UserSettings, WordEntry } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { MorphemeBlocks } from './MorphemeChip';
import { PhoneticChips } from './PhoneticChips';
import { resolveWordIpa } from '../engine/phonetics';
import { cancelSpeechSequence, cleanWordForSpeech, speakSequence, speakWord } from '../utils/speech';
import { useSwipeNav } from '../utils/useSwipeNav';

interface Props {
  words: WordEntry[];
  wordsById: Map<string, WordEntry>;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  settings: UserSettings;
  isOverlayOpen?: boolean;
  focusWord?: string | null;
  onClearFocusWord?: () => void;
  onSelectMorpheme?: (morphemeId: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onRateWord: (wordId: string, q: 1 | 2 | 3) => void;
  onRestoreWordSrs?: (wordId: string, prevRecord: SrsRecord | undefined) => void;
  onToggleMastered: (wordId: string) => void;
  onToggleStar: (wordId: string) => void;
  onToggleMask: () => void;
  onToggleAccent?: () => void;
}

const GROUP_SIZE = 20;

/**
 * Compute per-character diff mask for `a` relative to `b` using LCS alignment.
 * True means the character at index `i` in `a` is an insertion/substitution not aligned with `b`.
 */
export function computeAlignedDiffMask(a: string, b: string): boolean[] {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return [];
  if (lb === 0) return new Array<boolean>(la).fill(true);

  const sa = a.toLowerCase();
  const sb = b.toLowerCase();
  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(0));
  for (let i = la - 1; i >= 0; i--) {
    for (let j = lb - 1; j >= 0; j--) {
      if (sa[i] === sb[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const mask = new Array<boolean>(la).fill(true);
  let i = 0;
  let j = 0;
  while (i < la && j < lb) {
    if (sa[i] === sb[j]) {
      mask[i] = false;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return mask;
}

function highlightDiff(a: string, b: string) {
  const mask = computeAlignedDiffMask(a, b);
  return (
    <span className="font-word text-lg font-bold tracking-wide">
      {a.split('').map((ch, idx) => (
        <span
          key={idx}
          className={mask[idx] ? 'text-rose-600 dark:text-rose-400 underline decoration-rose-400/70' : ''}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

export function StandaloneStudio({
  words,
  wordsById,
  srsMap,
  notesMap,
  settings,
  isOverlayOpen = false,
  focusWord,
  onClearFocusWord,
  onSelectMorpheme,
  onSelectWord,
  onRateWord,
  onRestoreWordSrs,
  onToggleMastered,
  onToggleStar,
  onToggleMask,
  onToggleAccent,
}: Props) {
  const [mode, setMode] = useState<'groups' | 'confusables' | 'flashcard'>('groups');
  const [tierFilter, setTierFilter] = useState<'all' | 'partial_affix' | 'pure'>('all');
  const [selectedAffixId, setSelectedAffixId] = useState<string | null>(null);
  const [groupIdx, setGroupIdx] = useState(0);
  const [filterStatus, setFilterStatus] = useState<'all' | 'unmastered' | 'starred'>('all');
  const [query, setQuery] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [flashIdx, setFlashIdx] = useState(0);
  const [flashSlideDir, setFlashSlideDir] = useState<'next' | 'prev'>('next');
  const [flipped, setFlipped] = useState(false);
  const [speakingWordId, setSpeakingWordId] = useState<string | null>(null);
  const [lastUndo, setLastUndo] = useState<{
    wordId: string;
    wordLabel: string;
    prevRecord: SrsRecord | undefined;
    prevIdx: number;
  } | null>(null);

  // Jump directly to a focused word when navigated from Ctrl+K CommandSearch
  useEffect(() => {
    if (focusWord) {
      setMode('groups');
      setTierFilter('all');
      setSelectedAffixId(null);
      setFilterStatus('all');
      setQuery(focusWord);
      setGroupIdx(0);
    }
  }, [focusWord]);

  const partialAffixCount = useMemo(
    () => words.filter((w) => w.subType === 'partial_affix').length,
    [words]
  );
  const pureStandaloneCount = words.length - partialAffixCount;

  // Aggregate recognized prefixes & suffixes among partial_affix words for quick batch drilling
  const partialAffixGroups = useMemo(() => {
    const map = new Map<string, { id: string; label: string; type: 'prefix' | 'suffix'; count: number }>();
    for (const w of words) {
      if (w.subType !== 'partial_affix') continue;
      const seen = new Set<string>();
      for (const seg of w.segments) {
        if ((seg.type === 'prefix' || seg.type === 'suffix') && seg.morphemeId && !seen.has(seg.morphemeId)) {
          seen.add(seg.morphemeId);
          const existing = map.get(seg.morphemeId);
          if (existing) {
            existing.count += 1;
          } else {
            const label = seg.type === 'prefix' ? `${seg.text}-` : `-${seg.text}`;
            map.set(seg.morphemeId, { id: seg.morphemeId, label, type: seg.type, count: 1 });
          }
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [words]);

  // Dynamically derive confusable pairs among current visible standalone words
  // (automatically updates when singleRootInDerivative setting is toggled!)
  const dynamicConfusablePairs = useMemo(() => {
    const idSet = new Set(words.map((w) => w.id));
    const seen = new Set<string>();
    const pairs: [WordEntry, WordEntry][] = [];
    for (const w of words) {
      for (const cid of w.confusables) {
        if (!idSet.has(cid)) continue;
        const other = wordsById.get(cid);
        if (!other) continue;
        const key = w.id < cid ? `${w.id}|${cid}` : `${cid}|${w.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push([w, other]);
        }
      }
    }
    return pairs;
  }, [words, wordsById]);

  const filteredWords = useMemo(() => {
    const q = query.trim().toLowerCase();
    return words
      .filter((w) => {
        if (tierFilter === 'partial_affix' && w.subType !== 'partial_affix') return false;
        if (tierFilter === 'pure' && w.subType === 'partial_affix') return false;
        if (selectedAffixId) {
          if (!w.segments.some((s) => s.morphemeId === selectedAffixId)) return false;
        }
        return true;
      })
      .filter((w) => {
        if (filterStatus === 'unmastered') return srsMap[w.id]?.status !== 'mastered';
        if (filterStatus === 'starred') return Boolean(srsMap[w.id]?.starred);
        return true;
      })
      .filter((w) => !q || w.word.toLowerCase().includes(q) || w.definition.toLowerCase().includes(q));
  }, [words, tierFilter, selectedAffixId, filterStatus, query, srsMap]);

  const totalGroups = Math.max(1, Math.ceil(filteredWords.length / GROUP_SIZE));
  const safeGroup = Math.min(groupIdx, totalGroups - 1);
  const groupWords = filteredWords.slice(safeGroup * GROUP_SIZE, (safeGroup + 1) * GROUP_SIZE);
  const groupWordIds = useMemo(() => groupWords.map((w) => w.id), [groupWords]);

  useEffect(() => {
    setSpeakingWordId(null);
    return () => cancelSpeechSequence();
  }, [safeGroup, mode]);

  const handleTogglePlayGroup = () => {
    if (speakingWordId) {
      cancelSpeechSequence();
      setSpeakingWordId(null);
      return;
    }
    if (groupWords.length === 0) return;
    const steps = groupWords.map((w) => ({
      text: cleanWordForSpeech(w.word, settings.accent),
      rate: settings.speechRate,
      pauseMs: 420,
      onStart: () => setSpeakingWordId(w.id),
    }));
    speakSequence(steps, settings.accent, () => setSpeakingWordId(null));
  };

  const masteredTotal = words.filter((w) => srsMap[w.id]?.status === 'mastered').length;
  const safeFlashIdx = filteredWords.length > 0 ? flashIdx % filteredWords.length : 0;
  const activeFlash = filteredWords[safeFlashIdx];

  // Reset reveal state on mask toggle
  useEffect(() => {
    setRevealedIds(new Set());
  }, [settings.maskChinese]);

  // Reset flashcard index on filter/query change
  useEffect(() => {
    setFlashIdx(0);
    setFlipped(false);
    setLastUndo(null);
  }, [tierFilter, selectedAffixId, filterStatus, query]);

  const goFlashPrev = useCallback(() => {
    if (filteredWords.length <= 1) return;
    setFlashSlideDir('prev');
    setFlipped(false);
    setFlashIdx((i) => (i - 1 + filteredWords.length) % filteredWords.length);
  }, [filteredWords.length]);

  const goFlashNext = useCallback(() => {
    if (filteredWords.length <= 1) return;
    setFlashSlideDir('next');
    setFlipped(false);
    setFlashIdx((i) => (i + 1) % filteredWords.length);
  }, [filteredWords.length]);

  const handleFlashRate = useCallback(
    (q: 1 | 2 | 3) => {
      if (!activeFlash) return;
      const prevRec = srsMap[activeFlash.id];
      const willBeRemoved =
        filterStatus === 'unmastered' && q === 3 && (prevRec?.reps || 0) + 1 >= 2;
      setLastUndo({
        wordId: activeFlash.id,
        wordLabel: activeFlash.word,
        prevRecord: prevRec,
        prevIdx: safeFlashIdx,
      });
      setFlashSlideDir('next');
      onRateWord(activeFlash.id, q);
      setFlipped(false);
      if (!willBeRemoved) {
        setFlashIdx((i) => (i + 1) % Math.max(1, filteredWords.length));
      }
    },
    [activeFlash, srsMap, filterStatus, safeFlashIdx, onRateWord, filteredWords.length]
  );

  const handleUndoFlashRate = useCallback(() => {
    if (!lastUndo) return;
    setFlashSlideDir('prev');
    onRestoreWordSrs?.(lastUndo.wordId, lastUndo.prevRecord);
    setFlashIdx(lastUndo.prevIdx);
    setFlipped(true);
    setLastUndo(null);
  }, [lastUndo, onRestoreWordSrs]);

  const flashSwipeHandlers = useSwipeNav({
    onSwipeLeft: goFlashNext,
    onSwipeRight: goFlashPrev,
    disabled: isOverlayOpen || mode !== 'flashcard',
  });

  // Keyboard shortcuts for standalone flashcard mode (with proper dependency array)
  useEffect(() => {
    if (mode !== 'flashcard' || isOverlayOpen || !activeFlash) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goFlashPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goFlashNext();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key.toLowerCase() === 'r') {
        speakWord(activeFlash.word, settings.accent, settings.speechRate);
      } else if (e.key.toLowerCase() === 's') {
        onToggleStar(activeFlash.id);
      } else if (flipped && ['1', '2', '3'].includes(e.key)) {
        handleFlashRate(Number(e.key) as 1 | 2 | 3);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, isOverlayOpen, activeFlash, flipped, settings.accent, settings.speechRate, goFlashPrev, goFlashNext, handleFlashRate, onToggleStar]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="rc-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">其他独立词记忆专区（{words.length} 词）</h1>
            <p className="text-xs rc-muted mt-0.5">
              包含 <strong className="text-teal-700 dark:text-teal-300">{partialAffixCount}</strong> 个「含词缀提示词」（已亮出高把握前后缀 + 灰色词干）与{' '}
              <strong>{pureStandaloneCount}</strong> 个「原生独立词」，按 20 词微型分组 + 形近词防混对比。
            </p>
          </div>
          <div className="text-xs rc-muted">
            独立词掌握：<strong className="text-emerald-700 dark:text-emerald-400">{masteredTotal}</strong> / {words.length}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setMode('groups')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                mode === 'groups' ? 'bg-emerald-600 text-white border-emerald-600' : 'rc-subtle rc-border'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              20 词分组记忆
            </button>
            <button
              onClick={() => setMode('confusables')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                mode === 'confusables' ? 'bg-rose-600 text-white border-rose-600' : 'rc-subtle rc-border'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              形近易混词对比 ({dynamicConfusablePairs.length} 对)
            </button>
            <button
              onClick={() => {
                setMode('flashcard');
                setFlashIdx(0);
                setFlipped(false);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                mode === 'flashcard' ? 'bg-amber-600 text-white border-amber-600' : 'rc-subtle rc-border'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              沉浸闪卡刷词
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {onToggleAccent && (
              <button
                type="button"
                onClick={onToggleAccent}
                className="px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold rc-subtle border rc-border hover:border-emerald-500 transition-colors cursor-pointer"
                title="一键切换美式 / 英式发音口音"
              >
                {settings.accent === 'en-US' ? '美音 US' : '英音 UK'}
              </button>
            )}
            {mode === 'groups' && groupWords.length > 0 && (
              <button
                type="button"
                onClick={handleTogglePlayGroup}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  speakingWordId
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/70 dark:hover:bg-emerald-900/70'
                }`}
                title="按顺序自动朗读当前分组全部单词"
              >
                {speakingWordId ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {speakingWordId ? '停止连读' : `连读本组 (${groupWords.length})`}
              </button>
            )}
            <button
              onClick={onToggleMask}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                settings.maskChinese
                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-amber-600 dark:border-amber-600'
                  : 'rc-subtle rc-border'
              }`}
            >
              {settings.maskChinese ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {settings.maskChinese ? '遮罩自测中' : '遮罩释义'}
            </button>
          </div>
        </div>

        {mode !== 'confusables' && (
          <div className="space-y-2.5">
            {partialAffixCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ['all', `全部独立词 (${words.length})`],
                  ['partial_affix', `含词缀提示 (${partialAffixCount})`],
                  ['pure', `原生独立词 (${pureStandaloneCount})`],
                ] as const).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setTierFilter(k);
                      if (k !== 'partial_affix') setSelectedAffixId(null);
                      setGroupIdx(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      tierFilter === k
                        ? k === 'partial_affix'
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-stone-900 text-white border-stone-900 dark:bg-amber-600 dark:border-amber-600'
                        : 'rc-subtle rc-border rc-muted hover:text-current'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {tierFilter === 'partial_affix' && partialAffixGroups.length > 0 && (
              <div className="rounded-xl rc-subtle border rc-border p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] rc-muted">
                  <span>按已识别前缀 / 后缀聚合筛选刷词：</span>
                  {selectedAffixId && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAffixId(null);
                        setGroupIdx(0);
                      }}
                      className="text-teal-700 dark:text-teal-300 font-semibold hover:underline cursor-pointer"
                    >
                      重置词缀筛选
                    </button>
                  )}
                </div>
                <div className="flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto sm:overflow-y-auto sm:max-h-24 pb-0.5 sm:pb-0 rc-scroll-pane">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAffixId(null);
                      setGroupIdx(0);
                    }}
                    className={`px-2 py-0.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors shrink-0 ${
                      !selectedAffixId
                        ? 'bg-teal-600 text-white border-teal-600'
                        : 'rc-card rc-border rc-muted hover:text-current'
                    }`}
                  >
                    全部词缀 ({partialAffixCount})
                  </button>
                  {partialAffixGroups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setSelectedAffixId((prev) => (prev === g.id ? null : g.id));
                        setGroupIdx(0);
                      }}
                      className={`px-2 py-0.5 rounded-lg text-xs font-mono font-medium border cursor-pointer transition-colors shrink-0 ${
                        selectedAffixId === g.id
                          ? g.type === 'prefix'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-emerald-600 text-white border-emerald-600'
                          : g.type === 'prefix'
                            ? 'bg-blue-50/70 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60 hover:border-blue-400'
                            : 'bg-emerald-50/70 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60 hover:border-emerald-400'
                      }`}
                    >
                      {g.label} ({g.count})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setGroupIdx(0);
                    if (focusWord) onClearFocusWord?.();
                  }}
                  placeholder="搜索独立词、词缀提示或中文释义..."
                  className="w-full pl-9 pr-8 py-2 text-sm rounded-xl rc-subtle border rc-border focus:outline-none focus:border-emerald-500"
                />
                {query && (
                  <button
                    onClick={() => {
                      setQuery('');
                      setGroupIdx(0);
                      onClearFocusWord?.();
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rc-muted hover:text-current cursor-pointer"
                    aria-label="清除搜索"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="inline-flex rounded-xl border rc-border overflow-hidden text-xs">
                {([
                  ['all', '全部'],
                  ['unmastered', '未掌握'],
                  ['starred', '已标星'],
                ] as const).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => {
                      setFilterStatus(k);
                      setGroupIdx(0);
                    }}
                    className={`px-3 py-2 cursor-pointer ${
                      filterStatus === k ? 'bg-stone-900 text-white dark:bg-emerald-600' : 'rc-subtle rc-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mode 1: 20-word Micro Groups */}
      {mode === 'groups' && (
        <div className="space-y-4">
          {filteredWords.length === 0 ? (
            <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">当前筛选下没有匹配的独立词</div>
          ) : (
            <>
              {/* Group selector pills */}
              <div className="rc-card rounded-2xl p-3 flex flex-wrap gap-1.5 max-h-32 overflow-y-auto rc-scroll-pane">
                {Array.from({ length: totalGroups }, (_, idx) => {
                  const slice = filteredWords.slice(idx * GROUP_SIZE, (idx + 1) * GROUP_SIZE);
                  const done = slice.filter((w) => srsMap[w.id]?.status === 'mastered').length;
                  const active = idx === safeGroup;
                  return (
                    <button
                      key={idx}
                      onClick={() => setGroupIdx(idx)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : done === slice.length && slice.length > 0
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'rc-subtle rc-muted hover:text-current'
                      }`}
                    >
                      第 {idx + 1} 组 ({done}/{slice.length})
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {groupWords.map((w) => {
                  const rec = srsMap[w.id];
                  const mastered = rec?.status === 'mastered';
                  const starred = Boolean(rec?.starred);
                  const hidden = settings.maskChinese && !revealedIds.has(w.id);
                  const confWords = w.confusables
                    .map((cid) => wordsById.get(cid))
                    .filter((x): x is WordEntry => Boolean(x));

                  return (
                    <div
                      key={w.id}
                      className={`rc-card rc-cv-card rounded-2xl p-4 space-y-2.5 group transition-colors ${
                        speakingWordId === w.id
                          ? 'border-emerald-500 ring-2 ring-emerald-500/35'
                          : mastered
                          ? 'border-emerald-300/80 dark:border-emerald-800/70'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectWord(w.id, groupWordIds)}
                            className="font-word text-xl font-bold hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors cursor-pointer truncate text-left"
                            title="点击放大查看详情、易混词与笔记"
                          >
                            {w.word}
                          </button>
                          <button
                            onClick={() => speakWord(w.word, settings.accent, settings.speechRate)}
                            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-emerald-600 cursor-pointer shrink-0"
                            title="朗读发音"
                          >
                            <Volume2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectWord(w.id, groupWordIds)}
                            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-emerald-600 opacity-50 group-hover:opacity-100 cursor-pointer shrink-0"
                            title="放大精讲卡片"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {notesMap[w.id] && (
                            <button
                              type="button"
                              onClick={() => onSelectWord(w.id, groupWordIds)}
                              className="p-1.5 rounded-lg text-amber-600 cursor-pointer"
                              title="已写助记笔记（点击查看）"
                            >
                              <StickyNote className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => onToggleStar(w.id)}
                            className={`p-1.5 rounded-lg cursor-pointer ${starred ? 'text-amber-500' : 'rc-muted opacity-50 hover:opacity-100'}`}
                            title={starred ? '取消收藏' : '加入收藏'}
                          >
                            <Star className="w-4 h-4" fill={starred ? 'currentColor' : 'none'} />
                          </button>
                          <button
                            onClick={() => onToggleMastered(w.id)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                              mastered
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : rec?.status === 'learning'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                : 'rc-subtle rc-muted hover:text-emerald-700'
                            }`}
                            title={mastered ? '点击取消已掌握标记' : '一键标记已掌握'}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {mastered ? '已会' : rec?.status === 'learning' ? '学习中' : '记会'}
                          </button>
                        </div>
                      </div>

                      <div className="-mt-1 flex flex-wrap items-center justify-between gap-1.5">
                        <PhoneticChips
                          ipa={w.ipa || resolveWordIpa(w.canonical)}
                          word={w.word}
                          accent={settings.accent}
                          speechRate={settings.speechRate}
                        />
                        {w.subType === 'partial_affix' && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getFormationBadge(w).badgeCls}`}
                            title={getFormationBadge(w).hint}
                          >
                            含词缀提示
                          </span>
                        )}
                      </div>

                      {w.segments.length > 0 && (
                        <div className="space-y-1">
                          <MorphemeBlocks
                            segments={w.segments}
                            onSelectMorpheme={onSelectMorpheme}
                            compact
                          />
                          {w.bridge && !hidden && (
                            <p className="text-[11px] rc-muted leading-relaxed">{w.bridge}</p>
                          )}
                        </div>
                      )}

                      <div
                        onClick={() => settings.maskChinese && toggleReveal(w.id)}
                        className={`text-sm leading-relaxed rounded-xl p-2.5 rc-subtle ${hidden ? 'cursor-pointer text-center rc-muted text-xs' : ''}`}
                      >
                        {hidden ? '点击显示释义' : w.definition}
                      </div>

                      {confWords.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">易混形近：</span>
                          {confWords.map((cw) => (
                            <span
                              key={cw.id}
                              className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                              title={cw.definition}
                            >
                              <strong className="font-mono">{cw.word}</strong> ({cw.definition.slice(0, 12)})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {totalGroups > 1 && (
                <div className="rc-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={safeGroup === 0}
                    onClick={() => {
                      setGroupIdx(Math.max(0, safeGroup - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-emerald-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" /> 上一组
                  </button>
                  <span className="text-xs rc-muted tabular-nums font-medium">
                    第 {safeGroup + 1} / {totalGroups} 组
                  </span>
                  <button
                    type="button"
                    disabled={safeGroup >= totalGroups - 1}
                    onClick={() => {
                      setGroupIdx(Math.min(totalGroups - 1, safeGroup + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-emerald-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    下一组 <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Mode 2: Confusable Pairs */}
      {mode === 'confusables' &&
        (dynamicConfusablePairs.length === 0 ? (
          <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">
            当前词书的独立词中暂未检测到高相似度易混形近词对。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {dynamicConfusablePairs.map(([a, b], idx) => (
              <div key={`${a.id}-${b.id}-${idx}`} className="rc-card rounded-2xl p-4 grid grid-cols-2 gap-3 relative">
                <div className="space-y-1.5 pr-2 border-r rc-border">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectWord(a.id, [a.id, b.id])}
                      className="cursor-pointer hover:opacity-80 text-left"
                      title="点击放大对比"
                    >
                      {highlightDiff(a.word, b.word)}
                    </button>
                    <button
                      onClick={() => speakWord(a.word, settings.accent, settings.speechRate)}
                      className="p-1 rc-muted hover:text-amber-600 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed rc-muted">{a.definition}</p>
                </div>
                <div className="space-y-1.5 pl-1">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectWord(b.id, [a.id, b.id])}
                      className="cursor-pointer hover:opacity-80 text-left"
                      title="点击放大对比"
                    >
                      {highlightDiff(b.word, a.word)}
                    </button>
                    <button
                      onClick={() => speakWord(b.word, settings.accent, settings.speechRate)}
                      className="p-1 rc-muted hover:text-amber-600 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed rc-muted">{b.definition}</p>
                </div>
              </div>
            ))}
          </div>
        ))}

      {/* Mode 3: Immersive Flashcard */}
      {mode === 'flashcard' &&
        (activeFlash ? (
          <div className="max-w-xl mx-auto rc-card rounded-2xl p-6 md:p-7 text-center space-y-5" {...flashSwipeHandlers}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs rc-muted">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={filteredWords.length <= 1}
                  onClick={goFlashPrev}
                  className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg rc-subtle border rc-border hover:border-emerald-500 hover:text-current disabled:opacity-35 cursor-pointer transition-colors"
                  title="上一词 (← 或右滑)"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一词
                </button>
                <span className="tabular-nums px-1 font-medium">
                  {safeFlashIdx + 1} / {filteredWords.length}
                </span>
                <button
                  type="button"
                  disabled={filteredWords.length <= 1}
                  onClick={goFlashNext}
                  className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg rc-subtle border rc-border hover:border-emerald-500 hover:text-current disabled:opacity-35 cursor-pointer transition-colors"
                  title="下一词 (→ 或左滑)"
                >
                  下一词 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                {lastUndo && onRestoreWordSrs && (
                  <button
                    type="button"
                    onClick={handleUndoFlashRate}
                    className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                    title={`撤销对「${lastUndo.wordLabel}」的评分并退回该词`}
                  >
                    <Undo2 className="w-3.5 h-3.5" /> 撤销 ({lastUndo.wordLabel})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onToggleStar(activeFlash.id)}
                  className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    srsMap[activeFlash.id]?.starred ? 'text-amber-500 font-semibold' : 'hover:text-amber-500'
                  }`}
                  title="收藏 / 取消标星 (S)"
                >
                  <Star className="w-3.5 h-3.5" fill={srsMap[activeFlash.id]?.starred ? 'currentColor' : 'none'} />
                  {srsMap[activeFlash.id]?.starred ? '已标星' : '标星'}
                </button>
                <button
                  onClick={() => speakWord(activeFlash.word, settings.accent, settings.speechRate)}
                  className="inline-flex items-center gap-1 hover:text-amber-600 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" /> 朗读 (R)
                </button>
              </div>
            </div>
            <div
              key={`stand-${safeFlashIdx}-${activeFlash.id}`}
              onClick={() => setFlipped((f) => !f)}
              className={`min-h-[200px] rounded-2xl rc-subtle border rc-border p-6 flex flex-col items-center justify-center cursor-pointer select-none hover:border-emerald-500 transition-colors ${
                flashSlideDir === 'prev' ? 'rc-slide-prev' : 'rc-slide-next'
              }`}
            >
              <div className="font-word text-4xl font-bold">{activeFlash.word}</div>
              {!flipped ? (
                <p className="text-xs rc-muted mt-4">点击卡片或按 Space 查看音标与释义</p>
              ) : (
                <div className="mt-4 space-y-2.5 max-w-md flex flex-col items-center">
                  <div onClick={(e) => e.stopPropagation()} data-no-swipe="true">
                    <PhoneticChips
                      ipa={activeFlash.ipa || resolveWordIpa(activeFlash.canonical)}
                      word={activeFlash.word}
                      accent={settings.accent}
                      speechRate={settings.speechRate}
                    />
                  </div>
                  <p className="text-base leading-relaxed">{activeFlash.definition}</p>
                  {activeFlash.segments.length > 0 && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      data-no-swipe="true"
                      className="flex flex-col items-center gap-1.5 pt-1"
                    >
                      <MorphemeBlocks
                        segments={activeFlash.segments}
                        onSelectMorpheme={onSelectMorpheme}
                        compact
                      />
                      {activeFlash.bridge && (
                        <p className="text-xs rc-muted text-center leading-relaxed">{activeFlash.bridge}</p>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectWord(activeFlash.id, filteredWords.map((w) => w.id));
                    }}
                    className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer pt-1"
                  >
                    <Maximize2 className="w-3 h-3" /> 放大精讲 / 记笔记
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <button
                onClick={() => handleFlashRate(1)}
                className="py-2.5 rounded-xl text-sm font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/80 dark:hover:bg-rose-900/70 transition-colors cursor-pointer"
              >
                1 · 忘记 (重来)
              </button>
              <button
                onClick={() => handleFlashRate(2)}
                className="py-2.5 rounded-xl text-sm font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/80 dark:hover:bg-amber-900/70 transition-colors cursor-pointer"
              >
                2 · 模糊 (1天后)
              </button>
              <button
                onClick={() => handleFlashRate(3)}
                className="py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer inline-flex items-center justify-center gap-1"
              >
                3 · 掌握 <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] rc-muted">快捷键：←/→ 切上一词/下一词（支持左右滑） · Space 翻面 · R 朗读 · 1/2/3 评分</p>
          </div>
        ) : (
          <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">当前筛选下没有独立词</div>
        ))}
    </div>
  );
}
