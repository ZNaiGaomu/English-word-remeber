import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Sparkles,
  Keyboard,
  Trophy,
  Lightbulb,
  Maximize2,
  Star,
  StickyNote,
  ChevronLeft,
  ChevronRight,
  Undo2,
  BookMarked,
} from 'lucide-react';
import type { AnalyzedBook, PracticeScope, SrsRecord, UserSettings, WordEntry } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { MorphemeBlocks } from './MorphemeChip';
import { PhoneticChips } from './PhoneticChips';
import { resolveWordIpa } from '../engine/phonetics';
import { speakWord } from '../utils/speech';
import { useSwipeNav } from '../utils/useSwipeNav';

interface Props {
  book: AnalyzedBook;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  settings: UserSettings;
  initialScope?: PracticeScope;
  isOverlayOpen?: boolean;
  onRateWord: (wordId: string, q: 1 | 2 | 3) => void;
  onRestoreWordSrs?: (wordId: string, prevRecord: SrsRecord | undefined) => void;
  onToggleStar?: (wordId: string) => void;
  onSelectMorpheme: (id: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onExtractToNotebook?: (word: WordEntry) => void;
  onToggleAutoSpeakSpell: () => void;
}

type QuizMode = 'srs' | 'family_quiz' | 'morpheme_quiz' | 'spell';

interface SrsHistoryEntry {
  rating: 1 | 2 | 3;
  prevRecord: SrsRecord | undefined;
  requeued: boolean;
}

interface SpellAnswerEntry {
  input: string;
  status: 'ok' | 'wrong';
  hintLen: number;
}

const RATING_LABEL: Record<1 | 2 | 3, { text: string; cls: string }> = {
  1: { text: '忘记', cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/70' },
  2: { text: '模糊', cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70' },
  3: { text: '掌握', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/70' },
};

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function acceptedSpellings(word: string, canonical: string): Set<string> {
  const out = new Set<string>([canonical.toLowerCase(), word.trim().toLowerCase()]);
  const raw = word.trim().toLowerCase();
  if (/\/-ise\b/.test(raw)) {
    const base = raw.replace(/\/-ise\b/, '');
    out.add(base);
    if (base.endsWith('ize')) out.add(base.slice(0, -3) + 'ise');
  }
  if (/\/-ize\b/.test(raw)) {
    const base = raw.replace(/\/-ize\b/, '');
    out.add(base);
    if (base.endsWith('ise')) out.add(base.slice(0, -3) + 'ize');
  }
  if (/\([^)]+\)/.test(raw)) {
    out.add(raw.replace(/\([^)]*\)/g, ''));
    out.add(raw.replace(/[()]/g, ''));
  }
  return out;
}

export function PracticeArena({
  book,
  srsMap,
  notesMap,
  settings,
  initialScope = 'all',
  isOverlayOpen = false,
  onRateWord,
  onRestoreWordSrs,
  onToggleStar,
  onSelectMorpheme,
  onSelectWord,
  onExtractToNotebook,
  onToggleAutoSpeakSpell,
}: Props) {
  const [mode, setMode] = useState<QuizMode>('srs');
  const [scope, setScope] = useState<PracticeScope>(initialScope);
  const [idx, setIdx] = useState(0);
  const [slideDir, setSlideDir] = useState<'next' | 'prev'>('next');
  const [flipped, setFlipped] = useState(false);
  const [srsHistory, setSrsHistory] = useState<Record<number, SrsHistoryEntry>>({});
  const [familyAnswers, setFamilyAnswers] = useState<Record<number, string>>({});
  const [morphemeAnswers, setMorphemeAnswers] = useState<Record<number, string>>({});
  const [spellAnswers, setSpellAnswers] = useState<Record<number, SpellAnswerEntry>>({});
  const [spellInput, setSpellInput] = useState('');
  const [spellHintLen, setSpellHintLen] = useState(0);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const [seed, setSeed] = useState(1);
  const [requeuedSrs, setRequeuedSrs] = useState<WordEntry[]>([]);
  const spellInputRef = useRef<HTMLInputElement>(null);

  const clearRoundState = useCallback(() => {
    setIdx(0);
    setFlipped(false);
    setSrsHistory({});
    setFamilyAnswers({});
    setMorphemeAnswers({});
    setSpellAnswers({});
    setRequeuedSrs([]);
    setSpellInput('');
    setSpellHintLen(0);
    setScore({ right: 0, total: 0 });
  }, []);

  useEffect(() => {
    setScope(initialScope);
    clearRoundState();
  }, [initialScope, clearRoundState]);

  const wordsById = useMemo(() => new Map(book.words.map((w) => [w.id, w])), [book.words]);
  const partialAffixCount = useMemo(
    () => book.words.filter((w) => w.subType === 'partial_affix').length,
    [book.words]
  );

  const pool = useMemo(() => {
    const now = Date.now();
    return book.words.filter((w) => {
      if (scope === 'due') {
        const rec = srsMap[w.id];
        return Boolean(rec && rec.dueAt <= now);
      }
      if (scope === 'starred') {
        return Boolean(srsMap[w.id]?.starred);
      }
      if (scope === 'noted') {
        return Boolean(notesMap[w.id]?.trim());
      }
      if (scope === 'lapsed') {
        return (srsMap[w.id]?.lapses || 0) > 0;
      }
      if (scope === 'partial_affix') {
        return w.subType === 'partial_affix';
      }
      if (scope === 'derivative') {
        return settings.singleRootInDerivative
          ? w.track === 'derivative'
          : w.track === 'derivative' && w.subType !== 'single_root';
      }
      if (scope === 'standalone') {
        return settings.singleRootInDerivative
          ? w.track === 'standalone'
          : w.track === 'standalone' || w.subType === 'single_root';
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.words, scope, settings.singleRootInDerivative, seed]);

  // SRS queue: due items first (including mastered cards whose interval elapsed), then unseen, then review backfill
  const baseSrsQueue = useMemo(() => {
    const now = Date.now();
    const due: WordEntry[] = [];
    const unseen: WordEntry[] = [];
    const rest: WordEntry[] = [];
    for (const w of pool) {
      const rec = srsMap[w.id];
      if (!rec) unseen.push(w);
      else if (rec.dueAt <= now) due.push(w);
      else rest.push(w);
    }
    return [...due, ...unseen.slice(0, 40), ...rest.slice(0, 20)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, seed]);

  const srsQueue = useMemo(() => [...baseSrsQueue, ...requeuedSrs], [baseSrsQueue, requeuedSrs]);
  const srsQueueIds = useMemo(() => srsQueue.map((w) => w.id), [srsQueue]);

  // Family quiz questions (4 unique-canonical words from the SAME root family whenever possible)
  const familyQuestions = useMemo(() => {
    const wmap = new Map(book.words.map((w) => [w.id, w]));
    const bigFams = book.families.filter((f) => f.count >= 4 && f.subType === 'root_family');
    const qs: { target: WordEntry; familyTitle: string; familyMeaning: string; options: WordEntry[] }[] = [];
    for (const f of shuffle(bigFams).slice(0, 25)) {
      const seenCanon = new Set<string>();
      const members: WordEntry[] = [];
      for (const id of f.wordIds) {
        const w = wmap.get(id);
        if (w && !seenCanon.has(w.canonical)) {
          seenCanon.add(w.canonical);
          members.push(w);
        }
      }
      if (members.length < 4) continue;
      const picked = shuffle(members).slice(0, 4);
      qs.push({
        target: picked[0],
        familyTitle: f.title,
        familyMeaning: f.meaning,
        options: shuffle(picked),
      });
    }
    return qs;
  }, [book, seed]);

  // Morpheme meaning quiz (prioritize morphemes with >=2 full-derivative words)
  const morphemeQuestions = useMemo(() => {
    const activeFull = book.morphemes.filter((m) => m.wordIds.length >= 2);
    const activeAny = book.morphemes.filter((m) => m.count >= 2);
    const source =
      activeFull.length >= 4
        ? activeFull
        : activeAny.length >= 4
          ? activeAny
          : book.morphemes.filter((m) => m.count >= 1);
    const picked = shuffle(source).slice(0, 25);
    return picked.map((target) => {
      const sameTypeActive = source.filter((m) => m.id !== target.id && m.type === target.type);
      const sameTypeAll = book.morphemes.filter((m) => m.id !== target.id && m.type === target.type);
      const distractorPool = sameTypeActive.length >= 3 ? sameTypeActive : sameTypeAll;
      const distractors = shuffle(distractorPool).slice(0, 3);
      return { target, options: shuffle([target, ...distractors]) };
    });
  }, [book.morphemes, seed]);

  const spellQueue = useMemo(() => shuffle(pool).slice(0, 30), [pool, seed]);

  const activeQueueLen =
    mode === 'srs'
      ? srsQueue.length
      : mode === 'family_quiz'
      ? familyQuestions.length
      : mode === 'morpheme_quiz'
      ? morphemeQuestions.length
      : spellQueue.length;

  const isRoundComplete = activeQueueLen > 0 && idx >= activeQueueLen;
  const currentSrs = !isRoundComplete ? srsQueue[idx] : undefined;
  const currentFamQ = !isRoundComplete ? familyQuestions[idx] : undefined;
  const currentMorphQ = !isRoundComplete ? morphemeQuestions[idx] : undefined;
  const currentSpell = !isRoundComplete ? spellQueue[idx] : undefined;

  const currentSrsHistory = srsHistory[idx];
  const currentFamChoice = familyAnswers[idx] || null;
  const currentMorphChoice = morphemeAnswers[idx] || null;
  const currentSpellAnswer = spellAnswers[idx] || null;
  const spellStatus: 'idle' | 'ok' | 'wrong' = currentSpellAnswer ? currentSpellAnswer.status : 'idle';

  // Sync spell input field whenever stepping between spelling items
  useEffect(() => {
    if (mode !== 'spell') return;
    const saved = spellAnswers[idx];
    if (saved) {
      setSpellInput(saved.input);
      setSpellHintLen(saved.hintLen);
    } else {
      setSpellInput('');
      setSpellHintLen(0);
    }
  }, [mode, idx, spellAnswers]);

  const resetSession = useCallback(
    (newMode?: QuizMode) => {
      if (newMode) setMode(newMode);
      clearRoundState();
      setSeed((s) => s + 1);
    },
    [clearRoundState]
  );

  const navigateToIdx = useCallback(
    (targetIdx: number) => {
      const clamped = Math.max(0, Math.min(targetIdx, activeQueueLen - 1));
      setSlideDir(clamped < idx ? 'prev' : 'next');
      setIdx(clamped);
      if (mode === 'srs') {
        // When stepping back to an already-rated card, open it flipped so the user can review immediately
        setFlipped(Boolean(srsHistory[clamped]));
      }
    },
    [activeQueueLen, idx, mode, srsHistory]
  );

  const goPrev = useCallback(() => {
    if (idx > 0) navigateToIdx(idx - 1);
  }, [idx, navigateToIdx]);

  const goNext = useCallback(() => {
    if (idx < activeQueueLen - 1) navigateToIdx(idx + 1);
  }, [idx, activeQueueLen, navigateToIdx]);

  // Auto-speak word when entering a new unanswered spelling dictation item
  useEffect(() => {
    if (mode === 'spell' && settings.autoSpeakSpell && currentSpell && !currentSpellAnswer && !isOverlayOpen) {
      speakWord(currentSpell.word, settings.accent, settings.speechRate);
    }
  }, [mode, settings.autoSpeakSpell, currentSpell, currentSpellAnswer, isOverlayOpen, settings.accent, settings.speechRate]);

  const rateCurrentSrs = useCallback(
    (q: 1 | 2 | 3) => {
      if (!currentSrs) return;
      const existing = srsHistory[idx];
      if (existing) {
        // Re-rating an already-rated card: cleanly restore prior SRS before re-applying new rating
        onRestoreWordSrs?.(currentSrs.id, existing.prevRecord);
        onRateWord(currentSrs.id, q);
        const rightDelta = (q === 3 ? 1 : 0) - (existing.rating === 3 ? 1 : 0);
        if (rightDelta !== 0) {
          setScore((s) => ({ ...s, right: Math.max(0, s.right + rightDelta) }));
        }
        let nextRequeued = existing.requeued;
        if (existing.requeued && q !== 1) {
          setRequeuedSrs((prev) => {
            const pos = prev.findIndex((w) => w.id === currentSrs.id);
            return pos >= 0 ? [...prev.slice(0, pos), ...prev.slice(pos + 1)] : prev;
          });
          nextRequeued = false;
        } else if (!existing.requeued && q === 1 && requeuedSrs.length < 15) {
          setRequeuedSrs((prev) => [...prev, currentSrs]);
          nextRequeued = true;
        }
        setSrsHistory((prev) => ({
          ...prev,
          [idx]: { rating: q, prevRecord: existing.prevRecord, requeued: nextRequeued },
        }));
      } else {
        const prevRecord = srsMap[currentSrs.id];
        onRateWord(currentSrs.id, q);
        setScore((s) => ({ right: s.right + (q === 3 ? 1 : 0), total: s.total + 1 }));
        const didRequeue = q === 1 && requeuedSrs.length < 15;
        if (didRequeue) {
          setRequeuedSrs((prev) => [...prev, currentSrs]);
        }
        setSrsHistory((prev) => ({
          ...prev,
          [idx]: { rating: q, prevRecord, requeued: didRequeue },
        }));
      }

      const nextIdx = idx + 1;
      setSlideDir('next');
      setIdx(nextIdx);
      setFlipped(Boolean(srsHistory[nextIdx]));
    },
    [currentSrs, idx, srsHistory, srsMap, onRateWord, onRestoreWordSrs, requeuedSrs.length]
  );

  const undoCurrentSrsRating = useCallback(() => {
    if (!currentSrs) return;
    const existing = srsHistory[idx];
    if (!existing) return;
    onRestoreWordSrs?.(currentSrs.id, existing.prevRecord);
    setScore((s) => ({
      right: Math.max(0, s.right - (existing.rating === 3 ? 1 : 0)),
      total: Math.max(0, s.total - 1),
    }));
    if (existing.requeued) {
      setRequeuedSrs((prev) => {
        const pos = prev.findIndex((w) => w.id === currentSrs.id);
        return pos >= 0 ? [...prev.slice(0, pos), ...prev.slice(pos + 1)] : prev;
      });
    }
    setSrsHistory((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
  }, [currentSrs, idx, srsHistory, onRestoreWordSrs]);

  const pickFamilyOption = useCallback(
    (optId: string) => {
      if (!currentFamQ || currentFamChoice) return;
      setFamilyAnswers((prev) => ({ ...prev, [idx]: optId }));
      const ok = optId === currentFamQ.target.id;
      setScore((s) => ({ right: s.right + (ok ? 1 : 0), total: s.total + 1 }));
      onRateWord(currentFamQ.target.id, ok ? 3 : 1);
      speakWord(currentFamQ.target.word, settings.accent, settings.speechRate);
    },
    [currentFamQ, currentFamChoice, idx, onRateWord, settings.accent, settings.speechRate]
  );

  const pickMorphemeOption = useCallback(
    (optId: string) => {
      if (!currentMorphQ || currentMorphChoice) return;
      setMorphemeAnswers((prev) => ({ ...prev, [idx]: optId }));
      const ok = optId === currentMorphQ.target.id;
      setScore((s) => ({ right: s.right + (ok ? 1 : 0), total: s.total + 1 }));
    },
    [currentMorphQ, currentMorphChoice, idx]
  );

  const cardSwipeHandlers = useSwipeNav({
    onSwipeLeft: goNext,
    onSwipeRight: goPrev,
    disabled: isOverlayOpen || isRoundComplete || activeQueueLen <= 1,
  });

  // Unified keyboard shortcuts (blocked when any modal/drawer/popover is open!)
  useEffect(() => {
    if (isOverlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const isReadOnlyInput = tag === 'INPUT' && (el as HTMLInputElement).readOnly;
      const inEditable = (tag === 'INPUT' && !isReadOnlyInput) || tag === 'TEXTAREA' || tag === 'SELECT';
      if (inEditable) return;

      if (isRoundComplete) {
        if (e.key === 'ArrowLeft' && activeQueueLen > 0) {
          e.preventDefault();
          navigateToIdx(activeQueueLen - 1);
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (idx > 0) {
          e.preventDefault();
          goPrev();
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        if (idx < activeQueueLen - 1) {
          e.preventDefault();
          goNext();
        }
        return;
      }

      if (mode === 'srs' && currentSrs) {
        if (e.code === 'Space') {
          e.preventDefault();
          setFlipped((v) => !v);
        } else if (e.key.toLowerCase() === 'r') {
          speakWord(currentSrs.word, settings.accent, settings.speechRate);
        } else if (e.key.toLowerCase() === 's') {
          onToggleStar?.(currentSrs.id);
        } else if (flipped && ['1', '2', '3'].includes(e.key)) {
          rateCurrentSrs(Number(e.key) as 1 | 2 | 3);
        }
      } else if (mode === 'family_quiz' && currentFamQ) {
        if (!currentFamChoice && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = currentFamQ.options[Number(e.key) - 1];
          if (opt) pickFamilyOption(opt.id);
        } else if (currentFamChoice && (e.key === 'Enter' || e.code === 'Space')) {
          e.preventDefault();
          setIdx((i) => i + 1);
        }
      } else if (mode === 'morpheme_quiz' && currentMorphQ) {
        if (!currentMorphChoice && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = currentMorphQ.options[Number(e.key) - 1];
          if (opt) pickMorphemeOption(opt.id);
        } else if (currentMorphChoice && (e.key === 'Enter' || e.code === 'Space')) {
          e.preventDefault();
          setIdx((i) => i + 1);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isOverlayOpen,
    isRoundComplete,
    idx,
    activeQueueLen,
    mode,
    currentSrs,
    currentFamQ,
    currentMorphQ,
    flipped,
    currentFamChoice,
    currentMorphChoice,
    settings.accent,
    settings.speechRate,
    goPrev,
    goNext,
    navigateToIdx,
    rateCurrentSrs,
    onToggleStar,
    pickFamilyOption,
    pickMorphemeOption,
  ]);

  const progressPct = Math.min(100, Math.round(((idx + 1) / Math.max(1, activeQueueLen)) * 100));

  return (
    <div className="space-y-5">
      {/* Mode selector */}
      <div className="rc-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">间隔复习与主动测验中心</h1>
            <p className="text-xs rc-muted mt-0.5">
              支持 SM-2 间隔重复闪卡、同源词族防混淆速辨、词素核心义快测、以及听音拼写，随时可左右切换回看上一词。
            </p>
          </div>
          {score.total > 0 && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-xs font-semibold">
              <Trophy className="w-4 h-4" />
              本轮掌握/正确率：{score.right} / {score.total} ({Math.round((score.right / score.total) * 100)}%)
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {([
            ['srs', 'SRS 间隔复习闪卡', '艾宾浩斯三档调度'],
            ['family_quiz', '同源词族辨析测验', '专治同词根记混'],
            ['morpheme_quiz', '词根词缀速测', '先背词素再背词'],
            ['spell', '听音拼写听写', '主动拼写提取'],
          ] as [QuizMode, string, string][]).map(([k, title, sub]) => (
            <button
              key={k}
              onClick={() => resetSession(k)}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                mode === k
                  ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40'
                  : 'rc-subtle rc-border hover:border-stone-400'
              }`}
            >
              <div className="font-bold text-sm">{title}</div>
              <div className="text-[11px] rc-muted mt-0.5">{sub}</div>
            </button>
          ))}
        </div>

        {(mode === 'srs' || mode === 'spell') && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="inline-flex flex-wrap rounded-xl border rc-border overflow-hidden text-xs">
              {([
                ['all', `全词书 (${book.words.length})`],
                ['due', '今日到期'],
                ['starred', '已标星'],
                ['lapsed', '错词/顽固'],
                ['noted', '有笔记词'],
                ['derivative', '仅派生词'],
                ...(partialAffixCount > 0 ? [['partial_affix', `含词缀提示 (${partialAffixCount})`] as [PracticeScope, string]] : []),
                ['standalone', '仅独立词'],
              ] as [PracticeScope, string][]).map(([s, label]) => (
                <button
                  key={s}
                  onClick={() => {
                    setScope(s);
                    clearRoundState();
                  }}
                  className={`px-3 py-1.5 cursor-pointer ${
                    scope === s ? 'bg-stone-900 text-white dark:bg-amber-600' : 'rc-subtle rc-muted'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              {mode === 'spell' && (
                <label className="inline-flex items-center gap-1.5 text-xs rc-muted cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.autoSpeakSpell}
                    onChange={onToggleAutoSpeakSpell}
                    className="accent-amber-600"
                  />
                  自动播音
                </label>
              )}
              <button
                onClick={() => resetSession()}
                className="inline-flex items-center gap-1 text-xs rc-muted hover:text-current cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 重新洗牌
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Round Complete Summary */}
      {isRoundComplete && (
        <div className="max-w-xl mx-auto rc-card rounded-2xl p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950 text-amber-600 mx-auto flex items-center justify-center">
            <Trophy className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">本轮练习全部完成！</h2>
          <p className="text-sm rc-muted">
            共完成 <strong>{score.total}</strong> 题，掌握/答对{' '}
            <strong className="text-emerald-700 dark:text-emerald-400">{score.right}</strong> 题（
            {score.total > 0 ? Math.round((score.right / score.total) * 100) : 100}%）。
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            {activeQueueLen > 0 && (
              <button
                type="button"
                onClick={() => navigateToIdx(activeQueueLen - 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                回看上一题
              </button>
            )}
            <button
              onClick={() => resetSession()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              开启下一轮练习
            </button>
          </div>
        </div>
      )}

      {/* Empty States for Small Books */}
      {!isRoundComplete && activeQueueLen === 0 && (
        <div className="max-w-xl mx-auto rc-card rounded-2xl p-8 text-center space-y-2">
          <h2 className="font-bold text-base">当前词书暂不满足该测验模式条件</h2>
          <p className="text-xs rc-muted leading-relaxed">
            {mode === 'family_quiz'
              ? '同源词族辨析测验需要至少 1 个包含 ≥4 个派生词的核心词根族；当前词书规模较小，建议先使用「SRS 间隔复习闪卡」或「听音拼写」。'
              : mode === 'morpheme_quiz'
              ? '当前词书暂未激活足够的词根词缀，请先切换到「SRS 间隔复习闪卡」或导入更大规模词书。'
              : '当前筛选范围内没有可练习的词条，请切换为「全词书」范围。'}
          </p>
        </div>
      )}

      {/* Mode 1: SRS Flashcard */}
      {mode === 'srs' && currentSrs && (
        <div className="max-w-2xl mx-auto rc-card rounded-2xl overflow-hidden" {...cardSwipeHandlers}>
          <div className="h-1 bg-black/5 dark:bg-white/10">
            <div
              className="h-full bg-amber-500 origin-left transition-transform duration-300"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
          <div className="p-6 md:p-8 space-y-5">
            {/* Top Bar: Prev/Next + Queue Info + Star/Speak */}
            <div className="flex flex-wrap items-center justify-between text-xs rc-muted gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={goPrev}
                  className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  title="返回上一词 (← 或右滑)"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一词
                </button>
                <span className="px-1.5 tabular-nums font-medium">
                  {idx + 1} / {srsQueue.length} · {currentSrs.track === 'derivative' ? '派生词' : '独立词'}
                </span>
                <button
                  type="button"
                  disabled={idx >= srsQueue.length - 1}
                  onClick={goNext}
                  className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  title="跳过/前往下一词 (→ 或左滑)"
                >
                  下一词 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                {onToggleStar && (
                  <button
                    type="button"
                    onClick={() => onToggleStar(currentSrs.id)}
                    className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      srsMap[currentSrs.id]?.starred ? 'text-amber-500 font-semibold' : 'hover:text-amber-500'
                    }`}
                    title="收藏 / 取消标星 (S)"
                  >
                    <Star className="w-3.5 h-3.5" fill={srsMap[currentSrs.id]?.starred ? 'currentColor' : 'none'} />
                    {srsMap[currentSrs.id]?.starred ? '已标星' : '标星'}
                  </button>
                )}
                <button
                  onClick={() => speakWord(currentSrs.word, settings.accent, settings.speechRate)}
                  className="inline-flex items-center gap-1 hover:text-amber-500 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" /> 发音 (R)
                </button>
              </div>
            </div>

            {/* Already-rated review banner when stepping back to a previous card */}
            {currentSrsHistory && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl rc-subtle border rc-border text-xs">
                <div className="flex items-center gap-2">
                  <span className="rc-muted">本轮已评分：</span>
                  <span
                    className={`px-2 py-0.5 rounded-md border font-semibold ${
                      RATING_LABEL[currentSrsHistory.rating].cls
                    }`}
                  >
                    {RATING_LABEL[currentSrsHistory.rating].text}
                  </span>
                  <span className="rc-muted hidden sm:inline">可直接点下方重新改评</span>
                </div>
                <button
                  type="button"
                  onClick={undoCurrentSrsRating}
                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" /> 撤销评分
                </button>
              </div>
            )}

            <div
              key={`srs-${idx}-${currentSrs.id}`}
              onClick={() => setFlipped((f) => !f)}
              className={`min-h-[240px] rounded-2xl rc-subtle border rc-border p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none hover:border-amber-500 transition-colors space-y-4 ${
                slideDir === 'prev' ? 'rc-slide-prev' : 'rc-slide-next'
              }`}
            >
              <div className="font-word text-4xl font-bold">{currentSrs.word}</div>

              {!flipped ? (
                <p className="text-xs rc-muted">点击卡片或按 Space 键揭晓构词剖析与释义</p>
              ) : (
                <div className="space-y-3 w-full max-w-lg text-left pt-2 border-t rc-border">
                  <div className="flex justify-center" onClick={(e) => e.stopPropagation()} data-no-swipe="true">
                    <PhoneticChips
                      ipa={currentSrs.ipa || resolveWordIpa(currentSrs.canonical)}
                      word={currentSrs.word}
                      accent={settings.accent}
                      speechRate={settings.speechRate}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getFormationBadge(currentSrs).badgeCls}`}
                      title={getFormationBadge(currentSrs).hint}
                    >
                      {getFormationBadge(currentSrs).label}
                    </span>
                  </div>
                  <p className="text-base font-semibold text-center">{currentSrs.definition}</p>
                  {currentSrs.segments.length > 0 && (
                    <div className="flex flex-col items-center gap-2 pt-1">
                      <div onClick={(e) => e.stopPropagation()}>
                        <MorphemeBlocks
                          segments={currentSrs.segments}
                          onSelectMorpheme={onSelectMorpheme}
                          onSelectBaseWord={(wid) => onSelectWord(wid, srsQueueIds)}
                          existingWordIds={wordsById}
                        />
                      </div>
                      <p className="text-xs text-amber-800 dark:text-amber-300 text-center leading-relaxed">
                        {currentSrs.bridge}
                      </p>
                    </div>
                  )}
                  {notesMap[currentSrs.id] && (
                    <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
                      <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{notesMap[currentSrs.id]}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-4 pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectWord(currentSrs.id, srsQueueIds);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      <Maximize2 className="w-3 h-3" /> 放大精讲 / 记笔记
                    </button>
                    {onExtractToNotebook && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onExtractToNotebook(currentSrs);
                        }}
                        className="inline-flex items-center gap-1 text-xs text-violet-700 dark:text-violet-300 hover:underline cursor-pointer"
                      >
                        <BookMarked className="w-3 h-3" /> 摘入笔记本
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <button
                onClick={() => rateCurrentSrs(1)}
                className={`py-3 rounded-xl text-sm font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/80 dark:hover:bg-rose-900/70 transition-colors cursor-pointer ${
                  currentSrsHistory?.rating === 1 ? 'ring-2 ring-rose-500' : ''
                }`}
              >
                1 · 忘记 (本轮重刷)
              </button>
              <button
                onClick={() => rateCurrentSrs(2)}
                className={`py-3 rounded-xl text-sm font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/80 dark:hover:bg-amber-900/70 transition-colors cursor-pointer ${
                  currentSrsHistory?.rating === 2 ? 'ring-2 ring-amber-500' : ''
                }`}
              >
                2 · 模糊 (1天后)
              </button>
              <button
                onClick={() => rateCurrentSrs(3)}
                className={`py-3 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer ${
                  currentSrsHistory?.rating === 3 ? 'ring-2 ring-emerald-400' : ''
                }`}
              >
                3 · 掌握
              </button>
            </div>
            <div className="flex items-center justify-center gap-2 text-[11px] rc-muted text-center">
              <Keyboard className="w-3.5 h-3.5 shrink-0" />
              <span>快捷键：←/→ 切上一词/下一词（支持左右滑） · Space 翻面 · R 朗读 · S 标星 · 1/2/3 评分</span>
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Same-Root Family Quiz */}
      {mode === 'family_quiz' && currentFamQ && (
        <div className="max-w-2xl mx-auto rc-card rounded-2xl overflow-hidden" {...cardSwipeHandlers}>
          <div className="h-1 bg-black/5 dark:bg-white/10">
            <div
              className="h-full bg-amber-500 origin-left transition-transform duration-300"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
          <div className="p-6 md:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs rc-muted">
              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                <Sparkles className="w-3.5 h-3.5" />
                同源词族：{currentFamQ.familyTitle}（{currentFamQ.familyMeaning}）
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={goPrev}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一题
                </button>
                <span className="tabular-nums px-1">
                  {idx + 1} / {familyQuestions.length}
                </span>
                <button
                  type="button"
                  disabled={idx >= familyQuestions.length - 1}
                  onClick={goNext}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  下一题 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-2xl rc-subtle p-5 text-center space-y-2">
              <div className="text-xs rc-muted">请根据词义选出该词族中对应的准确派生词（键盘 1–4 选题，←/→ 回看）：</div>
              <div className="text-lg font-bold leading-relaxed">{currentFamQ.target.definition}</div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {currentFamQ.options.map((opt, optIdx) => {
                const chosen = currentFamChoice === opt.id;
                const isCorrect = opt.id === currentFamQ.target.id;
                let cls = 'rc-subtle rc-border hover:border-amber-500';
                if (currentFamChoice) {
                  if (isCorrect) cls = 'bg-emerald-50 border-emerald-500 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200';
                  else if (chosen) cls = 'bg-rose-50 border-rose-500 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200';
                }
                return (
                  <button
                    key={opt.id}
                    disabled={Boolean(currentFamChoice)}
                    onClick={() => pickFamilyOption(opt.id)}
                    className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${cls}`}
                  >
                    <div className="font-word text-xl font-bold flex items-center justify-between">
                      <span>
                        <span className="text-xs font-mono rc-muted mr-2">{optIdx + 1}.</span>
                        {opt.word}
                      </span>
                      {currentFamChoice && isCorrect && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
                      {currentFamChoice && chosen && !isCorrect && <XCircle className="w-5 h-5 text-rose-600" />}
                    </div>
                    {currentFamChoice && <div className="text-xs mt-1.5 opacity-80">{opt.formula}</div>}
                  </button>
                );
              })}
            </div>

            {currentFamChoice && (
              <div className="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 space-y-2">
                <MorphemeBlocks segments={currentFamQ.target.segments} onSelectMorpheme={onSelectMorpheme} />
                <p className="text-xs text-amber-900 dark:text-amber-300">{currentFamQ.target.bridge}</p>
                <div className="pt-1 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => speakWord(currentFamQ.target.word, settings.accent, settings.speechRate)}
                    className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> 重听发音
                  </button>
                  <button
                    onClick={() => setIdx((i) => i + 1)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                  >
                    下一题 (Enter) →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 3: Morpheme Meaning Quiz */}
      {mode === 'morpheme_quiz' && currentMorphQ && (
        <div className="max-w-2xl mx-auto rc-card rounded-2xl overflow-hidden" {...cardSwipeHandlers}>
          <div className="h-1 bg-black/5 dark:bg-white/10">
            <div
              className="h-full bg-amber-500 origin-left transition-transform duration-300"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
          <div className="p-6 md:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs rc-muted">
              <span>
                词素类型：{currentMorphQ.target.type === 'root' ? '词根' : currentMorphQ.target.type === 'prefix' ? '前缀' : '后缀'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={goPrev}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一题
                </button>
                <span className="tabular-nums px-1">
                  {idx + 1} / {morphemeQuestions.length}
                </span>
                <button
                  type="button"
                  disabled={idx >= morphemeQuestions.length - 1}
                  onClick={goNext}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  下一题 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-2xl rc-subtle p-6 text-center space-y-2">
              <div className="text-xs rc-muted">请选择该词素的核心含义（键盘 1–4 选题，←/→ 回看）：</div>
              <div className="font-mono text-3xl font-bold text-amber-700 dark:text-amber-400">
                {currentMorphQ.target.display}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {currentMorphQ.options.map((opt, optIdx) => {
                const chosen = currentMorphChoice === opt.id;
                const isCorrect = opt.id === currentMorphQ.target.id;
                let cls = 'rc-subtle rc-border hover:border-amber-500';
                if (currentMorphChoice) {
                  if (isCorrect) cls = 'bg-emerald-50 border-emerald-500 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200';
                  else if (chosen) cls = 'bg-rose-50 border-rose-500 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200';
                }
                return (
                  <button
                    key={opt.id}
                    disabled={Boolean(currentMorphChoice)}
                    onClick={() => pickMorphemeOption(opt.id)}
                    className={`p-4 rounded-xl border text-left text-sm font-medium transition-colors cursor-pointer ${cls}`}
                  >
                    <span className="text-xs font-mono rc-muted mr-2">{optIdx + 1}.</span>
                    {opt.meaning}
                  </button>
                );
              })}
            </div>

            {currentMorphChoice && (
              <div className="rounded-xl rc-subtle p-4 space-y-3">
                <p className="text-xs rc-muted leading-relaxed">{currentMorphQ.target.mnemonic}</p>
                {(() => {
                  const exIds =
                    currentMorphQ.target.wordIds.length > 0
                      ? currentMorphQ.target.wordIds
                      : currentMorphQ.target.partialWordIds || [];
                  const exWords = exIds
                    .slice(0, 4)
                    .map((wid) => wordsById.get(wid))
                    .filter((w): w is WordEntry => Boolean(w));
                  if (exWords.length === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] rc-muted">本书例词：</span>
                      {exWords.map((ew) => (
                        <button
                          key={ew.id}
                          type="button"
                          onClick={() => onSelectWord(ew.id, exIds)}
                          className="px-2 py-0.5 rounded-md rc-card border rc-border hover:border-amber-500 text-xs font-mono transition-colors cursor-pointer"
                          title={ew.definition}
                        >
                          {ew.word}
                        </button>
                      ))}
                    </div>
                  );
                })()}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectMorpheme(currentMorphQ.target.id)}
                    className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    打开该词素精讲 →
                  </button>
                  <button
                    onClick={() => setIdx((i) => i + 1)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                  >
                    下一题 (Enter) →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 4: Spelling / Dictation */}
      {mode === 'spell' && currentSpell && (
        <div className="max-w-xl mx-auto rc-card rounded-2xl overflow-hidden" {...cardSwipeHandlers}>
          <div className="h-1 bg-black/5 dark:bg-white/10">
            <div
              className="h-full bg-amber-500 origin-left transition-transform duration-300"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
          <div className="p-6 md:p-8 space-y-5 text-center">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs rc-muted">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={goPrev}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一词
                </button>
                <span className="tabular-nums px-1">
                  {idx + 1} / {spellQueue.length}
                </span>
                <button
                  type="button"
                  disabled={idx >= spellQueue.length - 1}
                  onClick={goNext}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg rc-subtle border rc-border hover:border-amber-500 hover:text-current disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                >
                  下一词 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-3">
                {spellStatus === 'idle' && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextLen = Math.min(currentSpell.canonical.length, spellHintLen + 1);
                      setSpellHintLen(nextLen);
                      setSpellInput(currentSpell.canonical.slice(0, nextLen));
                      spellInputRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-1 rc-muted hover:text-amber-600 cursor-pointer"
                    title="提示下一个字母"
                  >
                    <Lightbulb className="w-3.5 h-3.5" /> 提示字母
                  </button>
                )}
                <button
                  onClick={() => speakWord(currentSpell.word, settings.accent, settings.speechRate)}
                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" /> 播放发音
                </button>
              </div>
            </div>

            <div className="rounded-2xl rc-subtle p-5 space-y-2">
              <p className="text-base font-semibold leading-relaxed">{currentSpell.definition}</p>
              {currentSpell.segments.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  构词提示：{currentSpell.segments.map((s) => s.gloss.split(/[，；;,/]/)[0]).join(' + ')}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (spellStatus !== 'idle') {
                  setIdx((i) => i + 1);
                  return;
                }
                const ans = spellInput.trim().toLowerCase();
                const ok = acceptedSpellings(currentSpell.word, currentSpell.canonical).has(ans);
                setSpellAnswers((prev) => ({
                  ...prev,
                  [idx]: { input: spellInput, status: ok ? 'ok' : 'wrong', hintLen: spellHintLen },
                }));
                setScore((s) => ({ right: s.right + (ok ? 1 : 0), total: s.total + 1 }));
                onRateWord(currentSpell.id, ok ? 3 : 1);
                speakWord(currentSpell.word, settings.accent, settings.speechRate);
              }}
              className="space-y-3"
            >
              <input
                ref={spellInputRef}
                value={spellInput}
                readOnly={spellStatus !== 'idle'}
                onChange={(e) => setSpellInput(e.target.value)}
                placeholder={`输入英文拼写（首字母 ${currentSpell.canonical[0] || ''}，共 ${currentSpell.canonical.length} 字母）`}
                autoFocus
                className="w-full px-4 py-3 text-center font-mono text-xl rounded-xl rc-subtle border rc-border focus:outline-none focus:border-amber-500 read-only:opacity-80"
              />
              {spellStatus !== 'idle' && (
                <div
                  className={`p-3 rounded-xl text-sm font-medium space-y-1.5 ${
                    spellStatus === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                  }`}
                >
                  <div>{spellStatus === 'ok' ? '拼写完全正确！' : `正确拼写：${currentSpell.word}`}</div>
                  <div className="flex justify-center">
                    <PhoneticChips
                      ipa={currentSpell.ipa || resolveWordIpa(currentSpell.canonical)}
                      word={currentSpell.word}
                      accent={settings.accent}
                      speechRate={settings.speechRate}
                    />
                  </div>
                  {spellStatus === 'wrong' && onExtractToNotebook && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => onExtractToNotebook(currentSpell)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:underline cursor-pointer"
                      >
                        <BookMarked className="w-3.5 h-3.5" /> 错词摘入笔记本
                      </button>
                    </div>
                  )}
                </div>
              )}
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                {spellStatus === 'idle' ? '提交检查' : '下一词 (Enter) →'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
