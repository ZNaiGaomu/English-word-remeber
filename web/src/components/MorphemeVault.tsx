import { useEffect, useMemo, useState } from 'react';
import { Search, CheckCircle2, Sparkles, RotateCcw, ArrowRight, X } from 'lucide-react';
import type { MorphemeItem, MorphemeType, SrsRecord, WordEntry } from '../engine/types';
import { useSwipeNav } from '../utils/useSwipeNav';

interface Props {
  morphemes: MorphemeItem[];
  wordsById: Map<string, WordEntry>;
  srsMap: Record<string, SrsRecord>;
  isOverlayOpen?: boolean;
  onSelectMorpheme: (id: string) => void;
  onSelectWord?: (wordId: string, contextWordIds?: string[]) => void;
  onToggleMastered: (id: string) => void;
}

const TABS: { key: MorphemeType; label: string; desc: string; color: string }[] = [
  { key: 'root', label: '核心词根库', desc: '决定单词的核心意象，学 1 个词根解锁一串派生词', color: 'text-amber-700 dark:text-amber-400' },
  { key: 'prefix', label: '高频前缀库', desc: '改变方向、否定、程度与时间，含辅音同化规律', color: 'text-blue-700 dark:text-blue-400' },
  { key: 'suffix', label: '派生后缀库', desc: '决定词性转换（名/动/形/副），快速识别词性', color: 'text-emerald-700 dark:text-emerald-400' },
];

