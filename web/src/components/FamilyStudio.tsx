import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2,
  CheckCircle2,
  Star,
  LayoutGrid,
  Table2,
  GitFork,
  Eye,
  EyeOff,
  Search,
  Sparkles,
  BookOpen,
  Maximize2,
  StickyNote,
  X,
  Play,
  Square,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { SrsRecord, UserSettings, WordEntry, WordFamily, WordSubType } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { MorphemeBlocks } from './MorphemeChip';
import { PhoneticChips } from './PhoneticChips';
import { resolveWordIpa } from '../engine/phonetics';
import { cancelSpeechSequence, cleanWordForSpeech, speakSequence, speakWord } from '../utils/speech';

interface Props {
  families: WordFamily[];
  wordsById: Map<string, WordEntry>;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  settings: UserSettings;
  selectedFamilyId: string | null;
  focusWord?: string | null;
  resetFilterSignal?: number;
  onClearFocusWord?: () => void;
  onSelectFamilyId: (id: string | null) => void;
  onSelectMorpheme: (morphemeId: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onToggleMastered: (wordId: string) => void;
  onToggleStar: (wordId: string) => void;
  onToggleMask: () => void;
  onToggleAccent?: () => void;
}

const SUB_TABS: { key: WordSubType; label: string; badge: string }[] = [
  { key: 'root_family', label: '核心词根族', badge: '≥2词同源' },
  { key: 'base_chain', label: '词缀 + 单词', badge: '独立词派生' },
  { key: 'compound', label: '透明合成词', badge: '双词复合' },
  { key: 'single_root', label: '单根精拆', badge: '单词剖析' },
];

export function FamilyStudio({
  families,
  wordsById,
  srsMap,
  notesMap,
  settings,
  selectedFamilyId,
  focusWord,
  resetFilterSignal = 0,
  onClearFocusWord,
  onSelectFamilyId,
  onSelectMorpheme,
  onSelectWord,
  onToggleMastered,
  onToggleStar,
  onToggleMask,
  onToggleAccent,
}: Props) {
  const [subTab, setSubTab] = useState<WordSubType>('root_family');
  const [viewMode, setViewMode] = useState<'cards' | 'matrix' | 'tree'>('cards');
  const [filterStatus, setFilterStatus] = useState<'all' | 'unmastered' | 'starred'>('all');
  const [query, setQuery] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [speakingWordId, setSpeakingWordId] = useState<string | null>(null);
  const contentPanelRef = useRef<HTMLDivElement>(null);

  const SINGLE_AFFIX_VIRTUAL_ID = '__single_affix_words__';

  // Group single-member base:* affix_word entries into a clean virtual group under the '词缀 + 单词' tab
  // so learners don't have to hunt for remind/renew/handy/allowance inside '单根精拆'.
  const singleAffixFamily = useMemo<WordFamily | null>(() => {
    const wordIds: string[] = [];
    for (const f of families) {
      if (f.subType === 'single_root' && f.id.startsWith('base:')) {
        for (const wid of f.wordIds) wordIds.push(wid);
      }
    }
    if (wordIds.length === 0) return null;
    return {
      id: SINGLE_AFFIX_VIRTUAL_ID,
      title: '单发词缀 + 单词',
      meaning: '基础独立词不在本书内，由常见基础词加前后缀派生的精拆词集中速览',
      mnemonic: '识别中间紫色已知基础单词 + 蓝/绿前后缀，一秒看穿词义',
      origin: '词缀 + 单词派生',
      subType: 'base_chain',
      morphemeId: null,
      wordIds,
      count: wordIds.length,
    };
  }, [families]);

  const normalizedFamilies = useMemo(() => {
    const base = families.filter((f) => !(f.subType === 'single_root' && f.id.startsWith('base:')));
    return singleAffixFamily ? [singleAffixFamily, ...base] : base;
  }, [families, singleAffixFamily]);

  const visibleTabs = useMemo(
    () => (settings.singleRootInDerivative ? SUB_TABS : SUB_TABS.filter((t) => t.key !== 'single_root')),
    [settings.singleRootInDerivative]
  );

  // Reset per-card reveal state whenever mask mode toggles
  useEffect(() => {
    setRevealedIds(new Set());
  }, [settings.maskChinese]);

  // If navigated to a specific single-root word from CommandSearch, pre-filter to surface it immediately
  useEffect(() => {
    if (focusWord) {
      setQuery(focusWord);
      setFilterStatus('all');
    }
  }, [focusWord]);

  // Clear stale search filter when returning to an anchored family
  useEffect(() => {
    if (resetFilterSignal > 0) {
      setQuery('');
    }
  }, [resetFilterSignal]);

  // Auto-fallback out of single_root tab if user disables singleRootInDerivative
  useEffect(() => {
    if (!settings.singleRootInDerivative && subTab === 'single_root') {
      setSubTab('root_family');
      onSelectFamilyId(null);
    }
  }, [settings.singleRootInDerivative, subTab, onSelectFamilyId]);

  // If navigated directly to a familyId, auto-switch its subTab
  useEffect(() => {
    if (selectedFamilyId) {
      if (selectedFamilyId === SINGLE_AFFIX_VIRTUAL_ID) {
        if (subTab !== 'base_chain') setSubTab('base_chain');
        return;
      }
      const f = families.find((x) => x.id === selectedFamilyId);
      if (f) {
        if (f.subType === 'single_root' && f.id.startsWith('base:')) {
          if (subTab !== 'base_chain') setSubTab('base_chain');
          onSelectFamilyId(SINGLE_AFFIX_VIRTUAL_ID);
          return;
        }
        if (f.subType !== subTab) {
          if (f.subType !== 'single_root' || settings.singleRootInDerivative) {
            setSubTab(f.subType);
          }
        }
      }
    }
  }, [selectedFamilyId, families, subTab, settings.singleRootInDerivative, onSelectFamilyId]);

  const tabFamilies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return normalizedFamilies
      .filter((f) => f.subType === subTab)
      .filter((f) => {
        if (filterStatus === 'unmastered') {
          if (!f.wordIds.some((wid) => srsMap[wid]?.status !== 'mastered')) return false;
        } else if (filterStatus === 'starred') {
          if (!f.wordIds.some((wid) => Boolean(srsMap[wid]?.starred))) return false;
        }
        if (!q) return true;
        if (f.title.toLowerCase().includes(q) || f.meaning.toLowerCase().includes(q)) return true;
        return f.wordIds.some((wid) => {
          const w = wordsById.get(wid);
          return w && (w.word.toLowerCase().includes(q) || w.definition.toLowerCase().includes(q));
        });
      });
  }, [normalizedFamilies, subTab, filterStatus, query, wordsById, srsMap]);

  const activeFamily = useMemo(() => {
    if (subTab === 'single_root') return null;
    return tabFamilies.find((f) => f.id === selectedFamilyId) || tabFamilies[0] || null;
  }, [tabFamilies, selectedFamilyId, subTab]);

  const activeFamilyIdx = useMemo(
    () => (activeFamily ? tabFamilies.findIndex((f) => f.id === activeFamily.id) : -1),
    [tabFamilies, activeFamily]
  );
  const prevFamily = activeFamilyIdx > 0 ? tabFamilies[activeFamilyIdx - 1] : null;
  const nextFamily =
    activeFamilyIdx >= 0 && activeFamilyIdx < tabFamilies.length - 1 ? tabFamilies[activeFamilyIdx + 1] : null;

  const singleRootWords = useMemo(() => {
    if (subTab !== 'single_root') return [];
    const out: WordEntry[] = [];
    for (const f of tabFamilies) {
      for (const wid of f.wordIds) {
        const w = wordsById.get(wid);
        if (w) out.push(w);
      }
    }
    return out;
  }, [subTab, tabFamilies, wordsById]);

  const activeWords = useMemo(() => {
    const q = query.trim().toLowerCase();
    const raw =
      subTab === 'single_root'
        ? singleRootWords
        : activeFamily
        ? activeFamily.wordIds.map((wid) => wordsById.get(wid)).filter((w): w is WordEntry => Boolean(w))
        : [];
    return raw.filter((w) => {
      if (filterStatus === 'unmastered' && srsMap[w.id]?.status === 'mastered') return false;
      if (filterStatus === 'starred' && !srsMap[w.id]?.starred) return false;
      if (activeFamily?.id === SINGLE_AFFIX_VIRTUAL_ID && q) {
        return w.word.toLowerCase().includes(q) || w.definition.toLowerCase().includes(q);
      }
      return true;
    });
  }, [subTab, singleRootWords, activeFamily, wordsById, filterStatus, srsMap, query]);

  const activeWordIds = useMemo(() => activeWords.map((w) => w.id), [activeWords]);

  useEffect(() => {
    setSpeakingWordId(null);
    return () => cancelSpeechSequence();
  }, [activeFamily?.id, subTab]);

  const handleTogglePlayFamily = () => {
    if (speakingWordId) {
      cancelSpeechSequence();
      setSpeakingWordId(null);
      return;
    }
    if (activeWords.length === 0) return;
    const steps = activeWords.map((w) => ({
      text: cleanWordForSpeech(w.word, settings.accent),
      rate: settings.speechRate,
      pauseMs: 420,
      onStart: () => setSpeakingWordId(w.id),
    }));
    speakSequence(steps, settings.accent, () => setSpeakingWordId(null));
  };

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
      {/* Top Bar */}
      <div className="rc-card rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {visibleTabs.map((t) => {
              const wordCnt = normalizedFamilies
                .filter((f) => f.subType === t.key)
                .reduce((acc, f) => acc + f.count, 0);
              const active = subTab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => {
                    setSubTab(t.key);
                    onSelectFamilyId(null);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-2 ${
                    active
                      ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                      : 'rc-subtle rc-border hover:border-amber-500'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                      active ? 'bg-white/20' : 'bg-black/5 dark:bg-white/10'
                    }`}
                  >
                    {wordCnt}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {onToggleAccent && (
              <button
                type="button"
                onClick={onToggleAccent}
                className="px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer"
                title="一键切换美式 / 英式发音口音"
              >
                {settings.accent === 'en-US' ? '美音 US' : '英音 UK'}
              </button>
            )}
            <button
              onClick={onToggleMask}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                settings.maskChinese
                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-amber-600 dark:border-amber-600'
                  : 'rc-subtle rc-border'
              }`}
              title="开启后隐藏中文释义，点击卡片揭晓自测"
            >
              {settings.maskChinese ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {settings.maskChinese ? '遮罩自测中' : '遮罩释义'}
            </button>
            <div className="inline-flex rounded-lg border rc-border overflow-hidden">
              <button
                onClick={() => setViewMode('cards')}
                className={`p-1.5 cursor-pointer ${viewMode === 'cards' ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted'}`}
                title="精讲卡片视图"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewMode('matrix')}
                className={`p-1.5 cursor-pointer ${viewMode === 'matrix' ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted'}`}
                title="词族对比矩阵视图"
              >
                <Table2 className="w-4 h-4" />
              </button>
              {subTab !== 'single_root' && (
                <button
                  onClick={() => setViewMode('tree')}
                  className={`p-1.5 cursor-pointer ${viewMode === 'tree' ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted'}`}
                  title="词族派生树视图"
                >
                  <GitFork className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (focusWord) onClearFocusWord?.();
              }}
              placeholder="筛选词族或单词（如 spect / port / 搬运 / 尊重）..."
              className="w-full pl-9 pr-8 py-2 text-sm rounded-xl rc-subtle border rc-border focus:outline-none focus:border-amber-500"
            />
            {query && (
              <button
                onClick={() => {
                  setQuery('');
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
                onClick={() => setFilterStatus(k)}
                className={`px-3 py-2 cursor-pointer ${
                  filterStatus === k ? 'bg-stone-900 text-white dark:bg-amber-600' : 'rc-subtle rc-muted'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Layout */}
      {subTab === 'single_root' ? (
        <div className="space-y-3">
          <div className="rc-card rounded-2xl p-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-base">单根精拆词库（{activeWords.length} 词）</h2>
              <p className="text-xs rc-muted mt-0.5">
                点击任意单词可放大精讲，点击彩色词素积木可随时查词素库。
              </p>
            </div>
          </div>
          <WordListView
            words={activeWords}
            wordsById={wordsById}
            activeWordIds={activeWordIds}
            viewMode={viewMode === 'tree' ? 'cards' : viewMode}
            srsMap={srsMap}
            notesMap={notesMap}
            settings={settings}
            revealedIds={revealedIds}
            onToggleReveal={toggleReveal}
            onSelectMorpheme={onSelectMorpheme}
            onSelectWord={onSelectWord}
            onToggleMastered={onToggleMastered}
            onToggleStar={onToggleStar}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Family Sidebar */}
          <div className="lg:col-span-4 xl:col-span-3 rc-card rounded-2xl p-2.5 max-h-56 lg:max-h-[72vh] overflow-y-auto rc-scroll-pane space-y-1">
            {tabFamilies.map((f) => {
              const selected = activeFamily?.id === f.id;
              const masteredInFam = f.wordIds.filter((wid) => srsMap[wid]?.status === 'mastered').length;
              return (
                <button
                  key={f.id}
                  onClick={() => {
                    onSelectFamilyId(f.id);
                    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                      window.requestAnimationFrame(() => {
                        contentPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      });
                    }
                  }}
                  className={`rc-cv-row w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                    selected
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold truncate">{f.title}</span>
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 tabular-nums ${
                        selected
                          ? 'bg-white/20 text-white'
                          : masteredInFam === f.count && f.count > 0
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'rc-subtle rc-muted'
                      }`}
                    >
                      {masteredInFam}/{f.count}
                    </span>
                  </div>
                  <p className={`text-xs mt-0.5 truncate ${selected ? 'text-amber-100' : 'rc-muted'}`}>
                    {f.meaning}
                  </p>
                </button>
              );
            })}
            {tabFamilies.length === 0 && (
              <div className="p-6 text-center text-xs rc-muted">当前筛选下无匹配词族</div>
            )}
          </div>

          {/* Right Active Family Workspace */}
          <div ref={contentPanelRef} className="lg:col-span-8 xl:col-span-9 space-y-4 scroll-mt-20">
            {activeFamily ? (
              <>
                {/* Family Banner */}
                <div className="rc-card rounded-2xl p-5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-2xl font-bold text-amber-700 dark:text-amber-400">
                          {activeFamily.title}
                        </span>
                        <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 font-semibold">
                          共 {activeFamily.count} 个同源派生词
                        </span>
                      </div>
                      <p className="text-base font-semibold mt-1">{activeFamily.meaning}</p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {activeWords.length > 0 && (
                        <button
                          type="button"
                          onClick={handleTogglePlayFamily}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                            speakingWordId
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70 dark:hover:bg-amber-900/70'
                          }`}
                          title="按顺序自动朗读本词族全部单词"
                        >
                          {speakingWordId ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          {speakingWordId ? '停止连读' : `连读本族 (${activeWords.length})`}
                        </button>
                      )}
                      {activeFamily.morphemeId && (
                        <button
                          onClick={() => onSelectMorpheme(activeFamily.morphemeId!)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          查看词素精讲卡片
                        </button>
                      )}
                    </div>
                  </div>
                  {activeFamily.mnemonic && (
                    <div className="flex items-start gap-2 text-xs rc-muted rc-subtle rounded-xl p-3">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">
                        {activeFamily.mnemonic}
                        {activeFamily.origin && ` （来源：${activeFamily.origin}）`}
                      </span>
                    </div>
                  )}
                </div>

                {viewMode === 'tree' ? (
                  <FamilyTreeView
                    family={activeFamily}
                    words={activeWords}
                    activeWordIds={activeWordIds}
                    srsMap={srsMap}
                    settings={settings}
                    onSelectWord={onSelectWord}
                    onSelectMorpheme={onSelectMorpheme}
                  />
                ) : (
                  <WordListView
                    words={activeWords}
                    wordsById={wordsById}
                    activeWordIds={activeWordIds}
                    viewMode={viewMode}
                    srsMap={srsMap}
                    notesMap={notesMap}
                    settings={settings}
                    revealedIds={revealedIds}
                    speakingWordId={speakingWordId}
                    onToggleReveal={toggleReveal}
                    onSelectMorpheme={onSelectMorpheme}
                    onSelectWord={onSelectWord}
                    onToggleMastered={onToggleMastered}
                    onToggleStar={onToggleStar}
                  />
                )}

                {tabFamilies.length > 1 && (
                  <div className="rc-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!prevFamily}
                      onClick={() => {
                        if (!prevFamily) return;
                        onSelectFamilyId(prevFamily.id);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4 shrink-0" />
                      <span className="truncate max-w-[160px]">
                        {prevFamily ? `上一词族：${prevFamily.title.split('/')[0].trim()}` : '已是首个词族'}
                      </span>
                    </button>
                    <span className="text-xs rc-muted tabular-nums font-medium">
                      {activeFamilyIdx + 1} / {tabFamilies.length}
                    </span>
                    <button
                      type="button"
                      disabled={!nextFamily}
                      onClick={() => {
                        if (!nextFamily) return;
                        onSelectFamilyId(nextFamily.id);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <span className="truncate max-w-[160px]">
                        {nextFamily ? `下一词族：${nextFamily.title.split('/')[0].trim()}` : '已是最后词族'}
                      </span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">请从左侧选择一个词族开始学习</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface TreeProps {
  family: WordFamily;
  words: WordEntry[];
  activeWordIds: string[];
  srsMap: Record<string, SrsRecord>;
  settings: UserSettings;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onSelectMorpheme: (morphemeId: string) => void;
}

function FamilyTreeView({ family, words, activeWordIds, srsMap, settings, onSelectWord, onSelectMorpheme }: TreeProps) {
  // Group words by leading prefix for clean etymological branching
  const branches = useMemo(() => {
    const groups = new Map<string, { label: string; gloss: string; morphemeId?: string; items: WordEntry[] }>();
    for (const w of words) {
      const firstPrefix = w.segments.find((s) => s.type === 'prefix');
      const key = firstPrefix ? firstPrefix.morphemeId : '__direct__';
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(w);
      } else {
        groups.set(key, {
          label: firstPrefix ? `${firstPrefix.text}-` : '无前缀 · 词根直构',
          gloss: firstPrefix ? firstPrefix.gloss.split(/[，；;,/]/)[0] : '直接加后缀或原形构词',
          morphemeId: firstPrefix?.morphemeId,
          items: [w],
        });
      }
    }
    return Array.from(groups.entries()).sort((a, b) => {
      if (a[0] === '__direct__') return -1;
      if (b[0] === '__direct__') return 1;
      return b[1].items.length - a[1].items.length;
    });
  }, [words]);

  if (words.length === 0) {
    return <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">当前筛选下没有可展示的词条</div>;
  }

  const masteredCount = words.filter((w) => srsMap[w.id]?.status === 'mastered').length;

  return (
    <div className="rc-card rounded-2xl p-5 sm:p-6 space-y-6">
      {/* Trunk Hub */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b rc-border">
        <div className="flex items-center gap-3">
          <div className="px-4 py-2.5 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-sm">
            <div className="font-mono text-lg font-bold leading-tight">{family.title}</div>
            <div className="text-[11px] text-amber-100 mt-0.5">{family.meaning}</div>
          </div>
          <div className="text-xs rc-muted space-y-0.5">
            <div className="font-semibold text-current">词族派生树 · 点击任意单词叶节点放大精讲</div>
            <div>
              已分出 {branches.length} 条前缀支脉 · 掌握 {masteredCount} / {words.length} 词
            </div>
          </div>
        </div>
      </div>

      {/* Prefix Branches */}
      <div className="space-y-4">
        {branches.map(([key, branch]) => (
          <div key={key} className="relative pl-5 border-l-2 border-amber-300/80 dark:border-amber-800/70 space-y-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 absolute -left-[6px] top-1.5 ring-4 ring-[var(--rc-surface)]" />
            <div className="flex items-center gap-2 flex-wrap">
              {branch.morphemeId ? (
                <button
                  type="button"
                  onClick={() => onSelectMorpheme(branch.morphemeId!)}
                  className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-700/80 dark:hover:bg-blue-900/70 cursor-pointer"
                  title="点击查看该前缀精讲"
                >
                  {branch.label}
                </button>
              ) : (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-lg rc-subtle rc-muted">{branch.label}</span>
              )}
              <span className="text-xs rc-muted">{branch.gloss}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {branch.items.map((w) => {
                const rec = srsMap[w.id];
                const mastered = rec?.status === 'mastered';
                const learning = rec?.status === 'learning';
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onSelectWord(w.id, activeWordIds)}
                    className={`text-left p-3 rounded-xl border transition-colors cursor-pointer group ${
                      mastered
                        ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-300/80 dark:border-emerald-800/60 hover:border-emerald-500'
                        : 'rc-subtle rc-border hover:border-amber-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            mastered ? 'bg-emerald-500' : learning ? 'bg-amber-400' : 'bg-stone-300 dark:bg-stone-600'
                          }`}
                        />
                        <span className="font-word font-bold text-base truncate group-hover:text-amber-700 dark:group-hover:text-amber-400">
                          {w.word}
                        </span>
                      </div>
                      <Maximize2 className="w-3.5 h-3.5 rc-muted opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </div>
                    <p className="text-xs rc-muted mt-1 line-clamp-1">
                      {settings.maskChinese ? '点击放大揭晓释义与演进' : w.definition}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface ListProps {
  words: WordEntry[];
  wordsById: Map<string, WordEntry>;
  activeWordIds: string[];
  viewMode: 'cards' | 'matrix';
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  settings: UserSettings;
  revealedIds: Set<string>;
  speakingWordId?: string | null;
  onToggleReveal: (id: string) => void;
  onSelectMorpheme: (id: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onToggleMastered: (wordId: string) => void;
  onToggleStar: (wordId: string) => void;
}

function WordListView({
  words,
  wordsById,
  activeWordIds,
  viewMode,
  srsMap,
  notesMap,
  settings,
  revealedIds,
  speakingWordId,
  onToggleReveal,
  onSelectMorpheme,
  onSelectWord,
  onToggleMastered,
  onToggleStar,
}: ListProps) {
  if (words.length === 0) {
    return <div className="rc-card rounded-2xl p-10 text-center rc-muted text-sm">当前筛选下没有匹配的单词</div>;
  }

  if (viewMode === 'matrix') {
    return (
      <div className="rc-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="rc-subtle border-b rc-border text-left text-xs rc-muted">
                <th className="py-3 px-4 font-semibold">单词（点击放大）</th>
                <th className="py-3 px-4 font-semibold">前后词素积木拆解（点击查词素）</th>
                <th className="py-3 px-4 font-semibold">释义与词义桥梁</th>
                <th className="py-3 px-3 font-semibold text-right">掌握</th>
              </tr>
            </thead>
            <tbody className="divide-y rc-border">
              {words.map((w) => {
                const mastered = srsMap[w.id]?.status === 'mastered';
                const hidden = settings.maskChinese && !revealedIds.has(w.id);
                return (
                  <tr
                    key={w.id}
                    className={`rc-cv-row transition-colors ${
                      speakingWordId === w.id
                        ? 'bg-amber-500/15'
                        : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.02]'
                    }`}
                  >
                    <td className="py-3 px-4 align-top whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectWord(w.id, activeWordIds)}
                          className="font-word font-bold text-base hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer text-left"
                          title="点击放大查看完整精讲卡片"
                        >
                          {w.word}
                        </button>
                        <button
                          onClick={() => speakWord(w.word, settings.accent, settings.speechRate)}
                          className="p-1 rc-muted hover:text-amber-600 cursor-pointer"
                          title="朗读发音"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="mt-0.5">
                        <PhoneticChips
                          ipa={w.ipa || resolveWordIpa(w.canonical)}
                          word={w.word}
                          accent={settings.accent}
                          speechRate={settings.speechRate}
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <MorphemeBlocks
                        segments={w.segments}
                        onSelectMorpheme={onSelectMorpheme}
                        onSelectBaseWord={(wid) => onSelectWord(wid, activeWordIds)}
                        existingWordIds={wordsById}
                        compact
                      />
                    </td>
                    <td
                      className="py-3 px-4 align-top cursor-pointer"
                      onClick={() => settings.maskChinese && onToggleReveal(w.id)}
                    >
                      {hidden ? (
                        <span className="inline-block px-3 py-1 rounded rc-subtle text-xs rc-muted">点击显示释义</span>
                      ) : (
                        <div className="space-y-1">
                          <div className="font-medium">{w.definition}</div>
                          <div className="text-xs rc-muted">{w.bridge}</div>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                      <button
                        onClick={() => onToggleMastered(w.id)}
                        className={`p-1.5 rounded-lg cursor-pointer ${
                          mastered ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60' : 'rc-muted hover:text-emerald-600'
                        }`}
                        title={mastered ? '已掌握（点击取消）' : '一键标记掌握'}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {words.map((w) => {
        const rec = srsMap[w.id];
        const mastered = rec?.status === 'mastered';
        const starred = Boolean(rec?.starred);
        const hidden = settings.maskChinese && !revealedIds.has(w.id);
        const hasNote = Boolean(notesMap[w.id]);
        const fBadge = getFormationBadge(w);

        return (
          <div
            key={w.id}
            className={`rc-card rc-cv-card rounded-2xl p-4 space-y-3 transition-colors group ${
              speakingWordId === w.id
                ? 'border-amber-500 ring-2 ring-amber-500/35'
                : mastered
                ? 'border-emerald-300/80 dark:border-emerald-800/70'
                : ''
            }`}
          >
            {/* Word Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectWord(w.id, activeWordIds)}
                  className="font-word text-xl font-bold hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer truncate text-left"
                  title="点击放大查看精讲、兄弟词与笔记"
                >
                  {w.word}
                </button>
                <button
                  onClick={() => speakWord(w.word, settings.accent, settings.speechRate)}
                  className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-600 cursor-pointer shrink-0"
                  title="朗读发音"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectWord(w.id, activeWordIds)}
                  className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-600 cursor-pointer opacity-60 group-hover:opacity-100 shrink-0"
                  title="放大精讲卡片"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {hasNote && (
                  <button
                    type="button"
                    onClick={() => onSelectWord(w.id, activeWordIds)}
                    className="p-1.5 rounded-lg text-amber-600 cursor-pointer"
                    title="已写助记笔记（点击查看）"
                  >
                    <StickyNote className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  onClick={() => onToggleStar(w.id)}
                  className={`p-1.5 rounded-lg cursor-pointer ${starred ? 'text-amber-500' : 'rc-muted opacity-50 hover:opacity-100'}`}
                  title={starred ? '取消收藏' : '加入重点收藏'}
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

            {/* Clickable Per-Phoneme IPA Strip + Formation Badge */}
            <div className="-mt-1 flex flex-wrap items-center justify-between gap-1.5">
              <PhoneticChips
                ipa={w.ipa || resolveWordIpa(w.canonical)}
                word={w.word}
                accent={settings.accent}
                speechRate={settings.speechRate}
              />
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${fBadge.badgeCls}`}
                title={fBadge.hint}
              >
                {fBadge.shortLabel}
              </span>
            </div>

            {/* Colored Morpheme Blocks */}
            <MorphemeBlocks
              segments={w.segments}
              onSelectMorpheme={onSelectMorpheme}
              onSelectBaseWord={(wid) => onSelectWord(wid, activeWordIds)}
              existingWordIds={wordsById}
            />

            {/* Semantic Bridge & Definition */}
            <div
              onClick={() => settings.maskChinese && onToggleReveal(w.id)}
              className={`rounded-xl p-3 space-y-1.5 ${
                hidden ? 'rc-subtle cursor-pointer text-center py-4' : 'rc-subtle'
              }`}
            >
              {hidden ? (
                <span className="text-xs rc-muted">点击揭晓词义演进与释义</span>
              ) : (
                <>
                  <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed font-medium">
                    {w.bridge}
                  </p>
                  <p className="text-sm leading-relaxed pt-1 border-t rc-border">{w.definition}</p>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
