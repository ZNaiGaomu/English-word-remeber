import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, Puzzle, GitBranch, Layers, AudioLines, Maximize2, BookMarked } from 'lucide-react';
import type { AnalyzedBook, NotebookEntry } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { PHONEMES } from '../engine/phonetics';

interface Props {
  open: boolean;
  book: AnalyzedBook;
  notesMap: Record<string, string>;
  journalNotes: NotebookEntry[];
  singleRootInDerivative: boolean;
  onClose: () => void;
  onSelectMorpheme: (id: string) => void;
  onSelectWord: (wordId: string) => void;
  onJumpToPhoneme: (phonemeId: string) => void;
  onJumpToJournal: (journalId: string) => void;
  onJumpToFamily: (familyId: string, focusWord?: string) => void;
  onJumpStandalone: (focusWord?: string) => void;
}

type FlatEntry =
  | { kind: 'journal'; key: string; id: string }
  | { kind: 'phoneme'; key: string; id: string }
  | { kind: 'morpheme'; key: string; id: string }
  | { kind: 'word'; key: string; id: string };

export function CommandSearch({
  open,
  book,
  notesMap,
  journalNotes,
  singleRootInDerivative,
  onClose,
  onSelectMorpheme,
  onSelectWord,
  onJumpToPhoneme,
  onJumpToJournal,
  onJumpToFamily,
  onJumpStandalone,
}: Props) {
  const [q, setQ] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQ('');
      setActiveIdx(0);
    }
  }, [open]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return { journal: [], phonemes: [], morphemes: [], words: [] };
    const journal = journalNotes
      .filter((n) => n.title.toLowerCase().includes(s) || n.content.toLowerCase().includes(s))
      .slice(0, 4);
    const phonemes = PHONEMES.filter(
      (p) =>
        p.symbol.toLowerCase().includes(s) ||
        p.nameZh.toLowerCase().includes(s) ||
        p.commonSpellings.some((sp) => sp.toLowerCase() === s) ||
        p.carrierWord.toLowerCase() === s
    ).slice(0, 5);
    const morphemes = book.morphemes
      .filter(
        (m) =>
          m.display.toLowerCase().includes(s) ||
          m.meaning.toLowerCase().includes(s) ||
          m.variants.some((v) => v.toLowerCase().includes(s))
      )
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const words = book.words
      .filter(
        (w) =>
          w.word.toLowerCase().includes(s) ||
          w.definition.toLowerCase().includes(s) ||
          (w.ipa && w.ipa.toLowerCase().includes(s)) ||
          (notesMap[w.id] && notesMap[w.id].toLowerCase().includes(s))
      )
      .slice(0, 12);
    return { journal, phonemes, morphemes, words };
  }, [q, book, notesMap, journalNotes]);

  const flatList = useMemo<FlatEntry[]>(() => {
    const arr: FlatEntry[] = [];
    for (const n of results.journal) arr.push({ kind: 'journal', key: `j:${n.id}`, id: n.id });
    for (const p of results.phonemes) arr.push({ kind: 'phoneme', key: `p:${p.id}`, id: p.id });
    for (const m of results.morphemes) arr.push({ kind: 'morpheme', key: `m:${m.id}`, id: m.id });
    for (const w of results.words) arr.push({ kind: 'word', key: `w:${w.id}`, id: w.id });
    return arr;
  }, [results]);

  useEffect(() => {
    setActiveIdx(0);
  }, [q]);

  const activeKey = flatList[activeIdx]?.key || '';

  useEffect(() => {
    if (!activeKey || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-search-key="${CSS.escape(activeKey)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeKey]);

  const triggerFlat = (item: FlatEntry | undefined) => {
    if (!item) return;
    if (item.kind === 'journal') onJumpToJournal(item.id);
    else if (item.kind === 'phoneme') onJumpToPhoneme(item.id);
    else if (item.kind === 'morpheme') onSelectMorpheme(item.id);
    else onSelectWord(item.id);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局快速检索"
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-14 sm:pt-16 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rc-card rounded-2xl shadow-2xl overflow-hidden rc-animate-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b rc-border">
          <Search className="w-4 h-4 rc-muted shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && flatList.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i + 1) % flatList.length);
              } else if (e.key === 'ArrowUp' && flatList.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i - 1 + flatList.length) % flatList.length);
              } else if (e.key === 'Enter' && flatList.length > 0) {
                e.preventDefault();
                triggerFlat(flatList[activeIdx] || flatList[0]);
              }
            }}
            autoFocus
            placeholder="搜单词、释义、词根、音标（如 θ / 长元音）或笔记（↑↓ 切换，Enter 打开）..."
            className="flex-1 bg-transparent text-sm focus:outline-none min-w-0"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="p-1 rc-muted hover:text-current cursor-pointer"
              aria-label="清空输入"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button onClick={onClose} className="p-1 rc-muted hover:text-current cursor-pointer" aria-label="关闭搜索">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-3 space-y-4">
          {!q.trim() ? (
            <div className="text-center py-6 space-y-2">
              <p className="text-xs rc-muted">输入英文单词、中文释义、词根、音标符号或笔记关键词瞬时检索</p>
              <div className="flex flex-wrap justify-center gap-1.5 text-[11px] rc-muted">
                {['respect', 'spect', 'θ', '长元音', '复盘'].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setQ(sample)}
                    className="px-2 py-0.5 rounded-md rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                  >
                    试试：{sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {results.journal.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold rc-muted px-2 mb-1.5 flex items-center gap-1">
                    <BookMarked className="w-3 h-3" /> 学习笔记本匹配
                  </div>
                  <div className="space-y-1">
                    {results.journal.map((n) => {
                      const k = `j:${n.id}`;
                      const isActive = activeKey === k;
                      return (
                        <button
                          key={n.id}
                          data-search-key={k}
                          onMouseEnter={() => setActiveIdx(flatList.findIndex((x) => x.key === k))}
                          onClick={() => {
                            onJumpToJournal(n.id);
                            onClose();
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 ring-1 ring-amber-500/60'
                              : 'hover:bg-black/5 dark:hover:bg-white/5'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-sm truncate">{n.title || '未命名笔记'}</div>
                            <p className="text-xs rc-muted truncate mt-0.5">{n.content.trim().slice(0, 80)}</p>
                          </div>
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 shrink-0">打开笔记 →</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.phonemes.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold rc-muted px-2 mb-1.5 flex items-center gap-1">
                    <AudioLines className="w-3 h-3" /> 国际音标匹配
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {results.phonemes.map((p) => {
                      const k = `p:${p.id}`;
                      const isActive = activeKey === k;
                      return (
                        <button
                          key={p.id}
                          data-search-key={k}
                          onMouseEnter={() => setActiveIdx(flatList.findIndex((x) => x.key === k))}
                          onClick={() => {
                            onJumpToPhoneme(p.id);
                            onClose();
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 border-amber-500'
                              : 'rc-subtle rc-border hover:border-amber-500'
                          }`}
                        >
                          <span className="font-mono font-bold text-rose-700 dark:text-rose-300">/{p.symbol}/</span>
                          <span>{p.nameZh}</span>
                          <span className="rc-muted">({p.carrierWord})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.morphemes.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold rc-muted px-2 mb-1.5 flex items-center gap-1">
                    <Puzzle className="w-3 h-3" /> 词素库匹配
                  </div>
                  <div className="space-y-1">
                    {results.morphemes.map((m) => {
                      const k = `m:${m.id}`;
                      const isActive = activeKey === k;
                      return (
                        <button
                          key={m.id}
                          data-search-key={k}
                          onMouseEnter={() => setActiveIdx(flatList.findIndex((x) => x.key === k))}
                          onClick={() => {
                            onSelectMorpheme(m.id);
                            onClose();
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 ring-1 ring-amber-500/60'
                              : 'hover:bg-black/5 dark:hover:bg-white/5'
                          }`}
                        >
                          <div>
                            <span className="font-mono font-bold text-sm text-amber-700 dark:text-amber-400">
                              {m.display}
                            </span>
                            <span className="text-xs rc-muted ml-2">{m.meaning}</span>
                          </div>
                          <span className="text-xs rc-muted">{m.count} 词</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.words.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold rc-muted px-2 mb-1.5 flex items-center gap-1">
                    <GitBranch className="w-3 h-3" /> 词条匹配
                  </div>
                  <div className="space-y-1">
                    {results.words.map((w) => {
                      const k = `w:${w.id}`;
                      const isActive = activeKey === k;
                      const goesToDerivative =
                        Boolean(w.familyId) && (singleRootInDerivative || w.subType !== 'single_root');
                      const fBadge = getFormationBadge(w);
                      return (
                        <div
                          key={w.id}
                          data-search-key={k}
                          onMouseEnter={() => setActiveIdx(flatList.findIndex((x) => x.key === k))}
                          className={`px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 ring-1 ring-amber-500/60'
                              : 'hover:bg-black/5 dark:hover:bg-white/5'
                          }`}
                        >
                          <button
                            onClick={() => {
                              if (goesToDerivative && w.familyId) {
                                onJumpToFamily(w.familyId, w.subType === 'single_root' ? w.word : undefined);
                              } else {
                                onJumpStandalone(w.word);
                              }
                              onClose();
                            }}
                            className="flex-1 text-left min-w-0 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-word font-bold text-sm">{w.word}</span>
                              {w.ipa && <span className="font-mono text-[11px] rc-muted">/{w.ipa}/</span>}
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${fBadge.badgeCls}`}
                                title={fBadge.hint}
                              >
                                {fBadge.shortLabel}
                              </span>
                            </div>
                            <p className="text-xs rc-muted truncate mt-0.5">{w.definition}</p>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectWord(w.id);
                                onClose();
                              }}
                              className="p-1.5 rounded-lg rc-subtle hover:text-amber-500 cursor-pointer"
                              title="放大查看精讲卡片"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                            </button>
                            {!goesToDerivative && <Layers className="w-3.5 h-3.5 rc-muted" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {flatList.length === 0 && <p className="text-xs rc-muted text-center py-6">未找到匹配项</p>}
            </>
          )}
        </div>

        <div className="px-4 py-2 border-t rc-border rc-subtle flex items-center justify-between text-[11px] rc-muted">
          <span>↑↓ 选择 · Enter 直接打开 · Esc 关闭</span>
          {flatList.length > 0 && <span>共 {flatList.length} 条结果</span>}
        </div>
      </div>
    </div>
  );
}
