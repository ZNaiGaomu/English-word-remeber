import { useEffect, useMemo, useState } from 'react';
import {
  Volume2,
  CheckCircle2,
  XCircle,
  Sparkles,
  Play,
  Headphones,
  ArrowLeftRight,
  LayoutGrid,
  RotateCcw,
  Trophy,
  Maximize2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { MINIMAL_PAIRS, PHONEMES, PHONEME_BY_ID, tokenizeIpa } from '../engine/phonetics';
import type { AnalyzedBook, PhonemeCategory, PhonemeItem, SrsRecord, UserSettings, WordEntry } from '../engine/types';
import { speakPhoneme, speakSequence, speakWord } from '../utils/speech';

interface Props {
  book: AnalyzedBook;
  srsMap: Record<string, SrsRecord>;
  settings: UserSettings;
  isOverlayOpen?: boolean;
  initialPhonemeId?: string | null;
  onClearInitialPhoneme?: () => void;
  onToggleMastered: (phonemeId: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
}

const SECTIONS: { key: PhonemeCategory; title: string; subtitle: string; badgeCls: string; tileCls: string }[] = [
  {
    key: 'long_vowel',
    title: '长元音',
    subtitle: '饱满拉长，口型稳住不动',
    badgeCls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/90 dark:text-rose-200 dark:border dark:border-rose-800/70',
    tileCls: 'bg-rose-50/80 border-rose-200 hover:border-rose-400 dark:bg-rose-950/40 dark:border-rose-800/60 dark:hover:border-rose-500/80 dark:hover:bg-rose-950/65',
  },
  {
    key: 'short_vowel',
    title: '短元音',
    subtitle: '短促干脆，放松收尾',
    badgeCls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/90 dark:text-orange-200 dark:border dark:border-orange-800/70',
    tileCls: 'bg-orange-50/70 border-orange-200 hover:border-orange-400 dark:bg-orange-950/40 dark:border-orange-800/60 dark:hover:border-orange-500/80 dark:hover:bg-orange-950/65',
  },
  {
    key: 'diphthong',
    title: '双元音',
    subtitle: '前重后轻，平滑滑动',
    badgeCls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/90 dark:text-amber-200 dark:border dark:border-amber-800/70',
    tileCls: 'bg-amber-50/80 border-amber-200 hover:border-amber-400 dark:bg-amber-950/40 dark:border-amber-800/60 dark:hover:border-amber-500/80 dark:hover:bg-amber-950/65',
  },
  {
    key: 'voiceless_consonant',
    title: '清辅音',
    subtitle: '送气为主，声带不振动',
    badgeCls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/90 dark:text-sky-200 dark:border dark:border-sky-800/70',
    tileCls: 'bg-sky-50/70 border-sky-200 hover:border-sky-400 dark:bg-sky-950/40 dark:border-sky-800/60 dark:hover:border-sky-500/80 dark:hover:bg-sky-950/65',
  },
  {
    key: 'voiced_consonant',
    title: '浊辅音',
    subtitle: '喉咙声带明显振动',
    badgeCls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/90 dark:text-indigo-200 dark:border dark:border-indigo-800/70',
    tileCls: 'bg-indigo-50/70 border-indigo-200 hover:border-indigo-400 dark:bg-indigo-950/40 dark:border-indigo-800/60 dark:hover:border-indigo-500/80 dark:hover:bg-indigo-950/65',
  },
  {
    key: 'other_consonant',
    title: '鼻音 / 边音 / 半元音',
    subtitle: '鼻腔共鸣与流畅滑音',
    badgeCls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/90 dark:text-teal-200 dark:border dark:border-teal-800/70',
    tileCls: 'bg-teal-50/70 border-teal-200 hover:border-teal-400 dark:bg-teal-950/40 dark:border-teal-800/60 dark:hover:border-teal-500/80 dark:hover:bg-teal-950/65',
  },
];

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function PhoneticsStudio({
  book,
  srsMap,
  settings,
  isOverlayOpen = false,
  initialPhonemeId,
  onClearInitialPhoneme,
  onToggleMastered,
  onSelectWord,
}: Props) {
  const [mode, setMode] = useState<'chart' | 'pairs' | 'quiz'>('chart');
  const [selectedId, setSelectedId] = useState<string>(initialPhonemeId || PHONEMES[0].id);
  const [playingPairWord, setPlayingPairWord] = useState<string | null>(null);

  // Quiz state (with per-question answer history for prev/next review)
  const [quizSeed, setQuizSeed] = useState(1);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [quizScore, setQuizScore] = useState({ right: 0, total: 0 });

  useEffect(() => {
    if (initialPhonemeId && PHONEME_BY_ID.has(initialPhonemeId)) {
      setMode('chart');
      setSelectedId(initialPhonemeId);
      onClearInitialPhoneme?.();
    }
  }, [initialPhonemeId, onClearInitialPhoneme]);

  // Index real words from current book by phoneme ID
  const wordsByPhonemeId = useMemo(() => {
    const map = new Map<string, WordEntry[]>();
    for (const w of book.words) {
      if (!w.ipa) continue;
      const seen = new Set<string>();
      for (const tok of tokenizeIpa(w.ipa)) {
        if (tok.phoneme && !seen.has(tok.phoneme.id)) {
          seen.add(tok.phoneme.id);
          const list = map.get(tok.phoneme.id) || [];
          if (list.length < 18) list.push(w);
          map.set(tok.phoneme.id, list);
        }
      }
    }
    return map;
  }, [book.words]);

  const quizQuestions = useMemo(() => {
    return shuffle(PHONEMES)
      .slice(0, 15)
      .map((target) => {
        const distractors: PhonemeItem[] = [];
        if (target.confusableWith) {
          const partner = PHONEME_BY_ID.get(target.confusableWith);
          if (partner) distractors.push(partner);
        }
        const sameKind = shuffle(
          PHONEMES.filter(
            (p) => p.id !== target.id && p.id !== target.confusableWith && p.kind === target.kind
          )
        );
        while (distractors.length < 3 && sameKind.length > 0) {
          distractors.push(sameKind.shift()!);
        }
        return { target, options: shuffle([target, ...distractors]) };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizSeed]);

  const masteredCount = PHONEMES.filter((p) => srsMap[p.id]?.status === 'mastered').length;
  const selectedIdx = Math.max(
    0,
    PHONEMES.findIndex((p) => p.id === selectedId)
  );
  const selected = PHONEMES[selectedIdx] || PHONEMES[0];
  const confusablePartner = selected.confusableWith ? PHONEME_BY_ID.get(selected.confusableWith) || null : null;
  const bookSamples = wordsByPhonemeId.get(selected.id) || [];
  const bookSampleIds = useMemo(() => bookSamples.map((w) => w.id), [bookSamples]);

  const stepPhoneme = (delta: -1 | 1) => {
    const next = PHONEMES[(selectedIdx + delta + PHONEMES.length) % PHONEMES.length];
    if (!next) return;
    setSelectedId(next.id);
    speakPhoneme(next, settings.accent, 'sound');
  };

  const isQuizDone = quizIdx >= quizQuestions.length;
  const activeQuiz = !isQuizDone ? quizQuestions[quizIdx] : null;
  const quizChosen = quizAnswers[quizIdx] || null;

  const chooseQuizOption = (optId: string) => {
    if (!activeQuiz || quizChosen) return;
    setQuizAnswers((prev) => ({ ...prev, [quizIdx]: optId }));
    const ok = optId === activeQuiz.target.id;
    setQuizScore((s) => ({ right: s.right + (ok ? 1 : 0), total: s.total + 1 }));
  };

  useEffect(() => {
    if (mode !== 'quiz' || isOverlayOpen || isQuizDone || !activeQuiz) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft' && quizIdx > 0) {
        e.preventDefault();
        setQuizIdx((i) => i - 1);
      } else if (e.key === 'ArrowRight' && quizIdx < quizQuestions.length - 1) {
        e.preventDefault();
        setQuizIdx((i) => i + 1);
      } else if (e.key.toLowerCase() === 'r') {
        speakPhoneme(activeQuiz.target, settings.accent, 'sound');
      } else if (!quizChosen && ['1', '2', '3', '4'].includes(e.key)) {
        const opt = activeQuiz.options[Number(e.key) - 1];
        if (opt) chooseQuizOption(opt.id);
      } else if (quizChosen && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        setQuizIdx((i) => i + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, isOverlayOpen, isQuizDone, activeQuiz, quizIdx, quizChosen, settings.accent]);

  const handlePlayMinimalPair = (pairKey: string, wordA: string, wordB: string) => {
    speakSequence(
      [
        { text: wordA, rate: 0.85, pauseMs: 260, onStart: () => setPlayingPairWord(`${pairKey}:a`) },
        { text: wordB, rate: 0.85, pauseMs: 120, onStart: () => setPlayingPairWord(`${pairKey}:b`) },
      ],
      settings.accent,
      () => setPlayingPairWord(null)
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rc-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">国际音标工坊 · 44 个英语音标发声实验室</h1>
            <p className="text-xs rc-muted mt-0.5">
              点击任意音标即刻发声，配合口型舌位要领、12 组易混音标对比与听音辨音训练，从源头打通自然拼读。
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-xs rc-muted tabular-nums">
              音标掌握：<strong className="text-amber-700 dark:text-amber-400">{masteredCount}</strong> / {PHONEMES.length}
            </div>
            <div className="w-24 h-2 rounded-full rc-subtle overflow-hidden">
              <div
                className="h-full bg-amber-500 origin-left transition-transform duration-300"
                style={{ transform: `scaleX(${masteredCount / Math.max(1, PHONEMES.length)})` }}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setMode('chart')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
              mode === 'chart' ? 'bg-amber-600 text-white border-amber-600' : 'rc-subtle rc-border hover:border-amber-500'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            44 音标交互声卡墙
          </button>
          <button
            onClick={() => setMode('pairs')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
              mode === 'pairs' ? 'bg-rose-600 text-white border-rose-600' : 'rc-subtle rc-border hover:border-rose-500'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            易混音标对比实验室 ({MINIMAL_PAIRS.length} 组)
          </button>
          <button
            onClick={() => {
              setMode('quiz');
              setQuizIdx(0);
              setQuizAnswers({});
              setQuizScore({ right: 0, total: 0 });
              setQuizSeed((s) => s + 1);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
              mode === 'quiz' ? 'bg-indigo-600 text-white border-indigo-600' : 'rc-subtle rc-border hover:border-indigo-500'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            听音辨音快测
          </button>
        </div>
      </div>

      {/* Mode 1: 44 IPA Interactive Soundboard + Inspector */}
      {mode === 'chart' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: 44 Phoneme Tiles grouped by category */}
          <div className="xl:col-span-7 space-y-4">
            {SECTIONS.map((sec) => {
              const items = PHONEMES.filter((p) => p.category === sec.key);
              return (
                <div key={sec.key} className="rc-card rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${sec.badgeCls}`}>
                        {sec.title} ({items.length})
                      </span>
                      <span className="text-xs rc-muted">{sec.subtitle}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {items.map((p) => {
                      const isSelected = p.id === selected.id;
                      const isMastered = srsMap[p.id]?.status === 'mastered';
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedId(p.id);
                            speakPhoneme(p, settings.accent, 'sound');
                          }}
                          className={`relative p-2.5 rounded-xl border text-center transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-amber-600 text-white border-amber-600 shadow-md'
                              : sec.tileCls
                          }`}
                        >
                          {isMastered && (
                            <span
                              className={`w-2 h-2 rounded-full absolute top-1.5 right-1.5 ${
                                isSelected ? 'bg-white' : 'bg-emerald-500'
                              }`}
                              title="已掌握"
                            />
                          )}
                          <div className="font-mono text-xl font-bold leading-tight">/{p.symbol}/</div>
                          <div className={`text-[11px] mt-0.5 truncate ${isSelected ? 'text-amber-100' : 'rc-muted'}`}>
                            {p.carrierWord}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Sticky Articulation & Book-Words Inspector */}
          <div className="xl:col-span-5 xl:sticky xl:top-20 rc-card rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      selected.kind === 'vowel'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                        : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                    }`}
                  >
                    {selected.kind === 'vowel' ? '元音 Vowel' : '辅音 Consonant'}
                  </span>
                  <span className="text-xs rc-muted">
                    {selected.voiced ? '浊音（声带振动）' : '清音（声带不振）'}
                  </span>
                </div>
                <div className="flex items-baseline gap-2.5">
                  <span className="font-mono text-4xl font-bold text-amber-700 dark:text-amber-400">
                    /{selected.symbol}/
                  </span>
                  <span className="font-bold text-base">{selected.nameZh}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => stepPhoneme(-1)}
                  className="p-1.5 rounded-lg rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                  title="上一个音标"
                  aria-label="上一个音标"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-mono rc-muted tabular-nums px-0.5">
                  {selectedIdx + 1}/{PHONEMES.length}
                </span>
                <button
                  type="button"
                  onClick={() => stepPhoneme(1)}
                  className="p-1.5 rounded-lg rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                  title="下一个音标"
                  aria-label="下一个音标"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleMastered(selected.id)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer shrink-0 ${
                  srsMap[selected.id]?.status === 'mastered'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'rc-subtle rc-border hover:border-emerald-500'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                  {srsMap[selected.id]?.status === 'mastered' ? '已掌握' : '标记学会'}
                </button>
              </div>
            </div>

            {/* Audio Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => speakPhoneme(selected, settings.accent, 'sound')}
                className="py-2.5 px-3 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
              >
                <Volume2 className="w-4 h-4" />
                听音素发声
              </button>
              <button
                type="button"
                onClick={() =>
                  speakSequence(
                    selected.examples.map((ex) => ({ text: ex.word, rate: 0.85, pauseMs: 240 })),
                    settings.accent
                  )
                }
                className="py-2.5 px-3 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 text-amber-600" />
                连读示范例词
              </button>
            </div>

            {/* Mouth & Tongue Tip */}
            <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 p-3.5 space-y-2">
              <div className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                口型舌位发音要领
              </div>
              <p className="text-sm leading-relaxed">{selected.mouthTip}</p>
              <div className="pt-1.5 border-t border-amber-200/70 dark:border-amber-800/50 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold rc-muted">常见字母组合：</span>
                {selected.commonSpellings.map((sp) => (
                  <span
                    key={sp}
                    className="font-mono font-bold px-2 py-0.5 rounded bg-white/80 dark:bg-black/30 border rc-border"
                  >
                    {sp}
                  </span>
                ))}
              </div>
            </div>

            {/* Classic Anchor Examples */}
            <div className="space-y-2">
              <div className="text-xs font-semibold rc-muted">经典锚点例词（点击跟读）</div>
              <div className="grid grid-cols-3 gap-2">
                {selected.examples.map((ex) => (
                  <button
                    key={ex.word}
                    type="button"
                    onClick={() => speakWord(ex.word, settings.accent, 0.85)}
                    className="p-2.5 rounded-xl rc-subtle border rc-border hover:border-amber-500 text-left cursor-pointer"
                  >
                    <div className="font-word font-bold text-sm flex items-center justify-between">
                      <span>{ex.word}</span>
                      <Volume2 className="w-3 h-3 rc-muted" />
                    </div>
                    <div className="font-mono text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">{ex.ipa}</div>
                    <div className="text-[11px] rc-muted truncate">{ex.gloss}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Confusable Partner Quick Switch */}
            {confusablePartner && (
              <div className="rounded-xl rc-subtle border rc-border p-3 flex items-center justify-between gap-2">
                <div className="text-xs min-w-0">
                  <span className="rc-muted">易混音标对比：</span>
                  <strong className="font-mono text-rose-600 dark:text-rose-400">
                    /{selected.symbol}/ vs /{confusablePartner.symbol}/
                  </strong>
                  <span className="rc-muted ml-1.5">({confusablePartner.nameZh})</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handlePlayMinimalPair(
                        `partner-${selected.id}`,
                        selected.carrierWord,
                        confusablePartner.carrierWord
                      )
                    }
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold rc-card border rc-border hover:border-rose-400 cursor-pointer"
                  >
                    连读对比
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(confusablePartner.id);
                      speakPhoneme(confusablePartner, settings.accent, 'sound');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-stone-900 text-white dark:bg-amber-600 cursor-pointer"
                  >
                    查看 /{confusablePartner.symbol}/
                  </button>
                </div>
              </div>
            )}

            {/* Real Book Words Containing This Phoneme */}
            <div className="space-y-2 pt-1 border-t rc-border">
              <div className="text-xs font-semibold rc-muted">
                本词书含 /{selected.symbol}/ 的真实单词（点击放大拼读）
              </div>
              {bookSamples.length === 0 ? (
                <p className="text-xs rc-muted">当前词书暂未收录含该音标的词条。</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {bookSamples.slice(0, 12).map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onSelectWord(w.id, bookSampleIds)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-word font-semibold rc-subtle border rc-border hover:border-amber-500 cursor-pointer group"
                      title={`/${w.ipa}/ · ${w.definition}`}
                    >
                      <span>{w.word}</span>
                      <Maximize2 className="w-2.5 h-2.5 rc-muted opacity-50 group-hover:opacity-100" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: 12 Minimal Pair Contrasts */}
      {mode === 'pairs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {MINIMAL_PAIRS.map((mp) => (
            <div key={mp.id} className="rc-card rounded-2xl p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold text-base font-mono text-amber-800 dark:text-amber-300">{mp.title}</h2>
                  <p className="text-xs rc-muted mt-1 leading-relaxed">{mp.tip}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(mp.phonemeAId);
                    setMode('chart');
                  }}
                  className="text-[11px] px-2.5 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 shrink-0 cursor-pointer"
                >
                  看口型
                </button>
              </div>

              <div className="space-y-2">
                {mp.pairs.map((pair, idx) => {
                  const pKey = `${mp.id}-${idx}`;
                  return (
                    <div
                      key={pKey}
                      className="rounded-xl rc-subtle border rc-border px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => speakWord(pair.a, settings.accent, 0.85)}
                        className={`flex-1 text-left rounded-lg px-2 py-1 transition-colors cursor-pointer ${
                          playingPairWord === `${pKey}:a`
                            ? 'bg-rose-100 dark:bg-rose-950/70'
                            : 'hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <div className="font-word font-bold text-base">{pair.a}</div>
                        <div className="text-[11px] rc-muted">
                          <span className="font-mono text-rose-700 dark:text-rose-300 mr-1.5">{pair.aIpa}</span>
                          {pair.aGloss}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handlePlayMinimalPair(pKey, pair.a, pair.b)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        title="交替连读这两个词对比差异"
                      >
                        <Play className="w-3 h-3" />
                        对比
                      </button>

                      <button
                        type="button"
                        onClick={() => speakWord(pair.b, settings.accent, 0.85)}
                        className={`flex-1 text-right rounded-lg px-2 py-1 transition-colors cursor-pointer ${
                          playingPairWord === `${pKey}:b`
                            ? 'bg-indigo-100 dark:bg-indigo-950/70'
                            : 'hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <div className="font-word font-bold text-base">{pair.b}</div>
                        <div className="text-[11px] rc-muted">
                          {pair.bGloss}
                          <span className="font-mono text-indigo-700 dark:text-indigo-300 ml-1.5">{pair.bIpa}</span>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Mode 3: Phoneme Ear-Training Quiz */}
      {mode === 'quiz' &&
        (isQuizDone ? (
          <div className="max-w-xl mx-auto rc-card rounded-2xl p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 mx-auto flex items-center justify-center">
              <Trophy className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold">音标辨音测验完成！</h2>
            <p className="text-sm rc-muted">
              本轮 15 题答对{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">{quizScore.right}</strong> 题（
              {Math.round((quizScore.right / Math.max(1, quizScore.total)) * 100)}%）。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setQuizIdx(quizQuestions.length - 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold rc-subtle border rc-border hover:border-indigo-500 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                回看上一题
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuizIdx(0);
                  setQuizAnswers({});
                  setQuizScore({ right: 0, total: 0 });
                  setQuizSeed((s) => s + 1);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                再来一轮辨音
              </button>
            </div>
          </div>
        ) : (
          activeQuiz && (
            <div className="max-w-2xl mx-auto rc-card rounded-2xl p-6 md:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs rc-muted">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={quizIdx === 0}
                    onClick={() => setQuizIdx((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-indigo-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> 上一题
                  </button>
                  <span className="tabular-nums px-1 font-medium">
                    {quizIdx + 1} / {quizQuestions.length}
                  </span>
                  <button
                    type="button"
                    disabled={quizIdx >= quizQuestions.length - 1}
                    onClick={() => setQuizIdx((i) => Math.min(quizQuestions.length - 1, i + 1))}
                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-indigo-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    下一题 <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <span>
                  当前得分：{quizScore.right} / {quizScore.total}
                </span>
              </div>

              <div className="rounded-2xl rc-subtle p-6 text-center space-y-3">
                <p className="text-xs rc-muted">点击播放声音，选出你听到的核心国际音标（含易混干扰项）：</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => speakPhoneme(activeQuiz.target, settings.accent, 'sound')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-indigo-600 text-white hover:bg-indigo-700 font-semibold text-sm shadow-sm cursor-pointer"
                  >
                    <Volume2 className="w-5 h-5" />
                    播放音标发声
                  </button>
                  <button
                    type="button"
                    onClick={() => speakPhoneme(activeQuiz.target, settings.accent, 'example')}
                    className="inline-flex items-center gap-1.5 px-4 py-3 rounded-2xl rc-card border rc-border hover:border-indigo-500 text-xs font-semibold cursor-pointer"
                  >
                    <Headphones className="w-4 h-4 text-indigo-600" />
                    听例词提示 ({activeQuiz.target.carrierWord})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {activeQuiz.options.map((opt, optIdx) => {
                  const chosen = quizChosen === opt.id;
                  const isCorrect = opt.id === activeQuiz.target.id;
                  let cls = 'rc-subtle rc-border hover:border-indigo-500';
                  if (quizChosen) {
                    if (isCorrect) cls = 'bg-emerald-50 border-emerald-500 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200';
                    else if (chosen) cls = 'bg-rose-50 border-rose-500 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200';
                  }
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={Boolean(quizChosen)}
                      onClick={() => chooseQuizOption(opt.id)}
                      className={`p-4 rounded-xl border text-center transition-colors cursor-pointer ${cls}`}
                    >
                      <div className="font-mono text-2xl font-bold flex items-center justify-center gap-2">
                        <span className="text-xs rc-muted font-normal">{optIdx + 1}.</span>
                        <span>/{opt.symbol}/</span>
                        {quizChosen && isCorrect && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
                        {quizChosen && chosen && !isCorrect && <XCircle className="w-5 h-5 text-rose-600" />}
                      </div>
                      <div className="text-xs rc-muted mt-1">{opt.nameZh}</div>
                    </button>
                  );
                })}
              </div>

              {quizChosen && (
                <div className="rounded-xl rc-subtle p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs space-y-1 flex-1 min-w-[200px]">
                    <div className="font-semibold">
                      /{activeQuiz.target.symbol}/ · {activeQuiz.target.nameZh}（例词：{activeQuiz.target.carrierWord}）
                    </div>
                    <p className="rc-muted">{activeQuiz.target.mouthTip}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQuizIdx((i) => i + 1)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    下一题 (Enter) →
                  </button>
                </div>
              )}
              <p className="text-[11px] rc-muted text-center">
                快捷键：1–4 选答 · R 重播音标 · Enter 下一题 · ←/→ 回看上一题
              </p>
            </div>
          )
        ))}
    </div>
  );
}