export function MorphemeVault({
  morphemes,
  wordsById,
  srsMap,
  isOverlayOpen = false,
  onSelectMorpheme,
  onSelectWord,
  onToggleMastered,
}: Props) {
  const [mType, setMType] = useState<MorphemeType>('root');
  const [onlyInBook, setOnlyInBook] = useState(true);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [flashMode, setFlashMode] = useState(false);
  const [flashIdx, setFlashIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const byType = useMemo(() => morphemes.filter((m) => m.type === mType), [morphemes, mType]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    byType.forEach((m) => s.add(m.category));
    return ['全部', ...Array.from(s)];
  }, [byType]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return byType
      .filter((m) => (!onlyInBook || m.count > 0))
      .filter((m) => category === '全部' || m.category === category)
      .filter((m) => {
        if (!q) return true;
        return (
          m.display.toLowerCase().includes(q) ||
          m.meaning.toLowerCase().includes(q) ||
          m.mnemonic.toLowerCase().includes(q) ||
          m.variants.some((v) => v.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display));
  }, [byType, onlyInBook, category, query]);

  const masteredCount = filtered.filter((m) => srsMap[m.id]?.status === 'mastered').length;
  const activeFlash = filtered[flashIdx % Math.max(1, filtered.length)];

  const flashSwipeHandlers = useSwipeNav({
    onSwipeLeft: () => {
      if (filtered.length <= 1) return;
      setFlipped(false);
      setFlashIdx((i) => (i + 1) % filtered.length);
    },
    onSwipeRight: () => {
      if (filtered.length <= 1) return;
      setFlipped(false);
      setFlashIdx((i) => (i - 1 + filtered.length) % filtered.length);
    },
    disabled: !flashMode || isOverlayOpen || filtered.length <= 1,
  });

  useEffect(() => {
    setFlashIdx(0);
    setFlipped(false);
  }, [query, onlyInBook, category, mType]);

  useEffect(() => {
    if (!flashMode || isOverlayOpen || filtered.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') {
        setFlipped(false);
        setFlashIdx((i) => (i + 1) % filtered.length);
      } else if (e.key === 'ArrowLeft') {
        setFlipped(false);
        setFlashIdx((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key.toLowerCase() === 'm' && activeFlash) {
        onToggleMastered(activeFlash.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flashMode, isOverlayOpen, filtered.length, activeFlash, onToggleMastered]);

  return (
    <div className="space-y-5">
      {/* Header & Type Tabs */}
      <div className="rc-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">派生词素专学库（独立词根词缀库）</h1>
            <p className="text-xs rc-muted mt-0.5">
              点击任意词素进入专属精讲，查看变形规律与本词书全部衍生词；也可切换「词素速记闪卡」集中攻克。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setFlashMode((v) => !v);
                setFlashIdx(0);
                setFlipped(false);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                flashMode
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'rc-subtle rc-border hover:border-amber-500'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {flashMode ? '返回词素卡片墙' : '词素速记闪卡'}
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-3 gap-2.5">
          {TABS.map((t) => {
            const cnt = morphemes.filter((m) => m.type === t.key && (!onlyInBook || m.count > 0)).length;
            const active = mType === t.key;
            return (
              <button
                key={t.key}
                onClick={() => {
                  setMType(t.key);
                  setCategory('全部');
                  setFlashIdx(0);
                  setFlipped(false);
                }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                    : 'rc-border rc-subtle hover:border-stone-400'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`font-bold text-sm ${active ? t.color : ''}`}>{t.label}</span>
                  <span className="text-xs font-mono font-semibold rc-muted">{cnt}</span>
                </div>
                <p className="text-[11px] rc-muted mt-1 line-clamp-1 hidden sm:block">{t.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索词素拼写、变体或中文含义（如 spect / 看 / 向下）..."
              className="w-full pl-9 pr-8 py-2 text-sm rounded-xl rc-subtle border rc-border focus:outline-none focus:border-amber-500"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rc-muted hover:text-current cursor-pointer"
                aria-label="清除搜索"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-xs px-3 py-2 rounded-xl rc-subtle border rc-border cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyInBook}
              onChange={(e) => setOnlyInBook(e.target.checked)}
              className="accent-amber-600"
            />
            仅看本词书出现
          </label>

          <div className="text-xs rc-muted px-2">
            已掌握 <strong>{masteredCount}</strong> / {filtered.length}
          </div>
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`px-2.5 py-1 rounded-full text-xs transition-colors cursor-pointer ${
                category === c
                  ? 'bg-stone-900 text-white dark:bg-amber-600'
                  : 'rc-subtle rc-muted hover:text-current'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* Flashcard Mode */}
      {flashMode ? (
        activeFlash ? (
          <div className="max-w-xl mx-auto rc-card rounded-2xl p-7 text-center space-y-5" {...flashSwipeHandlers}>
            <div className="flex items-center justify-between text-xs rc-muted">
              <span>
                第 {(flashIdx % filtered.length) + 1} / {filtered.length} 个词素
              </span>
              <span>{activeFlash.category} · 本书 {activeFlash.count} 词</span>
            </div>

            <div
              onClick={() => setFlipped((f) => !f)}
              className="min-h-[210px] rounded-2xl rc-subtle border rc-border p-6 flex flex-col items-center justify-center cursor-pointer select-none transition-colors hover:border-amber-500"
            >
              <div className="font-mono text-3xl font-bold tracking-tight">{activeFlash.display}</div>
              {!flipped ? (
                <p className="text-xs rc-muted mt-4">点击卡片翻转查看核心含义与助记</p>
              ) : (
                <div className="mt-4 space-y-2.5 text-center">
                  <div className="text-lg font-bold text-amber-700 dark:text-amber-400">{activeFlash.meaning}</div>
                  {activeFlash.posEffect && <div className="text-xs rc-muted">词性功能：{activeFlash.posEffect}</div>}
                  <p className="text-xs rc-muted leading-relaxed max-w-md mx-auto">{activeFlash.mnemonic}</p>
                  {(() => {
                    const isPartialFallback =
                      activeFlash.wordIds.length === 0 && (activeFlash.partialWordIds?.length || 0) > 0;
                    const sampleIds = isPartialFallback
                      ? activeFlash.partialWordIds || []
                      : activeFlash.wordIds;
                    if (sampleIds.length === 0) return null;
                    return (
                      <div className="space-y-1.5 pt-2">
                        {isPartialFallback && (
                          <div className="text-[10px] text-teal-700 dark:text-teal-300 font-medium">
                            含该词缀提示示例（点击放大精讲）
                          </div>
                        )}
                        <div className="flex flex-wrap justify-center gap-1.5">
                          {sampleIds.slice(0, 6).map((wid) => {
                            const w = wordsById.get(wid);
                            return w ? (
                              <button
                                key={wid}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectWord?.(w.id, sampleIds);
                                }}
                                className="px-2.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10 hover:bg-amber-500/20 text-xs font-mono transition-colors cursor-pointer"
                                title={`${w.definition} · 点击放大精讲`}
                              >
                                {w.word}
                              </button>
                            ) : null;
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => {
                  setFlipped(false);
                  setFlashIdx((i) => (i - 1 + filtered.length) % filtered.length);
                }}
                className="px-4 py-2 rounded-xl text-sm rc-subtle border rc-border cursor-pointer"
              >
                上一个
              </button>
              <button
                onClick={() => onToggleMastered(activeFlash.id)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border cursor-pointer ${
                  srsMap[activeFlash.id]?.status === 'mastered'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'rc-subtle rc-border hover:border-emerald-500'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {srsMap[activeFlash.id]?.status === 'mastered' ? '已掌握' : '标记掌握'}
              </button>
              <button
                onClick={() => {
                  setFlipped(false);
                  setFlashIdx((i) => (i + 1) % filtered.length);
                }}
                className="inline-flex items-center gap-1 px-4 py-2 rounded-xl text-sm font-medium bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                下一个 <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={() => onSelectMorpheme(activeFlash.id)}
              className="text-xs text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              展开「{activeFlash.display}」全部关联词精讲 →
            </button>
            <p className="text-[11px] rc-muted">快捷键：←/→ 切词素（支持左右滑） · Space 翻面 · M 记会</p>
          </div>
        ) : (
          <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">没有匹配的词素</div>
        )
      ) : (
        /* Grid Wall */
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((m) => {
            const mastered = srsMap[m.id]?.status === 'mastered';
            const sampleWords = m.wordIds
              .slice(0, 4)
              .map((wid) => ({ wid, word: wordsById.get(wid)?.word }))
              .filter((x): x is { wid: string; word: string } => Boolean(x.word));
            const accentCls =
              m.type === 'prefix'
                ? 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50'
                : m.type === 'root'
                ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50'
                : 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50';

            return (
              <div
                key={m.id}
                onClick={() => onSelectMorpheme(m.id)}
                className="rc-card rc-cv-card rounded-2xl p-4 hover:border-amber-500 transition-colors cursor-pointer flex flex-col justify-between gap-3 group"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className={`font-mono text-sm font-bold px-2.5 py-1 rounded-lg ${accentCls}`}>
                      {m.display}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-xs font-semibold rc-muted">{m.count} 词</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleMastered(m.id);
                        }}
                        title={mastered ? '取消掌握标记' : '标记已掌握'}
                        className={`p-1 rounded-full transition-colors cursor-pointer ${
                          mastered ? 'text-emerald-600' : 'rc-muted opacity-40 hover:opacity-100'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="font-semibold text-sm">{m.meaning}</div>
                  {m.posEffect && <div className="text-[11px] rc-muted">词性：{m.posEffect}</div>}
                  <p className="text-xs rc-muted line-clamp-2 leading-relaxed">{m.mnemonic}</p>
                </div>

                {sampleWords.length > 0 && (
                  <div className="pt-2.5 border-t rc-border flex flex-wrap gap-1.5">
                    {sampleWords.map((sw) => (
                      <span key={sw.wid} className="text-[11px] font-mono px-2 py-0.5 rounded rc-subtle">
                        {sw.word}
                      </span>
                    ))}
                    {m.count > 4 && <span className="text-[11px] rc-muted px-1">+{m.count - 4}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {filtered.length === 0 && !flashMode && (
        <div className="rc-card rounded-2xl p-10 text-center space-y-2">
          <p className="text-sm rc-muted">未找到匹配的词素</p>
          <button
            onClick={() => {
              setQuery('');
              setCategory('全部');
              setOnlyInBook(false);
            }}
            className="inline-flex items-center gap-1 text-xs text-amber-700 hover:underline cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置筛选
          </button>
        </div>
      )}
    </div>
  );
}
